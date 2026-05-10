const { app, BrowserWindow, screen, desktopCapturer, session } = require("electron");
const { spawn } = require("node:child_process");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const BACKEND_URL = "http://127.0.0.1:5173";

let serverProcess = null;
let coachWindow = null;

function startBackend() {
  serverProcess = spawn(process.execPath, [path.join(ROOT, "server.mjs")], {
    cwd: ROOT,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: "inherit"
  });
  serverProcess.on("exit", (code) => {
    console.log(`backend exited ${code}`);
  });
}

async function waitForBackend(timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BACKEND_URL}/api/status`);
      if (res.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

function createCoachWindow() {
  const display = screen.getPrimaryDisplay();
  const width = 380;
  const height = 560;

  coachWindow = new BrowserWindow({
    width,
    height,
    x: display.workArea.x + display.workArea.width - width - 24,
    y: display.workArea.y + 24,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    hasShadow: false,
    titleBarStyle: "hidden",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  // KEY: hide from screen capture (Meet, Zoom, QuickTime, ScreenCaptureKit)
  coachWindow.setContentProtection(true);
  coachWindow.setAlwaysOnTop(true, "screen-saver");
  coachWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  coachWindow.loadURL(`${BACKEND_URL}/practice.html`);

  coachWindow.on("closed", () => {
    coachWindow = null;
  });
}

app.whenReady().then(async () => {
  // Wire getDisplayMedia: auto-pick the first screen so Live Mode "just works"
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({
          types: ["screen", "window"],
          thumbnailSize: { width: 0, height: 0 }
        });
        const primary = sources.find((s) => s.id.startsWith("screen:")) || sources[0];
        if (!primary) return callback({});
        callback({ video: primary, audio: "loopback" });
      } catch (err) {
        console.error("display media handler", err);
        callback({});
      }
    },
    { useSystemPicker: true }
  );

  startBackend();
  const ok = await waitForBackend();
  if (!ok) {
    console.error("backend never started");
  }
  createCoachWindow();
});

app.on("window-all-closed", () => {
  if (serverProcess) serverProcess.kill();
  app.quit();
});

app.on("before-quit", () => {
  if (serverProcess) serverProcess.kill();
});
