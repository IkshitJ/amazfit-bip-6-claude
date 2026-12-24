// A permission prompt: what Claude wants to do, in full, with the buttons
// below it. The answer counts for this one request only.
import { createWidget, widget, prop, align, text_style } from '@zos/ui'
import { back } from '@zos/router'
import { showToast } from '@zos/interaction'
import { BasePage } from '@zeppos/zml/base-page'
import { stayOpen } from '../utils/stay'
import { box, pick } from '../utils/layout'
import { textHeight, textBox } from '../utils/text'
import { ask, pageOpened } from '../utils/ask'

const C = pick(
  { x: 56, w: 372, top: 84, heading: { x: 90, y: 26, w: 300, h: 50 } },
  { x: 26, w: 338, top: 66, heading: { x: 45, y: 8, w: 300, h: 50 } },
)

Page(
  BasePage({
    state: { request: null, project: '', sending: false, gone: false },

    onInit(params) {
      try {
        const p = JSON.parse(params || '{}')
        this.state.request = p.ask
        this.state.project = p.project
      } catch (e) {}
    },

    build() {
      stayOpen()
      pageOpened()
      const r = this.state.request || { text: 'Nothing to approve' }
      this.state.gone = false
      this.line({ ...C.heading, text_size: 20 }, (this.state.project || '') + '\nAllow ' + (r.tool || '') + '?', 0xffd23f)
      this.state.y = C.top
      this.parts = []
      if (r.id && r.more) {
        this.foot = this.line({ x: C.x, y: C.top + 40, w: C.w, h: 60, text_size: 20 }, 'Loading…', 0x9a9a9a)
        return this.load(0)
      }
      this.show([r.text + (r.cut ? '…\n\n' + r.cut + ' more characters: approve it on the computer.' : '')])
      if (r.id) this.buttons(!r.cut)
    },

    // A long command comes in parts. Approve shows only below all of it.
    load(from) {
      const stop = (why) => {
        if (this.state.gone) return
        this.foot.setProperty(prop.TEXT, '')
        this.show(this.parts.concat([why + ': approve it on the computer.']))
        this.buttons(false)
      }
      ask(this, 'read_ask', { id: this.state.request.id, from }, 15000)
        .then((p) => {
          if (this.state.gone) return
          if (!p || !p.text) return stop((p && p.error) || 'Could not load the rest')
          this.parts.push(p.text.replace(/\n$/, ''))
          if (p.next) return this.load(p.next)
          this.foot.setProperty(prop.TEXT, '')
          this.show(this.parts)
          this.buttons(true)
        })
        .catch(() => stop('Connection lost'))
    },

    line(b, text, color) {
      return createWidget(widget.TEXT, {
        ...box(b), text, color, align_h: align.CENTER_H, align_v: align.TOP, text_style: text_style.WRAP,
      })
    },

    // For a message: who gets it above the box, only the message in the box.
    show(parts) {
      const [head, ...rest] = parts[0].split('\n\nmessage:\n')
      if (rest.length) {
        const h = textHeight(head, 28, C.w)
        this.line({ x: C.x, y: this.state.y, w: C.w, h, text_size: 28 }, head, 0xffffff)
        this.state.y += h + 6
        parts = [rest.join('\n\nmessage:\n')].concat(parts.slice(1))
      }
      this.state.y = textBox(C.x, this.state.y, C.w, parts)
    },

    buttons(approve) {
      let y = this.state.y + 16
      const button = (label, color, behavior) => {
        createWidget(widget.BUTTON, {
          ...box({ x: C.x, y, w: C.w, h: 60, radius: 30, text_size: 24 }), text: label,
          color: 0xffffff, normal_color: color, press_color: 0x4a4a4a, click_func: () => this.answer(behavior),
        })
        y += 74
      }
      if (approve) button('Approve once', 0x1f6b3a, 'allow')
      button('Deny', 0x7a2323, 'deny')
      this.line({ x: C.x, y, w: C.w, h: pick(110, 40), text_size: 16 }, '', 0)
    },

    onDestroy() { this.state.gone = true },

    answer(behavior) {
      if (this.state.sending) return
      this.state.sending = true
      ask(this, 'answer', { id: this.state.request.id, behavior }, 15000)
        .then((r) => {
          showToast({ content: r && r.ok ? (behavior === 'allow' ? 'Approved' : 'Denied') : (r && r.error) || 'Could not send' })
          setTimeout(() => { if (!this.state.gone) back() }, 1000)
        })
        .catch(() => showToast({ content: 'No answer: check the computer' }))
        .finally(() => { this.state.sending = false })
    },
  }),
)
