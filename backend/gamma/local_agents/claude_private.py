"""Host-side isolation and official CLI I/O for the private Claude worker."""
import base64
import hashlib
import json
import os
import pty
import re
import select
import signal
import stat
import subprocess
import time
import uuid
from pathlib import Path

from . import claude_model_versions as versions
from .claude_private_client import EFFORT_LEVELS, valid_auth_url, valid_code


MAX_PDFS = 4
MAX_PDF_BYTES = 12 * 1024 * 1024
MAX_IMAGES = 12
MAX_IMAGE_BYTES = 4 * 1024 * 1024
MAX_TOOL_CALLS = 4
IMAGE_SIGNATURES = {'image/png': b'\x89PNG\r\n\x1a\n', 'image/jpeg': b'\xff\xd8\xff'}
STRUCTURED_OUTPUT_TOOL = 'StructuredOutput'
TOOL_SCHEMA = json.dumps({
    'type': 'object',
    'properties': {
        'text': {'type': 'string'},
        'tool_calls': {
            'type': 'array',
            'maxItems': MAX_TOOL_CALLS,
            'items': {
                'type': 'object',
                'properties': {
                    'name': {'type': 'string'},
                    'arguments': {'type': 'object', 'additionalProperties': True},
                },
                'required': ['name', 'arguments'],
                'additionalProperties': False,
            },
        },
    },
    'required': ['text', 'tool_calls'],
    'additionalProperties': False,
}, separators=(',', ':'))


