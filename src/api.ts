// @ts-ignore
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import {
  listAllSessions,
  sessionExists,
  getThoughts,
  getBranches,
  countThoughts,
  deleteSession,
} from "./db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "public");

const app = express();
app.use(express.json());

// ── Serve frontend static files ────────────────────────────────────────────────
app.use(express.static(PUBLIC_DIR));

// ── CORS headers (in case you open from file://) ──────────────────────────────
app.use((_req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,DELETE,OPTIONS");
  next();
});

// ── GET /api/sessions ─────────────────────────────────────────────────────────
app.get("/api/sessions", (_req, res) => {
  try {
    const sessions = listAllSessions();
    res.json(sessions);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ── GET /api/sessions/:id/thoughts ────────────────────────────────────────────
app.get("/api/sessions/:id/thoughts", (req, res) => {
  const { id } = req.params;
  const { branch } = req.query as { branch?: string };

  if (!sessionExists(id)) {
    res.status(404).json({ error: `Session "${id}" not found` });
    return;
  }

  try {
    const thoughts = getThoughts(id, branch);
    res.json(thoughts);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ── GET /api/sessions/:id/branches ────────────────────────────────────────────
app.get("/api/sessions/:id/branches", (req, res) => {
  const { id } = req.params;

  if (!sessionExists(id)) {
    res.status(404).json({ error: `Session "${id}" not found` });
    return;
  }

  try {
    const branches = getBranches(id);
    const count = countThoughts(id);
    res.json({ branches, total: count });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ── DELETE /api/sessions/:id ──────────────────────────────────────────────────
app.delete("/api/sessions/:id", (req, res) => {
  const { id } = req.params;
  const deleted = deleteSession(id);
  res.json({ deleted });
});

// ── Fallback → serve index.html ───────────────────────────────────────────────
app.get("/{*wildcard}", (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

// ── Start ─────────────────────────────────────────────────────────────────────
const PORT = 3333;
app.listen(PORT, () => {
  console.log(`\n  🌐  Viz server running on  http://localhost:${PORT}`);
  console.log(`  💾  Reading from SQLite:   data/thoughts.db`);
  console.log(`  📂  Serving frontend from: public/\n`);
});
