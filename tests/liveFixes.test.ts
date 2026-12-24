import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { MetricsAdapter } from '../src/game/metricsAdapter'
import { cameraStatusText } from '../src/renderer/src/cameraStatus'

const require = createRequire(import.meta.url)
const { Metrics, decodeMetrics } = require('@smartspectra/node-sdk/messages')

describe('live webcam fixes', () => {
  it('keeps every pulse-trace sample from a batched SmartSpectra packet',
    () => {
      const base = 1750000000000000
      const adapter = new MetricsAdapter()
      const seen: number[] = []
      for (let k = 0; k < 3; k += 1) {
        const chest = [0, 1, 2].map((i) => ({
          value: Math.sin(k * 3 + i),
          timestamp: base + (k * 3 + i) * 33333
        }))
        const pulse = [0, 1, 2].map((i) => ({
          value: Math.cos(k * 3 + i),
          timestamp: base + (k * 3 + i) * 33333
        }))
        const buf = Metrics.encode(
          Metrics.fromObject({ breathing: { upperTrace: chest }, cardio: { arterialPressureTrace: pulse } })
        ).finish()
        for (const frame of adapter.ingest(decodeMetrics(buf), base)) {
          seen.push(...(frame.pulseSamples ?? []))
        }
      }
      expect(seen).toHaveLength(9)
      expect(Math.max(...seen) - Math.min(...seen)).toBeGreaterThan(1)
    }
  )

  it('does not repeat pulse samples that arrive again in a later packet', () => {
    const base = 1750000000000000
    const adapter = new MetricsAdapter()
    const packet = () =>
      decodeMetrics(
        Metrics.encode(
          Metrics.fromObject({
            breathing: { upperTrace: [{ value: 0.2, timestamp: base }] },
            cardio: { arterialPressureTrace: [{ value: 0.5, timestamp: base }] }
          })
        ).finish()
      )
    const first = adapter.ingest(packet(), base).flatMap((f) => f.pulseSamples ?? [])
    const second = adapter.ingest(packet(), base + 1000).flatMap((f) => f.pulseSamples ?? [])
    expect(first).toEqual([0.5])
    expect(second).toEqual([])
  })

  it('never shows the SDK "Hold still and record." wording as a status',
    () => {
      expect(cameraStatusText(0, 'Hold still and record.')).not.toMatch(/record/i)
      expect(cameraStatusText(99, 'Hold still and record.')).not.toMatch(/record/i)
      expect(cameraStatusText(7, 'Place more of the chest in view.')).toMatch(/chest/i)
    }
  )
})
