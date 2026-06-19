// ─────────────────────────────────────────────────────────────────────────────
// autonomous.ts — Level 5: Autonomous Agent (Tool-Driven)
//
// GPT-4 drives the entire loop through tools it calls itself:
//   think           → store a reasoning step
//   create_subtask  → plan the next concrete action
//   execute_subtask → carry out that action + produce output
//   write_report    → save final markdown report to disk
//   goal_complete   → signal the goal is done
//
// No external Plan/Evaluate phases — the agent decides everything.
// All thoughts stored in SQLite → visible in viz UI (http://localhost:3333)
// ─────────────────────────────────────────────────────────────────────────────

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import OpenAI from "openai";
import * as readline from "readline";
import { fileURLToPath } from "url";
import path from "path";
import fs from "fs";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ─── Colors ──────────────────────────────────────────────────────────────────

const c = {
    reset: "\x1b[0m", bold: "\x1b[1m", dim: "\x1b[2m",
    cyan: "\x1b[36m", yellow: "\x1b[33m", magenta: "\x1b[35m",
    green: "\x1b[32m", red: "\x1b[31m", white: "\x1b[97m",
    blue: "\x1b[34m",
};

// ─── Banner ───────────────────────────────────────────────────────────────────

function banner() {
    console.clear();
    console.log(`\n${c.bold}${c.white}╔══════════════════════════════════════════════════════════╗`);
    console.log(`║  ${c.yellow}🤖${c.white}  Autonomous Agent  ${c.dim}Level 5${c.white}                          ║`);
    console.log(`║  ${c.dim}Give it a goal. It plans and executes on its own.${c.white}         ║`);
    console.log(`╚══════════════════════════════════════════════════════════╝${c.reset}\n`);
}

// ─── MCP helpers ─────────────────────────────────────────────────────────────

async function storeThought(
    mcp: Client,
    sessionId: string,
    thoughtNumber: number,
    thought: string,
    branchId = "main"
): Promise<void> {
    await mcp.callTool({
        name: "sequential_thinking",
        arguments: { sessionId, thought, thoughtNumber, branchId },
    });
}

/** Read all thoughts for a session directly from SQLite — fast, no MCP round-trip */
function getSessionThoughts(sessionId: string): unknown[] {
    try {
        const { DatabaseSync } = require("node:sqlite") as any;
        const db = new DatabaseSync(
            path.join(__dirname, "..", "data", "thoughts.db")
        );
        const rows = db
            .prepare("SELECT * FROM thoughts WHERE session_id = ? ORDER BY created_at ASC")
            .all(sessionId);
        db.close();
        return rows;
    } catch {
        return [];
    }
}

// ─── Tools the agent can call ────────────────────────────────────────────────

