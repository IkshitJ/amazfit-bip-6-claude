// Settings page shown inside the Zepp app on the phone (Profile > your watch >
// Claude Remote > Settings). Leave the bridge fields empty to use the address
// and token that were built into the app by the setup.
const REPLY_SLOTS = 6

AppSettingsPage({
  build(props) {
    const field = (key, label, placeholder) =>
      TextInput({
        label,
        placeholder,
        value: props.settingsStorage.getItem(key) || '',
        onChange: (value) => props.settingsStorage.setItem(key, value),
      })
    const note = (text) => Text({ style: { color: '#888', fontSize: '12px' } }, [text])
    const replies = []
    for (let i = 1; i <= REPLY_SLOTS; i++) replies.push(field('reply' + i, 'Quick reply ' + i, ''))
    return View({}, [
      Section({ title: 'Computer (the bridge)' }, [
        field('host', 'Address (ip:port)', 'e.g. 192.168.1.20:8765'),
        field('token', 'Token', 'shown at the end of the setup'),
        note('Usually not needed: if your computer gets a new address (for example after a restart), '
          + 'the app finds it again on its own. Fill these in only if that fails. '
          + 'To see the current address and token, run the setup on the computer with --show '
          + '(Mac/Linux: python3 setup.py --show, Windows: py setup.py --show).'),
      ]),
      Section({ title: 'Quick replies' }, replies.concat([
        note('One-tap messages on the watch. Leave all empty to use the built-in ones.'),
      ])),
    ])
  },
})
