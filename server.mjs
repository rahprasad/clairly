import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const publicDir = join(__dirname, "public");
const extensionDir = join(__dirname, "extension");
const dataDir = join(__dirname, "data");
const uploadDir = join(dataDir, "uploads");
const meetingsFile = join(dataDir, "meetings.json");
const meetingTypesFile = join(dataDir, "meeting-types.json");
const slideDecksFile = join(dataDir, "slide-decks.json");

await loadDotEnv(join(__dirname, ".env"));

const port = Number(process.env.PORT || 5173);
const host = process.env.HOST || "127.0.0.1";
const SESSION_TTL_MS = 20000;
let activeSession = {
  id: randomUUID(),
  updatedAt: 0,
  source: "",
  context: {},
  image: "",
  insights: []
};

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".pdf": "application/pdf",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation"
};

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  res.end(JSON.stringify(payload));
}

async function loadDotEnv(filePath) {
  try {
    const content = await readFile(filePath, "utf8");
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const separator = trimmed.indexOf("=");
      if (separator === -1) continue;
      const key = trimmed.slice(0, separator).trim();
      let value = trimmed.slice(separator + 1).trim();
      if (!key || process.env[key] !== undefined) continue;
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  return JSON.parse(raw);
}

function extractJson(text) {
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const first = candidate.indexOf("{");
  const last = candidate.lastIndexOf("}");
  if (first === -1 || last === -1) return null;
  try {
    return JSON.parse(candidate.slice(first, last + 1));
  } catch {
    return null;
  }
}

function mockAnalysis({ transcript = "", meetingGoal = "", slideNotes = "" }) {
  const combined = `${transcript} ${meetingGoal} ${slideNotes}`.toLowerCase();
  const asksForProof = /(proof|stat|roi|benchmark|evidence|data|why|cost|budget|competitor|market)/.test(combined);
  const asksForExample = /(example|use case|how would|workflow|show me|unclear|confusing)/.test(combined);

  if (asksForProof) {
    return {
      status: "mock",
      summary: "The conversation appears to need external support before pushing forward.",
      signals: [
        "The latest notes mention proof, ROI, budget, competition, or market validation.",
        "A source-backed data point would be more useful than another feature explanation."
      ],
      cue: "Bring in one credible statistic, then reconnect it to the customer's business problem.",
      talkTrack: "The reason this matters is not just the workflow itself; teams usually feel the pain in time, revenue leakage, or risk. I can ground that in a current benchmark.",
      needsTavily: true,
      tavilyQuery: `recent statistics ${meetingGoal || slideNotes || "customer business problem"} ROI benchmark 2025`,
      confidence: 0.66
    };
  }

  if (asksForExample) {
    return {
      status: "mock",
      summary: "The customer may benefit from a concrete example before continuing.",
      signals: [
        "The notes suggest a request for clarity or workflow translation.",
        "A short example will likely land better than advancing slides."
      ],
      cue: "Pause the deck and tell a 30-second customer story.",
      talkTrack: "A simple example: imagine a rep finishes a call and the follow-up, account update, and risk flag happen in one flow instead of across three tools.",
      needsTavily: false,
      tavilyQuery: "",
      confidence: 0.62
    };
  }

  return {
    status: "mock",
    summary: "No strong intervention detected from the provided context.",
    signals: [
      "Visual analysis is in mock mode until OPENAI_API_KEY is configured.",
      "Use notes/transcript to trigger coaching and Tavily evidence retrieval."
    ],
    cue: "Continue, but ask a lightweight check-in before changing topics.",
    talkTrack: "Before I move on, does this match what your team is seeing today?",
    needsTavily: false,
    tavilyQuery: "",
    confidence: 0.48
  };
}

function mockNotesUpdate({ newTranscript = "", notesState = {} }) {
  const text = newTranscript.trim();
  const existingSummary = notesState.runningSummary || "";
  return {
    status: "mock",
    runningSummary: [existingSummary, text].filter(Boolean).join(" ").slice(-1200),
    activeSection: {
      title: notesState.activeSection?.title || "Current discussion",
      summary: text || notesState.activeSection?.summary || "Listening for the next section.",
      bullets: text ? [text] : notesState.activeSection?.bullets || [],
      openQuestions: notesState.activeSection?.openQuestions || [],
      objections: notesState.activeSection?.objections || []
    },
    completedSections: notesState.completedSections || [],
    coachSignals: text ? ["New transcript context is available for the coach."] : [],
    suggestedFollowUps: [],
    needsImmediateCoach: /(proof|roi|budget|competitor|concern|not sure|unclear|risk)/i.test(text)
  };
}

function configStatus() {
  return {
    openaiConfigured: Boolean(process.env.OPENAI_API_KEY),
    tavilyConfigured: Boolean(process.env.TAVILY_API_KEY),
    openaiModel: process.env.OPENAI_MODEL || "gpt-4.1-mini",
    mode: process.env.OPENAI_API_KEY ? "live" : "mock"
  };
}

function getActiveSession() {
  const active = Boolean(activeSession.image && Date.now() - activeSession.updatedAt < SESSION_TTL_MS);
  return {
    active,
    session: {
      id: activeSession.id,
      updatedAt: activeSession.updatedAt,
      source: activeSession.source,
      context: activeSession.context,
      image: activeSession.image,
      insights: activeSession.insights || []
    }
  };
}

function updateActiveSession(payload) {
  activeSession = {
    ...activeSession,
    id: payload.id || activeSession.id || randomUUID(),
    updatedAt: Date.now(),
    source: payload.source || activeSession.source || "dashboard",
    context: {
      ...(activeSession.context || {}),
      ...(payload.context || {})
    },
    image: payload.image || activeSession.image || "",
    insights: payload.insights || activeSession.insights || []
  };
  return getActiveSession();
}

function parseDataUrl(dataUrl = "") {
  const match = dataUrl.match(/^data:([^;,]+)(?:;[^,]*)?,(.*)$/);
  if (!match) return null;
  return {
    mimeType: match[1],
    buffer: Buffer.from(match[2], "base64")
  };
}

function extensionFromMime(mimeType = "") {
  if (mimeType.includes("webm")) return "webm";
  if (mimeType.includes("mp4")) return "mp4";
  if (mimeType.includes("mpeg")) return "mp3";
  if (mimeType.includes("wav")) return "wav";
  if (mimeType.includes("ogg")) return "ogg";
  return "webm";
}

async function readMeetings() {
  try {
    return JSON.parse(await readFile(meetingsFile, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function writeMeetings(meetings) {
  await mkdir(dataDir, { recursive: true });
  await writeFile(meetingsFile, JSON.stringify(meetings, null, 2));
}

const defaultMeetingTypes = [
  {
    id: "discovery",
    name: "Discovery",
    objective: "Find pain, urgency, decision criteria, and next steps.",
    coachFocus: "Ask sharper questions, slow down pitching, and surface quantified pain.",
    defaultQuestions: [
      "What happens if this problem is not solved this quarter?",
      "Who else feels the impact of this workflow?",
      "How are you measuring success today?"
    ]
  },
  {
    id: "demo",
    name: "Product Demo",
    objective: "Connect the product story to the customer's stated pain.",
    coachFocus: "Keep the demo outcome-led, watch for confusion, and use examples before feature depth.",
    defaultQuestions: [
      "Does this match how your team works today?",
      "Where would this fit into your current process?",
      "Which part would your team adopt first?"
    ]
  },
  {
    id: "business-case",
    name: "Business Case",
    objective: "Support ROI, risk, urgency, and executive-level justification.",
    coachFocus: "Bring credible evidence, quantify impact, and handle skepticism directly.",
    defaultQuestions: [
      "What metric would make this worth prioritizing?",
      "What cost is hidden in the current process?",
      "What proof would your leadership need?"
    ]
  }
];

async function readJsonFile(filePath, fallback) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

async function writeJsonFile(filePath, value) {
  await mkdir(dataDir, { recursive: true });
  await writeFile(filePath, JSON.stringify(value, null, 2));
}

async function readMeetingTypes() {
  return readJsonFile(meetingTypesFile, defaultMeetingTypes);
}

async function saveMeetingType(payload) {
  const meetingTypes = await readMeetingTypes();
  const type = {
    id: payload.id || randomUUID(),
    name: payload.name || "Untitled type",
    objective: payload.objective || "",
    coachFocus: payload.coachFocus || "",
    defaultQuestions: Array.isArray(payload.defaultQuestions)
      ? payload.defaultQuestions
      : String(payload.defaultQuestions || "")
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
  };
  const next = [type, ...meetingTypes.filter((item) => item.id !== type.id)];
  await writeJsonFile(meetingTypesFile, next);
  return type;
}

async function readSlideDecks() {
  return readJsonFile(slideDecksFile, []);
}

async function saveSlideDeck(payload) {
  const parsed = parseDataUrl(payload.fileData || "");
  if (!parsed?.buffer?.length) {
    throw new Error("No slide file was uploaded.");
  }

  await mkdir(uploadDir, { recursive: true });
  const id = randomUUID();
  const extension = extname(payload.fileName || "") || `.${extensionFromMime(parsed.mimeType)}`;
  const storedName = `${id}${extension}`;
  const storedPath = join(uploadDir, storedName);
  await writeFile(storedPath, parsed.buffer);

  const decks = await readSlideDecks();
  const deck = {
    id,
    createdAt: new Date().toISOString(),
    name: payload.name || payload.fileName || "Untitled deck",
    meetingTypeId: payload.meetingTypeId || "",
    notes: payload.notes || "",
    fileName: payload.fileName || storedName,
    mimeType: parsed.mimeType,
    size: parsed.buffer.length,
    url: `/uploads/${storedName}`
  };
  decks.unshift(deck);
  await writeJsonFile(slideDecksFile, decks.slice(0, 100));
  return deck;
}

async function saveMeeting(payload) {
  const meetings = await readMeetings();
  const meeting = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    title: payload.title || payload.meetingGoal || "Untitled meeting",
    useCase: payload.useCase || "",
    meetingGoal: payload.meetingGoal || "",
    slideNotes: payload.slideNotes || "",
    transcript: payload.transcript || "",
    notesState: payload.notesState || null,
    transcriptSegments: payload.transcriptSegments || [],
    insights: payload.insights || [],
    evidence: payload.evidence || []
  };
  meetings.unshift(meeting);
  await writeMeetings(meetings.slice(0, 100));
  return meeting;
}

async function analyzeWithOpenAI(payload) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return mockAnalysis(payload);

  const model = process.env.OPENAI_MODEL || "gpt-4.1-mini";
  const prompt = `You are a real-time customer meeting copilot for customer-facing sales, success, and discovery calls.

Analyze the screenshot, live transcript, and structured notes. Do not infer definitive emotions or private mental states. Use cautious, observable language. Prefer cues like: visible attention signals, slide pacing, questions asked, objections, confusion markers, silence, repeated concerns, and whether external proof would help.

Your job is to recommend the next useful move for the presenter. Good recommendations include: move to the next slide, pause and ask a check-in question, give a concrete example, simplify the explanation, restate the problem, ask discovery, or fetch credible statistics.

If the screenshot does not include people, focus on slide/content pacing and transcript context. If the screenshot includes faces, describe only observable behaviors such as "looking away" or "not visibly reacting"; never label emotions as facts.

Return only JSON with:
{
  "status": "live",
  "summary": string,
  "signals": string[],
  "cue": string,
  "talkTrack": string,
  "needsTavily": boolean,
  "tavilyQuery": string,
  "urgency": "low" | "medium" | "high",
  "actionType": "advance" | "pause" | "example" | "reframe" | "evidence" | "question",
  "confidence": number
}`;

  const body = {
    model,
    input: [
      {
        role: "user",
        content: [
          { type: "input_text", text: prompt },
          {
            type: "input_text",
            text: JSON.stringify({
              meetingGoal: payload.meetingGoal || "",
              slideNotes: payload.slideNotes || "",
              transcript: payload.transcript || "",
              recentTranscript: payload.recentTranscript || "",
              notesState: payload.notesState || {},
              activeSection: payload.notesState?.activeSection || null,
              runningSummary: payload.notesState?.runningSummary || "",
              previousInsights: payload.previousInsights || []
            })
          },
          ...(payload.image
            ? [
                {
                  type: "input_image",
                  image_url: payload.image
                }
              ]
            : [])
        ]
      }
    ],
    temperature: 0.2,
    max_output_tokens: 700
  };

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });

  const data = await response.json();
  if (!response.ok) {
    return {
      ...mockAnalysis(payload),
      status: "fallback",
      summary: `OpenAI request failed: ${data.error?.message || response.statusText}`
    };
  }

  const outputText =
    data.output_text ||
    data.output?.flatMap((item) => item.content || []).map((part) => part.text || "").join("\n");
  const parsed = extractJson(outputText);
  return parsed || {
    ...mockAnalysis(payload),
    status: "fallback",
    summary: "OpenAI returned an unparseable response, so the app used local fallback logic."
  };
}

async function updateNotes(payload) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return mockNotesUpdate(payload);

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
      input: [
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: `You are Clairly's meeting note intelligence layer.

Maintain structured notes from incremental transcript windows. The transcript windows may overlap, so ignore repeated text. Track the active topic/section until the speaker clearly changes topic, then move the prior active section into completedSections.

Use these notes for coaching a presenter in a customer meeting. Capture:
- what the customer said
- open questions
- objections or uncertainty
- buying signals
- follow-up questions the presenter should ask

Return only JSON:
{
  "status": "live",
  "runningSummary": string,
  "activeSection": {
    "title": string,
    "summary": string,
    "bullets": string[],
    "openQuestions": string[],
    "objections": string[]
  },
  "completedSections": [
    {
      "title": string,
      "summary": string,
      "bullets": string[]
    }
  ],
  "coachSignals": string[],
  "suggestedFollowUps": string[],
  "needsImmediateCoach": boolean
}`
            },
            {
              type: "input_text",
              text: JSON.stringify({
                meetingGoal: payload.meetingGoal || "",
                slideNotes: payload.slideNotes || "",
                newTranscript: payload.newTranscript || "",
                notesState: payload.notesState || {}
              })
            }
          ]
        }
      ],
      temperature: 0.2,
      max_output_tokens: 900
    })
  });

  const data = await response.json();
  if (!response.ok) {
    return {
      ...mockNotesUpdate(payload),
      status: "fallback",
      message: data.error?.message || response.statusText
    };
  }

  const outputText =
    data.output_text ||
    data.output?.flatMap((item) => item.content || []).map((part) => part.text || "").join("\n");
  return extractJson(outputText) || {
    ...mockNotesUpdate(payload),
    status: "fallback",
    message: "OpenAI returned unparseable notes."
  };
}

