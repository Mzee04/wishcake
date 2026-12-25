import { describe, expect, it } from 'vitest'
import { BlowDetector } from '../src/game/blowDetector'
import { GameSession } from '../src/game/gameSession'
import { LEVELS } from '../src/game/levels'
import { ReplayEngine } from '../src/game/replayEngine'
import { JUDGE_SAMPLE_RECORDING } from '../src/game/sampleRecording'
import { makeFace } from './helpers'

const DT = 1000 / 30

interface Trace {
  frames: { tMs: number; chest: number }[]
  t: number
  phase: number
}

function newTrace(): Trace {
  return { frames: [], t: 0, phase: 0 }
}

/** Continuous sine breathing; phase carries across segments so there are no jumps. */
function breathe(tr: Trace, durationMs: number, amp: number, bpm: number): void {
  const end = tr.t + durationMs
  for (; tr.t < end; tr.t += DT) {
    tr.phase += (2 * Math.PI * bpm * DT) / 60000
    tr.frames.push({ tMs: tr.t, chest: amp * Math.sin(tr.phase) })
  }
}

/** Move the chest trace to a target value, optionally holding it. */
function exhaleTo(tr: Trace, target: number, rampMs: number, holdMs: number): void {
  const start = tr.frames[tr.frames.length - 1]?.chest ?? 0
  const t0 = tr.t
  for (; tr.t < t0 + rampMs; tr.t += DT) {
    const u = (tr.t - t0) / rampMs
    tr.frames.push({ tMs: tr.t, chest: start + (target - start) * u })
  }
  for (; tr.t < t0 + rampMs + holdMs; tr.t += DT) {
    tr.frames.push({ tMs: tr.t, chest: target })
  }
}

function feed(session: GameSession, tr: Trace, smile = false) {
  let snap = session.snapshot()
  for (const f of tr.frames) {
    snap = session.ingest({
      tMs: f.tMs,
      chest: f.chest,
      pulse: 0.3,
      pulseRate: 72,
      landmarks: makeFace(smile ? 'smile' : 'neutral')
    })
  }
  tr.frames = []
  return snap
}

function playSampleLevel(session: GameSession) {
  const engine = new ReplayEngine(JUDGE_SAMPLE_RECORDING)
  let snap = session.snapshot()
  for (let t = 0; t <= engine.durationMs + 400; t += DT) snap = session.ingest(engine.frameAt(t))
  return snap
}

