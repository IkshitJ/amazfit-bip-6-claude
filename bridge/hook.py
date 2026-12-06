#!/usr/bin/env python3
"""Claude Code hook: forward the event JSON (stdin) to the watch bridge.
Never blocks or fails Claude: short timeout, every error swallowed."""
import sys

try:
    import hooklib
    hooklib.post("/hook", sys.stdin.buffer.read())
except Exception:
    pass
sys.exit(0)
