import { describe, expect, it } from 'vitest'
import { GameSession } from '../src/game/gameSession'
import { makeFace } from './helpers'

const DT = 1000 / 30
const rest = (t: number) => Math.sin((2 * Math.PI * t) / 4000)

/** Live round where the player starts blowing at blowStart, then smiles once the candles are out. */
function liveRound(blowStart: number, hold = 1500) {
  const session = new GameSession()
  session.acceptConsent('live')
  const ramp = 400
  const e1 = blowStart + ramp
  const e2 = e1 + hold
  const end = e2 + 600
  let allOutAt: number | null = null
  let snap = session.snapshot()
  for (let t = 0; t <= end + 4000; t += DT) {
    let chest = rest(t)
    if (t >= blowStart && t < e1) chest = rest(blowStart) - 3 * ((t - blowStart) / ramp)
    else if (t >= e1 && t < e2) chest = rest(blowStart) - 3
    else if (t >= e2 && t < end) chest = rest(blowStart) - 3 * (1 - (t - e2) / 600)
    const smiling = allOutAt !== null && t > allOutAt + 300
    snap = session.ingest({
      tMs: t,
      chest,
      pulse: 0.2,
      pulseRate: 72,
      landmarks: makeFace(smiling ? 'smile' : 'neutral')
    })
    if (snap.candles.every((c) => !c.lit) && allOutAt === null) allOutAt = t
    if (snap.phase === 'wishGranted') break
  }
  return snap
}

describe('result card stats when the blow is held through calibration', () => {
  // A blow held during calibration is confirmed on the frame calibration ends.
  // That frame used to be dropped by the calibration branch, so the breath was
  // never counted and the card showed 0.0s exhale and 0 candles cleared.
  for (const blowStart of [1500, 2200, 2800]) {
    it('records the breath when the blow starts at ' + blowStart + ' ms', () => {
      const snap = liveRound(blowStart)
      expect(snap.phase).toBe('wishGranted')
      expect(snap.candles.every((c) => !c.lit)).toBe(true)
      expect(snap.stats?.candlesClearedPerBreath.reduce((a, b) => a + b, 0)).toBe(3)
      expect(snap.stats?.exhaleDurationMs ?? 0).toBeGreaterThan(700)
    })
  }

  it('still records a normal blow after calibration', () => {
    const snap = liveRound(6000)
    expect(snap.phase).toBe('wishGranted')
    expect(snap.stats?.candlesClearedPerBreath).toEqual([3])
    expect(snap.stats?.exhaleDurationMs ?? 0).toBeGreaterThan(700)
  })
})
