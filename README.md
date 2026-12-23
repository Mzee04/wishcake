# Wishcake

Blow out your birthday candles with one real long breath out — powered by the Presage SmartSpectra Node SDK (`@smartspectra/node-sdk`).

Wishcake is an Electron desktop game for the **Presage SmartSpectra SDK Challenge: Round Two**. Live chest motion leans and flickers the flames, a deliberate sustained exhale puts candles out one by one, pulse adds a heartbeat glow, and a held smile (from facial landmarks) grants the wish.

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

You can also paste the key on the consent screen. It is stored only in the local app settings file on this computer.

Sit the laptop on a stable surface, light your face evenly, keep one face and your upper chest in frame, and breathe normally during the short calibration. Then:

1. A short puff makes the flames dip and recover.
2. A long, steady blow puts candles out one by one.
3. After the last candle, hold a genuine smile to make a wish.

Levels: 3 → 5 → 7 → 10 candles, then **One Breath Challenge**.

### Play Sample Recording

On the consent screen choose **Play Sample Recording**. The UI labels this mode **Sample Recording (Replay)**. The recording is a deterministic SmartSpectra-style trace covering:

1. Resting breath and a short puff (flames lean and recover)
2. A long deliberate exhale (candles go out one by one)
3. A post-blow held smile (**Make a wish**)

Judges can watch the whole physics + blow detector + smile trigger in about 10 seconds without a webcam or API key. Live Webcam remains the primary mode.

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

## Consent and Data Handling

- The camera does **not** start until you accept the first-run consent screen and choose Live Webcam Mode.
- SmartSpectra computes its metrics on this device from the camera frames: the chest breathing trace, pulse rate, arterial pressure (pulse) waveform, and facial landmarks.
- To start Live Webcam Mode, the SDK contacts Presage over the internet to validate your API key and subscription (Presage describes this as gating). Per Presage's SDK documentation, metric computation always runs locally; a network connection is required for that key/subscription check.
- Wishcake constructs the SDK with **`enableTelemetry: false`**. Default SDK telemetry (aggregate session summaries and device-readiness reports) is opted out; Presage states that when telemetry is disabled, the SDK starts no telemetry session and transmits nothing.
- Raw video frames stay in local memory for on-device measurement and an optional on-screen preview. Frames are **not uploaded**. Wishcake does **not** store recordings.
- An API key, if you paste one, is saved only in the local Electron user-data settings file. The `SMARTSPECTRA_API_KEY` environment variable is also read locally.
- Sample Recording Mode never opens the camera and never needs a key.
- Wishcake does not call SmartSpectra LLM Insights.
- No account, no cloud save, no analytics from Wishcake itself.

Presage still authenticates Live Webcam sessions with your API key so the SDK can run, which needs an internet connection. That authentication is between the SDK and Presage; it is not a Wishcake upload of video or vitals. Sample Recording Mode makes no SDK calls.

## Limits

- SmartSpectra metrics are for general wellness / interactive use, not diagnosis or treatment.
- Breathing traces need a still camera, visible chest, decent light, and about 30 seconds before rate confidence is meaningful. Wishcake uses the **raw chest trace** immediately for flame motion, so the cake can respond before rate confidence stabilizes.
- The blow detector is tuned to resting calibration. Talking, laughing, or a moving camera can look like extra chest motion.
- Landmark smile detection needs a frontal face. Extreme head turns, occlusion, or too few landmarks will not grant the wish.
- Sample Recording Mode replays authored traces. It demonstrates the detector and scene; it is not a substitute for a live camera measurement.
- Pulse glow is cosmetic. Wishcake does not display a medical dashboard or claim a clinical heart rate.
- Native SmartSpectra runtimes ship for `darwin-arm64`, `linux-x64`, `linux-arm64`, and `win32-x64` (glibc 2.35+ on Linux).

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
