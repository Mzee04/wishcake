import { MetricType } from '@smartspectra/node-sdk/renderer'
import { SmartSpectraSDK } from '@smartspectra/node-sdk/renderer'
import { decodeMetrics } from '@smartspectra/node-sdk/messages'
import type { SignalFrame } from '../../shared/types'
import { MetricsAdapter } from '../../game/metricsAdapter'
import {
  CAMERA_SETTLE_MS,
  openCamera,
  restoreContinuousCamera,
  stopStream
} from './cameraControls'

export interface LiveSessionHandlers {
  onFrames: (frames: SignalFrame[]) => void
  onStatus: (code: number, hint: string) => void
  onError: (message: string) => void
  onStream: (stream: MediaStream) => void
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export class LiveSession {
  private sdk: SmartSpectraSDK | null = null
  private stream: MediaStream | null = null
  private adapter = new MetricsAdapter()
  /** Incremented on every start/stop so a start that was superseded cleans up after itself. */
  private generation = 0

  async start(apiKey: string, handlers: LiveSessionHandlers): Promise<void> {
    await this.stop()
    const gen = ++this.generation
    this.adapter.reset()

    // Own the camera (as Twenty does) so a manual exposure lock left by an
    // earlier SmartSpectra session can be undone before processing starts.
    const stream = await openCamera((c) => navigator.mediaDevices.getUserMedia(c))
    if (gen !== this.generation) {
      stopStream(stream)
      return
    }
    this.stream = stream
    handlers.onStream(stream)
    await restoreContinuousCamera(stream.getVideoTracks()[0])
    await wait(CAMERA_SETTLE_MS)
    if (gen !== this.generation) {
      await this.releaseStream(stream)
      return
    }

    const sdk = new SmartSpectraSDK({
      apiKey,
      enableTelemetry: false,
      requestedMetrics: [
        MetricType.CHEST_BREATHING,
        MetricType.PULSE_RATE,
        MetricType.ARTERIAL_PRESSURE_TRACE,
        MetricType.FACE_LANDMARKS
      ]
    })
    this.sdk = sdk

    sdk.on('validationStatus', (code, _ts, hint) => {
      handlers.onStatus(code, hint ?? '')
    })
    sdk.on('metrics', (buf, timestampUs) => {
      const metrics = decodeMetrics(buf)
      const frames = this.adapter.ingest(metrics, timestampUs)
      if (frames.length > 0) handlers.onFrames(frames)
    })
    sdk.on('error', (_code, message) => {
      handlers.onError(message)
    })

    try {
      sdk.useMediaStream(stream)
      await sdk.start()
    } catch (err) {
      if (gen === this.generation) await this.stop()
      throw err
    }
    if (gen !== this.generation) {
      // stop() already ran for this generation's replacement; make sure this SDK is gone.
      try {
        await sdk.stop()
      } catch {
        // already stopped
      }
      try {
        sdk.destroy()
      } catch {
        // already destroyed
      }
    }
  }

  private async releaseStream(stream: MediaStream): Promise<void> {
    await restoreContinuousCamera(stream.getVideoTracks()[0])
    stopStream(stream)
    if (this.stream === stream) this.stream = null
  }

  async stop(): Promise<void> {
    this.generation += 1
    const sdk = this.sdk
    const stream = this.stream
    this.sdk = null
    // Restore automatic camera controls before the SDK and the camera go away.
    if (stream) await restoreContinuousCamera(stream.getVideoTracks()[0])
    if (sdk) {
      try {
        await sdk.stop()
      } catch {
        // Session may already be idle.
      }
      try {
        sdk.destroy()
      } catch {
        // already destroyed
      }
    }
    // The SDK never stops a host-supplied stream, so Wishcake releases it.
    if (stream) {
      stopStream(stream)
      if (this.stream === stream) this.stream = null
    }
  }
}
