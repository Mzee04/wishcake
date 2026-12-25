export interface BlowDetectorConfig {
  calibrationMs: number
  emaAlpha: number
  velocityAlpha: number
  puffMaxDurationMs: number
  deliberateMinDurationMs: number
  velocityMultiplier: number
  /**
   * Floor for the blow-start drop-velocity threshold, as a multiple of the
   * calibrated resting-breath amplitude (trace units per second per unit of
   * peak-to-peak resting amplitude). Relative, so a ±0.1 trace and a ±1.0
   * trace behave the same.
   */
  minDropVelocityPerAmplitude: number
  /** Relative safety floor for the resting amplitude, as a fraction of the calibration peak magnitude. */
  amplitudeFloorFraction: number
  /** Absolute safety floor for the resting amplitude (guards a flat/zero trace). */
  amplitudeFloorAbsolute: number
  /**
   * While resting, the resting envelope adapts toward breathing that is a bit
   * faster or deeper than calibration (e.g. ~24 bpm after a 15 bpm calibration).
   */
  restingAdaptAlpha: number
  depthThreshold: number
  recoverDepth: number
  baselineAlpha: number
  /**
   * A slow, steady exhale may never reach the blow-start speed. It still counts
   * once it goes clearly deeper than the deepest resting exhale so far and
   * stays there for sustainedHoldMs.
   */
  sustainedMargin: number
  sustainedHoldMs: number
  /** Stop the baseline following the chest while it is deeper than this multiple of resting amplitude. */
  baselineFreezeDepth: number
  /**
   * Longest extra calibration time while waiting to see a full resting breath
   * (slow breathing). 3.2 s + 2.8 s still leaves time for a blow within 20 s.
   */
  calibrationMaxExtraMs: number
  /**
   * Shortest time a candidate must stay deep before it becomes a deliberate blow.
   * Longer than puffMaxDurationMs, so a quick puff still only dips the flames.
   */
  deliberateHoldMs: number
  /** Depth (resting-amplitude units) at which a held candidate counts as a deep blow. */
  deepBlowDepth: number
  /** restingAmplitude never adapts above this multiple of its calibrated value. */
  amplitudeAdaptCap: number
  /**
   * Pin which trace direction is an exhale. The polarity of the SDK chest trace
   * is fixed, so calibration must not guess it: a pause at the end of a normal
   * exhale skews the calibration window and made the guess pick +1 in some
   * start phases, after which no blow could register. Set null to restore the
   * old auto-detect, or 1 for a trace that rises on exhale.
   */
  fixedExhaleSign: -1 | 1 | null
}

export const DEFAULT_BLOW_CONFIG: BlowDetectorConfig = {
  calibrationMs: 3200,
  emaAlpha: 0.38,
  velocityAlpha: 0.45,
  puffMaxDurationMs: 520,
  deliberateMinDurationMs: 1100,
  velocityMultiplier: 1.85,
  minDropVelocityPerAmplitude: 0.575,
  amplitudeFloorFraction: 0.04,
  amplitudeFloorAbsolute: 1e-4,
  restingAdaptAlpha: 0.6,
  depthThreshold: 0.82,
  recoverDepth: 0.4,
  baselineAlpha: 0.012,
  sustainedMargin: 0.3,
  sustainedHoldMs: 900,
  baselineFreezeDepth: 0.7,
  calibrationMaxExtraMs: 2800,
  deliberateHoldMs: 750,
  deepBlowDepth: 1.0,
  amplitudeAdaptCap: 1.5,
  fixedExhaleSign: -1
}

export type BlowPhase =
  | 'calibrating'
  | 'resting'
  | 'candidate'
  | 'puff'
  | 'blowing'
  | 'recovering'

