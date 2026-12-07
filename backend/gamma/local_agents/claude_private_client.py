"""Web-side transport for the operator-owned Claude Code worker."""
import json
import os
import re
import socket
import stat
from pathlib import Path
from urllib.parse import urlsplit

OWNER_SETTING = "GAMMA_CLAUDE_TEST_OWNER"
SOCKET_SETTING = "GAMMA_CLAUDE_TEST_SOCKET"
MAX_PROMPT = 8 * 1024 * 1024
# Up to 16 MiB raw attachments (~21.34 MiB base64) plus an 8 MiB prompt.
EFFORT_LEVELS = ("low", "medium", "high", "xhigh", "max")
MAX_REQUEST = 32 * 1024 * 1024
MAX_FRAME = 2 * 1024 * 1024
MAX_PDFS, MAX_PDF_BYTES = 4, 12 * 1024 * 1024
MAX_IMAGES, MAX_IMAGE_BYTES = 12, 4 * 1024 * 1024
ATTACHMENT_TIMEOUT = 205  # worker allows the CLI 185 seconds


def valid_auth_url(value):
    if not isinstance(value, str) or len(value) > 8192 or re.search(r'[\s\x00-\x1f<>]', value):
        return False
    try:
        url = urlsplit(value)
    except ValueError:
        return False
    return (url.scheme == "https" and url.netloc == "claude.com" and url.path == "/cai/oauth/authorize"
            and bool(url.query) and not url.fragment)


def valid_code(value):
    return (isinstance(value, str) and 4 <= len(value) <= 2048
            and bool(re.fullmatch(r"[A-Za-z0-9._~/\-]+(?:#[A-Za-z0-9._~/\-]+)?", value)))


def _socket_path():
    path = Path(os.environ.get(SOCKET_SETTING, ""))
    try:
        return path if path.is_absolute() and stat.S_ISSOCK(path.stat().st_mode) else None
    except OSError:
        return None


def _owner_matches(owner):
    return bool(owner and owner == os.environ.get(OWNER_SETTING, "").strip())


def allowed(owner):
    return _owner_matches(owner) and _socket_path() is not None


class RequestTooLarge(ValueError):
    """The request exceeds the private worker's input budget."""


class AttachmentTooLarge(RequestTooLarge):
    def __init__(self, kind, message):
        super().__init__(message)
        self.kind = kind


def _base64_size(value):
    """Decoded length of one base64 attachment; the worker validates its bytes."""
    return (len(value) * 3 // 4) - (2 if value.endswith("==") else int(value.endswith("=")))


def _connect(owner, action, fields):
    if not _owner_matches(owner):
        raise PermissionError("Private Claude connection disabled")
    path = _socket_path()
    if path is None:
        raise ConnectionError("Private Claude worker unavailable")
    payload = (json.dumps({**fields, "owner": owner, "action": action}, ensure_ascii=False) + "\n").encode()
    if len(payload) > MAX_REQUEST:
        raise RequestTooLarge("Claude request exceeds the private worker input limit")
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        has_attachments = action == "stream" and (fields.get("pdfs") or fields.get("images"))
        sock.settimeout(ATTACHMENT_TIMEOUT if has_attachments else 110 if action == "complete" else 80)
        sock.connect(str(path))
        sock.sendall(payload)
        return sock
    except BaseException:
        sock.close()
        raise


def _frame(stream):
    line = stream.readline(MAX_FRAME + 1)
    if len(line) > MAX_FRAME or not line.endswith(b"\n"):
        raise ConnectionError("Private Claude worker reply was interrupted")
    try:
        frame = json.loads(line)
    except (ValueError, RecursionError):
        raise ConnectionError("Invalid private Claude worker reply") from None
    if not isinstance(frame, dict):
        raise ConnectionError("Invalid private Claude worker reply")
    if "error" in frame:
        # Older prototype workers use a generic Gemini-named envelope. Never
        # relay that or any worker diagnostics (e.g. CLI login output).
        raise ValueError("Claude Code request did not complete")
    return frame


def request(owner, action, **fields):
    with _connect(owner, action, fields) as sock, sock.makefile("rb") as stream:
        result = _frame(stream).get("result")
    if not isinstance(result, dict):
        raise ConnectionError("Missing private Claude worker result")
    return result


class LiveReply:
    def __init__(self, owner, prompt, *, model=None, pdfs=None, images=None, tool_mode=False, effort=None):
        self.tool_mode = tool_mode
        pdfs, images = pdfs or [], images or []
        if len(pdfs) > MAX_PDFS or sum(map(_base64_size, pdfs)) > MAX_PDF_BYTES:
            raise AttachmentTooLarge("pdf", "Private Claude allows up to 4 PDFs totaling 12 MiB per turn")
        if len(images) > MAX_IMAGES or sum(_base64_size(data) for _, data in images) > MAX_IMAGE_BYTES:
            raise AttachmentTooLarge("image", "Private Claude allows up to 12 images totaling 4 MiB per turn")
        options = {"prompt": prompt, "pdfs": pdfs, "images": images, "tool_mode": tool_mode}
        if model is not None:
            options["model"] = model
        if effort:
            options["effort"] = effort
        self.socket = _connect(owner, "stream", options)
        try:
            self.stream = self.socket.makefile("rb")
            if _frame(self.stream).get("ready") is not True:
                raise ConnectionError("Private Claude worker did not start the reply")
        except BaseException:
            self.close()
            raise

    def frames(self):
        while True:
            frame = _frame(self.stream)
            if isinstance(frame.get("delta"), str):
                yield "delta", frame["delta"]
            elif isinstance(frame.get("result"), dict):
                yield "result", frame["result"]
                return
            else:
                raise ConnectionError("Invalid private Claude worker frame")

    def interrupt(self):
        try:
            self.socket.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass

    def close(self):
        self.interrupt()
        try:
            if hasattr(self, "stream"):
                self.stream.close()
        finally:
            self.socket.close()
