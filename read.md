# MCP Sequential Thinking L2 - Project Explanation

## 1. What this project is

This repository is a learning and experimentation stack for **sequential reasoning with MCP (Model Context Protocol)** across multiple maturity levels:

- **Level 1**: in-memory thought storage (volatile)
- **Level 2**: SQLite persistence (durable thoughts)
- **Level 4**: multi-agent collaboration (Researcher -> Critic -> Synthesizer)
- **Level 5**: autonomous agent loop (plan/execute/report via tools)

The core idea is that GPT models do not only produce a final answer. They explicitly store intermediate reasoning steps as structured "thoughts" that can be revised, branched, queried, and visualized.

## 2. High-level architecture

The system has 4 main layers:

1. **MCP Servers** (`src/server_l1.ts`, `src/server.ts`)
- Expose tools like `sequential_thinking`, `get_thoughts`, `clear_session`, `list_sessions`.
- Persist thoughts either in RAM (L1) or SQLite (L2+).

2. **AI Clients / Orchestrators** (`src/ai_l1.ts`, `src/ai.ts`, `src/multi.ts`, `src/autonomous.ts`, `src/agent.ts`)
- Connect to MCP server over stdio.
- Call OpenAI chat completions with tool calling enabled.
- Execute tool calls and feed tool results back to the model.

3. **Data Layer** (`src/db.ts`)
- Creates and manages SQLite schema.
- Provides CRUD helpers for sessions/thoughts.

4. **Visualization API + UI** (`src/api.ts`, `public/*`)
- Express API serves sessions and thoughts.
- Browser UI polls and renders timeline/branches/revisions.

## 3. Important files and what they do

### Config and scripts

- `package.json`
  - Defines all run scripts (`level1`, `ai-l1`, `ai`, `multi`, `auto`, `server`, `viz`).
  - Uses `node --experimental-sqlite --import tsx/esm`.
- `tsconfig.json`
  - TypeScript config targeting Node16 module behavior and ES2022.
- `opencode.json`
  - MCP remote config for Context7.

### Core backend

- `src/db.ts`
  - Opens `data/thoughts.db`.
  - Creates schema (`sessions`, `thoughts`).
  - Exposes helpers: `addThought`, `reviseThought`, `getThoughts`, `getBranches`, `countThoughts`, `deleteSession`, `listAllSessions`.

- `src/server.ts` (Level 2 MCP server)
  - Registers MCP tools:
    - `sequential_thinking`
    - `get_thoughts`
    - `clear_session`
    - `list_sessions`
  - Uses SQLite-backed functions from `db.ts`.

- `src/server_l1.ts` (Level 1 MCP server)
  - Same concept as L2 but stores sessions in a JS `Map`.
  - Data is lost on process exit.

- `src/api.ts`
  - Express server for visualization:
    - `GET /api/sessions`
    - `GET /api/sessions/:id/thoughts`
    - `GET /api/sessions/:id/branches`
    - `DELETE /api/sessions/:id`
  - Serves `public/index.html`, `public/style.css`, `public/app.js`.

### AI clients and orchestrators

- `src/ai_l1.ts`
  - CLI chat client for Level 1.
  - Forces GPT to call `sequential_thinking` before final answer.

- `src/ai.ts`
  - CLI chat client for Level 2 (SQLite).
  - Supports both `sequential_thinking` and `get_thoughts`.

- `src/agent.ts`
  - Reusable `Agent` class for multi-agent runs.
  - Each agent writes to its own branch (`researcher`, `critic`, `synthesizer`).

- `src/multi.ts`
  - Level 4 orchestrator.
  - Runs three agents sequentially in one shared session.

- `src/autonomous.ts`
  - Level 5 autonomous loop.
  - Model drives itself via tools:
    - `think`
    - `create_subtask`
    - `execute_subtask`
    - `write_report`
    - `goal_complete`
  - Writes report markdown files in `reports/`.

### Frontend visualizer

- `public/index.html` + `public/style.css` + `public/app.js`
  - Modern timeline visualizer.
  - Auto-refreshes every 3 seconds.
  - Supports search, session select, stats, branch legend, and delete.

### Legacy file

- `index.html` (root)
  - Older single-file UI that expects `/api/thoughts`.
  - Current API in `src/api.ts` uses `/api/sessions/*`, so this root file is legacy and not the default app served by `viz`.

## 4. Data model

SQLite schema in `src/db.ts`:

- `sessions`
  - `id` (TEXT, PK)
  - `created_at`

- `thoughts`
  - `id` (INTEGER PK AUTOINCREMENT)
  - `session_id`
  - `thought_number`
  - `thought`
  - `branch_id` (default `main`)
  - `created_at`
  - `revised_at` (nullable)

Conceptually:
- A **session** is one reasoning run/thread.
- A **thought** is one explicit reasoning step.
- `branch_id` lets you fork alternative lines of reasoning.
- `isRevision` updates an existing thought number in the same branch.

## 5. How a normal Level 2 turn works (`npm run ai`)

1. User enters prompt in terminal.
2. Client adds `[sessionId: turn-N]` to model input.
3. GPT is forced to call `sequential_thinking` first.
4. Client executes each tool call via MCP server.
5. MCP server stores thoughts in SQLite.
6. Tool results are pushed back into model context.
7. When model stops calling tools, final answer is printed.
8. Visualizer can show the stored chain in real time.

## 6. Multi-agent flow (`npm run multi`)

Single shared session:

1. **Researcher** creates early branches and facts.
2. **Critic** reads shared history, challenges weaknesses.
3. **Synthesizer** merges both into final answer.

All branches are visible together in one session timeline.

## 7. Autonomous flow (`npm run auto`)

The model repeatedly must call a tool (`tool_choice: "required"`). It decides:

- what to think,
- what subtask to create,
- what output to produce,
- when to write report,
- when to mark completion.

Every major action is mirrored into SQLite thoughts and final report files are saved to `reports/`.

## 8. How to run

### Prerequisites

- Node.js with support for `--experimental-sqlite`
- `npm install`
- `.env` containing:

```env
OPENAI_API_KEY=sk-...
```

### Commands

```bash
# Level 1 MCP server only
npm run level1

# Level 1 AI client
npm run ai-l1

# Level 2 MCP server only
npm run server

# Level 2 AI client
npm run ai

# Multi-agent (Level 4)
npm run multi

# Autonomous agent (Level 5)
npm run auto

# Visualization API + frontend
npm run viz
```

Open visualizer at:

- `http://localhost:3333`

## 9. Notable implementation details

- `db.ts` uses `process.cwd()` for stable DB pathing even when server is spawned as child process.
- SQL parameter style uses named params (`$sessionId`) for `node:sqlite` compatibility.
- `ai.ts` forces first tool call to prevent direct-answer bypass.
- `agent.ts` intentionally avoids exposing `get_thoughts` during loop to prevent tool-call loops.
- `public/app.js` avoids unnecessary rerenders by caching rendered thought count per session.

## 10. Current caveats

- `package.json` has `"client": ... src/client.ts`, but `src/client.ts` is not present in this repo snapshot.
- Root `index.html` is legacy and does not match current API routes in `src/api.ts`.

## 11. Suggested cleanup (optional)

1. Remove or update legacy `index.html`.
2. Remove/fix `client` script if `src/client.ts` is intentionally absent.
3. Add a canonical `README.md` that points to this explanation and usage matrix by level.

