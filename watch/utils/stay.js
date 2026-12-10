// By default Zepp OS closes an app about 10 s after the screen goes off, and
// waking the watch shows the watch face. With this the app (and the page you
// were on) comes back when the screen wakes up; it only closes when you leave
// it yourself (back button or swipe right on the first page).
import { setWakeUpRelaunch } from '@zos/display'

export function stayOpen() {
  try { setWakeUpRelaunch({ relaunch: true }) } catch (e) {}
}
