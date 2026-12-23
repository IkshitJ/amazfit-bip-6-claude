#!/usr/bin/env python3
"""Claude Code hook (PermissionRequest): lets the watch answer a permission
prompt, or a multiple-choice question from Claude. Prints a decision only if Approve or Deny was tapped there; in every
other case (setting off, no answer, bridge down) it stays silent and Claude
Code's own prompt decides.
"""
import json
import sys

import hooklib


def main():
    try:
        raw = sys.stdin.buffer.read()
        reply = json.loads(hooklib.post("/ask", raw, timeout=620) or b"{}")
    except Exception:
        return
    behavior = reply.get("behavior")
    if behavior not in ("allow", "deny"):
        return
    decision = {"behavior": behavior}
    if behavior == "deny":
        decision["message"] = "The user denied this from their watch."
    if reply.get("answers"):
        decision["updatedInput"] = dict(json.loads(raw)["tool_input"], answers=reply["answers"])
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": decision}}))


if __name__ == "__main__":
    main()
