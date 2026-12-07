"""Private Claude adapter tests, with no account or external services needed."""
import io
import json
import unittest
from unittest.mock import patch

from gamma.ai_protocols.claude_private import MODEL, MAX_TOOL_CALLS, PrivateClaude
from gamma.local_agents import claude_private_client as worker


class Reply:
    def __init__(self, tool_mode, *frames):
        self.tool_mode = tool_mode
        self._frames = frames

    def frames(self):
        return iter(self._frames)


class PrivateClaudeTest(unittest.TestCase):
    def setUp(self):
        self.protocol = PrivateClaude()

    def test_native_parts_and_tool_result_keep_turn_associations(self):
        tools = [{"name": "view_pdf_page", "description": "Read a page", "parameters": {"type": "object"}}]
        image = lambda value: ("image/png", value)
        messages = [
            {"role": "user", "content": "Read the paper", "files": ["library-pdf"], "images": [image("past")]},
            {"role": "assistant", "content": "Reply"},
            {"role": "user", "content": "Read this part", "images": [image("current")]},
        ]
        with patch.object(worker, "LiveReply") as live:
            self.protocol.open_local({"owner": "owner"}, messages, "Instructions", "Claude Sonnet",
                                     ["uploaded-pdf"], [image("crop")], tools)
            first_args = live.call_args
            call = {"id": "call_sample", "name": "view_pdf_page", "arguments": {"pdf_page": 1}}
            messages.extend([
                {"role": "assistant", "content": "", "tool_calls": [call]},
                {"role": "tool", "call_id": call["id"], "content": "Page result", "images": [image("tool")]},
            ])
            self.protocol.open_local({"owner": "owner"}, messages, "Instructions", "Claude Sonnet",
                                     ["uploaded-pdf"], [image("crop")], tools)
        owner, prompt = live.call_args.args
        self.assertEqual(owner, "owner")
        self.assertEqual(first_args.kwargs["images"], [image("past"), image("current"), image("crop")])
        self.assertEqual(live.call_args.kwargs, {"model": "sonnet", "tool_mode": True,
                                                "pdfs": ["library-pdf", "uploaded-pdf"],
                                                "images": [image("past"), image("current"), image("crop"), image("tool")]})
        serialized = json.loads(prompt.splitlines()[-1])
        self.assertEqual(serialized["system"], "Instructions")
        self.assertEqual(serialized["tools"], tools)
        turns = serialized["conversation"]
        self.assertEqual(turns[0], {"role": "user", "content": "Read the paper", "pdfs": [1], "images": [1]})
        self.assertEqual(turns[2], {"role": "user", "content": "Read this part", "pdfs": [2], "images": [2, 3]})
        self.assertEqual(turns[3]["tool_calls"], [call])
        self.assertEqual(turns[4], {"role": "tool", "call_id": "call_sample", "content": "Page result", "images": [4]})
        self.assertNotIn("uploaded-pdf", prompt)

    def test_structured_events_only_expose_final_text_and_parsed_calls(self):
        calls = [{"id": "duplicate", "name": "read_page", "arguments": {"page_id": "p"}}] * 2
        events = list(self.protocol.events(Reply(True,
            ("delta", '{"raw_json":'), ("result", {"text": "", "structured": {"text": "", "tool_calls": calls},
                                                  "usage": {"input_tokens": 4, "output_tokens": 3}}))))
        self.assertEqual([kind for kind, _ in events], ["tool", "tool", "usage", "stop"])
        first, second = events[0][1], events[1][1]
        self.assertEqual(first["arguments"], {"page_id": "p"})
        self.assertNotEqual(first["id"], second["id"])
        self.assertEqual(events[-2][1]["input"], 4)
        self.assertEqual(events[-1], ("stop", "tool_use"))
        self.assertEqual(list(self.protocol.events(Reply(True,
            ("result", {"text": "Done", "structured": {"text": "Done", "tool_calls": []}})))), [("text", "Done"), ("stop", "stop")])

    def test_malformed_structured_result_leaks_no_partial_events(self):
        for calls in (None, [{"name": "read_page", "arguments": "{}"}], [{}] * (MAX_TOOL_CALLS + 1)):
            with self.subTest(calls=calls):
                events = self.protocol.events(Reply(True, ("result", {"text": "Not emitted", "structured": {"text": "Not emitted", "tool_calls": calls}})))
                with self.assertRaises(ValueError):
                    next(events)

    def test_plain_text_streaming_unchanged(self):
        events = self.protocol.events(Reply(False, ("delta", "hel"), ("result", {"text": "hello"})))
        self.assertEqual(list(events), [("text", "hel"), ("text", "lo"), ("stop", "stop")])

    def test_worker_request_limit_and_owner_checks_precede_socket_open(self):
        with (patch.object(worker, "_owner_matches", return_value=False),
              patch.object(worker.socket, "socket") as socket):
            with self.assertRaises(PermissionError):
                worker.LiveReply("not-owner", "prompt")
            socket.assert_not_called()
        with (patch.object(worker, "_owner_matches", return_value=True),
              patch.object(worker, "_socket_path", return_value="private"),
              patch.object(worker, "MAX_REQUEST", 64), patch.object(worker.socket, "socket") as socket):
            with self.assertRaises(worker.RequestTooLarge):
                worker.LiveReply("owner", "prompt", pdfs=["x" * 80])
            socket.assert_not_called()

    def test_socket_request_carries_lists_and_tool_mode(self):
        with (patch.object(worker, "_owner_matches", return_value=True),
              patch.object(worker, "_socket_path", return_value="private"),
              patch.object(worker.socket, "socket") as socket):
            sock = socket.return_value
            sock.makefile.return_value = io.BytesIO(b'{"ready":true}\n'
                b'{"result":{"text":"done","tool_calls":[]}}\n')
            reply = worker.LiveReply("owner", "prompt", pdfs=["pdf"], images=[("image/png", "image")], tool_mode=True)
            try:
                self.assertEqual(list(reply.frames()), [("result", {"text": "done", "tool_calls": []})])
            finally:
                reply.close()
            sock.settimeout.assert_called_once_with(205)
            data = json.loads(sock.sendall.call_args.args[0])
            self.assertEqual(data, {"owner": "owner", "action": "stream", "prompt": "prompt",
                                    "pdfs": ["pdf"], "images": [["image/png", "image"]], "tool_mode": True})

    def test_worker_attachment_caps_check_count_and_decoded_length(self):
        image = ("image/png", "AAAA")
        with patch.object(worker, "_connect") as connect:
            for fields, kind in (({"pdfs": ["AAAA"] * (worker.MAX_PDFS + 1)}, "pdf"),
                                 ({"images": [image] * (worker.MAX_IMAGES + 1)}, "image")):
                with self.assertRaises(worker.AttachmentTooLarge) as error:
                    worker.LiveReply("owner", "prompt", **fields)
                self.assertEqual(error.exception.kind, kind)
            with patch.object(worker, "MAX_PDF_BYTES", 2), patch.object(worker, "MAX_IMAGE_BYTES", 2):
                with self.assertRaises(worker.AttachmentTooLarge) as error:
                    worker.LiveReply("owner", "prompt", pdfs=["AA==", "AAA="])
                self.assertEqual(error.exception.kind, "pdf")
                with self.assertRaises(worker.AttachmentTooLarge) as error:
                    worker.LiveReply("owner", "prompt", images=[image])
                self.assertEqual(error.exception.kind, "image")
            connect.assert_not_called()
        combined = 4 * ((worker.MAX_PDF_BYTES + 2) // 3 + (worker.MAX_IMAGE_BYTES + 2) // 3)
        self.assertGreater(worker.MAX_REQUEST, combined + worker.MAX_PROMPT)

    def test_prompt_limit_precedes_worker_and_catalog_offers_attachments(self):
        with patch.object(worker, "MAX_PROMPT", 1), patch.object(worker, "LiveReply") as live:
            with self.assertRaises(worker.RequestTooLarge):
                self.protocol.open_local({"owner": "owner"}, [{"role": "user", "content": "Hi"}], "", MODEL)
            live.assert_not_called()
        self.assertTrue(self.protocol.native_pdf)
        self.assertTrue(all(m["images"] for m in self.protocol.local_models))


if __name__ == "__main__":
    unittest.main()
