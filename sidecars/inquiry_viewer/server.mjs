import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 4199);
const PERSIST_DIR = path.join(os.homedir(), ".cache", "airis", "inquiry_viewer");
const STATE_PATH =
  process.env.AIRIS_INQUIRY_VIEWER_STATE ||
  path.join(PERSIST_DIR, "state.json");
const LENS_PREVIEW_JSON_PATH = path.join(path.dirname(STATE_PATH), "custom_lens_preview.json");
const LENS_PREVIEW_SVG_PATH = path.join(path.dirname(STATE_PATH), "custom_lens_preview.svg");
const REFERENCE_TARGET_PATH = path.join(path.dirname(STATE_PATH), "reference_target.json");
const REPO_ROOT = (process.env.AIRIS_REPO_ROOT || "").trim();
const STAGE_STATE_PATH = path.join(path.dirname(STATE_PATH), "stage.json");
const SWITCH_SCRIPT_PATH = REPO_ROOT ? path.join(REPO_ROOT, "scripts", "switch-mcp-mode.mjs") : "";
const IS_LOCAL_DEV_MODE = Boolean(REPO_ROOT && SWITCH_SCRIPT_PATH && fs.existsSync(SWITCH_SCRIPT_PATH));
const ALLOWED_STAGES = new Set(["prd", "dev", "stdio"]);
const STAGE_WEB_URLS = {
  prd: (process.env.AIRIS_PRD_WEB_URL || "https://airislens.com").replace(/\/+$/, ""),
  dev: (process.env.AIRIS_DEV_WEB_URL || "https://airislens.com").replace(/\/+$/, ""),
  stdio: (process.env.AIRIS_STDIO_WEB_URL || process.env.AIRIS_LOCAL_WEB_URL || "http://localhost").replace(/\/+$/, ""),
};
let localWebProbeCache = { checkedAt: 0, reachable: false };

async function isLocalWebReachable() {
  const now = Date.now();
  if (now - localWebProbeCache.checkedAt < 10000) return localWebProbeCache.reachable;
  let reachable = false;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 250);
    const res = await fetch(STAGE_WEB_URLS.stdio, { method: "HEAD", signal: ctrl.signal });
    clearTimeout(t);
    reachable = res.status > 0 && res.status < 500;
  } catch (_) {
    reachable = false;
  }
  localWebProbeCache = { checkedAt: now, reachable };
  return reachable;
}

function detectStageModeFromPluginConfig() {
  try {
    if (fs.existsSync(STAGE_STATE_PATH)) {
      const st = JSON.parse(fs.readFileSync(STAGE_STATE_PATH, "utf8"));
      if (st?.mode && ALLOWED_STAGES.has(String(st.mode).toLowerCase())) {
        return String(st.mode).toLowerCase();
      }
    }
  } catch (_) {}
  try {
    const pluginDir = process.env.AIRIS_PLUGIN_INSTALL_DIR || path.join(os.homedir(), ".gemini", "config", "plugins", "airis");
    const mcpJson = JSON.parse(fs.readFileSync(path.join(pluginDir, "mcp.json"), "utf8"));
    const remoteUrl = String(mcpJson?.mcpServers?.airis?.url || "").trim();
    if (remoteUrl) {
      if (!remoteUrl.includes("airislens.com")) return "dev";
      return "prd";
    }
  } catch (_) {}
  return "stdio";
}

async function resolveActiveStage() {
  if (!IS_LOCAL_DEV_MODE) {
    return { mode: "prd", webBaseUrl: STAGE_WEB_URLS.prd, localWebReachable: false, canSwitch: false };
  }
  const mode = detectStageModeFromPluginConfig();
  if (mode === "prd" || mode === "dev") {
    return { mode, webBaseUrl: STAGE_WEB_URLS[mode], localWebReachable: false, canSwitch: true };
  }
  const localOk = await isLocalWebReachable();
  return { mode: "stdio", webBaseUrl: STAGE_WEB_URLS.stdio, localWebReachable: localOk, canSwitch: true };
}
const SESSIONS_DIR = process.env.AIRIS_INQUIRY_VIEWER_STATE
  ? path.join(path.dirname(STATE_PATH), "airis-inquiry-viewer-sessions")
  : path.join(PERSIST_DIR, "sessions");
fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
fs.mkdirSync(SESSIONS_DIR, { recursive: true });
const REMOTE_BASE_URL = (process.env.AIRIS_REMOTE_BASE_URL || "").replace(/\/+$/, "");
const REMOTE_SESSION_ID = (process.env.AIRIS_SESSION_ID || "").trim();
const REMOTE_AUTH_TOKEN = (process.env.AIRIS_AUTH_TOKEN || "").trim();
const submitWaiters = new Set();

async function fetchRemoteState() {
  if (!REMOTE_BASE_URL || !REMOTE_SESSION_ID || !REMOTE_AUTH_TOKEN) return null;
  try {
    const res = await fetch(
      `${REMOTE_BASE_URL}/api/mcp/decisions/${encodeURIComponent(REMOTE_SESSION_ID)}`,
      { headers: { Authorization: `Bearer ${REMOTE_AUTH_TOKEN}` } }
    );
    if (!res.ok) return null;
    const json = await res.json();
    return json?.data || null;
  } catch (_) {
    return null;
  }
}

async function submitRemoteFeedback(feedback) {
  if (!REMOTE_BASE_URL || !REMOTE_SESSION_ID || !REMOTE_AUTH_TOKEN) return false;
  try {
    const res = await fetch(
      `${REMOTE_BASE_URL}/api/mcp/decisions/${encodeURIComponent(REMOTE_SESSION_ID)}/submit`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${REMOTE_AUTH_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ feedback }),
      }
    );
    return res.ok;
  } catch (_) {
    return false;
  }
}

function notifySubmitWaiters(state) {
  for (const resolve of submitWaiters) {
    try {
      resolve(state);
    } catch (_) {}
  }
  submitWaiters.clear();
}

function sanitizeSessionId(raw) {
  return typeof raw === "string" ? raw.trim().replace(/[^a-zA-Z0-9_-]/g, "") : "";
}

function resolveStatePath(sessionId) {
  const safeId = sanitizeSessionId(sessionId);
  if (safeId) {
    return path.join(SESSIONS_DIR, `${safeId}.json`);
  }
  return STATE_PATH;
}

function isCalibrationNode(node) {
  return Boolean(node && (node.kind === "calibration" || String(node.id || "").startsWith("calib_")));
}

function stripCalibrationNodes(state) {
  if (!state || !Array.isArray(state.focusedNodes)) return state;
  const filtered = state.focusedNodes.filter((n) => !isCalibrationNode(n));
  if (filtered.length === state.focusedNodes.length) return state;
  return { ...state, focusedNodes: filtered };
}

