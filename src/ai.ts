import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import OpenAI from "openai";
import * as readline from "readline";
import { fileURLToPath } from "url";
import path from "path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ─── Colors ───────────────────────────────────────────────────────────────────

const c = {
  reset: "\x1b[0m", bold: "\x1b[1m", dim: "\x1b[2m",
  cyan: "\x1b[36m", green: "\x1b[32m", yellow: "\x1b[33m",
  red: "\x1b[31m", blue: "\x1b[34m", magenta: "\x1b[35m", white: "\x1b[37m",
};

// ─── Banner ───────────────────────────────────────────────────────────────────

function banner() {
  console.clear();
  console.log(`${c.cyan}${c.bold}`);
  console.log("  ╔═══════════════════════════════════════════════════════╗");
  console.log("  ║   🤖  GPT-4  ×  Sequential Thinking MCP              ║");
  console.log("  ║   💾  SQLite persistent  •  forced step-by-step      ║");
  console.log("  ║   Ask anything — GPT-4 thinks before answering       ║");
  console.log("  ╚═══════════════════════════════════════════════════════╝");
  console.log(c.reset);
}

// ─── OpenAI tool definitions ──────────────────────────────────────────────────

const openAiTools: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "sequential_thinking",
      description:
        "REQUIRED: You MUST call this before answering ANYTHING. " +
        "Record each reasoning step one at a time (minimum 3 steps). " +
        "Use isRevision=true to fix an earlier thought. " +
        "Use branchId to explore an alternative approach.",
      parameters: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Session ID provided in the user message" },
          thought: { type: "string", description: "Your reasoning for this step" },
          thoughtNumber: { type: "number", description: "Step number starting at 1" },
          branchId: { type: "string", description: "Branch name, default: main" },
          isRevision: { type: "boolean", description: "True to overwrite an existing thought number" },
        },
        required: ["sessionId", "thought", "thoughtNumber"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_thoughts",
      description: "Review your full reasoning chain before writing the final answer.",
      parameters: {
        type: "object",
        properties: {
          sessionId: { type: "string" },
          branchId: { type: "string" },
        },
        required: ["sessionId"],
      },
    },
  },
];

// ─── System prompt ────────────────────────────────────────────────────────────

const SYSTEM = `You are a careful, methodical reasoner powered by MCP sequential thinking with SQLite persistence.

You MUST follow this EXACT pattern for every single user message — no exceptions:

STEP 1 → call sequential_thinking with thoughtNumber=1, branchId="main"
         → Understand and restate the problem clearly

STEP 2 → call sequential_thinking with thoughtNumber=2, branchId="main"
         → Break down your primary approach

STEP 3 → call sequential_thinking with thoughtNumber=3, branchId="branch-alt"
         → Explore a completely DIFFERENT alternative approach (MUST use branchId="branch-alt")

STEP 4 → call sequential_thinking with thoughtNumber=2, branchId="main", isRevision=true
         → Revise step 2 on the main branch if the alternative revealed something better

STEP 5 → call sequential_thinking with thoughtNumber=4, branchId="main"
         → Conclude: pick the best approach and why

STEP 6 → call get_thoughts to review your full reasoning chain

STEP 7 → write your final answer clearly and concisely

CRITICAL RULES:
- You MUST call sequential_thinking at least 4 times per message
- You MUST use branchId="branch-alt" on at least one thought (Step 3)
- You MUST use isRevision=true on at least one thought (Step 4)
- NEVER skip branching — it is the whole point of this system
- All thoughts are saved to SQLite and visible in the viz UI at localhost:3333
- The sessionId is provided in the user message — always use it exactly`;

// ─── MCP call helper ──────────────────────────────────────────────────────────

async function mcpCall(client: Client, name: string, args: Record<string, unknown>): Promise<string> {
  const res = await client.callTool({ name, arguments: args });
  return (res.content as Array<{ type: string; text: string }>).map((c) => c.text).join("\n");
}

// ─── Print a thought live as GPT-4 stores it ─────────────────────────────────

function printThought(args: Record<string, unknown>) {
  const branch = (args.branchId as string) || "main";
  const revised = args.isRevision ? ` ${c.green}(revision)${c.reset}` : "";
  const branchClr = branch !== "main" ? c.magenta : c.blue;
  console.log(
    `  ${c.dim}│${c.reset} ${c.yellow}${c.bold}#${args.thoughtNumber}${c.reset} ` +
    `${branchClr}[${branch}]${c.reset}${revised} ${c.white}${args.thought}${c.reset}`
  );
}

