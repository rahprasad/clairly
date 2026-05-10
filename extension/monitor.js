const backend = location.protocol === "chrome-extension:" ? "http://127.0.0.1:5173" : location.origin;
const AUDIO_CHUNK_MS = 2000;
const AUDIO_WINDOW_MS = 30000;
const AUDIO_STEP_MS = 12000;
const AUDIO_LAG_MS = 1200;
const MAX_AUDIO_CHUNKS = 90;
const COACH_THROTTLE_MS = 18000;

const state = {
  stream: null,
  autoTimer: null,
  attachedToDashboard: false,
  sessionPollTimer: null,
  sharedSession: null,
  audioRecorder: null,
  audioEnabled: false,
  audioContext: null,
  audioAnalyser: null,
  audioMeterTimer: null,
  lastAudioLevel: 0,
  audioChunks: [],
  audioStartedAt: 0,
  audioWindowTimer: null,
  lastAudioWindowEnd: 0,
  isTranscribingWindow: false,
  lastCoachAt: 0,
  lastTranscriptText: "",
  recentTranscript: "",
  transcriptSegments: [],
  captions: [],
  notesState: {
    runningSummary: "",
    activeSection: null,
    completedSections: [],
    coachSignals: [],
    suggestedFollowUps: []
  },
  insights: [],
  latestInsight: null,
  evidence: [],
  recognition: null,
  listening: false
};

const els = {
  status: document.querySelector("#status"),
  attachDashboard: document.querySelector("#attachDashboard"),
  chooseSource: document.querySelector("#chooseSource"),
  analyze: document.querySelector("#analyze"),
  auto: document.querySelector("#auto"),
  meetingAudio: document.querySelector("#meetingAudio"),
  listen: document.querySelector("#listen"),
  saveMeeting: document.querySelector("#saveMeeting"),
  sessionStatus: document.querySelector("#sessionStatus"),
  audioHint: document.querySelector("#audioHint"),
  audioTrackStatus: document.querySelector("#audioTrackStatus"),
  audioSignalStatus: document.querySelector("#audioSignalStatus"),
  captionStatus: document.querySelector("#captionStatus"),
  audioLevelBar: document.querySelector("#audioLevelBar"),
  search: document.querySelector("#search"),
  meetingGoal: document.querySelector("#meetingGoal"),
  slideNotes: document.querySelector("#slideNotes"),
  transcript: document.querySelector("#transcript"),
  preview: document.querySelector("#preview"),
  empty: document.querySelector("#empty"),
  sampler: document.querySelector("#sampler"),
  insight: document.querySelector("#insight"),
  evidence: document.querySelector("#evidence"),
  captionFeed: document.querySelector("#captionFeed"),
  smartNotes: document.querySelector("#smartNotes"),
  timeline: document.querySelector("#timeline")
};

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

