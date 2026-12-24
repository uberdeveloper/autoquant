"""Tests for local_bridge.py — the local chat bridge. Each message runs
through a coder + reviewer pipeline via the opencode CLI; the CLI is never
invoked in tests, only arg/parse/format logic and the FastAPI handlers with
the runner monkeypatched."""
import asyncio
import importlib.util
import json
from pathlib import Path

import pytest
from fastapi import HTTPException

ROOT = Path(__file__).resolve().parent.parent


def load_module():
    spec = importlib.util.spec_from_file_location(
        "local_bridge", ROOT / "local_bridge.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TestArgs:
    def test_coder_gets_the_coder_model_and_tool_use(self):
        ws = load_module()
        args = ws.build_opencode_args("hello", ws.CODER_MODEL, auto=True)
        assert args == ["run", "--model", ws.CODER_MODEL, "--auto", "hello"]

    def test_reviewer_runs_without_tool_use(self):
        ws = load_module()
        args = ws.build_opencode_args("review this", ws.REVIEWER_MODEL,
                                      auto=False)
        assert args == ["run", "--model", ws.REVIEWER_MODEL,
                        "review this"]


class TestParse:
    def test_plain_text_reply_passes_through(self):
        ws = load_module()
        out = ws.parse_reply("7 backtests\n")
        assert out == {"reply": "7 backtests", "sessionId": None}

    def test_whitespace_only_output_raises(self):
        ws = load_module()
        with pytest.raises(ws.CLIError, match="empty"):
            ws.parse_reply("  \n  ")

    def test_ansi_error_banner_raises(self):
        """opencode prints failure banners (ANSI-styled) and exits 0 when
        piped; a banner must never become the saved reply."""
        ws = load_module()
        banner = (
            "\x1b[0m\n> build · deepseek-v4.1-flash\n\x1b[0m\n"
            "\x1b[91m\x1b[1mError: \x1b[0mThis API key can't call models\n"
        )
        with pytest.raises(ws.CLIError, match="can't call models"):
            ws.parse_reply(banner)

    def test_bare_error_line_raises(self):
        ws = load_module()
        with pytest.raises(ws.CLIError, match="boom"):
            ws.parse_reply("Error: boom\n")

    def test_reply_mentioning_errors_still_passes(self):
        """A genuine answer that discusses errors is not a banner."""
        ws = load_module()
        out = ws.parse_reply(
            "The run failed with Error: timeout after 300s. "
            "See results/failed.jsonl.\n")
        assert out["reply"].startswith("The run failed")

    def test_ansi_is_stripped_from_clean_replies(self):
        ws = load_module()
        out = ws.parse_reply("\x1b[1mbold-ish\x1b[0m answer\n")
        assert out == {"reply": "bold-ish answer", "sessionId": None}


class TestHistory:
    """Transcripts persisted inside the repo workspace (data/chat)."""

    def store(self, monkeypatch, tmp_path):
        ws = load_module()
        monkeypatch.setattr(ws, "CHAT_DIR", tmp_path / "chat")
        return ws

    def test_turns_are_saved_with_a_title_from_the_question(
            self, monkeypatch, tmp_path):
        ws = self.store(monkeypatch, tmp_path)
        ws.save_turn("abc", "user", "how many runs?")
        ws.save_turn("abc", "assistant", "7 backtests")
        chat = ws.load_chat("abc")
        assert chat["title"] == "how many runs?"
        assert [m["role"] for m in chat["messages"]] == [
            "user", "assistant"]
        assert chat["messages"][1]["text"] == "7 backtests"

    def test_long_question_is_truncated_for_the_title(
            self, monkeypatch, tmp_path):
        ws = self.store(monkeypatch, tmp_path)
        ws.save_turn("abc", "user", "x" * 200)
        assert ws.load_chat("abc")["title"] == "x" * ws.TITLE_MAX

    def test_chats_are_listed_newest_first(self, monkeypatch, tmp_path):
        ws = self.store(monkeypatch, tmp_path)
        for sid, at in (("old", "2026-01-01T00:00:00+00:00"),
                        ("new", "2026-01-02T00:00:00+00:00")):
            path = ws.CHAT_DIR / f"{sid}.json"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps({
                "sessionId": sid, "title": sid, "updated": at,
                "messages": [{"role": "user", "text": "q"}]}))
        assert [c["sessionId"] for c in ws.list_chats()] == ["new", "old"]
        assert ws.list_chats()[0]["messageCount"] == 1

    def test_empty_store_lists_nothing(self, monkeypatch, tmp_path):
        ws = self.store(monkeypatch, tmp_path)
        assert ws.list_chats() == []

    def test_unknown_chat_is_none(self, monkeypatch, tmp_path):
        ws = self.store(monkeypatch, tmp_path)
        assert ws.load_chat("missing") is None

    def test_unsafe_session_id_is_rejected(self, monkeypatch, tmp_path):
        ws = self.store(monkeypatch, tmp_path)
        with pytest.raises(ValueError):
            ws.save_turn("../../escape", "user", "hi")

    def test_corrupt_file_is_skipped_in_the_list(
            self, monkeypatch, tmp_path):
        ws = self.store(monkeypatch, tmp_path)
        ws.CHAT_DIR.mkdir(parents=True)
        (ws.CHAT_DIR / "bad.json").write_text("{not json")
        assert ws.list_chats() == []


