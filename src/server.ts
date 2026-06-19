import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  ensureSession,
  sessionExists,
  addThought,
  reviseThought,
  getThoughts,
  getBranches,
  countThoughts,
  deleteSession,
  listAllSessions,
} from "./db.js";

// ─── Server ───────────────────────────────────────────────────────────────────

const server = new McpServer({
  name: "sequential-thinking",
  version: "2.0.0",   // Level 2 — SQLite persistence
});

// ─── Tool 1: sequential_thinking ─────────────────────────────────────────────

server.registerTool(
  "sequential_thinking",
  {
    title: "Sequential Thinking",
    description:
      "Store, revise, or branch a reasoning thought. Persisted to SQLite — " +
      "thoughts survive server restarts. Set isRevision=true to update an existing " +
      "thought. Use branchId to explore alternative reasoning paths.",
    inputSchema: z.object({
      sessionId:     z.string().describe("Unique session identifier"),
      thought:       z.string().describe("The reasoning content"),
      thoughtNumber: z.number().int().positive().describe("Step number (1, 2, 3...)"),
      branchId:      z.string().optional().describe("Branch name, default: main"),
      isRevision:    z.boolean().optional().describe("If true, replaces existing thought"),
    }),
  },
  async (args) => {
    const branch = args.branchId ?? "main";

    // ── Revision ──────────────────────────────────────────────────────────
    if (args.isRevision) {
      const { found, oldThought } = reviseThought(
        args.sessionId, args.thoughtNumber, args.thought, branch
      );

      if (!found) {
        return {
          content: [{
            type: "text" as const,
            text: `❌ No thought found at #${args.thoughtNumber} [${branch}] to revise.`,
          }],
        };
      }

      return {
        content: [{
          type: "text" as const,
          text: [
            `✏️  Revised #${args.thoughtNumber} [${branch}]`,
            `   Before: ${oldThought}`,
            `   After:  ${args.thought}`,
            ``,
            `💾 Saved to SQLite.`,
          ].join("\n"),
        }],
      };
    }

    // ── New thought ───────────────────────────────────────────────────────
    addThought(args.sessionId, args.thoughtNumber, args.thought, branch);

    const total    = countThoughts(args.sessionId);
    const branches = getBranches(args.sessionId);
    const all      = getThoughts(args.sessionId);

    const summary = all
      .map((t) =>
        `   #${t.thought_number} [${t.branch_id}]${t.revised_at ? " ✏️" : ""}: ${t.thought}`
      )
      .join("\n");

    return {
      content: [{
        type: "text" as const,
        text: [
          `✅ Stored #${args.thoughtNumber} [${branch}]`,
          `💾 Persisted to SQLite.`,
          ``,
          `Session "${args.sessionId}" — ${total} thought(s) across [${branches.join(", ")}]:`,
          summary,
        ].join("\n"),
      }],
    };
  }
);

// ─── Tool 2: get_thoughts ─────────────────────────────────────────────────────

server.registerTool(
  "get_thoughts",
  {
    title: "Get Thoughts",
    description: "Retrieve all stored thoughts for a session from SQLite. Optionally filter by branch.",
    inputSchema: z.object({
      sessionId: z.string(),
      branchId:  z.string().optional().describe("Filter by branch name"),
    }),
  },
  async (args) => {
    if (!sessionExists(args.sessionId)) {
      return {
        content: [{ type: "text" as const, text: `❌ No session found: "${args.sessionId}"` }],
      };
    }

    const thoughts = getThoughts(args.sessionId, args.branchId);
    const branches = getBranches(args.sessionId);
    const total    = countThoughts(args.sessionId);

    const lines = [
      `📋 Session:  "${args.sessionId}"`,
      `   Branches: ${branches.join(", ")}`,
      `   Total:    ${total} thought(s)`,
      `   Storage:  💾 SQLite (persistent)`,
      ``,
      ...thoughts.map((t) =>
        `   #${t.thought_number} [${t.branch_id}]${t.revised_at ? " ✏️ revised" : ""}: ${t.thought}`
      ),
    ];

    return { content: [{ type: "text" as const, text: lines.join("\n") }] };
  }
);

// ─── Tool 3: clear_session ────────────────────────────────────────────────────

server.registerTool(
  "clear_session",
  {
    title: "Clear Session",
    description: "Delete all thoughts for a session from SQLite.",
    inputSchema: z.object({ sessionId: z.string() }),
  },
  async (args) => {
    const existed = deleteSession(args.sessionId);
    return {
      content: [{
        type: "text" as const,
        text: existed
          ? `🗑️  Session "${args.sessionId}" deleted from SQLite.`
          : `ℹ️  Session "${args.sessionId}" did not exist.`,
      }],
    };
  }
);

// ─── Tool 4: list_sessions ────────────────────────────────────────────────────

server.registerTool(
  "list_sessions",
  {
    title: "List Sessions",
    description: "List all sessions stored in SQLite with their thought counts and creation time.",
    inputSchema: z.object({}),
  },
  async () => {
    const sessions = listAllSessions();

    if (sessions.length === 0) {
      return {
        content: [{ type: "text" as const, text: "📭 No sessions in database yet." }],
      };
    }

    const lines = [
      `📂 All sessions in SQLite (${sessions.length} total):`,
      ``,
      ...sessions.map((s) =>
        `   ${s.id}  —  ${s.thought_count} thought(s)  —  created ${s.created_at}`
      ),
    ];

    return { content: [{ type: "text" as const, text: lines.join("\n") }] };
  }
);

// ─── Start ────────────────────────────────────────────────────────────────────

await server.connect(new StdioServerTransport());