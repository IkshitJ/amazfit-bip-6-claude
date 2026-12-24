// Main screen: the crab, what Claude is doing, and the buttons: Speak to the
// current chat, "+" to speak the first message of a new chat, the gear for
// settings, and Usage. While Claude works the crab hammers, its eyes following
// the hammer; the rest of the time the hammer is put away.
//
// The line at the top names the chat being shown; tap it to pick another one.
//
// Speaking: over Bluetooth the watch's own dictation is used and only the words
// are sent. Otherwise: most Amazfit watches offer no dictation to apps, so the watch
// records your voice, sends the recording through the phone, and the computer
// turns it into text. Watches without a microphone can use the keyboard or
// quick replies instead (Settings > Speak button uses).
import { createWidget, widget, prop, align, text_style, anim_status, createKeyboard, deleteKeyboard, inputType, event } from '@zos/ui'
import { push } from '@zos/router'
import { showToast } from '@zos/interaction'
import { Vibrator } from '@zos/sensor'
import { create, id, codec } from '@zos/media'
import { readFileSync, rmSync } from '@zos/fs'
import { setPageBrightTime, resetPageBrightTime } from '@zos/display'
import { BasePage } from '@zeppos/zml/base-page'
import { stayOpen } from '../utils/stay'
import { box, pick } from '../utils/layout'
import * as prefs from '../utils/prefs'
import { ask, picked, applyLink, pageOpened, overBluetooth, bluetoothStage } from '../utils/ask'

const VOICE_FILE = 'voice.opus'
const ORANGE = 0xff7c52
const RED = 0xff4d4d
const GREEN = 0x4dff9a
const BLUE = 0x6ea8ff      // a new chat, everywhere it appears
const GREY = 0x333333
const YELLOW = 0xffd23f     // a permission prompt to answer
const LOOK = {
  working: { title: 'Working', color: ORANGE },
  done: { title: 'Done', color: GREEN },
  needs: { title: 'Needs you', color: 0xffd23f },
  idle: { title: 'Idle', color: 0x9a9a9a },
  offline: { title: 'Offline', color: RED },
  loading: { title: 'Connecting', color: 0x9a9a9a },
}
const SPEAK_LABEL = { voice: 'Speak', keyboard: 'Type', replies: 'Reply' }

// Layout in design pixels: round watches (480 wide) / square watches (390 wide).
const L = pick({
  model: { x: 140, y: 20, w: 200, h: 26, text_size: 19 },
  pill: { x: 95, y: 48, w: 290, h: 46, radius: 23 },
  project: { x: 105, y: 48, w: 270, h: 46, text_size: 24 },
  art: { x: 112, y: 100 },
  title: { x: 228, y: 122, w: 205, h: 48, text_size: 38 },
  card: { x: 34, y: 196, w: 412, h: 146, radius: 26 },
  detail: { x: 54, y: 204, w: 372, h: 132, text_size: 26 },
  trouble: { x: 54, y: 202, w: 372, h: 136, text_size: 18 },
  left: { x: 146, y: 352, w: 188, h: 60, radius: 30, text_size: 28 },
  right: { x: 165, y: 420, w: 150, h: 42, radius: 21, text_size: 22 },
  plus: { x: 342, y: 352, w: 60, h: 60, radius: 30, text_size: 40 },
  gear: { x: 78, y: 352, w: 60, h: 60 },
  chars: 100, name: 20,
}, {
  project: { x: 60, y: 2, w: 270, h: 26, text_size: 20 },
  model: { x: 60, y: 26, w: 270, h: 18, text_size: 15 },
  art: { x: 45, y: 36 },
  trouble: { x: 28, y: 60, w: 334, h: 200, text_size: 20 },
  title: { x: 70, y: 284, w: 250, h: 44, text_size: 34 },
  detail: { x: 28, y: 328, w: 334, h: 54, text_size: 20 },
  left: { x: 44, y: 388, w: 146, h: 46, radius: 23, text_size: 22 },
  right: { x: 200, y: 388, w: 146, h: 46, radius: 23, text_size: 22 },
  plus: { x: 326, y: 284, w: 44, h: 44, radius: 22, text_size: 32 },
  gear: { x: 20, y: 284, w: 44, h: 44 },
  chars: 50, name: 24,
})
const LEFT = { ...box(L.left), color: 0x000000 }     // black: white on orange is hard to read outdoors
const RIGHT = { ...box(L.right), color: 0xffffff }

