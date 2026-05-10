# Native Mac App Plan

The extension can open a coach window, but it cannot guarantee privacy if the user shares their entire screen. A truly private presenter overlay needs a native Mac app.

## Required Native Capabilities

- Menu-bar app with start/stop controls
- User-selected window/screen capture
- Computer audio capture from meetings
- Always-on-top coaching overlay
- Exclude coaching overlay from screen capture where macOS APIs allow it
- Store API keys in Keychain
- Save meeting memory to the local backend or bundled database

## Recommended Stack

Tauri is the best fit for this project because the frontend can reuse the current HTML/CSS/JS patterns while Rust handles native permissions and packaging.

For capture:

- Use ScreenCaptureKit for selected display/window capture.
- Use native audio capture where available.
- Use a small Swift or Rust bridge if the Tauri plugin layer is not enough.

For privacy:

- Use a borderless always-on-top overlay window.
- On macOS, configure the coaching window so it is not included in capture where possible.
- Warn users that if they share the entire physical screen in tools that ignore exclusion hints, privacy cannot be guaranteed.

## Extension vs Native

Extension:

- Fastest MVP
- Good for browser meetings
- Can capture selected tab/window audio when Chrome exposes it
- Cannot reliably hide coach UI from full-screen sharing

Native:

- Real menu-bar workflow
- Better computer-audio support
- Better overlay privacy controls
- Better packaging and key storage
