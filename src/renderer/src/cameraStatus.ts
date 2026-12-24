/**
 * Turn SmartSpectra validation feedback into a passive, game-friendly status line.
 *
 * The SDK's OK hint is "Hold still and record.", wording from Presage's vitals
 * screening apps. Wishcake has no record button and is already measuring, so the
 * raw hint made players look for a button to press. Map by validation code and
 * never show the raw "record" wording.
 */
export function cameraStatusText(code: number, hint: string): string {
  switch (code) {
    case 0:
      return 'Camera ready · breathe normally for a few seconds, then blow toward the cake'
    case 1:
      return 'Camera: no face found. Sit facing the camera.'
    case 2:
      return 'Camera: more than one face in view. Only one person, please.'
    case 3:
      return 'Camera: center your face in the frame.'
    case 4:
      return 'Camera: adjust your distance from the camera.'
    case 5:
      return 'Camera: too dark. Add light on your face and chest.'
    case 6:
      return 'Camera: too bright. Move away from bright or backlit light.'
    case 7:
      return 'Camera: show more of your upper chest so your breath can be read.'
    case 10:
      return 'Camera: adjusting exposure, hold steady for a moment.'
    case 11:
      return 'Camera: frame rate is low. Try brighter light or close other apps.'
    case 12:
      return 'Camera: too much movement. Sit still while you play.'
    case 13:
      return 'Camera: too close. Move back a little.'
    case 14:
      return 'Camera: too far. Move closer, with your chest in view.'
    case 15:
      return 'Camera: face is too high in the frame. Move down or tilt the camera up.'
    case 16:
      return 'Camera: face is too low in the frame. Move up or tilt the camera down.'
    case 17:
      return 'Camera: face the camera.'
    default: {
      const cleaned = hint.replace(/\s*\band record\b\.?/i, '.').trim()
      return cleaned ? `Camera: ${cleaned}` : 'Camera is live.'
    }
  }
}