function elapsed(sec) {
  if (!sec || sec < 60) return ''
  const m = Math.floor(sec / 60)
  return m < 60 ? ' ' + m + 'm' : ' ' + Math.floor(m / 60) + 'h ' + (m % 60) + 'm'
}

function short(text, n) {
  return text.length <= n ? text : text.slice(0, n - 1) + '…'
}

function clock(ms) {
  const s = Math.floor(ms / 1000)
  return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60)
}

Page(
  BasePage({
    state: {
      last: 'loading', animating: false, timer: null, pollMs: 0, busy: false, mode: 'idle',
      recorder: null, recTimer: null, recStart: 0, fresh: false,
      clockTimer: null, awake: false, label: '',
      session: undefined, target: undefined, ask: null, othersNeed: 0,
    },

    build() {
      stayOpen()
      this.state.dead = false
      this.drawn = {}
      // Text first, so that if anything below fails the reason shows on screen.
      if (L.card) {
        createWidget(widget.FILL_RECT, { ...box(L.pill), color: 0x242424 })
        this.card = createWidget(widget.FILL_RECT, { ...box(L.card), color: 0x1a1a1a })
      }
      this.project = createWidget(widget.TEXT, {
        ...box(L.project), text: '', color: 0xe0e0e0,
        align_h: align.CENTER_H, align_v: align.CENTER_V,
      })
      this.project.addEventListener(event.CLICK_UP, () => {
        if (this.state.mode === 'idle') push({ url: 'page/sessions' })
      })
      this.model = createWidget(widget.TEXT, {
        ...box(L.model), text: '', color: 0xa8a8a8,
        align_h: align.CENTER_H, align_v: align.CENTER_V,
      })
      this.title = createWidget(widget.TEXT, {
        ...box(L.title), text: LOOK.loading.title, color: LOOK.loading.color,
        align_h: L.card ? align.LEFT : align.CENTER_H, align_v: align.CENTER_V,
      })
      this.detail = createWidget(widget.TEXT, {
        ...box(L.detail), text: '', color: 0xffffff,
        align_h: align.CENTER_H, align_v: L.card ? align.CENTER_V : align.TOP, text_style: text_style.WRAP,
      })
      // The picture and the text under it open Claude's answer in full, or what it is asking.
      const read = () => {
        if (this.state.ask) this.onLeft()
        else if (this.state.last === 'needs') {
          // Its prompt is not here: an older answer would only confuse.
          showToast({ content: 'Not ready: try again, or check the computer' })
          this.refresh()
        } else if (this.state.mode === 'idle' && this.state.session && this.state.last !== 'offline') {
          push({ url: 'page/answer', params: JSON.stringify({ session: this.state.session, project: this.state.shown }) })
        }
      }
      // The whole box reacts, whichever of its widgets is on top.
      const tap = () => {
        if (this.state.last !== 'offline') return read()
        if (this.state.mode === 'idle') push({ url: 'page/check' })
      }
      this.detail.addEventListener(event.CLICK_UP, L.card ? tap : read)
      if (this.card) this.card.addEventListener(event.CLICK_UP, tap)
      this.guard('art', () => {
        const at = box(L.art)
        this.still = createWidget(widget.IMG, { x: at.x, y: at.y, src: 'idle.png' })
        this.anim = createWidget(widget.IMG_ANIM, {
          x: at.x, y: at.y, anim_path: 'anim', anim_prefix: 'work', anim_ext: 'png',
          anim_fps: 30, anim_size: 32, repeat_count: 0, anim_repeat: true,
          anim_status: anim_status.STOP,
        })
        this.anim.setProperty(prop.VISIBLE, false)
        this.still.addEventListener(event.CLICK_UP, read)
        this.anim.addEventListener(event.CLICK_UP, read)
      })
      // While offline: how far Bluetooth got.
      this.trouble = createWidget(widget.TEXT, {
        ...box(L.trouble), text: '', color: 0xd0d0d0,
        align_h: align.CENTER_H, align_v: align.CENTER_V, text_style: text_style.WRAP,
      })
      this.trouble.addEventListener(event.CLICK_UP, tap)
      this.guard('buttons', () => {
        this.left = createWidget(widget.BUTTON, {
          ...LEFT, text: 'Speak', normal_color: ORANGE, press_color: 0xb85f43,
          click_func: () => this.onLeft(),
        })
        this.right = createWidget(widget.BUTTON, {
          ...RIGHT, text: 'Usage', normal_color: GREY, press_color: 0x555555,
          click_func: () => this.onRight(),
        })
        // New chat: sits right beside the status word ("Done").
        this.plus = createWidget(widget.BUTTON, {
          ...box(L.plus), text: '+', color: BLUE, normal_color: 0x16233a, press_color: 0x2c4672,
          click_func: () => this.onPlus(),
        })
        // Settings: on the other side of the status word.
        const g = box(L.gear)
        this.gear = createWidget(widget.BUTTON, {
          x: g.x, y: g.y, w: g.w, h: g.h, normal_src: 'gear.png', press_src: 'gear_p.png',
          click_func: () => this.onGear(),
        })
      })
      this.guard('link', () => { pageOpened(); applyLink() })
      this.guard('poll', () => this.applyPrefs())
    },

    onResume() {
      // Back from Settings: pick up anything that changed there.
      if (this.left) this.guard('prefs', () => { pageOpened(); this.applyPrefs() })
    },

    onDestroy() {
      if (this.state.timer) clearInterval(this.state.timer)
      if (this.state.clockTimer) clearInterval(this.state.clockTimer)
      if (this.state.mode === 'recording') this.stopRecorder()
      this.keepAwake(false)
      // Fresh start if this page object is built again.
      Object.assign(this.state, { dead: true, timer: null, pollMs: 0, clockTimer: null, animating: false, awake: false, mode: 'idle', busy: false })
    },

    applyPrefs() {
      this.syncPrefs()
      this.refresh()
    },

    // Cheap, so it also runs on every status update: Settings changes then
    // apply even on watches that don't tell a page it is shown again.
    syncPrefs() {
      const ms = Number(prefs.get('refresh')) * 1000
      if (ms !== this.state.pollMs || !this.state.timer) {
        if (this.state.timer) clearInterval(this.state.timer)
        this.state.pollMs = ms
        this.state.timer = setInterval(() => this.refresh(), ms)
      }
      const label = this.speakLabel()
      if (this.state.mode === 'idle' && label !== this.state.label) {
        this.state.label = label
        this.buttons(label, this.state.ask ? YELLOW : ORANGE, 'Usage')
      }
    },

    speakLabel() {
      if (this.state.ask) return this.state.ask.question ? 'Answer' : 'Review'
      return SPEAK_LABEL[prefs.get('speak')] || 'Speak'
    },

    // Run one step; on failure put the reason on screen instead of dying silently.
    guard(step, fn) {
      try {
        fn()
        return true
      } catch (e) {
        this.put('detail', prop.TEXT, step + ': ' + ((e && e.message) || e))
        return false
      }
    },

    // ---- status ----------------------------------------------------------

    refresh() {
      if (this.state.busy || this.state.mode !== 'idle') return
      this.state.busy = true
      const finish = (data) => {
        if (this.state.dead) return              // page closed while the request was out
        this.state.busy = false
        if (this.state.mode === 'idle') this.guard('show', () => this.show(data))
      }
      // Our own deadline as well: a lost Bluetooth reply must not leave the
      // screen on "Connecting" forever.
      const deadline = setTimeout(() => finish(this.offline('no reply')), 10000)
      ask(this, 'status', { session: picked() }, 9000)
        .then((data) => {
          clearTimeout(deadline)
          if (data && data.state === 'offline' && !data.trouble) data.trouble = this.offline('').trouble
          finish(data || {})
        })
        .catch((e) => {
          clearTimeout(deadline)
          const why = String((e && (e.reason || e.message)) || 'not connected')
          finish(this.offline(/time ?out/i.test(why) ? 'no reply' : why))
        })
    },

    offline(phone) {
      return { state: 'offline', detail: 'Phone: ' + phone, trouble: 'Bluetooth: ' + bluetoothStage() + '\n(tap to check)' }
    },

    show(data) {
      // No session in an "offline" answer: keep the one on screen as the target.
      if (data.session !== undefined && data.session !== this.state.session) {
        this.state.session = data.session
        this.state.last = null                    // another chat's state is not news
        this.state.othersNeed = data.others_need || 0
      }
      this.state.ask = data.ask || null
      this.syncPrefs()
      const state = LOOK[data.state] ? data.state : 'idle'
      this.state.shown = data.project
      const look = LOOK[state]
      const more = (data.count || 1) - 1
      const need = data.others_need || 0
      this.put('project', prop.MORE, {
        text: short(data.project || 'Chats', more > 0 ? L.name - 4 : L.name) + (more > 0 ? '  +' + more : '') + ' ›',
        color: need ? LOOK.needs.color : 0xe0e0e0,
      })
      this.put('model', prop.TEXT, [data.model, data.effort].filter(Boolean).join(' · '))
      this.heading(look.title + (state === 'working' ? elapsed(data.elapsed) : ''), look.color)
      // Only the first lines fit here.
      const detail = (data.detail || '').replace(/https?:\/\//g, '')
      const long = state === 'done' && detail.length > L.chars + 10
      this.put('detail', prop.TEXT, long ? detail.slice(0, L.chars).trim() + '… read ›' : detail)
      if (this.anim) this.hammer(state === 'working' && prefs.get('anim') !== 'off')
      if (L.card && data.trouble) {
        // Everything goes in the card.
        this.put('detail', prop.TEXT, '')
        this.put('trouble', prop.TEXT, detail + '\n' + data.trouble)
      } else {
        this.put('trouble', prop.TEXT, data.trouble || '')
        if (this.still && !L.card) this.still.setProperty(prop.VISIBLE, !data.trouble && !this.state.animating)
      }
      this.keepAwake(state === 'working' && prefs.get('awake') === 'on')
      // Buzz once when Claude finishes or starts waiting on you while you watch.
      const buzz = prefs.get('buzz')
      if (state !== this.state.last && this.state.last === 'working' && buzz !== 'off' &&
          (state === 'needs' || (state === 'done' && buzz === 'all'))) this.buzz()
      // Another chat started waiting on you.
      else if (need > this.state.othersNeed && buzz !== 'off') this.buzz()
      this.state.othersNeed = need
      this.state.last = state
    },

    hammer(on) {
      if (on === this.state.animating) return
      this.state.animating = on
      this.anim.setProperty(prop.VISIBLE, on)
      this.still.setProperty(prop.VISIBLE, !on)
      this.anim.setProperty(prop.ANIM_STATUS, on ? anim_status.START : anim_status.STOP)
    },

    keepAwake(on) {
      if (on === this.state.awake || this.state.mode === 'recording') return
      this.state.awake = on
      try {
        if (on) setPageBrightTime({ brightTime: 10 * 60 * 1000 })
        else resetPageBrightTime()
      } catch (e) {}
    },

    buzz() {
      try {
        const v = new Vibrator()
        v.start()
        setTimeout(() => v.stop(), 400)
      } catch (e) {}
    },

    // ---- buttons ---------------------------------------------------------

    buttons(left, leftColor, right) {
      this.left.setProperty(prop.MORE, { ...LEFT, text: left, normal_color: leftColor, press_color: 0x777777 })
      this.right.setProperty(prop.MORE, { ...RIGHT, text: right, normal_color: GREY, press_color: 0x555555 })
      // "+" and the gear only make sense while nothing is being recorded or sent.
      const idle = this.state.mode === 'idle'
      if (this.plus) this.plus.setProperty(prop.VISIBLE, idle)
      if (this.gear) this.gear.setProperty(prop.VISIBLE, idle)
    },

    // Change a text only when it is different: each change makes the watch redraw.
    put(name, what, value) {
      const now = JSON.stringify(value)
      if (this.drawn[name] === now) return
      this.drawn[name] = now
      this[name].setProperty(what, value)
    },

    // Long ones ("Working 1h 12m") get smaller letters to stay on one line.
    heading(text, color) {
      const size = L.card && text.length > 10 ? 26 : L.title.text_size
      this.put('title', prop.MORE, { ...box({ ...L.title, text_size: size }), text, color })
    },

    banner(title, color, detail) {
      this.heading(title, color)
      this.put('detail', prop.TEXT, detail || '')
    },

    backToIdle() {
      this.state.mode = 'idle'
      this.state.label = this.speakLabel()
      this.buttons(this.state.label, this.state.ask ? YELLOW : ORANGE, 'Usage')
      this.state.awake = true                     // recording changed the screen timeout:
      this.keepAwake(false)                       // put it back (show() re-applies the setting)
      this.refresh()
    },

    onLeft() {
      const waits = this.state.mode === 'idle' && this.state.ask
      if (waits && waits.question) push({ url: 'page/question', params: JSON.stringify({ id: waits.id }) })
      else if (waits) {
        push({ url: 'page/approve', params: JSON.stringify({ ask: this.state.ask, project: this.state.shown }) })
      } else if (this.state.mode === 'idle') this.speak(false)
      else if (this.state.mode === 'recording') this.finishRecording(true)
    },

    onRight() {
      if (this.state.mode === 'idle') push({ url: 'page/usage' })
      else if (this.state.mode === 'recording') this.finishRecording(false)
    },

    onPlus() {
      if (this.state.mode === 'idle') this.speak(true)
    },

    onGear() {
      if (this.state.mode === 'idle') push({ url: 'page/settings' })
    },

    // fresh: what you say becomes the first message of a new chat on the
    // computer instead of going to the chat the watch is showing.
    speak(fresh) {
      const how = prefs.get('speak')
      this.state.target = this.state.session      // the chat on screen now, even if another gets busy meanwhile
      if (how === 'replies') this.replies(fresh)
      else if (how === 'keyboard') this.typeInstead(fresh)
      else if (overBluetooth()) this.typeInstead(fresh, inputType.VOICE)
      else this.startRecording(fresh)
    },

    replies(fresh) {
      push({ url: 'page/replies', params: JSON.stringify({ fresh: !!fresh, session: this.state.target }) })
    },

    // ---- voice -----------------------------------------------------------

    startRecording(fresh) {
      this.state.fresh = fresh
      const ok = this.guard('mic', () => {
        try { rmSync({ path: VOICE_FILE }) } catch (e) {}
        const recorder = create(id.RECORDER)
        recorder.setFormat(codec.OPUS, { target_file: 'data://' + VOICE_FILE })
        recorder.start()
        this.state.recorder = recorder
      })
      if (!ok) {
        // No usable microphone for apps on this watch: type instead.
        this.typeInstead(fresh)
        return
      }
      const maxMs = Number(prefs.get('reclen')) * 1000
      const color = fresh ? BLUE : RED
      this.state.mode = 'recording'
      this.state.recStart = Date.now()
      if (this.anim) this.hammer(false)
      this.banner(fresh ? 'New chat 0:00' : 'Listening 0:00', color, fresh ? 'Say what the new chat should do, then tap Send' : 'Speak now, then tap Send')
      this.buttons('Send', color, 'Cancel')
      // Seconds tick in the title so you can see it is recording.
      this.state.clockTimer = setInterval(() => {
        this.heading((fresh ? 'New chat ' : 'Listening ') + clock(Date.now() - this.state.recStart), color)
      }, 500)
      try { setPageBrightTime({ brightTime: maxMs + 30000 }) } catch (e) {}
      this.state.recTimer = setTimeout(() => this.finishRecording(true), maxMs)
    },

    stopRecorder() {
      if (this.state.recTimer) clearTimeout(this.state.recTimer)
      if (this.state.clockTimer) clearInterval(this.state.clockTimer)
      this.state.clockTimer = null
      this.state.recTimer = null
      try { this.state.recorder.stop() } catch (e) {}
      this.state.recorder = null
    },

    finishRecording(send) {
      if (this.state.mode !== 'recording') return
      const tooShort = Date.now() - this.state.recStart < 700
      this.stopRecorder()
      if (!send || tooShort) {
        if (send) showToast({ content: 'Too short' })
        this.backToIdle()
        return
      }
      this.state.mode = 'sending'
      const color = this.state.fresh ? BLUE : ORANGE
      this.banner('Sending…', color, this.state.fresh ? 'Starting a new chat with your words' : 'Turning your voice into text')
      this.buttons('…', GREY, '…')
      // Give the recorder a moment to finish writing the file.
      setTimeout(() => this.sendRecording(), 500)
    },

    sendRecording() {
      const fresh = this.state.fresh
      const failed = (detail) => this.banner('Not sent', RED, detail)
      let audio
      try { audio = readFileSync({ path: VOICE_FILE }) } catch (e) {}
      if (!audio || !audio.byteLength) {
        this.banner('No audio', RED, 'No microphone? Settings > Speak button uses > Quick replies')
        setTimeout(() => this.backToIdle(), 3500)
        return
      }
      // One leading byte tells the phone where this goes: 1 = a new chat.
      // Then the id of the chat it is for, with its length in front.
      const target = this.state.target || ''
      const packet = new Uint8Array(audio.byteLength + 2 + target.length)
      packet[0] = fresh ? 1 : 0
      packet[1] = target.length
      for (let i = 0; i < target.length; i++) packet[2 + i] = target.charCodeAt(i)
      packet.set(new Uint8Array(audio), 2 + target.length)
      this.request(packet.buffer, { timeout: 100000, dataType: 'json' })
        .then((r) => {
          if (r && r.ok) {
            this.banner(fresh ? 'New chat' : 'Sent', fresh ? BLUE : GREEN, '"' + (r.text || '') + '"')
          } else failed(((r && r.text) ? '"' + r.text + '" ' : '') + ((r && r.error) || 'Could not send'))
        })
        .catch((e) => failed('Phone: ' + ((e && (e.reason || e.message)) || 'not connected')))
        .finally(() => setTimeout(() => this.backToIdle(), 3500))
    },

    // ---- typing ----------------------------------------------------------

    typeInstead(fresh, type) {
      const session = this.state.target
      if (typeof createKeyboard !== 'function') {
        // Older watches have no keyboard for apps either.
        this.replies(fresh)
        return
      }
      try {
        createKeyboard({
          inputType: type === undefined ? inputType.CHAR : type,
          text: '',
          onComplete: (_, result) => {
            const text = ((result && result.data) || '').trim()
            deleteKeyboard()
            if (!text) return
            showToast({ content: fresh ? 'Starting new chat…' : 'Sending…' })
            ask(this, 'say', { text, fresh, session }, fresh ? 85000 : 20000)
              .then((r) => showToast({ content: r && r.ok ? (fresh ? 'New chat started' : 'Sent to Claude') : (r && r.error) || 'Could not send' }))
              .catch(() => showToast({ content: 'No answer: check the chat before sending again' }))
          },
          onCancel: () => deleteKeyboard(),
        })
      } catch (e) {
        this.replies(fresh)
      }
    },
  }),
)
