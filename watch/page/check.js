// Bluetooth check: opened by tapping the Bluetooth text on the offline screen.
// Scans in four ways and shows how many devices each one heard, to find out
// what keeps the watch from hearing the computer.
import * as ble from '@zos/ble'
import { queryPermission, requestPermission } from '@zos/app'
import { createWidget, widget, prop, align, text_style } from '@zos/ui'
import { setPageBrightTime, resetPageBrightTime } from '@zos/display'
import { box, pick } from '../utils/layout'
import { countDevices } from '../utils/link'

const SCAN_MS = 6000

Page({
  state: { gone: false, lines: [] },

  build() {
    this.state.gone = false
    this.state.lines = []
    try { setPageBrightTime({ brightTime: 60000 }) } catch (e) {}
    this.text = createWidget(widget.TEXT, {
      ...box(pick({ x: 60, y: 90, w: 360, h: 300, text_size: 22 }, { x: 20, y: 60, w: 350, h: 330, text_size: 22 })),
      text: '', color: 0xffffff, align_h: align.CENTER_H, align_v: align.CENTER_V, text_style: text_style.WRAP,
    })
    const app = getApp()._options.globalData
    app.link.stop()
    const phone = (on) => { try { on ? app.messaging.connect() : app.messaging.disConnect() } catch (e) { this.say('phone link: ' + e.message) } }
    const steps = [
      ['1 app, phone on', app.link.count],
      ['2 page, phone on', (ms, done) => countDevices(ble, ms, done)],
      ['3 page, phone off', (ms, done) => { phone(false); countDevices(ble, ms, done) }],
      ['4 app, phone off', app.link.count],
    ]
    const next = (i) => {
      if (this.state.gone) return
      if (i === steps.length) { phone(true); this.say('Finished') ; return }
      this.show('Scanning ' + (i + 1) + ' of 4…')
      // A pause lets the previous scan end.
      setTimeout(() => {
        if (this.state.gone) return
        steps[i][1](SCAN_MS, (result) => { this.say(steps[i][0] + ': ' + result); next(i + 1) })
      }, 1000)
    }
    // 2 = granted, 1 = unknown to this watch, 0 = not granted.
    const permissions = ['device:os.ble']
    let granted
    try { granted = queryPermission({ permissions })[0] } catch (e) { granted = 'error ' + e.message }
    this.say('Permission: ' + granted)
    if (granted !== 0) return next(0)
    let asked = false
    const go = (answer) => {
      if (asked) return
      asked = true
      this.say('Asked: ' + answer)
      next(0)
    }
    try {
      const r = requestPermission({ permissions, callback: (a) => go(String(a)) })
      if (r !== 0) go('code ' + r)
    } catch (e) { go('error ' + e.message) }
  },

  onDestroy() {
    this.state.gone = true
    try { ble.mstStopScan() } catch (e) {}
    try { resetPageBrightTime() } catch (e) {}
  },

  say(line) {
    this.state.lines.push(line)
    this.show('')
  },

  show(now) {
    if (!this.state.gone) this.text.setProperty(prop.TEXT, ['Bluetooth check'].concat(this.state.lines, now || []).join('\n'))
  },
})
