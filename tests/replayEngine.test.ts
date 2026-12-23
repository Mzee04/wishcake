import { describe, expect, it } from 'vitest'
import { ReplayEngine } from '../src/game/replayEngine'
import { JUDGE_SAMPLE_RECORDING, SAMPLE_RECORDING_LABEL } from '../src/game/sampleRecording'

describe('ReplayEngine', () => {
  it('labels the judge recording as Sample Recording (Replay)', () => {
    expect(JUDGE_SAMPLE_RECORDING.label).toBe(SAMPLE_RECORDING_LABEL)
    expect(SAMPLE_RECORDING_LABEL).toBe('Sample Recording (Replay)')
  })

  it('is deterministic: two engines return identical frames at the same timestamps', () => {
    const a = new ReplayEngine(JUDGE_SAMPLE_RECORDING)
    const b = new ReplayEngine(JUDGE_SAMPLE_RECORDING)
    const stamps = [0, 16.7, 2100, 2400, 4300, 5000, 7900, 9000, 10800]
    for (const t of stamps) {
      expect(a.frameAt(t)).toEqual(b.frameAt(t))
    }
    expect(a.allFrames()).toEqual(b.allFrames())
  })

  it('covers resting breath, a short puff, a long exhale, and a held smile', () => {
    const engine = new ReplayEngine(JUDGE_SAMPLE_RECORDING)
    const rest = engine.frameAt(800)
    const puff = engine.frameAt(2320)
    const recovered = engine.frameAt(2800)
    const blow = engine.frameAt(5600)
    const smile = engine.frameAt(11500)
    expect(Math.abs(puff.chest)).toBeGreaterThan(Math.abs(rest.chest) + 0.4)
    expect(puff.chest).toBeLessThan(rest.chest)
    expect(recovered.chest).toBeGreaterThan(puff.chest)
    expect(blow.chest).toBeLessThan(-1.8)
    expect(smile.landmarks).not.toBeNull()
    const left = smile.landmarks?.[61]
    const right = smile.landmarks?.[291]
    expect(left && right).toBeTruthy()
    expect((right?.x ?? 0) - (left?.x ?? 0)).toBeGreaterThan(0.15)
  })
})
