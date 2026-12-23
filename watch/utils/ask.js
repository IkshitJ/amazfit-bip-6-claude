// Every request to the computer goes through ask(): straight over Bluetooth
// when the Mac is connected, otherwise through the phone.
import * as prefs from './prefs'

function shared() {
  try {
    const app = getApp()
    return (app._options && app._options.globalData) || app.globalData || {}
  } catch (e) { return {} }
}

export function overBluetooth() {
  const link = shared().link
  return !!(link && link.ready())
}

// How far the Bluetooth connection got, for the "offline" screen.
export function bluetoothStage() {
  const link = shared().link
  return link ? link.stage() : 'not available'
}

// Call when a page opens or is shown again.
export function pageOpened() {
  const link = shared().link
  if (link) link.restart()
}

export function applyLink() {
  const link = shared().link
  if (!link) return
  if (prefs.get('link') === 'auto') link.start()
  else link.stop()
}

// The chat picked on the Chats page; undefined = whichever is the latest.
export function picked() { return shared().picked || undefined }
export function pickChat(id) { shared().picked = id }

// The question being answered, kept while its pages follow each other.
export function openQuestion() { return shared().question }
export function setQuestion(q) { shared().question = q }

const SAFE_TO_REPEAT = ['status', 'sessions', 'settings_get', 'read', 'read_ask', 'question']

export function ask(page, method, params, timeout) {
  const viaPhone = () => page.request({ method, params }, { timeout })
  if (!overBluetooth()) {
    const sent = viaPhone()
    if (SAFE_TO_REPEAT.indexOf(method) < 0) return sent
    // Bluetooth may connect while the phone is still trying: first answer wins.
    return new Promise((resolve, reject) => {
      let direct = null
      const look = setInterval(() => {
        if (direct || !overBluetooth()) return
        clearInterval(look)
        direct = shared().link.request(method, params, timeout)
        direct.then(resolve, () => {})
      }, 300)
      const failed = (settle) => {
        clearInterval(look)
        if (!direct && overBluetooth()) direct = shared().link.request(method, params, timeout)
        if (direct) direct.then(resolve, settle)
        else settle()
      }
      sent.then(
        (r) => {
          // Wi-Fi is off: only Bluetooth can answer, so give it time to connect.
          if (r && r.wifi === false && !direct) {
            setTimeout(() => failed(() => resolve(r)), Math.max(0, (timeout || 9000) - 2000))
            return
          }
          if (r && (r.error || r.state === 'offline')) return failed(() => resolve(r))
          clearInterval(look)
          resolve(r)
        },
        (e) => failed(() => reject(e)),
      )
    })
  }
  return shared().link.request(method, params, timeout).catch((e) => {
    // Anything else may have arrived already: sending it again could repeat it.
    if (SAFE_TO_REPEAT.indexOf(method) < 0) throw e
    return viaPhone()
  })
}
