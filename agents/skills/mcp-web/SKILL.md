---
name: mcp-web
description: Build frontend apps whose state and actions are exposed to AI agents via MCP. Use when building MCP-Web apps, exposing frontend state to AI, creating AI-controllable web UIs, registering MCP tools, or when the user mentions MCP-Web, MCPWeb, or @mcp-web packages.
---

# MCP-Web

Build web applications that AI agents can understand and control through the Model Context Protocol.

**Design Principle**: Structure your app around **declarative, reactive state** that can be easily exposed to AI agents via tools.

## Project Structure

```
your-project/
├── mcp-web.config.{ts,js}  # MCPWeb configuration
├── bridge.ts               # Bridge server entry point
├── agent.ts                # Agent server (optional, for frontend queries)
├── src/
│   ├── schemas.ts          # Zod schemas ONLY (no TypeScript types)
│   ├── types.ts            # TypeScript types derived from schemas via z.infer<>
│   ├── states.ts           # Declarative reactive state management
│   ├── mcp.ts              # MCPWeb instantiation
│   ├── tools.ts            # Tool registration (state tools + action tools)
│   ├── queries/            # Frontend-triggered queries (optional)
│   └── <app files>         # Your application code
└── package.json
```

### File Organization Guidelines

**Co-locate when small**: If schemas, types, states, or tools would each be under ~100 lines, keep them in single files (`schemas.ts`, `types.ts`, `states.ts`, `tools.ts`). Co-location makes it easier to reason about all related code together.

**Split when large**: Only create subdirectories (e.g., `schemas/`, `states/`) when individual files exceed ~150-200 lines OR when there are clear domain boundaries.

**Separate schemas from types**: Always keep Zod schemas and TypeScript types in separate files:
- `schemas.ts` - Zod schema definitions only
- `types.ts` - TypeScript types derived from schemas using `z.infer<>`

```typescript
// types.ts - derive types from schemas, never define types manually
import type { z } from 'zod';
import type { TodoSchema, ProjectSchema } from './schemas';

export type Todo = z.infer<typeof TodoSchema>;
export type Project = z.infer<typeof ProjectSchema>;
```

## The State-Schema-Tool Pattern

### 1. Define Schemas First (`schemas.ts`)

Schemas are your contract with the AI. Use `.describe()` extensively!

```typescript
import { z } from 'zod';

export const TodoSchema = z.object({
  id: z.string().describe('Unique identifier'),
  title: z.string().min(1).describe('Todo title'),
  completed: z.boolean().describe('Completion status'),
  priority: z.enum(['low', 'medium', 'high']).describe('Priority level'),
}).describe('A single todo item');
```

### 2. Create Declarative Reactive State (`state.ts`)

Use your framework's reactivity for derived values:

```typescript
// Svelte runes example
let gameState = $state<GameState>(createInitialState());
const validMoves = $derived(getLegalMoves(gameState));

export const state = {
  get gameState() { return gameState; },
  set gameState(value) { gameState = value; },
  get validMoves() { return validMoves; },
};
```

### 3. Instantiate MCPWeb (`mcp.ts`)

```typescript
import { MCPWeb } from '@mcp-web/core';  // ← Class is MCPWeb (not MCPWebBridge)
import { MCP_WEB_CONFIG } from '../mcp-web.config';

export const mcpWeb = new MCPWeb(MCP_WEB_CONFIG);
```

### 4. Register Tools (`tools.ts`)

Keep all tool registrations in a single `tools.ts` file when under ~100 lines:

```typescript
import { mcpWeb } from './mcp';
import { TodosSchema, SettingsSchema } from './schemas';
import { todosAtom, settingsAtom } from './states';
import { getDefaultStore } from 'jotai';

const store = getDefaultStore();

// Expose state - returns [getter, setter, cleanup]
mcpWeb.addStateTools({
  name: 'todos',
  description: 'List of all todo items',
  get: () => store.get(todosAtom),
  set: (value) => store.set(todosAtom, value),
  schema: TodosSchema,
  expand: true,  // For collections
});

// Add actions for complex operations
mcpWeb.addTool({
  name: 'complete_todo',
  description: 'Mark a todo as completed',
  handler: (input) => { /* ... */ },
  inputSchema: CompleteTodoSchema,
  // Optional MCP hints. Completing a todo twice changes nothing more.
  annotations: { idempotentHint: true },
});
```

Mark tools that only read with `annotations: { readOnlyHint: true }`. Hosts
such as Claude may offer "Always allow" only for read-only tools. Set
`destructiveHint: true` only on tools that delete, and `destructiveHint: false`
on tools that only add.

## State Tools vs Action Tools

