"""Offline Claude account and chat checks; no Docker, OAuth, or Claude traffic."""
import json
import os
import socket
import sys
import tempfile
import threading
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from conftest import _socket_connect, account_of, login, make_user, workspace_of
from gamma import ai_client, ai_settings
from gamma.ai_protocols import PROTOCOLS, WIRES
from gamma.ai_protocols.claude_private import MODEL_ID, MODEL_IDS, PROVIDER_ID
from gamma.db import CLAUDE_ACCOUNT_PREF_KEY, get_pref
from gamma.integrations import create_token
from gamma.local_agents import claude_private_client as cli, claude_private_worker as worker
from gamma.local_agents.claude_private import ClaudeLogin, parse_reply

API = '/api/ai/claude-account'
AUTH_URL = 'https://claude.com/cai/oauth/authorize?state=fixture'


class Launcher:
    def __init__(self, root, script):
        self.root, self.script = root, script
        self.transcript = root / 'prompt.json'

    def linked_marker(self, owner):
        return self.root / (owner + '.linked')

    def profile(self, owner):
        folder = self.root / owner
        folder.mkdir(exist_ok=True)
        return folder

    def reply_command(self, owner, *, model=None, effort=None, tool_mode=False):
        # Match the worker's insertion of '--name ...' in the container argv.
        return [sys.executable, str(self.script), str(self.transcript), model or "default",
                effort or "default", "tools" if tool_mode else "plain"]


@pytest.fixture
def bridge(monkeypatch, tmp_path):
    who = 'private_claude_owner'
    make_user(who, 'pw')
    account = account_of(who)
    script = tmp_path / 'fake_claude_stream.py'
    script.write_text('''
import json, sys, time
from pathlib import Path

body = json.load(sys.stdin)
[block] = body['message']['content']
assert block['type'] == 'text'
prompt = block['text']
Path(sys.argv[3]).write_text(prompt)
Path(sys.argv[3] + '.model').write_text(sys.argv[4])
Path(sys.argv[3] + '.effort').write_text(sys.argv[5])
def emit(x):
    print(json.dumps(x), flush=True)
def delta(text):
    emit({'type':'stream_event','event':{'type':'content_block_delta','delta':{'type':'text_delta','text':text}}})
model = 'claude-' + ('sonnet' if sys.argv[4] == 'default' else sys.argv[4]) + '-4-6'
emit({'type':'assistant','message':{'model':model,'content':[]}})
if sys.argv[6] == 'tools':
    data = json.loads(prompt.split('\\n', 2)[2])
    if data['conversation'][-1]['role'] == 'tool':
        assert data['conversation'][-1]['call_id'] == data['conversation'][-2]['tool_calls'][0]['id']
        text = 'Listed pages.'
        calls = []
    else:
        assert any(tool['name'] == 'list_pages' for tool in data['tools'])
        text = ''
        calls = [{'name':'list_pages','arguments':{}}]
    emit({'type':'result','subtype':'success','result':'','structured_output':{'text':text,'tool_calls':calls},
          'usage':{'input_tokens':2,'output_tokens':1}})
    sys.exit(0)
if prompt == 'Reply only CLAUDE_TEST_OK.':
    text = 'CLAUDE_TEST_OK'
else:
    delta('Hel')
    if 'wait-forever' in prompt:
        time.sleep(30)
    delta('lo')
    text = 'Hello!'
emit({'type':'result','subtype':'success','result':text,'usage':{'input_tokens':2,'output_tokens':1}})
''')
    launcher = Launcher(tmp_path, script)
    bridge = worker.ClaudeBridge(launcher, account)
    removed = threading.Event()
    monkeypatch.setattr(worker, 'remove_container', lambda name: removed.set())

    class Login:
        def begin(self):
            return AUTH_URL

        def complete(self, code):
            return code == 'fixture#state'

        def close(self):
            pass

    monkeypatch.setattr(worker.ClaudeLogin, 'from_launcher', lambda launcher, owner: Login())
    # AF_UNIX on Linux has a 108-byte address bound. Use the configured temp
    # root directly instead of pytest's deeper per-test nesting.
    with tempfile.TemporaryDirectory(prefix='cc-', dir=os.environ.get('TMPDIR') or '/tmp') as tmp:
        path = Path(tmp) / 's'
        blocked_connect = socket.socket.connect

        def connect(sock, address):
            if sock.family == socket.AF_UNIX and address == str(path):
                return _socket_connect(sock, address)
            return blocked_connect(sock, address)

        monkeypatch.setattr(socket.socket, 'connect', connect)
        monkeypatch.setenv(cli.OWNER_SETTING, account)
        monkeypatch.setenv(cli.SOCKET_SETTING, str(path))
        with worker.UnixBridge(path, bridge) as server:
            thread = threading.Thread(target=server.serve_forever, kwargs={'poll_interval': .05}, daemon=True)
            thread.start()
            try:
                yield who, account, bridge, removed
            finally:
                server.shutdown()
                thread.join(timeout=2)
                bridge.cancel()