export interface BlowDetectorState {
  phase: BlowPhase
  calibrated: boolean
  tMs: number
  chest: number
  smoothed: number
  baseline: number
  velocity: number
  dropVelocity: number
  depth: number
  blowStrength: number
  restingAmplitude: number
  restingDropVelocity: number
  exhaleSign: 1 | -1
  eventDurationMs: number
  isPuff: boolean
  isDeliberate: boolean
  puffStarted: boolean
  blowStarted: boolean
  blowEnded: boolean
  blowDurationMs: number
  /** Time since the current deliberate blow was confirmed (0 when not blowing). */
  deliberateMs: number
  blowEnergy: number
  lastBlowDurationMs: number
  lastBlowSteadiness: number
  /** Steadiness of the blow in progress (or of the last blow once it ended). */
  blowSteadiness: number
}

interface Sample {
  tMs: number
  chest: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = clamp(Math.floor((sorted.length - 1) * p), 0, sorted.length - 1)
  return sorted[idx] ?? 0
}

function stddev(values: number[]): number {
  if (values.length < 2) return 0
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length
  const variance =
    values.reduce((sum, v) => sum + (v - mean) * (v - mean), 0) / (values.length - 1)
  return Math.sqrt(variance)
}

export class BlowDetector {
  readonly config: BlowDetectorConfig
  private samples: Sample[] = []
  private calibrationChest: number[] = []
  private calibrationDrop: number[] = []
  private smoothed = 0
  private velocity = 0
  private baseline = 0
  private lastT: number | null = null
  private lastSmoothed: number | null = null
  private calibrated = false
  private restingAmplitude = 1
  private restingDropVelocity = 1
  private exhaleSign: 1 | -1 = -1
  private phase: BlowPhase = 'calibrating'
  private eventStartMs: number | null = null
  private blowEnergy = 0
  private blowStrengthSum = 0
  private blowStrengthSq = 0
  private blowStrengthCount = 0
  private lastBlowDurationMs = 0
  private lastBlowSteadiness = 1
  private restingPeak = 0
  private restMax = -Infinity
  private restMin = Infinity
  private restPrevSmoothed: number | null = null
  private debug = readDebugFlag()
  private puffStarted = false
  private blowStarted = false
  private blowEnded = false
  private lastState: BlowDetectorState
  private chest = 0
  private calibrationSamples: Array<{ tMs: number; value: number; drop: number }> = []
  private calibrationStartedMs: number | null = null
  /** Index in calibrationSamples where a blow during extended calibration began. */
  private calibrationBlowIndex: number | null = null
  private deepestRestDepth = 0
  private sustainStartMs: number | null = null
  private calibratedAmplitude = 1
  /** Time since the candidate last was deep enough to count as holding. */
  private shallowSinceMs: number | null = null
  /** Energy gathered while a deep candidate is held, credited once it becomes a blow. */
  private candidateEnergy = 0
  private pendingBlowFromCalibration = false
  private deliberateSinceMs: number | null = null
  /** Held blow noticed during calibration before the 3.2 s mark. */
  private earlyHeldBlow: { index: number; sign: 1 | -1 } | null = null

  constructor(config: Partial<BlowDetectorConfig> = {}) {
    this.config = { ...DEFAULT_BLOW_CONFIG, ...config }
    this.lastState = this.snapshot(0, 0, 0, 0, 0)
  }

  reset(): void {
    this.samples = []
    this.calibrationChest = []
    this.calibrationDrop = []
    this.calibrationSamples = []
    this.calibrationStartedMs = null
    this.calibrationBlowIndex = null
    this.deepestRestDepth = 0
    this.sustainStartMs = null
    this.calibratedAmplitude = 1
    this.shallowSinceMs = null
    this.candidateEnergy = 0
    this.pendingBlowFromCalibration = false
    this.deliberateSinceMs = null
    this.earlyHeldBlow = null
    this.smoothed = 0
    this.velocity = 0
    this.baseline = 0
    this.lastT = null
    this.lastSmoothed = null
    this.calibrated = false
    this.restingAmplitude = 1
    this.restingDropVelocity = 1
    this.exhaleSign = -1
    this.phase = 'calibrating'
    this.eventStartMs = null
    this.blowEnergy = 0
    this.blowStrengthSum = 0
    this.blowStrengthSq = 0
    this.blowStrengthCount = 0
    this.lastBlowDurationMs = 0
    this.lastBlowSteadiness = 1
    this.restingPeak = 0
    this.resetRestTracking()
    this.puffStarted = false
    this.blowStarted = false
    this.blowEnded = false
    this.lastState = this.snapshot(0, 0, 0, 0, 0)
  }

