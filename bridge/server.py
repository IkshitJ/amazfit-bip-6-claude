#!/usr/bin/env python3
"""Claude Watch bridge.

A small HTTP server on your computer (macOS, Windows or Linux) that sits
between Claude Code and the watch:

  Claude Code hooks  --POST /hook-------> |        | <--GET  /status-- phone (watch relay)
  status line script --POST /statusline-> | bridge | <--POST /say----- phone (watch relay)

/hook and /statusline only accept connections from this computer (loopback).
/status, /say, /audio, /settings and /rpc are for the watch (through the phone on
the same Wi-Fi, or the Mac's Bluetooth helper) and need the secret token. Standard library only, Python 3.8+ (speech-to-text
also needs the faster-whisper package).
"""
import getpass
import glob
import hashlib
import json
import os
import re
import secrets
import select
import shutil
import socket
import subprocess
import sys
import base64
import datetime
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOME = os.path.expanduser("~/.claude/watch-bridge")
CONFIG_PATH = os.path.join(HOME, "config.json")
STATE_PATH = os.path.join(HOME, "state.json")
NAMES_PATH = os.path.join(HOME, "slack-names.json")

DEFAULT_CONFIG = {
    "port": 8765,
    "token": "",
    # A session that claims to be working but has been silent this long is
    # treated as idle (an interrupted turn fires no Stop hook).
    "stale_seconds": 900,
    # "on": permission prompts can be answered with Approve / Deny on the watch.
    "watch_approve": "off",
    # Speech-to-text for watch recordings (runs on this computer).
    "whisper_model": "small",
    "voice_language": "en",
    # "+" on the watch starts a new chat. "ide": a new Claude tab in your
    # editor, opened through `ide_link`, where you can watch it. "background": a
    # `claude --bg` session with no window (also the fallback when the IDE
    # does not answer). The three settings below it are for "background":
    # empty path = found on PATH or in ~/.local/bin, empty dir = the folder of
    # the session the watch is currently showing.
    "new_chat_where": "ide",
    # VS Code; for another editor change the first part, e.g. "cursor://" or
    # "windsurf://".
    "ide_link": "vscode://anthropic.claude-code/open",
    "claude_path": "",
    "new_chat_dir": "",
    "new_chat_flags": [],
}

# What the watch's Settings screen may change here, and the values it may pick.
WATCH_SETTINGS = {
    "watch_approve": ("off", "on"),
    "new_chat_where": ("ide", "background"),
    "voice_language": ("en", "auto", "es", "fr", "de", "it", "pt", "hi", "ja", "zh", "ko", "ru", "nl"),
}

ASK_SECONDS = 600       # how long a permission prompt can be answered from the watch
ASK_TEXT = 300          # characters of the command shown there
MAX_LISTED = 8
ANSWER_TEXT = 12000     # characters of an answer that can be read on the watch
ANSWER_PART = 700       # sent at a time: Bluetooth is slow

LOCK = threading.Lock()
NEW_CHAT = threading.Lock()    # one new chat is opened at a time
WAKE = threading.Condition()   # guards the maps below
INBOX = {}        # session_id -> watch messages not yet handed to Claude
WAITERS = {}      # session_id -> number of wait.sh hooks currently parked
GENERATION = {}   # session_id -> id of the newest waiter (older ones stand down)
PENDING = {}      # first message waiting for the IDE tab opened for it (guarded by WAKE)
ANSWERS = {}      # session_id -> Claude's last answer, in full (memory only)
ASKS = {}         # ask id -> permission prompt waiting for the watch (guarded by WAKE)
SESSIONS = {}  # session_id -> dict
NAMES = {}     # Slack id -> name, learned from the results of Slack tools
USAGE = {}     # latest rate-limit info from the status line


def load_config():
    os.makedirs(HOME, exist_ok=True)
    cfg = dict(DEFAULT_CONFIG)
    if os.path.exists(CONFIG_PATH):
        with open(CONFIG_PATH) as f:
            cfg.update(json.load(f))
    if not cfg["token"]:
        cfg["token"] = secrets.token_hex(8)
    save_config(cfg)
    return cfg


def replace_file(tmp, path):
    """os.replace, retried: on Windows it fails while another process (a hook,
    antivirus, the search indexer) has the file open for a moment."""
    for attempt in range(20):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if attempt == 19:
                raise
            time.sleep(0.05)


def save_config(cfg):
    tmp = CONFIG_PATH + ".tmp"
    with open(tmp, "w") as f:
        json.dump(cfg, f, indent=2)
    replace_file(tmp, CONFIG_PATH)
    try:
        os.chmod(CONFIG_PATH, 0o600)
    except OSError:
        pass


def watch_settings(cfg, changes=None):
    """Read, and optionally change, the settings the watch can see."""
    changes = {k: v for k, v in (changes or {}).items() if k in WATCH_SETTINGS and v in WATCH_SETTINGS[k]}
    if changes:
        with LOCK:
            # Start from the file, so hand edits made since the bridge started survive.
            try:
                with open(CONFIG_PATH) as f:
                    on_disk = json.load(f)
            except (OSError, ValueError):
                on_disk = dict(cfg)
            on_disk.update(changes)
            save_config(on_disk)
            cfg.update(changes)         # only once it is saved
    return {key: cfg.get(key) for key in WATCH_SETTINGS}


