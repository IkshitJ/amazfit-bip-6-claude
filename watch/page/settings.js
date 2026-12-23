// Settings screen. Tap a row to switch to its next choice. The top group is
// kept on the watch; "On the computer" is stored by the bridge (read and
// changed through the phone, so it needs the computer to be reachable).
// Scroll down for more.
import { createWidget, widget, prop, align, text_style } from '@zos/ui'
import { push } from '@zos/router'
import { showToast } from '@zos/interaction'
import { BasePage } from '@zeppos/zml/base-page'
import { stayOpen } from '../utils/stay'
import { box, pick } from '../utils/layout'
import * as prefs from '../utils/prefs'
import { ask, applyLink, pageOpened } from '../utils/ask'

const ROW_H = 92           // label + button + gap, in design pixels
const C = pick(
  { x: 80, w: 320, top: 70, heading: { x: 140, y: 22, w: 200, h: 40 } },
  { x: 30, w: 330, top: 60, heading: { x: 60, y: 10, w: 270, h: 40 } },
)
const HEAD = 0x8a8a8a
const BUTTON = 0x262626
const ACCENT = 0xff7c52

Page(
  BasePage({
    state: { y: 0, remote: null },

    build() {
      stayOpen()
      pageOpened()
      createWidget(widget.TEXT, {
        ...box({ ...C.heading, text_size: 28 }), text: 'Settings', color: 0xffffff,
        align_h: align.CENTER_H, align_v: align.CENTER_V,
      })
      this.state.y = C.top
      prefs.LOCAL.forEach((setting) => this.localRow(setting))
      this.section('On the computer')
      this.remote = {}
      prefs.REMOTE.forEach((setting) => this.remoteRow(setting))
      this.section('More')
      this.linkRow('Quick replies', 'Send one now', () => push({ url: 'page/replies', params: JSON.stringify({ fresh: false }) }))
      this.note('Bridge address, token and your own quick replies: Zepp app > Profile > your watch > Claude Remote > Settings.')
      this.loadRemote()
    },

    // ---- rows ------------------------------------------------------------

    section(title) {
      this.state.y += 14
      createWidget(widget.TEXT, {
        ...box({ x: C.x, y: this.state.y, w: C.w, h: 32, text_size: 22 }), text: title, color: ACCENT,
        align_h: align.CENTER_H, align_v: align.CENTER_V,
      })
      this.state.y += 40
    },

    row(label, value, onTap) {
      const y = this.state.y
      createWidget(widget.TEXT, {
        ...box({ x: C.x, y, w: C.w, h: 26, text_size: 18 }), text: label, color: HEAD,
        align_h: align.CENTER_H, align_v: align.CENTER_V,
      })
      const b = box({ x: C.x, y: y + 28, w: C.w, h: 52, radius: 26, text_size: 22 })
      const button = createWidget(widget.BUTTON, {
        ...b, text: value, color: 0xffffff, normal_color: BUTTON, press_color: 0x4a4a4a,
        click_func: onTap,
      })
      this.state.y += ROW_H
      return { button, b }
    },

    setText(r, text) {
      r.button.setProperty(prop.MORE, { ...r.b, text, color: 0xffffff, normal_color: BUTTON, press_color: 0x4a4a4a })
    },

    localRow(setting) {
      let value = prefs.get(setting.key)
      const r = this.row(setting.label, prefs.label(setting, value), () => {
        value = prefs.next(setting, value)
        prefs.set(setting.key, value)
        if (setting.key === 'link') applyLink()
        this.setText(r, prefs.label(setting, value))
      })
    },

    remoteRow(setting) {
      const r = this.row(setting.label, '…', () => this.changeRemote(setting, r))
      this.remote[setting.key] = r
    },

    linkRow(label, value, onTap) {
      this.row(label, value + '  ›', onTap)
    },

    note(text) {
      createWidget(widget.TEXT, {
        ...box({ x: C.x, y: this.state.y + 6, w: C.w, h: 110, text_size: 17 }), text, color: HEAD,
        align_h: align.CENTER_H, align_v: align.TOP, text_style: text_style.WRAP,
      })
      // Empty space at the bottom so the last rows can scroll clear of a round edge.
      createWidget(widget.TEXT, { ...box({ x: C.x, y: this.state.y + 120, w: C.w, h: pick(140, 40) }), text: '' })
    },

    // ---- settings kept by the bridge -------------------------------------

    loadRemote() {
      ask(this, 'settings_get', {}, 9000)
        .then((data) => {
          if (!data || data.error || data.state === 'offline') throw new Error((data && data.error) || 'offline')
          this.state.remote = data
          prefs.REMOTE.forEach((setting) => this.setText(this.remote[setting.key], prefs.label(setting, data[setting.key])))
        })
        .catch(() => {
          this.state.remote = null
          prefs.REMOTE.forEach((setting) => this.setText(this.remote[setting.key], 'Computer offline'))
        })
    },

    changeRemote(setting, r) {
      const current = this.state.remote
      if (!current) {
        showToast({ content: 'Computer not reachable' })
        this.loadRemote()
        return
      }
      const value = prefs.next(setting, current[setting.key])
      this.setText(r, prefs.label(setting, value) + '…')
      ask(this, 'settings_set', { [setting.key]: value }, 9000)
        .then((data) => {
          if (!data || data.error) throw new Error('failed')
          this.state.remote = data
          this.setText(r, prefs.label(setting, data[setting.key]))
        })
        .catch(() => {
          this.setText(r, prefs.label(setting, current[setting.key]))
          showToast({ content: 'Could not change it' })
        })
    },
  }),
)