describe('audit fixes', () => {
  it('sample recording clears every level, including Ten candles and the One Breath Challenge', () => {
    const session = new GameSession()
    session.acceptConsent('sample')
    for (let i = 0; i < LEVELS.length; i += 1) {
      const end = playSampleLevel(session)
      expect(end.levelIndex).toBe(i)
      expect(end.candles).toHaveLength(LEVELS[i]?.candles ?? -1)
      expect(end.candles.every((c) => !c.lit)).toBe(true)
      expect(end.phase).toBe('wishGranted')
      expect(end.stats?.candlesClearedPerBreath.reduce((a, b) => a + b, 0)).toBe(LEVELS[i]?.candles)
      if (i < LEVELS.length - 1) session.nextLevel()
    }
    expect(LEVELS[LEVELS.length - 1]?.oneBreath).toBe(true)
  })

  it('reports real steadiness when one breath clears every candle while still held', () => {
    const session = new GameSession()
    session.acceptConsent('sample')
    const end = playSampleLevel(session)
    expect(end.phase).toBe('wishGranted')
    const stats = end.stats
    expect(stats).not.toBeNull()
    // Previously defaulted to exactly 1 because the breath had not ended yet.
    expect(stats?.steadiness ?? 1).toBeLessThan(0.999)
    expect(stats?.steadiness ?? 0).toBeGreaterThan(0.8)
    expect(stats?.candlesClearedPerBreath).toEqual([3])
    expect(stats?.exhaleDurationMs ?? 0).toBeGreaterThan(1500)
  })

  it('counts the final breath when candles are cleared across several breaths', () => {
    const session = new GameSession()
    session.acceptConsent('live')
    const tr = newTrace()
    breathe(tr, 4200, 1, 15)
    feed(session, tr)
    expect(session.snapshot().phase).toBe('blowing')

    // Level 1 now clears on one sustained birthday blow, so multi-breath
    // accounting is checked on level 2 (five candles).
    exhaleTo(tr, -2.4, 400, 2500)
    let cleared = feed(session, tr)
    exhaleTo(tr, 0, 300, 0)
    const smile = makeFace('smile')
    for (let i = 0; i < 45 && cleared.phase !== 'wishGranted'; i += 1) {
      cleared = session.ingest({ tMs: tr.t, chest: 0, pulse: 0.2, pulseRate: 72, landmarks: smile })
      tr.t += DT
    }
    expect(cleared.phase).toBe('wishGranted')
    session.nextLevel()
    expect(session.snapshot().levelIndex).toBe(1)
    breathe(tr, 4200, 1, 15)
    feed(session, tr)
    expect(session.snapshot().phase).toBe('blowing')

    // Breath 1: medium hold, clears some but not all candles, then ends.
    exhaleTo(tr, -2.3, 400, 700)
    exhaleTo(tr, 0, 400, 0)
    breathe(tr, 2000, 1, 15)
    let snap = feed(session, tr)
    expect(snap.candles.some((c) => c.lit)).toBe(true)
    expect(snap.candles.some((c) => !c.lit)).toBe(true)

    // Breath 2: clears the rest and stays held while the smile lands.
    exhaleTo(tr, -2.3, 400, 3000)
    snap = feed(session, tr)
    expect(snap.candles.every((c) => !c.lit)).toBe(true)
    expect(snap.phase).toBe('smile')
    breathe(tr, 1500, -2.3, 15)
    snap = feed(session, tr, true)
    expect(snap.phase).toBe('wishGranted')
    const stats = snap.stats
    expect(stats?.candlesClearedPerBreath).toHaveLength(2)
    expect(stats?.candlesClearedPerBreath.reduce((a, b) => a + b, 0)).toBe(5)
    expect(stats?.candlesClearedPerBreath[1] ?? 0).toBeGreaterThan(0)
    // Total exhale time covers both breaths, so it is longer than either alone.
    expect(stats?.exhaleDurationMs ?? 0).toBeGreaterThan(3000)
    expect(stats?.steadiness ?? 1).toBeLessThan(0.999)
  })

  it('detects a deliberate blow on a small ±0.1 chest trace', () => {
    for (const amp of [1, 0.1]) {
      const detector = new BlowDetector()
      const tr = newTrace()
      breathe(tr, 4200, amp, 15)
      exhaleTo(tr, -2.3 * amp, 400, 2500)
      let started = false
      let calibratedAmp = 0
      for (const f of tr.frames) {
        const s = detector.update(f.tMs, f.chest)
        if (s.blowStarted) started = true
        if (s.calibrated && calibratedAmp === 0) calibratedAmp = s.restingAmplitude
      }
      expect(started).toBe(true)
      expect(detector.getState().blowEnergy).toBeGreaterThan(1.5)
      expect(calibratedAmp).toBeGreaterThan(amp)
      expect(calibratedAmp).toBeLessThan(amp * 3)
    }
  })

  it('does not false-trigger or fail the One Breath Challenge on faster, deeper breathing (~24 bpm)', () => {
    const live = new GameSession()
    live.acceptConsent('live')
    const smile = makeFace('smile')
    const tr = newTrace()
    const calibrateAndClear = () => {
      breathe(tr, 4200, 1, 15)
      feed(live, tr)
      exhaleTo(tr, -2.4, 400, 6000)
      let snap = feed(live, tr)
      exhaleTo(tr, 0, 300, 0)
      for (let i = 0; i < 45 && snap.phase !== 'wishGranted'; i += 1) {
        snap = live.ingest({ tMs: tr.t, chest: 0, pulse: 0.2, pulseRate: 72, landmarks: smile })
        tr.t += DT
      }
      return snap
    }
    for (let level = 0; level < 4; level += 1) {
      expect(calibrateAndClear().phase).toBe('wishGranted')
      live.nextLevel()
    }
    expect(live.snapshot().levelIndex).toBe(4)

    for (const amp of [1, 0.1]) {
      // Fresh challenge attempt per amplitude.
      live.retryLevel()
      breathe(tr, 4200, amp, 15)
      const afterCal = feed(live, tr)
      expect(afterCal.phase).toBe('blowing')
      let sawBlow = false
      for (const [bpm, k] of [
        [24, 1],
        [24, 1.25],
        [24, 1.5]
      ] as const) {
        breathe(tr, 9000, amp * k, bpm)
        for (const f of tr.frames) {
          const snap = live.ingest({ tMs: f.tMs, chest: f.chest, pulse: 0.2, pulseRate: 72, landmarks: null })
          if (snap.blow.blowStarted) sawBlow = true
          expect(snap.phase).not.toBe('challengeFailed')
        }
        tr.frames = []
      }
      expect(sawBlow).toBe(false)
      expect(live.snapshot().candles.every((c) => c.lit)).toBe(true)
    }
  })
})