def open_link(link):
    """Open a URL with whatever this system uses for links."""
    if sys.platform == "darwin":
        subprocess.run(["/usr/bin/open", link], capture_output=True, timeout=10)
    elif os.name == "nt":
        os.startfile(link)  # noqa: the Windows equivalent of `open`
    else:
        env = dict(os.environ)
        if not env.get("DISPLAY") and not env.get("WAYLAND_DISPLAY"):
            # Started by systemd before the desktop: borrow the session's display.
            try:
                out = subprocess.run(["systemctl", "--user", "show-environment"],
                                     capture_output=True, text=True, timeout=5).stdout
                for line in out.splitlines():
                    key, _, value = line.partition("=")
                    if key in ("DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"):
                        env.setdefault(key, value)
            except (OSError, subprocess.TimeoutExpired):
                pass
        subprocess.run(["xdg-open", link], capture_output=True, timeout=10, env=env)


def load_state():
    try:
        with open(STATE_PATH) as f:
            data = json.load(f)
        SESSIONS.update(data.get("sessions", {}))
        USAGE.update(data.get("usage", {}))
    except (OSError, ValueError):
        pass
    try:
        with open(NAMES_PATH) as f:
            NAMES.update(json.load(f))
    except (OSError, ValueError):
        pass


def save_state():
    tmp = STATE_PATH + ".tmp"
    with open(tmp, "w") as f:
        json.dump({"sessions": SESSIONS, "usage": USAGE}, f)
    try:
        replace_file(tmp, STATE_PATH)
    except OSError as e:          # state is a cache: never let saving it break a hook
        print("could not save state: %r" % (e,), flush=True)


def clip(text, n):
    text = " ".join(str(text or "").split())
    return text if len(text) <= n else text[: n - 1] + "…"


def tool_name(name):
    """'mcp__claude_ai_Slack__slack_send_message' -> 'slack send message'"""
    return name.split("__")[-1].replace("_", " ") if name.startswith("mcp__") else name


# Only lines that the Slack connector writes itself: it starts each line that a
# person typed with "> ", so a message cannot give an id a false name.
SLACK_NAMES = [re.compile(p, re.M) for p in (
    r"^Channel: (?P<name>#\S+) \((?P<id>[CG]\w+)\)$",
    r"^(?:=== Message from|From:) (?P<name>.+?) \((?P<id>[UW]\w+)\)",
    r"^Name: (?P<name>.+)\nUser ID: (?P<id>[UW]\w+)$",
    r"^\d+\. (?P<name>.+?) - (?P<id>[UW]\w+) - ",
    r"^Name: (?P<name>#\S+)\nCreator: .*\nCreated: .*\nPermalink: \[link\]\(https://[\w.-]+/archives/(?P<id>[CG]\w+)\)$",
)]
SLACK_TOOLS = ("slack_read_channel", "slack_read_thread", "slack_search_users", "slack_search_channels",
               "slack_send_message_draft")


def slack_names(tool, response):
    """{id: name} found in the result of a Slack tool."""
    found = {}
    if tool.split("__")[-1] not in SLACK_TOOLS:
        return found
    for block in response if isinstance(response, list) else [{"text": response}]:
        try:
            data = json.loads(block["text"])
            info = data.get("channel_info") or {}
            if info.get("channel_id") and info.get("name"):
                found[info["channel_id"]] = ("" if info.get("is_dm") else "#") + info["name"]
            text = "\n".join(str(data.get(k) or "") for k in ("messages", "results"))
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
        for pattern in SLACK_NAMES:
            found.update((m["id"], m["name"]) for m in pattern.finditer(text))
    return found


def learn_names(found):
    with LOCK:
        if all(NAMES.get(k) == v for k, v in found.items()):
            return
        NAMES.update(found)
        try:
            with open(NAMES_PATH + ".tmp", "w") as f:
                json.dump(NAMES, f, ensure_ascii=False)
            replace_file(NAMES_PATH + ".tmp", NAMES_PATH)
        except OSError as e:
            print("could not save names: %r" % (e,), flush=True)


def with_names(tool, tool_input):
    """The input of a Slack tool with the name of the person or channel, not its id."""
    cid = tool_input.get("channel_id")
    name = NAMES.get(cid) if isinstance(cid, str) and tool.split("__")[-1].startswith("slack_") else None
    if not name:
        return tool_input
    if any(n == name and k != cid and k[0] == cid[0] for k, n in list(NAMES.items())):     # two have this name
        name += " (%s)" % cid
    return {("channel" if name.startswith("#") else "person") if k == "channel_id" else k:
            name if k == "channel_id" else v for k, v in tool_input.items()}


def readable(tool_input):
    """A tool's input as lines of text: short values first, then each long one
    under its name, with its own line breaks."""
    short, long = [], []
    for key, value in tool_input.items():
        text = (value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)).strip()
        if "\n" in text or len(text) > 60:
            long.append(key + ":\n" + text)
        else:
            short.append(key + ": " + text)
    return "\n\n".join((["\n".join(short)] if short else []) + long)


def tool_label(name, tool_input):
    """Short human description of a tool call, for a small screen."""
    ti = tool_input if isinstance(tool_input, dict) else {}
    if name == "Bash":
        return clip(ti.get("description") or ti.get("command") or "Running a command", 60)
    if name in ("Edit", "Write", "NotebookEdit"):
        return "Editing " + os.path.basename(ti.get("file_path") or ti.get("notebook_path") or "a file")
    if name == "Read":
        return "Reading " + os.path.basename(ti.get("file_path") or "a file")
    if name in ("Grep", "Glob"):
        return "Searching the code"
    if name in ("WebSearch", "WebFetch"):
        return "Searching the web"
    if name in ("Agent", "Task"):
        return clip("Agent: " + (ti.get("description") or "working"), 60)
    if name.startswith("mcp__"):
        return clip(tool_name(name).capitalize(), 60)
    return clip("Using " + name, 60)


