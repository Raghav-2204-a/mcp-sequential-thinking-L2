// ─────────────────────────────────────────────────────────────────────────────
// multi.ts — Level 4: Multi-Agent Shared Reasoning Orchestrator
//
// Runs 3 GPT-4 agents in sequence on ONE shared SQLite session:
//
//   Researcher  → investigates the question (branchId: "researcher")
//   Critic      → challenges the research   (branchId: "critic")
//   Synthesizer → combines both into answer (branchId: "synthesizer")
//
// All thoughts land in ONE session → one viz UI view → 3 branch colors
// ─────────────────────────────────────────────────────────────────────────────

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import OpenAI from "openai";
import * as readline from "readline";
import { fileURLToPath } from "url";
import path from "path";
import { Agent, c } from "./agent.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ─── Banner ───────────────────────────────────────────────────────────────────

function banner() {
    console.clear();
    console.log(`${c.magenta}${c.bold}`);
    console.log("  ╔═══════════════════════════════════════════════════════════════╗");
    console.log("  ║   🤝  Multi-Agent Sequential Thinking MCP  [LEVEL 4]         ║");
    console.log("  ║   💾  SQLite shared session  •  3 agents collaborate          ║");
    console.log("  ║   🔬 Researcher  →  🔍 Critic  →  🧩 Synthesizer             ║");
    console.log("  ╚═══════════════════════════════════════════════════════════════╝");
    console.log(c.reset);
}

// ─── Agent definitions ────────────────────────────────────────────────────────

const AGENT_DEFS = [
    {
        name: "researcher",
        role:
            "You are a thorough RESEARCHER. Your job is to deeply investigate the question, " +
            "gather all relevant facts, consider multiple angles, and present a well-structured " +
            "initial analysis. Be comprehensive and curious.",
    },
    {
        name: "critic",
        role:
            "You are a sharp CRITIC. Your job is to read the Researcher's thoughts and identify " +
            "weaknesses, gaps, assumptions, or alternative perspectives they may have missed. " +
            "Challenge their reasoning constructively. Be precise and analytical.",
    },
    {
        name: "synthesizer",
        role:
            "You are a wise SYNTHESIZER. Your job is to read both the Researcher's and Critic's " +
            "thoughts, reconcile their perspectives, and produce a balanced, final conclusion. " +
            "Integrate the best insights from both sides into a clear, actionable answer.",
    },
];

// ─── Run all agents on one shared session ────────────────────────────────────

async function runMultiAgent(
    openai: OpenAI,
    mcpClient: Client,
    question: string
): Promise<void> {

    const sessionId = `multi-${Date.now()}`;
    console.log(`\n  ${c.dim}Session: ${c.bold}${sessionId}${c.reset}`);
    console.log(`  ${c.dim}View live at: http://localhost:3333${c.reset}\n`);
    console.log(`  ${c.bold}Question:${c.reset} ${question}\n`);
    console.log(`${"─".repeat(68)}\n`);

    let thoughtOffset = 0;
    const results: { name: string; answer: string }[] = [];

    for (const def of AGENT_DEFS) {
        const agent = new Agent(def.name, def.role, openai, mcpClient);

        const { answer, thoughtsStored } = await agent.run(question, sessionId, thoughtOffset);
        thoughtOffset += thoughtsStored;

        results.push({ name: def.name, answer });

        console.log();
        const agentClr =
            def.name === "researcher" ? c.cyan :
                def.name === "critic" ? c.yellow : c.magenta;
        console.log(`${agentClr}${c.bold}${def.name.toUpperCase()} answer:${c.reset}`);
        console.log(`  ${answer}\n`);
        console.log(`${"─".repeat(68)}\n`);
    }

    // Final synthesized answer is the Synthesizer's output
    const final = results.find(r => r.name === "synthesizer");
    if (final) {
        console.log(`\n${c.green}${c.bold}✅ FINAL ANSWER (Synthesizer):${c.reset}`);
        console.log(`  ${final.answer}\n`);
    }

    console.log(`  ${c.dim}💾 All thoughts saved to SQLite session "${sessionId}"${c.reset}`);
    console.log(`  ${c.dim}🔍 Open http://localhost:3333 to visualize the full reasoning tree${c.reset}\n`);
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
    banner();

    // Check API key
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
        console.log(`\n  ${c.red}${c.bold}❌  OPENAI_API_KEY not set in .env!${c.reset}\n`);
        process.exit(1);
    }

    // Spawn MCP server once — all agents share it
    process.stdout.write(`  ${c.dim}Connecting to MCP server...${c.reset} `);
    const transport = new StdioClientTransport({
        command: "node",
        args: [
            "--experimental-sqlite",
            "--import", "tsx/esm",
            path.join(__dirname, "server.ts"),
        ],
    });

    const mcpClient = new Client(
        { name: "multi-agent-client", version: "4.0.0" },
        { capabilities: {} }
    );
    await mcpClient.connect(transport);
    console.log(`${c.green}${c.bold}connected ✓${c.reset}`);

    const openai = new OpenAI({ apiKey });
    console.log(`  ${c.dim}GPT-4o ready ✓${c.reset}`);
    console.log(`\n  ${c.bold}3 agents will collaborate:${c.reset}`);
    console.log(`    ${c.cyan}● Researcher${c.reset}  — investigates the question`);
    console.log(`    ${c.yellow}● Critic${c.reset}      — challenges the research`);
    console.log(`    ${c.magenta}● Synthesizer${c.reset} — combines into final answer`);
    console.log(`\n  ${c.dim}Commands: 'exit' to quit\n${c.reset}`);

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

    function prompt() {
        rl.question(`${c.bold}${c.magenta}Question${c.reset} ${c.dim}›${c.reset} `, async (input) => {
            const text = input.trim();
            if (!text) { prompt(); return; }

            if (text.toLowerCase() === "exit") {
                console.log(`\n  ${c.dim}Goodbye! 👋${c.reset}\n`);
                await mcpClient.close();
                rl.close();
                process.exit(0);
            }

            try {
                await runMultiAgent(openai, mcpClient, text);
            } catch (e: any) {
                console.log(`\n  ${c.red}❌  Error: ${e.message}${c.reset}\n`);
            }

            prompt();
        });
    }

    prompt();
}

main().catch((e) => { console.error("Fatal:", e); process.exit(1); });
