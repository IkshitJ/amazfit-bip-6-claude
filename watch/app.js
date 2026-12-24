import { BaseApp } from '@zeppos/zml/base-app'
import { createLink } from './utils/link'

// The Bluetooth link lives here so that it survives going from page to page.
App(BaseApp({
  globalData: { link: createLink(), picked: null },
  onDestroy() { this.globalData.link.stop() },
}))
