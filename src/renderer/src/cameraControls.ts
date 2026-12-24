/**
 * Camera ownership for Live Webcam, ported from Twenty (the first Presage app).
 *
 * The SmartSpectra renderer SDK locks exposure, white balance and focus to
 * manual once processing is running, and it does not put them back
 * (Presage SmartSpectra issue 19). A lock left behind by an earlier session can
 * leave the next session with a dark, badly exposed picture and a poor chest
 * and pulse signal. Wishcake opens the camera itself, puts those controls back
 * to continuous before handing the stream to the SDK, gives the camera a moment
 * to settle, and restores them again before releasing the camera.
 *
 * On a Mac, applyConstraints for exposureMode can reject. Each control is
 * applied on its own and nothing here throws because of a camera control.
 */

export const CONTINUOUS_KEYS = ['exposureMode', 'whiteBalanceMode', 'focusMode'] as const

/** Same picture settings the SDK uses by default: 1280x720 at 30 fps, front camera. */
export const PREFERRED_CONSTRAINTS: MediaStreamConstraints = {
  audio: false,
  video: {
    facingMode: 'user',
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 30 }
  }
}

export const FALLBACK_CONSTRAINTS: MediaStreamConstraints = { audio: false, video: true }

/** Time given to auto exposure / white balance to settle after restoring them. */
export const CAMERA_SETTLE_MS = 400

type GetUserMedia = (constraints: MediaStreamConstraints) => Promise<MediaStream>

export function isOverconstrained(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name
  return name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError'
}

export async function openCamera(getUserMedia: GetUserMedia): Promise<MediaStream> {
  try {
    return await getUserMedia(PREFERRED_CONSTRAINTS)
  } catch (err) {
    if (!isOverconstrained(err)) throw err
    return await getUserMedia(FALLBACK_CONSTRAINTS)
  }
}

interface TrackLike {
  readyState?: string
  applyConstraints?: (c: MediaTrackConstraints) => Promise<void>
  getCapabilities?: () => object
}

/** Put exposure, white balance and focus back to continuous where supported. Never throws. */
export async function restoreContinuousCamera(track: TrackLike | null | undefined): Promise<boolean> {
  try {
    if (!track || track.readyState !== 'live' || typeof track.applyConstraints !== 'function') {
      return false
    }
    let caps: Record<string, unknown> = {}
    try {
      if (typeof track.getCapabilities === 'function') caps = (track.getCapabilities() || {}) as Record<string, unknown>
    } catch {
      caps = {}
    }
    let applied = false
    for (const key of CONTINUOUS_KEYS) {
      const modes = caps[key]
      if (!Array.isArray(modes) || !modes.includes('continuous')) continue
      try {
        await track.applyConstraints({ advanced: [{ [key]: 'continuous' }] } as MediaTrackConstraints)
        applied = true
      } catch {
        // Unsupported on this camera; keep going with the others.
      }
    }
    return applied
  } catch {
    return false
  }
}

export function stopStream(stream: MediaStream | null | undefined): void {
  if (!stream) return
  for (const track of stream.getTracks()) {
    try {
      track.stop()
    } catch {
      // already stopped
    }
  }
}
