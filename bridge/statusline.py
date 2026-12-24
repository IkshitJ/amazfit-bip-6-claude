#!/usr/bin/env python3
"""Claude Code status line: pass the session JSON (which carries the usage
limits) to the watch bridge, and print a one-line summary for the terminal.

If you had a status line of your own (install.py --usage keeps it in
statusline-before.json), that one is run and shown instead."""
import json
import os
import subprocess
import sys

raw = sys.stdin.buffer.read()
try:
    import hooklib
    hooklib.post("/statusline", raw)
except Exception:
    pass
try:
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "statusline-before.json")) as f:
        before = json.load(f)["command"]
except (OSError, ValueError, KeyError):
    before = None
if before:
    sys.exit(subprocess.run(before, shell=True, input=raw).returncode)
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
