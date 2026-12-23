// Usage screen: how much of the 5-hour and weekly limits is used, and when
// each resets, as two rings of light that fill as the screen opens (outer =
// 5-hour, inner = weekly). The numbers come from Claude Code on the computer;
// nothing here signs in to Claude.
import { createWidget, widget, prop, align, text_style } from '@zos/ui'
import { BasePage } from '@zeppos/zml/base-page'
import { stayOpen } from '../utils/stay'
import { box, pick, s } from '../utils/layout'
import { ask, picked, pageOpened } from '../utils/ask'

const TOP = -90            // 12 o'clock (0 is 3 o'clock)
const FILL_MS = 800
// Layout in design pixels: round watches (480 wide) / square watches (390 wide).
const L = pick({
  heading: { x: 140, y: 26, w: 200, h: 36, text_size: 26 },
  big: { x: 170, y: 146, w: 140, h: 52, text_size: 46 },
  small: { x: 170, y: 196, w: 140, h: 24, text_size: 18 },
  row: { x: 70, w: 340, h: 26, text_size: 20 },
  note: { x: 105, y: 372, w: 270, h: 64, text_size: 18 },
  rings: { five_hour: { x: 122, y: 62, w: 236, h: 236, y2: 312 }, seven_day: { x: 150, y: 90, w: 180, h: 180, y2: 340 } },
}, {
  heading: { x: 60, y: 8, w: 270, h: 36, text_size: 26 },
  big: { x: 125, y: 140, w: 140, h: 52, text_size: 46 },
  small: { x: 125, y: 190, w: 140, h: 24, text_size: 18 },
  row: { x: 30, w: 330, h: 26, text_size: 20 },
  note: { x: 40, y: 366, w: 310, h: 76, text_size: 18 },
  rings: { five_hour: { x: 77, y: 56, w: 236, h: 236, y2: 306 }, seven_day: { x: 105, y: 84, w: 180, h: 180, y2: 334 } },
})
const RING_WIDTH = s(16)
function ringBox(r) {
  const b = box({ x: r.x, y: r.y, w: r.w, h: r.h })
  return { x: b.x, y: b.y, w: b.w, h: b.h }
}
const RINGS = {
  five_hour: { label: '5-hour', color: 0xff7c52, box: ringBox(L.rings.five_hour), y: L.rings.five_hour.y2 },
  seven_day: { label: 'Weekly', color: 0x6ea8ff, box: ringBox(L.rings.seven_day), y: L.rings.seven_day.y2 },
}

// Each ring keeps its own colour until it is nearly used up.
function ringColor(pct, normal) {
  if (pct >= 90) return 0xff6b6b
  if (pct >= 70) return 0xffc94d
  return normal
}

function dim(color, f) {
  return (Math.round(((color >> 16) & 255) * f) << 16) | (Math.round(((color >> 8) & 255) * f) << 8) | Math.round((color & 255) * f)
}

Page(
  BasePage({
    state: { timer: null },

    build() {
      stayOpen()
      pageOpened()
      createWidget(widget.TEXT, {
        ...box(L.heading), text: 'Usage', color: 0xffffff,
        align_h: align.CENTER_H, align_v: align.CENTER_V,
      })
      // Middle of the rings: the 5-hour number, the one that runs out first.
      this.big = createWidget(widget.TEXT, {
        ...box(L.big), text: '--', color: 0xffffff,
        align_h: align.CENTER_H, align_v: align.CENTER_V,
      })
      createWidget(widget.TEXT, {
        ...box(L.small), text: '5-hour', color: 0x8a8a8a,
        align_h: align.CENTER_H, align_v: align.CENTER_V,
      })
      this.rows = {}
      Object.keys(RINGS).forEach((key) => {
        const r = RINGS[key]
        this.rows[key] = {
          line: createWidget(widget.TEXT, {
            ...box({ ...L.row, y: r.y }), text: '', color: r.color,
            align_h: align.CENTER_H, align_v: align.CENTER_V,
          }),
        }
      })
      this.note = createWidget(widget.TEXT, {
        ...box(L.note), text: 'Loading…', color: 0x8a8a8a,
        align_h: align.CENTER_H, align_v: align.TOP, text_style: text_style.WRAP,
      })
      // Rings last: if this firmware cannot draw them, the text above still works.
      try {
        Object.keys(RINGS).forEach((key) => {
          const r = RINGS[key]
          createWidget(widget.ARC, { ...r.box, start_angle: 0, end_angle: 360, color: dim(r.color, 0.16), line_width: RING_WIDTH })
          const fill = createWidget(widget.ARC, { ...r.box, start_angle: TOP, end_angle: TOP + 1, color: r.color, line_width: RING_WIDTH })
          fill.setProperty(prop.VISIBLE, false)
          this.rows[key].fill = fill
        })
      } catch (e) {}
      ask(this, 'status', { usage: 1, session: picked() }, 9000)
        .then((data) => this.show(data))
        .catch(() => this.note.setProperty(prop.TEXT, 'Phone not connected'))
    },

    onDestroy() {
      if (this.state.timer) clearInterval(this.state.timer)
    },

    show(data) {
      if (data.state === 'offline') {
        this.note.setProperty(prop.TEXT, data.detail || 'Computer not reachable')
        return
      }
      const usage = data.usage || {}
      const targets = []
      Object.keys(RINGS).forEach((key) => {
        const u = usage[key]
        const row = this.rows[key]
        if (!u) return
        const pct = Math.max(0, Math.min(100, u.pct))
        const color = ringColor(pct, RINGS[key].color)
        row.line.setProperty(prop.MORE, {
          text: RINGS[key].label + ' ' + pct + '%' + (u.resets_in ? '  ·  resets in ' + u.resets_in : ''), color,
        })
        if (key === 'five_hour') this.big.setProperty(prop.TEXT, pct + '%')
        if (row.fill && pct > 0) targets.push({ fill: row.fill, pct, color })
      })
      const parts = []
      if (usage.model) parts.push(usage.model)
      if (usage.context_pct != null) parts.push('context ' + usage.context_pct + '%')
      if (usage.as_of) parts.push('Updated ' + usage.as_of)
      const any = usage.five_hour || usage.seven_day
      this.note.setProperty(prop.TEXT, any ? parts.join('  ·  ') : 'No recent usage numbers. Run /usage in Claude Code.')
      this.fill(targets)
    },

    // Sweep the rings from empty up to their values.
    fill(targets) {
      if (!targets.length) return
      const t0 = Date.now()
      const frame = () => {
        const p = Math.min(1, (Date.now() - t0) / FILL_MS)
        const eased = 1 - (1 - p) * (1 - p) * (1 - p)
        try {
          targets.forEach((t) => {
            t.fill.setProperty(prop.MORE, { start_angle: TOP, end_angle: TOP + Math.max(1, 3.6 * t.pct * eased), color: t.color })
            t.fill.setProperty(prop.VISIBLE, true)
          })
        } catch (e) { clearInterval(this.state.timer) }
        if (p >= 1) clearInterval(this.state.timer)
      }
      this.state.timer = setInterval(frame, 33)
    },
  }),
)
