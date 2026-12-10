// Shortcut card: shows up among the watch's swipe-left cards once added
// (on the watch: Settings > Preferences > Shortcut cards, or long-press the
// cards screen and add Claude Remote). Tapping it opens the app.
import { createWidget, widget, align, text_style } from '@zos/ui'
import { launchApp } from '@zos/router'

const APP_ID = 27182        // app.json > app.appId
const BG = 0x2a1a12
const ORANGE = 0xd97757

function size() {
  try {
    const s = hmUI.getAppWidgetSize()
    if (s && s.w) return s
  } catch (e) {}
  return { w: 350, h: 160, margin: 20, radius: 32 }
}

function open() {
  try { launchApp({ appId: APP_ID, url: 'page/index' }) } catch (e) {}
}

AppWidget({
  build() {
    const { w, h, margin, radius } = size()
    // The whole card is one button; the icon and text sit on top of it.
    createWidget(widget.BUTTON, { x: margin, y: 0, w, h, radius,
      normal_color: BG, press_color: 0x3a2618, text: '', click_func: open })
    const icon = Math.min(96, h - 32)
    createWidget(widget.IMG, { x: margin + 20, y: Math.round((h - icon) / 2), w: icon, h: icon,
      auto_scale: true, src: 'icon.png' })
    const tx = margin + 40 + icon
    const tw = w - (tx - margin) - 12
    createWidget(widget.TEXT, { x: tx, y: Math.round(h / 2) - 44, w: tw, h: 46,
      text: 'Claude Remote', text_size: 30, color: 0xffffff, align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS })
    createWidget(widget.TEXT, { x: tx, y: Math.round(h / 2) + 2, w: tw, h: 40,
      text: 'Tap to open', text_size: 24, color: ORANGE, align_v: align.CENTER_V })
  },
})