// ─── Run one full AI turn ─────────────────────────────────────────────────────

async function runTurn(
  openai: OpenAI,
  mcpClient: Client,
  sessionId: string,
  userMsg: string,
  history: OpenAI.Chat.Completions.ChatCompletionMessageParam[]
): Promise<string> {

  history.push({ role: "user", content: `[sessionId: ${sessionId}]\n\n${userMsg}` });

  const messages = [...history];
  let thoughtCount = 0;

  console.log(`\n  ${c.dim}┌── GPT-4 is reasoning...${c.reset}`);

  while (true) {
    const response = await openai.chat.completions.create({
      model: "gpt-4o",
      messages,
      tools: openAiTools,
      // Force first call to be sequential_thinking
      tool_choice: thoughtCount === 0
        ? { type: "function", function: { name: "sequential_thinking" } }
        : "auto",
    });

    const msg = response.choices[0].message;
    messages.push(msg);

    // No tool calls = GPT-4 is done reasoning, return the answer
    if (!msg.tool_calls || msg.tool_calls.length === 0) {
      console.log(`  ${c.dim}└── ${thoughtCount} thought(s) stored in SQLite${c.reset}\n`);
      return msg.content ?? "(no response)";
    }

    // Handle each tool call
    for (const call of msg.tool_calls) {
      const args = JSON.parse(call.function.arguments) as Record<string, unknown>;
      let result: string;

      if (call.function.name === "sequential_thinking") {
        thoughtCount++;
        printThought(args);
        result = await mcpCall(mcpClient, "sequential_thinking", args);

      } else if (call.function.name === "get_thoughts") {
        result = await mcpCall(mcpClient, "get_thoughts", args);
        console.log(`  ${c.dim}│  [reviewed reasoning chain]${c.reset}`);

      } else {
        result = `Unknown tool: ${call.function.name}`;
      }

      messages.push({ role: "tool", tool_call_id: call.id, content: result });
    }
  }
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  banner();

  // Check API key
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.log(`\n  ${c.red}${c.bold}❌  OPENAI_API_KEY not set!${c.reset}\n`);
    console.log(`  Run this first:\n`);
    console.log(`  ${c.yellow}$env:OPENAI_API_KEY = "sk-..."${c.reset}   ← PowerShell\n`);
    process.exit(1);
  }

  // Connect to MCP server (spawns it as child process)
  process.stdout.write(`  ${c.dim}Connecting to MCP server...${c.reset} `);
  const transport = new StdioClientTransport({
    command: "node",
    args: ["--experimental-sqlite", "--import", "tsx/esm", path.join(__dirname, "server.ts")],
  });
  const mcpClient = new Client({ name: "ai-client", version: "2.0.0" }, { capabilities: {} });
  await mcpClient.connect(transport);
  console.log(`${c.green}${c.bold}connected ✓${c.reset}`);

  const openai = new OpenAI({ apiKey });
  console.log(`  ${c.dim}GPT-4o ready ✓${c.reset}\n`);
  console.log(`  ${c.bold}Ask GPT-4 anything.${c.reset} ${c.dim}It will think step-by-step using MCP before answering.${c.reset}`);
  console.log(`  ${c.dim}Commands: 'clear' to reset conversation, 'exit' to quit.\n${c.reset}`);

  const history: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: SYSTEM },
  ];

  let turn = 0;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  function prompt() {
    rl.question(`${c.bold}${c.cyan}You${c.reset} ${c.dim}›${c.reset} `, async (input) => {
      const text = input.trim();
      if (!text) { prompt(); return; }

      if (text.toLowerCase() === "exit") {
        console.log(`\n  ${c.dim}Goodbye! 👋${c.reset}\n`);
        await mcpClient.close(); rl.close(); process.exit(0);
      }

      if (text.toLowerCase() === "clear") {
        history.length = 1; turn = 0;
        console.log(`\n  ${c.yellow}Conversation cleared.${c.reset}\n`);
        prompt(); return;
      }

      turn++;
      const sessionId = `turn-${turn}`;

      try {
        const answer = await runTurn(openai, mcpClient, sessionId, text, history);
        console.log(`${c.bold}${c.green}GPT-4${c.reset} ${c.dim}›${c.reset} ${answer}\n`);
        history.push({ role: "assistant", content: answer });
      } catch (e: any) {
        console.log(`\n  ${c.red}❌  Error: ${e.message}${c.reset}\n`);
      }

      prompt();
    });
  }

  prompt();
}

main().catch((e) => { console.error("Fatal:", e); process.exit(1); });