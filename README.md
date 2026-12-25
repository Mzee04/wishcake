# Wishcake

Blow out your birthday candles with one real long breath out — powered by the Presage SmartSpectra Node SDK (`@smartspectra/node-sdk`).

Wishcake is an Electron desktop game for the **Presage SmartSpectra SDK Challenge: Round Two**. Live chest motion leans and flickers the flames, a deliberate sustained exhale puts candles out (one by one from the five-candle cake onward; on the first 3-candle cake all three go out within about 0.2 s of a confirmed blow), a cosmetic pulse glow beats at your pulse rate, and a held smile (from facial landmarks) grants the wish.

## What you need

- Node.js 20+
- A desktop with a display
- **Live Webcam Mode:** a webcam, an internet connection (for SmartSpectra API key validation), and a SmartSpectra API key from [physiology.presagetech.com](https://physiology.presagetech.com)
- **Play Sample Recording:** nothing else — no camera, no API key

## Run

```bash
npm install
npm run dev
```

### Live Webcam Mode

```bash
export SMARTSPECTRA_API_KEY=your_key_here
npm run dev
```

On Windows PowerShell:

```powershell
$env:SMARTSPECTRA_API_KEY="your_key_here"
npm run dev
```

You can also paste the key on the consent screen. A pasted key is saved in plain text in `wishcake-settings.json` (mode `0600`) inside Electron's `userData` directory, and **Clear API key** removes it.

Live Webcam Mode runs on Apple Silicon macOS, Linux, or Windows. Intel Macs are not supported for Live Webcam Mode, but they can still play Sample Recording (Replay).

Use **Stop camera** in the top bar to release the webcam and return to the start screen. If you open **Consent** during a session, **Close** takes you back to the game.

Sit the laptop on a stable surface, light your face evenly, keep one face and your upper chest in frame, and breathe normally during the short calibration. Then:

1. A short puff makes the flames dip and recover.
2. A long blow puts candles out (one by one from five candles onward). How steady the breath is only affects the steadiness score on the result card.
3. After the last candle, hold a genuine smile to make a wish.

Levels: 3 → 5 → 7 → 10 candles, then **One Breath Challenge**.

### Play Sample Recording

On the consent screen choose **Play Sample Recording**. The UI labels this mode **Sample Recording (Replay)**. The recording is a deterministic SmartSpectra-style trace covering:

1. Resting breath and a short puff (flames lean and recover)
2. A long deliberate exhale (candles go out one by one)
3. A post-blow held smile (**Make a wish**)

Judges can watch the whole physics + blow detector + smile trigger in about 11.5 seconds without a webcam or API key. Live Webcam remains the primary mode.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Electron + Vite development |
| `npm run typecheck` | Strict TypeScript check |
| `npm test` | Vitest suite |
| `npm run build` | Typecheck + production Electron/Vite build |
| `npm run dist` | Production build + electron-builder binaries for the current OS |
| `npm run dist:linux` / `dist:mac` / `dist:win` | Target a specific OS |

Packaged output lands in `release/`. Cross-building macOS or Windows from another OS still needs that platform's native SmartSpectra runtime and signing setup.

## Architecture

```
Consent screen
    ├─ Live Webcam  → @smartspectra/node-sdk/renderer
    │                    enableTelemetry: false
    │                    chest trace, pulse trace, face landmarks
    └─ Sample Recording (Replay) → deterministic traces
              ↓
     Blow detector (drop velocity + sustained depth/duration)
     Smile detector (mouth-corner lift & width from landmarks)
              ↓
     Canvas cake scene + Web Audio + signal ribbon
```

- **Main process** (`src/main`): window, camera permission, local settings, `bindSmartSpectraIpc`.
- **Preload** (`src/preload`): SmartSpectra bridge + Wishcake IPC. Context isolation is on.
- **Renderer** (`src/renderer`): React UI, Canvas scene, Web Audio.
- **Game core** (`src/game`): detectors, replay engine, state machine. Pure TypeScript, covered by Vitest.

Requested SmartSpectra metrics:

- `CHEST_BREATHING`
- `PULSE_RATE`, `ARTERIAL_PRESSURE_TRACE`
- `FACE_LANDMARKS`

Wishcake does **not** request or use blink or talking flags.

The camera auto-exposure reset helper (`src/renderer/src/cameraControls.ts`) is ported from our earlier November project, Twenty.


## Consent and Data Handling

- The camera does **not** start until you accept the first-run consent screen and choose Live Webcam Mode. **Stop camera** releases the webcam and returns to the start screen.
- SmartSpectra computes its metrics on this device from the camera frames: the chest breathing trace, pulse rate, arterial pressure (pulse) waveform, and facial landmarks.
- To start Live Webcam Mode, the SDK contacts Presage over the internet to authenticate your API key, so Live Webcam Mode needs a connection. Presage notes that authenticated SDK requests can be associated with an account, even with telemetry off.
- Wishcake constructs the SDK with **`enableTelemetry: false`**. Default SDK telemetry (aggregate session summaries and device-readiness reports) is opted out; Presage states that when telemetry is disabled, the SDK starts no telemetry session and transmits nothing.
- **Automatic AI vitals check-in.** Separate from telemetry, [Presage's LLM Insights documentation](https://presagetech.com/docs/smartspectra-sdk/llm-insights) says that during a live session the SDK automatically sends a few measured values (such as pulse rate, breathing rate, and HRV) to Presage, which forwards them to an AI model for a short vitals check-in (about 15 seconds in, then every 60 seconds). `enableTelemetry: false` does not turn this off. Wishcake never requests, shows, or stores the replies, and no raw video or face images are sent.
- Raw video frames stay in local memory for on-device measurement and an optional on-screen preview. Frames are **not uploaded**. Wishcake does **not** store recordings.
- An API key, if you paste one, is saved in plain text in `wishcake-settings.json` (mode `0600`) inside Electron's `userData` directory, next to two preferences (consent given, muted). They stay there until removed: **Clear API key** deletes the saved key, and deleting `wishcake-settings.json` removes everything Wishcake stored. The `SMARTSPECTRA_API_KEY` environment variable is also read locally.
- Sample Recording Mode never opens the camera and never needs a key or the SDK.
- Wishcake does not call SmartSpectra LLM Insights itself and has no accounts, cloud saves, or analytics of its own.

## Limits

- SmartSpectra metrics are for general wellness / interactive use, not diagnosis or treatment.
- Breathing traces need a still camera, visible chest, decent light, and about 30 seconds before rate confidence is meaningful. Wishcake uses the **raw chest trace** immediately for flame motion, so the cake can respond before rate confidence stabilizes.
- The blow detector is tuned to resting calibration. Talking, laughing, or a moving camera can look like extra chest motion.
- Landmark smile detection needs a frontal face. Extreme head turns, occlusion, or too few landmarks will not grant the wish.
- Sample Recording Mode replays authored traces. It demonstrates the detector and scene; it is not a substitute for a live camera measurement.
- Pulse glow is cosmetic. Wishcake does not display a medical dashboard or claim a clinical heart rate.
- Native SmartSpectra runtimes ship for `darwin-arm64`, `linux-x64`, `linux-arm64`, and `win32-x64` (glibc 2.35+ on Linux). Intel Macs (`darwin-x64`) are not supported for Live Webcam Mode; Sample Recording (Replay) still works there.

## Tests

```bash
npm test
```

The suite covers:

- Deliberate blow vs resting breathing, short puff vs long exhale, progressive candle energy
- Landmark held-smile vs neutral vs brief grin
- Sample recording replay determinism
- Game state transitions: consent → calibration → blowing → all-out → smile → wish granted → next level

## License

MIT for Wishcake application code. `@smartspectra/node-sdk` is licensed by Presage Technologies, Inc.
