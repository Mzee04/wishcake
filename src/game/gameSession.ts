import type { GamePhase, PlayMode, RoundStats, SignalFrame } from '../shared/types'
import { BlowDetector, type BlowDetectorState } from './blowDetector'
import { SmileDetector, type SmileDetectorState } from './smileDetector'
import { LEVELS, levelAt } from './levels'

export interface CandleState {
  lit: boolean
  extinguish: number
}

export interface GameSnapshot {
  phase: GamePhase
  mode: PlayMode | null
  levelIndex: number
  candles: CandleState[]
  blow: BlowDetectorState
  smile: SmileDetectorState
  stats: RoundStats | null
  hint: string
  breathCount: number
  candlesThisBreath: number
}

export class GameSession {
  readonly blow = new BlowDetector()
  readonly smile = new SmileDetector()
  private phase: GamePhase = 'consent'
  private mode: PlayMode | null = null
  private levelIndex = 0
  private candles: CandleState[] = []
  private candlesClearedPerBreath: number[] = []
  private candlesThisBreath = 0
  private breathCount = 0
  /** Deliberate breaths recorded this round (ended, or still held when the last candle went out). */
  private breathDurationsMs: number[] = []
  private breathSteadiness: number[] = []
  /** True while a deliberate breath is in progress and not yet recorded. */
  private breathOpen = false
  /** Level 1: when the current deliberate blow was confirmed. */
  private levelOneConfirmedAtMs: number | null = null
  /** Candles already out when the current deliberate breath was confirmed. */
  private outAtBreathStart = 0
  private stats: RoundStats | null = null
  private hint = 'Read the consent note to begin.'

  constructor() {
    this.resetCandles()
  }

  snapshot(): GameSnapshot {
    return {
      phase: this.phase,
      mode: this.mode,
      levelIndex: this.levelIndex,
      candles: this.candles.map((c) => ({ ...c })),
      blow: this.blow.getState(),
      smile: this.smile.getState(),
      stats: this.stats,
      hint: this.hint,
      breathCount: this.breathCount,
      candlesThisBreath: this.candlesThisBreath
    }
  }

  acceptConsent(mode: PlayMode): void {
    if (this.phase !== 'consent') return
    this.mode = mode
    this.phase = 'calibration'
    this.blow.reset()
    this.smile.reset()
    this.hint =
      mode === 'sample'
        ? 'Sample Recording (Replay) is playing. Watch the resting breaths, then the candles.'
        : 'Sit still and breathe normally while Wishcake learns your resting chest trace.'
    if (mode === 'sample') {
      this.blow.primeCalibration({
        baseline: 0,
        restingAmplitude: 2,
        restingDropVelocity: 1.7,
        exhaleSign: -1
      })
      this.phase = 'blowing'
      this.hint = 'Short puff first — flames should lean and recover. Then blow long and steady.'
    }
  }

  ingest(frame: SignalFrame): GameSnapshot {
    if (this.phase === 'consent' || this.phase === 'wishGranted' || this.phase === 'challengeFailed') {
      return this.snapshot()
    }

    const blow = this.blow.update(frame.tMs, frame.chest)

    if (this.phase === 'calibration') {
      if (!blow.calibrated) {
        return this.snapshot()
      }
      this.phase = 'blowing'
      this.hint = 'Blow toward the cake: a short puff dips the flames, a long breath puts candles out.'
      // A blow held through calibration is confirmed on this same frame
      // (blowStarted). Fall through so that breath is counted; otherwise the
      // result card showed 0.0s exhale and 0 candles cleared.
    }

    if (this.phase === 'blowing') {
      this.applyBlow(blow)
      if (blow.isPuff || blow.puffStarted) {
        this.hint = 'Short puff — flames dip and recover. Now take a long, steady breath out.'
      } else if (blow.isDeliberate) {
        this.hint = 'Hold the blow. Candles go out one by one while the breath stays deep and steady.'
      }
      if (this.candles.every((c) => !c.lit)) {
        // The round usually ends while the final breath is still held, so that
        // breath never fires blowEnded. Record it here with its live steadiness.
        // Keep the final breath open until it actually ends, so exhale time
        // covers the whole held breath rather than the moment the last candle went out.
        this.hint = 'Every candle is out. Hold a real smile to make a wish.'
        this.phase = 'smile'
        this.smile.reset()
      } else if (levelAt(this.levelIndex).oneBreath && blow.blowEnded && this.candles.some((c) => c.lit)) {
        this.phase = 'challengeFailed'
        this.hint = 'The breath ended before every candle went out. Try the One Breath Challenge again.'
      }
      return this.snapshot()
    }

    if (this.phase === 'smile') {
      if (blow.blowEnded && this.breathOpen) {
        this.recordBreath(blow.lastBlowDurationMs, blow.lastBlowSteadiness)
      }
      const smile = this.smile.update(frame.tMs, frame.landmarks)
      if (smile.justGranted || smile.held) {
        this.phase = 'wishGranted'
        this.stats = this.buildStats()
        this.hint = 'Wish granted.'
      } else if (smile.briefGrin) {
        this.hint = 'That grin was too brief — hold the smile until the wish lands.'
      } else {
        this.hint = 'Hold a genuine smile. Wishcake reads mouth-corner lift and width from facial landmarks.'
      }
    }

    return this.snapshot()
  }

  /**
   * Safety fallback: grant the wish from the keyboard (Space) while the round
   * waits for a held smile, so a player is never stuck if lighting or framing
   * hides the facial landmarks. Does nothing outside the smile phase.
   */
  grantWishFallback(): boolean {
    if (this.phase !== 'smile') return false
    this.phase = 'wishGranted'
    this.stats = this.buildStats()
    this.hint = 'Wish granted.'
    return true
  }

