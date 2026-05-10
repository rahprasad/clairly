# Clairly Architecture

This repo now supports two local surfaces that share the same AI backend:

1. **Local web prototype** in `public/`
2. **Chrome extension companion** in `extension/`

Both send sampled screenshots, meeting goals, slide notes, and transcript snippets to the local Node backend in `server.mjs`.

## Recommended Product Path

### Fastest useful prototype: Chrome extension + local backend

The extension is the best next step for customer-meeting demos because it can live near browser-based meetings, open a dedicated monitor page, let the user pick a tab/window, and connect to the local AI backend.

Flow:

```text
Chrome extension monitor
  -> user chooses meeting tab/window
  -> samples frames locally
  -> POST /api/analyze on localhost
  -> optional POST /api/tavily on localhost
  -> renders coaching cue and evidence card
```

Run backend:

```bash
OPENAI_API_KEY=... TAVILY_API_KEY=... npm run dev
```

Or add keys to `.env` and run:

```bash
npm run dev
```

Load extension:

1. Open Chrome or Edge.
2. Go to `chrome://extensions`.
3. Enable Developer mode.
4. Click "Load unpacked".
5. Select the `extension/` folder.

The extension still uses explicit screen sharing consent through `getDisplayMedia()`, so the user chooses exactly what is monitored.

The extension also includes optional browser speech-recognition notes. This is a convenience layer for meeting context, not a full meeting transcription integration.

Audio is captured as short chunks, but transcription happens over overlapping rolling windows. Clairly deduplicates transcript overlap before updating structured smart notes. The live coach uses those smart notes alongside the screen frame.

### Native Mac menu-bar app: Tauri/Rust

For the polished version, use Tauri with a tray/menu-bar app:

```text
Tauri tray app
  -> macOS ScreenCaptureKit picker
  -> Rust frame capture pipeline
  -> local sidecar server or direct HTTPS calls
  -> small always-on-top coaching overlay
```

Why Tauri:

- Rust-native shell and packaging
- Real Mac menu-bar/tray experience
- Better control over window overlays and permissions
- Can reuse the current frontend and backend API design

What changes:

- Replace browser `getDisplayMedia()` with macOS ScreenCaptureKit through a Tauri plugin or native Rust/Swift bridge.
- Package the backend into the Tauri app instead of running `npm run dev`.
- Store keys in macOS Keychain rather than environment variables.

### Browser extension limitations

The extension is great for browser meetings, but it cannot monitor arbitrary desktop windows without user-selected screen capture. That is acceptable for the MVP and good for privacy. A native app is better for a persistent top-bar workflow.

## Guardrail

The product should stay framed as observable meeting coaching, not emotion surveillance. It should say things like "the customer has been silent for two slides" or "the transcript indicates a proof objection", not "the customer is bored."
