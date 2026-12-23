// Quick replies: tap a ready-made message to send it to Claude. Made for
// answering "Needs you" in one tap, and for watches without a microphone.
// Your own replies can be set in the Zepp app (the app's settings page).
import { createWidget, widget, align, text_style } from '@zos/ui'
import { back } from '@zos/router'
import { showToast } from '@zos/interaction'
import { BasePage } from '@zeppos/zml/base-page'
import { stayOpen } from '../utils/stay'
import { box, pick } from '../utils/layout'
import { DEFAULT_REPLIES } from '../utils/prefs'
import { ask, pageOpened } from '../utils/ask'

const C = pick(
  { x: 80, w: 320, top: 76, heading: { x: 120, y: 22, w: 240, h: 44 } },
  { x: 30, w: 330, top: 64, heading: { x: 45, y: 10, w: 300, h: 44 } },
)
const BLUE = 0x6ea8ff

Page(
  BasePage({
    state: { fresh: false, session: undefined, sending: false, shown: false, gone: false, fallback: null },

    onInit(params) {
      try {
        const p = JSON.parse(params || '{}')
        this.state.fresh = !!p.fresh
        this.state.session = p.session
      } catch (e) {}
    },

    build() {
      stayOpen()
      pageOpened()
      const fresh = this.state.fresh
      createWidget(widget.TEXT, {
        ...box({ ...C.heading, text_size: 26 }), text: fresh ? 'Start a new chat' : 'Quick reply',
        color: fresh ? BLUE : 0xffffff, align_h: align.CENTER_H, align_v: align.CENTER_V,
      })
      // Use the phone's list if it answers quickly, otherwise the built-in one.
      this.state.fallback = setTimeout(() => this.list(DEFAULT_REPLIES), 3000)
      this.request({ method: 'replies' }, { timeout: 3000 })
        .then((data) => {
          clearTimeout(this.state.fallback)
          this.list(data && data.replies && data.replies.length ? data.replies : DEFAULT_REPLIES)
        })
        .catch(() => { clearTimeout(this.state.fallback); this.list(DEFAULT_REPLIES) })
    },

    onDestroy() {
      this.state.gone = true
      if (this.state.fallback) clearTimeout(this.state.fallback)
    },

    list(replies) {
      if (this.state.shown || this.state.gone) return
      this.state.shown = true
      let y = C.top
      replies.forEach((text) => {
        createWidget(widget.BUTTON, {
          ...box({ x: C.x, y, w: C.w, h: 60, radius: 30, text_size: 22 }), text,
          color: 0xffffff, normal_color: this.state.fresh ? 0x16233a : 0x262626, press_color: 0x4a4a4a,
          click_func: () => this.send(text),
        })
        y += 72
      })
      createWidget(widget.TEXT, {
        ...box({ x: C.x, y: y + 4, w: C.w, h: pick(150, 60), text_size: 16 }),
        text: 'Edit these in the Zepp app', color: 0x8a8a8a,
        align_h: align.CENTER_H, align_v: align.TOP, text_style: text_style.WRAP,
      })
    },

    send(text) {
      if (this.state.sending) return
      this.state.sending = true
      const fresh = this.state.fresh
      showToast({ content: fresh ? 'Starting new chat…' : 'Sending…' })
      ask(this, 'say', { text, fresh, session: this.state.session }, fresh ? 85000 : 20000)
        .then((r) => {
          showToast({ content: r && r.ok ? (fresh ? 'New chat started' : 'Sent to Claude') : (r && r.error) || 'Could not send' })
          if (r && r.ok) setTimeout(() => { if (!this.state.gone) back() }, 1200)
        })
        .catch(() => showToast({ content: 'No answer: check the chat before sending again' }))
        .finally(() => { this.state.sending = false })
    },
  }),
)
