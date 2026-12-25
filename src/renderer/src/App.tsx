import { useEffect, useMemo, useRef, useState } from 'react'
import type { BootstrapState, PlayMode, SignalFrame } from '../../shared/types'
import { GameSession, type GameSnapshot } from '../../game/gameSession'
import { ReplayEngine } from '../../game/replayEngine'
import { JUDGE_SAMPLE_RECORDING, SAMPLE_RECORDING_LABEL } from '../../game/sampleRecording'
import { LEVELS, levelAt } from '../../game/levels'
import { CakeAudio } from './audio'
import { LiveSession } from './liveSession'
import { cameraStatusText } from './cameraStatus'
import { CakeScene } from './scene'
import { SignalRibbon } from './SignalRibbon'

const HISTORY = 180

export function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const sessionRef = useRef(new GameSession())
  const sceneRef = useRef(new CakeScene())
  const audioRef = useRef(new CakeAudio())
  const liveRef = useRef(new LiveSession())
  const replayRef = useRef(new ReplayEngine(JUDGE_SAMPLE_RECORDING))
  const modeRef = useRef<PlayMode | null>(null)
  const runningRef = useRef(false)
  const sampleStartRef = useRef(0)
  /** Incremented whenever playback (re)starts or stops; stale loops see a new id and exit. */
  const playbackIdRef = useRef(0)
  const liveGenRef = useRef(0)
  const sampleTimerRef = useRef<number | null>(null)
  const lastPulseRef = useRef({ pulse: 0.2, pulseRate: 72 })
  const lastPhaseRef = useRef(sessionRef.current.snapshot().phase)
  const lastOutRef = useRef(0)
  const chestHist = useRef<number[]>([])
  const pulseHist = useRef<number[]>([])
  /** Live pulse diagnostics for ?debug=1: samples seen and their spread. */
  const pulseStatsRef = useRef({ count: 0, span: 0 })
  /** Live smile diagnostics for ?debug=1: landmark count and latest smile score. */
  const landmarkCountRef = useRef(0)

  const [boot, setBoot] = useState<BootstrapState | null>(null)
  const [snap, setSnap] = useState<GameSnapshot>(sessionRef.current.snapshot())
  const [mode, setMode] = useState<PlayMode | null>(null)
  const [apiKeyDraft, setApiKeyDraft] = useState('')
  const [status, setStatus] = useState('Waiting for consent.')
  const [validationCode, setValidationCode] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [muted, setMuted] = useState(false)
  const [chest, setChest] = useState<number[]>([])
  const [pulse, setPulse] = useState<number[]>([])
  const [showConsent, setShowConsent] = useState(true)
  const [sampleEnded, setSampleEnded] = useState(false)
  const [keyNote, setKeyNote] = useState<string | null>(null)
  /** True after ~6 s waiting for a held smile: offer Space as a fallback. */
  const [smileFallback, setSmileFallback] = useState(false)
  const debug = useMemo(() => {
    const q = window.location.search + window.location.hash
    return q.includes('debug=1')
  }, [])

  const level = levelAt(snap.levelIndex)
  const modeLabel = mode === 'sample' ? SAMPLE_RECORDING_LABEL : mode === 'live' ? 'Live Webcam' : 'Idle'

  useEffect(() => {
    void window.wishcake.getBootstrap().then((state) => {
      setBoot(state)
      setMuted(state.muted)
      audioRef.current.setMuted(state.muted)
      setShowConsent(true)
    })
    return () => {
      playbackIdRef.current += 1
      runningRef.current = false
      if (sampleTimerRef.current !== null) window.clearTimeout(sampleTimerRef.current)
      void liveRef.current.stop()
      audioRef.current.dispose()
    }
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0
    const draw = (now: number) => {
      const parent = canvas.parentElement
      const width = parent?.clientWidth ?? 1280
      const height = parent?.clientHeight ?? 720
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      const current = sessionRef.current.snapshot()
      sceneRef.current.draw(
        ctx,
        width,
        height,
        current,
        now,
        lastPulseRef.current.pulse,
        lastPulseRef.current.pulseRate
      )
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])

  const ingest = (frame: SignalFrame) => {
    if (frame.landmarks) landmarkCountRef.current = frame.landmarks.length
    lastPulseRef.current = { pulse: frame.pulse, pulseRate: frame.pulseRate || 72 }
    chestHist.current = [...chestHist.current, frame.chest].slice(-HISTORY)
    // Live packets can carry several pulse-trace samples; draw all of them.
    const pulseAdds = frame.pulseSamples && frame.pulseSamples.length > 0 ? frame.pulseSamples : [frame.pulse]
    pulseHist.current = [...pulseHist.current, ...pulseAdds].slice(-HISTORY)
    if (frame.pulseSamples) pulseStatsRef.current.count += frame.pulseSamples.length
    if (pulseHist.current.length > 1) {
      pulseStatsRef.current.span = Math.max(...pulseHist.current) - Math.min(...pulseHist.current)
    }
    const next = sessionRef.current.ingest(frame)
    setSnap(next)
    setChest(chestHist.current)
    setPulse(pulseHist.current)
    const lit = next.candles.filter((c) => c.lit).length
    const out = next.candles.length - lit
    audioRef.current.setBlow(next.blow.blowStrength, lit)
    if (next.blow.puffStarted) audioRef.current.whoosh()
    if (out > lastOutRef.current) audioRef.current.extinguish()
    lastOutRef.current = out
    if (next.phase === 'wishGranted' && lastPhaseRef.current !== 'wishGranted') {
      audioRef.current.chime()
    }
    lastPhaseRef.current = next.phase
  }

  /** Cancel any running sample playback loop. */
  const cancelSampleLoop = () => {
    playbackIdRef.current += 1
    runningRef.current = false
    if (sampleTimerRef.current !== null) {
      window.clearTimeout(sampleTimerRef.current)
      sampleTimerRef.current = null
    }
  }

  /** Stop the live SmartSpectra session and release the camera preview. */
  const stopLive = async () => {
    liveGenRef.current += 1
    await liveRef.current.stop()
    if (videoRef.current) videoRef.current.srcObject = null
  }

  const startSample = () => {
    cancelSampleLoop()
    const playbackId = playbackIdRef.current
    runningRef.current = true
    setSampleEnded(false)
    sampleStartRef.current = performance.now()
    sceneRef.current.reset()
    const tick = () => {
      if (playbackId !== playbackIdRef.current || !runningRef.current || modeRef.current !== 'sample') {
        return
      }
      const elapsed = performance.now() - sampleStartRef.current
      const frame = replayRef.current.frameAt(elapsed)
      ingest(frame)
      if (elapsed < replayRef.current.durationMs + 400) {
        sampleTimerRef.current = window.setTimeout(tick, 1000 / 30)
      } else {
        sampleTimerRef.current = null
        setSampleEnded(true)
      }
    }
    tick()
  }

  const startLive = async () => {
    const liveGen = ++liveGenRef.current
    const key = await window.wishcake.getApiKey()
    if (liveGen !== liveGenRef.current || modeRef.current !== 'live') return
    if (!key) {
      setError('Live Webcam Mode needs a SmartSpectra API key. Enter one below, or play the sample recording.')
      return
    }
    setError(null)
    setStatus('Starting the on-device camera…')
    try {
      await liveRef.current.start(key, {
        onFrames: (frames) => {
          // Drop frames from a session that was stopped or replaced (e.g. switched to sample).
          if (liveGen !== liveGenRef.current || modeRef.current !== 'live') return
          for (const frame of frames) ingest(frame)
        },
        onStatus: (code, hint) => {
          if (liveGen === liveGenRef.current && modeRef.current === 'live') {
            setStatus(cameraStatusText(code, hint))
            setValidationCode(code)
          }
        },
        onError: (message) => {
          if (liveGen === liveGenRef.current && modeRef.current === 'live') setError(message)
        },
        onStream: (stream) => {
          if (liveGen !== liveGenRef.current || modeRef.current !== 'live') {
            for (const track of stream.getTracks()) track.stop()
            return
          }
          if (videoRef.current) videoRef.current.srcObject = stream
        }
      })
      if (liveGen !== liveGenRef.current || modeRef.current !== 'live') {
        // The user switched away while the camera was starting.
        await liveRef.current.stop()
        return
      }
      setStatus('Camera is live. Stay still, keep your chest in frame, and breathe.')
    } catch (err) {
      if (liveGen === liveGenRef.current && modeRef.current === 'live') {
        setError(err instanceof Error ? err.message : 'Could not start SmartSpectra.')
      }
    }
  }

  const begin = async (nextMode: PlayMode) => {
    // Cancel any previous playback loop and always release the camera before a new mode starts.
    cancelSampleLoop()
    await stopLive()
    setError(null)
    await audioRef.current.unlock()
    await window.wishcake.setConsented(true)
    if (apiKeyDraft.trim()) await window.wishcake.saveApiKey(apiKeyDraft.trim())
    sessionRef.current = new GameSession()
    sceneRef.current.reset()
    lastOutRef.current = 0
    lastPhaseRef.current = 'calibration'
    chestHist.current = []
    pulseHist.current = []
    sessionRef.current.acceptConsent(nextMode)
    modeRef.current = nextMode
    setMode(nextMode)
    setShowConsent(false)
    setSnap(sessionRef.current.snapshot())
    if (nextMode === 'sample') {
      setStatus(`${SAMPLE_RECORDING_LABEL}: resting breath, short puff, long blow, then a held smile.`)
      startSample()
    } else {
      await startLive()
    }
  }

  useEffect(() => {
    if (snap.phase !== 'smile') {
      setSmileFallback(false)
      return
    }
    const id = window.setTimeout(() => setSmileFallback(true), 6000)
    return () => window.clearTimeout(id)
  }, [snap.phase])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Space' && event.key !== ' ') return
      if (event.repeat || showConsent) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'BUTTON' || target.tagName === 'INPUT')) return
      if (!sessionRef.current.grantWishFallback()) return
      event.preventDefault()
      const next = sessionRef.current.snapshot()
      setSnap(next)
      if (lastPhaseRef.current !== 'wishGranted') audioRef.current.chime()
      lastPhaseRef.current = next.phase
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showConsent])

  const toggleMute = async () => {
    const next = !muted
    setMuted(next)
    audioRef.current.setMuted(next)
    await window.wishcake.setMuted(next)
  }

  const replaySample = () => {
    cancelSampleLoop()
    sessionRef.current.retryLevel()
    sceneRef.current.reset()
    setSnap(sessionRef.current.snapshot())
    startSample()
  }

  const nextCake = () => {
    if (sessionRef.current.snapshot().phase !== 'wishGranted') return
    cancelSampleLoop()
    sessionRef.current.nextLevel()
    sceneRef.current.reset()
    setSnap(sessionRef.current.snapshot())
    if (modeRef.current === 'sample') startSample()
  }

  const retry = () => {
    cancelSampleLoop()
    sessionRef.current.retryLevel()
    sceneRef.current.reset()
    setSnap(sessionRef.current.snapshot())
    if (modeRef.current === 'sample') {
      startSample()
      return
    }
    if (modeRef.current === 'live') {
      // Restart SmartSpectra itself, so Retry recovers a session that errored,
      // stalled, or lost the camera, and starts a fresh resting calibration.
      chestHist.current = []
      pulseHist.current = []
      pulseStatsRef.current = { count: 0, span: 0 }
      setChest([])
      setPulse([])
      lastOutRef.current = 0
      lastPhaseRef.current = 'calibration'
      void startLive()
    }
  }

  /**
   * Stop camera: release the webcam and stop SmartSpectra, then go back to the
   * consent / start screen so the player can pick a mode again.
   */
  const stopCamera = async () => {
    cancelSampleLoop()
    modeRef.current = null
    await stopLive()
    audioRef.current.setBlow(0, 0)
    sessionRef.current = new GameSession()
    sceneRef.current.reset()
    lastOutRef.current = 0
    lastPhaseRef.current = 'calibration'
    chestHist.current = []
    pulseHist.current = []
    pulseStatsRef.current = { count: 0, span: 0 }
    setChest([])
    setPulse([])
    setMode(null)
    setError(null)
    setValidationCode(null)
    setSampleEnded(false)
    setStatus('Camera stopped. Choose Live Webcam Mode or Play Sample Recording.')
    setSnap(sessionRef.current.snapshot())
    setShowConsent(true)
  }

  const clearKey = async () => {
    await window.wishcake.clearApiKey()
    setApiKeyDraft('')
    const state = await window.wishcake.getBootstrap()
    setBoot(state)
    setKeyNote(
      state.envApiKeyPresent
        ? 'Saved API key cleared. SMARTSPECTRA_API_KEY is still set in the environment.'
        : 'Saved API key cleared from this computer.'
    )
  }

  const stats = snap.stats
  const litCount = snap.candles.filter((c) => c.lit).length
  const roundOver = snap.phase === 'wishGranted' || snap.phase === 'challengeFailed'
  const sampleStuck = mode === 'sample' && sampleEnded && !roundOver && litCount > 0
  const showRetry =
    Boolean(mode) &&
    !showConsent &&
    snap.phase !== 'wishGranted' &&
    snap.phase !== 'challengeFailed'
  const keyReady = Boolean(boot?.envApiKeyPresent || boot?.storedApiKeyPresent || apiKeyDraft.trim())

  const wishLine = useMemo(() => {
    if (!stats) return ''
    const perBreath = stats.candlesClearedPerBreath.join(', ') || '—'
    return `${stats.levelName}: ${stats.candlesTotal} candles`
      + ` · exhale ${(stats.exhaleDurationMs / 1000).toFixed(1)}s`
      + ` · candles per breath ${perBreath}`
      + ` · steadiness ${(stats.steadiness * 100).toFixed(0)}%`
  }, [stats])

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <strong>Wishcake</strong>
          <span>Blow out the candles with one real breath.</span>
        </div>
        <div className="top-actions">
          <span className={`chip ${mode === 'sample' ? 'active' : ''}`}>{modeLabel}</span>
          <button className="ghost" onClick={() => void toggleMute()}>
            {muted ? 'Unmute' : 'Mute'}
          </button>
          {showRetry && (
            <button className="ghost" onClick={retry}>
              {mode === 'sample' ? 'Replay sample' : 'Retry'}
            </button>
          )}
          {mode === 'live' && (
            <button className="ghost" onClick={() => void stopCamera()}>
              Stop camera
            </button>
          )}
          <button className="ghost" onClick={() => setShowConsent(true)}>
            Consent
          </button>
        </div>
      </header>

      <main className="stage">
        <canvas ref={canvasRef} className="scene" />
        {mode === 'live' && (
          <div className="preview">
            <video ref={videoRef} autoPlay muted playsInline />
            <span>On-device preview · never uploaded</span>
          </div>
        )}
        <div className="hud">
          <h2>{level.name}</h2>
          <p>{snap.hint}</p>
          {snap.phase === 'smile' && smileFallback && (
            <p className="smile-fallback">Press Space to make a wish</p>
          )}
        </div>
        {(status || error) && mode && !showConsent && (
          <div
            className={`status-line${error ? ' error' : ''}`}
            role="status"
            aria-live="polite"
          >
            {error ?? status}
          </div>
        )}

        {sampleStuck && (
          <div className="overlay">
            <div className="card">
              <h1>Candles still lit</h1>
              <p>
                The sample recording ended with {litCount} of {snap.candles.length} candles still
                lit. Replay it to try this cake again.
              </p>
              <button className="primary" onClick={retry}>
                Replay sample
              </button>
            </div>
          </div>
        )}

        {debug && mode === 'live' && (
          <div className="debug-readout">
            debug · resting amplitude {snap.blow.restingAmplitude.toFixed(4)} · resting drop vel{' '}
            {snap.blow.restingDropVelocity.toFixed(4)} · chest {snap.blow.chest.toFixed(4)} · depth{' '}
            {snap.blow.depth.toFixed(2)} · calibrated {String(snap.blow.calibrated)} · phase{' '}
            {snap.blow.phase} · exhale sign {snap.blow.exhaleSign} · strength{' '}
            {snap.blow.blowStrength.toFixed(2)} · validation {validationCode ?? '—'} · pulse samples{' '}
            {pulseStatsRef.current.count} · pulse span {pulseStatsRef.current.span.toFixed(4)} · landmarks{' '}
            {landmarkCountRef.current} · smile score{' '}
            {snap.smile.features ? snap.smile.features.score.toFixed(2) : '—'}
          </div>
        )}

        {showConsent && (
          <div className="overlay">
            <div className="card">
              <h1>Before the candles light</h1>
              <p>
                Wishcake uses the Presage SmartSpectra SDK to read breathing, pulse, and facial
                landmarks from a camera. SmartSpectra computes these signals on this device. To
                start Live Webcam Mode, the SDK contacts Presage over the internet to validate your
                API key and subscription. Raw video is never uploaded, and Wishcake never stores
                recordings. SDK telemetry is off: Wishcake sets
                <code> enableTelemetry: false</code>, so the SDK sends no session summaries or
                device-readiness reports.
              </p>
              <p>
                During a live session, Presage&apos;s SDK automatically sends a few measured vitals,
                such as pulse rate, breathing rate, and HRV, to Presage, which forwards them to an
                AI model for a short &quot;vitals check-in&quot; (about 15 seconds in, then every 60
                seconds). This happens even with <code>enableTelemetry: false</code>, which only
                turns off the SDK&apos;s telemetry. Wishcake never requests, displays, or stores
                those replies, and no video frames or face images are uploaded.
              </p>
              <ul>
                <li>Chest / breathing trace moves the candle flames continuously.</li>
                <li>Pulse waveform adds a small heartbeat flicker.</li>
                <li>A held smile is measured from mouth-corner landmarks, not blink or talking flags.</li>
                <li>Live Webcam Mode needs a SmartSpectra API key, kept only on this computer.</li>
                <li>Play Sample Recording works immediately with no camera and no API key.</li>
              </ul>
              <div className="key-row">
                <input
                  type="password"
                  placeholder={
                    boot?.envApiKeyPresent
                      ? 'SMARTSPECTRA_API_KEY is set in the environment'
                      : 'Optional SmartSpectra API key for Live Webcam Mode'
                  }
                  value={apiKeyDraft}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                />
                {(boot?.storedApiKeyPresent || boot?.envApiKeyPresent) && (
                  <button className="ghost" onClick={() => void clearKey()}>
                    Clear API key
                  </button>
                )}
              </div>
              {keyNote && <p className="key-note">{keyNote}</p>}
              {mode !== null && (
                <div className="footer-actions consent-close">
                  <button className="ghost" onClick={() => setShowConsent(false)}>
                    Close
                  </button>
                  {mode === 'live' && (
                    <button className="ghost" onClick={() => void stopCamera()}>
                      Stop camera
                    </button>
                  )}
                </div>
              )}
              <div className="choices">
                <button className="choice" onClick={() => void begin('live')} disabled={!keyReady}>
                  <strong>Live Webcam Mode</strong>
                  <span>
                    {keyReady
                      ? 'Uses your camera locally. Keep your face and chest in frame.'
                      : 'Add an API key above, or set SMARTSPECTRA_API_KEY, to enable the camera.'}
                  </span>
                </button>
                <button className="choice" onClick={() => void begin('sample')}>
                  <strong>Play Sample Recording</strong>
                  <span>
                    Labelled {SAMPLE_RECORDING_LABEL}. Deterministic traces for judges: puff, long
                    blow, then a held smile. No camera, no API key.
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {snap.phase === 'wishGranted' && !showConsent && (
          <div className="overlay">
            <div className="card">
              <h1>Make a wish</h1>
              <p>{wishLine}</p>
              <div className="stats">
                <div className="stat">
                  <b>{((stats?.exhaleDurationMs ?? 0) / 1000).toFixed(1)}s</b>
                  exhale
                </div>
                <div className="stat">
                  <b>{stats?.candlesClearedPerBreath.reduce((a, b) => a + b, 0) ?? 0}</b>
                  candles cleared
                </div>
                <div className="stat">
                  <b>{Math.round((stats?.steadiness ?? 0) * 100)}%</b>
                  steadiness
                </div>
              </div>
              <div className="footer-actions">
                {snap.levelIndex < LEVELS.length - 1 ? (
                  <button className="primary" onClick={nextCake}>
                    Next cake
                  </button>
                ) : (
                  <button className="primary" onClick={retry}>
                    Play again
                  </button>
                )}
                {mode === 'sample' && (
                  <button className="ghost" onClick={replaySample}>
                    Replay sample
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {snap.phase === 'challengeFailed' && !showConsent && (
          <div className="overlay">
            <div className="card">
              <h1>One breath only</h1>
              <p>{snap.hint}</p>
              <button className="primary" onClick={retry}>
                Try again
              </button>
            </div>
          </div>
        )}
      </main>

      <footer className="ribbon">
        <SignalRibbon
          chest={chest}
          pulse={pulse}
          blowStrength={snap.blow.blowStrength}
          modeLabel={modeLabel}
        />
      </footer>
    </div>
  )
}