async function prepareMeeting(payload) {
  const meetings = await readMeetings();
  const slideDecks = await readSlideDecks();
  const selectedDeck = slideDecks.find((deck) => deck.id === payload.slideDeckId);
  const relevantMemory = meetings.slice(0, 8).map((meeting) => ({
    title: meeting.title,
    createdAt: meeting.createdAt,
    meetingGoal: meeting.meetingGoal,
    slideNotes: meeting.slideNotes,
    notableCues: (meeting.insights || []).slice(0, 4).map((insight) => insight.cue || insight.summary)
  }));

  const fallback = {
    status: "mock",
    prepNotes: [
      "Start with the business problem before showing workflow details.",
      "Prepare one proof point for ROI and one concrete customer example.",
      "Add a check-in question before the pricing or impact slide."
    ],
    likelyQuestions: [
      "What proof do we have that this improves response time?",
      "How long does implementation take?",
      "What changes for the team day to day?"
    ],
    slideTips: [
      "Use fewer claims per slide and make the takeaway obvious.",
      "Put the metric or customer outcome in the title where possible."
    ]
  };

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return fallback;

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
      input: [
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: `You prepare presenters for customer meetings using prior meeting memory.

Return only JSON:
{
  "status": "live",
  "prepNotes": string[],
  "likelyQuestions": string[],
  "slideTips": string[]
}`
            },
            {
              type: "input_text",
              text: JSON.stringify({
                upcomingMeeting: {
                  meetingGoal: payload.meetingGoal || "",
                  useCase: payload.useCase || "",
                  slideNotes: payload.slideNotes || "",
                  audience: payload.audience || "",
                  selectedDeck
                },
                priorMeetings: relevantMemory
              })
            }
          ]
        }
      ],
      temperature: 0.2,
      max_output_tokens: 700
    })
  });

  const data = await response.json();
  if (!response.ok) return { ...fallback, status: "fallback" };

  const outputText =
    data.output_text ||
    data.output?.flatMap((item) => item.content || []).map((part) => part.text || "").join("\n");
  return extractJson(outputText) || { ...fallback, status: "fallback" };
}

