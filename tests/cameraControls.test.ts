import { describe, expect, it } from 'vitest'
import {
  FALLBACK_CONSTRAINTS,
  PREFERRED_CONSTRAINTS,
  openCamera,
  restoreContinuousCamera
} from '../src/renderer/src/cameraControls'

function fakeTrack(caps: Record<string, unknown>, reject: string[] = []) {
  const calls: unknown[] = []
  return {
    calls,
    readyState: 'live',
    getCapabilities: () => caps,
    applyConstraints: async (c: unknown) => {
      const key = Object.keys((c as { advanced: Record<string, string>[] }).advanced[0]!)[0]!
      calls.push(c)
      if (reject.includes(key)) throw new Error('rejected')
    }
  }
}

describe('camera controls (Twenty fix for SmartSpectra issue 19)', () => {
  it('opens the camera at 1280x720 30 fps and falls back when overconstrained', async () => {
    const seen: unknown[] = []
    const stream = {} as MediaStream
    const got = await openCamera(async (c) => {
      seen.push(c)
      if (seen.length === 1) throw Object.assign(new Error('nope'), { name: 'OverconstrainedError' })
      return stream
    })
    expect(got).toBe(stream)
    expect(seen[0]).toBe(PREFERRED_CONSTRAINTS)
    expect(seen[1]).toBe(FALLBACK_CONSTRAINTS)
  })

  it('does not hide a permission error behind the fallback', async () => {
    let calls = 0
    await expect(
      openCamera(async () => {
        calls += 1
        throw Object.assign(new Error('denied'), { name: 'NotAllowedError' })
      })
    ).rejects.toThrow('denied')
    expect(calls).toBe(1)
  })

  it('restores continuous exposure, white balance and focus one at a time', async () => {
    const track = fakeTrack({
      exposureMode: ['continuous', 'manual'],
      whiteBalanceMode: ['continuous', 'manual'],
      focusMode: ['continuous']
    })
    expect(await restoreContinuousCamera(track)).toBe(true)
    expect(track.calls).toHaveLength(3)
  })

  it('keeps going when a Mac rejects one control, and skips unsupported ones', async () => {
    const track = fakeTrack({ exposureMode: ['manual'], whiteBalanceMode: ['continuous'] }, [
      'whiteBalanceMode'
    ])
    await expect(restoreContinuousCamera(track)).resolves.toBe(false)
    expect(track.calls).toHaveLength(1)
  })

  it('never throws for a missing or ended track', async () => {
    await expect(restoreContinuousCamera(null)).resolves.toBe(false)
    await expect(restoreContinuousCamera({ readyState: 'ended' })).resolves.toBe(false)
  })
})
