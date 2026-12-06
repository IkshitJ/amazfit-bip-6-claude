// Runs inside the Zepp app on the phone. The watch has no network of its own,
// so every request from the watch page is relayed from here to the bridge on
// the computer (same Wi-Fi).
import { BaseSideService } from '@zeppos/zml/base-side'
import { DEFAULT_HOST, DEFAULT_TOKEN } from './config'

const REPLY_SLOTS = 6

function bridge() {
  // Values typed into the app's settings page in the Zepp app win over the
  // ones baked in at build time.
  const host = (settings.settingsStorage.getItem('host') || DEFAULT_HOST).trim()
  const token = (settings.settingsStorage.getItem('token') || DEFAULT_TOKEN).trim()
  return { host, token }
}

// Your own quick replies from the settings page (empty = the watch's defaults).
function replies() {
  const out = []
  for (let i = 1; i <= REPLY_SLOTS; i++) {
    const text = (settings.settingsStorage.getItem('reply' + i) || '').trim()
    if (text) out.push(text.slice(0, 80))
  }
  return out
}

AppSideService(
  BaseSideService({
    onInit() {},
    onRun() {},
    onDestroy() {},

    callBridge(path, method, payload, timeout) {
      const { host, token } = bridge()
      const options = {
        url: 'http://' + host + path,
        method,
        timeout: timeout || 7000,
        headers: { 'Content-Type': 'application/json', 'X-Token': token },
      }
      if (payload) options.body = JSON.stringify(payload)
      return this.fetch(options).then((res) =>
        typeof res.body === 'string' ? JSON.parse(res.body) : res.body,
      )
    },

    onRequest(req, res) {
      // A voice recording arrives as raw bytes rather than a JSON request.
      if (req instanceof ArrayBuffer || ArrayBuffer.isView(req)) {
        // Its first byte says where it goes: 1 = start a new chat, 0 = current one.
        const bytes = Buffer.from(req)
        this.callBridge('/audio', 'POST', { b64: bytes.slice(1).toString('base64'), new: bytes[0] === 1 }, 95000)
          .then((data) => res(null, data, { dataType: 'json' }))
          .catch((e) => res(null, { ok: false, error: 'Computer: ' + ((e && e.message) || 'not reachable') }, { dataType: 'json' }))
        return
      }
      if (req.method === 'status') {
        this.callBridge('/status', 'GET')
          .then((data) => res(null, data.error ? { state: 'offline', detail: 'Wrong token: check app settings' } : data))
          .catch((e) => res(null, { state: 'offline', detail: 'Computer ' + bridge().host + ': ' + ((e && e.message) || 'not reachable') }))
      } else if (req.method === 'say') {
        this.callBridge('/say', 'POST', { text: req.params.text, new: !!req.params.fresh }, req.params.fresh ? 80000 : 0)
          .then((data) => res(null, data))
          .catch(() => res(null, { ok: false, error: 'Computer not reachable' }))
      } else if (req.method === 'settings_get' || req.method === 'settings_set') {
        const set = req.method === 'settings_set'
        this.callBridge('/settings', set ? 'POST' : 'GET', set ? req.params : null)
          .then((data) => res(null, data))
          .catch(() => res(null, { error: 'Computer not reachable' }))
      } else if (req.method === 'replies') {
        res(null, { replies: replies() })
      } else {
        res(null, { ok: false, error: 'unknown request' })
      }
    },
  }),
)
