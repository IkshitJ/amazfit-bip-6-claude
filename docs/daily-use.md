# Daily use: work with Claude Code from your watch

This guide is for a Mac with the Bluetooth link. For the first installation, see the [README](../README.md).

## Start your day

1. Open Claude Code on the Mac, in the project that you want to work on.
2. Send at least one message, so that the chat shows on the watch.
3. Keep the Mac awake. For example, `caffeinate -i -t 36000` in a terminal prevents idle sleep for 10 hours.
4. Open **Claude Remote** on the watch.
5. Tap the project name at the top to select a chat.

The bridge and the Bluetooth helper start when you log in. If the Mac sleeps, the watch is offline.

## On the watch

| Tap | Result |
|---|---|
| Project name | All open chats. A yellow name means that another chat needs you |
| Answer box | The full answer, or the question that Claude asks |
| **Speak** | Dictate a message to the chat on the screen |
| **+** | Start a new chat |
| **Answer** | Select an option for a question from Claude |
| **Review** | Read a permission prompt, then tap **Approve once** or **Deny** |
| **Usage** | Your 5-hour and weekly limits |
| Gear | Settings |

- **Approve / Deny** is off until you turn it on in Settings on the watch.
- You have 10 minutes to answer a prompt on the watch. After that, answer it on the Mac.
- You can approve commands of up to 12,000 characters. The buttons are below the full text.
- A spoken "yes" does not approve an action such as sending a message. Claude then shows a question with **Yes** and **No**. Tap the answer.
- A Slack prompt shows the name of the person or channel. If the bridge has not seen the name yet, it shows the ID.
- Edit prompts show the file name, but not the changes. Read important changes on the Mac.
- Plans need an answer on the Mac.
- In auto mode, Claude Code can block an action without a prompt that the watch can show. Continue on the Mac.

## What must be true

- The Mac is on and awake, and you are logged in. A closed lid usually puts it to sleep.
- Bluetooth is on, and the watch is near the Mac.
- For dictation on the Balance 3, the phone must be near the watch.

## Security

- Wi-Fi is off. The bridge accepts connections only from this Mac, and the phone does not contact it.
- The Bluetooth link is encrypted, and both sides prove that they know the token.
- Set a screen lock on the watch. A person with your unlocked watch near the Mac can read chats and approve commands.
- Do not share the QR code of the installation. The app in it contains the token.
- Dictation uses the service of the watch. Do not dictate passwords or confidential data.
- `python3 bridge/install.py --wifi` turns Wi-Fi on again. `--no-wifi` turns it off and makes a new token.
- After each change, install the watch app again.

## If something does not work

| Problem | Do this |
|---|---|
| **Offline** | Wake the Mac. If the watch is still offline, run `python3 bridge/install.py` again |
| Still offline | Tap the Bluetooth text on the watch to start the check |
| Watch finds no Mac | Turn Bluetooth on the Mac off and on. Close other apps that use Bluetooth in the background |
| A chat is missing | Send one message in that chat on the Mac |
| "Claude isn't listening yet" | Send one message in that chat on the Mac |
| Usage is old or empty | Run `python3 bridge/install.py --usage` |

Logs: `~/.claude/watch-bridge/bridge.log` and `~/.claude/watch-bridge/bluetooth.log`.

## Update

Run these commands from the repository folder, then scan the QR code in the Zepp app.
Make sure that no permission prompt waits on the watch, because the first command restarts the bridge.

```
python3 bridge/install.py
python3 tools/install_watch.py --watch "Amazfit Balance 3"
```

## Stop or remove

- Turn off only Bluetooth: `python3 bridge/install.py --no-bluetooth`
- Remove everything on the Mac: see **Uninstall** in the [README](../README.md#uninstall).