class TestSeedContext:
    def test_first_message_embeds_digest(self, tmp_path):
        ws = load_module()
        digest = "ARTIFACT COUNTS: 151 articles"
        msg = ws.seed_message("how many runs?", digest)
        assert digest in msg and "how many runs?" in msg

    def test_seed_wraps_message(self, tmp_path):
        ws = load_module()
        msg = ws.seed_message("how many runs?", "DIGEST")
        assert "how many runs?" in msg and "DIGEST" in msg

    def test_seed_replays_earlier_turns_when_given_them(self, tmp_path):
        ws = load_module()
        msg = ws.seed_message("and now?", "DIGEST", "User: ping")
        assert "User: ping" in msg and "DIGEST" in msg

    def test_seed_tells_the_model_how_to_serve_charts(self, tmp_path):
        ws = load_module()
        msg = ws.seed_message("show the equity curve", "DIGEST")
        assert "data/chat/attachments/" in msg
        assert "![<title>](/attachments/" in msg
        for chart in ("equity curve", "drawdown", "underwater", "heatmap"):
            assert chart in msg


class TestAPI:
    """Handlers called directly (no HTTP layer) with the runner monkeypatched."""

    def setup_method(self):
        self.ws = load_module()

    def request(self):
        from starlette.requests import Request
        return Request({
            "type": "http", "method": "POST", "path": "/api/chat",
            "headers": [(b"host", b"127.0.0.1:8787")],
            "query_string": b"", "server": ("127.0.0.1", 8787),
        })

    def call(self, monkeypatch, body, runner, tmp_path):
        monkeypatch.setattr(self.ws, "CHAT_DIR", tmp_path / "chat")
        monkeypatch.setattr(self.ws, "run_chat", runner)
        monkeypatch.setattr(self.ws, "load_digest", lambda: "DIGEST")
        return asyncio.run(
            self.ws.chat(self.ws.ChatBody(**body), self.request()))

    def test_chat_roundtrip(self, monkeypatch, tmp_path):
        calls = []

        async def runner(message, question):
            calls.append((message, question))
            return {"reply": "PONG", "sessionId": None}

        out = self.call(monkeypatch, {"message": "hi"}, runner, tmp_path)
        assert out["reply"] == "PONG"
        assert calls[0][1] == "hi"  # the reviewer sees the raw question
        assert "DIGEST" in calls[0][0] and "hi" in calls[0][0]  # seeded

    def test_new_chats_get_a_session_id_and_are_saved(
            self, monkeypatch, tmp_path):
        async def runner(message, question):
            return {"reply": "PONG", "sessionId": None}

        out = self.call(monkeypatch, {"message": "hi"}, runner, tmp_path)
        assert self.ws.SESSION_ID.match(out["sessionId"])
        chat = self.ws.load_chat(out["sessionId"])
        assert [m["text"] for m in chat["messages"]] == ["hi", "PONG"]
        assert chat["title"] == "hi"

    def test_continuing_a_conversation_replays_the_transcript(
            self, monkeypatch, tmp_path):
        calls = []
        ws = self.ws
        monkeypatch.setattr(ws, "CHAT_DIR", tmp_path / "chat")
        ws.save_turn("browser-test", "user", "ping")
        ws.save_turn("browser-test", "assistant", "PONG from the test bridge")

        async def runner(message, question):
            calls.append((message, question))
            return {"reply": "PONG", "sessionId": None}

        monkeypatch.setattr(ws, "run_chat", runner)
        monkeypatch.setattr(ws, "load_digest", lambda: "DIGEST")
        out = asyncio.run(ws.chat(
            ws.ChatBody(message="why?", sessionId="browser-test"),
            self.request()))

        message, question = calls[0]
        assert question == "why?"
        assert "DIGEST" in message
        assert "PONG from the test bridge" in message  # context kept
        assert "why?" in message
        assert out["sessionId"] == "browser-test"  # same thread, not a new one
        assert [m["text"] for m in ws.load_chat("browser-test")["messages"]] \
            == ["ping", "PONG from the test bridge", "why?", "PONG"]

    def test_replay_keeps_the_newest_turns_within_the_cap(self, monkeypatch,
                                                          tmp_path):
        ws = self.ws
        monkeypatch.setattr(ws, "CHAT_DIR", tmp_path / "chat")
        monkeypatch.setattr(ws, "REPLAY_MAX_CHARS", 40)
        ws.save_turn("browser-test", "user", "old question " * 10)
        ws.save_turn("browser-test", "assistant", "fresh answer")

        history = ws.history_text("browser-test")
        assert "fresh answer" in history
        assert "old question" not in history

    def test_history_failure_does_not_lose_the_reply(
            self, monkeypatch, tmp_path):
        async def runner(message, question):
            return {"reply": "PONG", "sessionId": None}

        monkeypatch.setattr(self.ws, "CHAT_DIR", tmp_path / "chat")
        monkeypatch.setattr(self.ws, "run_chat", runner)
        monkeypatch.setattr(self.ws, "load_digest", lambda: "DIGEST")

        def broken(*args, **kwargs):
            raise OSError("disk full")

        monkeypatch.setattr(self.ws, "save_turn", broken)
        out = asyncio.run(self.ws.chat(self.ws.ChatBody(message="hi"),
                                       self.request()))
        assert out["reply"] == "PONG"

    def test_attachment_links_become_absolute_bridge_urls(
            self, monkeypatch, tmp_path):
        async def runner(message, question):
            return {"reply": "![equity curve](/attachments/equity.png)",
                    "sessionId": None}

        out = self.call(monkeypatch, {"message": "chart"}, runner, tmp_path)
        assert out["reply"] == ("![equity curve]"
                                "(http://127.0.0.1:8787/attachments/"
                                "equity.png)")

    def test_replied_links_that_are_already_absolute_are_kept(
            self, monkeypatch, tmp_path):
        async def runner(message, question):
            return {"reply": "![x](https://elsewhere/img.png)",
                    "sessionId": None}

        out = self.call(monkeypatch, {"message": "chart"}, runner, tmp_path)
        assert out["reply"] == "![x](https://elsewhere/img.png)"

    def test_chats_endpoint_lists_saved_conversations(
            self, monkeypatch, tmp_path):
        ws = self.ws
        monkeypatch.setattr(ws, "CHAT_DIR", tmp_path / "chat")
        ws.save_turn("abc", "user", "hi")
        ws.save_turn("abc", "assistant", "PONG")
        assert [c["sessionId"] for c in ws.chats()] == ["abc"]

    def test_chat_transcript_endpoint(self, monkeypatch, tmp_path):
        ws = self.ws
        monkeypatch.setattr(ws, "CHAT_DIR", tmp_path / "chat")
        ws.save_turn("abc", "user", "hi")
        assert [m["text"] for m in ws.chat_transcript("abc")["messages"]] \
            == ["hi"]

    def test_unknown_transcript_is_404(self, monkeypatch, tmp_path):
        monkeypatch.setattr(self.ws, "CHAT_DIR", tmp_path / "chat")
        with pytest.raises(HTTPException) as raised:
            self.ws.chat_transcript("missing")
        assert raised.value.status_code == 404

    def test_unsafe_transcript_id_is_400(self, monkeypatch, tmp_path):
        monkeypatch.setattr(self.ws, "CHAT_DIR", tmp_path / "chat")
        with pytest.raises(HTTPException) as raised:
            self.ws.chat_transcript("../../etc/passwd")
        assert raised.value.status_code == 400

    def test_cli_failure_maps_to_502(self, monkeypatch, tmp_path):
        async def runner(message, question):
            raise self.ws.CLIError("boom from cli")
        with pytest.raises(HTTPException) as raised:
            self.call(monkeypatch, {"message": "hi"}, runner, tmp_path)
        assert raised.value.status_code == 502
        assert "boom" in raised.value.detail

    def test_concurrent_exchanges_do_not_lose_turns(self, monkeypatch,
                                                    tmp_path):
        import threading
        ws = self.ws
        monkeypatch.setattr(ws, "CHAT_DIR", tmp_path / "chat")

        def exchange(n):
            with ws._save_lock("abc"):
                ws.record_turn("abc", f"q{n}", f"a{n}")

        threads = [threading.Thread(target=exchange, args=(n,))
                   for n in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        assert len(ws.load_chat("abc")["messages"]) == 4

    def test_rejects_empty_message(self, monkeypatch, tmp_path):
        with pytest.raises(HTTPException) as raised:
            self.call(monkeypatch, {"message": "   "}, lambda *a: {},
                      tmp_path)
        assert raised.value.status_code == 400

    def test_rejects_flag_like_session_id_before_running(self, monkeypatch,
                                                         tmp_path):
        calls = []

        async def runner(message, question):
            calls.append((message, question))
            return {"reply": "x", "sessionId": None}

        monkeypatch.setattr(self.ws, "run_chat", runner)
        with pytest.raises(HTTPException) as raised:
            asyncio.run(self.ws.chat(
                self.ws.ChatBody(message="hi", sessionId="--help"),
                self.request()))
        assert raised.value.status_code == 400
        assert calls == []


class TestPipeline:
    """Coder drafts, reviewer corrects; failures degrade gracefully."""

    def setup_method(self):
        self.ws = load_module()

    def install(self, monkeypatch, coder_reply, reviewer_reply,
                reviewer_error=None):
        calls = []
        ws = self.ws

        async def fake_run(message, model, auto=False):
            calls.append({"message": message, "model": model, "auto": auto})
            if model == ws.REVIEWER_MODEL:
                if reviewer_error is not None:
                    raise ws.CLIError(reviewer_error)
                return {"reply": reviewer_reply, "sessionId": None}
            return {"reply": coder_reply, "sessionId": None}

        monkeypatch.setattr(ws, "run_opencode", fake_run)
        return calls

    def test_reviewer_output_is_the_final_reply(self, monkeypatch):
        calls = self.install(monkeypatch, "draft answer", "reviewed answer")
        out = asyncio.run(self.ws.run_chat("seeded question", "question"))
        assert out == {"reply": "reviewed answer", "sessionId": None}
        assert [c["model"] for c in calls] == [self.ws.CODER_MODEL,
                                               self.ws.REVIEWER_MODEL]
        assert [c["auto"] for c in calls] == [True, False]
        assert "draft answer" in calls[1]["message"]  # reviewer sees it
        assert "question" in calls[1]["message"]

    def test_reviewer_failure_keeps_the_coder_draft(self, monkeypatch):
        self.install(monkeypatch, "draft answer", None,
                     reviewer_error="reviewer exploded")
        out = asyncio.run(self.ws.run_chat("seeded question", "question"))
        assert out == {"reply": "draft answer", "sessionId": None}

    def test_coder_failure_fails_the_exchange(self, monkeypatch):
        ws = self.ws

        async def broken(message, model, auto=False):
            raise ws.CLIError("coder exploded")

        monkeypatch.setattr(ws, "run_opencode", broken)
        with pytest.raises(ws.CLIError, match="coder exploded"):
            asyncio.run(ws.run_chat("seeded question", "question"))


class TestRunOpenCode:
    class FakeProc:
        def __init__(self, stdout=b"", stderr=b"", code=0, delay=0.0):
            self.stdout, self.stderr, self.code = stdout, stderr, code
            self.returncode = code
            self.delay = delay
            self.pid = 4242
            self.killed = False

        async def communicate(self):
            if self.delay:
                await asyncio.sleep(self.delay)
            return self.stdout, self.stderr

        async def wait(self):
            return self.code

        def kill(self):
            self.killed = True

    def install(self, monkeypatch, proc):
        ws = load_module()

        async def fake_exec(*args, **kwargs):
            return proc

        monkeypatch.setattr(ws.asyncio, "create_subprocess_exec", fake_exec)
        return ws

    def test_missing_cli_is_a_cli_error(self, monkeypatch):
        ws = load_module()

        async def missing(*args, **kwargs):
            raise FileNotFoundError

        monkeypatch.setattr(ws.asyncio, "create_subprocess_exec", missing)
        with pytest.raises(ws.CLIError, match="not found"):
            asyncio.run(ws.run_opencode("hi", ws.CODER_MODEL, auto=True))

    def test_nonzero_exit_surfaces_stderr(self, monkeypatch):
        proc = self.FakeProc(stderr=b"bad cli", code=2)
        ws = self.install(monkeypatch, proc)
        with pytest.raises(ws.CLIError, match="bad cli"):
            asyncio.run(ws.run_opencode("hi", ws.CODER_MODEL, auto=True))

    def test_empty_output_is_a_cli_error(self, monkeypatch):
        proc = self.FakeProc(stdout=b"   \n", code=0)
        ws = self.install(monkeypatch, proc)
        with pytest.raises(ws.CLIError, match="empty"):
            asyncio.run(ws.run_opencode("hi", ws.CODER_MODEL, auto=True))

    def test_concurrent_invocations_do_not_overlap(self, monkeypatch):
        """opencode's own state database fails under parallel processes
        ("database is locked"); the bridge must serialize CLI calls."""
        ws = load_module()
        in_flight = 0
        peak = 0

        class SlowProc:
            pid = 4242
            returncode = 0
            killed = False

            async def communicate(self):
                nonlocal in_flight, peak
                in_flight += 1
                peak = max(peak, in_flight)
                await asyncio.sleep(0.05)
                in_flight -= 1
                return b"reply", b""

            async def wait(self):
                return 0

            def kill(self):
                self.killed = True

        async def fake_exec(*args, **kwargs):
            return SlowProc()

        monkeypatch.setattr(ws.asyncio, "create_subprocess_exec", fake_exec)

        async def two_at_once():
            return await asyncio.gather(
                ws.run_opencode("a", ws.CODER_MODEL, auto=True),
                ws.run_opencode("b", ws.REVIEWER_MODEL, auto=False),
            )

        out = asyncio.run(two_at_once())
        assert [r["reply"] for r in out] == ["reply", "reply"]
        assert peak == 1

    def test_timeout_kills_the_process_group(self, monkeypatch):
        proc = self.FakeProc(delay=1.0)
        ws = self.install(monkeypatch, proc)
        killed = []
        monkeypatch.setattr(ws, "TIMEOUT_S", 0.01)
        monkeypatch.setattr(ws.os, "getpgid", lambda pid: pid)
        monkeypatch.setattr(ws.os, "killpg",
                            lambda pgid, sig: killed.append(pgid))
        with pytest.raises(ws.CLIError, match="timed out"):
            asyncio.run(ws.run_opencode("hi", ws.CODER_MODEL, auto=True))
        assert killed == [proc.pid]


class TestBodyLimit:
    def request(self, content_length: str | None, *, host="127.0.0.1:8787",
                content_type="application/json"):
        from starlette.requests import Request
        headers = [(b"host", host.encode()), (b"content-type",
                                              content_type.encode())]
        if content_length is not None:
            headers.append((b"content-length", content_length.encode()))
        return Request({"type": "http", "method": "POST",
                        "path": "/api/chat", "headers": headers,
                        "query_string": b""})

    def test_oversized_body_is_413(self):
        ws = load_module()
        sentinel = object()

        async def call_next(request):
            return sentinel

        response = asyncio.run(ws.limit_body(
            self.request(str(ws.MAX_BODY_BYTES + 1)), call_next))
        assert response.status_code == 413

    def test_invalid_content_length_is_400(self):
        ws = load_module()

        async def call_next(request):
            return object()

        response = asyncio.run(ws.limit_body(self.request("nope"), call_next))
        assert response.status_code == 400

    def test_normal_request_passes_through(self):
        ws = load_module()
        sentinel = object()

        async def call_next(request):
            return sentinel

        assert asyncio.run(ws.limit_body(self.request("42"), call_next)) is sentinel


class TestGuard:
    """Loopback-host and JSON-content-type checks (CSRF / DNS rebinding)."""

    def request(self, *, method="POST", host="127.0.0.1:8787",
                content_type="application/json", content_length="42"):
        from starlette.requests import Request
        headers = [(b"host", host.encode()), (b"content-type",
                                              content_type.encode())]
        if content_length is not None:
            headers.append((b"content-length", content_length.encode()))
        return Request({"type": "http", "method": method,
                        "path": "/api/chat", "headers": headers,
                        "query_string": b""})

    def guard(self, **kw):
        ws = load_module()
        sentinel = object()

        async def call_next(request):
            return sentinel

        response = asyncio.run(ws.limit_body(self.request(**kw), call_next))
        return None if response is sentinel else response.status_code

    def test_foreign_host_is_403(self):
        assert self.guard(host="attacker.com") == 403

    def test_local_ip_is_403(self):
        assert self.guard(host="192.168.1.5:8787") == 403

    def test_bracketed_ipv6_loopback_passes(self):
        assert self.guard(host="[::1]:8787") is None

    def test_bare_ipv6_loopback_passes(self):
        assert self.guard(host="::1") is None

    def test_get_passes_without_content_type(self):
        assert self.guard(method="GET", content_type="") is None

    def test_post_text_plain_is_415(self):
        assert self.guard(content_type="text/plain") == 415

    def test_post_without_content_length_is_411(self):
        assert self.guard(content_length=None) == 411


class TestDigest:
    def test_reads_the_split_workspace_file(self, monkeypatch, tmp_path):
        ws = load_module()
        snapshot = tmp_path / "snapshot.json"
        snapshot.write_text(json.dumps({
            "generatedAt": "2026-01-01", "counts": {"articles": 2}}))
        (tmp_path / "workspace.json").write_text(json.dumps({
            "runs": [{"slug": "s1", "status": "ok", "netSharpe": 1.2}],
            "failed": [], "specs": [{"slug": "sp"}], "catalogCount": 3}))
        monkeypatch.setattr(ws, "DIGEST_PATH", snapshot)
        digest = ws.load_digest()
        assert "s1" in digest and "3 data series" in digest


def test_corrupt_snapshot_degrades_to_a_fallback(monkeypatch, tmp_path):
    ws = load_module()
    (tmp_path / "snapshot.json").write_text("not json")
    monkeypatch.setattr(ws, "DIGEST_PATH", tmp_path / "snapshot.json")
    assert ws.load_digest()


def test_malformed_workspace_entries_do_not_crash(monkeypatch, tmp_path):
    ws = load_module()
    (tmp_path / "snapshot.json").write_text(json.dumps(
        {"generatedAt": "x", "counts": {}}))
    (tmp_path / "workspace.json").write_text(json.dumps(
        {"runs": ["oops"], "failed": ["x"], "specs": [1]}))
    monkeypatch.setattr(ws, "DIGEST_PATH", tmp_path / "snapshot.json")
    assert ws.load_digest()


class TestCorsPreflight:
    """Chrome sends a Private Network Access preflight when the deployed
    HTTPS app fetches the loopback bridge; if it is not answered, every
    chat request from https://autoquant-blush.vercel.app is blocked."""

    DEPLOYED = "https://autoquant-blush.vercel.app"

    def preflight(self, ws, private_network: bool) -> tuple[int, dict]:
        headers = [
            # real Chrome preflights carry Host, so the request crosses the
            # loopback-host gate before CORSMiddleware answers it
            (b"host", b"127.0.0.1:8787"),
            (b"origin", self.DEPLOYED.encode()),
            (b"access-control-request-method", b"POST"),
            (b"access-control-request-headers", b"content-type"),
        ]
        if private_network:
            headers.append(
                (b"access-control-request-private-network", b"true"))
        messages: list = []

        async def receive():
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message):
            messages.append(message)

        scope = {"type": "http", "method": "OPTIONS", "path": "/api/chat",
                 "headers": headers, "query_string": b""}
        asyncio.run(ws.app(scope, receive, send))
        start = next(m for m in messages
                     if m["type"] == "http.response.start")
        heads = {k.decode().lower(): v.decode() for k, v in start["headers"]}
        return start["status"], heads

    def test_private_network_preflight_from_the_deployed_origin(self):
        status, headers = self.preflight(load_module(), True)
        assert status == 200
        assert headers["access-control-allow-origin"] == self.DEPLOYED
        assert headers["access-control-allow-private-network"] == "true"

    def test_plain_preflight_still_allows_the_deployed_origin(self):
        status, headers = self.preflight(load_module(), False)
        assert status == 200
        assert headers["access-control-allow-origin"] == self.DEPLOYED