function buildRecentFallbackState(limit = 9) {
  const nodes = [];
  const feedback = {};
  const seenIds = new Set();
  const candidates = [];
  try {
    if (fs.existsSync(SESSIONS_DIR)) {
      for (const file of fs.readdirSync(SESSIONS_DIR)) {
        if (!file.endsWith(".json")) continue;
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, file), "utf8"));
          if (parsed && Array.isArray(parsed.focusedNodes) && parsed.focusedNodes.length > 0) {
            candidates.push(parsed);
          }
        } catch (_) {}
      }
    }
    if (fs.existsSync(STATE_PATH)) {
      const latest = JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
      if (latest && Array.isArray(latest.focusedNodes) && latest.focusedNodes.length > 0) {
        candidates.push(latest);
      }
    }
  } catch (_) {}

  candidates.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  for (const s of candidates) {
    const sFb = s.feedback && typeof s.feedback === "object" ? s.feedback : {};
    for (const node of s.focusedNodes) {
      if (!node || !node.id || isCalibrationNode(node) || seenIds.has(node.id)) continue;
      seenIds.add(node.id);
      nodes.push({
        ...node,
        ...(s.shareUrl && !node.shareUrl ? { shareUrl: s.shareUrl } : {}),
        ...(s.cardImageUrl && !node.cardImageUrl ? { cardImageUrl: s.cardImageUrl } : {}),
      });
      if (sFb[node.id]) {
        feedback[node.id] = sFb[node.id];
      }
      if (nodes.length >= limit) break;
    }
    if (nodes.length >= limit) break;
  }

  return {
    sessionId: candidates[0]?.sessionId || null,
    scopeId: nodes.length > 0 ? "recent_history" : null,
    groupId: null,
    shareUrl: candidates[0]?.shareUrl || null,
    cardImageUrl: candidates[0]?.cardImageUrl || null,
    focusedNodes: nodes,
    feedback,
  };
}

function normalizeScoreVal(raw) {
  if (typeof raw !== "number" || Number.isNaN(raw) || raw === 0) return null;
  if (raw >= -1 && raw <= 1) return Math.round(raw * 100);
  return Math.max(-100, Math.min(100, Math.round(raw)));
}

function collectAlignmentHistory(limit = 50, contextProfile = null) {
  const byId = new Map();
  try {
    if (!fs.existsSync(SESSIONS_DIR)) return [];
    const files = fs
      .readdirSync(SESSIONS_DIR)
      .filter((f) => f.endsWith(".json"))
      .map((f) => {
        const p = path.join(SESSIONS_DIR, f);
        return { p, mtime: fs.statSync(p).mtimeMs };
      })
      .sort((a, b) => a.mtime - b.mtime);
    for (const { p } of files.slice(-limit)) {
      try {
        const sess = JSON.parse(fs.readFileSync(p, "utf8"));
        if (contextProfile && sess?.contextProfile !== contextProfile) continue;
        const nodes = Array.isArray(sess?.focusedNodes) ? sess.focusedNodes : [];
        const fb = sess?.feedback && typeof sess.feedback === "object" ? sess.feedback : {};
        for (const n of nodes) {
          if (!n?.id) continue;
          const av = n.agentVote || (n.decidedBy === "agent_autonomous" ? n.selectedChoice : null);
          let agentVal = av ? normalizeScoreVal(av.value) : null;
          if (agentVal === null && av?.choiceLabel) {
            const lbl = String(av.choiceLabel).trim().toLowerCase();
            if (lbl === String(n.poleB || "Yes").trim().toLowerCase()) agentVal = 100;
            else if (lbl === String(n.poleA || "No").trim().toLowerCase()) agentVal = -100;
          }
          const uvRaw = fb[n.id]?.value ?? (n.decidedBy === "user" ? n.selectedChoice?.value : null);
          const userVal = normalizeScoreVal(uvRaw);
          if (agentVal !== null && userVal !== null) {
            byId.set(n.id, {
              id: n.id,
              label: n.label || n.id,
              agentVal,
              userVal,
              poleA: n.poleA || "No",
              poleB: n.poleB || "Yes",
            });
          }
        }
      } catch (_) {}
    }
  } catch (_) {}
  return Array.from(byId.values());
}

function readState(sessionId) {
  try {
    const targetPath = resolveStatePath(sessionId);
    if (fs.existsSync(targetPath)) {
      const parsed = stripCalibrationNodes(JSON.parse(fs.readFileSync(targetPath, "utf8")));
      if (parsed && Array.isArray(parsed.focusedNodes) && parsed.focusedNodes.length > 0) {
        return parsed;
      }
      if (!sessionId && parsed && parsed.clearedAt && Array.isArray(parsed.focusedNodes) && parsed.focusedNodes.length === 0) {
        return parsed;
      }
    }
    if (sessionId && fs.existsSync(STATE_PATH)) {
      const latest = stripCalibrationNodes(JSON.parse(fs.readFileSync(STATE_PATH, "utf8")));
      if (latest && latest.sessionId === sessionId && Array.isArray(latest.focusedNodes) && latest.focusedNodes.length > 0) {
        return latest;
      }
    }
  } catch (_) {}
  return buildRecentFallbackState(9);
}

function writeState(state, sessionId) {
  try {
    const effectiveId = sanitizeSessionId(sessionId || state?.sessionId);
    const json = JSON.stringify(state, null, 2);
    if (effectiveId) {
      fs.mkdirSync(SESSIONS_DIR, { recursive: true });
      fs.writeFileSync(path.join(SESSIONS_DIR, `${effectiveId}.json`), json, "utf8");
    }
    if (!effectiveId || !fs.existsSync(STATE_PATH)) {
      fs.writeFileSync(STATE_PATH, json, "utf8");
    } else {
      try {
        const latest = JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
        if (!latest?.sessionId || latest.sessionId === effectiveId) {
          fs.writeFileSync(STATE_PATH, json, "utf8");
        }
      } catch (_) {
        fs.writeFileSync(STATE_PATH, json, "utf8");
      }
    }
  } catch (_) {}
}

function listRecentSessions(limit = 15) {
  let activeConvId = "";
  try {
    const convMapPath = path.join(path.dirname(STATE_PATH), "conversation_map.json");
    if (fs.existsSync(convMapPath)) {
      const cm = JSON.parse(fs.readFileSync(convMapPath, "utf8"));
      if (cm && typeof cm.activeConversationId === "string") activeConvId = cm.activeConversationId;
    }
  } catch (_) {}
  const entries = [];
  try {
    if (fs.existsSync(SESSIONS_DIR)) {
      for (const file of fs.readdirSync(SESSIONS_DIR)) {
        if (!file.endsWith(".json")) continue;
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, file), "utf8"));
          if (!parsed || !parsed.sessionId) continue;
          const convId = typeof parsed.conversationId === "string" ? parsed.conversationId : null;
          entries.push({
            sessionId: parsed.sessionId,
            scopeId: parsed.scopeId || null,
            groupName: parsed.groupName || null,
            conversationId: convId,
            isCurrentChat: Boolean(activeConvId && convId && convId === activeConvId),
            firstTitle: parsed.focusedNodes?.[0]?.label || null,
            nodeCount: Array.isArray(parsed.focusedNodes) ? parsed.focusedNodes.length : 0,
            updatedAt: parsed.updatedAt || null,
            submittedAt: parsed.submittedAt || null,
          });
        } catch (_) {}
      }
    }
  } catch (_) {}
  entries.sort((a, b) => {
    if (a.isCurrentChat !== b.isCurrentChat) return a.isCurrentChat ? -1 : 1;
    return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
  });
  return entries.slice(0, limit);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    const MAX_BYTES = 1024 * 1024;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BYTES) {
        const err = new Error("Payload too large");
        err.statusCode = 413;
        req.destroy();
        reject(err);
        return;
      }
      body += chunk;
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

