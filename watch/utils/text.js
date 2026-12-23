import { getTextLayout } from '@zos/ui'
import { s, K } from './layout'

// Height in design pixels that `text` needs, so that none of it is hidden.
export function textHeight(text, size, width) {
  let h = size * 1.4 * text.split('\n').reduce((n, line) => n + Math.ceil((line.length + 1) / (width / size * 1.5)), 0)
  try { h = getTextLayout(text, { text_size: s(size), text_width: s(width), wrapped: 1 }).height / K } catch (e) {}
  return Math.ceil(h) + 10
}