### Use State Tools (`addStateTools`) for:
- Simple primitives (strings, numbers, booleans)
- Fixed-shape objects (always same keys)
- Configuration and preferences

### Use Action Tools (`addTool`) for:
- Changing shape of state (add/remove items)
- Validation or business logic
- Updating multiple states atomically
- Operations with side effects

With an `outputSchema`, every result is checked against it, and a result
that doesn't match fails the call. When the schema is an object, AI apps also
get the result as structured data. To report a failure, throw an error; the
output schema doesn't apply to it. A JSON Schema output schema is checked as
draft-07, the way MCP clients check it, so write tuples with an `items` array.
It isn't checked on a page whose Content Security Policy blocks compiling
code; a Zod output schema always is.

## Large State: Code Mode

When state is large or grows, add `codeMode: createCodeMode()` (from
`@mcp-web/core/code`). AI then gets the getter and a `code_<name>` tool that
runs a program, which reads, changes, and writes the state. AI only
writes the change, never the whole state:

```typescript
import { createCodeMode } from '@mcp-web/core/code';

mcpWeb.addStateTools({
  name: 'todo_app',
  description: 'Todo application state',
  schema: AppSchema,
  get: () => store.app,
  set: (value) => { store.app = value; },
  codeMode: createCodeMode(),
});
```

When a program fails, the state is restored from a snapshot, so `get` must
return a value `structuredClone` can copy (e.g. `$state.snapshot(app)` in
Svelte).

Programs run in a sandboxed iframe in a page and in a worker thread in Node and
Bun, such as in tests. Only the iframe is a sandbox: the worker has the
process's access to files and the network. Elsewhere, such as in a web worker,
pass `executor`.

Tools called from a program can't ask the user, so keep a tool that needs
`elicit` or an `onBeforeChange` confirmation out of code mode.