  /** Skip live calibration and use a known resting envelope (sample replay). */
  primeCalibration(options: {
    baseline: number
    restingAmplitude: number
    restingDropVelocity: number
    exhaleSign?: 1 | -1
  }): void {
    this.calibrated = true
    this.baseline = options.baseline
    this.smoothed = options.baseline
    this.restingAmplitude = Math.max(options.restingAmplitude, this.config.amplitudeFloorAbsolute)
    this.calibratedAmplitude = this.restingAmplitude
    this.restingDropVelocity = Math.max(options.restingDropVelocity, 0)
    this.restingPeak = Math.abs(options.baseline) + this.restingAmplitude
    this.exhaleSign = options.exhaleSign ?? -1
    this.phase = 'resting'
    this.resetRestTracking()
  }

  /** Turn the debug readout on or off (also enabled by WISHCAKE_DEBUG=1 or ?debug=1). */
  setDebug(enabled: boolean): void {
    this.debug = enabled
  }

  private resetRestTracking(): void {
    this.restMax = -Infinity
    this.restMin = Infinity
    this.restPrevSmoothed = null
  }

  update(tMs: number, chest: number): BlowDetectorState {
    this.puffStarted = false
    this.blowStarted = false
    this.blowEnded = false

    if (this.lastT === null) {
      this.smoothed = chest
      if (!this.calibrated) this.baseline = chest
      this.lastT = tMs
      this.lastSmoothed = chest
      this.calibrationChest.push(chest)
      this.samples.push({ tMs, chest })
      this.lastState = this.snapshot(tMs, chest, 0, 0, 0)
      return this.lastState
    }

    const dtMs = Math.max(1, tMs - this.lastT)
    const dt = dtMs / 1000
    this.smoothed = this.smoothed + this.config.emaAlpha * (chest - this.smoothed)
    const instantVelocity = (this.smoothed - (this.lastSmoothed ?? this.smoothed)) / dt
    this.velocity = this.velocity + this.config.velocityAlpha * (instantVelocity - this.velocity)
    this.lastT = tMs
    this.lastSmoothed = this.smoothed

    // exhaleSign -1 means a falling chest trace is an exhale.
    const dropVelocity = Math.max(0, this.velocity * this.exhaleSign)
    const depth = ((this.baseline - this.smoothed) * -this.exhaleSign) / this.restingAmplitude

    if (!this.calibrated) {
      this.calibrationChest.push(this.smoothed)
      this.calibrationDrop.push(Math.abs(this.velocity))
      this.calibrationSamples.push({ tMs, value: this.smoothed, drop: Math.abs(this.velocity) })
      if (this.calibrationStartedMs === null) this.calibrationStartedMs = this.samples[0]?.tMs ?? tMs
      const elapsed = tMs - this.calibrationStartedMs
      this.samples.push({ tMs, chest })
      // Notice a held blow early and remember it: later the reference window
      // slides into the blow and the same check can no longer see it.
      if (
        this.earlyHeldBlow === null &&
        elapsed >= this.config.calibrationMs - 1200 &&
        elapsed < this.config.calibrationMs
      ) {
        this.earlyHeldBlow = this.heldBlowDuringCalibration(false)
      }
      if (elapsed >= this.config.calibrationMs && this.calibrationChest.length >= 12) {
        // Slow breathing: 3.2 s can be less than one breath, which
        // underestimates the resting swing. Keep listening, up to a cap, until
        // a full resting breath has been seen.
        const inExtra = elapsed < this.config.calibrationMs + this.config.calibrationMaxExtraMs
        const waiting = inExtra && !this.calibrationSawFullBreath()
        // A blow held during calibration (the status line invites blowing) used
        // to be learned as resting breathing: the bar filled, but the blow was
        // absorbed and later blows were measured against it. Learn resting
        // breathing from before the held blow, then judge the blow itself.
        let held = this.heldBlowDuringCalibration()
        if (held === null && this.earlyHeldBlow !== null) {
          // Still held deep beyond the resting range learned before the blow?
          const before = this.calibrationSamples.slice(0, this.earlyHeldBlow.index)
          if (before.length >= 12) {
            const vals = before.map((c) => c.value)
            const bMin = Math.min(...vals)
            const bMax = Math.max(...vals)
            const range = bMax - bMin
            const stillOut =
              this.earlyHeldBlow.sign === -1
                ? this.smoothed < bMin - range * 0.3
                : this.smoothed > bMax + range * 0.3
            // A held blow is still flat. The bottom of a slow resting breath is
            // already turning back by the time calibration ends.
            const recent = this.calibrationSamples.filter((c) => c.tMs >= tMs - 600).map((c) => c.value)
            const recentRange = recent.length ? Math.max(...recent) - Math.min(...recent) : Infinity
            const stillFlat = recentRange <= Math.max(range * 0.18, this.config.amplitudeFloorAbsolute * 0.5)
            if (stillOut && stillFlat) held = this.earlyHeldBlow
          }
        }
        if (held !== null) {
          const before = this.calibrationSamples.slice(0, held.index)
          if (before.length >= 12) {
            this.calibrationChest = before.map((c) => c.value)
            this.calibrationDrop = before.map((c) => c.drop)
          }
          this.finishCalibration()
          // A pinned polarity is never overridden by a blow seen during calibration.
          if (this.config.fixedExhaleSign === null && held.sign !== this.exhaleSign) {
            this.exhaleSign = held.sign
          }
          this.pendingBlowFromCalibration = true
        } else if (!waiting) {
          this.finishCalibration()
        }
        if (this.calibrated) {
          const dropNow = Math.max(0, this.velocity * this.exhaleSign)
          const depthNow =
            ((this.baseline - this.smoothed) * -this.exhaleSign) / this.restingAmplitude
          this.advancePhase(tMs, dt, dropNow, depthNow)
          if (this.pendingBlowFromCalibration) {
            this.pendingBlowFromCalibration = false
            if (this.phase !== 'blowing' && depthNow >= this.config.depthThreshold * 0.78) {
              // Already held deep for a while: count it as a deliberate blow now.
              this.phase = 'blowing'
        this.deliberateSinceMs = tMs
              this.blowStarted = true
              this.eventStartMs = tMs - this.config.deliberateHoldMs
              this.blowEnergy = 0
              this.candidateEnergy = 0
            }
          }
        }
      }
      const strength = this.continuousStrength(dropVelocity, Math.max(0, depth))
      this.lastState = this.snapshot(tMs, chest, dropVelocity, Math.max(0, depth), strength)
      return this.lastState
    }

    this.samples.push({ tMs, chest })
    this.advancePhase(tMs, dt, dropVelocity, depth)
    const strength = this.continuousStrength(dropVelocity, Math.max(0, depth))
    this.chest = chest
    if (this.phase === 'blowing') {
      this.blowEnergy += strength * dt
      this.blowStrengthSum += strength
      this.blowStrengthSq += strength * strength
      this.blowStrengthCount += 1
    }
    this.lastState = this.snapshot(tMs, chest, dropVelocity, Math.max(0, depth), strength)
    return this.lastState
  }

