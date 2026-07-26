# Clairly

**A screenshare-invisible AI meeting coach.** Clairly watches a user-selected tab/window, analyzes the current visual context plus meeting notes, and suggests next-best customer-facing actions in real time. When useful, it calls Tavily for source-backed evidence.

**Tech:** Node 20 · Electron · Chrome extension (MV3) · OpenAI (vision + transcription) · Tavily search — everything runs against a local backend; nothing leaves your machine except the model API calls.

## Electron Desktop App (Practice + Live modes)

The desktop app is a small frameless always-on-top window that uses macOS `setContentProtection` so **the coaching window is invisible when you screenshare** (Google Meet, Zoom, QuickTime, ScreenCaptureKit). Two modes:

- **Practice mode** — solo presentation rehearsal. Captures your mic, runs live transcription via OpenAI, and surfaces pacing/filler/clarity coaching cards every ~12s. Stat-bearing claims auto-trigger Tavily and the citation attaches to the card.
- **Live meeting mode** — point it at a Zoom/Meet/Teams window or full display. Samples a frame every ~14s, sends it to `/api/analyze` for audience-read coaching (cues, urgency, action type), and runs Tavily fact-checks on flagged claims. Mic stays on in parallel for transcript context — useful as a manager/CEO observation surface.

Run it:

```bash
npm install
npm run practice
```

Required env (see `.env.example`): `OPENAI_API_KEY`, `TAVILY_API_KEY`. Without keys, the app stays usable in mock mode.

## Setup

Add keys to `.env`:

```bash
OPENAI_API_KEY=your_openai_key
TAVILY_API_KEY=your_tavily_key
OPENAI_MODEL=gpt-4.1-mini
HOST=127.0.0.1
PORT=5173
```

Start the local backend:

```bash
npm run dev
```

The backend prints whether OpenAI and Tavily are configured. If keys are missing, the app stays usable in mock mode, but it will not perform real vision analysis or live Tavily search.

## Chrome Extension

1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Click "Load unpacked".
4. Select the `extension/` folder.
5. Click the Clairly extension icon.
6. Click "Open coach window".
7. Click "Choose tab or window" and pick the meeting/deck/customer screen.
8. Use "Analyze now" or "Auto: on".

The monitor can also use "Live notes" in Chrome to append speech-to-text snippets into the transcript box. Browser speech recognition usually listens through the selected microphone; it does not directly capture private meeting audio unless your system routes that audio into the microphone input.

Use "Meeting audio" after selecting a source to transcribe audio from the selected tab/window when Chrome exposes an audio track. This is most reliable when you pick a Chrome tab and enable audio sharing in the picker. Arbitrary Mac system audio capture needs a native app.

## Local Web Monitor

Open:

```text
http://127.0.0.1:5173
```

This has the same core behavior as the extension monitor and is useful for debugging.

It also acts as the meeting library:

- Create meeting types and coaching playbooks.
- Upload slide decks and attach notes.
- Save prior meetings and feedback.
- Review prior insight history.
- Prepare for an upcoming meeting from prior feedback.
- Generate slide/presenter tips from memory.

## What Is Real Now

- Local backend with `.env` support
- OpenAI vision analysis endpoint
- Tavily evidence endpoint
- Chrome extension companion
- User-selected tab/window capture
- Meeting type creation
- Slide deck upload and selection
- Manual and automatic analysis
- Optional browser speech-recognition notes
- Selected-source audio transcription when browser audio is available
- Rolling audio windows with overlap and transcript deduping
- Structured smart notes that summarize the active discussion section
- Insight timeline and evidence cards
- Meeting memory and prep from prior meetings

## Audio Notes System

Clairly does not transcribe isolated clips anymore. The coach window captures short audio chunks, builds overlapping rolling windows, transcribes those windows, removes repeated transcript caused by overlap, and then updates structured notes.

The coach receives:

- recent transcript
- running meeting summary
- active discussion section
- open questions
- objections
- suggested follow-ups

This gives coaching prompts more context than a single raw transcript snippet.

## Still To Build

- Native Mac menu-bar app
- Floating always-on-top coaching overlay
- Screen-share-excluded private overlay using native macOS window capture controls
- API key settings UI with Keychain storage
- Deeper transcript integrations for Zoom/Meet/Gong/etc.
- Long-term meeting memory and post-call summary
- Packaged installer