MODEL_NAME = re.compile(r"(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?(?!\d)")


def model_name(model):
    """'claude-opus-4-8[1m]' -> 'Opus 4.8'"""
    m = MODEL_NAME.search(str(model or ""))
    if not m:
        return clip(model, 20)
    return m.group(1).capitalize() + " " + m.group(2) + ("." + m.group(3) if m.group(3) else "")


def apply_hook(ev):
    """Fold one Claude Code hook event into the per-session state."""
    sid = ev.get("session_id")
    name = ev.get("hook_event_name")
    if not sid or not name:
        return
    if name not in ("PermissionRequest", "Notification", "SessionStart") and not ev.get("agent_id"):
        drop_asks(sid, ev if name in ("PreToolUse", "PostToolUse") else None)
    if name == "PostToolUse":
        learn_names(slack_names(str(ev.get("tool_name")), ev.get("tool_response")))
    now = time.time()
    with LOCK:
        if name == "SessionEnd":
            SESSIONS.pop(sid, None)
            ANSWERS.pop(sid, None)
            save_state()
            with WAKE:                          # release this session's waiter
                GENERATION[sid] = GENERATION.get(sid, 0) + 1
                INBOX.pop(sid, None)
                WAKE.notify_all()
            return
        if name == "SessionStart" and sid not in SESSIONS:
            with WAKE:
                if PENDING.get("text") and not PENDING.get("sid"):
                    # The tab the watch asked for: its waiter (wait.sh) will
                    # collect the message and wake Claude with it.
                    PENDING["sid"] = sid
                    INBOX.setdefault(sid, []).append(PENDING["text"])
                    WAKE.notify_all()
        s = SESSIONS.setdefault(sid, {"state": "idle", "detail": "", "since": now})
        s["cwd"] = ev.get("cwd") or s.get("cwd", "")
        s["updated"] = now
        if not ev.get("agent_id"):              # a subagent may run on another model
            if ev.get("model") or ev.get("to_model"):
                s["model"] = model_name(ev.get("to_model") or ev["model"])
            if isinstance(ev.get("effort"), dict) and ev["effort"].get("level"):
                s["effort"] = str(ev["effort"]["level"])
        prev = s["state"]

        def setstate(state, detail):
            if state != prev:
                s["since"] = now
            s["state"] = state
            s["detail"] = detail

        if name == "SessionStart":
            # A resumed or compacted session keeps whatever it was doing.
            if prev not in ("working", "needs"):
                setstate("idle", "")
        elif name == "UserPromptSubmit":
            s["prompt"] = clip(ev.get("prompt"), 80)
            setstate("working", "Thinking")
        elif name == "PreToolUse":
            tool = ev.get("tool_name", "")
            if tool == "AskUserQuestion":
                qs = (ev.get("tool_input") or {}).get("questions") or [{}]
                setstate("needs", clip(qs[0].get("question") or "Claude has a question", 140))
            else:
                setstate("working", tool_label(tool, ev.get("tool_input")))
        elif name == "PostToolUse":
            setstate("working", "Thinking")
        elif name == "PermissionRequest":
            setstate("needs", clip("Allow: " + tool_label(ev.get("tool_name", ""), ev.get("tool_input")), 140))
        elif name == "Notification":
            if ev.get("notification_type") in ("permission_prompt", "elicitation_dialog"):
                if prev != "needs":  # keep the more specific text if we already have it
                    setstate("needs", clip(ev.get("message") or "Claude needs you", 140))
        elif name == "Stop":
            setstate("done", clip(plain(ev.get("last_assistant_message")), 160))
            if ev.get("last_assistant_message"):
                ANSWERS[sid] = plain(ev["last_assistant_message"], rich=True)
        elif name == "StopFailure":
            setstate("needs", clip(ev.get("error") or ev.get("message") or "Claude hit an error", 140))
        save_state()


def apply_statusline(data):
    rl = data.get("rate_limits") or {}
    with LOCK:
        USAGE.clear()
        for key in ("five_hour", "seven_day"):
            w = rl.get(key)
            if isinstance(w, dict) and w.get("used_percentage") is not None:
                USAGE[key] = {"pct": round(float(w["used_percentage"])), "resets_at": w.get("resets_at")}
        ctx = (data.get("context_window") or {}).get("used_percentage")
        if ctx is not None:
            USAGE["context_pct"] = round(float(ctx))
        USAGE["model"] = (data.get("model") or {}).get("display_name", "")
        USAGE["updated"] = time.time()
        save_state()


def cached_usage():
    """Usage limits as Claude Code last fetched them for its own /usage screen.

    The status line (the documented source) does not run inside the IDE
    extension, so this cache in ~/.claude.json is what the watch normally gets.
    Returns ({window: {pct, resets_at}}, fetched_epoch_seconds).
    """
    try:
        with open(os.path.expanduser("~/.claude.json")) as f:
            cache = json.load(f).get("cachedUsageUtilization") or {}
    except (OSError, ValueError):
        return {}, 0
    out = {}
    for key in ("five_hour", "seven_day"):
        w = (cache.get("utilization") or {}).get(key)
        if isinstance(w, dict) and w.get("utilization") is not None:
            try:
                resets = datetime.datetime.fromisoformat(w["resets_at"]).timestamp()
            except (KeyError, TypeError, ValueError):
                resets = None
            out[key] = {"pct": round(float(w["utilization"])), "resets_at": resets}
    return out, (cache.get("fetchedAtMs") or 0) / 1000.0


def ago(seconds):
    if seconds < 90:
        return "just now"
    if seconds < 5400:
        return "%dm ago" % round(seconds / 60)
    return "%dh ago" % round(seconds / 3600)


