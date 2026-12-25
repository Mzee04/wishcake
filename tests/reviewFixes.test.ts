import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { BlowDetector } from '../src/game/blowDetector'
import { GameSession } from '../src/game/gameSession'
import { ReplayEngine } from '../src/game/replayEngine'
import { JUDGE_SAMPLE_RECORDING } from '../src/game/sampleRecording'
import { makeFace } from './helpers'

const DT = 1000 / 30
const rest = (t: number) => Math.sin((2 * Math.PI * t) / 4000)
const outCount = (s: GameSession) => s.snapshot().candles.filter((c) => !c.lit).length

describe('Review fixes', () => {
  it('BlowDetector keeps no per-frame samples history', () => {
    const detector = new BlowDetector()
    for (let t = 0; t <= 60000; t += DT) detector.update(t, rest(t))
    const internals = detector as unknown as Record<string, unknown>
    expect('samples' in internals).toBe(false)
    const arrays = Object.entries(internals).filter(([, v]) => Array.isArray(v)) as Array<[string, unknown[]]>
    // Calibration history stops growing once calibration ends.
    for (const [name, arr] of arrays) {
      expect(arr.length, name).toBeLessThan(400)
    }
    expect(detector.getState().calibrated).toBe(true)
  })

  it('second breath on the five-candle cake puts out a candle as soon as it is confirmed', () => {
    const s = new GameSession()
    s.acceptConsent('sample')
    const eng = new ReplayEngine(JUDGE_SAMPLE_RECORDING)
    for (const f of eng.allFrames()) s.ingest(f)
    expect(s.snapshot().phase).toBe('wishGranted')
    s.nextLevel()
    expect(s.snapshot().levelIndex).toBe(1)
    expect(s.snapshot().candles).toHaveLength(5)

    let t = 0
    const feed = (fn: (t: number) => number, n: number) => {
      for (let i = 0; i < n; i++) {
        s.ingest({ tMs: t, chest: fn(t), pulse: 0.2, pulseRate: 70, landmarks: null })
        t += DT
      }
    }
    const blow = (holdFrames: number) => {
      const b = t
      feed((tt) => rest(b) - 2.3 * Math.min(1, (tt - b) / 300), 9)
      feed(() => -2.3, holdFrames)
      const r = t
      feed((tt) => -2.3 * (1 - Math.min(1, (tt - r) / 400)) + rest(tt) * Math.min(1, (tt - r) / 400), 20)
    }

    feed(rest, 60)
    blow(40)
    feed(rest, 90)
    const afterFirst = outCount(s)
    expect(afterFirst).toBeGreaterThan(0)
    expect(afterFirst).toBeLessThan(5)

    // Second breath: the first confirmed frame should extinguish one more candle.
    const b2 = t
    feed((tt) => rest(b2) - 2.3 * Math.min(1, (tt - b2) / 300), 9)
    let confirmedOut: number | null = null
    for (let i = 0; i < 40 && confirmedOut === null; i++) {
      s.ingest({ tMs: t, chest: -2.3, pulse: 0.2, pulseRate: 70, landmarks: null })
      t += DT
      if (s.snapshot().blow.blowStarted) confirmedOut = outCount(s)
    }
    expect(confirmedOut).not.toBeNull()
    expect(confirmedOut!).toBe(afterFirst + 1)
  })

  it('Space fallback grants the wish only while waiting for a smile', () => {
    const s = new GameSession()
    s.acceptConsent('sample')
    expect(s.grantWishFallback()).toBe(false)
    const eng = new ReplayEngine(JUDGE_SAMPLE_RECORDING)
    let reachedSmile = false
    for (const f of eng.allFrames()) {
      const snap = s.ingest({ ...f, landmarks: makeFace('neutral') })
      if (snap.phase === 'smile') {
        reachedSmile = true
        break
      }
    }
    expect(reachedSmile).toBe(true)
    expect(s.grantWishFallback()).toBe(true)
    const snap = s.snapshot()
    expect(snap.phase).toBe('wishGranted')
    expect(snap.stats).not.toBeNull()
    expect(snap.stats!.exhaleDurationMs).toBeGreaterThan(0)
    expect(s.grantWishFallback()).toBe(false)
  })

  it('UI offers Stop camera, Close, and the Space fallback; main blocks stray navigation', () => {
    const app = readFileSync(resolve('src/renderer/src/App.tsx'), 'utf8')
    expect(app).toContain('Stop camera')
    expect(app).toMatch(/>\s*Close\s*</)
    expect(app).toContain('Press Space to make a wish')
    expect(app).toContain('vitals check-in')
    const main = readFileSync(resolve('src/main/index.ts'), 'utf8')
    expect(main).toContain("on('will-navigate'")
  })
})
