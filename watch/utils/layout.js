// Screen adaptation. Every screen is laid out twice in "design pixels": once
// for square watches (390 wide, like the Bip 6) and once for round ones (480
// wide). box() scales a design box to this watch's real screen. Images are
// scaled by the Zepp build itself (assets/common.s and assets/common.r).
import { getDeviceInfo, SCREEN_SHAPE_ROUND } from '@zos/device'

let info = { width: 390, height: 450 }
try { info = getDeviceInfo() || info } catch (e) {}

export const W = info.width || 390
export const H = info.height || 450
export const ROUND = W === H || (SCREEN_SHAPE_ROUND !== undefined && info.screenShape === SCREEN_SHAPE_ROUND)
const DESIGN_W = ROUND ? 480 : 390
const DESIGN_H = ROUND ? 480 : 450
export const K = W / DESIGN_W
// Taller-than-designed square screens: centre the layout vertically.
const DY = ROUND ? 0 : Math.max(0, Math.round((H - DESIGN_H * K) / 2))

const SIZES = ['x', 'w', 'h', 'radius', 'text_size', 'line_width']

export function s(n) {
  return Math.round(n * K)
}

// Design box -> real pixels. Other properties pass through untouched.
export function box(b) {
  const out = { ...b }
  SIZES.forEach((k) => {
    if (typeof b[k] === 'number') out[k] = s(b[k])
  })
  if (typeof b.y === 'number') out.y = s(b.y) + DY
  return out
}

// pick(roundValue, squareValue)
export function pick(round, square) {
  return ROUND ? round : square
}
