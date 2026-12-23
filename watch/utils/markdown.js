// Breaks text with bold, code and links into lines. A TEXT widget has only one
// font and one color, so each piece of a line becomes its own widget.
import { getTextLayout } from '@zos/ui'
import { s, K } from './layout'
import { FONTS } from './fontdata'

export const HEADING = '\x02'     // these marks come from plain() in bridge/server.py
export const CODE = '\x03'
const BOLD = '\x04', TICK = '\x05', LINK = '\x06'
export const PAD = 5              // room at each side of inline code
const AT = {}
Array.from(FONTS.chars).forEach((c, i) => { AT[c] = i })

export const font = (kind) => (kind === 'link' ? 'text' : kind)
export const known = (text) => Array.from(text).every((c) => c in AT)
export const ascent = (kind) => FONTS[font(kind)].ascent

export function textWidth(text, kind, size) {
  if (!known(text)) {             // an emoji, Chinese…: the watch's own font draws it
    try { return getTextLayout(text, { text_size: s(size), text_width: 9999, wrapped: 0 }).width / K } catch (e) { return text.length * size }
  }
  const w = FONTS[font(kind)].widths
  return Array.from(text).reduce((n, c) => n + (w[AT[c]] || w[0]), 0) * size / 1000
}

function pieces(line, bold) {
  const on = { [BOLD]: bold, [TICK]: false, [LINK]: false }
  const out = []
  line.split(/([\x04\x05\x06])/).forEach((t) => {
    if (t in on) { on[t] = !on[t]; return }
    const kind = on[TICK] ? 'code' : on[LINK] ? 'link' : on[BOLD] || bold ? 'bold' : 'text'
    t.split(/( +)/).forEach((p) => { if (p) out.push({ text: p, kind }) })
  })
  return out
}

// `sizes`: text size of each kind. Returns lines of [{ text, kind, x, w }].
export function wrap(line, sizes, width, bold) {
  const lines = []
  let row = [], x = 0, word = [], wordW = 0
  const size = (p) => textWidth(p.text, p.kind, sizes[p.kind])
  const endRow = () => {
    while (row.length && !row[row.length - 1].text.trim()) row.pop()
    if (row.length) lines.push(row)
    row = []; x = 0
  }
  const put = (p) => {
    const last = row[row.length - 1]
    if (last && last.kind === p.kind && known(last.text) === known(p.text)) { last.text += p.text; last.w += p.w; x += p.w; return }
    const w = p.w + (p.kind === 'code' ? 2 * PAD : 0)
    row.push({ text: p.text, kind: p.kind, x, w }); x += w
  }
  const endWord = () => {
    if (x && x + wordW > width) endRow()
    word.forEach((p) => {
      if (wordW <= width) return put(p)
      Array.from(p.text).forEach((c) => {           // too long for any line: break it anywhere
        const q = { text: c, kind: p.kind }; q.w = size(q)
        if (x && x + q.w + 2 * PAD > width) endRow()
        put(q)
      })
    })
    word = []; wordW = 0
  }
  pieces(line, bold).forEach((p) => {
    p.w = size(p)
    if (p.text.trim()) { word.push(p); wordW += p.w + (p.kind === 'code' ? 2 * PAD : 0); return }
    endWord()
    if (x) put(p)
  })
  endWord(); endRow()
  return lines
}

export function wrapCode(text, size, width) {
  const n = Math.floor(width / textWidth('0', 'code', size))
  const out = []
  text.split('\n').forEach((l) => { do { out.push(l.slice(0, n)); l = l.slice(n) } while (l) })
  return out
}
