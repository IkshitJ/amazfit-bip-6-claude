#!/usr/bin/env python3
"""Install (or update) the Claude Watch bridge on this computer.

Works on macOS, Windows and Linux:

- copies the bridge into ~/.claude/watch-bridge
- adds its hooks and status line to ~/.claude/settings.json (a backup is kept)
- starts it now, and at every login:
    macOS   a LaunchAgent
    Windows a shortcut in the Startup folder (no admin rights needed)
    Linux   a systemd user service (or an autostart entry if there is no systemd)

Safe to run again. `install.py --uninstall` removes all of it except the
folder in ~/.claude/watch-bridge.

`install.py --bluetooth` (macOS) also builds and starts the helper that lets the
watch connect to this Mac directly, without the phone. Later runs keep it up to
date; `--no-bluetooth` removes only that.

`install.py --usage` sends live usage numbers to the watch even if you have a
status line of your own, which stays on screen.
"""
import json
import os
import plistlib
import re
import secrets
import shutil
import subprocess
import sys
import time

SRC = os.path.dirname(os.path.abspath(__file__))
DEST = os.path.expanduser(os.path.join("~", ".claude", "watch-bridge"))
SETTINGS = os.path.expanduser(os.path.join("~", ".claude", "settings.json"))
FILES = ("server.py", "voice.py", "hooklib.py", "hook.py", "wait.py", "approve.py", "statusline.py")
OLD_FILES = ("hook.sh", "wait.sh", "statusline.sh")      # from earlier versions
EVENTS = ["SessionStart", "SessionEnd", "UserPromptSubmit", "PreToolUse", "PostToolUse",
          "PermissionRequest", "Notification", "Stop", "StopFailure", "PostModelSwitch"]
WINDOWS = os.name == "nt"
MAC = sys.platform == "darwin"

LABEL = "com.claude.watchbridge"
PLIST = os.path.expanduser("~/Library/LaunchAgents/%s.plist" % LABEL)
STATUS_BEFORE = os.path.join(DEST, "statusline-before.json")
BT_LABEL = "local.claude-remote.bluetooth"
BT_PLIST = os.path.expanduser("~/Library/LaunchAgents/%s.plist" % BT_LABEL)
BT_APP = os.path.join(DEST, "Claude Remote Bluetooth.app")
UNIT_NAME = "claude-watch-bridge.service"
UNIT = os.path.expanduser("~/.config/systemd/user/" + UNIT_NAME)
DESKTOP = os.path.expanduser("~/.config/autostart/claude-watch-bridge.desktop")


def slash(path):
    """Forward slashes work in every shell Claude Code may use for hooks,
    including Git Bash on Windows, where backslashes would be eaten."""
    return path.replace("\\", "/")


def python_exe(windowless=False):
    exe = sys.executable
    if windowless and WINDOWS:
        w = os.path.join(os.path.dirname(exe), "pythonw.exe")
        if os.path.exists(w):
            return w
    return exe


def command(script):
    return '"%s" "%s"' % (slash(python_exe()), slash(os.path.join(DEST, script)))


def is_ours(entry):
    dest = slash(DEST)
    return any(dest in slash(h.get("command") or "") for h in entry.get("hooks", []))


# ---- Claude Code settings ----------------------------------------------------

def edit_settings(install):
    settings = {}
    if os.path.exists(SETTINGS):
        with open(SETTINGS, encoding="utf-8") as f:
            text = f.read().strip()
        try:
            settings = json.loads(text) if text else {}
        except ValueError as e:
            raise SystemExit("\n%s is not valid JSON (%s).\nFix or remove it, then run this again." % (SETTINGS, e))
        if not os.path.exists(SETTINGS + ".before-watch-bridge"):     # keep the very first original
            shutil.copy2(SETTINGS, SETTINGS + ".before-watch-bridge")
    elif not install:
        return
    hooks = settings.setdefault("hooks", {})
    for ev in EVENTS:
        entries = [e for e in hooks.get(ev, []) if not is_ours(e)]
        if install:
            entries.append({"hooks": [{"type": "command", "command": command("hook.py"), "async": True, "timeout": 5}]})
            if ev in ("SessionStart", "Stop"):
                # Parks in the background and wakes the session when the watch sends something.
                entries.append({"hooks": [{"type": "command", "command": command("wait.py"), "asyncRewake": True}]})
            if ev == "PermissionRequest":
                # Waits for Approve / Deny on the watch; returns at once unless that setting is on.
                entries.append({"hooks": [{"type": "command", "command": command("approve.py"), "timeout": 630}]})
        if entries:
            hooks[ev] = entries
        else:
            hooks.pop(ev, None)
    if not hooks:
        settings.pop("hooks")
    ours = slash(DEST) in slash((settings.get("statusLine") or {}).get("command", ""))
    if install and ours:
        settings["statusLine"]["command"] = command("statusline.py")
    elif install and "statusLine" not in settings:
        settings["statusLine"] = {"type": "command", "command": command("statusline.py"), "refreshInterval": 60}
    elif install and "--usage" in sys.argv and settings["statusLine"].get("command"):
        # Ours passes the numbers on, then runs and shows the user's own.
        with open(STATUS_BEFORE, "w", encoding="utf-8") as f:
            json.dump(settings["statusLine"], f, indent=2)
        settings["statusLine"] = dict(settings["statusLine"], command=command("statusline.py"))
    elif install:
        print("NOTE: you already have a Claude Code status line, so it was left alone. The watch\n"
              "      then only has the usage numbers of your last /usage. For live numbers, run\n"
              "      this again with --usage: your own status line stays on screen.")
    elif ours:
        settings.pop("statusLine")
        if os.path.exists(STATUS_BEFORE):
            with open(STATUS_BEFORE, encoding="utf-8") as f:
                settings["statusLine"] = json.load(f)
            os.remove(STATUS_BEFORE)
    os.makedirs(os.path.dirname(SETTINGS), exist_ok=True)
    with open(SETTINGS, "w", encoding="utf-8") as f:
        json.dump(settings, f, indent=2)
        f.write("\n")


