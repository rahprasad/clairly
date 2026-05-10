const state = {
  stream: null,
  autoTimer: null,
  sessionTimer: null,
  recognition: null,
  listening: false,
  insights: [],
  latestInsight: null,
  latestEvidence: null,
  slideDecks: [],
  meetings: []
};

const els = {
  navItems: [...document.querySelectorAll(".nav-item")],
  views: [...document.querySelectorAll(".view")],
  systemStatus: document.querySelector("#systemStatus"),
  openaiStatus: document.querySelector("#openaiStatus"),
  tavilyStatus: document.querySelector("#tavilyStatus"),
  modelStatus: document.querySelector("#modelStatus"),
  briefingMode: document.querySelector("#briefingMode"),
  prepareBtn: document.querySelector("#prepareBtn"),
  saveMeetingBtn: document.querySelector("#saveMeetingBtn"),
  meetingTitle: document.querySelector("#meetingTitle"),
  audience: document.querySelector("#audience"),
  useCase: document.querySelector("#useCase"),
  slideDeck: document.querySelector("#slideDeck"),
  meetingGoal: document.querySelector("#meetingGoal"),
  slideNotes: document.querySelector("#slideNotes"),
  prepCard: document.querySelector("#prepCard"),
  deckFile: document.querySelector("#deckFile"),
  deckName: document.querySelector("#deckName"),
  deckNotes: document.querySelector("#deckNotes"),
  uploadDeckBtn: document.querySelector("#uploadDeckBtn"),
  deckList: document.querySelector("#deckList"),
  preview: document.querySelector("#preview"),
  emptyPreview: document.querySelector("#emptyPreview"),
  sampler: document.querySelector("#sampler"),
  captureBtn: document.querySelector("#captureBtn"),
  sessionStatus: document.querySelector("#sessionStatus"),
  analyzeBtn: document.querySelector("#analyzeBtn"),
  autoBtn: document.querySelector("#autoBtn"),
  listenBtn: document.querySelector("#listenBtn"),
  transcript: document.querySelector("#transcript"),
  currentInsight: document.querySelector("#currentInsight"),
  evidenceCard: document.querySelector("#evidenceCard"),
  searchBtn: document.querySelector("#searchBtn"),
  clearBtn: document.querySelector("#clearBtn"),
  timeline: document.querySelector("#timeline"),
  refreshMeetingsBtn: document.querySelector("#refreshMeetingsBtn"),
  meetingLibrary: document.querySelector("#meetingLibrary")
};

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function setView(viewName) {
  els.navItems.forEach((item) => item.classList.toggle("active", item.dataset.view === viewName));
  els.views.forEach((view) => view.classList.toggle("active", view.id === `${viewName}View`));
}

function getContext() {
  const slideDeck = state.slideDecks.find((deck) => deck.id === els.slideDeck.value);
  return {
    title: els.meetingTitle.value.trim(),
    audience: els.audience.value.trim(),
    useCase: els.useCase.value.trim(),
    slideDeckId: els.slideDeck.value,
    slideDeck,
    meetingGoal: els.meetingGoal.value.trim(),
    slideNotes: els.slideNotes.value.trim(),
    transcript: els.transcript.value.trim(),
    previousInsights: state.insights.slice(0, 4).map((insight) => ({
      cue: insight.cue,
      summary: insight.summary,
      needsTavily: insight.needsTavily
    }))
  };
}

async function refreshStatus() {
  try {
    const status = await getJson("/api/status");
    const system = status.openaiConfigured && status.tavilyConfigured ? "Live AI ready" : "Setup incomplete";
    els.systemStatus.textContent = system;
    els.openaiStatus.textContent = status.openaiConfigured ? "Connected" : "Missing key";
    els.tavilyStatus.textContent = status.tavilyConfigured ? "Connected" : "Missing key";
    els.modelStatus.textContent = status.openaiModel || "Not set";
  } catch {
    els.systemStatus.textContent = "Backend offline";
  }
}

