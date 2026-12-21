import { MetricType } from '@smartspectra/node-sdk/renderer'
import { SmartSpectraSDK } from '@smartspectra/node-sdk/renderer'
import { decodeMetrics } from '@smartspectra/node-sdk/messages'
import type { SignalFrame } from '../../shared/types'
import { MetricsAdapter } from '../../game/metricsAdapter'

export interface LiveSessionHandlers {
  onFrames: (frames: SignalFrame[]) => void
  onStatus: (hint: string) => void
  onError: (message: string) => void
  onStream: (stream: MediaStream) => void
}

export class LiveSession {
  private sdk: SmartSpectraSDK | null = null
  private adapter = new MetricsAdapter()

  async start(apiKey: string, handlers: LiveSessionHandlers): Promise<void> {
    await this.stop()
    this.adapter.reset()
    const sdk = new SmartSpectraSDK({
      apiKey,
      enableTelemetry: false,
      requestedMetrics: [
        MetricType.CHEST_BREATHING,
        MetricType.ABDOMEN_BREATHING,
        MetricType.BREATHING_RATE,
        MetricType.PULSE_RATE,
        MetricType.ARTERIAL_PRESSURE_TRACE,
        MetricType.FACE_LANDMARKS
      ]
    })
    this.sdk = sdk

    sdk.on('streamAvailable', (stream) => handlers.onStream(stream))
    sdk.on('validationStatus', (_code, _ts, hint) => {
      if (hint) handlers.onStatus(hint)
    })
    sdk.on('metrics', (buf, timestampUs) => {
      const metrics = decodeMetrics(buf)
      const frames = this.adapter.ingest(metrics, timestampUs)
      if (frames.length > 0) handlers.onFrames(frames)
    })
    sdk.on('error', (_code, message) => {
      handlers.onError(message)
    })

    await sdk.start()
  }

  async stop(): Promise<void> {
    if (!this.sdk) return
    try {
      await this.sdk.stop()
    } catch {
      // Session may already be idle.
    }
    this.sdk.destroy()
    this.sdk = null
  }
}
