// A multiple-choice question from Claude: tap an option to answer it. With
// several questions, each gets its own page and all answers go out at the end.
// The question stays open on the computer too; the first answer counts.
import { createWidget, widget, prop, align, text_style, event, createKeyboard, deleteKeyboard, inputType } from '@zos/ui'
import { back, replace } from '@zos/router'
import { showToast } from '@zos/interaction'
import { BasePage } from '@zeppos/zml/base-page'
import { stayOpen } from '../utils/stay'
import { box, pick } from '../utils/layout'
import { textHeight, textBox } from '../utils/text'
import { ask, pageOpened, overBluetooth, openQuestion, setQuestion } from '../utils/ask'

const C = pick(
  { x: 56, w: 372, top: 76, end: 120, heading: { x: 120, y: 26, w: 240, h: 36 } },
  { x: 22, w: 346, top: 56, end: 50, heading: { x: 60, y: 10, w: 270, h: 36 } },
)
const OFF = 0x262626
const ON = 0x7a4a2a

Page(
  BasePage({
    state: { id: undefined, sending: false, gone: false, chosen: null },

    onInit(params) {
      try { this.state.id = JSON.parse(params || '{}').id } catch (e) {}
    },

    build() {
      stayOpen()
      pageOpened()
      Object.assign(this.state, { gone: false, sending: false, chosen: [] })
      this.note = this.text({ x: C.x, y: C.top + 90, w: C.w, h: 80, text_size: 20 }, 'Loading…', 0x8a8a8a)
      const open = openQuestion()
      if (open && open.id === this.state.id) return this.show(open)
      ask(this, 'question', { id: this.state.id }, 15000)
        .then((r) => {
          if (this.state.gone) return
          if (!r || !r.questions) return this.note.setProperty(prop.TEXT, (r && r.error) || 'Computer not reachable')
          const fresh = { id: this.state.id, questions: r.questions, answers: [] }
          setQuestion(fresh)
          this.show(fresh)
        })
        .catch(() => { if (!this.state.gone) this.note.setProperty(prop.TEXT, 'Computer not reachable') })
    },

    onDestroy() { this.state.gone = true },

    text(b, text, color, onTap, left) {
      const t = createWidget(widget.TEXT, {
        ...box(b), text, color, align_h: left ? align.LEFT : align.CENTER_H, align_v: align.TOP, text_style: text_style.WRAP,
      })
      if (onTap) t.addEventListener(event.CLICK_UP, onTap)     // text over a button takes its taps
      return t
    },

    show(open) {
      this.note.setProperty(prop.TEXT, '')
      const at = open.answers.length
      const q = open.questions[at]
      const count = open.questions.length
      this.text({ ...C.heading, text_size: 20 }, (q.header || 'Question') + (count > 1 ? '  ' + (at + 1) + '/' + count : ''), 0xffd23f)
      let y = C.top
      // Below the first line: a text to check, such as a message.
      const [title, ...rest] = q.question.split('\n')
      const body = rest.join('\n').trim()
      let h = textHeight(title, 28, C.w)
      this.text({ x: C.x, y, w: C.w, h, text_size: 28 }, title, 0xffffff)
      y += h + 10
      if (body) y = textBox(C.x, y, C.w, [body]) + 14
      q.options.forEach((o, i) => {
        const inner = C.w - 40
        const top = textHeight(o.label, 28, inner)
        const low = o.description ? textHeight(o.description, 22, inner) : 0
        h = Math.max(64, top + low + 20)
        const look = (color) => ({ ...box({ x: C.x, y, w: C.w, h, radius: 26 }), text: '', normal_color: color, press_color: 0x4a4a4a })
        const place = { off: look(OFF), on: look(ON) }
        const tap = () => {
          if (!q.multi) return this.done([i])
          const had = this.state.chosen.indexOf(i)
          if (had >= 0) this.state.chosen.splice(had, 1)
          else this.state.chosen.push(i)
          b.setProperty(prop.MORE, had >= 0 ? place.off : place.on)
        }
        const b = createWidget(widget.BUTTON, { ...place.off, click_func: tap })
        const from = y + (h - top - low) / 2
        this.text({ x: C.x + 20, y: from, w: inner, h: top, text_size: 28 }, o.label, 0xffffff, tap, true)
        if (low) this.text({ x: C.x + 20, y: from + top, w: inner, h: low, text_size: 22 }, o.description, 0x9a9a9a, tap, true)
        y += h + 10
      })
      const button = (label, color, fn) => {
        createWidget(widget.BUTTON, {
          ...box({ x: C.x, y, w: C.w, h: 60, radius: 30, text_size: 22 }), text: label,
          color: 0xffffff, normal_color: color, press_color: 0x4a4a4a, click_func: fn,
        })
        y += 70
      }
      if (q.multi) {
        button(at + 1 < count ? 'Next' : 'Send', 0x1f6b3a, () => {
          if (this.state.chosen.length) this.done(this.state.chosen.slice().sort((a, b) => a - b))
          else showToast({ content: 'Pick at least one' })
        })
      }
      if (typeof createKeyboard === 'function') button('Something else…', 0x16233a, () => this.other())
      this.text({ x: C.x, y, w: C.w, h: C.end, text_size: 16 }, '', 0)
    },

    // An answer in your own words, by dictation or keyboard.
    other() {
      try {
        createKeyboard({
          inputType: overBluetooth() ? inputType.VOICE : inputType.CHAR,
          text: '',
          onComplete: (_, result) => {
            const text = ((result && result.data) || '').trim()
            deleteKeyboard()
            if (text) this.done(text)
          },
          onCancel: () => deleteKeyboard(),
        })
      } catch (e) { showToast({ content: 'No keyboard on this watch' }) }
    },

    done(answer) {
      const open = openQuestion()
      if (this.state.sending || !open) return
      this.state.sending = true
      const answers = open.answers.concat([answer])
      if (answers.length < open.questions.length) {
        setQuestion({ ...open, answers })
        replace({ url: 'page/question', params: JSON.stringify({ id: open.id }) })
        return
      }
      showToast({ content: 'Sending…' })
      ask(this, 'answer', { id: open.id, answers }, 15000)
        .then((r) => {
          const ok = r && r.ok
          showToast({ content: ok ? 'Answered' : (r && r.error) || 'Could not send' })
          setQuestion(null)
          setTimeout(() => { if (!this.state.gone) back() }, 1000)
        })
        .catch(() => { this.state.sending = false; showToast({ content: 'No answer: check the computer' }) })
    },
  }),
)
