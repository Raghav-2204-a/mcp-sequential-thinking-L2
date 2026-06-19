# Sequential Thinking MCP Tool — Complete Learning Tutorial

## What you’re building

By the end, you’ll build a real MCP tool that allows an AI to:

* Think step-by-step
* Revise earlier thoughts
* Branch into alternative ideas
* Maintain reasoning history

This is exactly how advanced AI agents avoid messy reasoning.

---

# Part 1 — Core Concept: Why Sequential Thinking exists

Normally, AI reasoning looks like this internally:

```
User: Solve problem
AI: Thinks internally → outputs final answer
```

But with sequential thinking MCP:

```
User → AI → sequential_thinking tool → stores thought 1
                                  → stores thought 2
                                  → revises thought 1
                                  → branches thought path
                                  → returns structured reasoning
```

So instead of one invisible thought, reasoning becomes:

```
Thought 1
Thought 2
Thought 3 (revision)
Thought 4 (branch)
```

This makes AI:

* more accurate
* more debuggable
* more controllable
* more agent-like

---

# Part 2 — MCP Architecture Basics

Every MCP server has 3 components:

```
MCP Host (Claude, Cursor, etc)
        ↓
MCP Transport (stdio)
        ↓
MCP Server (your code)
        ↓
Tools (sequential_thinking)
```

Your job is building the bottom two layers.

---

# Part 3 — Create Project

Create folder:

```
mcp-sequential-thinking/
```

Initialize:

```
npm init -y
npm install @modelcontextprotocol/sdk zod
npm install -D typescript tsx @types/node
```

Create folders:

```
src/
```

---

# Part 4 — Your First MCP Server

Create:

```
src/server.ts
```

Basic server:

```ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

const server = new McpServer({
  name: "learning-sequential-thinking",
  version: "1.0.0"
});

const transport = new StdioServerTransport();

await server.connect(transport);
```

This creates an empty MCP server.

No tools yet.

---

# Part 5 — Understanding Tools

Tools are functions AI can call.

Example mental model:

```
Normal function:
add(1,2)

MCP tool:
tool("add", {a:1, b:2})
```

Sequential thinking tool is just a special function:

```
sequential_thinking({
 thought: "Analyze constraints",
 thoughtNumber: 1
})
```

---

# Part 6 — Create Memory Storage

We must store thoughts somewhere.

Add this above server code:

```ts
const sessions = new Map();
```

Think of it like:

```
sessions =
{
 session1: {
   thoughts: [...]
 }
}
```

---

# Part 7 — Create Your First Tool

Add:

```ts
import { z } from "zod";

server.registerTool(
  "sequential_thinking",
  {
    title: "Sequential Thinking Tool",

    description: "Stores step by step thoughts",

    inputSchema: z.object({
      sessionId: z.string(),
      thought: z.string(),
      thoughtNumber: z.number()
    })
  },

  async (args) => {

    let session = sessions.get(args.sessionId);

    if (!session) {
      session = { thoughts: [] };
      sessions.set(args.sessionId, session);
    }

    session.thoughts.push({
      thoughtNumber: args.thoughtNumber,
      thought: args.thought
    });

    return {
      content: [
        {
          type: "text",
          text: "Thought saved successfully"
        }
      ]
    };

  }
);
```

---

# Part 8 — How This Actually Works

When AI calls tool:

```
sequential_thinking({
 sessionId: "abc",
 thought: "Analyze problem",
 thoughtNumber: 1
})
```

Your server stores:

```
sessions = {
 "abc": {
   thoughts: [
     { thoughtNumber: 1, thought: "Analyze problem" }
   ]
 }
}
```

Now reasoning persists.

---

# Part 9 — Add Revision Capability

We allow AI to fix mistakes.

Update schema:

```ts
inputSchema: z.object({
 sessionId: z.string(),
 thought: z.string(),
 thoughtNumber: z.number(),
 isRevision: z.boolean().optional()
})
```

Update logic:

```ts
if(args.isRevision){

 const index = session.thoughts.findIndex(
   t => t.thoughtNumber === args.thoughtNumber
 );

 if(index !== -1){
   session.thoughts[index].thought = args.thought;
 }

}
else{
 session.thoughts.push({
   thoughtNumber: args.thoughtNumber,
   thought: args.thought
 });
}
```

Now AI can revise thoughts.

---

# Part 10 — Add Branching Capability

Branching allows alternative reasoning paths.

Example:

```
Main path:
1 → 2 → 3

Alternative path:
1 → 2 → 3A
```

Add:

```ts
branchId: z.string().optional()
```

Store:

```ts
session.thoughts.push({
 thoughtNumber: args.thoughtNumber,
 thought: args.thought,
 branchId: args.branchId || "main"
});
```

Now branches exist.

---

# Part 11 — Full Final Learning Version

Here is clean beginner version:

```ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const sessions = new Map();

const server = new McpServer({
 name: "learning-sequential-thinking",
 version: "1.0.0"
});

server.registerTool(
 "sequential_thinking",
 {
   title: "Sequential Thinking",

   description: "Stores reasoning step by step",

   inputSchema: z.object({
     sessionId: z.string(),
     thought: z.string(),
     thoughtNumber: z.number(),
     branchId: z.string().optional(),
     isRevision: z.boolean().optional()
   })
 },

 async (args) => {

   let session = sessions.get(args.sessionId);

   if(!session){
     session = { thoughts: [] };
     sessions.set(args.sessionId, session);
   }

   if(args.isRevision){

     const index = session.thoughts.findIndex(
       t => t.thoughtNumber === args.thoughtNumber
     );

     if(index !== -1){
       session.thoughts[index].thought = args.thought;
     }

   } else {

     session.thoughts.push({
       thoughtNumber: args.thoughtNumber,
       thought: args.thought,
       branchId: args.branchId || "main"
     });

   }

   return {
     content: [
       {
         type: "text",
         text: "Thought stored"
       }
     ]
   };

 }
);

await server.connect(new StdioServerTransport());
```

---

# Part 12 — Mental Model Summary

You built this system:

```
AI
 ↓
calls tool
 ↓
your MCP server
 ↓
stores reasoning
 ↓
returns confirmation
```

---

# Part 13 — What You Learned

You now understand:

* MCP servers
* MCP tools
* stdio transport
* session memory
* thought storage
* revision logic
* branching logic

This is the foundation of AI agents.

---

# Part 14 — Next Learning Levels (Recommended Path)

Level 1 (done)

* basic sequential thinking tool

Level 2

* persistent storage (SQLite)

Level 3

* reasoning visualization UI

Level 4

* multi-agent shared reasoning

Level 5

* autonomous agents
