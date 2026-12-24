// Direct Bluetooth link to the helper on the Mac (bridge/bluetooth), without
// the phone. request() looks like the phone one: a method, params, a promise.
//
// The Mac only accepts an encrypted link, so the first connection asks you to
// pair. Then both sides prove they know the bridge's token without sending it.
//
// Zepp's docs list separate callback arguments, but real watches pass a single
// object; the profile layout follows what works on real watches as well.
import * as ble from '@zos/ble'
import { DEFAULT_TOKEN } from '../app-side/config'
import { sha256 } from './sha256'

const uuid = (n) => 'c1a0de0' + n + '-3a4e-4f5b-9c2d-6e1f80a9d3c4'
const SERVICE = uuid(1)
const MAC_NAME = 'Claude'
const TO_MAC = uuid(2)
const TO_WATCH = uuid(3)
const CCCD = '2902'                 // the switch that turns notifications on
const FRAME = 400                   // text bytes in one write (Bluetooth allows 512)
const SCAN_MS = 20000               // macOS advertises slowly for a background helper
const PAIR_MS = 45000               // time to accept the pairing on both sides
const RETRY_MS = [2000, 5000, 15000, 30000, 60000]
const GIVE_UP = 5                   // tries without ever finding a Mac

const bare = (id) => String(id).toLowerCase().replace(/[^0-9a-f]/g, '')
const same = (a, b) => bare(a) === bare(b)
const proof = (who, challenge) => sha256(who + ':' + challenge + ':' + DEFAULT_TOKEN).slice(0, 32)

