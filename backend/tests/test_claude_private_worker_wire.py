"""Claude Code worker wire tests without Docker, login, or network access."""
import base64
import json
import unittest
from unittest.mock import MagicMock, Mock, patch

from gamma.local_agents import claude_private as wire
from gamma.local_agents import claude_private_worker as worker


def encoded(raw):
    return base64.b64encode(raw).decode('ascii')


def parse(*frames, **kwargs):
    return wire.parse_reply(map(json.dumps, frames), **kwargs)


PDF = encoded(b'%PDF-1.7\n')
PNG = encoded(b'\x89PNG\r\n\x1a\nsample')
JPEG = encoded(b'\xff\xd8\xffsample')
STRUCTURED = {'text': 'Proposed', 'tool_calls': [{'name': 'gamma_search', 'arguments': {'query': 'x'}}]}
RESULT = {'type': 'result', 'subtype': 'success', 'result': 'raw cli text', 'usage': {'input_tokens': 2}}
DELTA = {'type': 'stream_event', 'event': {'type': 'content_block_delta',
                                         'delta': {'type': 'text_delta', 'text': 'raw cli delta'}}}


class ClaudePrivateWireTests(unittest.TestCase):
    def test_attachments_use_base64_content_blocks(self):
        self.assertEqual(wire.attachment_blocks([PDF], [['image/png', PNG], ['image/jpeg', JPEG]]), [
            {'type': 'document', 'source': {'type': 'base64', 'media_type': 'application/pdf', 'data': PDF}},
            {'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/png', 'data': PNG}},
            {'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/jpeg', 'data': JPEG}},
        ])

    def test_attachment_validation(self):
        cases = [(PDF, []), ([PDF] * (wire.MAX_PDFS + 1), []), (['%$#@'], []), ([PNG], []),
                 ([], [['image/jpeg', PNG]]), ([], [['image/gif', JPEG]]), ([], [[[], JPEG]]),
                 ([], [['image/png', PNG]] * (wire.MAX_IMAGES + 1))]
        for pdfs, images in cases:
            with self.subTest(pdfs=pdfs, images=images), self.assertRaises(ValueError):
                wire.attachment_blocks(pdfs, images)
        with patch.object(wire, 'MAX_IMAGE_BYTES', len(base64.b64decode(PNG))), self.assertRaises(ValueError):
            wire.attachment_blocks([], [['image/png', PNG], ['image/jpeg', JPEG]])
        with patch.object(wire, 'MAX_PDF_BYTES', len(base64.b64decode(PDF))), self.assertRaises(ValueError):
            wire.attachment_blocks([PDF, PDF], [])

    def test_cli_flags_keep_host_tools_disabled(self):
        launcher = object.__new__(wire.ClaudeLauncher)
        launcher.image = 'pinned-image'
        launcher._container = Mock(return_value=['docker', 'run'])
        command = launcher.reply_command('owner', model='sonnet', tool_mode=True, effort='xhigh')
        self.assertEqual(command[command.index('--effort')+1], 'xhigh')
        for option, value in [('--tools', ''), ('--setting-sources', ''), ('--mcp-config', '{"mcpServers":{}}'),
                              ('--input-format', 'stream-json'), ('--model', 'sonnet')]:
            self.assertEqual(command[command.index(option) + 1], value)
        self.assertIn('--strict-mcp-config', command)
        self.assertIn('--disable-slash-commands', command)
        schema = json.loads(command[command.index('--json-schema') + 1])
        self.assertFalse(schema['additionalProperties'])
        self.assertEqual(schema['properties']['tool_calls']['maxItems'], 4)
        self.assertNotIn('--json-schema', launcher.reply_command('owner'))

    def test_schema_capture_is_not_streamed_or_treated_as_a_gamma_execution(self):
        capture = {'type': 'tool_use', 'name': 'StructuredOutput'}
        event = {'type': 'stream_event', 'event': {'type': 'content_block_start',
                                                    'content_block': dict(capture, input={})}}
        assistant = {'type': 'assistant', 'message': {'content': [dict(capture, input=STRUCTURED)]}}
        notify = Mock()
        result = parse(DELTA, event, assistant, dict(RESULT, result='', structured_output=STRUCTURED),
                       tool_mode=True, notify=notify)
        self.assertEqual(result, {'text': 'Proposed', 'usage': RESULT['usage'], 'structured': STRUCTURED})
        notify.assert_not_called()

    def test_rejects_structured_result_that_does_not_match_capture(self):
        capture = {'type': 'tool_use', 'name': 'StructuredOutput', 'input': dict(STRUCTURED, text='different')}
        assistant = {'type': 'assistant', 'message': {'content': [capture]}}
        with self.assertRaisesRegex(ValueError, 'did not match'):
            parse(assistant, dict(RESULT, structured_output=STRUCTURED), tool_mode=True)

    def test_fails_closed_on_bad_results_or_unexpected_tools(self):
        bad_values = [None, {'text': 'x'}, dict(STRUCTURED, extra=True),
                      {'text': '', 'tool_calls': STRUCTURED['tool_calls'] * 5},
                      {'text': '', 'tool_calls': [{'name': 'x', 'arguments': []}]},
                      {'text': '', 'tool_calls': [{'name': 'x', 'arguments': {'arg': float('nan')}}]}]
        for value in bad_values:
            with self.subTest(value=value), self.assertRaises(ValueError):
                parse(dict(RESULT, structured_output=value), tool_mode=True)
        success = dict(RESULT, structured_output=STRUCTURED)
        with self.assertRaises(ValueError):
            parse(dict(success, is_error=True), tool_mode=True)
        with self.assertRaises(ValueError):
            parse(success, success, tool_mode=True)
        for mode, name in [(True, 'Bash'), (False, 'StructuredOutput')]:
            content = [{'type': 'tool_use', 'name': name}]
            with self.assertRaises(ValueError):
                parse({'type': 'assistant', 'message': {'content': content}}, success, tool_mode=mode)

    def test_text_mode_still_streams_text(self):
        notify = Mock()
        self.assertEqual(parse(DELTA, RESULT, notify=notify), {'text': RESULT['result'], 'usage': RESULT['usage']})
        notify.assert_called_once_with({'delta': 'raw cli delta'})

    def test_dispatch_wires_attachments_schema_ready_and_cleanup(self):
        launcher = Mock()
        launcher.linked_marker.return_value.is_file.return_value = True
        launcher.reply_command.return_value = ['docker', 'run', '--rm']
        bridge = worker.ClaudeBridge(launcher, 'owner')
        request = {'action': 'stream', 'owner': 'owner', 'prompt': 'inspect', 'pdfs': [PDF],
                   'images': [['image/png', PNG]], 'tool_mode': True, 'model': 'haiku'}
        proc = MagicMock()
        proc.__enter__.return_value = proc
        proc.wait.return_value = 0
        notify = Mock()
        disconnected = Mock(return_value=False)
        body = {}

        def popen(_argv, *, stdin, **kwargs):
            body.update(json.loads(stdin.read()))
            return proc

        with patch.object(worker.subprocess, 'Popen', side_effect=popen) as spawn, \
                patch.object(worker, 'remove_container') as remove, patch.object(bridge, '_lines') as lines:
            lines.return_value = map(json.dumps, [DELTA, dict(RESULT, structured_output=STRUCTURED)])
            result = bridge.dispatch(request, notify=notify, disconnected=disconnected)
            lines.assert_called_once_with(proc, 185, disconnected)
            cmd = spawn.call_args.args[0]
            remove.assert_called_once_with(cmd[cmd.index('--name') + 1])
        self.assertEqual(result['structured'], STRUCTURED)
        self.assertEqual(body, {'type': 'user', 'message': {'role': 'user', 'content': [
            *wire.attachment_blocks([PDF], [['image/png', PNG]]), {'type': 'text', 'text': 'inspect'},
        ]}})
        launcher.reply_command.assert_called_once_with('owner', model='haiku', tool_mode=True)
        notify.assert_called_once_with({'ready': True})

    def test_dispatch_accepts_explicit_text_mode_defaults(self):
        launcher = Mock()
        launcher.linked_marker.return_value.is_file.return_value = True
        launcher.reply_command.return_value = ['docker', 'run', '--rm']
        bridge = worker.ClaudeBridge(launcher, 'owner')
        proc = MagicMock()
        proc.__enter__.return_value = proc
        proc.wait.return_value = 0
        notify = Mock()
        with patch.object(worker.subprocess, 'Popen', return_value=proc), \
                patch.object(worker, 'remove_container'), patch.object(bridge, '_lines') as lines:
            lines.return_value = map(json.dumps, [DELTA, RESULT])
            result = bridge.dispatch({'action': 'stream', 'owner': 'owner', 'prompt': 'test',
                                      'pdfs': [], 'images': [], 'tool_mode': False}, notify=notify)
            lines.assert_called_once_with(proc, 65, None)
        launcher.reply_command.assert_called_once_with('owner')
        self.assertEqual(result, {'text': RESULT['result'], 'usage': RESULT['usage']})
        self.assertEqual([call.args[0] for call in notify.call_args_list],
                         [{'ready': True}, {'delta': 'raw cli delta'}])

    def test_disconnect_while_reading_kills_cli_and_removes_container(self):
        launcher = Mock()
        launcher.reply_command.return_value = ['docker', 'run', '--rm']
        bridge = worker.ClaudeBridge(launcher, 'owner')
        proc = MagicMock()
        proc.__enter__.return_value = proc
        proc.poll.return_value = None
        disconnected = Mock(side_effect=[False, False, True])
        with patch.object(worker.subprocess, 'Popen', return_value=proc) as spawn, \
                patch.object(worker, 'remove_container') as remove, \
                patch.object(worker.selectors, 'DefaultSelector'):
            with self.assertRaises(ConnectionAbortedError):
                bridge.reply('owner', 'inspect', tool_mode=True, disconnected=disconnected)
            cmd = spawn.call_args.args[0]
            remove.assert_called_once_with(cmd[cmd.index('--name') + 1])
        proc.kill.assert_called_once_with()
        proc.wait.assert_called_once_with()

    def test_bad_requests_do_not_spawn_cli(self):
        launcher = Mock()
        launcher.linked_marker.return_value.is_file.return_value = True
        bridge = worker.ClaudeBridge(launcher, 'owner')
        request = {'action': 'stream', 'owner': 'owner', 'prompt': 'test'}
        for invalid in [{'owner': 'somebody else'}, {'tool_mode': 'true'}, {'pdfs': None},
                        {'images': [['image/png', JPEG]]}, {'model': 'invalid'}, {'effort': 'unapproved'}]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                bridge.dispatch(dict(request, **invalid))
        with self.assertRaises(ConnectionAbortedError):
            bridge.dispatch(request, disconnected=lambda: True)
        launcher.reply_command.assert_not_called()
