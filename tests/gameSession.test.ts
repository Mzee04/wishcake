import { describe, expect, it } from 'vitest'
import { GameSession } from '../src/game/gameSession'
import { ReplayEngine } from '../src/game/replayEngine'
import { JUDGE_SAMPLE_RECORDING } from '../src/game/sampleRecording'
import { longExhaleAfterRest, makeFace, restingTrace } from './helpers'

describe('GameSession', () => {
  it('starts on the consent screen and does not ingest play before a mode is chosen', () => {
    const session = new GameSession()
    expect(session.snapshot().phase).toBe('consent')
    session.ingest({ tMs: 0, chest: 0, pulse: 0, pulseRate: 0, landmarks: null })
    expect(session.snapshot().phase).toBe('consent')
  })

  it('moves live play from consent to calibration to blowing', () => {
    const session = new GameSession()
    session.acceptConsent('live')
    expect(session.snapshot().phase).toBe('calibration')
    for (const frame of restingTrace(4000)) {
      session.ingest(frame)
    }
    expect(session.snapshot().phase).toBe('blowing')
  })

  it('plays the sample recording through blow-out, held smile, and wish granted', () => {
    const session = new GameSession()
    session.acceptConsent('sample')
    expect(session.snapshot().phase).toBe('blowing')
    expect(session.snapshot().candles).toHaveLength(3)

    const engine = new ReplayEngine(JUDGE_SAMPLE_RECORDING)
    let sawPuffLean = false
    let candlesOutDuringBlow = 0
    for (const frame of engine.allFrames()) {
      const snap = session.ingest(frame)
      if (frame.tMs > 2200 && frame.tMs < 2500 && snap.blow.blowStrength > 0.35) {
        sawPuffLean = true
      }
      if (snap.phase === 'blowing') {
        candlesOutDuringBlow = snap.candles.filter((c) => !c.lit).length
      }
    }
    const end = session.snapshot()
    expect(sawPuffLean).toBe(true)
    expect(end.phase).toBe('wishGranted')
    expect(end.candles.every((c) => !c.lit)).toBe(true)
    expect(end.stats).not.toBeNull()
    expect(end.stats?.exhaleDurationMs ?? 0).toBeGreaterThan(700)
    expect(candlesOutDuringBlow).toBeGreaterThan(0)
  })

  it('advances to the next level after a wish is granted', () => {
    const session = new GameSession()
    session.acceptConsent('sample')
    const engine = new ReplayEngine(JUDGE_SAMPLE_RECORDING)
    for (const frame of engine.allFrames()) session.ingest(frame)
    expect(session.snapshot().phase).toBe('wishGranted')
    session.nextLevel()
    const next = session.snapshot()
    expect(next.levelIndex).toBe(1)
    expect(next.candles).toHaveLength(5)
    expect(next.phase).toBe('blowing')
  })

  it('fails the One Breath Challenge if the exhale ends with candles still lit', () => {
    const session = new GameSession()
    session.acceptConsent('live')
    for (const frame of restingTrace(4000)) session.ingest(frame)
    // Jump to the last level by granting wishes on earlier cakes is heavy;
    // drive the session onto the challenge by completing four cakes with a long exhale.
    // Instead, set up by walking nextLevel after forcing wishGranted through sample-like blows.
    // Live path: extinguish current cake, smile, next, repeat until challenge.
    const smile = makeFace('smile')
    let t = 0
    const calibrate = () => {
      for (let i = 0; i < 120; i += 1) {
        session.ingest({
          tMs: t,
          chest: Math.sin((2 * Math.PI * t) / 4000),
          pulse: 0.2,
          pulseRate: 72,
          landmarks: makeFace('neutral')
        })
        t += 33
        if (session.snapshot().phase === 'blowing') break
      }
      expect(session.snapshot().phase).toBe('blowing')
    }
    const blowOut = (count: number) => {
      for (let i = 0; i < 120; i += 1) {
        session.ingest({
          tMs: t,
          chest: -2.4,
          pulse: 0.3,
          pulseRate: 72,
          landmarks: makeFace('neutral')
        })
        t += 33
        if (session.snapshot().candles.every((c) => !c.lit)) break
      }
      expect(session.snapshot().candles.filter((c) => !c.lit).length).toBeGreaterThanOrEqual(
        Math.min(count, session.snapshot().candles.length)
      )
      for (let i = 0; i < 30; i += 1) {
        session.ingest({ tMs: t, chest: 0, pulse: 0.2, pulseRate: 72, landmarks: smile })
        t += 40
      }
    }

    t = session.snapshot().blow.tMs + 40
    for (let level = 0; level < 4; level += 1) {
      blowOut(session.snapshot().candles.length)
      expect(session.snapshot().phase).toBe('wishGranted')
      session.nextLevel()
      t = 0
      calibrate()
    }
    expect(session.snapshot().levelIndex).toBe(4)
    expect(session.snapshot().candles).toHaveLength(10)

    // Hold past the deliberate-blow minimum (1100 ms) but not long enough to clear 10 candles.
    for (let i = 0; i < 40; i += 1) {
      session.ingest({
        tMs: t,
        chest: -2.4,
        pulse: 0.3,
        pulseRate: 72,
        landmarks: makeFace('neutral')
      })
      t += 33
    }
    for (let i = 0; i < 20; i += 1) {
      session.ingest({
        tMs: t,
        chest: 0.2,
        pulse: 0.2,
        pulseRate: 72,
        landmarks: makeFace('neutral')
      })
      t += 33
    }
    const end = session.snapshot()
    expect(end.candles.some((c) => c.lit)).toBe(true)
    expect(end.phase).toBe('challengeFailed')
  })

  it('does not extinguish candles from resting breathing alone', () => {
    const session = new GameSession()
    session.acceptConsent('live')
    for (const frame of restingTrace(8000)) session.ingest(frame)
    const snap = session.snapshot()
    expect(snap.phase).toBe('blowing')
    expect(snap.candles.every((c) => c.lit)).toBe(true)
  })

  it('uses a long live exhale to clear candles one by one', () => {
    const session = new GameSession()
    session.acceptConsent('live')
    const frames = longExhaleAfterRest()
    let previousOut = 0
    let sawProgress = false
    for (const frame of frames) {
      const snap = session.ingest(frame)
      const out = snap.candles.filter((c) => !c.lit).length
      if (out > previousOut) sawProgress = true
      previousOut = out
    }
    expect(sawProgress).toBe(true)
  })
})
