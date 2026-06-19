// @ts-ignore — node:sqlite types require @types/node v22+
import { DatabaseSync } from "node:sqlite";
import path from "path";
import fs from "fs";

// ─── Path — use process.cwd() so it always resolves to project root ───────────
// __dirname breaks when server.ts is spawned as a child process

const DB_DIR  = path.join(process.cwd(), "data");
const DB_PATH = path.join(DB_DIR, "thoughts.db");

// Create data/ folder if it doesn't exist
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
  console.error(`[db] Created folder: ${DB_DIR}`);
}

console.error(`[db] Opening SQLite at: ${DB_PATH}`);

// ─── Open DB ──────────────────────────────────────────────────────────────────

export const db = new DatabaseSync(DB_PATH);

db.exec(`PRAGMA journal_mode = WAL`);
db.exec(`PRAGMA foreign_keys = ON`);

// ─── Schema ───────────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    id         TEXT PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS thoughts (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id     TEXT    NOT NULL,
    thought_number INTEGER NOT NULL,
    thought        TEXT    NOT NULL,
    branch_id      TEXT    NOT NULL DEFAULT 'main',
    created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
    revised_at     TEXT    DEFAULT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_thoughts_session
    ON thoughts(session_id);
`);

console.error(`[db] Schema ready ✓`);

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ThoughtRow {
  id:             number;
  session_id:     string;
  thought_number: number;
  thought:        string;
  branch_id:      string;
  created_at:     string;
  revised_at:     string | null;
}

// ─── API — all use NAMED parameters ($name) for node:sqlite compatibility ─────

export function ensureSession(sessionId: string): void {
  db.prepare(
    `INSERT OR IGNORE INTO sessions (id) VALUES ($sessionId)`
  ).run({ sessionId });
}

export function sessionExists(sessionId: string): boolean {
  const row = db.prepare(
    `SELECT id FROM sessions WHERE id = $sessionId`
  ).get({ sessionId });
  return !!row;
}

export function addThought(
  sessionId: string,
  thoughtNumber: number,
  thought: string,
  branchId = "main"
): void {
  ensureSession(sessionId);
  db.prepare(`
    INSERT INTO thoughts (session_id, thought_number, thought, branch_id)
    VALUES ($sessionId, $thoughtNumber, $thought, $branchId)
  `).run({ sessionId, thoughtNumber, thought, branchId });

  console.error(`[db] Stored thought #${thoughtNumber} [${branchId}] in session "${sessionId}"`);
}

export function reviseThought(
  sessionId: string,
  thoughtNumber: number,
  thought: string,
  branchId = "main"
): { found: boolean; oldThought: string } {
  const existing = db.prepare(`
    SELECT * FROM thoughts
    WHERE session_id = $sessionId
      AND thought_number = $thoughtNumber
      AND branch_id = $branchId
    LIMIT 1
  `).get({ sessionId, thoughtNumber, branchId }) as ThoughtRow | undefined;

  if (!existing) return { found: false, oldThought: "" };

  db.prepare(`
    UPDATE thoughts
    SET thought = $thought, revised_at = datetime('now')
    WHERE session_id = $sessionId
      AND thought_number = $thoughtNumber
      AND branch_id = $branchId
  `).run({ thought, sessionId, thoughtNumber, branchId });

  console.error(`[db] Revised thought #${thoughtNumber} in session "${sessionId}"`);
  return { found: true, oldThought: existing.thought };
}

export function getThoughts(sessionId: string, branchId?: string): ThoughtRow[] {
  if (branchId) {
    return db.prepare(`
      SELECT * FROM thoughts
      WHERE session_id = $sessionId AND branch_id = $branchId
      ORDER BY thought_number ASC
    `).all({ sessionId, branchId }) as unknown as ThoughtRow[];
  }
  return db.prepare(`
    SELECT * FROM thoughts
    WHERE session_id = $sessionId
    ORDER BY thought_number ASC, branch_id ASC
  `).all({ sessionId }) as unknown as ThoughtRow[];
}

export function getBranches(sessionId: string): string[] {
  const rows = db.prepare(`
    SELECT DISTINCT branch_id FROM thoughts WHERE session_id = $sessionId
  `).all({ sessionId }) as { branch_id: string }[];
  return rows.map((r) => r.branch_id);
}

export function countThoughts(sessionId: string): number {
  const row = db.prepare(`
    SELECT COUNT(*) as count FROM thoughts WHERE session_id = $sessionId
  `).get({ sessionId }) as { count: number };
  return row.count;
}

export function deleteSession(sessionId: string): boolean {
  const existed = sessionExists(sessionId);
  // Delete thoughts first (no CASCADE in node:sqlite), then session
  db.prepare(`DELETE FROM thoughts WHERE session_id = $sessionId`).run({ sessionId });
  db.prepare(`DELETE FROM sessions WHERE id = $sessionId`).run({ sessionId });
  console.error(`[db] Deleted session "${sessionId}"`);
  return existed;
}

export function listAllSessions(): { id: string; created_at: string; thought_count: number }[] {
  return db.prepare(`
    SELECT s.id, s.created_at, COUNT(t.id) as thought_count
    FROM sessions s
    LEFT JOIN thoughts t ON t.session_id = s.id
    GROUP BY s.id
    ORDER BY s.created_at DESC
  `).all({}) as { id: string; created_at: string; thought_count: number }[];
}