  nextLevel(): void {
    if (this.phase !== 'wishGranted') return
    this.levelIndex = Math.min(this.levelIndex + 1, LEVELS.length - 1)
    this.restartLevel(this.phase === 'wishGranted')
  }

  retryLevel(): void {
    this.restartLevel(true)
  }

  private restartLevel(keepMode: boolean): void {
    this.resetCandles()
    this.candlesClearedPerBreath = []
    this.candlesThisBreath = 0
    this.breathCount = 0
    this.breathDurationsMs = []
    this.breathSteadiness = []
    this.breathOpen = false
    this.stats = null
    this.smile.reset()
    this.blow.reset()
    if (!keepMode || !this.mode) {
      this.phase = 'consent'
      return
    }
    if (this.mode === 'sample') {
      this.blow.primeCalibration({
        baseline: 0,
        restingAmplitude: 2,
        restingDropVelocity: 1.7,
        exhaleSign: -1
      })
      this.phase = 'blowing'
      this.hint = 'Sample Recording (Replay) restarted. Blow sequence is deterministic.'
    } else {
      this.phase = 'calibration'
      this.hint = 'Sit still and breathe normally while Wishcake learns your resting chest trace.'
    }
  }

  private levelOneFinishPending(blow: BlowDetectorState): boolean {
    if (this.levelIndex !== 0 || this.levelOneConfirmedAtMs === null) return false
    if (blow.isDeliberate) return false
    const since = blow.tMs - this.levelOneConfirmedAtMs
    // The breath can end a frame or two after a late confirmation. Finish the
    // level-1 candles during that short recovery instead of leaving them lit.
    return since >= 0 && since <= 360 && blow.phase !== 'candidate' && blow.phase !== 'puff'
  }

  private applyBlow(blow: BlowDetectorState): void {
    if (blow.blowStarted) {
      this.breathCount += 1
      this.candlesThisBreath = 0
      this.breathOpen = true
    }
    if (blow.blowStarted) {
      this.levelOneConfirmedAtMs = blow.tMs ?? null
      this.outAtBreathStart = this.candles.filter((c) => !c.lit).length
    }
    if (blow.isDeliberate || this.levelOneFinishPending(blow)) {
      const level = levelAt(this.levelIndex)
      // The first candle goes out as soon as a deliberate blow is confirmed, so
      // the player sees the blow register; the rest follow by blow energy.
      // Blow energy restarts at 0 for every breath, so count from the candles
      // that were already out when this breath began. Otherwise a second breath
      // on the 5/7/10-candle cakes put nothing out until it beat the first one.
      // The One Breath Challenge stays on this breath's energy alone.
      const outBefore = level.oneBreath ? 0 : this.outAtBreathStart
      let targetOut = Math.min(
        level.candles,
        outBefore + Math.max(1, Math.floor(blow.blowEnergy / level.energyPerCandle))
      )
      if (this.levelIndex === 0) {
        // Level 1 is the judge's first cake: once a deliberate blow is confirmed,
        // the other two candles follow quickly while the blow is still held, so a
        // normal 1.2–2 s birthday blow clears all three.
        const held = blow.deliberateMs
        const heldForLevel = this.levelOneConfirmedAtMs === null ? held : Math.max(held, blow.tMs - this.levelOneConfirmedAtMs)
        const byTime = heldForLevel >= 180 ? 3 : heldForLevel >= 80 ? 2 : 1
        targetOut = Math.min(level.candles, Math.max(targetOut, byTime))
      }
      let currentlyOut = this.candles.filter((c) => !c.lit).length
      while (currentlyOut < targetOut) {
        const candle = this.candles[currentlyOut]
        if (candle) {
          candle.lit = false
          candle.extinguish = 1
          this.candlesThisBreath += 1
        }
        currentlyOut += 1
      }
    }
    if (blow.blowEnded && this.breathOpen) {
      this.recordBreath(blow.lastBlowDurationMs, blow.lastBlowSteadiness)
    }
  }

  private recordBreath(durationMs: number, steadiness: number): void {
    this.candlesClearedPerBreath.push(this.candlesThisBreath)
    this.breathDurationsMs.push(Math.max(0, durationMs))
    this.breathSteadiness.push(Math.min(1, Math.max(0, steadiness)))
    this.breathOpen = false
  }

  private resetCandles(): void {
    this.outAtBreathStart = 0
    const count = levelAt(this.levelIndex).candles
    this.candles = Array.from({ length: count }, () => ({ lit: true, extinguish: 0 }))
  }

  private buildStats(): RoundStats {
    if (this.breathOpen) {
      const blow = this.blow.getState()
      this.recordBreath(
        Math.max(blow.blowDurationMs, blow.eventDurationMs, blow.lastBlowDurationMs),
        blow.blowSteadiness
      )
    }
    const level = levelAt(this.levelIndex)
    // Exhale time is the total across every deliberate breath in the round.
    const exhaleDurationMs = this.breathDurationsMs.reduce((sum, d) => sum + d, 0)
    // Duration-weighted steadiness across those breaths.
    let steadiness = 1
    if (this.breathSteadiness.length > 0) {
      const weights = this.breathDurationsMs.map((d) => Math.max(d, 1))
      const totalWeight = weights.reduce((sum, w) => sum + w, 0)
      steadiness =
        this.breathSteadiness.reduce((sum, v, i) => sum + v * (weights[i] ?? 1), 0) / totalWeight
    }
    return {
      exhaleDurationMs,
      candlesClearedPerBreath: [...this.candlesClearedPerBreath],
      steadiness,
      candlesTotal: level.candles,
      levelName: level.name
    }
  }
}
