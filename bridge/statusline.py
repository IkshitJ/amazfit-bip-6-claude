#!/usr/bin/env python3
"""Claude Code status line: pass the session JSON (which carries the usage
limits) to the watch bridge, and print a one-line summary for the terminal."""
import json
import sys

raw = sys.stdin.buffer.read()
try:
    import hooklib
    hooklib.post("/statusline", raw)
except Exception:
    pass
try:
    d = json.loads(raw or b"{}")
except ValueError:
    sys.exit(0)
rl = d.get("rate_limits") or {}
parts = [(d.get("model") or {}).get("display_name", "Claude")]
for key, label in (("five_hour", "5h"), ("seven_day", "7d")):
    w = rl.get(key) or {}
    if w.get("used_percentage") is not None:
        parts.append("%s %d%%" % (label, round(w["used_percentage"])))
sys.stdout.write(" | ".join(parts) + "\n")
