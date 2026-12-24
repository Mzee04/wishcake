export type PlayMode = 'live' | 'sample'

export type GamePhase =
  | 'consent'
  | 'calibration'
  | 'blowing'
  | 'smile'
  | 'wishGranted'
  | 'challengeFailed'

export interface Point2 {
  x: number
  y: number
}

export interface SignalFrame {
  tMs: number
  chest: number
  pulse: number
  pulseRate: number
  landmarks: Point2[] | null
  /** New pulse-trace samples that arrived with this frame (live mode only). */
  pulseSamples?: number[]
}

export interface RoundStats {
  exhaleDurationMs: number
  candlesClearedPerBreath: number[]
  steadiness: number
  candlesTotal: number
  levelName: string
}

export interface LevelSpec {
  id: string
  name: string
  candles: number
  energyPerCandle: number
  oneBreath: boolean
}

export interface BootstrapState {
  envApiKeyPresent: boolean
  storedApiKeyPresent: boolean
  consented: boolean
  muted: boolean
}

export interface WishcakeBridge {
  getBootstrap: () => Promise<BootstrapState>
  getApiKey: () => Promise<string | null>
  saveApiKey: (key: string) => Promise<void>
  clearApiKey: () => Promise<void>
  setConsented: (value: boolean) => Promise<void>
  setMuted: (value: boolean) => Promise<void>
}

declare global {
  interface Window {
    wishcake: WishcakeBridge
  }
}

export {}
