// Claude's last answer in full. It arrives in parts, each added below the one
// before, so you can start reading and scrolling at once.
import { createWidget, widget, prop, align, text_style } from '@zos/ui'
import { setPageBrightTime, resetPageBrightTime } from '@zos/display'
import { BasePage } from '@zeppos/zml/base-page'
import { stayOpen } from '../utils/stay'
import { box, pick } from '../utils/layout'
import { textHeight } from '../utils/text'
import { ask, pageOpened } from '../utils/ask'

const C = pick(
  { x: 62, w: 356, top: 84, end: 120, heading: { x: 120, y: 30, w: 240, h: 40 } },
  { x: 22, w: 346, top: 62, end: 50, heading: { x: 60, y: 10, w: 270, h: 40 } },
)
const SIZE = 24

Page(
  BasePage({
    state: { session: undefined, project: '', y: 0, gone: false },

    onInit(params) {
      try {
        const p = JSON.parse(params || '{}')
        this.state.session = p.session
        this.state.project = p.project
      } catch (e) {}
    },

    build() {
      stayOpen()
      pageOpened()
      this.state.gone = false
      this.state.y = C.top
      // Reading takes longer than the normal screen timeout.
      try { setPageBrightTime({ brightTime: 120000 }) } catch (e) {}
      createWidget(widget.TEXT, {
        ...box({ ...C.heading, text_size: 22 }), text: this.state.project || 'Answer', color: 0xff7c52,
        align_h: align.CENTER_H, align_v: align.CENTER_V, text_style: text_style.ELLIPSIS,
      })
      // Below the text: "Loading…", then room to scroll the last line up.
      this.foot = createWidget(widget.TEXT, {
        ...box({ x: C.x, y: C.top, w: C.w, h: C.end, text_size: 20 }), text: 'Loading…', color: 0x8a8a8a,
        align_h: align.CENTER_H, align_v: align.TOP, text_style: text_style.WRAP,
      })
      this.load(0)
    },

    onDestroy() {
      this.state.gone = true
      try { resetPageBrightTime() } catch (e) {}
    },

    load(from, of) {
      ask(this, 'read', { session: this.state.session, from, of }, 15000)
        .then((r) => {
          if (this.state.gone) return
          if (!r || !r.text) return this.footer((r && r.error) || 'Computer not reachable')
          this.add(r.text)
          this.footer(r.next ? 'Loading…' : '')
          if (r.next) this.load(r.next, r.of)
        })
        .catch(() => { if (!this.state.gone) this.footer('Connection lost: go back and reopen') })
    },

    add(text) {
      text = text.replace(/\s+$/, '')
      const h = textHeight(text, SIZE, C.w)
      createWidget(widget.TEXT, {
        ...box({ x: C.x, y: this.state.y, w: C.w, h, text_size: SIZE }), text, color: 0xffffff,
        align_h: align.LEFT, align_v: align.TOP, text_style: text_style.WRAP,
      })
      this.state.y += h
    },

    footer(text) {
      this.foot.setProperty(prop.MORE, { ...box({ x: C.x, y: this.state.y + 8, w: C.w, h: C.end, text_size: 20 }), text })
    },
  }),
)