async function postJson(path, payload) {
  const response = await fetch(`${backend}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }

  return response.json();
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function normalizedWords(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function uniqueTranscriptDelta(existingText, nextText) {
  const nextWordsRaw = String(nextText).trim().split(/\s+/).filter(Boolean);
  if (!nextWordsRaw.length) return "";

  const existing = normalizedWords(existingText).slice(-220);
  const next = normalizedWords(nextText);
  let overlap = 0;
  const maxOverlap = Math.min(existing.length, next.length, 90);

  for (let size = maxOverlap; size > 2; size -= 1) {
    const a = existing.slice(existing.length - size).join(" ");
    const b = next.slice(0, size).join(" ");
    if (a === b) {
      overlap = size;
      break;
    }
  }

  return nextWordsRaw.slice(overlap).join(" ").trim();
}

async function getJson(path) {
  const response = await fetch(`${backend}${path}`);
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

async function checkBackend() {
  try {
    const data = await getJson("/api/status");
    const searchMode = data.tavilyConfigured ? "Tavily live" : "Tavily mock";
    els.status.textContent = data.openaiConfigured ? `OpenAI live · ${searchMode}` : `Mock mode · ${searchMode}`;
    els.status.classList.add("ok");
  } catch {
    els.status.textContent = "Backend offline";
    els.status.classList.remove("ok");
  }
}

function context() {
  if (state.attachedToDashboard && state.sharedSession?.context) {
    return {
      ...state.sharedSession.context,
      transcript: els.transcript.value.trim() || state.sharedSession.context.transcript || "",
      recentTranscript: state.recentTranscript,
      notesState: state.notesState,
      previousInsights: state.insights.slice(0, 4).map((insight) => ({
        summary: insight.summary,
        cue: insight.cue,
        needsTavily: insight.needsTavily
      }))
    };
  }

  return {
    meetingGoal: els.meetingGoal.value.trim(),
    slideNotes: els.slideNotes.value.trim(),
    transcript: els.transcript.value.trim(),
    recentTranscript: state.recentTranscript,
    notesState: state.notesState,
    previousInsights: state.insights.slice(0, 4).map((insight) => ({
      summary: insight.summary,
      cue: insight.cue,
      needsTavily: insight.needsTavily
    }))
  };
}

function captureFrame() {
  if (state.attachedToDashboard && state.sharedSession?.image) return state.sharedSession.image;
  if (!state.stream || !els.preview.videoWidth) return "";
  const width = 960;
  const height = Math.round(width * (els.preview.videoHeight / els.preview.videoWidth));
  els.sampler.width = width;
  els.sampler.height = Math.min(height, 720);
  const ctx = els.sampler.getContext("2d");
  ctx.drawImage(els.preview, 0, 0, els.sampler.width, els.sampler.height);
  return els.sampler.toDataURL("image/jpeg", 0.72);
}

async function refreshSharedSession() {
  const data = await getJson("/api/session");
  state.sharedSession = data.session || null;
  if (!data.active) {
    els.sessionStatus.textContent = "No active dashboard source. Select a source in the Clairly dashboard first.";
    return false;
  }

  const updatedAt = new Date(data.session.updatedAt).toLocaleTimeString();
  els.sessionStatus.textContent = `Attached to dashboard source · ${updatedAt}`;
  els.meetingGoal.value = data.session.context?.meetingGoal || els.meetingGoal.value;
  els.slideNotes.value = data.session.context?.slideNotes || els.slideNotes.value;
  if (data.session.context?.transcript && !els.transcript.value.trim()) {
    els.transcript.value = data.session.context.transcript;
  }
  els.chooseSource.textContent = "Own source";
  return true;
}

async function attachDashboardSession() {
  state.attachedToDashboard = true;
  els.attachDashboard.textContent = "Attached";
  els.attachDashboard.setAttribute("aria-pressed", "true");
  const active = await refreshSharedSession();
  window.clearInterval(state.sessionPollTimer);
  state.sessionPollTimer = window.setInterval(() => {
    if (state.attachedToDashboard) refreshSharedSession().catch(() => {
      els.sessionStatus.textContent = "Dashboard session unavailable.";
    });
  }, 2000);
  if (active) {
    els.insight.innerHTML = `<p class="muted">Using the source selected in the Clairly dashboard. Click Analyze or Auto for cues.</p>`;
  }
}

function detachDashboardSession() {
  state.attachedToDashboard = false;
  state.sharedSession = null;
  window.clearInterval(state.sessionPollTimer);
  state.sessionPollTimer = null;
  els.attachDashboard.textContent = "Attach dashboard";
  els.attachDashboard.setAttribute("aria-pressed", "false");
  els.sessionStatus.textContent = "Not attached to a dashboard session.";
  els.chooseSource.textContent = "Source";
}

async function chooseSource() {
  if (state.attachedToDashboard) detachDashboardSession();
  try {
    state.stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: 5,
        displaySurface: "browser"
      },
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      },
      systemAudio: "include",
      windowAudio: "system",
      surfaceSwitching: "include"
    });
    els.preview.srcObject = state.stream;
    els.empty.style.display = "none";
    els.chooseSource.textContent = "Change source";
    updateAudioAvailability();
    state.stream.getVideoTracks()[0].addEventListener("ended", stopSource);
  } catch (error) {
    els.insight.innerHTML = `<p class="muted">Source selection was cancelled: ${escapeHtml(error.message)}</p>`;
  }
}

function stopSource() {
  state.stream = null;
  els.preview.srcObject = null;
  els.empty.style.display = "grid";
  els.chooseSource.textContent = "Source";
  stopMeetingAudio();
  stopAudioMeter();
  updateAudioAvailability();
  stopAuto();
}

function updateAudioAvailability() {
  const tracks = state.stream?.getAudioTracks() || [];
  const count = tracks.length;
  els.meetingAudio.disabled = count === 0;
  if (count > 0) {
    const track = tracks[0];
    els.audioTrackStatus.textContent = `${track.label || "Audio"} · ${track.readyState}`;
    els.audioHint.textContent = "Audio track found. Start Audio to caption it. If the signal meter stays flat, the selected source is silent or audio was not shared.";
  } else {
    els.audioTrackStatus.textContent = state.stream ? "No audio track" : "No source";
    els.audioSignalStatus.textContent = "Idle";
    els.captionStatus.textContent = "Waiting";
    els.audioLevelBar.style.width = "0%";
    els.audioHint.textContent = "No source audio track is available. In Chrome, tab audio is most reliable when you pick a browser tab and enable audio sharing in the picker.";
  }
}

function setCaptionStatus(text) {
  els.captionStatus.textContent = text;
}

function renderCaptionFeed() {
  if (!state.captions.length) {
    els.captionFeed.innerHTML = `<p class="muted">Captions will appear here when source audio or mic notes are available.</p>`;
    return;
  }

  els.captionFeed.innerHTML = state.captions
    .slice(0, 8)
    .map(
      (caption) => `
        <div class="caption-line">
          <time>${new Date(caption.createdAt).toLocaleTimeString()} · ${escapeHtml(caption.source)}</time>
          <p>${escapeHtml(caption.text)}</p>
        </div>
      `
    )
    .join("");
}

function addCaption(text, source) {
  const clean = text.trim();
  if (!clean) return;
  state.captions.unshift({
    createdAt: Date.now(),
    source,
    text: clean
  });
  state.captions = state.captions.slice(0, 60);
  renderCaptionFeed();
}

function startAudioMeter(audioStream) {
  stopAudioMeter();
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const audioContext = new AudioContext();
    const source = audioContext.createMediaStreamSource(audioStream);
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    state.audioContext = audioContext;
    state.audioAnalyser = analyser;
    state.audioMeterTimer = window.setInterval(() => {
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) {
        const normalized = (sample - 128) / 128;
        sum += normalized * normalized;
      }
      const rms = Math.sqrt(sum / samples.length);
      state.lastAudioLevel = rms;
      const percent = Math.min(100, Math.round(rms * 260));
      els.audioLevelBar.style.width = `${percent}%`;
      els.audioSignalStatus.textContent = percent > 4 ? "Signal detected" : "Silent";
    }, 300);
  } catch {
    els.audioSignalStatus.textContent = "Meter unavailable";
  }
}

function stopAudioMeter() {
  window.clearInterval(state.audioMeterTimer);
  state.audioMeterTimer = null;
  state.audioAnalyser = null;
  if (state.audioContext) {
    state.audioContext.close();
    state.audioContext = null;
  }
  state.lastAudioLevel = 0;
  els.audioLevelBar.style.width = "0%";
}

function rememberAudioChunk(blob) {
  const now = Date.now();
  state.audioChunks.push({
    blob,
    startedAt: now - AUDIO_CHUNK_MS,
    endedAt: now
  });
  state.audioChunks = state.audioChunks.slice(-MAX_AUDIO_CHUNKS);
}

function renderSmartNotes() {
  const notes = state.notesState;
  const section = notes.activeSection;
  const completedCount = notes.completedSections?.length || 0;
  els.smartNotes.innerHTML = `
    <div class="chips">
      <span class="chip">${completedCount} sections</span>
      <span class="chip">${notes.status || "listening"}</span>
    </div>
    ${
      section
        ? `
          <div class="cue">${escapeHtml(section.title || "Current discussion")}</div>
          <p class="muted">${escapeHtml(section.summary || "Listening...")}</p>
          ${
            section.openQuestions?.length
              ? `<p class="talk-track">${escapeHtml(section.openQuestions[0])}</p>`
              : ""
          }
        `
        : `<p class="muted">Listening for a coherent section before summarizing.</p>`
    }
    ${
      notes.suggestedFollowUps?.length
        ? `<ul class="signals">${notes.suggestedFollowUps
            .slice(0, 3)
            .map((item) => `<li>${escapeHtml(item)}</li>`)
            .join("")}</ul>`
        : ""
    }
  `;
}

async function updateSmartNotes(newTranscript) {
  if (!newTranscript.trim()) return;
  try {
    const notes = await postJson("/api/notes/update", {
      ...context(),
      newTranscript,
      notesState: state.notesState
    });
    state.notesState = {
      ...state.notesState,
      ...notes,
      completedSections: notes.completedSections || state.notesState.completedSections || []
    };
    renderSmartNotes();

    const shouldCoach = notes.needsImmediateCoach || state.autoTimer;
    if (shouldCoach && Date.now() - state.lastCoachAt > COACH_THROTTLE_MS) {
      state.lastCoachAt = Date.now();
      analyzeNow();
    }
  } catch {
    els.audioHint.textContent = "Notes update failed, but transcript capture is still running.";
  }
}

async function processAudioWindow({ flush = false } = {}) {
  if ((!flush && !state.audioEnabled) || state.isTranscribingWindow) return;
  const now = Date.now();
  const safeEnd = now - AUDIO_LAG_MS;
  const elapsed = safeEnd - state.audioStartedAt;
  if (!flush && elapsed < 8000) return;
  if (!flush && state.lastAudioWindowEnd && safeEnd - state.lastAudioWindowEnd < AUDIO_STEP_MS) return;

  const windowEnd = safeEnd;
  const windowStart = Math.max(state.audioStartedAt, windowEnd - AUDIO_WINDOW_MS);
  const chunks = state.audioChunks.filter((chunk) => chunk.endedAt > windowStart && chunk.startedAt < windowEnd);
  if (!chunks.length) return;

  const blob = new Blob(chunks.map((chunk) => chunk.blob), {
    type: chunks[0].blob.type || "audio/webm"
  });
  if (!blob.size) return;

  state.isTranscribingWindow = true;
  state.lastAudioWindowEnd = windowEnd;
  els.meetingAudio.textContent = "Audio transcribing...";

  try {
    const data = await postJson("/api/transcribe", {
      audio: await blobToDataUrl(blob),
      mimeType: blob.type || "audio/webm"
    });
    if (data.text?.trim()) {
      const delta = uniqueTranscriptDelta(state.lastTranscriptText, data.text);
      state.lastTranscriptText = [state.lastTranscriptText, delta].filter(Boolean).join(" ").slice(-5000);
      if (delta) {
        state.recentTranscript = delta;
        state.transcriptSegments.push({
          createdAt: Date.now(),
          text: delta,
          windowStart,
          windowEnd
        });
        state.transcriptSegments = state.transcriptSegments.slice(-80);
        appendTranscript(`[Other speaker] ${delta}`);
        addCaption(delta, "source audio");
        setCaptionStatus(`Captioned ${delta.split(/\s+/).length} words`);
        await updateSmartNotes(delta);
      } else {
        setCaptionStatus("No new caption text");
      }
    } else if (data.status === "mock") {
      els.audioHint.textContent = data.message;
    } else {
      setCaptionStatus("No speech in window");
    }
  } catch (error) {
    els.audioHint.textContent = "Audio transcription failed. Check your OpenAI key and restart the backend.";
    setCaptionStatus("Transcription error");
  } finally {
    state.isTranscribingWindow = false;
    els.meetingAudio.textContent = state.audioEnabled ? "Audio on" : "Audio off";
  }
}

function startMeetingAudio() {
  const audioTracks = state.stream?.getAudioTracks() || [];
  if (!audioTracks.length) {
    updateAudioAvailability();
    return;
  }

  const audioStream = new MediaStream(audioTracks);
  startAudioMeter(audioStream);
  const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
    ? "audio/webm;codecs=opus"
    : "audio/webm";
  const recorder = new MediaRecorder(audioStream, { mimeType });
  state.audioRecorder = recorder;
  state.audioEnabled = true;
  state.audioChunks = [];
  state.audioStartedAt = Date.now();
  state.lastAudioWindowEnd = 0;
  state.lastTranscriptText = "";
  els.meetingAudio.textContent = "Audio on";
  els.meetingAudio.setAttribute("aria-pressed", "true");
  els.audioHint.textContent = "Capturing rolling audio windows with overlap, then summarizing section notes.";
  setCaptionStatus("Listening");

  recorder.addEventListener("dataavailable", (event) => {
    if (event.data?.size) rememberAudioChunk(event.data);
  });

  recorder.addEventListener("stop", () => {
    state.audioEnabled = false;
    els.meetingAudio.textContent = "Audio off";
    els.meetingAudio.setAttribute("aria-pressed", "false");
  });

  recorder.start(AUDIO_CHUNK_MS);
  state.audioWindowTimer = window.setInterval(() => processAudioWindow(), 3000);
}

function stopMeetingAudio() {
  state.audioEnabled = false;
  window.clearInterval(state.audioWindowTimer);
  state.audioWindowTimer = null;
  if (state.audioRecorder && state.audioRecorder.state !== "inactive") {
    state.audioRecorder.requestData();
    state.audioRecorder.stop();
    window.setTimeout(() => processAudioWindow({ flush: true }), 250);
  }
  state.audioRecorder = null;
  els.meetingAudio.textContent = "Audio off";
  els.meetingAudio.setAttribute("aria-pressed", "false");
  setCaptionStatus("Stopped");
  stopAudioMeter();
}

function appendTranscript(text) {
  const clean = text.trim();
  if (!clean) return;
  const prefix = els.transcript.value.trim() ? "\n" : "";
  els.transcript.value += `${prefix}${clean}`;
  els.transcript.scrollTop = els.transcript.scrollHeight;
}

function startListening() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    els.insight.innerHTML = `<p class="muted">Live notes are not supported in this browser. Paste transcript snippets manually.</p>`;
    return;
  }

  const recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = "en-US";
  let finalBuffer = "";

  recognition.onresult = (event) => {
    let interim = "";
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      if (result.isFinal) finalBuffer += `${result[0].transcript.trim()} `;
      else interim += result[0].transcript;
    }

    if (finalBuffer.trim()) {
      const cleanFinal = finalBuffer.trim();
      appendTranscript(`[Mic] ${cleanFinal}`);
      addCaption(cleanFinal, "mic");
      updateSmartNotes(cleanFinal).catch(() => {
        els.audioHint.textContent = "Mic notes were captured, but smart notes did not update.";
      });
      finalBuffer = "";
    }

    els.listen.textContent = interim.trim() ? "Hearing..." : "Mic notes on";
  };

  recognition.onerror = (event) => {
    els.insight.innerHTML = `<p class="muted">Live notes stopped: ${escapeHtml(event.error || "speech recognition error")}.</p>`;
    stopListening();
  };

  recognition.onend = () => {
    if (state.listening) {
      try {
        recognition.start();
      } catch {
        stopListening();
      }
    }
  };

  state.recognition = recognition;
  state.listening = true;
  els.listen.textContent = "Mic notes on";
  els.listen.setAttribute("aria-pressed", "true");
  recognition.start();
}

function stopListening() {
  state.listening = false;
  els.listen.textContent = "Mic notes off";
  els.listen.setAttribute("aria-pressed", "false");
  if (state.recognition) {
    state.recognition.onend = null;
    state.recognition.stop();
    state.recognition = null;
  }
}

function renderInsight(insight) {
  const confidence = Math.round((Number(insight.confidence || 0) || 0) * 100);
  els.insight.innerHTML = `
    <div class="chips">
      <span class="chip">${escapeHtml(insight.status || "mock")}</span>
      <span class="chip">${confidence}% confidence</span>
      <span class="chip">${insight.needsTavily ? "Needs evidence" : "Coaching"}</span>
      ${insight.urgency ? `<span class="chip">${escapeHtml(insight.urgency)} urgency</span>` : ""}
      ${insight.actionType ? `<span class="chip">${escapeHtml(insight.actionType)}</span>` : ""}
    </div>
    <p class="muted">${escapeHtml(insight.summary || "")}</p>
    <div class="cue">${escapeHtml(insight.cue || "")}</div>
    ${
      insight.signals?.length
        ? `<ul class="signals">${insight.signals.map((signal) => `<li>${escapeHtml(signal)}</li>`).join("")}</ul>`
        : ""
    }
    <p class="talk-track">${escapeHtml(insight.talkTrack || "")}</p>
  `;
}

function renderTimeline() {
  els.timeline.innerHTML = state.insights
    .map(
      (insight) => `
        <article class="timeline-item">
          <time>${new Date(insight.createdAt).toLocaleTimeString()}</time>
          <strong>${escapeHtml(insight.cue || "Cue")}</strong>
          <p class="muted">${escapeHtml(insight.summary || "")}</p>
        </article>
      `
    )
    .join("");
}

function renderEvidence(evidence) {
  state.evidence.unshift({
    createdAt: Date.now(),
    answer: evidence.answer || "",
    results: evidence.results || []
  });
  state.evidence = state.evidence.slice(0, 12);
  els.evidence.innerHTML = `
    <p>${escapeHtml(evidence.answer || "No answer returned.")}</p>
    ${(evidence.results || [])
      .map(
        (result) => `
          <div class="result">
            <a href="${escapeHtml(result.url || "#")}" target="_blank" rel="noreferrer">${escapeHtml(result.title || result.url || "Source")}</a>
            <p>${escapeHtml(result.content || "")}</p>
          </div>
        `
      )
      .join("")}
  `;
}

async function saveMeeting() {
  els.saveMeeting.disabled = true;
  els.saveMeeting.textContent = "Saving...";
  try {
    await postJson("/api/meetings", {
      title: els.meetingGoal.value.trim() || "Customer meeting",
      ...context(),
      insights: state.insights,
      evidence: state.evidence,
      notesState: state.notesState,
      transcriptSegments: state.transcriptSegments
    });
    els.saveMeeting.textContent = "Saved";
    window.setTimeout(() => {
      els.saveMeeting.textContent = "Save";
    }, 1600);
  } catch {
    els.saveMeeting.textContent = "Save failed";
    window.setTimeout(() => {
      els.saveMeeting.textContent = "Save";
    }, 1600);
  } finally {
    els.saveMeeting.disabled = false;
  }
}

async function analyzeNow() {
  els.analyze.disabled = true;
  els.analyze.textContent = "Analyzing...";
  try {
    if (state.attachedToDashboard) await refreshSharedSession();
    const insight = await postJson("/api/analyze", {
      ...context(),
      image: captureFrame()
    });
    insight.createdAt = Date.now();
    state.latestInsight = insight;
    state.insights.unshift(insight);
    state.insights = state.insights.slice(0, 10);
    renderInsight(insight);
    renderTimeline();
    if (insight.needsTavily && insight.tavilyQuery) {
      await searchEvidence(insight.tavilyQuery);
    }
  } catch (error) {
    els.insight.innerHTML = `<p class="muted">Analysis failed. Make sure the local backend is running at <code>127.0.0.1:5173</code>.</p>`;
  } finally {
    els.analyze.disabled = false;
    els.analyze.textContent = "Analyze";
  }
}

async function searchEvidence(query = "") {
  const tavilyQuery =
    query ||
    state.latestInsight?.tavilyQuery ||
    `recent statistics ${els.meetingGoal.value} ${els.slideNotes.value}`;
  els.evidence.innerHTML = `<p class="muted">Searching...</p>`;
  try {
    renderEvidence(await postJson("/api/tavily", { query: tavilyQuery }));
  } catch {
    els.evidence.innerHTML = `<p class="muted">Search failed. Make sure the backend is running.</p>`;
  }
}

function startAuto() {
  if (state.autoTimer) return;
  els.auto.textContent = "Auto on";
  els.auto.setAttribute("aria-pressed", "true");
  state.autoTimer = window.setInterval(analyzeNow, 12000);
  analyzeNow();
}

function stopAuto() {
  window.clearInterval(state.autoTimer);
  state.autoTimer = null;
  els.auto.textContent = "Auto off";
  els.auto.setAttribute("aria-pressed", "false");
}

els.chooseSource.addEventListener("click", chooseSource);
els.attachDashboard.addEventListener("click", () => {
  if (state.attachedToDashboard) detachDashboardSession();
  else attachDashboardSession().catch(() => {
    els.sessionStatus.textContent = "Could not attach to dashboard. Is the backend running?";
  });
});
els.analyze.addEventListener("click", analyzeNow);
els.search.addEventListener("click", () => searchEvidence());
els.meetingAudio.addEventListener("click", () => {
  if (state.audioEnabled) stopMeetingAudio();
  else startMeetingAudio();
});
els.saveMeeting.addEventListener("click", saveMeeting);
els.listen.addEventListener("click", () => {
  if (state.listening) stopListening();
  else startListening();
});
els.auto.addEventListener("click", () => {
  if (state.autoTimer) stopAuto();
  else startAuto();
});

checkBackend();
updateAudioAvailability();
renderSmartNotes();
refreshSharedSession().then((active) => {
  if (active) {
    els.sessionStatus.textContent = "Dashboard source available. Click Attach dashboard to use it.";
  }
}).catch(() => {});
