// Settings. The first list is kept on the watch; the second lives in the
// bridge on the computer (the watch reads and changes it through the phone).
// The first option of each setting is its default.
import { LocalStorage } from '@zos/storage'

export const LOCAL = [
  {
    key: 'link', label: 'Reach the computer by',
    options: [['auto', 'Bluetooth, then phone'], ['phone', 'Phone only']],
  },
  {
    key: 'buzz', label: 'Vibrate when',
    options: [['all', 'Done or needs you'], ['needs', 'Needs you only'], ['off', 'Never']],
  },
  {
    key: 'speak', label: 'Speak button uses',
    options: [['voice', 'Voice'], ['keyboard', 'Keyboard'], ['replies', 'Quick replies']],
  },
  {
    key: 'refresh', label: 'Check Claude every',
    options: [['3', '3 seconds'], ['5', '5 seconds'], ['10', '10 seconds'], ['30', '30 seconds']],
  },
  {
    key: 'anim', label: 'Crab animation',
    options: [['on', 'On'], ['off', 'Off (saves battery)']],
  },
  {
    key: 'awake', label: 'Screen on while working',
    options: [['off', 'Off'], ['on', 'On (uses battery)']],
  },
  {
    key: 'reclen', label: 'Longest recording',
    options: [['30', '30 seconds'], ['15', '15 seconds'], ['60', '60 seconds']],
  },
]

export const REMOTE = [
  {
    key: 'watch_approve', label: 'Approve from the watch',
    options: [['off', 'Off'], ['on', 'On']],
  },
  {
    key: 'new_chat_where', label: 'New chats open in',
    options: [['ide', 'Editor tab'], ['background', 'Background']],
  },
  {
    key: 'voice_language', label: 'Voice language',
    options: [
      ['en', 'English'], ['auto', 'Auto-detect'], ['es', 'Spanish'], ['fr', 'French'],
      ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['hi', 'Hindi'],
      ['ja', 'Japanese'], ['zh', 'Chinese'], ['ko', 'Korean'], ['ru', 'Russian'], ['nl', 'Dutch'],
    ],
  },
]

export const DEFAULT_REPLIES = [
  'Yes, go ahead', 'No, stop', 'Continue', 'Looks good, thanks', 'Run the tests', 'Explain what you did',
]

let store = null
function storage() {
  if (!store) {
    try {
      store = new LocalStorage()
    } catch (e) {
      const mem = {}                       // no storage on this watch: remember until the app closes
      store = { getItem: (k, d) => (k in mem ? mem[k] : d), setItem: (k, v) => { mem[k] = v } }
    }
  }
  return store
}

function find(list, key) {
  for (let i = 0; i < list.length; i++) if (list[i].key === key) return list[i]
  return null
}

export function label(setting, value) {
  for (let i = 0; i < setting.options.length; i++) {
    if (setting.options[i][0] === value) return setting.options[i][1]
  }
  return String(value == null ? '' : value)
}

export function next(setting, value) {
  const opts = setting.options
  for (let i = 0; i < opts.length; i++) if (opts[i][0] === value) return opts[(i + 1) % opts.length][0]
  return opts[0][0]
}

export function get(key) {
  const setting = find(LOCAL, key)
  const fallback = setting.options[0][0]
  let value = fallback
  try { value = storage().getItem('pref_' + key, fallback) } catch (e) {}
  for (let i = 0; i < setting.options.length; i++) if (setting.options[i][0] === value) return value
  return fallback
}

export function set(key, value) {
  try { storage().setItem('pref_' + key, value) } catch (e) {}
}