  getState(): BlowDetectorState {
    return this.lastState
  }

  /** True once calibration has seen both a top and a bottom turn of the resting breath. */
  private calibrationSawFullBreath(): boolean {
    const v = this.calibrationSamples.map((s) => s.value)
    if (v.length < 12) return false
    const range = Math.max(...v) - Math.min(...v)
    if (!(range > this.config.amplitudeFloorAbsolute)) return false
    const swing = range * 0.35
    let dir = 0
    let hi = v[0]!
    let lo = v[0]!
    let tops = 0
    let bottoms = 0
    for (const x of v) {
      if (x > hi) hi = x
      if (x < lo) lo = x
      if (dir >= 0 && hi - x >= swing) {
        tops += 1
        dir = -1
        lo = x
        continue
      }
      if (dir <= 0 && x - lo >= swing) {
        bottoms += 1
        dir = 1
        hi = x
      }
    }
    return tops >= 1 && bottoms >= 1
  }

  /**
   * During extended calibration, detect a deliberate exhale: a fast drop that
   * goes clearly past the deepest point seen so far. Returns the sample index
   * where that drop began.
   */
  private extendedCalibrationBlowStart(): number | null {
    const cs = this.calibrationSamples
    const n = cs.length
    if (n < 16) return null
    const values = cs.map((c) => c.value)
    const range = Math.max(...values) - Math.min(...values)
    if (!(range > this.config.amplitudeFloorAbsolute)) return null
    const recent = cs[n - 1]!
    const windowStart = recent.tMs - 900
    let startIdx = n - 1
    while (startIdx > 0 && cs[startIdx - 1]!.tMs >= windowStart) startIdx -= 1
    const from = cs[startIdx]!.value
    const move = recent.value - from
    // Direction of the drop is unknown before exhale sign is known; use the
    // direction that goes beyond the earlier extremes.
    const earlier = values.slice(0, startIdx)
    if (earlier.length < 6) return null
    const eMin = Math.min(...earlier)
    const eMax = Math.max(...earlier)
    const beyondLow = recent.value < eMin - range * 0.35
    const beyondHigh = recent.value > eMax + range * 0.35
    if (!beyondLow && !beyondHigh) return null
    const speed = Math.abs(move) / Math.max(0.001, (recent.tMs - cs[startIdx]!.tMs) / 1000)
    const typical = percentile(cs.map((c) => c.drop), 0.9)
    if (speed < Math.max(typical * 1.6, range * 0.9)) return null
    return startIdx
  }

