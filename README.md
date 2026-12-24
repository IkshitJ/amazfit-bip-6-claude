# Claude Remote for Amazfit watches

See what **Claude Code** is doing on your computer, right on your wrist, and
talk back to it, without touching the keyboard.

- **Status at a glance**: *Working*, *Done* or *Needs you*, with what Claude is doing right now
- **Speak to Claude**: tap Speak, say what you want, and it goes into your chat
- **Start a new chat** by voice with the **+** button
- **Quick replies**: "Yes, go ahead", "Continue"... in one tap
- **All your chats**: tap the project name to see every open Claude chat, with its model and effort level, and pick one
- **Read the whole answer**: tap the picture or the text under it, then scroll
- **Answer Claude's multiple-choice questions** with a tap
- **Approve or deny** permission prompts from the watch (off until you turn it on in Settings)
- **Usage rings** for your 5-hour and weekly limits
- **Buzzes** when Claude finishes or needs you
- **Settings on the watch**: vibration, battery saving, voice language and more

Works with **macOS, Windows and Linux** and with most recent Amazfit watches
(see the [list](#which-watches-work)).

> Unofficial community project. Not made by or affiliated with Anthropic or Zepp/Amazfit.

```
watch  <-Bluetooth->  Zepp app on your phone  <-Wi-Fi->  your computer  <->  Claude Code
```

The watch never signs in to anything. It only talks, through your phone, to a
small helper (the "bridge") on your computer over your home Wi-Fi. Your voice
is turned into text **on your computer**, offline.

---

## What you need

- A computer with [Claude Code](https://claude.com/claude-code) (terminal or the VS Code extension)
- An Amazfit watch from the list below, paired with the **Zepp** app on your phone
- Phone and computer on the **same Wi-Fi**
- [Node.js](https://nodejs.org) (the free "LTS" version), used once to put the app on your watch
- Python 3.8 or newer. Macs already have it. On Windows the setup tells you where to get it.

## Set up (about 10 minutes)

1. **Download this project**: on GitHub click the green **Code** button,
   then **Download ZIP**, and unzip it anywhere (e.g. your Desktop).

2. **Run the setup**
   - **Mac**: double-click **`Setup-Mac.command`**.
     If macOS says it can't be opened, right-click it, choose **Open**, then **Open** again.
   - **Windows**: double-click **`Setup-Windows.bat`**.
     If Windows shows "Windows protected your PC", click **More info**, then **Run anyway**.
   - **Linux**: open a terminal in the folder and run `python3 setup.py`.

3. **Answer the questions** (just press Enter to accept the suggestion). The setup:
   - installs speech-to-text (optional, about 0.5 GB),
   - connects Claude Code to the watch and starts the helper (it also starts by itself after every restart),
   - signs you in to Zepp in your browser (use the same account as the Zepp app),
   - asks which watch you have, and shows a **QR code**.

4. **Scan the QR code with the Zepp app**:
   1. Turn on developer mode, once: in the Zepp app go to **Profile > Settings > About**
      and tap the Zepp logo **7 times**.
   2. Go to **Profile > (your watch) > Developer Mode**, tap **Scan**, and scan the QR code.
   3. Keep the phone near the watch until the app is installed.

5. **Restart Claude Code** if it was open, and send it any message once.
   Then open **Claude Remote** on the watch. Done!

> **Windows:** if a window asks whether Python may use the network, tick
> **Private networks** and click **Allow**. Your Wi-Fi must be set to
> **Private** (Settings > Network & internet > Wi-Fi > your network), or the
> phone can't reach the computer.

## Using it

| On the watch | What it does |
|---|---|
| **Speak** | Record what you want and send it to the chat shown on the watch |
| **+** (blue, next to the status) | Start a **new** chat with what you say |
| **Gear** (next to the status) | Settings |
| **Usage** | 5-hour and weekly limits, and when they reset |

The crab hammers away while Claude works. When Claude finishes or needs you
(for example to approve something), the watch buzzes.

With the Bluetooth link on a Mac, see [Daily use](docs/daily-use.md).

### Settings on the watch

Tap the **gear**, then tap any row to change it:

| Setting | Choices |
|---|---|
| Vibrate when | Done or needs you / Needs you only / Never |
| Speak button uses | Voice / Keyboard / Quick replies |
| Check Claude every | 3 / 5 / 10 / 30 seconds (slower = better battery) |
| Crab animation | On / Off (saves battery) |
| Screen on while working | Off / On |
| Longest recording | 30 / 15 / 60 seconds |
| New chats open in *(computer)* | Editor tab / Background |
| Voice language *(computer)* | English, Auto-detect, Spanish, French, German, Hindi and more |

Your own **quick replies**, and the computer's address if it ever changes, are
set in the Zepp app: **Profile > (your watch) > Claude Remote > Settings**.

## Which watches work

Any Amazfit watch with **Zepp OS 3 or newer** and a round or square screen. The
setup only lists the ones that can run it. Among them:

| Watch | Voice | Notes |
|---|---|---|
| Bip 6 | ✅ | Tested |
| Active 2 (round and square), Active, Active 3 Premium | ✅ | |
| Balance, Balance 2 / 2 XT / 3 / Ultra | ✅ | |
| T-Rex 3 / 3 Pro, T-Rex Ultra 2, Cheetah 2 Pro / Ultra | ✅ | |
| GTR 4, GTS 4, Cheetah, Cheetah Pro, Bip 5 Unity | ✅ | |
| Bip Max | ✅ | Larger screen, untested |
| Falcon, T-Rex Ultra, Active Edge | No microphone | Set **Speak button uses** to **Quick replies** |

Not supported: Bip 5, GTR 3/GTS 3, GTR Mini, T-Rex 2, Band 7 (older Zepp OS).

Only the Bip 6 has been tested on a real watch. On other models the screen
layout adapts automatically; if something looks off on yours, please open an
issue with a photo.

**Voice vs. keyboard:** if recording doesn't work on your watch, switch
**Speak button uses** to **Keyboard** (newer watches only) or **Quick replies**.

## Troubleshooting

**"Offline" / "Computer not reachable" on the watch**
- Phone and computer must be on the same Wi-Fi (not a guest network, and no VPN on the phone).
- The computer's address may have changed (routers do this). Run the setup
  again, or run `python3 setup.py --show` and type the new address in the
  Zepp app (Profile > your watch > Claude Remote > Settings).
- Windows: allow Python through the firewall and set your Wi-Fi to **Private** (see above).

**"Phone: shake timeout" or "No reply from phone"**
The Zepp app stopped answering the watch. Open the Zepp app on the phone, or
restart the phone. On iPhone, keep the Zepp app running in the background.

**"Claude isn't listening yet"**
Send one message to Claude on the computer first (each new chat needs one), or restart Claude Code after setup.

**Voice: "Could not transcribe"**
Speech-to-text isn't installed. Run the setup again and say yes to it, or use
quick replies. The first recording after a restart is slower while the speech model loads.

**New chat doesn't open in my editor**
New chats open in VS Code by default. For Cursor or Windsurf, edit
`ide_link` in the bridge's config file (below) and change `vscode://` to
`cursor://` or `windsurf://`. Or set **New chats open in** to **Background**
on the watch (`claude agents` lists those chats).

**Usage numbers are old or missing**
They come from Claude Code itself. Run `/usage` in Claude Code once; the watch
shows how old the numbers are.

**The QR code expired**
Run `python3 setup.py --watch-only` for a fresh one.

**Where things are**
The bridge lives in `~/.claude/watch-bridge/` (on Windows: `C:\Users\<you>\.claude\watch-bridge\`):
`config.json` (settings and the token), `bridge.log` (log), `last-recording.opus` (last voice message).

## Uninstall

Run `python3 setup.py --uninstall` (on Windows: `py setup.py --uninstall`).
This removes the hooks from Claude Code and stops the helper from starting.
Remove the app from the watch in the Zepp app.

## Privacy and security

- Recordings from **Speak** become text on your computer. Dictation uses the
  service of the watch instead.
- Zepp receives a copy of your watch app, with the token in it, when you create
  the QR code. Do not share the QR code.
- The bridge only accepts requests that carry a secret token, created on your
  computer during setup. The token is built into your copy of the watch app
  and is never committed to git.
- **Bluetooth (Mac):** the link is encrypted. Wi-Fi is off by default when you
  install with `--bluetooth`. The bridge then accepts no connections from the
  network, and the phone does not contact the computer.
- **Wi-Fi:** traffic between phone and computer is plain HTTP, and it includes the
  token. If the phone cannot find the computer, it tries each address on the
  local network. Use it only on networks you trust.
- Messages from the watch go straight into your Claude chat, as if you had typed them.

---

## For developers

```
bridge/   the computer side (Python, standard library only)
  server.py      HTTP bridge: /hook and /statusline from Claude Code (local only),
                 /status /say /audio /settings for the phone (token)
  hook.py        Claude Code hook: forwards events to the bridge
  wait.py        asyncRewake hook: wakes a Claude session with a watch message
  statusline.py  status line: passes usage limits to the bridge
  approve.py     PermissionRequest hook: waits for Approve / Deny, or the answer to a question, from the watch
  bluetooth/     the Mac's Bluetooth helper (Swift), passes watch requests to /rpc
  voice.py       re-wraps the watch's Opus packets as Ogg, transcribes with faster-whisper
  install.py     installs hooks + start-at-login (launchd / Startup folder / systemd)
watch/    the Zepp OS app (API 3.0+)
  page/          index (main), sessions, approve, usage, settings, replies
  utils/         layout.js (round/square scaling), prefs.js (settings),
                 link.js (Bluetooth), ask.js (Bluetooth or phone)
  app-side/      runs in the Zepp phone app, relays to the bridge
  setting/       the settings page inside the Zepp phone app
  assets/        common.s (square, 390 wide) and common.r (round, 480 wide)
tools/
  install_watch.py   writes app-side/config.js, builds, shows the install QR
  render_frames.py   renders the crab animation (needs numpy and Pillow)
  screen_assets.py   makes the round-screen images and the gear button
setup.py   the guided setup that ties it together
```

### Without the phone (Mac only)

`python3 bridge/install.py --bluetooth` builds and starts a small helper that the
watch connects to directly. Open the app on the watch once and accept the pairing
on both sides. This also turns Wi-Fi off and makes a new token, so install the watch
app again. To keep Wi-Fi as a second route, add `--wifi`. Speak then uses the watch's own dictation, which still needs the phone
nearby; if your watch has none, set **Speak button uses** to **Keyboard** or
**Quick replies**. On a computer managed by your company, ask IT first.
The helper keeps an icon in the Dock: without one, macOS broadcasts too rarely for
the watch to find it. `--no-bluetooth` removes the helper.

Manual steps, if you prefer: `python3 bridge/install.py`, then
`python3 tools/install_watch.py --watch "Amazfit Bip 6"`.
Rerun `bridge/install.py` after changing anything in `bridge/`.

How messages reach Claude: every Claude Code session runs `wait.py` in the
background (an `asyncRewake` hook on SessionStart and Stop) that long-polls
the bridge. When the watch sends text, that hook exits with code 2 and
Claude Code wakes the session with it. Nothing is typed or clicked.

Bridge settings in `~/.claude/watch-bridge/config.json`: `port`, `token`,
`whisper_model` (`small` by default; `base` is faster, `medium` more accurate),
`voice_language`, `new_chat_where` (`ide` or `background`), `ide_link`,
`new_chat_dir`, `new_chat_flags`, `claude_path`, `stale_seconds`.
Restart the bridge after editing (rerun `bridge/install.py`).
