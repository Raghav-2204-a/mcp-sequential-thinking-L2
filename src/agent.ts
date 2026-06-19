// ─────────────────────────────────────────────────────────────────────────────
// agent.ts — A single named AI agent for multi-agent shared reasoning (Level 4)
//
// Each Agent:
//   • Has a name (used as branchId in SQLite → different color in viz UI)
//   • Has a role/persona (injected into its system prompt)
//   • Connects to a shared MCP client (spawned once by the orchestrator)
//   • Reads the full shared session history before adding its own thoughts
// ─────────────────────────────────────────────────────────────────────────────

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import OpenAI from "openai";

// ─── Colors ──────────────────────────────────────────────────────────────────

export const c = {
    reset: "\x1b[0m", bold: "\x1b[1m", dim: "\x1b[2m",
    cyan: "\x1b[36m", green: "\x1b[32m", yellow: "\x1b[33m",
    red: "\x1b[31m", blue: "\x1b[34m", magenta: "\x1b[35m",
    white: "\x1b[37m", orange: "\x1b[38;5;208m",
};

// Map agent names to terminal colors for display
const AGENT_COLORS: Record<string, string> = {
    researcher: c.cyan,
    critic: c.yellow,
    synthesizer: c.magenta,
};

// ─── OpenAI tools (same schema as server.ts) ─────────────────────────────────

const openAiTools: OpenAI.Chat.Completions.ChatCompletionTool[] = [
    {
        type: "function",
        function: {
            name: "sequential_thinking",
            description:
                "Store a reasoning step into the shared session. " +
                "Always use your own agent name as branchId.",
            parameters: {
                type: "object",
                properties: {
                    sessionId: { type: "string" },
                    thought: { type: "string" },
                    thoughtNumber: { type: "number" },
                    branchId: { type: "string" },
                    isRevision: { type: "boolean" },
                },
                required: ["sessionId", "thought", "thoughtNumber", "branchId"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "get_thoughts",
            description: "Read ALL thoughts in the shared session (from all agents).",
            parameters: {
                type: "object",
                properties: {
                    sessionId: { type: "string" },
                },
                required: ["sessionId"],
            },
        },
    },
];

// ─── MCP call helper ──────────────────────────────────────────────────────────

async function mcpCall(
    client: Client,
    name: string,
    args: Record<string, unknown>
): Promise<string> {
    const res = await client.callTool({ name, arguments: args });
    return (res.content as Array<{ type: string; text: string }>)
        .map((x) => x.text)
        .join("\n");
}

// ─── Agent class ──────────────────────────────────────────────────────────────

export class Agent {
    name: string;
    private role: string;
    private openai: OpenAI;
    private mcpClient: Client;
    private agentColor: string;

    constructor(
        name: string,
        role: string,
        openai: OpenAI,
        mcpClient: Client
    ) {
        this.name = name.toLowerCase();
        this.role = role;
        this.openai = openai;
        this.mcpClient = mcpClient;
        this.agentColor = AGENT_COLORS[this.name] ?? c.white;
    }

    // ── Run this agent on a question within a shared session ──────────────────
    async run(
        question: string,
        sessionId: string,
        thoughtOffset: number = 0
    ): Promise<{ answer: string; thoughtsStored: number }> {

        const label = `${this.agentColor}${c.bold}[${this.name.toUpperCase()}]${c.reset}`;
        console.log(`\n${label} ${c.dim}Starting reasoning...${c.reset}`);

        // ── Pre-fetch existing thoughts ONCE before the loop ──────────────────
        // This is the fix for the infinite get_thoughts loop.
        // We fetch context manually and inject it into the user message,
        // so GPT-4 never needs to call get_thoughts itself.
        let priorContext = "";
        try {
            priorContext = await mcpCall(this.mcpClient, "get_thoughts", { sessionId });
            console.log(`${label} ${c.dim}│ [read shared session context]${c.reset}`);
        } catch {
            priorContext = "No prior thoughts yet.";
        }

        // Build system prompt with prior context embedded
        const system = `You are the ${this.name.toUpperCase()} agent in a multi-agent reasoning system.

Your role: ${this.role}

CURRENT SESSION CONTEXT (thoughts from other agents so far):
${priorContext}

RULES — follow exactly:
1. Call sequential_thinking at least 3 times using:
   - branchId = "${this.name}"  (ALWAYS your own name — never change this)
   - thoughtNumber starting at ${thoughtOffset + 1}, ${thoughtOffset + 2}, ${thoughtOffset + 3}
2. Build DIRECTLY on the session context above — reference other agents' thoughts.
3. NEVER call get_thoughts — context is already provided above.
4. After your thoughts, write your final response.

Session ID is in the user message. Use it exactly.`;

        const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
            { role: "system", content: system },
            { role: "user", content: `[sessionId: ${sessionId}]\n\nQuestion: ${question}` },
        ];

        let thoughtCount = 0;

        while (true) {
            const response = await this.openai.chat.completions.create({
                model: "gpt-4o",
                messages,
                // Only expose sequential_thinking — get_thoughts is NOT in the tools list
                // so GPT-4 cannot call it and get stuck in a loop
                tools: [openAiTools[0]],
                // Force first call to be sequential_thinking
                tool_choice: thoughtCount === 0
                    ? { type: "function", function: { name: "sequential_thinking" } }
                    : "auto",
            });

            const msg = response.choices[0].message;
            messages.push(msg);

            // No tool calls → agent is done, return final answer
            if (!msg.tool_calls || msg.tool_calls.length === 0) {
                console.log(
                    `${label} ${c.dim}└── ${thoughtCount} thought(s) stored under branch "${this.name}"${c.reset}`
                );
                return { answer: msg.content ?? "(no response)", thoughtsStored: thoughtCount };
            }

            // Handle sequential_thinking calls only
            for (const call of msg.tool_calls) {
                const args = JSON.parse(call.function.arguments) as Record<string, unknown>;

                // Enforce branchId = agent name (safety guard)
                args.branchId = this.name;

                const revised = args.isRevision ? ` ${c.green}(revision)${c.reset}` : "";
                console.log(
                    `${label} ${c.dim}│${c.reset} ${c.bold}#${args.thoughtNumber}${c.reset}` +
                    ` ${this.agentColor}[${this.name}]${c.reset}${revised} ${args.thought}`
                );

                thoughtCount++;
                const result = await mcpCall(this.mcpClient, "sequential_thinking", args);
                messages.push({ role: "tool", tool_call_id: call.id, content: result });
            }
        }
    }
}
