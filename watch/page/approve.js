// A permission prompt: what Claude wants to do, in full, with the buttons
// below it. The answer counts for this one request only.
import { createWidget, widget, align, text_style } from '@zos/ui'
import { back } from '@zos/router'
import { showToast } from '@zos/interaction'
import { BasePage } from '@zeppos/zml/base-page'
import { stayOpen } from '../utils/stay'
import { box, pick } from '../utils/layout'
import { textHeight } from '../utils/text'
import { ask, pageOpened } from '../utils/ask'

const C = pick(
  { x: 70, w: 340, top: 84, heading: { x: 120, y: 26, w: 240, h: 50 } },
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
      const line = (b, text, color) => createWidget(widget.TEXT, {
        ...box(b), text, color, align_h: align.CENTER_H, align_v: align.TOP, text_style: text_style.WRAP,
      })
      line({ ...C.heading, text_size: 20 }, 'Allow ' + (r.tool || '') + '?\n' + (this.state.project || ''), 0xffd23f)
      const text = r.text + (r.cut ? '…\n\n' + r.cut + ' more characters: approve it on the computer.' : '')
      const h = textHeight(text, 20, C.w)
      line({ x: C.x, y: C.top, w: C.w, h, text_size: 20 }, text, 0xffffff)
      if (!r.id) return
      let y = C.top + h + 16
      const button = (label, color, behavior) => {
        createWidget(widget.BUTTON, {
          ...box({ x: C.x, y, w: C.w, h: 60, radius: 30, text_size: 24 }), text: label,
          color: 0xffffff, normal_color: color, press_color: 0x4a4a4a, click_func: () => this.answer(behavior),
        })
        y += 74
      }
      if (!r.cut) button('Approve once', 0x1f6b3a, 'allow')
      button('Deny', 0x7a2323, 'deny')
      line({ x: C.x, y, w: C.w, h: pick(110, 40), text_size: 16 }, '', 0)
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