function renderSlideDecks() {
  els.slideDeck.innerHTML = [
    `<option value="">No deck selected</option>`,
    ...state.slideDecks.map((deck) => `<option value="${escapeHtml(deck.id)}">${escapeHtml(deck.name)}</option>`)
  ].join("");

  els.deckList.innerHTML = state.slideDecks.length
    ? state.slideDecks
        .map(
          (deck) => `
            <article class="item-card">
              <strong>${escapeHtml(deck.name)}</strong>
              <p>${escapeHtml(deck.notes || deck.fileName || "Uploaded deck")}</p>
              <a class="tag live" href="${escapeHtml(deck.url)}" target="_blank" rel="noreferrer">${escapeHtml(deck.fileName)}</a>
            </article>
          `
        )
        .join("")
    : `<p class="muted">No decks uploaded yet.</p>`;
}

function renderPrep(prep) {
  els.briefingMode.textContent = prep.status === "live" ? "Live" : prep.status || "Ready";
  els.briefingMode.classList.toggle("live", prep.status === "live");
  const section = (title, items = []) =>
    items.length
      ? `<section class="briefing-section"><strong>${escapeHtml(title)}</strong><ul>${items
          .map((item) => `<li>${escapeHtml(item)}</li>`)
          .join("")}</ul></section>`
      : "";

  els.prepCard.classList.remove("briefing-empty");
  els.prepCard.innerHTML = `
    ${section("Prep notes", prep.prepNotes)}
    ${section("Likely questions", prep.likelyQuestions)}
    ${section("Slide tips", prep.slideTips)}
  `;
}

function renderInsight(insight) {
  const confidence = Math.round((Number(insight.confidence || 0) || 0) * 100);
  const status = insight.status === "live" ? "Live model" : insight.status === "fallback" ? "Fallback" : "Mock";
  els.currentInsight.innerHTML = `
    <div class="metric-row">
      <span class="metric">${escapeHtml(status)}</span>
      <span class="metric">${confidence}% confidence</span>
      <span class="metric">${insight.needsTavily ? "Evidence needed" : "Coaching"}</span>
      ${insight.urgency ? `<span class="metric">${escapeHtml(insight.urgency)} urgency</span>` : ""}
      ${insight.actionType ? `<span class="metric">${escapeHtml(insight.actionType)}</span>` : ""}
    </div>
    <p class="muted">${escapeHtml(insight.summary || "")}</p>
    <h3 class="cue">${escapeHtml(insight.cue || "No cue returned.")}</h3>
    ${
      insight.signals?.length
        ? `<ul class="signals">${insight.signals.map((signal) => `<li>${escapeHtml(signal)}</li>`).join("")}</ul>`
        : ""
    }
    <p class="talk-track">${escapeHtml(insight.talkTrack || "")}</p>
  `;
}

function renderTimeline() {
  els.timeline.innerHTML = state.insights.length
    ? state.insights
        .map(
          (insight) => `
            <article class="timeline-item">
              <time>${new Date(insight.createdAt).toLocaleTimeString()}</time>
              <strong>${escapeHtml(insight.cue || "Cue")}</strong>
              <p class="muted">${escapeHtml(insight.summary || "")}</p>
            </article>
          `
        )
        .join("")
    : `<p class="muted">No live cues yet.</p>`;
}

function renderEvidence(evidence) {
  els.evidenceCard.innerHTML = `
    <p>${escapeHtml(evidence.answer || "No evidence answer returned.")}</p>
    ${(evidence.results || [])
      .map(
        (result) => `
          <div class="evidence-result">
            <a href="${escapeHtml(result.url || "#")}" target="_blank" rel="noreferrer">${escapeHtml(result.title || result.url || "Source")}</a>
            <p>${escapeHtml(result.content || "")}</p>
          </div>
        `
      )
      .join("")}
  `;
}

function renderMeetings() {
  els.meetingLibrary.innerHTML = state.meetings.length
    ? state.meetings
        .map(
          (meeting) => `
            <article class="meeting-card">
              <time>${new Date(meeting.createdAt).toLocaleString()}</time>
              <strong>${escapeHtml(meeting.title || "Untitled meeting")}</strong>
              <p>${escapeHtml(meeting.meetingGoal || meeting.slideNotes || "Saved meeting")}</p>
              <span class="tag">${(meeting.insights || []).length} cues</span>
            </article>
          `
        )
        .join("")
    : `<p class="muted">No saved meetings yet.</p>`;
}

