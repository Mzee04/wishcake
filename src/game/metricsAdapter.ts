import type { Point2, SignalFrame } from '../shared/types'

interface MeasurementLike {
  value?: number | null
  timestamp?: number | { toNumber?: () => number } | null
}

interface LandmarksLike {
  value?: Array<{ x?: number | null; y?: number | null }> | null
  timestamp?: number | { toNumber?: () => number } | null
}

interface MetricsLike {
  breathing?: {
    upperTrace?: MeasurementLike[] | null
    upper_trace?: MeasurementLike[] | null
  } | null
  cardio?: {
    arterialPressureTrace?: MeasurementLike[] | null
    arterial_pressure_trace?: MeasurementLike[] | null
    pulseRate?: MeasurementLike[] | null
    pulse_rate?: MeasurementLike[] | null
  } | null
  face?: {
    landmarks?: LandmarksLike[] | null
  } | null
}

function tsOf(value: MeasurementLike | LandmarksLike | undefined): number {
  const raw = value?.timestamp
  if (typeof raw === 'number') return raw
  if (raw && typeof raw === 'object' && typeof raw.toNumber === 'function') return raw.toNumber()
  return 0
}

function lastValue(series: MeasurementLike[] | null | undefined): number | null {
  if (!series || series.length === 0) return null
  const last = series[series.length - 1]
  return typeof last?.value === 'number' ? last.value : null
}

function toLandmarks(entry: LandmarksLike | undefined): Point2[] | null {
  const pts = entry?.value
  if (!pts || pts.length === 0) return null
  return pts.map((p) => ({ x: p.x ?? 0, y: p.y ?? 0 }))
}

export class MetricsAdapter {
  private lastChestTs = -1
  private lastChestValue = 0
  private lastPulse = 0
  private lastPulseRate = 0
  private lastLandmarks: Point2[] | null = null
  private originUs: number | null = null

  reset(): void {
    this.lastChestTs = -1
    this.lastChestValue = 0
    this.lastPulse = 0
    this.lastPulseRate = 0
    this.lastLandmarks = null
    this.originUs = null
  }

  ingest(metrics: unknown, packetTimestampUs: number): SignalFrame[] {
    const payload = metrics as MetricsLike
    const chestSeries =
      payload.breathing?.upperTrace ?? payload.breathing?.upper_trace ?? []
    const pulseSeries =
      payload.cardio?.arterialPressureTrace ?? payload.cardio?.arterial_pressure_trace ?? []
    const rateSeries = payload.cardio?.pulseRate ?? payload.cardio?.pulse_rate ?? []
    const landmarkSeries = payload.face?.landmarks ?? []

    const pulse = lastValue(pulseSeries)
    if (pulse !== null) this.lastPulse = pulse
    const rate = lastValue(rateSeries)
    if (rate !== null) this.lastPulseRate = rate
    const latestLandmarks = toLandmarks(landmarkSeries[landmarkSeries.length - 1])
    if (latestLandmarks) this.lastLandmarks = latestLandmarks

    const frames: SignalFrame[] = []
    for (const sample of chestSeries) {
      const stamp = tsOf(sample) || packetTimestampUs
      if (stamp <= this.lastChestTs) continue
      this.lastChestTs = stamp
      if (this.originUs === null) this.originUs = stamp
      if (typeof sample.value !== 'number') continue
      this.lastChestValue = sample.value
      frames.push({
        tMs: (stamp - this.originUs) / 1000,
        chest: sample.value,
        pulse: this.lastPulse,
        pulseRate: this.lastPulseRate,
        landmarks: this.lastLandmarks
      })
    }

    if (frames.length === 0 && this.originUs !== null) {
      frames.push({
        tMs: (packetTimestampUs - this.originUs) / 1000,
        chest: this.lastChestValue,
        pulse: this.lastPulse,
        pulseRate: this.lastPulseRate,
        landmarks: this.lastLandmarks
      })
    }
    return frames
  }
}
