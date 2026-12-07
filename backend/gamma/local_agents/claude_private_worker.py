"""Host-only Unix socket worker for one account and the official Claude CLI.

Only this worker needs access to Docker and the private CLI profiles. The
web process only needs the socket. Never reuse another worker's profile root.
"""
import argparse
import json
import os
import select
import selectors
import shutil
import socket
import socketserver
import subprocess
import tempfile
import time
import uuid
from pathlib import Path

from .claude_private import ClaudeLauncher, ClaudeLogin, attachment_blocks, parse_reply, remove_container
from . import claude_model_versions as versions
from .claude_private_client import EFFORT_LEVELS, MAX_PROMPT, MAX_REQUEST, OWNER_SETTING

MAX_REPLY = 1024 * 1024


class ClaudeBridge:
    """Serial operations keep activation/disconnect from racing with a turn."""

    def __init__(self, launcher, owner, catalog=None):
        if not owner:
            raise ValueError('Set the single allowed Gamma tester account')
        self.launcher, self.owner = launcher, owner
        self.pending = None
        self.catalog = catalog
        self.catalog_stamp = versions.initialize(catalog, launcher.binary) if catalog else None

    def cancel(self):
        if self.pending:
            _, _, login, folder, _ = self.pending
            self.pending = None
            try:
                login.close()
            finally:
                shutil.rmtree(folder, ignore_errors=True)

    def expire(self):
        if self.pending and time.monotonic() >= self.pending[1]:
            self.cancel()

    def dispatch(self, request, *, notify=None, disconnected=None):
        if request.get('owner') != self.owner:
            raise ValueError('Private Claude worker rejects non-owner requests')
        self.expire()
        action = request.get('action')
        marker = self.launcher.linked_marker(self.owner)
        if action == 'status':
            return {'enabled': True, 'connected': marker.is_file()}
        if action == 'start':
            return self.start()
        if action == 'complete':
            return self.complete(request['state'], request['code'], marker)
        if action == 'cancel':
            self.check_state(request['state'])
            self.cancel()
            return {'cancelled': True}
        if action == 'disconnect':
            self.cancel()
            marker.unlink(missing_ok=True)
            shutil.rmtree(self.launcher.profile(self.owner))
            return {'connected': False}
        if marker.is_file():
            if action == 'test':
                return {'ok': self.check_account(self.owner)}
            if action in ('reply', 'stream'):
                opts = {key: request[key] for key in ('model', 'pdfs', 'images', 'tool_mode', 'effort') if key in request}
                return self.reply(self.owner, request['prompt'], notify=notify, disconnected=disconnected, **opts)
        raise ValueError('No connected Claude account or unsupported action')

    def start(self):
        if self.pending:
            raise ValueError('A Claude sign-in is already pending')
        stage = 'pending-' + uuid.uuid4().hex
        folder = self.launcher.profile(stage)
        try:
            login = ClaudeLogin.from_launcher(self.launcher, stage)
        except BaseException:
            shutil.rmtree(folder)
            raise
        state = uuid.uuid4().hex
        self.pending = state, time.monotonic() + 180, login, folder, stage
        try:
            return {'state': state, 'auth_url': login.begin()}
        except BaseException:
            self.cancel()
            raise

    def check_state(self, state):
        if not self.pending or state != self.pending[0]:
            raise ValueError('Unknown or expired Claude sign-in')

    def complete(self, state, code, marker):
        self.check_state(state)
        _, _, login, pending, stage = self.pending
        try:
            # The CLI alone exchanges the code and writes its credentials.
            if not login.complete(code):
                raise ValueError('Claude sign-in did not complete')
            self.pending = None
            login.close()
            if not self.check_account(stage):
                raise ValueError('Claude connection check did not pass')
            live = self.launcher.profile(self.owner)
            with tempfile.TemporaryDirectory(dir=self.launcher.root, prefix='retired-') as retired:
                prior = Path(retired) / 'profile'
                live.rename(prior)
                try:
                    pending.rename(live)
                    marker.touch(mode=0o600)
                except BaseException:
                    if live.exists():
                        live.rename(pending)
                    prior.rename(live)
                    raise
        finally:
            if self.pending:
                self.cancel()
            else:
                shutil.rmtree(pending, ignore_errors=True)
        return {'connected': True}

    def check_account(self, owner):
        return self.reply(owner, 'Reply only CLAUDE_TEST_OK.')['text'].strip() == 'CLAUDE_TEST_OK'

    def reply(self, owner, prompt, *, model=None, pdfs=(), images=(), tool_mode=False, effort=None, notify=None, disconnected=None):
        if not isinstance(prompt, str) or not prompt.strip() or len(prompt.encode()) > MAX_PROMPT:
            raise ValueError('Invalid Claude prompt')
        if not isinstance(tool_mode, bool):
            raise ValueError('Invalid Claude tool mode')
        if model is not None and model not in ('opus', 'sonnet', 'haiku'):
            raise ValueError('Unsupported Claude Code model')
        if disconnected and disconnected():
            raise ConnectionAbortedError('Claude client left')
        content = attachment_blocks(pdfs, images)
        timeout = 185 if content else 65
        content.append({'type': 'text', 'text': prompt})
        body = json.dumps({'type': 'user', 'message': {'role': 'user', 'content': content}}, ensure_ascii=False)
        if disconnected and disconnected():
            raise ConnectionAbortedError('Claude client left')
        name = 'gamma-claude-' + uuid.uuid4().hex
        options = {'model': model} if model is not None else {}
        if effort is not None:
            if effort not in EFFORT_LEVELS:
                raise ValueError('Unsupported Claude Code effort')
            options['effort'] = effort
        if tool_mode:
            options['tool_mode'] = True
        command = self.launcher.reply_command(owner, **options)
        command[2:2] = ['--name', name]
        try:
            with tempfile.TemporaryFile() as stdin:
                stdin.write((body + '\n').encode())
                stdin.seek(0)
                with subprocess.Popen(command, stdin=stdin, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
                    try:
                        if notify:
                            notify({'ready': True})
                        lines = self._lines(proc, timeout, disconnected)
                        reply = parse_reply(lines, tool_mode=True) if tool_mode else parse_reply(lines, notify)
                        if proc.wait(timeout=5):
                            raise ValueError('Claude request failed')
                    except BaseException:
                        if proc.poll() is None:
                            proc.kill()
                            proc.wait()
                        raise
            if self.catalog and owner==self.owner and reply.get('resolved_model'):
                try:versions.record(self.catalog,self.catalog_stamp,model or 'default',reply['resolved_model'])
                except OSError:pass  # metadata failure must not discard a valid reply
            return reply
        finally:
            remove_container(name)

    @staticmethod
    def _lines(proc, timeout, disconnected):
        deadline = time.monotonic() + timeout
        pending = b''
        total = 0
        with selectors.DefaultSelector() as selector:
            selector.register(proc.stdout, selectors.EVENT_READ)
            while True:
                if disconnected and disconnected():
                    raise ConnectionAbortedError('Claude client left')
                left = deadline - time.monotonic()
                if left <= 0:
                    raise subprocess.TimeoutExpired('Claude CLI', timeout)
                if not selector.select(min(left, 0.2)):
                    continue
                data = os.read(proc.stdout.fileno(), 8192)
                if not data:
                    if pending.strip():
                        yield pending
                    return
                total += len(data)
                if total > MAX_REPLY:
                    raise ValueError('Claude reply exceeded its size bound')
                *rows, pending = (pending + data).split(b'\n')
                yield from (row for row in rows if row.strip())


class UnixBridge(socketserver.UnixStreamServer):
    def __init__(self, path, bridge):
        if path.parent.stat().st_mode & 0o077:
            raise ValueError('Use a private socket directory')
        self.bridge = bridge
        super().__init__(str(path), Request)
        os.chmod(path, 0o600)

    def service_actions(self):
        try:
            self.bridge.expire()
        except (OSError, subprocess.SubprocessError):
            pass  # pending state was already removed; keep serving


class Request(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(10)
        try:
            raw = self.rfile.readline(MAX_REQUEST + 1)
            if len(raw) > MAX_REQUEST or not raw.endswith(b'\n'):
                raise ValueError('Invalid worker request size')
            req = json.loads(raw)
            if not isinstance(req, dict):
                raise ValueError('Invalid worker request')
            kwargs = {'notify': self.send, 'disconnected': self.disconnected} if req.get('action') == 'stream' else {}
            response = {'result': self.server.bridge.dispatch(req, **kwargs)}
        except (AttributeError, KeyError, TypeError, OSError, ValueError, RuntimeError, subprocess.SubprocessError):
            # CLI diagnostics, authorization material and prompts are never returned or logged.
            response = {'error': 'Claude Code request did not complete'}
        try:
            self.send(response)
        except OSError:
            pass

    def send(self, frame):
        self.wfile.write((json.dumps(frame, ensure_ascii=False) + '\n').encode())

    def disconnected(self):
        if select.select([self.connection], [], [], 0)[0]:
            try:
                return not self.connection.recv(1, socket.MSG_PEEK | socket.MSG_DONTWAIT)
            except BlockingIOError:
                return False
            except OSError:
                return True
        return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--socket', required=True, type=Path)
    parser.add_argument('--profiles', required=True, type=Path)
    parser.add_argument('--binary', required=True, type=Path)
    parser.add_argument('--image', required=True)
    args = parser.parse_args()
    os.umask(0o077)
    bridge = ClaudeBridge(ClaudeLauncher(args.profiles, args.binary, args.image),
                          os.environ.get(OWNER_SETTING, '').strip(), args.socket.parent/'model-versions.json')
    with UnixBridge(args.socket, bridge) as server:
        try:
            server.serve_forever(poll_interval=0.5)
        finally:
            try:
                bridge.cancel()
            finally:
                args.socket.unlink(missing_ok=True)


if __name__ == '__main__':
    main()
