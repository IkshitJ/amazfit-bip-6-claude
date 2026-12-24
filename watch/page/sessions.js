// Chats: every Claude chat open on the computer. Tap one to keep the main
// screen on it, or "Latest chat" to follow whichever was active last.
import { createWidget, widget, prop, align, text_style, event } from '@zos/ui'
import { back } from '@zos/router'
import { BasePage } from '@zeppos/zml/base-page'
import { stayOpen } from '../utils/stay'
import { box, pick } from '../utils/layout'
import { ask, picked, pickChat, pageOpened } from '../utils/ask'

const C = pick(
  { x: 70, w: 340, top: 76, heading: { x: 140, y: 22, w: 200, h: 44 } },
  { x: 24, w: 342, top: 62, heading: { x: 60, y: 10, w: 270, h: 44 } },
)
const GREY = 0x8a8a8a
const STATE = {
  working: ['Working', 0xff7c52], done: ['Done', 0x4dff9a], needs: ['Needs you', 0xffd23f], idle: ['Idle', 0x9a9a9a],
}

Page(
  BasePage({
    state: { gone: false },

    build() {
      stayOpen()
      pageOpened()
      this.state.gone = false
      this.text({ ...C.heading, text_size: 26 }, 'Chats', 0xffffff)
      this.note = this.text({ x: C.x, y: C.top + 100, w: C.w, h: 60, text_size: 20 }, 'Loading…', GREY)
      ask(this, 'sessions', {}, 9000)
        .then((data) => this.list((data && data.sessions) || null))
        .catch(() => this.list(null))
    },

    onDestroy() { this.state.gone = true },

    // onTap: text drawn over a button takes the tap away from it.
    text(b, text, color, onTap) {
      const t = createWidget(widget.TEXT, {
        ...box(b), text, color, align_h: align.CENTER_H, align_v: align.CENTER_V, text_style: text_style.ELLIPSIS,
      })
      if (onTap) t.addEventListener(event.CLICK_UP, onTap)
      return t
    },

    list(sessions) {
      if (this.state.gone) return
      this.note.setProperty(prop.TEXT, sessions ? (sessions.length ? '' : 'No chat is open') : 'Computer not reachable')
      if (!sessions || !sessions.length) return
      const now = picked()
      let y = C.top
      let tap = this.row(y, 60, !now, null)
      this.text({ x: C.x + 16, y, w: C.w - 32, h: 60, text_size: 22 }, 'Latest chat', 0xffffff, tap)
      y += 72
      sessions.forEach((s) => {
        const look = STATE[s.state] || STATE.idle
        tap = this.row(y, 112, now === s.id, s.id)
        this.text({ x: C.x + 16, y: y + 8, w: C.w - 32, h: 28, text_size: 22 }, s.project || 'Chat', 0xffffff, tap)
        this.text({ x: C.x + 16, y: y + 36, w: C.w - 32, h: 24, text_size: 18 },
          [look[0], s.model, s.effort].filter(Boolean).join(' · '), look[1], tap)
        this.text({ x: C.x + 16, y: y + 62, w: C.w - 32, h: 40, text_size: 17 }, s.prompt || '', GREY, tap)
        y += 124
      })
      this.text({ x: C.x, y, w: C.w, h: pick(120, 40), text_size: 17 }, '', GREY)
    },

    row(y, h, chosen, id) {
      const tap = () => {
        if (this.state.gone) return
        this.state.gone = true
        pickChat(id)
        back()
      }
      createWidget(widget.BUTTON, {
        ...box({ x: C.x, y, w: C.w, h, radius: 26 }), text: '',
        normal_color: chosen ? 0x3a2618 : 0x1e1e1e, press_color: 0x4a4a4a, click_func: tap,
      })
      return tap
    },
  }),
)