def test_owner_can_link_chat_and_disconnect(bridge, monkeypatch):
    who, account, backend, _ = bridge
    owner = login(who, 'pw')
    make_user('private_claude_other', 'pw')
    other = login('private_claude_other', 'pw')
    assert owner.get(API + '/status').json() == {'enabled': True, 'connected': False}
    assert other.get(API + '/status').json() == {'enabled': False, 'connected': False}
    assert other.post(API + '/start').status_code == 404
    assert not owner.get('/api/ai/models').json()['models']
    assert 'claude-account' not in PROTOCOLS

    start = owner.post(API + '/start')
    assert start.headers['cache-control'] == 'no-store'
    assert start.json()['auth_url'] == AUTH_URL
    state = start.json()['state']
    assert owner.post(API + '/cancel', json={'state': 'wrong'}).status_code == 400
    assert owner.post(API + '/cancel', json={'state': state}).json() == {'cancelled': True}
    assert owner.post(API + '/complete', json={'state': state, 'code': 'fixture#state'}).status_code == 400
    state = owner.post(API + '/start').json()['state']
    bad = owner.post(API + '/complete', json={'state': state, 'code': {'secret-fixture': 'not a string'}})
    assert bad.status_code == 400 and 'secret-fixture' not in bad.text
    done = owner.post(API + '/complete', json={'state': state, 'code': 'fixture#state'})
    assert done.status_code == 200, done.text
    assert done.json()['providers'][0]['id'] == PROVIDER_ID
    assert 'api_key' not in done.json()['providers'][0]
    assert get_pref(account, CLAUDE_ACCOUNT_PREF_KEY)[0] is True
    assert owner.post(API + '/test').json() == {'ok': True}
    assert owner.get('/api/prefs/' + CLAUDE_ACCOUNT_PREF_KEY).status_code == 400
    assert owner.put('/api/prefs/' + CLAUDE_ACCOUNT_PREF_KEY, json={'value': False}).status_code == 400
    assert not other.get('/api/ai/models').json()['models']
    assert not ai_settings.ai_runtime(account)['models']

    # Claude facts are static: no attempt to fetch an API or models.dev.
    from gamma import ai_catalog
    monkeypatch.setattr(ai_catalog, '_models_dev_index', lambda *args: pytest.fail('catalog called'))
    models = owner.get('/api/ai/models').json()
    assert models['default'] == MODEL_ID
    assert {m['id'] for m in models['models']} == set(MODEL_IDS)
    model = next(m for m in models['models'] if m['id'] == MODEL_ID)
    assert model['images'] is model['tools'] is model['native_pdf'] is True
    assert model['chat_only'] is True and model['billing'] == 'subscription'
    assert models['roles']['metadata']['model'] == ''
    assert models['roles']['ink']['model'] == ''
    assert models['roles']['translate']['model'] == 'engine:microsoft'
    assert not owner.get('/api/ai/models', params={'share': 'fixture'}).json()['models']
    assert owner.get(API + '/status', params={'share': 'fixture'}).status_code == 404
    for role in ('metadata', 'ink', 'translate'):
        rejected = owner.put('/api/ai/models/roles', json={role: MODEL_ID})
        assert rejected.status_code == 400 and 'Claude Code default is not offered' in rejected.text
    imports = owner.post('/api/ai/models/import', json={'metadata': MODEL_ID, 'translate': MODEL_ID})
    assert imports.json()['taken'] == []
    from gamma.ai_roles import ModelUnavailable, resolve_model
    private_runtime = ai_settings.ai_runtime(account, private_chat=True)
    assert resolve_model(private_runtime, '', 'metadata') is None
    with pytest.raises(ModelUnavailable):
        resolve_model(private_runtime, MODEL_ID, 'metadata')
    facts = owner.get('/api/ai/model-info', params={'model': MODEL_ID}).json()
    assert facts['efforts'] == ['low','medium','high','xhigh','max']
    assert facts['speeds'] == []

    token = create_token(account, workspace_of(who), 'private Claude test', 90, scope='write')['token']
    from gamma.app import app
    with TestClient(app, headers={'Authorization': f'Bearer {token}'}) as bearer:
        assert bearer.get(API + '/status').status_code == 403
        assert bearer.post(API + '/disconnect').status_code == 403
        assert bearer.post('/api/ai/chat', json={'prompt': 'no', 'model': MODEL_ID}).status_code == 403

    response = owner.post('/api/ai/chat', json={'prompt': 'greeting', 'model': MODEL_ID, 'stream': True,
                                               'agent_scope': 'library', 'effort': 'high'})
    assert response.status_code == 200, response.text
    events = [json.loads(line) for line in response.text.splitlines() if line.strip()]
    assert [e['delta'] for e in events if 'delta' in e] == ['Hel', 'lo', '!']
    assert not any('error' in e or 'steer' in e or 'action' in e for e in events)
    assert any(e.get('usage', {}).get('output') == 1 for e in events)
    assert all('resolved_model' not in e.get('usage', {}) for e in events)
    assert [e['model']['resolved_model'] for e in events if 'resolved_model' in e.get('model', {})] == [
        'claude-sonnet-4-6']
    assert Path(str(backend.launcher.transcript)+'.effort').read_text()=='high'
    transcript = backend.launcher.transcript.read_text()
    prompt = json.loads(transcript.split('\n', 1)[1])
    assert prompt['conversation'][-1]['content'] == 'greeting'
    assert 'gamma_tools' not in prompt

    from ai_fixtures import ALLOW_ALL
    tools_reply = owner.post('/api/ai/chat', json={'prompt': 'List pages', 'model': MODEL_ID, 'stream': True,
                                                  'agent_scope': 'folder', 'permissions': ALLOW_ALL})
    assert tools_reply.status_code == 200, tools_reply.text
    tool_events = [json.loads(line) for line in tools_reply.text.splitlines() if line.strip()]
    assert not any('error' in e for e in tool_events), tools_reply.text
    assert any('steer' in e for e in tool_events)
    assert any(e.get('step', {}).get('tool') == 'list_pages' for e in tool_events)
    assert ''.join(e.get('delta', '') for e in tool_events) == 'Listed pages.'

    for label, alias in [('Opus','opus'), ('Sonnet','sonnet'), ('Haiku','haiku')]:
        pick=f'{PROVIDER_ID}:Claude {label}'
        picked=owner.post('/api/ai/chat', json={'prompt':'selected model','model':pick,'stream':True})
        assert picked.status_code==200, picked.text
        assert not any('error' in json.loads(x) for x in picked.text.splitlines() if x.strip())
        assert Path(str(backend.launcher.transcript)+'.model').read_text()==alias
    with pytest.raises(ValueError):
        cli.request(account,'reply',prompt='denied model',model='unapproved')

    added = owner.post('/api/ai/providers', json={'protocol': 'anthropic', 'api_key': 'sk-test-key-123',
                                                 'models': 'claude-api-fixture'})
    assert added.status_code == 200, added.text
    standard = next(p['id'] for p in added.json()['providers'] if p['id'] != PROVIDER_ID)
    assert owner.get('/api/ai/search-services').json()['now'] == 'ai'
    roles = owner.put('/api/ai/models/roles', json={'chat': MODEL_ID}).json()
    assert roles['roles']['chat']['model'] == MODEL_ID
    assert roles['roles']['metadata']['model'] == standard + ':claude-api-fixture'
    assert roles['favorites'] == [standard + ':claude-api-fixture', MODEL_ID]
    assert owner.get('/api/ai/search-services').json()['now'] == ''
    assert owner.get('/api/ai/search-services', params={'share': 'fixture'}).json()['now'] == 'ai'
    assert owner.delete(f'/api/ai/providers/{standard}').status_code == 200

    done = owner.post(API + '/disconnect').json()
    assert done['connected'] is False and not done['providers']
    assert not backend.launcher.linked_marker(account).exists()
    assert not (backend.launcher.root / account).exists()
    assert owner.get(API + '/status').json() == {'enabled': True, 'connected': False}
    assert not owner.get('/api/ai/models').json()['models']


