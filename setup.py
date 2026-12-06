#!/usr/bin/env python3
"""Claude Remote setup: run this once on the computer where you use Claude Code.

    python3 setup.py              set everything up (asks a few questions)
    python3 setup.py --watch-only put the app on (another) watch again
    python3 setup.py --show       show this computer's address and token again
    python3 setup.py --uninstall  remove the bridge from this computer

Or just double-click "Setup-Mac.command" (macOS) / "Setup-Windows.bat" (Windows).
"""
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
PY = "py" if os.name == "nt" else "python3"      # how to run Python here, for messages
sys.path.insert(0, os.path.join(ROOT, "bridge"))
sys.path.insert(0, os.path.join(ROOT, "tools"))


def say(text=""):
    print(text, flush=True)


def ask(question, default=True):
    hint = "[Y/n]" if default else "[y/N]"
    while True:
        a = input("%s %s " % (question, hint)).strip().lower()
        if not a:
            return default
        if a in ("y", "yes"):
            return True
        if a in ("n", "no"):
            return False


def step(n, title):
    say("\n" + "=" * 60)
    say(" Step %d of 3: %s" % (n, title))
    say("=" * 60)


def has_whisper():
    r = subprocess.run([sys.executable, "-c", "import faster_whisper"], capture_output=True)
    return r.returncode == 0


def voice():
    step(1, "Speech-to-text (lets you talk to Claude from the watch)")
    if has_whisper():
        say("Already installed.")
        return
    say("The watch records your voice and this computer turns it into text, offline.")
    say("This downloads about 0.5 GB the first time. You can skip it and use")
    say("quick replies or the watch keyboard instead.")
    if not ask("Install speech-to-text now?"):
        return
    cmd = [sys.executable, "-m", "pip", "install", "--user", "--upgrade", "faster-whisper"]
    if os.environ.get("VIRTUAL_ENV"):
        cmd.remove("--user")
    r = subprocess.run(cmd)
    if r.returncode != 0 and "--user" in cmd:
        # Some Linux and Homebrew Pythons refuse --user installs unless told
        # this is intended (it only touches this user's own package folder).
        say("\nRetrying for this user only...")
        r = subprocess.run(cmd + ["--break-system-packages"])
    if r.returncode != 0:
        say("\nCould not install it (see above). Everything else still works; you can")
        say("retry later with:  %s -m pip install --user faster-whisper" % PY)


def bridge():
    step(2, "The bridge (connects Claude Code to your watch)")
    say("This adds a few lines to Claude Code's settings (a backup is kept) and")
    say("starts a small helper now and every time you log in.")
    import install
    ok = install.install()
    address, token = install.bridge_info()
    if not ok:
        say("\nThe bridge did not start. Look at %s" % os.path.join(install.DEST, "bridge.log"))
        sys.exit(1)
    say("\nBridge is running.  Address: %s   Token: %s" % (address, token))
    if install.in_wsl():
        say("\n" + install.WSL_NOTE)
    if os.name == "nt":
        say("\nIf Windows asks whether Python may use the network, tick 'Private networks'")
        say("and click Allow. Your Wi-Fi must be set to 'Private' in Windows settings,")
        say("otherwise the phone cannot reach this computer.")
    elif sys.platform == "darwin":
        say("\nIf macOS asks whether Python may accept incoming connections, click Allow.")


def watch():
    step(3, "The watch app")
    say("Needed: the Zepp app on your phone, signed in, with your watch paired,")
    say("and the phone on the same Wi-Fi as this computer.")
    if not ask("Put the app on your watch now?"):
        say("Later, run:  %s setup.py --watch-only" % PY)
        return
    import install_watch
    sys.argv = [sys.argv[0]]
    install_watch.main()


def finish():
    say("\n" + "=" * 60)
    say(" All set!")
    say("=" * 60)
    say("""
1. Open Claude Code on this computer and send it any message once
   (restart Claude Code first if it was already open).
2. Open "Claude Remote" on the watch. It shows what Claude is doing.
   - Speak: talk to the chat shown on the watch
   - +    : start a new chat by voice
   - gear : settings (vibration, battery saving, voice language...)

Trouble? See "Troubleshooting" in README.md.""")


def main():
    if sys.version_info < (3, 8):
        say("Python 3.8 or newer is needed (you have %s)." % sys.version.split()[0])
        sys.exit(1)
    try:
        if "--uninstall" in sys.argv:
            import install
            install.uninstall()
            return
        if "--show" in sys.argv:
            import install
            address, token = install.bridge_info()
            say("Address: %s\nToken:   %s" % (address, token))
            return
        if "--watch-only" in sys.argv:
            import install_watch
            sys.argv = [sys.argv[0]]
            install_watch.main()
            return
        say("Claude Remote setup. Press Enter to accept the suggested answer.")
        voice()
        bridge()
        watch()
        finish()
    except KeyboardInterrupt:
        say("\nStopped.")
        sys.exit(1)


if __name__ == "__main__":
    main()