async function tavilySearch({ query }) {
  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) {
    return {
      status: "mock",
      answer: "Tavily is not configured yet. Add TAVILY_API_KEY to get live, source-backed evidence.",
      results: [
        {
          title: "Mock evidence result",
          url: "https://docs.tavily.com/",
          content: "When configured, this card will show current statistics, source snippets, and URLs."
        }
      ]
    };
  }

  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      query,
      search_depth: "basic",
      include_answer: "basic",
      include_raw_content: false,
      max_results: 4,
      topic: "general",
      country: "united states"
    })
  });

  const data = await response.json();
  if (!response.ok) {
    return {
      status: "error",
      answer: data.error || data.message || "Tavily request failed.",
      results: []
    };
  }

  return {
    status: "live",
    answer: data.answer || "No answer returned.",
    results: data.results || []
  };
}

async function coachPractice(payload) {
  const apiKey = process.env.OPENAI_API_KEY;
  const recent = (payload.recentTranscript || "").trim();
  const full = (payload.fullTranscript || "").trim();
  const elapsedMs = Number(payload.elapsedMs || 0);
  const fillerCount = Number(payload.fillerCount || 0);

  if (!apiKey || !recent) {
    return { status: apiKey ? "empty" : "mock", cards: mockPracticeCards({ recent, fillerCount, elapsedMs }) };
  }

  const model = process.env.OPENAI_MODEL || "gpt-4.1-mini";
  const prompt = `You are a private real-time presentation coach. The presenter is rehearsing for a customer meeting or pitch. They cannot see the audience, only your feedback. Be specific, kind, and actionable. Never label emotions; describe observable speech behavior only.

You will receive: the most recent ~30s of speech, the full rehearsal transcript so far, elapsed seconds, and a filler-word count.

Return at most 2 short coaching cards focused on the highest-leverage thing to fix RIGHT NOW. Vary advice across calls — do not repeat yourself.

Card categories to consider (pick the 1-2 most relevant):
- pacing (too fast / too slow / no pauses)
- filler words (specific words, with a concrete substitute)
- structure (no clear hook, missing transition, burying the lead)
- clarity (jargon, run-on sentence, unclear antecedent)
- audience framing (no "you", abstract, no concrete example)
- confidence cues (hedging like "I think maybe sort of")
- delivery (monotone phrasing detectable from word choice/repetition)
- weak claim (the presenter asserted something — a stat, market trend, comparison, "studies show", a number — that would land harder with a real citation)

Tone field rules:
- "bad" only if the issue blocks comprehension or trust
- "warn" if it's a tightening opportunity
- "ok" if you're reinforcing something they did well

EVIDENCE (high priority): If the recent transcript contains ANY of the following, you MUST emit one card with needsEvidence=true and a specific evidenceQuery (under 12 words):
- a percentage (e.g. "73%", "two thirds")
- a money figure (e.g. "$2B market", "billion dollar")
- a multiplier or growth rate (e.g. "10x", "growing 40% YoY", "CAGR")
- a reference to studies, research, surveys, reports, or "according to"
- a market-size, market-share, or competitive comparison claim
- recent news or current-events reference

The evidence card should affirm the claim is strong AND offer to back it up. Body text should be like "Strong stat — let me pull a citation so you can quote a source live." Tone="ok". Always set needsEvidence=true and evidenceQuery in this case. The system will fetch live sources via Tavily and attach them to your card.

Never set needsEvidence for opinions, delivery feedback, or pacing notes.

Return ONLY JSON:
{
  "cards": [
    {
      "headline": "short imperative (max 6 words)",
      "body": "1-2 sentences with a specific fix or example",
      "tone": "ok" | "warn" | "bad",
      "needsEvidence": boolean,
      "evidenceQuery": string
    }
  ]
}`;

  const body = {
    model,
    input: [
      {
        role: "user",
        content: [
          { type: "input_text", text: prompt },
          {
            type: "input_text",
            text: JSON.stringify({
              recentTranscript: recent,
              fullTranscript: full.slice(-2000),
              elapsedSeconds: Math.round(elapsedMs / 1000),
              fillerCount
            })
          }
        ]
      }
    ],
    temperature: 0.6,
    max_output_tokens: 400
  };

  try {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) return { status: "error", cards: mockPracticeCards({ recent, fillerCount, elapsedMs }) };
    const outputText =
      data.output_text ||
      data.output?.flatMap((item) => item.content || []).map((part) => part.text || "").join("\n");
    const parsed = extractJson(outputText);
    if (parsed?.cards?.length) {
      const cards = await attachEvidence(parsed.cards);
      return { status: "live", cards };
    }
    return { status: "fallback", cards: await attachEvidence(mockPracticeCards({ recent, fillerCount, elapsedMs })) };
  } catch {
    return { status: "error", cards: await attachEvidence(mockPracticeCards({ recent, fillerCount, elapsedMs })) };
  }
}