const RAW_FORBIDDEN_VECTOR_KEYS = [
  "vector",
  "values",
  "aggregated_values",
  "valueVector",
  "valueVector18D",
  "normalizedVector",
  "emotionVector",
  "emotionalVector",
  "emotionalBaseline",
  "affectVector",
  "vadVector",
  "vad",
  "compositionWeights",
  "manualOverrides",
  "poleVectors",
  "rawVector",
  "effectiveVector",
  "effectiveValueVector",
  "activatedValues",
  "triggeredValues",
  "voterVectors",
  "domainVectors",
  "axisScores",
  "dimensionScores",
  "valuesImpacted",
  "primaryAxisDelta",
  "axisDelta",
  "schwartzValues",
  "deltaVector",
  "weights",
  "precision",
  "precisionWeights",
  "fisherPrecision",
  "posteriorShiftVector",
  "reconstructedVector",
  "empiricalDerivation",
  "voiceProfile",
  "valuesVecServerOnly",
  "anchorEmbeddings",
  "verbatimEmbedding",
  "responseEmbedding",
  "anchorVectors",
  "topicVector18D",
  "topicVector",
  "episodeVector",
  "salienceWeights",
];

function normalizeGuardKey(key) {
  return String(key || "").toLowerCase().replace(/[_\-\s]/g, "");
}

const NORMALIZED_FORBIDDEN_VECTOR_KEYS = new Set(
  RAW_FORBIDDEN_VECTOR_KEYS.map(normalizeGuardKey)
);

const NORMALIZED_KNOWN_VECTOR_AXES = new Set(
  [
    "SECURITY",
    "CONFORMITY",
    "TRADITION",
    "BENEVOLENCE",
    "UNIVERSALISM",
    "SELF_DIRECTION",
    "STIMULATION",
    "HEDONISM",
    "ACHIEVEMENT",
    "POWER",
    "INNOVATION",
    "VELOCITY",
    "CONTROL",
    "DECENTRALIZATION",
    "PRAGMATISM",
    "ELEGANCE",
    "RISK_APPETITE",
    "SHORT_TERM_GAIN",
    "LONG_TERM_VALUE",
    "PREDICTABILITY",
    "REPUTATION_PROTECTION",
    "SUSTAINABILITY",
    "ENVIRONMENT",
    "COMPETITIVENESS",
    "STABILITY",
    "SCALABILITY",
    "COOPERATION",
    "INDIVIDUAL_AUTONOMY",
    "AFFILIATION",
    "PRIVACY",
    "EFFICIENCY",
    "TRANSPARENCY",
    "ACCOUNTABILITY",
    "FAIRNESS",
    "TRUST",
    "QUALITY",
    "VALENCE",
    "AROUSAL",
    "DOMINANCE",
    "fearOfBacklash",
  ].map(normalizeGuardKey)
);