def active_session(cfg, wanted=None):
    """The session the watch talks about: the one picked on the watch, else the
    most recently active one."""
    if wanted in SESSIONS:
        return wanted, SESSIONS[wanted]
    if not SESSIONS:
        return None, None
    sid = max(SESSIONS, key=lambda k: SESSIONS[k].get("updated", 0))
    return sid, SESSIONS[sid]


def until(ts, now):
    """'2h 05m' until an epoch-seconds reset time."""
    try:
        left = int(float(ts) - now)
    except (TypeError, ValueError):
        return ""
    if left <= 0:
        return "now"
    d, rem = divmod(left, 86400)
    h, rem = divmod(rem, 3600)
    m = rem // 60
    if d:
        return "%dd %dh" % (d, h)
    if h:
        return "%dh %02dm" % (h, m)
    return "%dm" % m


def folder_name(s):
    return os.path.basename(s.get("cwd", "").rstrip("/"))


def current_state(cfg, sid, s, now):
    with WAKE:                  # an open prompt counts even while other tools still run
        for ask in ASKS.values():
            if ask["sid"] == sid and not ask["answer"]:
                return "needs", ask["label"]
    if s["state"] == "working" and now - s.get("updated", now) > cfg["stale_seconds"]:
        return "idle", "No activity for a while"
    return s["state"], s.get("detail", "")


def recent(s, now):
    """Left out of the list once silent for a day: probably closed without telling us."""
    return now - s.get("updated", 0) < 86400


def sessions_payload(cfg):
    """Every open session, the ones that need you first, for the watch's list."""
    now = time.time()
    with LOCK:
        rows = []
        for sid, s in SESSIONS.items():
            if not recent(s, now):
                continue
            state, _ = current_state(cfg, sid, s, now)
            rows.append({"id": sid, "project": clip(folder_name(s), 24), "state": state,
                         "prompt": clip(s.get("prompt"), 40), "model": s.get("model", ""),
                         "effort": s.get("effort", ""), "updated": s.get("updated", 0)})
    rows.sort(key=lambda r: (r["state"] != "needs", -r.pop("updated")))
    return {"sessions": rows[:MAX_LISTED]}


# ---- reading an answer in full ----

HEADING, CODE = "\x02", "\x03"         # first character of such a line in rich text
BOLD, TICK, LINK = "\x04", "\x05", "\x06"     # around such words in rich text


def inline(line, rich):
    """Bold, code and links inside a line: marked when `rich`, else plain."""
    bold, tick, link = (BOLD, TICK, LINK) if rich else ("", "", "")

    def show(m):
        if m.group(1) is None and not rich:
            return m.group(0)
        return link + re.sub(r"^https?://", "", m.group(1) or m.group(0)) + link
    parts = re.split(r"`([^`]+)`", line)
    if sum(p.count("**") for p in parts[::2]) % 2:
        bold = ""
    for i, part in enumerate(parts):
        if i % 2:
            parts[i] = tick + part + tick
            continue
        part = re.sub(r"!?\[([^\]]*)\]\([^)]*\)|https?://[^\s)*]*[^\s).,:;!?*]", show, part)
        parts[i] = part.replace("**", bold).replace("`", "")
    return "".join(parts)


def plain(text, rich=False):
    """Markdown without its marks, for a small screen. `rich`: control characters
    say what is a heading, bold, code or a link, so that the watch can draw it."""
    out = []
    code = False
    for line in re.sub(r"[\x02-\x06]", "", str(text or "")).splitlines():
        line = line.rstrip()
        if line.lstrip().startswith("```"):
            code = not code
            continue
        if code:
            out.append((CODE if rich else "") + line)
            continue
        heading = re.match(r"\s*#{1,6}\s", line)
        if re.fullmatch(r"\s*([|:\- ]*-{3,}[|:\- ]*)", line):       # code fences, rules, table lines
            continue
        line = re.sub(r"^\s*(#{1,6}\s+|>\s*)", "", line)
        line = re.sub(r"^(\s*)[-*]\s+", r"\1• ", line)
        if line.lstrip().startswith("|"):
            line = " · ".join(c.strip() for c in line.strip().strip("|").split("|") if c.strip())
        out.append((HEADING if rich and heading else "") + inline(line, rich))
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip()


def answer_from_transcript(sid):
    """The last answer in Claude Code's own record of the chat: used when the
    bridge was started after that answer."""
    files = glob.glob(os.path.expanduser("~/.claude/projects/*/%s.jsonl" % glob.escape(sid)))
    if not files:
        return ""
    with open(files[0], "rb") as f:
        f.seek(max(0, os.path.getsize(files[0]) - 4000000))
        lines = f.read().splitlines()
    for line in reversed(lines):
        try:
            d = json.loads(line)
            if d.get("type") != "assistant" or d.get("isSidechain"):
                continue
            text = "\n".join(b["text"] for b in d["message"]["content"] if b.get("type") == "text")
        except (ValueError, KeyError, TypeError, AttributeError):
            continue                            # the first line may be cut
        if text.strip():
            return plain(text, rich=True)
    return ""


def read_answer(sid, start=0, of=None, rich=False):
    """One part of the last answer of a chat. `of` names the answer a reader
    began with, so that parts of two answers are never mixed."""
    with LOCK:
        if sid not in SESSIONS:
            return {"error": "That chat was closed"}
        text = ANSWERS.get(sid)
    if text is None:
        try:
            text = answer_from_transcript(sid)
        except OSError:
            text = ""
        with LOCK:
            text = ANSWERS.setdefault(sid, text) if text else ""
    if not text:
        return {"error": "No answer in this chat yet"}
    if not rich:
        text = re.sub(r"[\x02-\x06]", "", text)
    name = hashlib.sha256(text.encode()).hexdigest()[:8]
    if of and of != name:
        return {"error": "Claude has answered again: go back and reopen"}
    part = text_part(text, start)
    part["of"] = name
    if part["next"] is None and len(text) > ANSWER_TEXT:
        part["text"] += "…\n\n(The rest is on the computer.)"
    return part