# ---- stopping and starting -----------------------------------------------------

def run(*cmd):
    try:
        return subprocess.run(list(cmd), capture_output=True, text=True)
    except OSError:
        return None


def stop_by_pid():
    """Stop a bridge started directly (Windows, Linux without systemd)."""
    pidfile = os.path.join(DEST, "bridge.pid")
    try:
        with open(pidfile) as f:
            pid = int(f.read().strip())
    except (OSError, ValueError):
        return
    if WINDOWS:
        # Only if that PID is still our bridge (Windows reuses PIDs quickly).
        r = run("powershell", "-NoProfile", "-Command",
                "(Get-CimInstance Win32_Process -Filter 'ProcessId=%d').CommandLine" % pid)
        if r and "server.py" in r.stdout and slash(DEST).lower() in slash(r.stdout).lower():
            run("taskkill", "/PID", str(pid), "/F")
    else:
        try:
            with open("/proc/%d/cmdline" % pid, "rb") as f:
                if b"server.py" not in f.read():
                    return
            os.kill(pid, 15)
        except OSError:
            pass
    time.sleep(1)


def start_detached():
    log = os.path.join(DEST, "bridge.log")
    args = [python_exe(windowless=True), os.path.join(DEST, "server.py"), "--log", log]
    kw = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL,
          "cwd": DEST, "close_fds": True}
    if WINDOWS:
        kw["creationflags"] = 0x00000008 | 0x00000200 | 0x08000000   # detached, new group, no window
    else:
        kw["start_new_session"] = True
    subprocess.Popen(args, **kw)


def mac_service(install):
    uid = str(os.getuid())
    run("/bin/launchctl", "bootout", "gui/%s/%s" % (uid, LABEL))
    if not install:
        if os.path.exists(PLIST):
            os.remove(PLIST)
        return
    log = os.path.join(DEST, "bridge.log")
    body = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>%s</string>
  <key>ProgramArguments</key><array>
    <string>%s</string><string>%s</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>%s</string>
  <key>StandardErrorPath</key><string>%s</string>
</dict></plist>
""" % (LABEL, python_exe(), os.path.join(DEST, "server.py"), log, log)
    os.makedirs(os.path.dirname(PLIST), exist_ok=True)
    with open(PLIST, "w") as f:
        f.write(body)
    time.sleep(0.5)
    run("/bin/launchctl", "bootstrap", "gui/" + uid, PLIST)


def bluetooth_service(install):
    """The Mac's Bluetooth helper: built here from bridge/bluetooth, started at login."""
    uid = str(os.getuid())
    run("/bin/launchctl", "bootout", "gui/%s/%s" % (uid, BT_LABEL))
    if not install:
        if os.path.exists(BT_PLIST):
            os.remove(BT_PLIST)
        shutil.rmtree(BT_APP, ignore_errors=True)
        return True
    src = os.path.join(SRC, "bluetooth")
    code = [os.path.join(src, f) for f in ("frames.swift", "main.swift")]
    contents = os.path.join(BT_APP, "Contents")
    binary = os.path.join(contents, "MacOS", "ClaudeRemoteBluetooth")
    newest = max(os.path.getmtime(f) for f in code + [os.path.join(src, "Info.plist")])
    # Only when it changed: macOS asks for Bluetooth access again after every rebuild.
    if not os.path.exists(binary) or os.path.getmtime(binary) < newest:
        os.makedirs(os.path.dirname(binary), exist_ok=True)
        shutil.copyfile(os.path.join(src, "Info.plist"), os.path.join(contents, "Info.plist"))
        for cmd in (["swiftc", "-O", "-o", binary] + code, ["codesign", "--force", "--sign", "-", BT_APP]):
            r = run(*cmd)
            if not r or r.returncode != 0:
                print("Could not build the Bluetooth helper. It needs Apple's command line tools: xcode-select --install\n"
                      + (r.stderr[-500:] if r else ""))
                shutil.rmtree(BT_APP, ignore_errors=True)
                return False
    log = os.path.join(DEST, "bluetooth.log")
    os.makedirs(os.path.dirname(BT_PLIST), exist_ok=True)
    with open(BT_PLIST, "wb") as f:
        plistlib.dump({"Label": BT_LABEL, "ProgramArguments": [binary], "RunAtLoad": True, "KeepAlive": True,
                       "StandardOutPath": log, "StandardErrorPath": log}, f)
    time.sleep(0.5)
    run("/bin/launchctl", "bootstrap", "gui/" + uid, BT_PLIST)
    return True