async function attachEvidence(cards = []) {
  const enriched = await Promise.all(
    cards.map(async (card) => {
      if (!card?.needsEvidence || !card.evidenceQuery) return card;
      try {
        const ev = await tavilySearch({ query: card.evidenceQuery });
        return {
          ...card,
          evidence: {
            status: ev.status,
            answer: ev.answer || "",
            results: (ev.results || []).slice(0, 2).map((r) => ({
              title: r.title || r.url || "Source",
              url: r.url || "",
              content: (r.content || "").slice(0, 240)
            }))
          }
        };
      } catch {
        return card;
      }
    })
  );
  return enriched;
}

function mockPracticeCards({ recent, fillerCount, elapsedMs }) {
  const cards = [];
  if (fillerCount > 5) {
    cards.push({
      headline: "Trim filler words",
      body: `You've used ~${fillerCount} fillers. Replace "um/uh/like" with a half-second pause — silence reads as confidence.`,
      tone: "warn"
    });
  }
  const words = recent.split(/\s+/).filter(Boolean).length;
  if (words > 70) {
    cards.push({
      headline: "Shorter sentences",
      body: "Last burst was long and unbroken. Land a point, pause, then move on.",
      tone: "warn"
    });
  } else if (words < 8 && elapsedMs > 8000) {
    cards.push({
      headline: "Pick up the pace",
      body: "Long quiet stretch. Try voicing your thought out loud as you'd say it to a customer.",
      tone: "ok"
    });
  }
  const claimSignals = [
    /\bstudies?\s+show/i, /\bresearch\s+(shows|says|finds)/i, /\baccording\s+to/i,
    /\b\d{1,3}\s*(%|percent)/i, /\b\d+x\b/i, /\b(billion|million|trillion)\b/i,
    /\bmarket\s+(size|share|cap)/i, /\bgrowing\s+(at|by)/i, /\bcagr\b/i,
    /\bsurvey\b/i, /\breport\s+(found|shows|says)/i, /\bindustry\s+average/i
  ];
  const matched = claimSignals.find((re) => re.test(recent));
  if (matched) {
    const snippet = (recent.match(/.{0,80}(studies show|research|according to|\d+%|\d+ ?percent|\d+x|billion|million|trillion|market size|cagr|survey|industry average).{0,80}/i) || [])[0] || recent.slice(-120);
    cards.push({
      headline: "Back this up live",
      body: `You made a claim that lands harder with a citation. I can pull a stat or news source — fetching evidence now.`,
      tone: "warn",
      needsEvidence: true,
      evidenceQuery: snippet.replace(/[^\w\s%]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120)
    });
  }
  if (!cards.length) {
    cards.push({
      headline: "Solid pacing",
      body: "Cadence and clarity are landing. Keep the energy through the next slide.",
      tone: "ok"
    });
  }
  return cards;
}