def test_private_socket_interrupt_reaps_fixture_process(bridge):
    _, account, backend, removed = bridge
    backend.launcher.linked_marker(account).touch()
    conf = {'owner': account, 'protocol': 'claude-account'}
    rt = {'providers': {PROVIDER_ID: conf}, 'user': account}
    entry = {'provider': PROVIDER_ID, 'model': 'Claude Code default'}
    response = ai_client.open_ai([{'role': 'user', 'content': 'wait-forever'}], '', entry, rt, stream=True)
    events = WIRES['claude-account'].events(response)
    try:
        assert next(events) == ('text', 'Hel')
        response.interrupt()
        with pytest.raises(ConnectionError):
            next(events)
        assert removed.wait(3), 'worker did not clean up its process'
    finally:
        response.finish()
    with pytest.raises(PermissionError):
        cli.request('not-the-owner', 'status')
    with pytest.raises(ValueError):
        ai_client.open_ai([{'role': 'user', 'content': 'picture'}], '', entry, rt, images=[('image/png', '...')])


def test_login_url_and_stream_parser_fail_closed():
    assert ClaudeLogin.authorization_url('Paste code: ' + AUTH_URL) == AUTH_URL
    assert ClaudeLogin.authorization_url(AUTH_URL) is None
    assert ClaudeLogin.authorization_url('Paste code: ' + AUTH_URL.replace('claude.com', 'claude.com.example')) is None
    with pytest.raises(ValueError, match='tool call'):
        parse_reply([json.dumps({'type': 'stream_event', 'event': {'content_block': {'type': 'tool_use'}}})])
    failed = {'type': 'result', 'subtype': 'error', 'is_error': True, 'result': 'private diagnostic'}
    with pytest.raises(ValueError, match='did not complete'):
        parse_reply([json.dumps(failed)])
