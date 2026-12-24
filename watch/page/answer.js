// Claude's last answer in full. It arrives in parts, each added below the one
// before, so you can start reading and scrolling at once.
import { createWidget, widget, prop, align, text_style } from '@zos/ui'
import { setPageBrightTime, resetPageBrightTime } from '@zos/display'
import { BasePage } from '@zeppos/zml/base-page'
import { stayOpen } from '../utils/stay'
import { box, pick } from '../utils/layout'
import { HEADING, CODE, PAD, wrap, wrapCode, font, known, ascent } from '../utils/markdown'
import { ask, pageOpened } from '../utils/ask'

const C = pick(
  { x: 56, w: 372, top: 88, end: 120, heading: { x: 120, y: 30, w: 240, h: 40 } },
  { x: 22, w: 346, top: 62, end: 50, heading: { x: 60, y: 10, w: 270, h: 40 } },
)
// Close to how Claude's answers look in VS Code.
const COLOR = { text: 0xe6e6e6, bold: 0xffffff, code: 0xf0f0f0, link: 0x5cb3ff }
const BODY = { text: 28, bold: 28, code: 24, link: 28 }
const HEAD = { text: 32, bold: 32, code: 28, link: 32 }
const CHIP = 0x3c3c3c, CARD = 0x1c1c1c, EDGE = 0x484848, MARK = 0x9a9a9a
const MONO = 21
const MANY = 150            // after this many widgets, sentences are drawn plain

Page(
  BasePage({
    state: { session: undefined, project: '', y: 0, gap: 0, rest: '', drawn: 0, gone: false },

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
      Object.assign(this.state, { y: C.top, gap: 0, rest: '', drawn: 0 })
      // Reading takes longer than the normal screen timeout.
      try { setPageBrightTime({ brightTime: 120000 }) } catch (e) {}
      createWidget(widget.TEXT, {
        ...box({ ...C.heading, text_size: 22 }), text: this.state.project || 'Answer', color: 0xa8a8a8,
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
      ask(this, 'read', { session: this.state.session, from, of, rich: 1 }, 15000)
        .then((r) => {
          if (this.state.gone) return
          if (!r || !r.text) return this.footer((r && r.error) || 'Computer not reachable')
          // A part may end inside a paragraph: keep that piece for the next part.
          const text = this.state.rest + r.text
          // The same for a code block, which gets one box.
          let end = r.next ? text.lastIndexOf('\n') + 1 : text.length
          while (r.next && end && text[text.lastIndexOf('\n', end - 2) + 1] === CODE) end = text.lastIndexOf('\n', end - 2) + 1
          this.state.rest = text.slice(end)
          if (end) this.add(text.slice(0, end).replace(/\n$/, ''))
          this.footer(r.next ? 'Loading…' : '')
          if (r.next) this.load(r.next, r.of)
        })
        .catch(() => { if (!this.state.gone) this.footer('Connection lost: go back and reopen') })
    },

    add(text) {
      let code = []
      const endCode = () => { if (code.length) this.card(code.join('\n')); code = [] }
      text.split('\n').forEach((line) => {
        if (line[0] === CODE) { code.push(line.slice(1)); return }
        endCode()
        if (!line.trim()) { this.state.gap = 22; return }
        if (line[0] === HEADING) {
          this.state.y += 28
          this.paragraph(line.slice(1), HEAD, 0, true)
        } else {
          const item = line.match(/^(\s*)(•|\d+[.)])\s+(.*)$/)
          this.state.y += this.state.gap
          if (item) {
            const left = Math.min(2, Math.floor(item[1].length / 2)) * 22
            this.text(item[2], 'text', BODY.text, left, this.state.y, 40, MARK)
            this.paragraph(item[3], BODY, left + (item[2] === '•' ? 22 : 36), false)
          } else this.paragraph(line.trim(), BODY, 0, false)
        }
        this.state.gap = 12
      })
      endCode()
    },

    paragraph(line, sizes, left, bold) {
      const high = Math.round(sizes.text * 1.22)
      if (this.state.drawn > MANY) line = line.replace(/[\x04-\x06]/g, '')
      const rows = wrap(line, sizes, C.w - left, bold)
      // Lines of one style share a widget: fewer widgets open and scroll faster.
      const plain = (r) => r && r.length === 1 && r[0].kind !== 'code' && known(r[0].text) && r[0].kind
      for (let i = 0; i < rows.length;) {
        const kind = plain(rows[i])
        let n = 1
        while (kind && plain(rows[i + n]) === kind) n++
        if (n > 1) {
          this.text(rows.slice(i, i + n).map((r) => r[0].text).join('\n'), kind, sizes[kind], left, this.state.y, C.w - left, COLOR[kind], n * high)
        } else {
          rows[i].forEach((p) => {
            const y = this.state.y + Math.round(sizes.text * ascent('text') - sizes[p.kind] * ascent(p.kind))
            const pad = p.kind === 'code' ? PAD : 0
            if (pad) createWidget(widget.FILL_RECT, { ...box({ x: C.x + left + p.x, y: this.state.y + 1, w: p.w, h: high - 3, radius: 6 }), color: CHIP })
            this.text(p.text, p.kind, sizes[p.kind], left + p.x + pad, y, p.w, COLOR[p.kind])
          })
        }
        this.state.y += n * high
        i += n
      }
    },

    // A code block: a box with an edge.
    card(text) {
      const lines = wrapCode(text, MONO, C.w - 28)
      const h = Math.ceil(lines.length * MONO * 1.32) + 24
      const y = this.state.y + 12
      createWidget(widget.FILL_RECT, { ...box({ x: C.x, y, w: C.w, h, radius: 10 }), color: EDGE })
      createWidget(widget.FILL_RECT, { ...box({ x: C.x + 2, y: y + 2, w: C.w - 4, h: h - 4, radius: 9 }), color: CARD })
      this.text(lines.join('\n'), 'code', MONO, 14, y + 12, C.w - 28, COLOR.text, h - 14)
      this.state.y = y + h
      this.state.gap = 14
    },

    text(text, kind, size, left, y, w, color, h) {
      this.state.drawn++
      const look = known(text.replace(/\n/g, '')) ? { font: 'fonts/' + font(kind) + '.ttf' } : {}
      createWidget(widget.TEXT, {
        ...box({ x: C.x + left, y, w: Math.ceil(w) + 12, h: h || Math.ceil(size * 1.4), text_size: size }), ...look, text, color,
        align_h: align.LEFT, align_v: align.TOP, text_style: h ? text_style.WRAP : text_style.NONE,
      })
    },

    footer(text) {
      this.foot.setProperty(prop.MORE, { ...box({ x: C.x, y: this.state.y + 8, w: C.w, h: C.end, text_size: 20 }), text })
    },
  }),
)