def windows_startup_folder():
    return os.path.join(os.environ.get("APPDATA", ""), "Microsoft", "Windows", "Start Menu", "Programs", "Startup")


def windows_service(install):
    stop_by_pid()
    shortcut = os.path.join(windows_startup_folder(), "Claude Watch Bridge.lnk")
    if os.path.exists(shortcut):
        os.remove(shortcut)
    if not install:
        return
    log = os.path.join(DEST, "bridge.log")
    ps = ("$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:LNK); "
          "$s.TargetPath = $env:TARGET; $s.Arguments = $env:ARGS; "
          "$s.WorkingDirectory = $env:WORKDIR; $s.WindowStyle = 7; $s.Save()")
    env = dict(os.environ, LNK=shortcut, TARGET=python_exe(windowless=True), WORKDIR=DEST,
               ARGS='"%s" --log "%s"' % (os.path.join(DEST, "server.py"), log))
    r = None
    try:
        r = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps],
                           env=env, capture_output=True, text=True)
    except OSError:
        pass
    if not r or r.returncode != 0:
        print("NOTE: could not add the bridge to the Startup folder; rerun this after each restart.")
    start_detached()


def linux_service(install):
    probe = run("systemctl", "--user", "show-environment") if shutil.which("systemctl") else None
    has_systemd = bool(probe and probe.returncode == 0)
    if os.path.exists(UNIT):
        run("systemctl", "--user", "disable", "--now", UNIT_NAME)
        os.remove(UNIT)
        run("systemctl", "--user", "daemon-reload")
    stop_by_pid()
    if os.path.exists(DESKTOP):
        os.remove(DESKTOP)
    if not install:
        return
    server = os.path.join(DEST, "server.py")
    log = os.path.join(DEST, "bridge.log")
    if has_systemd:
        os.makedirs(os.path.dirname(UNIT), exist_ok=True)
        with open(UNIT, "w") as f:
            f.write("[Unit]\nDescription=Claude Watch bridge\n\n[Service]\n"
                    "Environment=\"PATH=%s\"\n"           # so it finds `claude` like your terminal does
                    "ExecStart=\"%s\" \"%s\" --log \"%s\"\nRestart=always\nRestartSec=5\n\n"
                    "[Install]\nWantedBy=default.target\n"
                    % (os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin").replace("%", "%%"),
                       python_exe(), server, log))
        run("systemctl", "--user", "daemon-reload")
        run("systemctl", "--user", "enable", "--now", UNIT_NAME)
    else:
        os.makedirs(os.path.dirname(DESKTOP), exist_ok=True)
        with open(DESKTOP, "w") as f:
            f.write("[Desktop Entry]\nType=Application\nName=Claude Watch bridge\nNoDisplay=true\n"
                    "Exec=\"%s\" \"%s\" --log \"%s\"\n" % (python_exe(), server, log))
        start_detached()


def service(install):
    if MAC:
        mac_service(install)
    elif WINDOWS:
        windows_service(install)
    else:
        linux_service(install)


# ---- main ---------------------------------------------------------------------

def mac_card_ips():
    """Addresses of this Mac's real network cards, Wi-Fi first (a VPN is not one)."""
    def out(*cmd):
        try:
            return subprocess.run(cmd, capture_output=True, text=True, timeout=5).stdout
        except (OSError, subprocess.SubprocessError):
            return ""
    ports = re.findall(r"Hardware Port: (.+)\nDevice: (\S+)", out("networksetup", "-listallhardwareports"))
    ports.sort(key=lambda p: p[0] != "Wi-Fi")
    ips = [out("ipconfig", "getifaddr", device).strip() for _, device in ports]
    return [ip for ip in ips if ip and not ip.startswith("169.254.")]


