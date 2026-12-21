/// <reference types="vite/client" />

import type { WishcakeBridge } from '../../shared/types'

declare global {
  interface Window {
    wishcake: WishcakeBridge
  }
}

export {}
