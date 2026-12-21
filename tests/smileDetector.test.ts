import { describe, expect, it } from 'vitest'
import { SmileDetector, measureSmile } from '../src/game/smileDetector'
import { makeFace } from './helpers'

describe('SmileDetector', () => {
  it('scores a neutral mouth as not smiling', () => {
    const features = measureSmile(makeFace('neutral'))
    expect(features).not.toBeNull()
    expect(features?.smiling).toBe(false)
    expect(features?.score ?? 1).toBeLessThan(0.58)
  })

  it('scores a landmark smile from mouth-corner lift and width', () => {
    const features = measureSmile(makeFace('smile'))
    expect(features?.smiling).toBe(true)
    expect(features?.widthRatio ?? 0).toBeGreaterThan(0.4)
    expect(features?.cornerLift ?? 0).toBeGreaterThan(0.012)
  })

  it('rejects a brief grin and accepts a held smile', () => {
    const detector = new SmileDetector({ holdMs: 900 })
    const grin = makeFace('grin')
    const neutral = makeFace('neutral')
    const smile = makeFace('smile')

    let brief = false
    for (let t = 0; t <= 300; t += 50) {
      const state = detector.update(t, grin)
      if (state.held) throw new Error('brief grin should not grant the wish')
    }
    for (let t = 350; t <= 500; t += 50) {
      const state = detector.update(t, neutral)
      if (state.briefGrin) brief = true
      expect(state.held).toBe(false)
    }
    expect(brief).toBe(true)

    detector.reset()
    let granted = false
    for (let t = 0; t <= 1200; t += 50) {
      const state = detector.update(t, smile)
      if (state.justGranted || state.held) granted = true
    }
    expect(granted).toBe(true)
  })

  it('does not use blink or talking flags — missing landmarks never count as a smile', () => {
    const detector = new SmileDetector()
    const state = detector.update(0, null)
    expect(state.smiling).toBe(false)
    expect(state.held).toBe(false)
  })
})
