import { useEffect, useMemo, useRef, useState } from 'react'
import type { BootstrapState, PlayMode, SignalFrame } from '../../shared/types'
import { GameSession, type GameSnapshot } from '../../game/gameSession'
import { ReplayEngine } from '../../game/replayEngine'
import { JUDGE_SAMPLE_RECORDING, SAMPLE_RECORDING_LABEL } from '../../game/sampleRecording'
import { LEVELS, levelAt } from '../../game/levels'
import { CakeAudio } from './audio'
import { LiveSession } from './liveSession'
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
  const lastPulseRef = useRef({ pulse: 0.2, pulseRate: 72 })
  const lastPhaseRef = useRef(sessionRef.current.snapshot().phase)
  const lastOutRef = useRef(0)
  const chestHist = useRef<number[]>([])
  const pulseHist = useRef<number[]>([])

  const [boot, setBoot] = useState<BootstrapState | null>(null)
  const [snap, setSnap] = useState<GameSnapshot>(sessionRef.current.snapshot())
  const [mode, setMode] = useState<PlayMode | null>(null)
  const [apiKeyDraft, setApiKeyDraft] = useState('')
  const [status, setStatus] = useState('Waiting for consent.')
  const [error, setError] = useState<string | null>(null)
  const [muted, setMuted] = useState(false)
  const [chest, setChest] = useState<number[]>([])
  const [pulse, setPulse] = useState<number[]>([])
  const [showConsent, setShowConsent] = useState(true)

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
      runningRef.current = false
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
    lastPulseRef.current = { pulse: frame.pulse, pulseRate: frame.pulseRate || 72 }
    chestHist.current = [...chestHist.current, frame.chest].slice(-HISTORY)
    pulseHist.current = [...pulseHist.current, frame.pulse].slice(-HISTORY)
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

  const startSample = () => {
    runningRef.current = true
    sampleStartRef.current = performance.now()
    sceneRef.current.reset()
    const tick = () => {
      if (!runningRef.current || modeRef.current !== 'sample') return
      const elapsed = performance.now() - sampleStartRef.current
      const frame = replayRef.current.frameAt(elapsed)
      ingest(frame)
      if (elapsed < replayRef.current.durationMs + 400) {
        window.setTimeout(tick, 1000 / 30)
      }
    }
    tick()
  }

  const startLive = async () => {
    const key = await window.wishcake.getApiKey()
    if (!key) {
      setError('Live Webcam Mode needs a SmartSpectra API key. Enter one below, or play the sample recording.')
      return
    }
    setError(null)
    setStatus('Starting the on-device camera…')
    try {
      await liveRef.current.start(key, {
        onFrames: (frames) => {
          for (const frame of frames) ingest(frame)
        },
        onStatus: (hint) => setStatus(hint),
        onError: (message) => setError(message),
        onStream: (stream) => {
          if (videoRef.current) videoRef.current.srcObject = stream
        }
      })
      setStatus('Camera is live. Stay still, keep your chest in frame, and breathe.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start SmartSpectra.')
    }
  }

  const begin = async (nextMode: PlayMode) => {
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
    runningRef.current = true
    if (nextMode === 'sample') {
      setStatus(`${SAMPLE_RECORDING_LABEL}: resting breath, short puff, long blow, then a held smile.`)
      startSample()
    } else {
      await startLive()
    }
  }

  const toggleMute = async () => {
    const next = !muted
    setMuted(next)
    audioRef.current.setMuted(next)
    await window.wishcake.setMuted(next)
  }

  const replaySample = () => {
    sessionRef.current.retryLevel()
    sceneRef.current.reset()
    setSnap(sessionRef.current.snapshot())
    startSample()
  }

  const nextCake = () => {
    sessionRef.current.nextLevel()
    sceneRef.current.reset()
    setSnap(sessionRef.current.snapshot())
    if (modeRef.current === 'sample') startSample()
  }

  const retry = () => {
    sessionRef.current.retryLevel()
    sceneRef.current.reset()
    setSnap(sessionRef.current.snapshot())
    if (modeRef.current === 'sample') startSample()
  }

  const stats = snap.stats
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
        </div>
        {(status || error) && mode && !showConsent && (
          <div className="banner">{error ?? status}</div>
        )}

        {showConsent && (
          <div className="overlay">
            <div className="card">
              <h1>Before the candles light</h1>
              <p>
                Wishcake uses the Presage SmartSpectra SDK to read breathing, pulse, and facial
                landmarks from a camera. Processing stays on this device. Raw video is never uploaded
                and recordings are never stored. SDK telemetry is off: Wishcake sets
                <code> enableTelemetry: false</code>.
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
              </div>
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