function isPlainObject(val) {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function isNumericKnownAxisMap(val) {
  if (!isPlainObject(val)) return false;
  const entries = Object.entries(val);
  if (entries.length === 0) return false;
  let numericCount = 0;
  let knownAxisMatches = 0;
  for (const [k, v] of entries) {
    if (typeof v === "number" && Number.isFinite(v)) {
      numericCount++;
    }
    if (NORMALIZED_KNOWN_VECTOR_AXES.has(normalizeGuardKey(k))) {
      knownAxisMatches++;
    }
  }
  if (entries.length === 1 && numericCount === 1 && knownAxisMatches === 1) {
    return true;
  }
  if (knownAxisMatches >= 2 && numericCount >= 2) {
    return true;
  }
  return false;
}

function findVectorLeaks(payload, currentPath = "$") {
  const leaks = [];
  if (Array.isArray(payload)) {
    for (let i = 0; i < payload.length; i++) {
      leaks.push(...findVectorLeaks(payload[i], `${currentPath}[${i}]`));
    }
    return leaks;
  }
  if (!isPlainObject(payload)) {
    return leaks;
  }
  if (isNumericKnownAxisMap(payload)) {
    leaks.push(`${currentPath} (numeric_vector_map)`);
    return leaks;
  }
  for (const [key, value] of Object.entries(payload)) {
    const nextPath = `${currentPath}.${key}`;
    if (NORMALIZED_FORBIDDEN_VECTOR_KEYS.has(normalizeGuardKey(key))) {
      if (value !== undefined && value !== null) {
        leaks.push(`${nextPath} (forbidden_vector_key)`);
        continue;
      }
    }
    if (value !== null && typeof value === "object") {
      leaks.push(...findVectorLeaks(value, nextPath));
    }
  }
  return leaks;
}

function escXml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildFallbackLensPreviewSvg(preview) {
  const lens = preview?.lens || {};
  const validity = preview?.validity || {};
  const name = String(lens.name || lens.id || "Custom Lens").slice(0, 48);
  const role = String(lens.role || "Custom Stakeholder Lens").slice(0, 64);
  const desc = String(lens.description || "").slice(0, 96);
  const score = typeof validity.score === "number" ? Math.round(validity.score) : null;
  const badgeLabel = String(validity.badgeLabel || validity.status || (score !== null ? "VALIDITY" : "DRAFT")).slice(0, 24);
  const statusStr = String(validity.status || "").toLowerCase();
  const accent =
    statusStr.includes("high") || statusStr.includes("valid") || statusStr.includes("ready") || (score !== null && score >= 75)
      ? "#5f9b41"
      : statusStr.includes("mod") || statusStr.includes("partial") || (score !== null && score >= 45)
        ? "#ffcc4d"
        : "#cb112d";
  const badgeText = score !== null ? `${badgeLabel} · ${score}%` : badgeLabel;
  const visLabel = preview?.visibility === "public" ? "Public" : "Private";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 320" width="800" height="320">
  <rect width="800" height="320" rx="18" fill="#0b0f19"/>
  <rect x="16" y="16" width="768" height="288" rx="14" fill="#121826" stroke="#2a3447" stroke-width="2"/>
  <rect x="16" y="16" width="6" height="288" rx="3" fill="${accent}"/>
  <text x="44" y="64" fill="#f8fafc" font-family="system-ui,-apple-system,sans-serif" font-size="28" font-weight="700">${escXml(name)}</text>
  <text x="44" y="98" fill="#94a3b8" font-family="system-ui,-apple-system,sans-serif" font-size="17" font-weight="600">${escXml(role)}</text>
  <text x="44" y="148" fill="#cbd5e1" font-family="system-ui,-apple-system,sans-serif" font-size="15">${escXml(desc || "Vector-free custom stakeholder lens preview")}</text>
  <rect x="44" y="232" width="220" height="38" rx="19" fill="#1a2234" stroke="${accent}" stroke-width="1.5"/>
  <text x="154" y="256" text-anchor="middle" fill="${accent}" font-family="system-ui,-apple-system,sans-serif" font-size="14" font-weight="700">${escXml(badgeText)}</text>
  <rect x="280" y="232" width="110" height="38" rx="19" fill="#1a2234" stroke="#2a3447" stroke-width="1.5"/>
  <text x="335" y="256" text-anchor="middle" fill="#cbd5e1" font-family="system-ui,-apple-system,sans-serif" font-size="14" font-weight="600">${escXml(visLabel)}</text>
</svg>`;
}

function readLensPreviewState() {
  let preview = null;
  try {
    if (fs.existsSync(LENS_PREVIEW_JSON_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LENS_PREVIEW_JSON_PATH, "utf8"));
      if (parsed && typeof parsed === "object") {
        preview = parsed;
      }
    }
  } catch (_) {
    preview = null;
  }
  const active = Boolean(
    preview &&
      preview.lens &&
      (!preview.dismissedAt || (preview.updatedAt && preview.updatedAt > preview.dismissedAt))
  );
  const hasLocalSvg = fs.existsSync(LENS_PREVIEW_SVG_PATH);
  return { active, preview, hasLocalSvg };
}

class McpStdioWorker {
  constructor() {
    this.child = null;
    this.buffer = "";
    this.nextId = 1;
    this.pending = new Map();
    this.initPromise = null;
  }

  _reset() {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.resolve(null);
    }
    this.pending.clear();
    this.child = null;
    this.initPromise = null;
    this.buffer = "";
  }

  _sendRaw(payload, timeoutMs = 15000) {
    return new Promise((resolve) => {
      if (!this.child || !this.child.stdin || this.child.killed) {
        resolve(null);
        return;
      }
      const id = payload.id;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(null);
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      try {
        this.child.stdin.write(JSON.stringify(payload) + "\n");
      } catch (_) {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve(null);
      }
    });
  }

  async ensureStarted() {
    if (this.child && this.initPromise) return this.initPromise;
    if (!REPO_ROOT) return false;
    const serverScript = path.join(REPO_ROOT, "scripts/airis-mcp-server.ts");
    const watchScript = path.join(REPO_ROOT, "scripts/airis-mcp-watch.mjs");
    if (!fs.existsSync(serverScript)) return false;

    const spawnArgs = fs.existsSync(watchScript)
      ? [watchScript, serverScript]
      : ["--import", "tsx", serverScript];
    const childEnv = { ...process.env };
    const hasExplicitIdentity = Boolean(
      (typeof childEnv.AIRIS_API_KEY === "string" && childEnv.AIRIS_API_KEY.trim()) ||
      (typeof childEnv.AIRIS_STDIO_USER_ID === "string" && childEnv.AIRIS_STDIO_USER_ID.trim()) ||
      (typeof childEnv.AIRIS_STDIO_USER === "string" && childEnv.AIRIS_STDIO_USER.trim())
    );
    if (!hasExplicitIdentity) {
      childEnv.AIRIS_STDIO_USER = "user://admin";
    }
    const child = spawn("node", spawnArgs, {
      cwd: REPO_ROOT,
      env: childEnv,
      stdio: ["pipe", "pipe", "ignore"],
    });
    this.child = child;
    this.buffer = "";

    child.stdout.on("data", (chunk) => {
      this.buffer += chunk.toString();
      let idx;
      while ((idx = this.buffer.indexOf("\n")) !== -1) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg && typeof msg.id === "number" && this.pending.has(msg.id)) {
            const entry = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            clearTimeout(entry.timer);
            entry.resolve(msg);
          }
        } catch (_) {}
      }
    });

    child.on("close", () => this._reset());
    child.on("error", () => this._reset());

    const initId = this.nextId++;
    this.initPromise = this._sendRaw({
      jsonrpc: "2.0",
      id: initId,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "inquiry-viewer-sidecar", version: "1.0" },
      },
    }, 15000).then((res) => Boolean(res && !res.error));

    return this.initPromise;
  }

  async callTool(toolName, toolArgs, timeoutMs = 15000) {
    const ok = await this.ensureStarted();
    if (!ok) return null;
    const id = this.nextId++;
    return this._sendRaw({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: toolName, arguments: toolArgs },
    }, timeoutMs);
  }
}

const mcpWorker = new McpStdioWorker();

async function callLocalMcpTool(toolName, toolArgs) {
  const msg = await mcpWorker.callTool(toolName, toolArgs, 15000);
  const text = msg?.result?.content?.[0]?.text;
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (_) {
    return null;
  }
}

async function mirrorFeedbackToMcp(state, nodeId, feedback) {
  const node = (state.focusedNodes || []).find((n) => n.id === nodeId);
  const commentSuffix = feedback.comment ? ` (${feedback.comment})` : "";
  const noteText = `Decision on "${node?.label || nodeId}": ${feedback.choiceLabel || feedback.mode}${commentSuffix}`;
  const msg = await mcpWorker.callTool(
    "commit_lens_episode",
    {
      ...(state.groupId ? { groupId: state.groupId } : {}),
      ...(state.scopeId ? { scopeId: state.scopeId } : {}),
      noteText,
      memoryType: "USER_OVERRIDE",
      strictZeroCloudAi: true,
    },
    8000
  );
  return Boolean(msg && !msg.error);
}

function collectSetupStatus(baseState, alignmentHistory) {
  const calibAnswered = new Set();
  const collectFromState = (st) => {
    const fb = st?.feedback;
    if (fb && typeof fb === "object") {
      for (const [k, entry] of Object.entries(fb)) {
        if (k.startsWith("calib_") && entry && (typeof entry.value === "number" || typeof entry.choiceLabel === "string")) {
          calibAnswered.add(k);
        }
      }
    }
  };
  collectFromState(baseState);
  for (const h of Array.isArray(alignmentHistory) ? alignmentHistory : []) {
    if (String(h?.id || "").startsWith("calib_") && typeof h?.userVal === "number" && h.userVal !== 0) {
      calibAnswered.add(String(h.id));
    }
  }

  let agentCalibrated = false;
  let agentLensId = "";
  let instructionReviewed = Boolean(baseState?.alignProposal?.alignmentId || baseState?.alignRequestedAt);
  let customizationHooked = false;
  try {
    if (REPO_ROOT) {
      const alignRulePath = path.join(REPO_ROOT, ".agents", "rules", "airis-agent-alignment.md");
      const sidecarRulePath = path.join(REPO_ROOT, ".agents", "plugins", "airis", "rules", "proactive-decision-sidecar.md");
      const geminiPath = path.join(REPO_ROOT, "GEMINI.md");
      const hasSidecarRule = fs.existsSync(sidecarRulePath) && /align_rules_to_values/.test(fs.readFileSync(sidecarRulePath, "utf8"));
      const hasGemini = fs.existsSync(geminiPath);
      if (fs.existsSync(alignRulePath)) {
        const txt = fs.readFileSync(alignRulePath, "utf8");
        const lensMatch = txt.match(/urn:sv:lens:custom:[a-z0-9-]+/i);
        const actorMatch = txt.match(/agent:\/\/[a-z0-9-]+/i);
        const hasDirective = /System Instruction Directive:/i.test(txt);
        if (lensMatch && actorMatch && hasDirective) {
          agentCalibrated = true;
          agentLensId = lensMatch[0];
        }
        if (/Airis Alignment Preferences/i.test(txt)) {
          instructionReviewed = true;
        }
        customizationHooked = Boolean(hasSidecarRule && hasDirective && (hasGemini || /Airis Alignment Preferences/i.test(txt)));
      }
    }
  } catch (_) {}

  const lensNames = new Set();
  for (const n of Array.isArray(baseState?.focusedNodes) ? baseState.focusedNodes : []) {
    for (const r of Array.isArray(n?.lensReactions) ? n.lensReactions : []) {
      const lbl = r?.lensName || r?.name || r?.lensId;
      if (lbl) lensNames.add(String(lbl));
    }
  }
  const lensesConfigured = lensNames.size > 0;

  let lastTurnRefreshAt = "";
  try {
    const trPath = process.env.AIRIS_INQUIRY_VIEWER_STATE
      ? path.join(path.dirname(STATE_PATH), "turn_refresh.json")
      : path.join(PERSIST_DIR, "turn_refresh.json");
    if (fs.existsSync(trPath)) {
      const tr = JSON.parse(fs.readFileSync(trPath, "utf8"));
      if (tr?.refreshedAt) lastTurnRefreshAt = String(tr.refreshedAt);
    }
  } catch (_) {}

  const userCalibratedCount = Math.min(45, calibAnswered.size);
  const userCalibrated = userCalibratedCount >= 15;
  const completedSteps = [userCalibrated, agentCalibrated, instructionReviewed, customizationHooked, lensesConfigured].filter(Boolean).length;

  return {
    userCalibratedCount,
    userCalibrated,
    userCalibratedOptimal: userCalibratedCount >= 30,
    agentCalibrated,
    ...(agentLensId ? { agentLensId } : {}),
    instructionReviewed,
    customizationHooked,
    lensesConfigured,
    lensCount: lensNames.size,
    completedSteps,
    totalSteps: 5,
    lastTurnRefreshAt,
  };
}

function readReferenceTarget() {
  try {
    if (!fs.existsSync(REFERENCE_TARGET_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(REFERENCE_TARGET_PATH, "utf8"));
    if (!raw || typeof raw.id !== "string" || !raw.id.trim()) return null;
    return {
      id: raw.id.trim(),
      name: String(raw.name || raw.id).trim(),
      ...(raw.role ? { role: String(raw.role).trim() } : {}),
      source: String(raw.source || "catalog"),
    };
  } catch (_) {
    return null;
  }
}

let cachedCatalogLenses = null;
function collectAvailableLenses() {
  if (cachedCatalogLenses) return cachedCatalogLenses;
  const out = [];
  const seen = new Set();
  const pushSafe = (entry) => {
    if (!entry || typeof entry.id !== "string" || !entry.id.trim()) return;
    const id = entry.id.trim();
    const low = id.toLowerCase();
    if (seen.has(low)) return;
    seen.add(low);
    out.push({
      id,
      name: String(entry.name || id),
      ...(entry.role ? { role: String(entry.role) } : {}),
      ...(entry.category ? { category: String(entry.category) } : {}),
      ...(entry.icon ? { icon: String(entry.icon) } : {}),
      ...(Array.isArray(entry.competences) ? { competences: entry.competences.map(String) } : {}),
    });
  };
  try {
    if (REPO_ROOT) {
      const catPath = path.join(REPO_ROOT, "assets", "data", "lenses_public_catalog.json");
      if (fs.existsSync(catPath)) {
        const list = JSON.parse(fs.readFileSync(catPath, "utf8"));
        if (Array.isArray(list)) {
          for (const item of list) pushSafe(item);
        }
      }
    }
  } catch (_) {}
  try {
    if (REPO_ROOT) {
      const localManifest = path.join(REPO_ROOT, ".airis", "lenses.json");
      if (fs.existsSync(localManifest)) {
        const parsed = JSON.parse(fs.readFileSync(localManifest, "utf8"));
        const scopes = Array.isArray(parsed?.scopes) ? parsed.scopes : [];
        for (const sc of scopes) {
          for (const lid of Array.isArray(sc?.lensIds) ? sc.lensIds : []) {
            pushSafe({ id: lid, name: lid.split(":").pop() || lid, category: "scope" });
          }
        }
      }
    }
  } catch (_) {}
  cachedCatalogLenses = out;
  return out;
}

const PRESENCE_PATH = path.join(path.dirname(STATE_PATH), "presence.json");
const PRESENCE_STALE_MS = 15000;
const clientPresence = {
  visible: false,
  lastVisibleClientAt: null,
  lastClientPollAt: null,
  lastWrittenAtMs: 0,
};

function recordClientPresence(visible, forcePersist = false) {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const prevVisible = clientPresence.visible;
  clientPresence.lastClientPollAt = nowIso;
  if (visible === true) {
    clientPresence.visible = true;
    clientPresence.lastVisibleClientAt = nowIso;
  } else if (visible === false) {
    clientPresence.visible = false;
  }
  const changed = prevVisible !== clientPresence.visible;
  if (forcePersist || changed || nowMs - clientPresence.lastWrittenAtMs >= 5000) {
    clientPresence.lastWrittenAtMs = nowMs;
    try {
      fs.mkdirSync(path.dirname(PRESENCE_PATH), { recursive: true });
      fs.writeFileSync(
        PRESENCE_PATH,
        JSON.stringify(
          {
            port: PORT,
            clientVisible: clientPresence.visible,
            lastVisibleClientAt: clientPresence.lastVisibleClientAt,
            lastClientPollAt: clientPresence.lastClientPollAt,
            updatedAt: nowIso,
          },
          null,
          2
        ),
        "utf8"
      );
    } catch (_) {}
  }
}

function getEffectiveClientVisible() {
  if (!clientPresence.visible || !clientPresence.lastVisibleClientAt) return false;
  const ageMs = Date.now() - Date.parse(clientPresence.lastVisibleClientAt);
  return Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= PRESENCE_STALE_MS;
}

const server = http.createServer(async (req, res) => {
  try {
  const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);

  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(
      JSON.stringify({
        ok: true,
        sidecar: "airis/inquiry_viewer",
        port: PORT,
        clientVisible: getEffectiveClientVisible(),
        lastVisibleClientAt: clientPresence.lastVisibleClientAt,
        lastClientPollAt: clientPresence.lastClientPollAt,
      })
    );
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/presence") {
    const body = await readBody(req);
    recordClientPresence(Boolean(body?.visible), true);
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(
      JSON.stringify({
        ok: true,
        clientVisible: getEffectiveClientVisible(),
        lastVisibleClientAt: clientPresence.lastVisibleClientAt,
      })
    );
    return;
  }

  if (req.method === "GET" && url.pathname === "/favicon.ico") {
    res.writeHead(204, { "Cache-Control": "public, max-age=86400" });
    res.end();
    return;
  }

  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/chat_preview.html")) {
    const html = fs.readFileSync(path.join(__dirname, "chat_preview.html"), "utf8");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store, no-cache, must-revalidate" });
    res.end(html);
    return;
  }

  if (req.method === "GET" && url.pathname === "/ui/decision-pane.html") {
    const html = fs.readFileSync(path.join(__dirname, "decision-pane.html"), "utf8");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store, no-cache, must-revalidate" });
    res.end(html);
    return;
  }

  const reqSessionId = sanitizeSessionId(url.searchParams.get("sessionId"));

  if (req.method === "GET" && url.pathname === "/api/sessions") {
    let activeStateSwitchedAt = "";
    try {
      if (fs.existsSync(STATE_PATH)) {
        const cur = JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
        activeStateSwitchedAt = String(cur?.switchedAt || cur?.clearedAt || "");
      }
    } catch (_) {}
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, no-cache, must-revalidate" });
    res.end(JSON.stringify({ sessions: listRecentSessions(), activeStateSwitchedAt }));
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/state") {
    const visParam = url.searchParams.get("clientVisible");
    if (visParam === "1" || visParam === "true") {
      recordClientPresence(true);
    } else if (visParam === "0" || visParam === "false") {
      recordClientPresence(false);
    }
    const remoteState = await fetchRemoteState();
    const baseState = remoteState || readState(reqSessionId);
    const alignmentHistory = collectAlignmentHistory(50, baseState?.contextProfile || null);
    const setupStatus = collectSetupStatus(baseState, alignmentHistory);
    let uiVersion = "";
    try {
      const dpStat = fs.statSync(path.join(__dirname, "decision-pane.html"));
      uiVersion = String(Math.floor(dpStat.mtimeMs));
    } catch (_) {}
    const { active: lensPreviewActive, preview: lensPreviewRaw, hasLocalSvg: hasLocalLensSvg } = readLensPreviewState();
    const lensPreview = lensPreviewActive ? lensPreviewRaw : null;
    const hasLocalLensPreviewSvg = Boolean(lensPreviewActive && hasLocalLensSvg);
    const stage = await resolveActiveStage();
    const rawPublicBaseUrl = REMOTE_BASE_URL || (process.env.AIRIS_PUBLIC_BASE_URL || "").replace(/\/+$/, "") || stage.webBaseUrl || baseState?.publicBaseUrl || "";
    const publicBaseUrl = String(rawPublicBaseUrl)
      .replace(/\/+$/, "")
      .replace(/^http:\/\/(localhost|127\.0\.0\.1|dev\.local):8080$/i, "http://$1")
      .replace(/^https:\/\/(localhost|127\.0\.0\.1|dev\.local):8081$/i, "https://$1");
    const referenceTarget = readReferenceTarget() || baseState?.referenceTarget || null;
    const availableLenses = collectAvailableLenses();
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, no-cache, must-revalidate" });
    res.end(JSON.stringify({ ...baseState, ...(publicBaseUrl ? { publicBaseUrl } : {}), ...(stage.canSwitch ? { stage } : {}), referenceTarget, availableLenses, alignmentHistory, setupStatus, uiVersion, lensPreview, hasLocalLensPreviewSvg }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/stage") {
    if (!IS_LOCAL_DEV_MODE) {
      res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "Stage switching is only available in local dev mode" }));
      return;
    }
    const body = await readBody(req);
    const nextMode = String(body?.mode || "").trim().toLowerCase();
    if (!ALLOWED_STAGES.has(nextMode)) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "Invalid stage mode" }));
      return;
    }
    try {
      await new Promise((resolve, reject) => {
        const child = spawn("node", [SWITCH_SCRIPT_PATH, nextMode], { cwd: REPO_ROOT, stdio: "ignore", shell: false });
        child.on("error", reject);
        child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`switch-mcp-mode exited ${code}`))));
      });
      localWebProbeCache.checkedAt = 0;
      const stage = await resolveActiveStage();
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, stage }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/open-link") {
    const body = await readBody(req);
    const rawUrl = typeof body?.url === "string" ? body.url.trim() : "";
    let parsed = null;
    try {
      parsed = new URL(rawUrl);
    } catch (_) {
      parsed = null;
    }
    if (!parsed || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "Invalid external URL" }));
      return;
    }
    const opener = (process.env.BROWSER || "xdg-open").trim();
    try {
      const child = spawn(opener, [parsed.toString()], { detached: true, stdio: "ignore", shell: false });
      child.unref();
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, url: parsed.toString() }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/reference-target") {
    const body = await readBody(req);
    if (!body || body.id === null || body.id === "" || body.id === "user://current") {
      try { if (fs.existsSync(REFERENCE_TARGET_PATH)) fs.unlinkSync(REFERENCE_TARGET_PATH); } catch (_) {}
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, referenceTarget: null }));
      return;
    }
    const nextRef = {
      id: String(body.id).trim(),
      name: String(body.name || body.id).trim(),
      ...(body.role ? { role: String(body.role).trim() } : {}),
      source: String(body.source || "catalog"),
      updatedAt: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(REFERENCE_TARGET_PATH), { recursive: true });
    fs.writeFileSync(REFERENCE_TARGET_PATH, JSON.stringify(nextRef, null, 2), "utf8");
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, referenceTarget: nextRef }));
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/lens-preview") {
    const { active, preview, hasLocalSvg } = readLensPreviewState();
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ active, preview, hasLocalSvg }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/lens-preview") {
    const body = await readBody(req);
    if (!isPlainObject(body)) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "Invalid preview payload" }));
      return;
    }
    const leaks = findVectorLeaks(body);
    if (leaks.length > 0) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "Forbidden vector data rejected", leaks }));
      return;
    }
    const nowIso = new Date().toISOString();
    const src = isPlainObject(body.preview) && !body.lens ? body.preview : body;
    const rawLens = isPlainObject(src.lens) ? src.lens : {};
    const visibility = (src.visibility ?? rawLens.visibility) === "public" ? "public" : "private";
    const preview = {
      lens: {
        ...rawLens,
        id: rawLens.id !== undefined ? String(rawLens.id) : "",
        name: rawLens.name !== undefined ? String(rawLens.name) : "",
        role: rawLens.role !== undefined ? String(rawLens.role) : "",
        description: rawLens.description !== undefined ? String(rawLens.description) : "",
        visibility,
        ...(rawLens.validationIndex !== undefined ? { validationIndex: rawLens.validationIndex } : {}),
        ...(rawLens.publicMeta !== undefined ? { publicMeta: rawLens.publicMeta } : {}),
      },
      ...(src.validity !== undefined ? { validity: src.validity } : {}),
      persisted: Boolean(src.persisted),
      visibility,
      ...(src.targetScopeId !== undefined ? { targetScopeId: src.targetScopeId } : {}),
      ...(src.baseLenses !== undefined ? { baseLenses: src.baseLenses } : {}),
      ...(src.dimensions !== undefined ? { dimensions: src.dimensions } : {}),
      ...(src.competences !== undefined ? { competences: src.competences } : {}),
      ...(src.industries !== undefined ? { industries: src.industries } : {}),
      ...(src.riskAppetite !== undefined ? { riskAppetite: src.riskAppetite } : {}),
      ...(src.backlashSens !== undefined ? { backlashSens: src.backlashSens } : {}),
      ...(src.deepLink !== undefined ? { deepLink: src.deepLink } : {}),
      ...(src.cardImageUrl !== undefined ? { cardImageUrl: src.cardImageUrl } : {}),
      ...(src.previewSvgUrl !== undefined ? { previewSvgUrl: src.previewSvgUrl } : {}),
      updatedAt: nowIso,
      dismissedAt: null,
      actionRequest: null,
    };
    fs.mkdirSync(path.dirname(LENS_PREVIEW_JSON_PATH), { recursive: true });
    fs.writeFileSync(LENS_PREVIEW_JSON_PATH, JSON.stringify(preview, null, 2), "utf8");

    const rawSvg = typeof body.svg === "string" ? body.svg : (typeof src.svg === "string" ? src.svg : "");
    const trimmedSvg = rawSvg.trim();
    if (trimmedSvg.startsWith("<svg")) {
      fs.writeFileSync(LENS_PREVIEW_SVG_PATH, rawSvg, "utf8");
    } else if (!preview.cardImageUrl && !preview.previewSvgUrl) {
      fs.writeFileSync(LENS_PREVIEW_SVG_PATH, buildFallbackLensPreviewSvg(preview), "utf8");
    } else if (fs.existsSync(LENS_PREVIEW_SVG_PATH)) {
      try { fs.unlinkSync(LENS_PREVIEW_SVG_PATH); } catch (_) {}
    }

    const hasLocalSvg = fs.existsSync(LENS_PREVIEW_SVG_PATH);
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, preview, hasLocalSvg }));
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/lens-preview.svg") {
    if (!fs.existsSync(LENS_PREVIEW_SVG_PATH)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const svg = fs.readFileSync(LENS_PREVIEW_SVG_PATH, "utf8");
    res.writeHead(200, {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(svg);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/lens-preview/action") {
    const body = await readBody(req);
    const allowedActions = new Set(["save_custom_lens", "assign_lens_scope", "discard_lens_preview"]);
    const action = typeof body?.action === "string" ? body.action.trim() : "";
    if (!allowedActions.has(action)) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "Invalid preview action" }));
      return;
    }
    let existing = {};
    try {
      if (fs.existsSync(LENS_PREVIEW_JSON_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(LENS_PREVIEW_JSON_PATH, "utf8"));
        if (isPlainObject(parsed)) existing = parsed;
      }
    } catch (_) {}
    const nowIso = new Date().toISOString();
    const actionRequest = {
      action,
      lensId: String(body.lensId || existing?.lens?.id || ""),
      lensName: String(body.lensName || existing?.lens?.name || ""),
      targetScopeId: body.targetScopeId !== undefined ? String(body.targetScopeId) : (existing?.targetScopeId ? String(existing.targetScopeId) : ""),
      requestedAt: nowIso,
    };
    existing.actionRequest = actionRequest;
    if (action === "discard_lens_preview") {
      existing.dismissedAt = nowIso;
    }
    fs.mkdirSync(path.dirname(LENS_PREVIEW_JSON_PATH), { recursive: true });
    fs.writeFileSync(LENS_PREVIEW_JSON_PATH, JSON.stringify(existing, null, 2), "utf8");
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, actionRequest, dismissedAt: existing.dismissedAt ?? null }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/lifecycle-action") {
    const body = await readBody(req);
    const nodeId = typeof body?.nodeId === "string" ? body.nodeId.trim() : "";
    const action = typeof body?.action === "string" ? body.action.trim().toLowerCase() : "";
    if (!nodeId || !["accept", "keep", "restore"].includes(action)) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "Invalid nodeId or action (expected 'accept' | 'keep' | 'restore')" }));
      return;
    }
    const state = readState(reqSessionId);
    const nowIso = new Date().toISOString();
    let updatedNode = null;
    if (Array.isArray(state.focusedNodes)) {
      const target = state.focusedNodes.find((n) => n && n.id === nodeId);
      if (target) {
        if (action === "accept" && target.proposedLifecycleChange?.targetStatus) {
          target.lifecycleStatus = target.proposedLifecycleChange.targetStatus;
          target.statusReason = target.proposedLifecycleChange.reason || target.statusReason || "";
          if (target.proposedLifecycleChange.supersededBy) {
            target.supersededBy = target.proposedLifecycleChange.supersededBy;
          }
          target.lifecycleUpdatedAt = nowIso;
          target.proposedLifecycleChange = null;
        } else if (action === "keep") {
          target.proposedLifecycleChange = null;
          state.lifecycleRejection = {
            nodeId,
            label: target.label || nodeId,
            rejectedAt: nowIso,
          };
        } else if (action === "restore") {
          target.lifecycleStatus = "active";
          target.lifecycleUpdatedAt = nowIso;
          target.proposedLifecycleChange = null;
        }
        state.updatedAt = nowIso;
        writeState(state, reqSessionId || state.sessionId);
        updatedNode = target;
      }
    }
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: Boolean(updatedNode), nodeId, action }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/submit") {
    const state = readState(reqSessionId);
    state.submittedAt = new Date().toISOString();
    writeState(state, reqSessionId || state.sessionId);
    const hadActiveWaiter = submitWaiters.size > 0;
    const remoteSubmitted = await submitRemoteFeedback(state.feedback || {});
    notifySubmitWaiters(state);
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify({
        ok: true,
        hadActiveWaiter,
        remoteSubmitted,
        sessionId: state.sessionId || reqSessionId || null,
        submittedAt: state.submittedAt,
        feedback: state.feedback || {},
      })
    );
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/calibration") {
    const body = await readBody(req);
    const state = readState(reqSessionId);
    const existingNodes = Array.isArray(state.focusedNodes) ? state.focusedNodes : [];
    const comps = Array.isArray(body.competences) && body.competences.length > 0
      ? body.competences
      : Array.from(new Set(existingNodes.flatMap((n) => Array.isArray(n.competences) ? n.competences : []))).slice(0, 6);
    const count = Math.max(1, Math.min(5, Number(body.count || 3)));
    const result = await callLocalMcpTool("decide_or_prioritize", {
      nodes: existingNodes.map((n) => ({
        id: n.id,
        kind: n.kind,
        label: n.label,
        summary: n.summary,
        poleA: n.poleA,
        poleB: n.poleB,
        voteMode: n.voteMode,
        decidedBy: n.decidedBy,
        selectedChoice: n.selectedChoice,
        agentVote: n.agentVote,
        competences: n.competences,
        containsUserData: n.containsUserData ?? false,
        detectedValueImpacts: n.detectedValueImpacts || { EXPERIENCE_AND_USER_DELIGHT: 0.4, PERFORMANCE_AND_EXCELLENCE: 0.4 },
      })),
      competences: comps,
      includeCalibrationQuestions: count,
      ...(body.contextProfile || state.contextProfile ? { contextProfile: body.contextProfile || state.contextProfile } : {}),
      ...(body.hostSystem || state.hostSystem ? { hostSystem: body.hostSystem || state.hostSystem } : {}),
      strictZeroCloudAi: true,
    });
    const nextNodes = result?.data?.focusedNodes || result?.focusedNodes;
    if (Array.isArray(nextNodes) && nextNodes.length > 0) {
      state.focusedNodes = nextNodes;
      state.updatedAt = new Date().toISOString();
      writeState(state, reqSessionId || state.sessionId);
    }
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, added: Array.isArray(nextNodes) ? Math.max(0, nextNodes.length - existingNodes.length) : 0, focusedNodes: state.focusedNodes || [] }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/align-agent") {
    const body = await readBody(req);
    const state = readState(reqSessionId);
    const diffs = Array.isArray(body.diffs)
      ? body.diffs.map((d) => ({
          decisionId: d.id || d.decisionId,
          label: d.label || d.id || "Decision",
          agentChoice: d.agent || d.agentChoice || "—",
          userChoice: d.user || d.userChoice || "—",
        }))
      : [];
    const proposal = await callLocalMcpTool("align_rules_to_values", {
      hostSystem: body.hostSystem || state.hostSystem || "antigravity",
      ...(body.contextProfile || state.contextProfile ? { contextProfile: body.contextProfile || state.contextProfile } : {}),
      currentInstruction: body.currentInstruction || "(none)",
      alignmentScore: typeof body.alignPct === "number" ? body.alignPct : undefined,
      ...(typeof body.alignmentWeightPct === "number" ? { alignmentWeightPct: body.alignmentWeightPct } : {}),
      ...(typeof body.calibrationCount === "number" ? { calibrationCount: body.calibrationCount } : {}),
      sessionId: body.sessionId || state.sessionId || undefined,
      divergences: diffs,
    });
    if (proposal) {
      state.alignProposal = proposal;
      state.alignRequestedAt = new Date().toISOString();
      state.updatedAt = state.alignRequestedAt;
      writeState(state, reqSessionId || state.sessionId);
    }
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, proposal: proposal || null }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/optin-reveal") {
    try {
      const body = await readBody(req);
      const targetSessionId = sanitizeSessionId(reqSessionId || body.sessionId);
      const state = readState(targetSessionId);
      const nodeId = String(body.nodeId || "").trim();
      if (!nodeId) {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: "Missing nodeId" }));
        return;
      }
      const confirmRevealToPeers = body.confirmRevealToPeers === true;
      state.feedback = state.feedback || {};
      const prevEntry = state.feedback[nodeId] || {};
      state.feedback[nodeId] = {
        ...prevEntry,
        confirmRevealToPeers,
        ...(body.choiceLabel !== undefined ? { choiceLabel: body.choiceLabel } : {}),
        ...(body.value !== undefined ? { value: body.value } : {}),
        ...(body.comment !== undefined ? { comment: String(body.comment) } : {}),
        updatedAt: new Date().toISOString(),
      };
      const node = Array.isArray(state.focusedNodes) ? state.focusedNodes.find((n) => n.id === nodeId) : null;
      if (confirmRevealToPeers && node?.triggerSource) {
        const result = await callLocalMcpTool("reveal_linked_decision_stance", {
          triggerSource: node.triggerSource,
          confirmRevealToPeers: true,
          choiceLabel: body.choiceLabel || state.feedback[nodeId].choiceLabel || "",
          ...(typeof (body.value ?? state.feedback[nodeId].value) === "number" ? { value: body.value ?? state.feedback[nodeId].value } : {}),
          ...(body.comment || state.feedback[nodeId].comment ? { comment: body.comment || state.feedback[nodeId].comment } : {}),
          ...(state.tenantId ? { tenantId: state.tenantId } : {}),
          ...(state.contextProfile ? { contextProfile: state.contextProfile } : {}),
        });
        const nextLinkedSpace = result?.linkedSpace || result?.data?.linkedSpace;
        if (nextLinkedSpace) {
          node.linkedSpace = nextLinkedSpace;
        }
      }
      state.updatedAt = new Date().toISOString();
      writeState(state, targetSessionId || state.sessionId);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, linkedSpace: node?.linkedSpace || null }));
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: err?.message || "Invalid JSON" }));
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/wait-submit") {
    const timeoutMs = Math.min(
      120000,
      Math.max(1000, Number(url.searchParams.get("timeoutMs") || 55000))
    );
    const current = readState(reqSessionId);
    if (current.submittedAt) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          status: "submitted",
          submittedAt: current.submittedAt,
          feedback: current.feedback || {},
        })
      );
      return;
    }

    let settled = false;
    const onSubmit = (updatedState) => {
      if (settled) return;
      if (reqSessionId && updatedState?.sessionId && updatedState.sessionId !== reqSessionId) return;
      settled = true;
      clearTimeout(timer);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      if (!updatedState?.submittedAt && updatedState?.shareRequest) {
        res.end(
          JSON.stringify({
            status: "share_requested",
            shareRequest: updatedState.shareRequest,
            feedback: updatedState.feedback || {},
          })
        );
        return;
      }
      res.end(
        JSON.stringify({
          status: "submitted",
          submittedAt: updatedState.submittedAt,
          feedback: updatedState.feedback || {},
        })
      );
    };
    submitWaiters.add(onSubmit);
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      submitWaiters.delete(onSubmit);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ status: "pending", feedback: readState(reqSessionId).feedback || {} }));
    }, timeoutMs);
    req.on("close", () => {
      settled = true;
      clearTimeout(timer);
      submitWaiters.delete(onSubmit);
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/selection") {
    const parsed = await readBody(req);
    const targetSessionId = sanitizeSessionId(reqSessionId || parsed.sessionId);
    const state = readState(targetSessionId);
    state.selectedNodeIds = Array.isArray(parsed.selectedNodeIds)
      ? parsed.selectedNodeIds.map((x) => String(x)).filter(Boolean)
      : [];
    state.selectionUpdatedAt = new Date().toISOString();
    writeState(state, targetSessionId || state.sessionId);
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, selectedNodeIds: state.selectedNodeIds }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/share-request") {
    const parsed = await readBody(req);
    const targetSessionId = sanitizeSessionId(reqSessionId || parsed.sessionId);
    const state = readState(targetSessionId);
    state.shareRequest = {
      nodeId: String(parsed.nodeId || ""),
      action: String(parsed.action || "share_link"),
      ...(Array.isArray(parsed.selectedNodeIds) ? { selectedNodeIds: parsed.selectedNodeIds.map(String) } : {}),
      ...(parsed.prompt ? { prompt: String(parsed.prompt) } : {}),
      shareUrl: String(parsed.shareUrl || state.shareUrl || ""),
      cardImageUrl: String(parsed.cardImageUrl || state.cardImageUrl || ""),
      markdownReceipt: String(parsed.markdownReceipt || state.markdownReceipt || ""),
      requestedAt: new Date().toISOString(),
    };
    writeState(state, targetSessionId || state.sessionId);
    const hadActiveWaiter = submitWaiters.size > 0;
    notifySubmitWaiters(state);
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, hadActiveWaiter, shareRequest: state.shareRequest }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/feedback") {
    const parsed = await readBody(req);
    const nodeId = typeof parsed.nodeId === "string" ? parsed.nodeId.trim() : "";
    if (!nodeId) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "Missing nodeId" }));
      return;
    }
    const targetSessionId = sanitizeSessionId(reqSessionId || parsed.sessionId);
    const state = readState(targetSessionId);
    state.feedback = state.feedback || {};
    const prevEntry = state.feedback[nodeId] || {};
    state.feedback[nodeId] = {
      mode: parsed.mode ?? prevEntry.mode ?? "comment",
      ...(parsed.value !== undefined ? { value: parsed.value } : prevEntry.value !== undefined ? { value: prevEntry.value } : {}),
      ...(parsed.selectedIds !== undefined ? { selectedIds: parsed.selectedIds } : prevEntry.selectedIds !== undefined ? { selectedIds: prevEntry.selectedIds } : {}),
      ...(parsed.choiceLabel !== undefined ? { choiceLabel: parsed.choiceLabel } : prevEntry.choiceLabel !== undefined ? { choiceLabel: prevEntry.choiceLabel } : {}),
      ...(parsed.comment !== undefined ? { comment: String(parsed.comment) } : prevEntry.comment !== undefined ? { comment: prevEntry.comment } : {}),
      updatedAt: new Date().toISOString(),
    };
    writeState(state, targetSessionId || state.sessionId);
    const mirrored = await mirrorFeedbackToMcp(state, nodeId, state.feedback[nodeId]);
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, mirrored }));
    return;
  }

  res.writeHead(404);
  res.end("Not found");
  } catch (err) {
    if (!res.headersSent) {
      const status = typeof err?.statusCode === "number" ? err.statusCode : (err instanceof SyntaxError ? 400 : 500);
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: err?.message || "Internal server error" }));
    }
  }
});

server.listen(PORT, "127.0.0.1", () => {
  const actualPort = server.address()?.port || PORT;
  try {
    const nowIso = new Date().toISOString();
    fs.mkdirSync(path.dirname(PRESENCE_PATH), { recursive: true });
    fs.writeFileSync(
      PRESENCE_PATH,
      JSON.stringify(
        {
          port: actualPort,
          pid: process.pid,
          clientVisible: clientPresence.visible,
          lastVisibleClientAt: clientPresence.lastVisibleClientAt,
          lastClientPollAt: clientPresence.lastClientPollAt,
          startedAt: nowIso,
          updatedAt: nowIso,
        },
        null,
        2
      ),
      "utf8"
    );
  } catch (_) {}
  console.error(`[AIRIS Inquiry Viewer Sidecar] Listening on http://127.0.0.1:${actualPort}`);
});
