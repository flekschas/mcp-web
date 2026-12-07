# Code Tool

The code tool lets AI write a short JavaScript program that calls your tools as
functions. MCP-Web runs the program and returns its result. This pattern is
often called _code mode_, and it helps in two ways:

- **Changing large state.** A program can read the state, change it, and write
  it back, so the state never has to pass through AI.
- **Combining many tools.** A request that takes several tool calls, some
  depending on others, becomes one program instead of several turns.

For example, to make all errands urgent, AI sends one program:

```javascript
const app = await get_app();

for (const todo of app.todos) {
  if (todo.tags.includes('errand')) todo.priority = 5;
}

await set_app(app);
```

Each function call goes through the same handler and Zod validation as a direct
tool call.

## Usage

### State Tools

Add `codeMode` to your state tools:

```typescript
import { createCodeMode } from '@mcp-web/tools/code';

mcp.addStateTools({
  name: 'app',
  description: 'Todo app',
  get: () => store.app,
  set: (value) => { store.app = value; },
  schema: AppSchema,
  codeMode: createCodeMode(),
});
```

MCP-Web registers a `code_app` tool that offers the state tools as functions,
and the getter `get_app` on its own. If a program fails, the state is restored
to what it was before the program ran. For that, `get` must return a value
`structuredClone` can copy.

`createCodeMode` is also exported from `@mcp-web/core/code`.

### Any Tools

To combine several states, or state tools with hand-crafted tools, wrap them in
one `CodeTool`:

```typescript
import {
  CodeTool,
  combineTransactions,
  stateTransaction,
} from '@mcp-web/tools/code';

mcp.addCodeTool(new CodeTool({
  tools: [
    ...todoTools.tools,
    ...settingsTools.tools,
    archiveCompleted.definition,
  ],
  transaction: combineTransactions(
    stateTransaction(() => store.todos, (value) => { store.todos = value; }),
    stateTransaction(() => store.settings, (value) => { store.settings = value; }),
  ),
}));
```

Without a `transaction`, the changes of a failed program's earlier calls stay.

## Options

`createCodeMode()` and `new CodeTool()` take the same options, except that
`createCodeMode()` takes `executor` as a function that creates one, and gets
`tools` and `transaction` from the state.

| Option | Default | Description |
|---|---|---|
| `tools` | | The tools a program can call. Input schemas must be Zod schemas with synchronous checks. |
| `name` | `'code'` | The tool name. `createCodeMode()` uses `code_<state name>`. |
| `description` | generated | Replaces the generated description. |
| `timeout` | `30000` | How long a program may run, in milliseconds. |
| `validationErrors` | `'collect'` | `'collect'` skips invalid calls and reports them all when the program ends. `'throw'` makes an invalid call throw. |
| `signatures` | `'inline'` | `'lookup'` lists functions by name only and adds a `get_<name>_signature` tool to look them up. Use it for large tool sets. |
| `documentation` | | Text added to the end of the description, such as a schema index. |
| `hints` | | `description` adds advice to the tool description. `onError(problem, name)` can return a hint shown below a problem. |
| `patch` | disabled | `{ enabled: true }` lets AI fix a failed program by sending line edits instead of the whole program. |
| `executor` | see below | Where programs run. |
| `transaction` | | Snapshots state before a program and restores it if the program fails. |

## Where Programs Run

| Executor | Import | Use |
|---|---|---|
| `IframeExecutor` | `@mcp-web/tools/code` | Default in a page. A sandboxed iframe. |
| `WorkerExecutor` | `@mcp-web/tools/code/worker` | Default in Node and Bun. A worker thread. |
| `FunctionExecutor` | `@mcp-web/tools/code` | Trusted code anywhere. Runs in the same thread. |

> [!CAUTION]
> Only the iframe is a sandbox. `WorkerExecutor` and `FunctionExecutor` run
> programs with full access to their process, including the file system and
> network in Node. Only use them with models and prompts you trust.

## Learn More

The [code tool guide](https://mcp-web.dev/tools/code) covers when code mode
helps, how invalid calls are reported, and how to fix failed programs.