  /**
   * Detect a blow that is being held during calibration: the last ~600 ms sit
   * close together, clearly beyond the range of the breathing before them.
   * A pause at the bottom of a normal exhale stays inside that range.
   */
  private samplesSawFullBreath(v: number[]): boolean {
    if (v.length < 12) return false
    const range = Math.max(...v) - Math.min(...v)
    if (!(range > this.config.amplitudeFloorAbsolute)) return false
    const swing = range * 0.35
    let dir = 0
    let hi = v[0]!
    let lo = v[0]!
    let tops = 0
    let bottoms = 0
    for (const x of v) {
      if (x > hi) hi = x
      if (x < lo) lo = x
      if (dir >= 0 && hi - x >= swing) {
        tops += 1
        dir = -1
        lo = x
        continue
      }
      if (dir <= 0 && x - lo >= swing) {
        bottoms += 1
        dir = 1
        hi = x
      }
    }
    return tops >= 1 && bottoms >= 1
  }

  private heldBlowDuringCalibration(early = false): { index: number; sign: 1 | -1 } | null {
    const cs = this.calibrationSamples
    const n = cs.length
    if (n < 24) return null
    const now = cs[n - 1]!.tMs
    let tailStart = n - 1
    while (tailStart > 0 && cs[tailStart - 1]!.tMs >= now - 600) tailStart -= 1
    if (n - tailStart < 6) return null
    const tail = cs.slice(tailStart).map((c) => c.value)
    const tailMean = tail.reduce((a, b) => a + b, 0) / tail.length
    // Reference: breathing from before the last ~2 s, so the ramp into the blow
    // is not part of the resting range.
    let refEnd = tailStart
    while (refEnd > 0 && cs[refEnd - 1]!.tMs >= now - 2000) refEnd -= 1
    if (refEnd < 12) return null
    const before = cs.slice(0, refEnd).map((c) => c.value)
    let bMin = Math.min(...before)
    let bMax = Math.max(...before)
    let bRange = bMax - bMin
    // If that reference is flat compared with everything before the tail (for
    // example it sat near the top of an inhale), it is not a resting range.
    const preTail = cs.slice(0, tailStart).map((c) => c.value)
    const pRange = Math.max(...preTail) - Math.min(...preTail)
    if (early && bRange < pRange * 0.6) return null
    if (!(bRange > this.config.amplitudeFloorAbsolute)) return null
    // A reference that is flat compared with everything before the tail (for
    // example it sat near the top of an inhale) is not a resting range.
    if (Math.max(...tail) - Math.min(...tail) > bRange * 0.35) return null
    // Until the reference has seen a full breath, its range is only part of the
    // resting swing, so demand a clearly larger excursion before calling it a blow.
    const refSawFullBreath = this.samplesSawFullBreath(before)
    const margin = bRange * (refSawFullBreath ? 0.45 : 1.3)
    let sign: 1 | -1
    if (tailMean < bMin - margin) sign = -1
    else if (tailMean > bMax + margin) sign = 1
    else return null
    // A blow leaves the resting range quickly. A slow breath drifts out of a
    // partial reference over a second or more, so compare speeds.
    let depart = refEnd
    while (depart < tailStart) {
      const v = cs[depart]!.value
      const outside = sign === -1 ? v < bMin - margin * 0.3 : v > bMax + margin * 0.3
      if (outside) break
      depart += 1
    }
    const travelS = Math.max(0.001, (cs[tailStart]!.tMs - cs[depart]!.tMs) / 1000)
    const travel = Math.abs(tailMean - cs[depart]!.value)
    if (travel / travelS < bRange * 2.6) return null
    let index = tailStart
    while (index > refEnd) {
      const v = cs[index - 1]!.value
      const outside = sign === -1 ? v < bMin - margin * 0.3 : v > bMax + margin * 0.3
      if (!outside) break
      index -= 1
    }
    return { index, sign }
  }