`expand: true` instead generates add/set/delete tools for arrays and records.
Usually code mode makes it unnecessary. Use it when AI-written code can't run,
or when the schema is too large to describe as one type. Any state with many
tools, from `expand` or `schemaSplit`, should also use `codeMode`: one code
tool over many small tools cut tokens by about 90% in our experiments. See
[efficient state tools](https://mcp-web.dev/efficient-state-tools) and the
[code tool](https://mcp-web.dev/tools/code).

## Large Schemas: Schema Index

When the state follows a large format that AI already knows and that has an
official JSON Schema, such as a chart grammar, AI writes the whole state at
once, and JSON works as well as code mode. Describe the schema with a compact
index instead of in full:

```typescript
import { createSchemaIndex, VISUALIZATION_SCHEMA_ROLES } from '@mcp-web/core';
import vegaLiteSchema from 'vega-lite/vega-lite-schema.json';

mcpWeb.addStateTools({
  name: 'spec',
  description: 'The Vega-Lite spec of the chart',
  schema: SpecSchema,
  get: () => store.spec,
  set: (value) => { store.spec = value; },
  schemaIndex: createSchemaIndex(vegaLiteSchema, {
    roles: VISUALIZATION_SCHEMA_ROLES, // Only for chart grammars
  }),
});
```

The index lists every property name and as many property types as fit in
8 KiB. The setter then takes any object as `value` and still validates it
against `schema`. It works for whole states only, not with `expand` or
`schemaSplit`. It hasn't been tested on an app's own schema, which AI doesn't
know, and for less familiar formats, hints from past errors helped more. See
[large schemas](https://mcp-web.dev/large-schema#schema-index).

### System-Generated Fields

Mark auto-generated fields with `system()` to hide from AI:

```typescript
import { system, id } from '@mcp-web/core';

const TodoSchema = z.object({
  id: id(system(z.string().default(() => crypto.randomUUID()))),
  created_at: system(z.number().default(() => Date.now())),
  title: z.string(),  // User-visible
});
```

## Key Design Rules

### Schema Design
- **Size**: 5-20 properties per setter tool
- **Depth**: Keep schemas flat
- **Large state**: Use `codeMode`; `expand: true` only for narrow cases, and then with `codeMode`
- **Large known format**: Use `schemaIndex` with `createSchemaIndex()` on its official JSON Schema
- **Descriptions**: Use `.describe()` on objects and properties

### State Architecture
- **Fixed-shape** → state tools (`z.object()`, `z.enum()`, primitives)
- **Dynamic-shape** → action tools (`z.array()`, `z.record()`)
- **Derived values** → reactive computation (don't expose to AI)

### Optional Values
Use `nullable()` instead of `optional()` (JSON doesn't support undefined):

```typescript
// ❌ Ambiguous
z.object({ description: z.string().optional() })

// ✅ Clear
z.object({ description: z.string().nullable().default(null) })
```

## Asking the User (Elicitation)

Handlers get `{ elicit }` as a second argument to ask the user a question in
the middle of a call. The web page asks (a native `<dialog>` by default):

```typescript
mcpWeb.addTool({
  name: 'get_greeting',
  description: 'Greet the user in their language',
  outputSchema: z.object({ greeting: z.string() }),
  handler: async (_input, { elicit }) => {
    const language = await elicit('Which language?', ['English', 'German']);
    return { greeting: language === 'German' ? 'Hallo!' : 'Hello!' };
  },
});
```

- `elicit(message)` → `boolean` (no or cancel → `false`)
- `elicit(message, ['a', 'b'])` → `'a' | 'b' | undefined`
- `elicit(message, z.object({...}))` → parsed fields or `undefined`. Fields
  must be strings, numbers, booleans, string enums or arrays of string enums,
  optionally `.optional()` or `.default()`; no nested objects. Rules the form
  can't show, like `.positive()` or `.regex()`, throw; check them in the handler
- Custom UI: `mcpWeb.onElicit((request, { signal }) => …)`, hiding the question
  when `signal` aborts, or `useElicitation()` in React
- State tools: `onBeforeChange: async ({ prev, next }, { elicit }) => …` in
  `createStateTools`/`addStateTools` runs before a generated tool stores a
  change. Return nothing to store `next`, return another state to store it
  instead, or throw to reject (the message goes to AI). If the state changed
  while the user answered, `elicit` throws and the change is rejected. Don't
  change other state in the hook; decide there what to change and change it
  in `set` right after storing the state, checking it's still as expected,
  so nothing changes if the change is rejected. Changes to the same state wait for each other,
  and a change whose call was cancelled meanwhile isn't stored
- Set `asksUser: true` when `onBeforeChange` asks the user to confirm: the
  generated tools that change the state then tell AI not to ask first
- Results list answers to yes-or-no questions and choices as `userAnswers`
  (not form answers). Throwing right after the user said no or closed the
  question returns `{ success: false, reason }` instead of failing the call
- For `addTool` handlers that ask, say so in the description ("Asks the user
  to confirm, so don't ask them first") and return what the user chose
- Handlers also get `signal`, which aborts once nobody waits for the result
- Tools called from code-mode programs can't elicit
- AI apps time out tool calls (Claude Desktop reportedly after ~60s), so keep
  questions quick to answer

## Connection State

Monitor connection status to handle reconnection or display UI feedback.

### Core Library

```typescript
// Check current state
mcpWeb.connected   // boolean - fully connected and authenticated
mcpWeb.connecting  // boolean - during connection/authentication handshake

// Subscribe to changes (returns unsubscribe function)
const unsubscribe = mcpWeb.onConnectionStateChange(() => {
  console.log('Connection:', mcpWeb.connected);
  console.log('Connecting:', mcpWeb.connecting);
});

// Cleanup on unmount
unsubscribe();
```

### React Integration

```typescript
const { isConnected, isConnecting } = useMCPWeb();

// Show loading indicator during connection
if (isConnecting) return <Spinner />;

// Show offline warning when disconnected
if (!isConnected) return <OfflineBanner />;
```

## WebMCP

In browsers with WebMCP (`document.modelContext`), MCPWeb registers its tools
there too, so browser agents can call them without the bridge. App tools and
tools whose `_meta.ui.visibility` leaves out `'model'` are left out.
`disableWebMCP: true` turns this off. `onlyWebMCP: true` skips the bridge
entirely: resources and app UIs are never served, `query()` throws, and
`isConnected` stays `false`, so don't show an offline banner in this mode. Tool
names must match `[A-Za-z0-9_.-]{1,128}` for WebMCP.

## Multi-Session Support

When multiple instances of your app connect to the same bridge (e.g., multiple browser tabs), each gets a unique session ID. By default, Claude sees them as opaque UUIDs. Use `sessionName` to give sessions human-readable labels:

```typescript
const mcpWeb = new MCPWeb({
  name: 'Checkers',
  description: 'A checkers game',
  sessionName: 'Game 1',  // Must be unique per auth token
});
```

**Key rules:**
- `sessionName` is optional — unnamed sessions work as before
- Names must be unique per auth token — the bridge rejects duplicates with a clean `authentication-failed` message, and `connect()` rejects with an `Error`
- Auth tokens are shared via localStorage across tabs on the same origin, so Claude sees all sessions through one MCP connection
- Session IDs are always fresh UUIDs (not persisted in localStorage)

**Dynamic name allocation** (e.g., for demos with multiple tabs):

```typescript
// game-names.ts — localStorage-based slot allocator
const STORAGE_KEY = 'game-slots';

export function claimGameName(): { name: string; release: () => void } {
  const slots: (string | null)[] = JSON.parse(
    localStorage.getItem(STORAGE_KEY) || '[]'
  );
  let index = slots.findIndex((s) => s === null);
  if (index === -1) index = slots.length;
  const id = crypto.randomUUID();
  slots[index] = id;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(slots));

  return {
    name: `Game ${index + 1}`,
    release: () => {
      const current: (string | null)[] = JSON.parse(
        localStorage.getItem(STORAGE_KEY) || '[]'
      );
      const i = current.indexOf(id);
      if (i !== -1) {
        current[i] = null;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
      }
    },
  };
}

// mcp-tools.ts
const { name, release } = claimGameName();
export const releaseGameName = release;

export const mcpWeb = new MCPWeb({
  ...MCP_WEB_CONFIG,
  sessionName: name,
});

// App.svelte (or equivalent lifecycle)
onDestroy(() => releaseGameName());
```

## Open the Whole App in the Chat (MCP Apps)

Set `mcpApp` in the config the app and bridge share, and pass it to the
bridge. The bridge then offers an `open_app` tool, even without a browser tab
and without an auth token in the MCP server URL.
In the opened view, `MCPWeb` offers its tools to the host as app tools.

```typescript
// mcp-web.config.ts — shared by the app and bridge.ts
export const config: MCPWebConfig = {
  name: 'Todo',
  description: 'A todo list',
  version: pkg.version,
  // `true` opens index.html. Write the value inline, in this plain config
  // file: the Vite plugin reads it from the source.
  mcpApp: {
    page: 'index.html',
    // Without domains, the view can't use the network.
    csp: { connectDomains: ['https://api.example.com'] },
  },
};
```

- Build the views with `defineMCPAppsConfig()` from `@mcp-web/app/vite`
  **before** the site build, so they end up in its output
  (`public/mcp-web-apps/index.html`).
- The view is a new copy on the host's origin: it starts from the initial
  state and has no cookies or `localStorage` of the site. Guard storage access.
- Import assets instead of loading them from `public/` by URL; hosts get only
  the HTML.
- Don't create an ext-apps `App` in the page. Use `mcp.isMCPApp`, which is
  known from the start, to leave out UI a view doesn't need, such as
  instructions for connecting AI.
- Keep a view under 64 tools (Claude's limit); use `codeMode` for large state.
- `open_app` is reserved; don't name a tool that.

## Development Workflow

1. **Define schemas** with rich descriptions
2. **Create reactive state** using your framework
3. **Register tools** (state tools for fixed shapes, actions for operations)
4. **Start bridge**: `npx tsx bridge.ts` (uses `new MCPWebBridge(config)`).
   Skip this and step 6 with `onlyWebMCP: true` (see [WebMCP](#webmcp))
5. **Start app**: `npm run dev`
6. **Configure Claude Desktop** with auth token
7. **Test with AI** and iterate

### Bridge Setup (`bridge.ts`)

**Important**: The bridge class is `MCPWebBridge` (not `Bridge`):

```typescript
#!/usr/bin/env tsx
import { MCPWebBridge } from '@mcp-web/bridge';  // ← Class is MCPWebBridge
import { MCP_WEB_CONFIG } from './mcp-web.config';

new MCPWebBridge(MCP_WEB_CONFIG);
```

## Quick Reference

✅ **Do:**
- Use declarative reactive state
- Describe schemas extensively
- Use state tools for fixed-shape data
- Use action tools for operations
- Use `codeMode` for large or growing state
- Mark system fields with `system()`
- Use `nullable()` instead of `optional()`
- Keep schemas in `schemas.ts`, types in `types.ts` (separate files)
- Co-locate related code in single files when under ~100 lines each
- Use `onConnectionStateChange()` to react to connection changes
- Use `elicit` to confirm destructive actions or resolve ambiguity with the user
- Use `mcpApp` to let AI open the whole app in the chat

❌ **Don't:**
- Expose derived values as state tools
- Use `optional()` for fields
- Create one tool per atomic variable (group related state)
- Expose entire large state as a plain setter (use `codeMode`)
- Mix Zod schemas and TypeScript type definitions in the same file
- Create overly granular file structures (one atom per file, one tool per file)
- Import `Bridge` from `@mcp-web/bridge` (use `MCPWebBridge`)

## Additional Resources

- For complete examples, see [examples.md](examples.md)
- For API details, read the installed types in
  `node_modules/@mcp-web/<package>/dist/*.d.ts`, or fetch
  https://mcp-web.dev/api/<package> (`core`, `bridge`, `client`, `app`,
  `tools`, `decompose-zod-schema`, and `integrations` for `@mcp-web/react`)
