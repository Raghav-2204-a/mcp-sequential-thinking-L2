// ─────────────────────────────────────────────────────────────────────────────
// Level 1 — In-Memory Sequential Thinking MCP Server
//
// Features:
//   ✅  Store thoughts step-by-step
//   ✅  Revise earlier thoughts (isRevision)
//   ✅  Branch into alternative reasoning paths (branchId)
//
// Storage: JavaScript Map (RAM only — lost on restart)
// This is intentionally simple so you can understand the core concept.
// Level 2 adds SQLite persistence on top of this same idea.
// ─────────────────────────────────────────────────────────────────────────────

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// ─── In-memory storage ───────────────────────────────────────────────────────
//
// sessions is a Map that looks like this at runtime:
//
//   sessions = {
//     "session-abc": {
//       thoughts: [
//         { thoughtNumber: 1, thought: "Analyze problem", branchId: "main" },
//         { thoughtNumber: 2, thought: "Consider alternatives", branchId: "main" },
//         { thoughtNumber: 3, thought: "Explore option B", branchId: "branch-b" },
//       ]
//     }
//   }
//
const sessions = new Map<string, {
    thoughts: Array<{
        thoughtNumber: number;
        thought: string;
        branchId: string;
    }>
}>();

// ─── MCP Server ──────────────────────────────────────────────────────────────

const server = new McpServer({
    name: "learning-sequential-thinking",
    version: "1.0.0",   // Level 1 — in-memory
});

// ─── Tool: sequential_thinking ───────────────────────────────────────────────

server.registerTool(
    "sequential_thinking",
    {
        title: "Sequential Thinking",
        description:
            "Stores reasoning step by step in memory. " +
            "Use isRevision=true to fix an earlier thought. " +
            "Use branchId to explore an alternative reasoning path.",

        inputSchema: z.object({
            sessionId: z.string().describe("Unique session identifier, e.g. 'turn-1'"),
            thought: z.string().describe("The reasoning content for this step"),
            thoughtNumber: z.number().describe("Step number: 1, 2, 3..."),
            branchId: z.string().optional().describe("Branch name (default: 'main')"),
            isRevision: z.boolean().optional().describe("If true, overwrites an existing thought"),
        }),
    },

    async (args) => {
        const branch = args.branchId ?? "main";

        // ── Create session if it doesn't exist ──────────────────────────────────
        let session = sessions.get(args.sessionId);
        if (!session) {
            session = { thoughts: [] };
            sessions.set(args.sessionId, session);
        }

        // ── Revision: overwrite an existing thought ──────────────────────────────
        if (args.isRevision) {
            const index = session.thoughts.findIndex(
                (t) => t.thoughtNumber === args.thoughtNumber && t.branchId === branch
            );

            if (index !== -1) {
                const old = session.thoughts[index].thought;
                session.thoughts[index].thought = args.thought;

                return {
                    content: [{
                        type: "text" as const,
                        text: [
                            `✏️  Revised #${args.thoughtNumber} [${branch}]`,
                            `   Before: ${old}`,
                            `   After:  ${args.thought}`,
                            ``,
                            `⚠️  Note: stored in RAM only — lost on server restart.`,
                        ].join("\n"),
                    }],
                };
            }

            return {
                content: [{
                    type: "text" as const,
                    text: `❌ No thought found at #${args.thoughtNumber} [${branch}] to revise.`,
                }],
            };
        }

        // ── New thought: push to array ───────────────────────────────────────────
        session.thoughts.push({
            thoughtNumber: args.thoughtNumber,
            thought: args.thought,
            branchId: branch,
        });

        // ── Build a summary of all thoughts in this session ──────────────────────
        const allBranches = [...new Set(session.thoughts.map((t) => t.branchId))];

        const summary = session.thoughts
            .map((t) => `   #${t.thoughtNumber} [${t.branchId}]: ${t.thought}`)
            .join("\n");

        return {
            content: [{
                type: "text" as const,
                text: [
                    `✅ Stored #${args.thoughtNumber} [${branch}]`,
                    `⚠️  Stored in RAM only — lost on server restart. (Use Level 2 for persistence)`,
                    ``,
                    `Session "${args.sessionId}" — ${session.thoughts.length} thought(s) across [${allBranches.join(", ")}]:`,
                    summary,
                ].join("\n"),
            }],
        };
    }
);

// ─── Connect via stdio ────────────────────────────────────────────────────────

await server.connect(new StdioServerTransport());