export function encode(text) {
  const raw = encodeURIComponent(text).replace(/%(..)/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  return Array.from(raw, (c) => c.charCodeAt(0))
}

export function decode(bytes) {
  return decodeURIComponent(bytes.map((b) => '%' + (b < 16 ? '0' : '') + b.toString(16)).join(''))
}

// See bridge/bluetooth/frames.swift.
export function frames(number, bytes, size) {
  const whole = [bytes.length >> 8, bytes.length & 255].concat(bytes)
  const out = []
  for (let at = 0; at < whole.length; at += size) {
    out.push([number | (at + size >= whole.length ? 128 : 0)].concat(whole.slice(at, at + size)))
  }
  return out
}

// For the Bluetooth check: how many devices one scan hears, and whether the Mac is one.
// `api` is the caller's own import of @zos/ble.
export function countDevices(api, ms, done) {
  const heard = {}
  let mac = false
  let ok
  try {
    ok = api.mstStartScan((d) => {
      heard[Array.from(new Uint8Array(d.dev_addr)).join()] = true
      if (d.dev_name === MAC_NAME || (d.service_uuid_array || []).some((u) => same(u, SERVICE))) mac = true
    })
  } catch (e) { return done('error ' + e.message) }
  if (!ok) return done('scan refused')
  setTimeout(() => {
    try { api.mstStopScan() } catch (e) {}
    done(Object.keys(heard).length + ' seen' + (mac ? ', Mac found' : ''))
  }, ms)
}

export function createLink() {
  let on = false
  let session = 0                   // goes up on every restart, so late callbacks are ignored
  let up = false                    // connected, encrypted and recognised
  let conn, pid                     // of the current connection
  let writing = null                // the write waiting for its confirmation
  let current = null                // the request waiting for its answer
  let waiting = []
  let number = 0
  let incoming = []
  let tries = 0
  let everFound = false
  let retry = null
  let ears = 0                      // goes up each time the callbacks are registered again
  let due = 0                       // when the last timer should have fired
  let seen = {}                     // devices heard in the last scan, by address
  let stage = 'off'                 // shown on the watch when nothing answers

  const later = (ms, fn) => {
    const mine = session
    due = Math.max(due, Date.now() + ms)
    return setTimeout(() => { if (mine === session) guard(fn) }, ms)
  }
  const guard = (fn) => { try { fn() } catch (e) { drop() } }
  const cb = (fn) => {
    const mine = session
    return (r) => { if (mine === session) guard(() => fn(r || {})) }
  }

  function close() {
    session++
    up = false
    due = 0
    writing = null
    incoming = []
    const quiet = (fn) => { try { fn() } catch (e) {} }
    quiet(() => ble.mstStopScan())
    quiet(() => ble.mstOffAllCb())
    if (pid !== undefined) quiet(() => ble.mstDestroyProfileInstance(pid))
    if (conn !== undefined) quiet(() => ble.mstDisconnect(conn))
    conn = pid = undefined
    abandon()
  }

  function abandon() {
    const lost = (current ? [current] : []).concat(waiting)
    current = null
    waiting = []
    lost.forEach((r) => { clearTimeout(r.timer); r.reject(new Error('Bluetooth link lost')) })
  }

  // The link failed: close it and try again a little later.
  function drop() {
    close()
    if (!on) return
    if (!everFound && tries >= GIVE_UP) { stage = 'Mac not found, reopen the app'; return }
    stage += ' (failed, retrying)'
    retry = later(RETRY_MS[Math.min(tries, RETRY_MS.length - 1)], search)
    tries++
  }

  function search() {
    stage = 'looking for the Mac'
    seen = {}
    const timer = later(SCAN_MS, drop)
    let found = false
    const ok = ble.mstStartScan(cb((d) => {
      const ids = d.service_uuid_array || []
      const addr = Array.from(new Uint8Array(d.dev_addr)).join()
      const before = seen[addr] || {}
      seen[addr] = { name: d.dev_name || before.name, rssi: d.rssi, id: ids.length ? bare(ids[0]).slice(0, 8) : before.id }
      const ours = d.dev_name === MAC_NAME || ids.some((u) => same(u, SERVICE))
      if (found || !ours) return
      found = everFound = true
      clearTimeout(timer)
      ble.mstStopScan()
      connect(new Uint8Array(d.dev_addr).slice().buffer, d.dev_name || MAC_NAME)
    }))
    if (!ok) drop()
  }

  function connect(addr, name) {
    stage = 'connecting'
    const timer = later(15000, drop)
    const ok = ble.mstConnect(addr, cb((r) => {
      clearTimeout(timer)
      if (r.connected !== 0) return drop()
      conn = r.connect_id
      prepare(addr, name)
    }))
    if (!ok) drop()
  }

  function prepare(addr, name) {
    stage = 'opening the service'
    const chara = (id, descs) => ({
      uuid: id, permission: 32, desc: descs.length, len: descs.length,
      list: descs.map((d) => ({ uuid: d, permission: 32 })),
    })
    const list = [chara(TO_MAC, []), chara(TO_WATCH, [CCCD])]
    const timer = later(15000, drop)
    ble.mstOnPrepare(cb((r) => {
      clearTimeout(timer)
      if (r.status !== 0) return drop()
      pid = r.profile
      listen()
      secure(Date.now() + PAIR_MS)
    }))
    later(50, () => {
      if (!ble.mstBuildProfile({
        pair: false, id: conn, profile: name, dev: addr, len: 1,
        list: [{ uuid: true, size: 1, len: 1, list: [{ uuid: SERVICE, permission: 0, len1: list.length, len2: list.length, list }] }],
      })) drop()
    })
  }

  // The watch forgets callbacks (and timers) when another page opens, so this
  // runs again before every request. Older callbacks, if still alive, are ignored.
  function listen() {
    const mine = ++ears
    const hear = (fn) => cb((r) => { if (mine === ears) fn(r) })
    ble.mstOnCharaWriteComplete(hear((w) => written(!w.status)))
    ble.mstOnDescWriteComplete(hear((w) => written(!w.status)))
    ble.mstOnCharaNotification(hear((n) => { if (same(n.uuid, TO_WATCH)) arrived(Array.from(new Uint8Array(n.data))) }))
  }

  // Turning notifications on is refused until the link is encrypted, so keep
  // trying while the pairing goes through.
  function secure(until, asked) {
    stage = 'pairing'
    write(() => ble.mstWriteDescriptor(pid, TO_WATCH, CCCD, new Uint8Array([1, 0]).buffer, 2), (ok) => {
      if (ok) return hello()
      if (Date.now() > until) return drop()
      if (!asked) ble.mstPair(conn)
      later(3000, () => secure(until, true))
    })
  }

  function hello() {
    stage = 'checking the token'
    const mine = String(Date.now()) + Math.random().toString(36).slice(2)
    const refused = () => { stop(); stage = 'the token does not match' }                 // not our Mac, or not our token: don't keep trying
    call('hello', { n: mine }, 10000).then((r) => {
      if (r.proof !== proof('mac', mine)) return refused()
      return call('auth', { proof: proof('watch', r.n) }, 10000).then((a) => {
        if (!a.ok) return refused()
        tries = 0
        up = true
        stage = 'connected'
      })
    }).catch(() => { if (conn !== undefined) drop() })
  }

  function write(start, done) {
    const w = { done }
    w.timer = later(8000, () => { if (writing === w) written(false) })
    writing = w
    start()
  }

  function written(ok) {
    if (!writing) return
    const w = writing
    writing = null
    clearTimeout(w.timer)
    w.done(ok)
  }

  // ---- requests, one at a time ----

  function call(method, params, timeout) {
    return new Promise((resolve, reject) => {
      const r = { resolve, reject, due: Date.now() + (timeout || 10000), body: encode(JSON.stringify({ m: method, p: params || {} })) }
      r.timer = setTimeout(() => {
        reject(new Error('No answer over Bluetooth'))
        waiting = waiting.filter((other) => other !== r)
        if (current === r) { current = null; if (up) drop() }
      }, timeout || 10000)
      waiting.push(r)
      guard(next)
    })
  }

  function next() {
    if (current || writing || !waiting.length) return
    listen()
    const r = current = waiting.shift()
    r.number = number = (number + 1) % 128
    incoming = []
    const parts = frames(r.number, r.body, FRAME)
    const send = () => {
      const part = new Uint8Array(parts.shift())
      write(() => ble.mstWriteCharacteristic(pid, TO_MAC, part.buffer, part.length), (ok) => {
        if (!ok) return drop()
        if (parts.length && current === r) send()
        else if (!current) next()
      })
    }
    send()
  }

  function arrived(frame) {
    if (!current || (frame[0] & 127) !== current.number) return
    incoming = incoming.concat(frame.slice(1))
    if (!(frame[0] & 128)) return
    const r = current
    const bytes = incoming.slice(2)
    const whole = bytes.length === (incoming[0] << 8 | incoming[1])
    current = null
    clearTimeout(r.timer)
    try {
      if (!whole) throw new Error('Answer arrived incomplete')
      r.resolve(JSON.parse(decode(bytes)))
    } catch (e) { r.reject(e) }
    next()
  }

  // ---- for the pages ----

  // While searching, add the strongest devices heard: shows what the Mac looks like from here.
  function describe() {
    if (stage.indexOf('looking') !== 0 && stage.indexOf('Mac not found') !== 0) return stage
    const all = Object.keys(seen).map((k) => seen[k]).sort((a, b) => b.rssi - a.rssi)
    return stage + ', ' + all.length + ' seen' +
      all.slice(0, 3).map((d) => '\n' + (d.name || '?').slice(0, 14) + ' ' + d.rssi + ' ' + (d.id || '-')).join('')
  }

  function start() {
    if (on || typeof ble.mstStartScan !== 'function') return
    on = true
    tries = 0
    guard(search)
  }

  // A page was opened: whatever was under way lost its callbacks and timers.
  function restart() {
    if (!on) return
    if (retry) clearTimeout(retry)
    if (up) {
      // Keep the connection; only what the previous page was waiting for is lost.
      writing = null
      abandon()
      return guard(listen)
    }
    close()
    guard(search)
  }

  function ready() {
    // A timer that died with its page would leave the link stuck: start over.
    const late = up ? (current ? current.due : 0) : due
    if (on && late && Date.now() > late + 3000) {
      close()
      guard(search)
    }
    return up
  }

  function stop() {
    on = false
    stage = 'off'
    if (retry) clearTimeout(retry)
    retry = null
    close()
  }

  return { start, stop, ready, restart, stage: describe, count: (ms, done) => countDevices(ble, ms, done), request: call }
}
