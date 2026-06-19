/* ── State ─────────────────────────────────────────────────────────────── */
let allSessions = [];
let currentId = null;
let refreshTimer = null;
let isLive = true;

/* ── Branch palette (matches :root CSS vars) ──────────────────────────── */
const BRANCH_ALPHA = ["rgba(99,102,241,.15)", "rgba(6,182,212,.15)", "rgba(245,158,11,.15)", "rgba(168,85,247,.15)", "rgba(16,185,129,.15)", "rgba(244,63,94,.15)"];

/* ── Helpers ───────────────────────────────────────────────────────────── */
const $ = id => document.getElementById(id);
const el = (tag, cls, html) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    return e;
};

function branchIndex(branches, name) {
    let i = branches.indexOf(name);
    return i === -1 ? 0 : i % 6;
}

function formatDate(str) {
    if (!str) return "";
    const d = new Date(str + (str.includes("T") ? "" : "Z"));
    return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/**
 * Convert raw session ID → friendly display name.
 * Groups sessions by prefix and numbers them chronologically (oldest = 1).
 * Examples:
 *   agent-1772090099706  →  Agent 1
 *   multi-1772086874354  →  Multi 1
 *   turn-3              →  Turn 3
 */
function buildFriendlyNames(sessions) {
    // Sessions from the API come newest-first; reverse to get chronological order
    const chrono = [...sessions].reverse();
    const counters = {};
    const map = {};
    for (const s of chrono) {
        // Extract prefix: everything before the last hyphen-separated numeric chunk
        const prefix = s.id.replace(/-\d+$/, "").replace(/-/g, " ").trim();
        const label = prefix.charAt(0).toUpperCase() + prefix.slice(1);
        counters[label] = (counters[label] || 0) + 1;
        map[s.id] = `${label} ${counters[label]}`;
    }
    return map;
}

let friendlyNames = {}; // populated after each session fetch

/* ── API calls ─────────────────────────────────────────────────────────── */
async function fetchSessions() {
    try {
        const r = await fetch("/api/sessions");
        if (!r.ok) return [];
        isLive = true;
        return await r.json();
    } catch { isLive = false; return []; }
}

async function fetchThoughts(sessionId) {
    const r = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/thoughts`);
    if (!r.ok) return [];
    return r.json();
}

async function fetchBranches(sessionId) {
    const r = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/branches`);
    if (!r.ok) return { branches: [], total: 0 };
    return r.json();
}

/* ── Session list ──────────────────────────────────────────────────────── */
function renderSessions(sessions) {
    friendlyNames = buildFriendlyNames(sessions);
    const list = $("sessionList");
    const query = $("searchInput").value.toLowerCase().trim();
    const filtered = query
        ? sessions.filter(s =>
            s.id.toLowerCase().includes(query) ||
            (friendlyNames[s.id] || "").toLowerCase().includes(query)
        )
        : sessions;

    $("sessionCount").textContent = filtered.length;

    if (filtered.length === 0) {
        list.innerHTML = `<div class="empty-state-side">
      ${query ? "No matching sessions." : "No sessions yet.<br/>Run <code>npm run ai</code> to start."}
    </div>`;
        return;
    }

    const items = filtered.map(s => {
        const active = s.id === currentId ? " active" : "";
        const name = friendlyNames[s.id] || s.id;
        return `<div class="session-item${active}" onclick="selectSession('${escHtml(s.id)}')">
      <div class="session-id">${escHtml(name)}</div>
      <div class="session-meta-side">
        <span class="s-count">${s.thought_count} thought${s.thought_count !== 1 ? "s" : ""}</span>
        <span class="s-time">${formatDate(s.created_at)}</span>
      </div>
    </div>`;
    }).join("");

    list.innerHTML = items;
}

function escHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/* ── Thought timeline ──────────────────────────────────────────────────── */
async function renderThoughts(sessionId) {
    const [thoughts, { branches, total }] = await Promise.all([
        fetchThoughts(sessionId),
        fetchBranches(sessionId),
    ]);

    /* Stats */
    const revisions = thoughts.filter(t => t.revised_at).length;
    const mainCount = thoughts.filter(t => t.branch_id === "main").length;
    $("statTotal").querySelector(".stat-num").textContent = total;
    $("statBranches").querySelector(".stat-num").textContent = branches.length;
    $("statRevisions").querySelector(".stat-num").textContent = revisions;
    $("statMain").querySelector(".stat-num").textContent = mainCount;
    $("statsBar").style.display = "flex";

    /* Branch legend */
    const legend = $("branchLegend");
    legend.innerHTML = branches.map((b, i) =>
        `<span class="branch-pill" data-bi="${i % 6}">${escHtml(b)}</span>`
    ).join("");

    /* Timeline */
    const timeline = $("timeline");
    $("emptyMain").style.display = "none";

    if (thoughts.length === 0) {
        timeline.innerHTML = `<div class="empty-state-main"><div class="empty-icon">💭</div><div class="empty-title">No thoughts stored yet</div></div>`;
        return;
    }

    // Only re-render if count changed (avoid blinking on poll)
    if (parseInt(timeline.dataset.count || "0") === thoughts.length) return;
    timeline.dataset.count = thoughts.length;

    timeline.innerHTML = "";
    thoughts.forEach(t => {
        const bi = branchIndex(branches, t.branch_id);
        const revised = !!t.revised_at;

        const card = el("div", "thought-card");

        // Number bubble
        const num = el("div", "thought-num", `#${t.thought_number}`);
        num.dataset.bi = bi;

        // Body
        const body = el("div", `thought-body${revised ? " revised" : ""}`);

        // Header
        const header = el("div", "thought-header");

        const bpill = el("span", "thought-branch-pill", escHtml(t.branch_id));
        bpill.dataset.bi = bi;
        bpill.style.background = BRANCH_ALPHA[bi];
        header.appendChild(bpill);

        if (revised) {
            header.appendChild(el("span", "thought-revised", "✏️ revised"));
        }

        const ts = el("span", "thought-ts", formatDate(t.created_at));
        header.appendChild(ts);

        body.appendChild(header);
        body.appendChild(el("div", "thought-text", escHtml(t.thought)));

        card.appendChild(num);
        card.appendChild(body);
        timeline.appendChild(card);
    });
}

/* ── Select session ────────────────────────────────────────────────────── */
async function selectSession(id) {
    currentId = id;

    // Reset count so renderThoughts ALWAYS re-renders when you switch sessions.
    // Without this, if the new session has the same thought count as the previous
    // one, the smart-skip optimization would leave the old session's thoughts on screen.
    $("timeline").dataset.count = "0";

    // Find session meta
    const s = allSessions.find(x => x.id === id);
    $("sessionTitle").textContent = friendlyNames[id] || id;
    $("sessionMeta").textContent = s ? `Created ${formatDate(s.created_at)}` : "";
    $("deleteBtn").style.display = "inline-block";

    // Update sidebar highlight instantly
    renderSessions(allSessions);

    await renderThoughts(id);
}

/* ── Delete session ────────────────────────────────────────────────────── */
async function deleteSession() {
    if (!currentId) return;
    if (!confirm(`Delete session "${currentId}"? This cannot be undone.`)) return;

    await fetch(`/api/sessions/${encodeURIComponent(currentId)}`, { method: "DELETE" });

    currentId = null;
    $("sessionTitle").textContent = "Select a session →";
    $("sessionMeta").textContent = "";
    $("deleteBtn").style.display = "none";
    $("timeline").innerHTML = "";
    $("timeline").dataset.count = "0";
    $("emptyMain").style.display = "block";
    $("statsBar").style.display = "none";
    $("branchLegend").innerHTML = "";

    await loadSessions();
}

/* ── Main load loop ────────────────────────────────────────────────────── */
async function loadSessions() {
    allSessions = await fetchSessions();
    renderSessions(allSessions);

    // Update live indicator
    const badge = $("liveBadge");
    badge.classList.toggle("offline", !isLive);
    badge.title = isLive ? "Server reachable" : "Cannot reach API server";
}

async function tick() {
    await loadSessions();
    if (currentId) {
        await renderThoughts(currentId);
    }
}

/* ── Search ────────────────────────────────────────────────────────────── */
$("searchInput").addEventListener("input", () => renderSessions(allSessions));

/* ── Bootstrap ─────────────────────────────────────────────────────────── */
tick();
setInterval(tick, 3000);   // Auto-refresh every 3 s

// deleteSession exposed globally via onclick attribute in HTML
window.deleteSession = deleteSession;
window.selectSession = selectSession;
