#!/usr/bin/env python3
"""LOCAL BRIDGE — connects the dashboard's Chat tab to a local coder +
reviewer pipeline (opencode CLI).

Every message runs twice: the coder model drafts the answer, then the
reviewer model returns the corrected reply (the draft is kept if the review
stage fails). The bridge formats prompts, serves the charts the coder
generates under data/chat/attachments/, and saves transcripts under
data/chat/. Runs on 127.0.0.1 by default — not meant for public exposure.

    uv run python local_bridge.py [--port 8787]

Frontend: set VITE_CHAT_BRIDGE_URL (default http://127.0.0.1:8787).
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import re
import signal
import tempfile
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent
DIGEST_PATH = ROOT / "frontend" / "src" / "content" / "snapshot.json"
CHAT_DIR = ROOT / "data" / "chat"
ATTACHMENTS_DIR = CHAT_DIR / "attachments"
# coder drafts the answer (tools on: it may generate charts); the reviewer
# only corrects text. Defaults are opencode free-tier models verified to
# answer with the local opencode auth (2026-11-30) — the opencode-go
# gateway models reject this key with "This API key can't call models".
# Override with AUTOQUANT_CHAT_CODER / AUTOQUANT_CHAT_REVIEWER.
CODER_MODEL = os.environ.get(
    "AUTOQUANT_CHAT_CODER", "opencode/deepseek-v4.1-flash-free")
REVIEWER_MODEL = os.environ.get(
    "AUTOQUANT_CHAT_REVIEWER", "opencode/mimo-v2.6-flash-free")
# single uncontented reviewer calls have been observed at 322-388s on the
# free tier; 300s killed valid reviewer stages and silently degraded
# those exchanges to the raw coder draft
TIMEOUT_S = 600
TITLE_MAX = 60
MAX_MESSAGE_CHARS = 16_000
MAX_BODY_BYTES = 64 * 1024
REPLAY_MAX_TURNS = 20
REPLAY_MAX_CHARS = 8_000
SESSION_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}
log = logging.getLogger("local_bridge")

# Per-session save locks: save_turn is read-modify-write, so two concurrent
# POSTs for the same session would silently lose one exchange.
_save_locks: dict[str, threading.Lock] = {}
_save_locks_guard = threading.Lock()


def _save_lock(session_id: str) -> threading.Lock:
    with _save_locks_guard:
        lock = _save_locks.get(session_id)
        if lock is None:
            lock = _save_locks[session_id] = threading.Lock()
        return lock

app = FastAPI(title="autoquant local bridge")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["https://autoquant-blush.vercel.app"],
    # any local dev port (5173, 4173, 4199, …); non-local origins stay blocked
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
    # Chrome sends a Private Network Access preflight when the deployed
    # HTTPS app fetches this loopback server; without this it blocks every
    # request (and Safari/Firefox ignore it). Still gated by the origin
    # allowlist above.
    allow_private_network=True,
)


@app.middleware("http")
async def limit_body(request: Request, call_next):
    """Guard the bridge before FastAPI parses anything.

    Size cap, then loopback-only access (a browser cannot be trusted to
    enforce CORS on its own: a text/plain cross-site POST would still run,
    and DNS rebinding would make the bridge same-origin), then require
    application/json on POSTs — a browser cannot send that content type
    cross-origin without a preflight, which the CORS policy rejects.
    """
    raw = request.headers.get("content-length")
    if raw is None and request.method == "POST":
        return JSONResponse({"detail": "content-length required"},
                            status_code=411)
    if raw is not None:
        try:
            too_large = int(raw) > MAX_BODY_BYTES
        except ValueError:
            return JSONResponse({"detail": "invalid content-length"},
                                status_code=400)
        if too_large:
            return JSONResponse({"detail": "request body too large"},
                                status_code=413)
    host = request.headers.get("host") or ""
    candidates = {host.strip("[]"), host.rsplit(":", 1)[0].strip("[]")}
    if host and not candidates & LOOPBACK_HOSTS:
        return JSONResponse({"detail": "loopback access only"},
                            status_code=403)
    if request.method == "POST":
        ctype = request.headers.get("content-type", "").split(";")[0].strip()
        if ctype != "application/json":
            return JSONResponse({"detail": "use application/json"},
                                status_code=415)
    return await call_next(request)


class CLIError(Exception):
    """The opencode CLI failed (nonzero exit / empty / unusable output)."""


def build_opencode_args(message: str, model: str, auto: bool) -> list[str]:
    """opencode CLI argv; --auto lets the coder run tools (charts)."""
    args = ["run", "--model", model]
    if auto:
        args.append("--auto")
    args.append(message)
    return args


ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")


def parse_reply(stdout: str) -> dict:
    """The CLI's default output is the reply text itself. opencode prints
    failure banners (ANSI-styled) and still exits 0 when piped, so a
    banner must be detected here before it becomes a saved reply."""
    text = ANSI_RE.sub("", stdout).strip()
    if not text:
        raise CLIError("CLI returned an empty reply")
    lines = text.splitlines()
    error_line = next(
        (ln for ln in lines if ln.startswith("Error:")), None)
    if error_line and (lines[0].startswith("> ")
                       or text.startswith("Error:")):
        raise CLIError(
            "CLI reported an error: "
            f"{error_line.removeprefix('Error: ').strip()}")
    return {"reply": text, "sessionId": None}


# opencode's own state database fails under parallel processes
# ("database is locked"), so its invocations are serialized bridge-wide
_opencode_lock = asyncio.Lock()


async def run_opencode(message: str, model: str, auto: bool = False) -> dict:
    """Spawn the opencode CLI and return its reply text. Serialized: a
    coder and a reviewer (or two concurrent exchanges) must never run
    the CLI at the same time."""
    async with _opencode_lock:
        return await _run_opencode_locked(message, model, auto)


async def _run_opencode_locked(message: str, model: str,
                               auto: bool = False) -> dict:
    try:
        proc = await asyncio.create_subprocess_exec(
            "opencode", *build_opencode_args(message, model, auto),
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            start_new_session=True,
        )
    except FileNotFoundError as exc:
        raise CLIError("opencode CLI not found on PATH") from exc
    try:
        stdout, stderr = await asyncio.wait_for(proc.communicate(), TIMEOUT_S)
    except asyncio.TimeoutError:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            try:
                proc.kill()
            except ProcessLookupError:
                pass
        await proc.wait()
        raise CLIError(f"opencode CLI timed out after {TIMEOUT_S}s") from None
    if proc.returncode != 0:
        raise CLIError((stderr or b"").decode(errors="ignore")[-300:]
                       or f"opencode CLI exited {proc.returncode}")
    return parse_reply(stdout.decode(errors="ignore"))


REVIEW_PROMPT = (
    "You are the reviewer in a coder-reviewer pipeline. The user asked:\n"
    "{question}\n\n"
    "The coder drafted this reply:\n{draft}\n\n"
    "Check the draft for correctness and grounding — wrong numbers, "
    "unsupported claims, broken chart references. Return the final reply "
    "to show the user: the draft with problems fixed, or unchanged if it "
    "is sound. Do not add meta-commentary about the review."
)


async def run_chat(message: str, question: str) -> dict:
    """Coder drafts, reviewer corrects; a reviewer failure keeps the draft."""
    draft = (await run_opencode(message, CODER_MODEL, auto=True))["reply"]
    review_prompt = REVIEW_PROMPT.format(
        question=question[:MAX_MESSAGE_CHARS],
        draft=draft[:MAX_MESSAGE_CHARS])
    try:
        reviewed = await run_opencode(review_prompt, REVIEWER_MODEL)
        reply = reviewed["reply"]
    except CLIError as exc:
        log.warning("reviewer stage failed, keeping the coder draft: %s", exc)
        reply = draft
    return {"reply": reply, "sessionId": None}


def link_attachments(reply: str, base_url: str) -> str:
    """Make chart image links absolute against the bridge's own origin,
    so the browser fetches them from the bridge and not the dashboard."""
    return reply.replace("](/attachments/", f"]({base_url}attachments/")


CHART_RULES = (
    "--- CHARTS ---\n"
    "When the user asks for a chart or plot (equity curve, drawdown, "
    "underwater plot, heatmap, or any other visualization), build it from "
    "the repo's own data: write and run a small matplotlib script, save "
    "the PNG to data/chat/attachments/<descriptive-unique-name>.png, and "
    "embed it in the reply with exactly\n"
    "![<title>](/attachments/<descriptive-unique-name>.png)\n"
    "Never embed or reference any other image path."
)


def seed_message(message: str, digest: str, history: str = "") -> str:
    """Ground the assistant in the digest, replaying earlier turns if any."""
    earlier = (f"--- EARLIER TURNS ---\n{history}\n"
               "--- END EARLIER TURNS ---\n\n" if history else "")
    return (
        "You are AutoQuant's research assistant. Base claims only on the "
        "research snapshot below and the repo's own files — if something is "
        "not there, say so; never invent results, metrics, or citations.\n\n"
        f"{CHART_RULES}\n\n"
        f"--- RESEARCH SNAPSHOT ---\n{digest}\n--- END SNAPSHOT ---\n\n"
        f"{earlier}{message}"
    )


def load_digest() -> str:
    """Compact research digest; grounding is optional, never load-bearing."""
    try:
        return _digest_text()
    except (OSError, json.JSONDecodeError, TypeError, AttributeError) as exc:
        log.warning("could not load digest: %s", exc)
        return ("Research snapshot unavailable. Answer from the question "
                "alone and say you could not load the research snapshot.")


def _digest_text() -> str:
    """Compact research digest from the build-time snapshot."""
    snapshot = json.loads(DIGEST_PATH.read_text())
    counts = snapshot.get("counts", {})
    workspace_path = DIGEST_PATH.with_name("workspace.json")
    try:
        w = json.loads(workspace_path.read_text())
    except (OSError, json.JSONDecodeError):
        w = snapshot.get("workspace", {})
    runs = sorted(w.get("runs", []), key=lambda r: r.get("date") or "",
                  reverse=True)
    latest = "; ".join(
        f"{r.get('slug')} [{r.get('status')} sharpe={r.get('netSharpe')}]"
        for r in runs[:5])
    failed = "; ".join(str(f.get("slug", "")) for f in w.get("failed", [])[:5]
                       if isinstance(f, dict)) or "none"
    specs = "; ".join(s.get("slug", "") for s in w.get("specs", [])[:8])
    return (
        f"Generated {snapshot.get('generatedAt')}. "
        f"Counts: {counts}. "
        f"Latest runs: {latest}. "
        f"Currently failing codegen: {failed}. "
        f"Specs include: {specs}. "
        f"Catalog: {w.get('catalogCount', 0)} data series."
    )


def history_text(session_id: str | None) -> str:
    """Saved turns for a transcript the CLI cannot resume, newest last."""
    if not session_id:
        return ""
    chat = load_chat(session_id) or {"messages": []}
    lines, used = [], 0
    for turn in reversed(chat["messages"][-REPLAY_MAX_TURNS:]):
        text = str(turn.get("text", ""))[:2_000]
        if used + len(text) > REPLAY_MAX_CHARS:
            break
        used += len(text)
        lines.append(f"{turn.get('role', 'user').title()}: {text}")
    return "\n\n".join(reversed(lines))


class ChatBody(BaseModel):
    message: str = Field(min_length=1, max_length=MAX_MESSAGE_CHARS)
    sessionId: str | None = None


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _chat_path(session_id: str) -> Path:
    """Path for a transcript; ids are validated so they stay inside CHAT_DIR."""
    if not SESSION_ID.match(session_id or ""):
        raise ValueError(f"invalid session id: {session_id!r}")
    return CHAT_DIR / f"{session_id}.json"


def _title(question: str) -> str:
    return " ".join(question.split())[:TITLE_MAX]


def load_chat(session_id: str) -> dict | None:
    """A saved transcript, or None when it is missing or unreadable."""
    try:
        data = json.loads(_chat_path(session_id).read_text())
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(data, dict) or not isinstance(data.get("messages"), list):
        return None
    return data


def save_turn(session_id: str, role: str, text: str) -> None:
    """Append one turn to a transcript stored inside the repo workspace."""
    path = _chat_path(session_id)
    chat = load_chat(session_id) or {
        "sessionId": session_id, "title": "", "created": _now(),
        "messages": [],
    }
    chat["messages"].append({"role": role, "text": text, "at": _now()})
    if not chat.get("title") and role == "user":
        chat["title"] = _title(text)
    chat["updated"] = _now()
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    # Replace atomically so a crash cannot leave a half-written transcript
    with tempfile.NamedTemporaryFile(
            "w", dir=path.parent, delete=False, suffix=".tmp") as tmp:
        json.dump(chat, tmp)
        tmp_path = Path(tmp.name)
    os.chmod(tmp_path, 0o600)
    os.replace(tmp_path, path)


def list_chats() -> list[dict]:
    """Saved conversations, most recently active first."""
    if not CHAT_DIR.is_dir():
        return []
    chats = []
    for path in CHAT_DIR.glob("*.json"):
        try:
            chat = load_chat(path.stem)
        except ValueError:
            continue
        if chat is None:
            continue
        chats.append({
            "sessionId": chat.get("sessionId") or path.stem,
            "title": chat.get("title") or path.stem,
            "updated": chat.get("updated"),
            "messageCount": len(chat["messages"]),
        })
    chats.sort(key=lambda c: c.get("updated") or "", reverse=True)
    return chats


def record_turn(session_id: str | None, question: str, reply: str) -> None:
    """Save the exchange; a storage problem must never lose the reply."""
    if not session_id:
        return
    try:
        save_turn(session_id, "user", question)
        save_turn(session_id, "assistant", reply)
    except (OSError, ValueError) as exc:
        log.warning("could not save chat history: %s", exc)


@app.get("/api/health")
def health() -> dict:
    return {"ok": True}


@app.get("/api/chats")
def chats() -> list[dict]:
    return list_chats()


@app.get("/api/chats/{session_id}")
def chat_transcript(session_id: str) -> dict:
    try:
        chat = load_chat(session_id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    if chat is None:
        raise HTTPException(404, "no such chat")
    return chat


@app.post("/api/chat")
async def chat(body: ChatBody, request: Request) -> dict:
    if not body.message.strip():
        raise HTTPException(400, "message must not be empty")
    if body.sessionId is not None and not SESSION_ID.match(body.sessionId):
        raise HTTPException(400, "invalid session id")
    question = body.message.strip()
    session_id = body.sessionId or uuid.uuid4().hex[:16]
    # the CLI thread has no resumable id here: conversation memory is
    # replayed from the saved transcript on every turn
    message = seed_message(question, load_digest(), history_text(session_id))
    try:
        out = await run_chat(message, question)
    except CLIError as exc:
        raise HTTPException(502, str(exc)) from exc
    out["reply"] = link_attachments(out["reply"], str(request.base_url))
    out["sessionId"] = session_id
    with _save_lock(session_id):
        record_turn(session_id, question, out["reply"])
    return out


def main_with(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--host", default="127.0.0.1")
    args = ap.parse_args(argv)
    ATTACHMENTS_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    app.mount("/attachments", StaticFiles(directory=ATTACHMENTS_DIR),
              name="attachments")
    import uvicorn
    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")
    return 0


if __name__ == "__main__":
    raise SystemExit(main_with())