def text_part(text, start):
    """One part of a long text, and where the next one starts."""
    start = start if isinstance(start, int) and start > 0 else 0
    end = min(len(text), ANSWER_TEXT)
    stop = min(start + ANSWER_PART, end)
    if stop < end:                              # end the part at a line, else at a word
        cut = max(text.rfind("\n", start + ANSWER_PART // 2, stop), 0) or text.rfind(" ", start + 1, stop)
        stop = cut + 1 if cut > start else stop
    return {"text": text[start:stop], "next": stop if stop < end else None}


# ---- answering permission prompts from the watch ----

def ask_watch(cfg, ev, timeout=ASK_SECONDS, alive=lambda: True):
    """Long-poll used by approve.py: wait for Approve or Deny on the watch.
    Returns {"behavior": ...}, or {} when nobody answered there."""
    sid = ev.get("session_id")
    ti = ev.get("tool_input") if isinstance(ev.get("tool_input"), dict) else {}
    questions = watch_questions(ti) if ev.get("tool_name") == "AskUserQuestion" else None
    # A question can always be answered from the watch; permissions only if that is turned on.
    # A plan needs more than yes or no.
    if not sid or ev.get("tool_name") == "ExitPlanMode" or questions == [] or (
            questions is None and cfg.get("watch_approve") != "on"):
        return {}
    # Known tools show the part that matters; any other shows everything it was given.
    key_part = {"Bash": "command", "Edit": "file_path", "Write": "file_path", "Read": "file_path",
                "NotebookEdit": "notebook_path", "WebFetch": "url"}.get(ev.get("tool_name"))
    what = str(ti.get(key_part) or readable(with_names(str(ev.get("tool_name")), ti))).strip()
    if ev.get("tool_name") in ("Edit", "Write", "NotebookEdit"):
        what += "\n(changes not shown)"
    if ti.get("dangerouslyDisableSandbox"):
        what = "(outside the sandbox)\n" + what
    name = str(ev.get("tool_name", ""))
    ask = {"sid": sid, "name": name, "input": ti, "label": clip("Allow: " + tool_label(name, ti), 140),
           "tool": tool_name(name), "text": what[:ASK_TEXT],
           "cut": max(0, len(what) - ASK_TEXT), "full": what, "sent": 0, "answer": None}
    if questions:
        ask.update(text=clip(questions[0]["question"], 60), cut=0, questions=questions,
                   label=clip(questions[0]["question"], 140))
    key = secrets.token_hex(4)
    deadline = time.time() + timeout
    with WAKE:
        ASKS[key] = ask
        try:
            # `alive`: Claude Code drops the hook once the prompt is answered on the computer.
            while not ask["answer"] and time.time() < deadline and alive():
                WAKE.wait(min(2, max(0, deadline - time.time())))
            if isinstance(ask["answer"], dict):
                return {"behavior": "allow", "answers": ask["answer"]}
            return {"behavior": ask["answer"]} if ask["answer"] in ("allow", "deny") else {}
        finally:
            ASKS.pop(key, None)


def drop_asks(sid, call=None):
    """The prompt was answered on the computer, or the turn moved on. `call`: only
    this tool call moved on; others that run at the same time can still wait."""
    with WAKE:
        for ask in ASKS.values():
            if call and (call.get("tool_name") != ask["name"] or
                         ask["name"] != "AskUserQuestion" and call.get("tool_input") != ask["input"]):
                continue
            if ask["sid"] == sid and not ask["answer"]:
                ask["answer"] = "gone"
        WAKE.notify_all()


def open_ask(sid):
    with WAKE:
        for key, ask in ASKS.items():
            if ask["sid"] == sid and not ask["answer"]:
                return {"id": key, "tool": ask["tool"], "text": ask["text"], "cut": ask["cut"],
                        "more": 0 < ask["cut"] <= ANSWER_TEXT - ASK_TEXT, "question": "questions" in ask}
    return None


def watch_questions(tool_input):
    """The questions of an AskUserQuestion call; [] if there is anything unusual."""
    try:
        return [{"question": str(q["question"]), "header": str(q.get("header") or ""), "multi": bool(q.get("multiSelect")),
                 "options": [{"label": str(o["label"]), "description": str(o.get("description") or "")} for o in q["options"]]}
                for q in tool_input["questions"]]
    except (KeyError, TypeError, AttributeError):
        return []


def get_question(key):
    with WAKE:
        ask = ASKS.get(key)
        if not ask or ask["answer"] or "questions" not in ask:
            return {"error": "Already answered or expired"}
        return {"questions": ask["questions"]}


def read_ask(key, start):
    """One part of a command that is too long for the status update."""
    with WAKE:
        ask = ASKS.get(key)
        if not ask or ask["answer"]:
            return {"error": "Already answered or expired"}
        part = text_part(ask["full"], start)
        if (start or 0) == ask["sent"]:         # only an unbroken read counts as seen
            ask["sent"] += len(part["text"])
        return part


def carry_on(sid):
    """Answered on the watch: Claude works again, though its tool may take a while."""
    with LOCK:
        s = SESSIONS.get(sid)
        if s and s["state"] == "needs":
            s.update(state="working", detail="Thinking", since=time.time())


def answer_question(key, answers):
    """`answers`: for each question, the numbers of the chosen options, or a text."""
    with WAKE:
        ask = ASKS.get(key)
        if not ask or ask["answer"] or "questions" not in ask:
            return {"ok": False, "error": "Already answered or expired"}
        chosen = {}
        try:
            if len(answers) != len(ask["questions"]):
                raise ValueError
            for q, a in zip(ask["questions"], answers):
                if isinstance(a, str) and a.strip():
                    chosen[q["question"]] = a.strip()[:1000]
                elif isinstance(a, list) and a and (q["multi"] or len(a) == 1) and min(a) >= 0:
                    chosen[q["question"]] = ", ".join(q["options"][i]["label"] for i in a)
                else:
                    raise ValueError
        except (ValueError, TypeError, IndexError):
            return {"ok": False, "error": "Unknown answer"}
        ask["answer"] = chosen
        WAKE.notify_all()
    carry_on(ask["sid"])
    return {"ok": True}


def answer_ask(key, behavior):
    """Approve or deny one request, once."""
    if behavior not in ("allow", "deny"):
        return {"ok": False, "error": "Unknown answer"}
    with WAKE:
        ask = ASKS.get(key)
        if not ask or ask["answer"] or "questions" in ask:
            return {"ok": False, "error": "Already answered or expired"}
        if behavior == "allow" and ask["cut"] and ask["sent"] < len(ask["full"]):
            return {"ok": False, "error": "Too long to approve here: check it on the computer"}
        ask["answer"] = behavior
        WAKE.notify_all()
    carry_on(ask["sid"])
    return {"ok": True}


def rpc(cfg, method, params):
    """One entry point for the Bluetooth helper: the same requests the phone relays."""
    params = params if isinstance(params, dict) else {}
    if method == "status":
        data = status_payload(cfg, params.get("session"))
        if not params.get("usage"):
            data.pop("usage", None)             # Bluetooth is slow: only when asked for
        return data
    if method == "sessions":
        return sessions_payload(cfg)
    if method == "say":
        text = str(params.get("text", ""))[:2000]
        return new_chat(cfg, text) if params.get("fresh") else say(cfg, text, params.get("session"))
    if method == "read":
        return read_answer(str(params.get("session")), params.get("from"), params.get("of"), bool(params.get("rich")))
    if method == "read_ask":
        return read_ask(params.get("id"), params.get("from") or 0)
    if method == "question":
        return get_question(params.get("id"))
    if method == "answer" and "answers" in params:
        return answer_question(params.get("id"), params["answers"])
    if method == "answer":
        return answer_ask(params.get("id"), params.get("behavior"))
    if method == "settings_get":
        return watch_settings(cfg)
    if method == "settings_set":
        return watch_settings(cfg, params)
    return {"ok": False, "error": "unknown request"}


def status_payload(cfg, wanted=None):
    now = time.time()
    with LOCK:
        sid, s = active_session(cfg, wanted)
        usage = {}
        cached, fetched = cached_usage()
        live = {k: USAGE[k] for k in ("five_hour", "seven_day") if k in USAGE}
        # Use whichever source is newer: the status line or Claude Code's cache.
        windows, when = (live, USAGE.get("updated", 0)) if live and USAGE.get("updated", 0) >= fetched else (cached, fetched)
        for key, w in windows.items():
            if now - when > 5 * 3600 and w.get("resets_at") and float(w["resets_at"]) < now:
                continue                        # too old to say anything about the current window
            if w.get("resets_at") and float(w["resets_at"]) < now:
                # The window has rolled over since these numbers were read.
                usage[key] = {"pct": 0, "resets_in": ""}
            else:
                usage[key] = {"pct": w["pct"], "resets_in": until(w.get("resets_at"), now)}
        if "context_pct" in USAGE:
            usage["context_pct"] = USAGE["context_pct"]
        usage["model"] = USAGE.get("model", "")
        usage["as_of"] = ago(now - when) if "five_hour" in usage or "seven_day" in usage else ""
        if not s:
            return {"state": "idle", "detail": "No Claude session yet", "project": "", "elapsed": 0, "usage": usage}
        state, detail = current_state(cfg, sid, s, now)
        others = [current_state(cfg, k, o, now)[0] for k, o in SESSIONS.items() if k != sid and recent(o, now)]
        return {
            "state": state,
            "detail": detail,
            "session": sid,
            "count": len(others) + 1,
            "others_need": others.count("needs"),
            "ask": open_ask(sid) if state == "needs" else None,
            "model": s.get("model", ""),
            "effort": s.get("effort", ""),
            "project": folder_name(s),
            "prompt": s.get("prompt", ""),
            "elapsed": int(now - s.get("since", now)),
            "usage": usage,
        }


def say(cfg, text, wanted=None):
    """Queue `text` for a Claude session: `wanted`, or the active one if not given.

    Each session keeps a background hook (wait.py) parked on /wait; handing it
    the text makes Claude Code wake that session with it. Nothing is typed or
    clicked in the IDE, so a message can never land in the wrong place.
    """
    text = " ".join(text.split())
    if not text:
        return {"ok": False, "error": "Empty message"}
    with LOCK:                      # SESSIONS is guarded by LOCK (taken before WAKE, as in apply_hook)
        if wanted and wanted not in SESSIONS:
            # Never let words meant for one chat land in another.
            return {"ok": False, "error": "That chat was closed"}
        sid, s = active_session(cfg, wanted)
        working = bool(s) and s.get("state") == "working"
    if not sid:
        return {"ok": False, "error": "No Claude chat is open on the computer"}
    with WAKE:
        listening = WAITERS.get(sid, 0) > 0
        if not listening and not working:
            # No waiter and no turn in progress that would start one.
            return {"ok": False, "error": "Claude isn't listening yet: send it one message on the computer first"}
        INBOX.setdefault(sid, []).append(text)
        WAKE.notify_all()
    return {"ok": True, "queued": not listening}


def claude_binary(cfg):
    for path in (cfg.get("claude_path"), shutil.which("claude.exe") if os.name == "nt" else None,
                 shutil.which("claude"), os.path.expanduser("~/.local/bin/claude"),
                 os.path.expanduser("~/.local/bin/claude.exe")):
        if path and os.access(path, os.X_OK):
            return path
    return None


def new_chat_in_ide(cfg, text):
    """Open a new Claude tab in the IDE and hand it `text` as its first message.

    The link only opens an empty tab. The tab's session then announces itself
    here (SessionStart hook) and parks a waiter like every session does; the
    message is delivered through that waiter, so nothing is typed or clicked.
    Returns None when no new session appears (IDE closed, link not handled).
    """
    with NEW_CHAT:                       # one at a time: PENDING holds a single message
        with WAKE:
            PENDING.clear()
            PENDING["text"] = text
        try:
            open_link(cfg["ide_link"])
            deadline = time.time() + 15
            with WAKE:
                while not PENDING.get("sid") and time.time() < deadline:
                    WAKE.wait(deadline - time.time())
                sid = PENDING.get("sid")
        except (OSError, subprocess.TimeoutExpired) as e:
            print("ide link error: %r" % (e,), flush=True)
            sid = None
        finally:
            with WAKE:
                PENDING.clear()
    if not sid:
        return None
    with LOCK:
        folder = SESSIONS.get(sid, {}).get("cwd", "")
    print("new chat in IDE: session %s" % sid[:8], flush=True)
    return {"ok": True, "new": True, "project": os.path.basename(folder.rstrip("/"))}


def new_chat(cfg, text):
    """Start a new chat with `text` as its first message: a tab in the IDE, or
    failing that a background Claude session.

    Either way it shows up on the watch like any other session (its hooks
    report here), and because it becomes the most recent one, the next Speak
    goes to it. Background ones: `claude agents` lists them on the computer and
    `claude attach <id>` opens one.
    """
    text = " ".join(text.split())
    if not text:
        return {"ok": False, "error": "Empty message"}
    if cfg.get("new_chat_where") == "ide":
        result = new_chat_in_ide(cfg, text)
        if result:
            return result
        print("no new IDE tab appeared; starting a background chat instead", flush=True)
    binary = claude_binary(cfg)
    if not binary:
        return {"ok": False, "error": "Can't find the claude command on the computer"}
    with LOCK:
        _, s = active_session(cfg)
        folder = cfg.get("new_chat_dir") or (s or {}).get("cwd") or ""
    if not os.path.isdir(folder):
        folder = os.path.expanduser("~")
    # Started at login this process has a bare environment; Claude needs the
    # user name to find its sign-in, and must not think it is a child session.
    env = {k: v for k, v in os.environ.items() if not k.startswith("CLAUDE")}
    try:
        user = getpass.getuser()
        env.setdefault("USER", user)
        env.setdefault("LOGNAME", user)
    except Exception:
        pass
    if binary.lower().endswith((".cmd", ".bat")):
        # Windows runs these through cmd.exe, which would act on these characters.
        text = re.sub(r'[\"%^&|<>!]', " ", text)
    cmd = [binary, "--bg", "-n", clip(text, 40)] + list(cfg.get("new_chat_flags") or []) + ["--", text]
    try:
        out = subprocess.run(cmd, cwd=folder, env=env, stdin=subprocess.DEVNULL,
                             capture_output=True, text=True, timeout=45)
    except (OSError, subprocess.TimeoutExpired) as e:
        print("new chat error: %r" % (e,), flush=True)
        return {"ok": False, "error": "Could not start a new chat"}
    found = re.search(r"backgrounded \S+ (\w+)", out.stdout)
    if out.returncode != 0 or not found:
        print("new chat failed (%d): %s %s" % (out.returncode, out.stdout.strip(), out.stderr.strip()), flush=True)
        return {"ok": False, "error": clip("New chat: " + (out.stderr.strip() or out.stdout.strip() or "failed"), 110)}
    print("new chat %s in %s" % (found.group(1), folder), flush=True)
    return {"ok": True, "new": True, "project": os.path.basename(folder.rstrip("/"))}


def wait_for_message(sid, timeout=1200, alive=lambda: True):
    """Long-poll used by wait.sh. Returns {"text": ...}, {} on timeout, or
    {"stop": true} when this waiter should exit (a newer one took over, or the
    session ended)."""
    deadline = time.time() + timeout
    with WAKE:
        GENERATION[sid] = mine = GENERATION.get(sid, 0) + 1
        WAITERS[sid] = WAITERS.get(sid, 0) + 1
        WAKE.notify_all()                      # lets an older waiter see it was replaced
        try:
            while True:
                if GENERATION.get(sid) != mine or not alive():
                    return {"stop": True}       # a message then stays queued for the next waiter
                if INBOX.get(sid):
                    return {"text": "\n\n".join(INBOX.pop(sid))}
                left = deadline - time.time()
                if left <= 0:
                    return {}
                WAKE.wait(min(2, left))
        finally:
            WAITERS[sid] -= 1


def hear(cfg, b64, fresh=False, wanted=None):
    """Transcribe a watch recording and send the words to Claude: to the
    current session, or as the first message of a new one when `fresh`."""
    try:
        raw = base64.b64decode(b64)
    except ValueError:
        return {"ok": False, "error": "Bad recording"}
    with open(os.path.join(HOME, "last-recording.opus"), "wb") as f:   # kept for troubleshooting
        f.write(raw)
    try:
        import voice
        if not voice.ready():
            return {"ok": False, "error": "Speech-to-text is still starting up (first run downloads it). Try again in a minute."}
        language = cfg.get("voice_language")
        text, seconds = voice.transcribe(raw, cfg["whisper_model"], None if language == "auto" else language)
    except Exception as e:  # missing library, undecodable audio: tell the watch why
        print("voice error: %r" % (e,), flush=True)
        return {"ok": False, "error": clip("Could not transcribe: %s" % e, 110)}
    print("heard %.1fs: %s" % (seconds, text), flush=True)
    if not text:
        return {"ok": False, "error": "Didn't catch that"}
    result = new_chat(cfg, text) if fresh else say(cfg, text, wanted)
    result["text"] = clip(text, 120)
    return result


class Handler(BaseHTTPRequestHandler):
    server_version = "ClaudeWatchBridge/1.0"
    cfg = {}

    def log_message(self, fmt, *args):
        # Log only requests from other devices (the phone), not the local hooks.
        if not self._is_local():
            print("%s %s %s" % (time.strftime("%H:%M:%S"), self.client_address[0], fmt % args), flush=True)

    def _send(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 8_000_000:
            return None
        raw = self.rfile.read(n) if n else b""
        try:
            return json.loads(raw or b"{}")
        except ValueError:
            return None

    def _is_local(self):
        return self.client_address[0] in ("127.0.0.1", "::1")

    def _connected(self):
        try:
            return not select.select([self.connection], [], [], 0)[0] or bool(self.connection.recv(1, socket.MSG_PEEK))
        except OSError:
            return False

    def _authed(self, query):
        given = self.headers.get("X-Token") or (query.get("t") or [""])[0]
        return secrets.compare_digest(given, self.cfg["token"])

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        if u.path == "/status":
            if not self._authed(q):
                return self._send(401, {"error": "bad token"})
            return self._send(200, status_payload(self.cfg, (q.get("session") or [None])[0]))
        if u.path == "/settings":
            if not self._authed(q):
                return self._send(401, {"error": "bad token"})
            return self._send(200, watch_settings(self.cfg))
        if u.path == "/wait":
            if not self._is_local():
                return self._send(403, {"error": "local only"})
            return self._send(200, wait_for_message((q.get("session") or [""])[0], alive=self._connected))
        self._send(404, {"error": "not found"})

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        data = self._body()
        if data is None:
            return self._send(400, {"error": "bad json"})
        if u.path in ("/hook", "/statusline"):
            if not self._is_local():
                return self._send(403, {"error": "local only"})
            (apply_hook if u.path == "/hook" else apply_statusline)(data)
            return self._send(200, {})
        if u.path == "/ask":
            if not self._is_local():
                return self._send(403, {"error": "local only"})
            return self._send(200, ask_watch(self.cfg, data, alive=self._connected))
        if u.path == "/rpc":
            if not self._authed(q):
                return self._send(401, {"error": "bad token"})
            return self._send(200, rpc(self.cfg, data.get("method"), data.get("params")))
        if u.path == "/say":
            if not self._authed(q):
                return self._send(401, {"error": "bad token"})
            text = str(data.get("text", ""))[:2000]
            return self._send(200, new_chat(self.cfg, text) if data.get("new") else say(self.cfg, text, data.get("session")))
        if u.path == "/audio":
            if not self._authed(q):
                return self._send(401, {"error": "bad token"})
            return self._send(200, hear(self.cfg, str(data.get("b64", "")), bool(data.get("new")), data.get("session")))
        if u.path == "/settings":
            if not self._authed(q):
                return self._send(401, {"error": "bad token"})
            return self._send(200, watch_settings(self.cfg, data if isinstance(data, dict) else {}))
        self._send(404, {"error": "not found"})


class Server(ThreadingHTTPServer):
    # On Windows SO_REUSEADDR would let a second bridge share the port and
    # split the traffic; there, insist on having the port to ourselves.
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def main():
    cfg = load_config()
    if "--show-config" in sys.argv:
        print(json.dumps(cfg, indent=2))
        return
    if "--log" in sys.argv:
        # Started without a console (Windows, Linux autostart): log to a file.
        log = open(sys.argv[sys.argv.index("--log") + 1], "a", buffering=1, encoding="utf-8")
        sys.stdout = sys.stderr = log
    load_state()
    Handler.cfg = cfg
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

    def warm():  # load the speech model now so the first spoken command is quick
        try:
            import voice
            voice.model(cfg["whisper_model"])
            print("speech model ready", flush=True)
        except Exception as e:
            print("speech model not available: %r" % (e,), flush=True)
    threading.Thread(target=warm, daemon=True).start()
    try:
        # Without Wi-Fi only this computer can connect: the hooks and the Bluetooth helper.
        httpd = Server(("127.0.0.1" if cfg.get("wifi") == "off" else "0.0.0.0", cfg["port"]), Handler)
    except OSError as e:
        print("Port %d is busy (is the bridge already running?): %s" % (cfg["port"], e), flush=True)
        time.sleep(30)          # don't let a service manager restart us in a tight loop
        sys.exit(1)
    with open(os.path.join(HOME, "bridge.pid"), "w") as f:   # lets the installer stop us
        f.write(str(os.getpid()))
    httpd.daemon_threads = True
    print("Claude Watch bridge on port %d, Wi-Fi %s" % (cfg["port"], cfg.get("wifi", "on")), flush=True)
    httpd.serve_forever()


if __name__ == "__main__":
    main()