const AGENT_TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
    {
        type: "function",
        function: {
            name: "think",
            description: "Store a reasoning step before acting. Use this frequently.",
            parameters: {
                type: "object",
                properties: {
                    thought: { type: "string", description: "Your reasoning" },
                },
                required: ["thought"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "create_subtask",
            description: "Break the goal into a specific subtask to execute next.",
            parameters: {
                type: "object",
                properties: {
                    subtask: { type: "string", description: "What to do next" },
                    reason: { type: "string", description: "Why this subtask is needed" },
                },
                required: ["subtask", "reason"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "execute_subtask",
            description: "Execute a subtask and produce its real output.",
            parameters: {
                type: "object",
                properties: {
                    subtask: { type: "string" },
                    output: { type: "string", description: "The actual result or content produced" },
                },
                required: ["subtask", "output"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "write_report",
            description:
                "Write the final report when the goal is fully complete. " +
                "Content must be a complete markdown article with # Title, ## Introduction, " +
                "## [Topic sections with numbered lists], ## Conclusion.",
            parameters: {
                type: "object",
                properties: {
                    title: { type: "string" },
                    content: { type: "string", description: "Full report in markdown" },
                },
                required: ["title", "content"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "goal_complete",
            description: "Signal that the goal has been fully achieved. Call this AFTER write_report.",
            parameters: {
                type: "object",
                properties: {
                    summary: { type: "string", description: "One sentence summary of what was accomplished" },
                },
                required: ["summary"],
            },
        },
    },
];

// ─── Autonomous agent loop ────────────────────────────────────────────────────

async function runAutonomousAgent(
    goal: string,
    openai: OpenAI,
    mcp: Client
): Promise<void> {
    const sessionId = `agent-${Date.now()}`;
    const startTime = Date.now();
    const MAX_ITERATIONS = 20;

    console.log(`\n${c.cyan}${c.bold}Goal:${c.reset} ${goal}`);
    console.log(`${c.dim}Session: ${sessionId}  •  View live: http://localhost:3333${c.reset}\n`);

    const subtasks: string[] = [];
    const results: { subtask: string; output: string }[] = [];
    let thoughtNum = 1;
    let iteration = 0;
    let goalDone = false;
    let finalSummary = "";

    const systemPrompt = `You are an autonomous AI agent. You have been given a goal to complete entirely on your own.

Your process:
1. Use "think" to reason about what to do next (store your reasoning)
2. Use "create_subtask" to define the next concrete action
3. Use "execute_subtask" to carry out that action and produce REAL, detailed output
4. Repeat steps 1-3 until you have enough material for a complete, thorough report
5. Use "write_report" to save a final well-structured markdown report
6. Use "goal_complete" to signal you are done

Rules:
- Always think before acting
- Be thorough — produce real, detailed content in execute_subtask
- write_report content must be a complete article: # Title, ## Introduction, ## [sections], ## Conclusion
- You decide when you are done — no human will intervene
- Maximum ${MAX_ITERATIONS} iterations`;

    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
        { role: "system", content: systemPrompt },
        {
            role: "user",
            content: `Your goal: ${goal}\n\nBegin autonomously. Think, plan, execute, and complete this goal.`,
        },
    ];

    console.log(`${c.yellow}${c.bold}┌── Agent starting autonomous loop...${c.reset}`);

    while (!goalDone && iteration < MAX_ITERATIONS) {
        iteration++;
        console.log(`\n${c.dim}── Iteration ${iteration}/${MAX_ITERATIONS} ${"─".repeat(40)}${c.reset}`);

        const response = await openai.chat.completions.create({
            model: "gpt-4o",
            messages,
            tools: AGENT_TOOLS,
            tool_choice: "required",   // agent MUST call a tool every iteration
            max_tokens: 2000,
        });

        const choice = response.choices[0];
        messages.push({
            role: "assistant",
            content: choice.message.content ?? null,
            tool_calls: choice.message.tool_calls,
        });

        if (!choice.message.tool_calls) break;

        for (const tc of choice.message.tool_calls) {
            const args = JSON.parse(tc.function.arguments) as Record<string, string>;
            let toolResult = "";

            switch (tc.function.name) {

                case "think":
                    console.log(`${c.blue}💭 THINK:${c.reset} ${c.dim}${args.thought}${c.reset}`);
                    await storeThought(mcp, sessionId, thoughtNum++, args.thought, "reasoning");
                    toolResult = "Thought stored.";
                    break;

                case "create_subtask":
                    subtasks.push(args.subtask);
                    console.log(`${c.cyan}📋 SUBTASK:${c.reset} ${args.subtask}`);
                    console.log(`   ${c.dim}Reason: ${args.reason}${c.reset}`);
                    await storeThought(
                        mcp, sessionId, thoughtNum++,
                        `Subtask: ${args.subtask} | Reason: ${args.reason}`,
                        "planning"
                    );
                    toolResult = `Subtask created: ${args.subtask}`;
                    break;

                case "execute_subtask":
                    results.push({ subtask: args.subtask, output: args.output });
                    console.log(`${c.green}⚡ EXECUTE:${c.reset} ${args.subtask}`);
                    console.log(`   ${c.dim}${args.output.substring(0, 120)}...${c.reset}`);
                    await storeThought(
                        mcp, sessionId, thoughtNum++,
                        `Executed: ${args.subtask} ↳ ${args.output.substring(0, 300)}`,
                        "execution"
                    );
                    toolResult = "Executed. Output recorded.";
                    break;

                case "write_report": {
                    const reportsDir = path.join(__dirname, "..", "reports");
                    fs.mkdirSync(reportsDir, { recursive: true });

                    const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
                    const safeTitle = args.title.slice(0, 40).replace(/[^a-z0-9]+/gi, "_").toLowerCase();
                    const reportPath = path.join(reportsDir, `${timestamp}_${safeTitle}.md`);

                    const footer = [
                        ``,
                        `---`,
                        `> **Session:** ${sessionId}  `,
                        `> **Date:** ${new Date().toLocaleString()}  `,
                        `> **Goal:** ${goal}`,
                    ].join("\n");

                    const fullContent = `# ${args.title}\n\n${args.content}${footer}`;
                    fs.writeFileSync(reportPath, fullContent, "utf8");

                    console.log(`\n${c.magenta}${c.bold}📄 REPORT WRITTEN:${c.reset} ${c.dim}${reportPath}${c.reset}`);
                    await storeThought(mcp, sessionId, thoughtNum++, `Final report written: ${args.title}`, "output");
                    toolResult = `Report saved to: ${reportPath}`;
                    break;
                }

                case "goal_complete":
                    goalDone = true;
                    finalSummary = args.summary;
                    console.log(`\n${c.green}${c.bold}✅ GOAL COMPLETE:${c.reset} ${args.summary}`);
                    await storeThought(mcp, sessionId, thoughtNum++, `Goal complete: ${args.summary}`, "completion");
                    toolResult = "Goal marked complete.";
                    break;
            }

            messages.push({ role: "tool", tool_call_id: tc.id, content: toolResult });
        }

        if (goalDone) break;
    }

    // ── Summary ──────────────────────────────────────────────────────────────

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    const allThoughts = getSessionThoughts(sessionId);

    console.log(`\n${c.bold}${c.white}╔─ Agent Run Complete ────────────────────────────────────`);
    console.log(`║${c.reset}`);
    console.log(`${c.white}║${c.reset}  ${c.bold}Goal:${c.reset}        ${goal}`);
    console.log(`${c.white}║${c.reset}  ${c.bold}Summary:${c.reset}     ${finalSummary}`);
    console.log(`${c.white}║${c.reset}  ${c.bold}Subtasks:${c.reset}    ${subtasks.length} planned & executed`);
    console.log(`${c.white}║${c.reset}  ${c.bold}Thoughts:${c.reset}    ${allThoughts.length} stored in SQLite`);
    console.log(`${c.white}║${c.reset}  ${c.bold}Iterations:${c.reset}  ${iteration}/${MAX_ITERATIONS}`);
    console.log(`${c.white}║${c.reset}  ${c.bold}Time:${c.reset}        ${elapsed}s`);
    console.log(`${c.white}║${c.reset}  ${c.bold}Session:${c.reset}     ${sessionId}`);
    console.log(`${c.white}║${c.reset}`);
    console.log(`${c.white}╚────────────────────────────────────────────────────────${c.reset}`);
    console.log(`${c.dim}  👁  Visualize at http://localhost:3333${c.reset}`);
    console.log(`${c.dim}  📁  Reports saved in: reports/${c.reset}\n`);
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
    banner();

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
        console.log(`\n  ${c.red}${c.bold}❌  OPENAI_API_KEY not set in .env!${c.reset}\n`);
        process.exit(1);
    }

    // Spawn shared MCP server
    process.stdout.write(`${c.dim}Connecting to MCP server...${c.reset} `);
    const transport = new StdioClientTransport({
        command: "node",
        args: ["--experimental-sqlite", "--import", "tsx/esm",
            path.join(__dirname, "server.ts")],
    });
    const mcp = new Client(
        { name: "autonomous-agent", version: "5.0.0" },
        { capabilities: {} }
    );
    await mcp.connect(transport);
    console.log(`${c.green}${c.bold}MCP connected ✓${c.reset}\n`);

    const openai = new OpenAI({ apiKey });

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = (q: string) => new Promise<string>((res) => rl.question(q, res));

    while (true) {
        const goal = await ask(`${c.bold}${c.yellow}Give the agent a goal › ${c.reset}`);
        if (goal.toLowerCase() === "exit") break;
        if (!goal.trim()) continue;

        try {
            await runAutonomousAgent(goal.trim(), openai, mcp);
        } catch (e: any) {
            console.log(`\n  ${c.red}❌  Error: ${e.message}${c.reset}\n`);
        }
    }

    rl.close();
    await mcp.close();
    process.exit(0);
}

main().catch((e) => { console.error("Fatal:", e); process.exit(1); });