def attachment_blocks(pdfs, images):
    """Validate bounds, encoding and MIME signatures before making CLI input blocks."""
    if not isinstance(pdfs, (list, tuple)) or len(pdfs) > MAX_PDFS:
        raise ValueError('Invalid Claude PDF list')
    if not isinstance(images, (list, tuple)) or len(images) > MAX_IMAGES:
        raise ValueError('Invalid Claude image list')

    blocks = []

    def add(kind, media_type, payload, signature, remaining):
        if not isinstance(payload, str) or len(payload) > 4 * ((remaining + 2) // 3):
            raise ValueError('Invalid Claude attachment size')
        try:
            raw = base64.b64decode(payload, validate=True)
        except ValueError:
            raise ValueError('Invalid Claude attachment encoding') from None
        if len(raw) > remaining or not raw.startswith(signature):
            raise ValueError('Invalid Claude attachment bytes')
        blocks.append({'type': kind, 'source': {'type': 'base64', 'media_type': media_type, 'data': payload}})
        return remaining - len(raw)

    remaining = MAX_PDF_BYTES
    for payload in pdfs:
        remaining = add('document', 'application/pdf', payload, b'%PDF-', remaining)
    remaining = MAX_IMAGE_BYTES
    for image in images:
        if not isinstance(image, (list, tuple)) or len(image) != 2:
            raise ValueError('Invalid Claude image')
        media_type, payload = image
        if not isinstance(media_type, str) or media_type not in IMAGE_SIGNATURES:
            raise ValueError('Unsupported Claude image type')
        remaining = add('image', media_type, payload, IMAGE_SIGNATURES[media_type], remaining)
    return blocks


class ClaudeLauncher:
    def __init__(self, root: Path, binary: Path, image: str, *, uid=None, gid=None):
        self.root = root.resolve(strict=True)
        self.binary = binary.resolve(strict=True)
        self.uid = os.getuid() if uid is None else uid
        self.gid = os.getgid() if gid is None else gid
        if not re.fullmatch(r'sha256:[a-f0-9]{64}', image):
            raise ValueError('Use an operator-pinned local image ID')
        if not self.uid or not self.gid:
            raise ValueError('The CLI container must not run as root')
        if not self.binary.is_file():
            raise ValueError('Missing operator-installed Claude Code CLI')
        if not self.root.is_dir() or self.root.stat().st_mode & 0o077:
            raise ValueError('Profiles require a private state directory')
        if any(',' in str(p) for p in (self.root, self.binary)):
            raise ValueError('Docker mount paths cannot contain commas')
        self.image = image

    def profile(self, owner: str) -> Path:
        if not isinstance(owner, str) or not owner or len(owner) > 256:
            raise ValueError('An authenticated account ID is required')
        name = hashlib.sha256(owner.encode()).hexdigest()
        path = self.root / name
        path.mkdir(mode=0o700, exist_ok=True)
        info = path.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_mode & 0o077 or info.st_uid != self.uid:
            raise ValueError('Invalid private account profile')
        return path

    def linked_marker(self, owner: str) -> Path:
        # The CLI can write its profile, but cannot declare itself connected.
        return self.root / (self.profile(owner).name + '.linked')

    def _container(self, owner: str) -> list[str]:
        profile = self.profile(owner)
        cmd = ['docker', 'run', '--rm', '--log-driver=none', '--pull=never', '--interactive', '--read-only',
                '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=64',
                '--memory=512m', '--cpus=1', '--user', f'{self.uid}:{self.gid}',
                '--tmpfs', '/tmp:rw,nosuid,nodev,noexec,size=64m',
                '--workdir', '/work',
                '--env', 'ANTHROPIC_API_KEY=', '--env', 'ANTHROPIC_AUTH_TOKEN=',
                '--env', 'CLAUDE_CODE_OAUTH_TOKEN=', '--env', 'HOME=/profile', '--env', 'XDG_CONFIG_HOME=/profile/.config',
                '--mount', f'type=bind,src={profile},dst=/profile',
                '--mount', f'type=bind,src={self.binary},dst=/cli/agy,readonly']
        return cmd + ['--tmpfs', '/work:rw,nosuid,nodev,noexec,size=16m']

    def login_command(self, owner):
        return self._container(owner) + ['--tty', '--entrypoint', '/cli/agy', self.image, 'auth', 'login']

    def reply_command(self, owner, *, model=None, tool_mode=False, effort=None):
        if model is not None and model not in ("opus", "sonnet", "haiku"):
            raise ValueError("Unsupported Claude Code model")
        options = ["--model", model] if model is not None else []
        if effort is not None:
            if effort not in EFFORT_LEVELS:
                raise ValueError("Unsupported Claude Code effort")
            options += ["--effort", effort]
        if tool_mode:
            # This CLI tool captures output only. Gamma is the sole executor of proposals.
            options += ['--json-schema', TOOL_SCHEMA]
        return self._container(owner) + ['--entrypoint', '/cli/agy', self.image,
            '-p', '--input-format', 'stream-json', '--output-format', 'stream-json',
            '--verbose', '--include-partial-messages', '--tools', '', '--setting-sources', '',
            '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
            '--disable-slash-commands', '--no-session-persistence'] + options


class ClaudeLogin:
    @staticmethod
    def authorization_url(output):
        text = re.sub(r'\x1b\[[0-?]*[ -/]*[@-~]', '', output)
        if not re.search(r'(paste|enter)[^\r\n]*code|authorization code', text, re.I):
            return None
        for candidate in re.findall(r'https://[^\s\x00-\x1f<>]+', text):
            if valid_auth_url(candidate):
                return candidate
        return None

    @classmethod
    def from_launcher(cls, launcher, owner):
        login = cls()
        login.name = 'gamma-claude-login-' + uuid.uuid4().hex
        argv = launcher.login_command(owner)
        argv[2:2] = ['--name', login.name]
        try:
            login._start(argv)
        except BaseException:
            remove_container(login.name)
            raise
        return login

    def _start(self, argv, *, cwd=None, env=None):
        tty, slave = pty.openpty()
        self.tty = tty
        try:
            self.proc = subprocess.Popen(argv, stdin=slave, stdout=slave, stderr=slave,
                                         cwd=cwd, env=env, start_new_session=True)
        except BaseException:
            os.close(tty)
            raise
        finally:
            os.close(slave)
        self.started = time.monotonic()
        self.ready = False
        self.code_sent = False

    def _read(self, seconds):
        if not select.select([self.tty], [], [], seconds)[0]:
            return b''
        try:
            return os.read(self.tty, 8192)
        except OSError:
            return b''

    def begin(self, timeout=12):
        """Return the ephemeral Claude URL; the caller must not log it."""
        if self.ready or self.code_sent:
            raise RuntimeError('A sign-in is already in progress')
        end = min(time.monotonic() + timeout, self.started + 300)
        buf = b''
        while time.monotonic() < end and self.proc.poll() is None:
            buf += self._read(min(0.25, max(0, end - time.monotonic())))
            if len(buf) > 65536:
                break
            if url := self.authorization_url(buf.decode('utf-8', 'replace')):
                self.ready = True
                return url
        raise RuntimeError('Claude Code did not provide a supported terminal sign-in prompt')

    def complete(self, code, timeout=30):
        """Deliver just one opaque authorization code without logging CLI output."""
        if not self.ready or self.code_sent or time.monotonic() >= self.started + 300:
            raise RuntimeError('No pending Claude Code sign-in')
        if not valid_code(code):
            raise ValueError('Invalid authorization code format')
        self.code_sent = True
        pending = memoryview((code + '\n').encode())
        while pending:
            pending = pending[os.write(self.tty, pending):]
        end = min(time.monotonic() + timeout, self.started + 300)
        while time.monotonic() < end:
            if self.proc.poll() is not None:
                return self.proc.returncode == 0
            self._read(min(0.25, max(0, end - time.monotonic())))
        raise TimeoutError('Claude Code sign-in did not complete')

    def close(self):
        try:
            if self.proc.poll() is None:
                try:
                    os.killpg(self.proc.pid, signal.SIGTERM)
                    self.proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    os.killpg(self.proc.pid, signal.SIGKILL)
                    self.proc.wait()
                except ProcessLookupError:
                    self.proc.wait()
        finally:
            os.close(self.tty)
            remove_container(self.name)


def remove_container(name):
    subprocess.run(['docker', 'rm', '-f', name], stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, timeout=5)


def _structured_reply(value):
    """Fail closed unless terminal structured output matches the proposal schema."""
    if not isinstance(value, dict) or set(value) != {'text', 'tool_calls'} or not isinstance(value['text'], str):
        raise ValueError('Invalid Claude structured output')
    calls = value['tool_calls']
    if not isinstance(calls, list) or len(calls) > MAX_TOOL_CALLS:
        raise ValueError('Invalid Claude tool proposals')
    for call in calls:
        if (not isinstance(call, dict) or set(call) != {'name', 'arguments'}
                or not isinstance(call['name'], str) or not isinstance(call['arguments'], dict)):
            raise ValueError('Invalid Claude tool proposal')
    # Also reject numbers parsed as infinity or NaN by Python's decoder.
    json.dumps(value, allow_nan=False)
    return value


def parse_reply(lines, notify=None, *, tool_mode=False):
    """Read a successful terminal CLI result; never stream raw structured output."""
    def check_block(block):
        kind = block.get('type')
        if kind not in ('tool_use', 'server_tool_use'):
            return False
        if not (tool_mode and kind == 'tool_use' and block.get('name') == STRUCTURED_OUTPUT_TOOL):
            raise ValueError('Claude emitted an unexpected CLI tool call')
        return True

    result = None
    capture = None
    actual = None
    for line in lines:
        item = json.loads(line)
        if item.get('type') == 'stream_event':
            event = item.get('event', {})
            check_block(event.get('content_block', {}))
            delta = event.get('delta', {})
            if (not tool_mode and notify is not None and event.get('type') == 'content_block_delta'
                    and delta.get('type') == 'text_delta' and isinstance(delta.get('text'), str) and delta['text']):
                notify({'delta': delta['text']})
        if item.get('type') == 'assistant':
            reported = item.get('message', {}).get('model')
            if versions.valid(reported):
                actual = reported
            for block in item.get('message', {}).get('content', []):
                if check_block(block) and 'input' in block:
                    # Only completed assistant blocks carry the full input; the stream start carries a placeholder.
                    capture = json.dumps(block['input'], sort_keys=True, allow_nan=False)
        if item.get('type') != 'result':
            continue
        if item.get('is_error') or item.get('subtype') != 'success':
            raise ValueError('Claude did not complete the request')
        if result is not None:
            raise ValueError('Claude returned duplicate terminal results')
        if tool_mode:
            structured = _structured_reply(item.get('structured_output'))
            result = {'text': structured['text'], 'usage': item.get('usage'), 'structured': structured}
        elif isinstance(item.get('result'), str):
            result = {'text': item['result'], 'usage': item.get('usage')}
        else:
            raise ValueError('Claude did not return text')
    if result is None:
        raise ValueError('Claude did not return a result')
    if capture is not None and capture != json.dumps(result['structured'], sort_keys=True, allow_nan=False):
        raise ValueError('Claude structured output did not match its capture')
    if actual:
        result['resolved_model'] = actual
    return result
