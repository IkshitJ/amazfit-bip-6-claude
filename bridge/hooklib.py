"""Shared helpers for the small scripts Claude Code runs (hook.py, wait.py,
statusline.py). They only ever talk to the bridge on this same computer.

Standard library only, so they work with any Python 3.8+ on macOS, Windows
and Linux.
"""
import json
import os
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))

# Never send these through a system proxy: the bridge is on this computer.
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def port():
    try:
        with open(os.path.join(HERE, "config.json")) as f:
            return int(json.load(f).get("port") or 8765)
    except (OSError, ValueError, TypeError):
        return 8765


def url(path):
    return "http://127.0.0.1:%d%s" % (port(), path)


def post(path, body, timeout=2):
    req = urllib.request.Request(url(path), data=body, method="POST",
                                 headers={"Content-Type": "application/json"})
    with _OPENER.open(req, timeout=timeout) as r:
        return r.read()


def get(path, timeout):
    with _OPENER.open(url(path), timeout=timeout) as r:
        return r.read()