async function transcribeAudio({ audio, mimeType = "audio/webm" }) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return {
      status: "mock",
      text: "",
      message: "OpenAI is not configured. Add OPENAI_API_KEY to transcribe meeting audio."
    };
  }

  const parsed = parseDataUrl(audio);
  if (!parsed?.buffer?.length) {
    return {
      status: "empty",
      text: "",
      message: "No audio was received for transcription."
    };
  }

  const resolvedMime = parsed.mimeType || mimeType;
  const form = new FormData();
  const file = new Blob([parsed.buffer], { type: resolvedMime });
  form.append("file", file, `meeting-audio.${extensionFromMime(resolvedMime)}`);
  form.append("model", process.env.OPENAI_TRANSCRIBE_MODEL || "gpt-4o-mini-transcribe");
  form.append("response_format", "json");

  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`
    },
    body: form
  });

  const data = await response.json();
  if (!response.ok) {
    return {
      status: "error",
      text: "",
      message: data.error?.message || response.statusText
    };
  }

  return {
    status: "live",
    text: data.text || "",
    message: ""
  };
}

async function handleApi(req, res) {
  try {
    if (req.url === "/api/status" && req.method === "GET") {
      sendJson(res, 200, configStatus());
      return;
    }

    if (req.url === "/api/meetings" && req.method === "GET") {
      sendJson(res, 200, { meetings: await readMeetings() });
      return;
    }

    if (req.url === "/api/meeting-types" && req.method === "GET") {
      sendJson(res, 200, { meetingTypes: await readMeetingTypes() });
      return;
    }

    if (req.url === "/api/slides" && req.method === "GET") {
      sendJson(res, 200, { slideDecks: await readSlideDecks() });
      return;
    }

    if (req.url === "/api/session" && req.method === "GET") {
      sendJson(res, 200, getActiveSession());
      return;
    }

    const body = req.method === "POST" ? await readJson(req) : {};
    if (req.url === "/api/analyze" && req.method === "POST") {
      const insight = await analyzeWithOpenAI(body);
      sendJson(res, 200, insight);
      return;
    }

    if (req.url === "/api/tavily" && req.method === "POST") {
      const evidence = await tavilySearch(body);
      sendJson(res, 200, evidence);
      return;
    }

    if (req.url === "/api/transcribe" && req.method === "POST") {
      const transcript = await transcribeAudio(body);
      sendJson(res, 200, transcript);
      return;
    }

    if (req.url === "/api/coach/practice" && req.method === "POST") {
      const cards = await coachPractice(body);
      sendJson(res, 200, cards);
      return;
    }

    if (req.url === "/api/notes/update" && req.method === "POST") {
      const notes = await updateNotes(body);
      sendJson(res, 200, notes);
      return;
    }

    if (req.url === "/api/session" && req.method === "POST") {
      sendJson(res, 200, updateActiveSession(body));
      return;
    }

    if (req.url === "/api/meetings" && req.method === "POST") {
      const meeting = await saveMeeting(body);
      sendJson(res, 200, { meeting });
      return;
    }

    if (req.url === "/api/prepare" && req.method === "POST") {
      const prep = await prepareMeeting(body);
      sendJson(res, 200, prep);
      return;
    }

    if (req.url === "/api/meeting-types" && req.method === "POST") {
      const meetingType = await saveMeetingType(body);
      sendJson(res, 200, { meetingType });
      return;
    }

    if (req.url === "/api/slides" && req.method === "POST") {
      const slideDeck = await saveSlideDeck(body);
      sendJson(res, 200, { slideDeck });
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (error) {
    sendJson(res, 500, { error: error.message });
  }
}

async function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const isExtensionAsset = url.pathname.startsWith("/extension/");
  const isUploadAsset = url.pathname.startsWith("/uploads/");
  const rootDir = isExtensionAsset ? extensionDir : isUploadAsset ? uploadDir : publicDir;
  const pathname =
    url.pathname === "/"
      ? "/index.html"
      : url.pathname.replace(/^\/extension/, "").replace(/^\/uploads/, "");
  const safePath = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  const filePath = join(rootDir, safePath);

  try {
    const content = await readFile(filePath);
    res.writeHead(200, {
      "Content-Type": mimeTypes[extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    res.end(content);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

createServer((req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    });
    res.end();
    return;
  }

  if (req.url?.startsWith("/api/")) {
    handleApi(req, res);
    return;
  }
  serveStatic(req, res);
}).listen(port, host, () => {
  console.log(`Clairly running at http://${host}:${port}`);
  const status = configStatus();
  console.log(`OpenAI: ${status.openaiConfigured ? `configured (${status.openaiModel})` : "missing; using mock mode"}`);
  console.log(`Tavily: ${status.tavilyConfigured ? "configured" : "missing; evidence cards use mock mode"}`);
});
