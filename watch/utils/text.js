import { createWidget, widget, align, text_style, getTextLayout } from '@zos/ui'
import { box, s, K } from './layout'

// Height in design pixels that `text` needs, so that none of it is hidden.
export function textHeight(text, size, width) {
  let h = size * 1.4 * text.split('\n').reduce((n, line) => n + Math.ceil((line.length + 1) / (width / size * 1.5)), 0)
  try { h = getTextLayout(text, { text_size: s(size), text_width: s(width), wrapped: 1 }).height / K } catch (e) {}
  return Math.ceil(h) + 10
}

// A grey box with square corners around a text to check, such as a message.
// `parts` go below each other. Returns where the box ends.
export function textBox(x, y, w, parts) {
  const pad = 14, size = 32
  const heights = parts.map((t) => textHeight(t, size, w - 2 * pad))
  const h = heights.reduce((a, b) => a + b, 2 * pad)
  createWidget(widget.FILL_RECT, { ...box({ x, y, w, h, radius: 4 }), color: 0x8a8a8a })
  createWidget(widget.FILL_RECT, { ...box({ x: x + 2, y: y + 2, w: w - 4, h: h - 4, radius: 3 }), color: 0x2e2e2e })
  let at = y + pad
  parts.forEach((text, i) => {
    createWidget(widget.TEXT, {
      ...box({ x: x + pad, y: at, w: w - 2 * pad, h: heights[i], text_size: size }), text, color: 0xffffff,
      align_h: align.LEFT, align_v: align.TOP, text_style: text_style.WRAP,
    })
    at += heights[i]
  })
  return y + h
}
