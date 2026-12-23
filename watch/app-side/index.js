// Runs inside the Zepp app on the phone. The watch has no network of its own,
// so every request from the watch page is relayed from here to the bridge on
// the computer (same Wi-Fi).
import { BaseSideService } from '@zeppos/zml/base-side'
import * as config from './config'

const { DEFAULT_HOST, DEFAULT_TOKEN } = config
// Older generated config.js files have no BACKUP_HOSTS (e.g. "my-mac.local:8765").
const BACKUP_HOSTS = config.BACKUP_HOSTS || []
// Off: this phone never contacts the computer, so the token never goes over Wi-Fi.
const WIFI = config.WIFI !== false
const REPLY_SLOTS = 6
const store = () => settings.settingsStorage

function userHost() {
  return (store().getItem('host') || DEFAULT_HOST).trim()
}

function bridge() {
  // The address last found by `discover` (the computer's Wi-Fi address can
  // change after a restart) wins; then the one typed into the app's settings
  // page in the Zepp app; then the one baked in at build time.
  const host = (store().getItem('found_host') || userHost()).trim()
  const token = (store().getItem('token') || DEFAULT_TOKEN).trim()
  return { host, token }
}

// ---- Finding the computer again after its address changed ----

function port(host) {
  const m = /:(\d+)$/.exec(host)
  return m ? m[1] : '8765'
}

function subnet(host) {
  const m = /^(\d+\.\d+\.\d+)\.\d+(:\d+)?$/.exec(host)
  return m ? m[1] : null
}

let searching = null    // the discovery in progress, if any
let lastScan = 0        // when the whole network was last searched in vain
const SCAN_COOLDOWN = 60000

// Does `host` answer as our bridge with our token?
function probe(fetchFn, host, token, timeout) {
  return fetchFn({ url: 'http://' + host + '/status', method: 'GET', timeout,
                   headers: { 'X-Token': token } })
    .then((res) => {
      const body = typeof res.body === 'string' ? JSON.parse(res.body) : res.body
      if (res.status === 200 && body && body.state) return host
      throw new Error('not the bridge')
    })
}

function firstOf(fetchFn, hosts, token, timeout) {
  return new Promise((resolve) => {
    let left = hosts.length
    if (!left) return resolve(null)
    hosts.forEach((h) => probe(fetchFn, h, token, timeout)
      .then((ok) => { resolve(ok) }, () => { if (--left === 0) resolve(null) }))
  })
}

// Try the known names first, then every address on the same /24 network,
// in small batches so the phone isn't flooded. Remembers what answers.
function discover(fetchFn) {
  if (searching) return searching
  const { host, token } = bridge()
  const p = port(host)
  const known = [host, userHost(), DEFAULT_HOST].concat(BACKUP_HOSTS)
    .filter((h, i, all) => h && all.indexOf(h) === i)
  searching = firstOf(fetchFn, known, token, 3000).then((found) => {
    if (found || Date.now() - lastScan < SCAN_COOLDOWN) return found
    const nets = known.map(subnet).filter((n, i, all) => n && all.indexOf(n) === i)
    const candidates = []
    nets.forEach((n) => { for (let i = 1; i < 255; i++) candidates.push(n + '.' + i + ':' + p) })
    const batch = (start) => start >= candidates.length
      ? Promise.resolve(null)
      : firstOf(fetchFn, candidates.slice(start, start + 32), token, 1500)
        .then((f) => f || batch(start + 32))
    return batch(0).then((f) => { lastScan = f ? 0 : Date.now(); return f })
  }).then((found) => {
    if (found && found !== bridge().host) store().setItem('found_host', found)
    return found
  }).catch(() => null)
  const done = () => { searching = null }
  searching.then(done, done)
  return searching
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

    // A new address typed into the settings page replaces the one found earlier.
    onSettingsChange(e) {
      if (e && e.key === 'host') store().removeItem('found_host')
    },

    send(path, method, payload, timeout) {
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

    // If the computer can't be reached, look for it (its address may have
    // changed) and, when found somewhere else, retry once there. Messages and
    // recordings are retried too: a failed connection means nothing arrived.
    callBridge(path, method, payload, timeout) {
      return this.send(path, method, payload, timeout).catch((e) => {
        const before = bridge().host
        return discover(this.fetch.bind(this)).then((found) => {
          if (!found || found === before) throw e
          return this.send(path, method, payload, timeout)
        })
      })
    },

    onRequest(req, res) {
      if (!WIFI && req.method !== 'replies') {
        const why = 'Bluetooth is not connected'
        return res(null, req.method === 'status' ? { state: 'offline', detail: why, wifi: false } : { ok: false, error: why, wifi: false }, { dataType: 'json' })
      }
      // A voice recording arrives as raw bytes rather than a JSON request.
      if (req instanceof ArrayBuffer || ArrayBuffer.isView(req)) {
        // Its first byte says where it goes: 1 = start a new chat, 0 = current one.
        const bytes = Buffer.from(req)
        // Then the length of the chat's id, and the id (none = the latest chat).
        const at = 2 + bytes[1]
        const session = bytes.slice(2, at).toString() || undefined
        this.callBridge('/audio', 'POST', { b64: bytes.slice(at).toString('base64'), new: bytes[0] === 1, session }, 95000)
          .then((data) => res(null, data, { dataType: 'json' }))
          .catch((e) => res(null, { ok: false, error: 'Computer: ' + ((e && e.message) || 'not reachable') }, { dataType: 'json' }))
        return
      }
      if (req.method === 'status') {
        const picked = req.params && req.params.session
        this.callBridge('/status' + (picked ? '?session=' + encodeURIComponent(picked) : ''), 'GET')
          .then((data) => res(null, data.error ? { state: 'offline', detail: 'Wrong token: check app settings' } : data))
          .catch((e) => res(null, { state: 'offline', detail: 'Computer ' + bridge().host + ': ' + ((e && e.message) || 'not reachable') }))
      } else if (req.method === 'say') {
        this.callBridge('/say', 'POST', { text: req.params.text, new: !!req.params.fresh, session: req.params.session }, req.params.fresh ? 80000 : 0)
          .then((data) => res(null, data))
          .catch(() => res(null, { ok: false, error: 'Computer not reachable' }))
      } else if (req.method === 'settings_get' || req.method === 'settings_set') {
        const set = req.method === 'settings_set'
        this.callBridge('/settings', set ? 'POST' : 'GET', set ? req.params : null)
          .then((data) => res(null, data))
          .catch(() => res(null, { error: 'Computer not reachable' }))
      } else if (['sessions', 'answer', 'read', 'read_ask', 'question'].indexOf(req.method) >= 0) {
        this.callBridge('/rpc', 'POST', { method: req.method, params: req.params })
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