  private finishCalibration(): void {
    const values = this.calibrationChest
    const mean = values.reduce((sum, v) => sum + v, 0) / values.length
    const min = Math.min(...values)
    const max = Math.max(...values)
    this.restingPeak = Math.max(Math.abs(min), Math.abs(max))
    const amplitude = Math.max(
      max - min,
      stddev(values) * 2.4,
      this.restingPeak * this.config.amplitudeFloorFraction,
      this.config.amplitudeFloorAbsolute
    )
    this.baseline = mean
    this.restingAmplitude = amplitude
    this.calibratedAmplitude = amplitude
    this.restingDropVelocity = percentile(this.calibrationDrop, 0.92)
    // Resting traces that spend more time below the mean still count as
    // "down = exhale" unless the opposite excursion is clearly larger.
    const below = mean - min
    const above = max - mean
    this.exhaleSign = this.config.fixedExhaleSign ?? (below >= above * 0.82 ? -1 : 1)
    this.calibrated = true
    this.phase = 'resting'
    this.resetRestTracking()
    const exhaleExtreme = this.exhaleSign === -1 ? this.baseline - min : max - this.baseline
    this.deepestRestDepth = Math.max(0, exhaleExtreme / this.restingAmplitude)
    if (this.debug) {
      console.info(
        '[wishcake debug] calibration',
        JSON.stringify({
          baseline: round4(this.baseline),
          restingAmplitude: round4(this.restingAmplitude),
          restingPeakToPeak: round4(max - min),
          restingDropVelocity: round4(this.restingDropVelocity),
          dropThreshold: round4(this.dropThreshold()),
          exhaleSign: this.exhaleSign,
          samples: values.length
        })
      )
    }
  }

  private dropThreshold(): number {
    return Math.max(
      this.restingDropVelocity * this.config.velocityMultiplier,
      this.restingAmplitude * this.config.minDropVelocityPerAmplitude
    )
  }

  /**
   * Track one resting half-cycle. When the trace turns back up from an exhale,
   * fold that breath's swing and peak exhale speed into the resting envelope.
   */
  private trackRestingBreath(): void {
    const prev = this.restPrevSmoothed
    this.restPrevSmoothed = this.smoothed
    const rising = prev !== null && (this.smoothed - prev) * this.exhaleSign < 0
    if (rising) this.finishRestingBreath()
  }