function captureFrame() {
  if (!state.stream || !els.preview.videoWidth) return "";
  const width = 960;
  const height = Math.round(width * (els.preview.videoHeight / els.preview.videoWidth));
  els.sampler.width = width;
  els.sampler.height = Math.min(height, 720);
  const ctx = els.sampler.getContext("2d");
  ctx.drawImage(els.preview, 0, 0, els.sampler.width, els.sampler.height);
  return els.sampler.toDataURL("image/jpeg", 0.72);
}

async function publishSession(extra = {}) {
  if (!state.stream && !extra.insights) return;
  const image = captureFrame();
  if (!image && !extra.insights) return;
  try {
    await postJson("/api/session", {
      source: "dashboard",
      context: getContext(),
      image,
      insights: state.insights,
      ...extra
    });
    els.sessionStatus.textContent = `Sharing dashboard source · ${new Date().toLocaleTimeString()}`;
  } catch {
    els.sessionStatus.textContent = "Dashboard session could not sync.";
  }
}

function startSessionPublishing() {
  window.clearInterval(state.sessionTimer);
  state.sessionTimer = window.setInterval(() => publishSession(), 2500);
  publishSession();
}

function stopSessionPublishing() {
  window.clearInterval(state.sessionTimer);
  state.sessionTimer = null;
  els.sessionStatus.textContent = "No shared dashboard session yet.";
}

async function loadSlideDecks() {
  const data = await getJson("/api/slides");
  state.slideDecks = data.slideDecks || [];
  renderSlideDecks();
}

async function loadMeetings() {
  const data = await getJson("/api/meetings");
  state.meetings = data.meetings || [];
  renderMeetings();
}

async function uploadDeck() {
  const file = els.deckFile.files?.[0];
  if (!file) return;
  els.uploadDeckBtn.disabled = true;
  els.uploadDeckBtn.textContent = "Uploading...";
  try {
    await postJson("/api/slides", {
      name: els.deckName.value.trim() || file.name,
      fileName: file.name,
      useCase: els.useCase.value.trim(),
      notes: els.deckNotes.value.trim(),
      fileData: await fileToDataUrl(file)
    });
    els.deckFile.value = "";
    els.deckName.value = "";
    els.deckNotes.value = "";
    await loadSlideDecks();
  } finally {
    els.uploadDeckBtn.disabled = false;
    els.uploadDeckBtn.textContent = "Upload deck";
  }
}

async function prepareFromMemory() {
  els.prepareBtn.disabled = true;
  els.prepareBtn.textContent = "Generating...";
  try {
    renderPrep(await postJson("/api/prepare", getContext()));
  } finally {
    els.prepareBtn.disabled = false;
    els.prepareBtn.textContent = "Generate briefing";
  }
}

async function startCapture() {
  try {
    state.stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 5, displaySurface: "browser" },
      audio: false
    });
    els.preview.srcObject = state.stream;
    els.emptyPreview.style.display = "none";
    els.captureBtn.textContent = "Change source";
    startSessionPublishing();
    state.stream.getVideoTracks()[0].addEventListener("ended", () => {
      state.stream = null;
      els.preview.srcObject = null;
      els.emptyPreview.style.display = "grid";
      els.captureBtn.textContent = "Share source";
      stopSessionPublishing();
      stopAuto();
    });
  } catch (error) {
    els.currentInsight.innerHTML = `<span class="muted">${escapeHtml(error.message)}</span>`;
  }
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
    els.currentInsight.innerHTML = `<span class="muted">Live notes are not supported in this browser.</span>`;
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
      appendTranscript(finalBuffer.trim());
      finalBuffer = "";
    }
    els.listenBtn.textContent = interim.trim() ? "Hearing..." : "Notes on";
  };

  recognition.onerror = () => stopListening();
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
  els.listenBtn.textContent = "Notes on";
  els.listenBtn.setAttribute("aria-pressed", "true");
  recognition.start();
}