def lan_ip():
    """Address of the network card that reaches the internet (nothing is sent)."""
    import socket
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("192.0.2.1", 9))
        ip = sock.getsockname()[0]
    except OSError:
        ip = ""
    finally:
        sock.close()
    # With a VPN on, that is the VPN's address, which the phone can't reach.
    cards = mac_card_ips() if MAC else []
    return cards[0] if cards and ip not in cards else ip


def in_wsl():
    try:
        with open("/proc/version") as f:
            return "microsoft" in f.read().lower()
    except OSError:
        return False


WSL_NOTE = """NOTE: this looks like WSL (Linux inside Windows). Your phone cannot reach WSL
directly. Either run this setup in Windows itself (if Claude Code runs there),
or turn on WSL "mirrored" networking: add these two lines to
C:\\Users\\<you>\\.wslconfig, then run "wsl --shutdown" and this setup again:
    [wsl2]
    networkingMode=mirrored"""


def set_wifi():
    """With Bluetooth, the bridge is closed to the network unless --wifi is given.
    Returns True when the token changed, so the watch app must be installed again."""
    path = os.path.join(DEST, "config.json")
    with open(path) as f:
        cfg = json.load(f)
    before = cfg.get("wifi")
    if "--wifi" in sys.argv:
        cfg["wifi"] = "on"
    elif "--no-wifi" in sys.argv or (before is None and MAC and ("--bluetooth" in sys.argv or os.path.exists(BT_PLIST))):
        cfg["wifi"] = "off"
    if cfg.get("wifi") == before:
        return False
    closed = cfg["wifi"] == "off"
    if closed:
        cfg["token"] = secrets.token_hex(16)    # the old one was sent unencrypted over Wi-Fi
    tmp = path + ".tmp"
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
        json.dump(cfg, f, indent=2)
    os.replace(tmp, path)
    return closed


def wifi_off():
    with open(os.path.join(DEST, "config.json")) as f:
        return json.load(f).get("wifi") == "off"


def bridge_info():
    """(address "ip:port", token) of the installed bridge."""
    with open(os.path.join(DEST, "config.json")) as f:
        cfg = json.load(f)
    return "%s:%d" % (lan_ip() or "?", cfg["port"]), cfg["token"]


def bridge_answers(port, tries=10):
    import urllib.request
    import urllib.error
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for _ in range(tries):
        try:
            opener.open("http://127.0.0.1:%d/status" % port, timeout=2)
            return True
        except urllib.error.HTTPError:
            return True             # 401 without the token: it's up
        except Exception:
            time.sleep(1)
    return False


def install():
    os.makedirs(DEST, exist_ok=True)
    for name in FILES:
        shutil.copy2(os.path.join(SRC, name), os.path.join(DEST, name))
        try:
            os.chmod(os.path.join(DEST, name), 0o755)
        except OSError:
            pass
    for name in OLD_FILES:
        try:
            os.remove(os.path.join(DEST, name))
        except OSError:
            pass
    # Create config.json (with a fresh secret token) before anything starts.
    subprocess.run([python_exe(), os.path.join(DEST, "server.py"), "--show-config"],
                   capture_output=True, cwd=DEST)
    new_token = set_wifi()
    edit_settings(True)
    service(True)
    address, token = bridge_info()
    port = int(address.rsplit(":", 1)[1])
    if new_token:
        print("Wi-Fi is off and the token is new. Install the watch app again: tools/install_watch.py")
    if not bridge_answers(port):
        print("WARNING: the bridge did not start. Its log is %s" % os.path.join(DEST, "bridge.log"))
        return False
    return True


def uninstall():
    service(False)
    if MAC:
        bluetooth_service(False)
    edit_settings(False)
    print("Removed the hooks, status line and start-at-login entry.\n%s was left in place." % DEST)


def main():
    if "--uninstall" in sys.argv:
        uninstall()
        return
    if "--no-bluetooth" in sys.argv:
        if MAC:
            bluetooth_service(False)
        print("Removed the Bluetooth helper.")
        if wifi_off():
            print("Wi-Fi is off too, so the watch cannot connect. To use Wi-Fi, run install.py --wifi.")
        return
    ok = install()
    if MAC and ("--bluetooth" in sys.argv or os.path.exists(BT_PLIST)):
        if bluetooth_service(True):
            print("Bluetooth helper running. If macOS asks, allow Bluetooth.")
    if wifi_off():
        print("Bridge %s. Bluetooth only: it accepts no connections from the network." % ("running" if ok else "installed"))
        return
    address, token = bridge_info()
    print("Bridge %s.\n  Address : %s\n  Token   : %s" % ("running" if ok else "installed", address, token))
    if in_wsl():
        print(WSL_NOTE)


if __name__ == "__main__":
    main()