  /**
   * A breath that did not become a deliberate blow counts as resting breathing.
   * If it swung deeper or moved faster than the current resting envelope, grow
   * the envelope toward it, so faster/deeper normal breathing does not keep
   * looking like a blow. The envelope never shrinks below calibration.
   */
  private finishRestingBreath(): void {
    const swing = this.restMax - this.restMin
    this.restMax = -Infinity
    this.restMin = Infinity
    if (!(swing > 0) || swing < this.restingAmplitude * 0.3) return
    const a = this.config.restingAdaptAlpha
    if (swing > this.restingAmplitude) {
      this.restingAmplitude += a * (swing - this.restingAmplitude)
      // A missed blow attempt must not raise the bar without limit.
      this.restingAmplitude = Math.min(
        this.restingAmplitude,
        this.calibratedAmplitude * this.config.amplitudeAdaptCap
      )
    }
    // restingDropVelocity is intentionally not adapted: a short puff is a fast
    // drop, and folding it in would raise the blow-start speed threshold so far
    // that a real blow is missed. Depth (amplitude) adaptation handles deeper
    // breathing; speed scales with amplitude through minDropVelocityPerAmplitude.
  }

  private continuousStrength(dropVelocity: number, depth: number): number {
    const v = dropVelocity / Math.max(this.dropThreshold(), 0.001)
    const d = depth / Math.max(this.config.depthThreshold, 0.001)
    // Depth carries a held blow after the initial drop velocity fades.
    return clamp(0.35 * v + 0.75 * d, 0, 1.6)
  }

  private advancePhase(tMs: number, dt: number, dropVelocity: number, depth: number): void {
    const fast = dropVelocity >= this.dropThreshold()
    const holding = depth >= this.config.depthThreshold * 0.78
    const recovered = depth <= this.config.recoverDepth

    if (this.phase === 'resting' || this.phase === 'puff' || this.phase === 'recovering') {
      this.restMax = Math.max(this.restMax, this.smoothed)
      this.restMin = Math.min(this.restMin, this.smoothed)
      this.trackRestingBreath()
      if (depth < this.config.baselineFreezeDepth) {
        this.baseline =
          this.baseline + this.config.baselineAlpha * (this.smoothed - this.baseline)
      }
      // A blow starts with a faster-than-resting drop. Depth confirms it afterwards.
      if (fast && depth >= 0.28) {
        this.phase = 'candidate'
        this.eventStartMs = tMs
        this.sustainStartMs = null
        return
      }
      // Slow, steady blow: clearly deeper than any resting exhale so far, held.
      const sustainedNeed = Math.max(
        this.config.depthThreshold * 0.78,
        this.deepestRestDepth + this.config.sustainedMargin
      )
      if (depth >= sustainedNeed) {
        if (this.sustainStartMs === null) this.sustainStartMs = tMs
        if (tMs - this.sustainStartMs >= this.config.sustainedHoldMs) {
          this.phase = 'blowing'
        this.deliberateSinceMs = tMs
          this.blowStarted = true
          this.eventStartMs = this.sustainStartMs
          this.sustainStartMs = null
          this.blowEnergy = 0
          this.blowStrengthSum = 0
          this.blowStrengthSq = 0
          this.blowStrengthCount = 0
          return
        }
      } else {
        this.sustainStartMs = null
        if (depth > this.deepestRestDepth) {
          // Follow ordinary breathing quickly so a slow resting exhale is
          // learned as resting before it can be held long enough to count.
          this.deepestRestDepth += 0.1 * (depth - this.deepestRestDepth)
        }
      }
      if (this.phase !== 'resting' && recovered) {
        this.phase = 'resting'
      }
      return
    }

    const started = this.eventStartMs ?? tMs
    const duration = tMs - started

    if (this.phase === 'candidate') {
      this.restMax = Math.max(this.restMax, this.smoothed)
      this.restMin = Math.min(this.restMin, this.smoothed)
      if (holding) this.shallowSinceMs = null
      else if (this.shallowSinceMs === null) this.shallowSinceMs = tMs
      // A deep, held blow is confirmed sooner than a shallow one, so a normal
      // 1.2–2 s birthday blow puts candles out before the breath ends.
      const confirmMs =
        depth >= this.config.deepBlowDepth
          ? this.config.deliberateHoldMs
          : this.config.deliberateMinDurationMs
      if (holding && duration >= confirmMs) {
        this.phase = 'blowing'
        this.deliberateSinceMs = tMs
        this.blowStarted = true
        this.blowEnergy = 0
        this.candidateEnergy = 0
        this.shallowSinceMs = null
        this.blowStrengthSum = 0
        this.blowStrengthSq = 0
        this.blowStrengthCount = 0
        return
      }
      if (recovered) {
        if (duration <= this.config.puffMaxDurationMs) {
          this.phase = 'puff'
          this.puffStarted = true
        } else {
          this.phase = 'recovering'
        }
        this.eventStartMs = null
        // A failed attempt must not feed the resting envelope: folding its swing
        // in grew restingAmplitude, so the next blow attempt was harder. Drop the
        // tracked swing instead, so the turn back up afterwards cannot fold it in.
        this.resetRestTracking()
        return
      }
      // Still displaced, but the drop was too shallow to be a blow and the
      // puff window has passed — treat it as ordinary recovery.
      if (!holding && !fast && duration > this.config.puffMaxDurationMs) {
        this.phase = 'recovering'
        this.eventStartMs = null
        // Aborted candidate: same as a recovered one, do not learn it as resting.
        this.resetRestTracking()
      }
      return
    }

    if (this.phase === 'blowing') {
      const stillBlowing = holding || dropVelocity >= this.dropThreshold() * 0.55
      if (!stillBlowing) {
        this.phase = 'recovering'
        this.blowEnded = true
        this.lastBlowDurationMs = duration
        this.lastBlowSteadiness = this.computeSteadiness()
        this.eventStartMs = null
        if (this.debug) {
          console.info(
            '[wishcake debug] blow ended',
            JSON.stringify({
              durationMs: Math.round(duration),
              peakDepth: round4(depth),
              chest: round4(this.chest),
              restingAmplitude: round4(this.restingAmplitude),
              steadiness: round4(this.lastBlowSteadiness),
              energy: round4(this.blowEnergy)
            })
          )
        }
      }
    }
  }