function stopListening() {
  state.listening = false;
  els.listenBtn.textContent = "Notes off";
  els.listenBtn.setAttribute("aria-pressed", "false");
  if (state.recognition) {
    state.recognition.onend = null;
    state.recognition.stop();
    state.recognition = null;
  }
}

async function analyzeNow() {
  els.analyzeBtn.disabled = true;
  els.analyzeBtn.textContent = "Analyzing...";
  try {
    const insight = await postJson("/api/analyze", {
      ...getContext(),
      image: captureFrame()
    });
    insight.createdAt = Date.now();
    state.latestInsight = insight;
    state.insights.unshift(insight);
    state.insights = state.insights.slice(0, 12);
    renderInsight(insight);
    renderTimeline();
    publishSession({ insights: state.insights });
    if (insight.needsTavily && insight.tavilyQuery) await searchTavily(insight.tavilyQuery);
  } finally {
    els.analyzeBtn.disabled = false;
    els.analyzeBtn.textContent = "Analyze";
  }
}

async function searchTavily(queryOverride = "") {
  const query =
    queryOverride ||
    state.latestInsight?.tavilyQuery ||
    `recent statistics ${els.meetingGoal.value} ${els.slideNotes.value}`;
  els.evidenceCard.innerHTML = `<span class="muted">Searching...</span>`;
  const evidence = await postJson("/api/tavily", { query });
  state.latestEvidence = evidence;
  renderEvidence(evidence);
}

function startAuto() {
  if (state.autoTimer) return;
  els.autoBtn.textContent = "Auto on";
  els.autoBtn.setAttribute("aria-pressed", "true");
  state.autoTimer = window.setInterval(analyzeNow, 12000);
  analyzeNow();
}

function stopAuto() {
  window.clearInterval(state.autoTimer);
  state.autoTimer = null;
  els.autoBtn.textContent = "Auto off";
  els.autoBtn.setAttribute("aria-pressed", "false");
}

async function saveMeeting() {
  const button = document.activeElement === els.saveMeetingBtn ? els.saveMeetingBtn : els.saveMeetingBtn;
  button.disabled = true;
  button.textContent = "Saving...";
  try {
    await postJson("/api/meetings", {
      ...getContext(),
      title: els.meetingTitle.value.trim() || els.meetingGoal.value.trim() || "Customer meeting",
      insights: state.insights,
      evidence: state.latestEvidence ? [state.latestEvidence] : []
    });
    button.textContent = "Saved";
    await loadMeetings();
    window.setTimeout(() => {
      button.textContent = "Save";
    }, 1400);
  } finally {
    button.disabled = false;
  }
}

els.navItems.forEach((item) => item.addEventListener("click", () => setView(item.dataset.view)));
els.uploadDeckBtn.addEventListener("click", uploadDeck);
els.prepareBtn.addEventListener("click", prepareFromMemory);
els.saveMeetingBtn.addEventListener("click", saveMeeting);
els.captureBtn.addEventListener("click", startCapture);
els.analyzeBtn.addEventListener("click", analyzeNow);
els.searchBtn.addEventListener("click", () => searchTavily());
els.clearBtn.addEventListener("click", () => {
  state.insights = [];
  state.latestInsight = null;
  state.latestEvidence = null;
  els.currentInsight.innerHTML = `<span class="muted">Waiting for analysis.</span>`;
  els.evidenceCard.innerHTML = `<span class="muted">Source-backed evidence appears here.</span>`;
  renderTimeline();
});
els.autoBtn.addEventListener("click", () => {
  if (state.autoTimer) stopAuto();
  else startAuto();
});
els.listenBtn.addEventListener("click", () => {
  if (state.listening) stopListening();
  else startListening();
});
els.refreshMeetingsBtn.addEventListener("click", loadMeetings);

await Promise.all([refreshStatus(), loadSlideDecks(), loadMeetings()]);
renderTimeline();
