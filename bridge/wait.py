#!/usr/bin/env python3
"""Claude Code hook (asyncRewake): runs in the background of a session and
waits for an instruction from the watch. When one arrives it is written to
stderr and the hook exits with code 2, which wakes Claude in that same session
with the text. Exits quietly if a newer waiter takes over or the session ends.
"""
import json
import sys
import time

import hooklib

PREFIX = ("The user sent you this instruction from their watch (Claude Remote, "
          "spoken or typed on the wrist). Treat it as a message from the user:\n\n")


def main():
    try:
        session = json.loads(sys.stdin.buffer.read() or b"{}").get("session_id", "")
    except ValueError:
        return 0
    if not session:
        return 0
    for _ in range(60):                       # 60 x 20 min: gives up after ~20 hours idle
        try:
            reply = json.loads(hooklib.get("/wait?session=" + session, timeout=1260) or b"{}")
        except ValueError:
            return 0
        except Exception:
            time.sleep(10)                    # bridge restarting: pause and retry
            continue
        if reply.get("stop"):
            return 0
        text = reply.get("text") or ""
        if text:
            sys.stderr.buffer.write((PREFIX + text + "\n").encode("utf-8"))
            sys.stderr.flush()
            return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