  private computeSteadiness(): number {
    if (this.blowStrengthCount < 2) return 1
    const mean = this.blowStrengthSum / this.blowStrengthCount
    const variance = Math.max(0, this.blowStrengthSq / this.blowStrengthCount - mean * mean)
    return clamp(1 - Math.sqrt(variance), 0, 1)
  }

  private snapshot(
    tMs: number,
    chest: number,
    dropVelocity: number,
    depth: number,
    blowStrength: number
  ): BlowDetectorState {
    const eventDurationMs =
      this.eventStartMs === null ? 0 : Math.max(0, tMs - this.eventStartMs)
    return {
      phase: this.phase,
      calibrated: this.calibrated,
      tMs,
      chest,
      smoothed: this.smoothed,
      baseline: this.baseline,
      velocity: this.velocity,
      dropVelocity,
      depth,
      blowStrength,
      restingAmplitude: this.restingAmplitude,
      restingDropVelocity: this.restingDropVelocity,
      exhaleSign: this.exhaleSign,
      eventDurationMs,
      isPuff: this.phase === 'puff',
      isDeliberate: this.phase === 'blowing',
      puffStarted: this.puffStarted,
      blowStarted: this.blowStarted,
      blowEnded: this.blowEnded,
      blowDurationMs: this.phase === 'blowing' ? eventDurationMs : this.lastBlowDurationMs,
      deliberateMs:
        this.phase === 'blowing' && this.deliberateSinceMs !== null
          ? Math.max(0, tMs - this.deliberateSinceMs)
          : 0,
      blowEnergy: this.blowEnergy,
      lastBlowDurationMs: this.lastBlowDurationMs,
      lastBlowSteadiness: this.lastBlowSteadiness,
      blowSteadiness: this.phase === 'blowing' ? this.computeSteadiness() : this.lastBlowSteadiness
    }
  }
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000
}

function readDebugFlag(): boolean {
  try {
    const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    if (proc?.env?.WISHCAKE_DEBUG === '1') return true
    const loc = (globalThis as { location?: { search?: string; hash?: string } }).location
    if (loc && `${loc.search ?? ''}${loc.hash ?? ''}`.includes('debug=1')) return true
  } catch {
    // Debug output is optional.
  }
  return false
}
