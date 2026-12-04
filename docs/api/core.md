# MCP-Web Core API

### QueryResponse

*Class* — `packages/core/src/query.ts`

Represents an in-flight query to an AI agent.

QueryResponse provides multiple ways to interact with query results:
- `stream` for fine-grained event handling
- `result` for simple await-the-final-result usage
- `cancel()` to abort the query

**Accessors:**

```ts
get uuid(): any
```

Unique identifier for this query.
Can be used to track or reference the query externally.

```ts
get stream(): AsyncIterableIterator<QueryResponseResult>
```

Async iterator of query events (progress, completion, failure, cancel).

Use this for fine-grained control over query lifecycle, such as
displaying progress updates to users.

```ts
get result(): Promise<QueryResponseResultComplete | QueryResponseResultFailure>
```

Promise that resolves to the final query result.

This is a convenience property for when you only care about the final
outcome and don't need to track progress events.

**Methods:**

```ts
cancel(): void
```

Cancels the in-flight query.

Triggers cancellation via AbortController or directly through the bridge,
depending on how the query was created.

### MCPWeb

*Class* — `packages/core/src/web.ts`

Main class for integrating web applications with AI agents via the Model Context Protocol (MCP).

MCPWeb enables your web application to expose state and actions as tools that AI agents can
interact with. It handles the WebSocket connection to the bridge server, tool registration,
and bi-directional communication between your frontend and AI agents.

**Accessors:**

```ts
get sessionId(): any
```

Unique session identifier for this frontend instance.

The session ID is automatically generated on construction.
It's used to identify this specific frontend instance in the bridge server.

```ts
get authToken(): any
```

Authentication token for this session.

The auth token is either auto-generated, loaded from localStorage, or provided via config.
By default, it's persisted in localStorage to maintain the same token across page reloads.

```ts
get tools(): any
```

Map of all registered tools.

Provides access to the internal tool registry. Each tool is keyed by its name.

```ts
get resources(): any
```

Map of all registered resources.

Provides access to the internal resource registry. Each resource is keyed by its URI.

```ts
get apps(): any
```

Map of all registered MCP Apps.

Provides access to the internal app registry. Each app is keyed by its name.

```ts
get config(): any
```

The processed MCPWeb configuration.

Returns the validated and processed configuration with all defaults applied.

```ts
get mcpConfig(): any
```

Configuration object for the AI host app (e.g., Claude Desktop) using stdio transport.

Use this to configure the MCP client in your AI host application.
It contains the connection details and authentication credentials needed
for the AI agent to connect to the bridge server via the `@mcp-web/client` stdio wrapper.

For a simpler configuration, consider using `remoteMcpConfig` instead, which
uses Remote MCP (Streamable HTTP) and doesn't require an intermediate process.

```ts
get remoteMcpConfig(): any
```

Configuration object for the AI host app (e.g., Claude Desktop) using Remote MCP.

This is the recommended configuration method. It uses Remote MCP (Streamable HTTP)
to connect directly to the bridge server via URL, without needing an intermediate
stdio process like `@mcp-web/client`.

```ts
get isMCPApp(): boolean
```

Whether the page runs as an MCP App view, opened through `mcpApp`. Known
from the start, so the page can leave out what a view doesn't need, such
as instructions for connecting to the bridge.

In the view, `MCPWeb` offers its tools to the host as app tools, unless
`disableAppTools` is set. `connected` tells whether the handshake with
the host succeeded.

```ts
get connected(): boolean
```

Whether the client is currently connected to the bridge server, or to the
MCP App host when `isMCPApp` is `true`.

```ts
get connecting(): boolean
```

Whether the instance is currently attempting to connect to the bridge or
to an MCP App host.

Returns `true` during the connection/authentication handshake,
before `connected` becomes `true` or the connection fails.

```ts
get idle(): boolean
```

Whether the connection was closed after `idleTimeoutMs` without activity.

The next user interaction with the page reconnects.

```ts
get idleDisconnectAt(): number | undefined
```

Time, in milliseconds since the epoch, at which the connection closes if
there is no activity until then. `undefined` without `idleTimeoutMs`,
while disconnected, or while connected to an MCP App host.

**Methods:**

```ts
connect(): Promise<boolean>
```

Connects to the bridge server, or to the MCP App host when the page runs
as a view opened through `mcpApp`.

In a view, the tools are offered to the host as app tools, and the state
of `addStateTools()` states is sent to the host for the model. Otherwise,
it opens a WebSocket connection to the bridge and authenticates with the
session's auth token.
Set `disableAppTools` to always use the bridge. If `autoConnect` is
enabled in the config, this is called automatically during construction.

This method is idempotent - calling it multiple times while already connected or
connecting will return the same promise.

```ts
onElicit(handler: ElicitationHandler): () => void
```

Sets how the page asks the user the questions that tool handlers ask with
`elicit`, in place of the default dialog.

The handler gets the question in the shape of MCP's `elicitation/create`
request and returns the answer in the shape of its result. Rejecting fails
the tool call. When several handlers are set, the latest one answers.

The handler also gets a `signal` that aborts if nobody waits for the
answer any more while the question is open, for example because the call
timed out. Hide the question then.

```ts
addTool<TInput, TOutput>(tool: CreatedTool<TInput, TOutput>, options?: {
      /** Called if the bridge rejects the tool registration (e.g., schema conflict with a sibling session). */
      onRegistrationError?: (error: ToolRegistrationError) => void;
    }): ToolDefinition
```

Registers a tool that AI agents can call.

Supports both Zod schemas (recommended for type safety) and JSON schemas.
When using Zod schemas, TypeScript enforces that your handler signature matches the schemas.

Can also accept pre-created tools from `createTool()`.

```ts
addTool<TInput, TOutput>(tool: {
      name: string;
      description: string;
      handler: ToolHandler<TInput, TOutput>;
      inputSchema?: TInput;
      outputSchema?: TOutput;
      annotations?: ToolAnnotations;
    }, options?: {
      /** Called if the bridge rejects the tool registration (e.g., schema conflict with a sibling session). */
      onRegistrationError?: (error: ToolRegistrationError) => void;
    }): ToolDefinition
```

```ts
addTool(tool: {
      name: string;
      description: string;
      handler: (
        input: unknown,
        context: ToolHandlerContext,
      ) => unknown | Promise<unknown> | void | Promise<void>;
      inputSchema?: { type: string; [key: string]: unknown };
      outputSchema?: { type: string; [key: string]: unknown };
      annotations?: ToolAnnotations;
      _meta?: Record<string, unknown>;
    }, options?: {
      /** Called if the bridge rejects the tool registration (e.g., schema conflict with a sibling session). */
      onRegistrationError?: (error: ToolRegistrationError) => void;
    }): ToolDefinition
```

```ts
addTool(tool: ToolDefinition | CreatedTool, options?: {
      onRegistrationError?: (error: ToolRegistrationError) => void;
    }): ToolDefinition
```

```ts
addCodeTool(code: CodeToolLike): () => void
```

Registers a code tool and, with `signatures: 'lookup'`, its lookup tool.

The tools it wraps are not registered on their own by this call.

```ts
removeTool(name: string): void
```

Removes a tool from this browser session.

When connected, the bridge updates the session's tool list and notifies
subscribed MCP clients. The tool is also unregistered from WebMCP.
Useful for dynamically disabling features or cleaning up when tools are no longer needed.

```ts
addResource(resource: ResourceDefinition): ResourceDefinition
```

Registers a resource that AI agents can read.

Resources are content that AI agents can request, such as HTML for MCP Apps.
The handler function is called when the AI requests the resource content.

```ts
removeResource(uri: string): void
```

Removes a resource from this browser session.

When connected, the bridge updates the session's resource list and
notifies subscribed MCP clients.

```ts
addApp(app: AppDefinition | CreatedApp): AppDefinition
```

Registers an MCP App that AI agents can invoke to show visual UI.

An MCP App combines a tool (that AI calls to get props) with a resource (the HTML UI).
When AI calls the tool, the handler returns props. The tool response includes
`_meta.ui.resourceUri` which tells the host to fetch and render the app HTML.

```ts
removeApp(name: string): void
```

Removes a registered MCP App.

After removal, AI agents will no longer be able to invoke this app.
This also removes the associated tool and resource.

```ts
addStateTools<T>(created: CreatedStateToolsBasic<T> & { codeMode: false }): [ToolDefinition, ToolDefinition, () => void]
```

Add state management tools with optional expanded tool generation.
When `expand` is true, automatically generates targeted tools for
arrays and records instead of a single setter.

Can also accept pre-created state tools from `createStateTools()`.

```ts
addStateTools<T>(created: CreatedStateToolsExpanded<T> & { codeMode: false }): [ToolDefinition, ToolDefinition[], () => void]
```

```ts
addStateTools<T>(created: CreatedStateTools<T> & { codeMode: true }): [ToolDefinition, ToolDefinition, () => void]
```

```ts
addStateTools<T>(created: CreatedStateTools<T>): [ToolDefinition, ToolDefinition | ToolDefinition[], () => void]
```

```ts
addStateTools<T>(options: CreateStateToolsConfig<T> & {
      schemaSplit?: undefined;
      expand?: false;
      codeMode?: undefined;
    }): [ToolDefinition, ToolDefinition, () => void]
```

```ts
addStateTools<T>(options: CreateStateToolsConfig<T> & {
      schemaSplit: SplitPlan;
      codeMode?: undefined;
    }): [ToolDefinition, ToolDefinition[], () => void]
```

```ts
addStateTools<T>(options: CreateStateToolsConfig<T> & {
      expand: true;
      codeMode?: undefined;
    }): [ToolDefinition, ToolDefinition[], () => void]
```

```ts
addStateTools<T>(options: CreateStateToolsConfig<T> & { codeMode: CodeMode }): [ToolDefinition, ToolDefinition, () => void]
```

```ts
addStateTools<T>(options: CreateStateToolsConfig<T>): [ToolDefinition, ToolDefinition | ToolDefinition[], () => void]
```

```ts
addStateTools<T>(optionsOrCreated: CreateStateToolsConfig<T> | CreatedStateTools<T>): [ToolDefinition, ToolDefinition | ToolDefinition[], () => void]
```

```ts
onConnectionStateChange(listener: () => void): () => void
```

Subscribe to connection state changes.

The listener is called whenever `connected`, `connecting` or `idle`
changes.
Returns an unsubscribe function.

```ts
disconnect(): void
```

Disconnects from the bridge server or the MCP App host.

Closes the WebSocket connection, or the connection to the host, and
cleans up event handlers.
Useful for cleanup when unmounting components or closing the application.

```ts
getTools(): string[]
```

Gets list of all registered tool names.

```ts
query(request: QueryRequest, signal?: AbortSignal): QueryResponse
```

Triggers an AI agent query from your frontend code.

Requires `agentUrl` to be configured in MCPWeb config. Sends a query to the AI agent
and returns a QueryResponse object that can be iterated to stream events.

### `StateChange<T>`

*Interface* — `packages/core/src/before-change.ts`

A change a generated state tool is about to store.

**Properties:**

```ts
prev: T
```

The state before the change.

```ts
next: T
```

The state the tool wants to store.

### `CreateStateToolsConfig<T>`

*Interface* — `packages/core/src/create-state-tools.ts`

Configuration for creating state tools.

**Properties:**

```ts
name: string
```

The name of the state (used as prefix for tool names).

```ts
description: string
```

Description of what this state represents.

```ts
get: () => T
```

Function to get the current state value.

```ts
set: (value: T) => void
```

Function to set the state value.

```ts
schema: z.ZodType<T>
```

Zod schema for validating state values.

It must not transform values, as with a transform, a pipe or
`z.preprocess`, and any `overwrite` step must give the same value when
applied again, as `trim()` does: generated tools validate state again
before storing it.

```ts
schemaSplit?: SplitPlan
```

Optional split plan for decomposing the schema into multiple setter tools.

```ts
expand?: boolean
```

When true, generates expanded tools for arrays and records.

```ts
schemaIndex?: string
```

A compact index of the schema from `createSchemaIndex`, which describes
the schema to AI instead of the whole schema. This saves many tokens for a
large schema such as a visualization grammar. The tools' schemas then
leave out `schema`, but values are still checked against it.

Index the format's official JSON Schema, which `schema` checks values
against. An index of `z.toJSONSchema(schema)` works too, but AI doesn't
know an app's own schema, and that use is untested.

The setter's `value` is typed only as an object or an array when `schema`
takes nothing else, and not at all otherwise.

Only for a whole state, without `expand` or `schemaSplit`. In code mode,
the index is in the code tool's description.

```ts
codeMode?: CodeMode
```

Offers the generated tools through one code tool, so AI can combine them
in a program. The getter is also registered on its own. Create it with
`createCodeMode` from `@mcp-web/core/code`.

A failed program's changes to this state are undone by restoring a
snapshot, so `get` must return a value `structuredClone` can copy.

```ts
onBeforeChange?: OnBeforeChange<T>
```

Runs before a generated tool stores a change, with the state before
(`prev`) and after it (`next`). It can ask the user with `elicit`.

Return nothing to store `next`, return another state to store that
instead, or throw to reject the change. The error message is what the AI
sees. If the state changes while it waits, the change is rejected:
`elicit` throws once the user answers.

Results list the answers to yes-or-no questions and choices as
`userAnswers`, but not form answers. If it throws right after the user
said no or closed the question, the call returns `success: false` with
the message as `reason` instead of failing. Set `asksUser` so the AI
doesn't ask the user first.

Changes to the same state wait for each other, and `get` must return a
value `structuredClone` can copy.

Only changes made by the tools run it, not changes made elsewhere, as in
your UI. Tools called from a code tool program can't ask the user.

```ts
asksUser?: boolean
```

Set when `onBeforeChange` asks the user to confirm changes. The generated
tools that change the state then tell the AI that the web app may ask the
user, so it doesn't ask first. Ignored in code mode, whose programs can't
ask.

### `CreatedStateToolsBasic<T>`

*Interface* — `packages/core/src/create-state-tools.ts`

Result type for created state tools without schemaSplit or expand.
Returns a single getter and single setter.

**Properties:**

```ts
__brand: 'CreatedStateTools'
```

Marker to identify this as created state tools.

```ts
getter: ToolDefinitionZod
```

The getter tool definition.

```ts
setters: ToolDefinitionZod
```

The setter tool definition(s). Single setter for basic mode.

```ts
tools: ToolDefinitionZod[]
```

All tool definitions as an array.

```ts
config: Readonly<CreateStateToolsConfig<T>>
```

A frozen copy of the config, so it keeps matching these tools.

```ts
isExpanded: false
```

Whether this uses expanded/decomposed tools.

```ts
codeMode: boolean
```

Whether the tools are offered through a code tool (`config.codeMode`).

### `CreatedStateToolsExpanded<T>`

*Interface* — `packages/core/src/create-state-tools.ts`

Result type for created state tools with schemaSplit or expand.
Returns a getter and array of setters.

**Properties:**

```ts
__brand: 'CreatedStateTools'
```

Marker to identify this as created state tools.

```ts
getter: ToolDefinitionZod
```

The getter tool definition.

```ts
setters: ToolDefinitionZod[]
```

The setter tool definition(s). Array for expanded/decomposed mode.

```ts
tools: ToolDefinitionZod[]
```

All tool definitions as an array.

```ts
config: Readonly<CreateStateToolsConfig<T>>
```

A frozen copy of the config, so it keeps matching these tools.

```ts
isExpanded: true
```

Whether this uses expanded/decomposed tools.

```ts
codeMode: boolean
```

Whether the tools are offered through a code tool (`config.codeMode`).

### `CreateToolConfig<TInput, TOutput>`

*Interface* — `packages/core/src/create-tool.ts`

Configuration for creating a tool with Zod schemas.

**Properties:**

```ts
name: string
```

The name of the tool (must be unique).

```ts
description: string
```

Description of what the tool does.

```ts
handler: ToolHandler<TInput, TOutput>
```

The function that handles the tool execution.

```ts
inputSchema?: TInput
```

Optional Zod schema for validating input.

```ts
outputSchema?: TOutput
```

Optional Zod schema for validating output.

```ts
annotations?: ToolAnnotations
```

Hints about the tool's behavior, such as `readOnlyHint`.

### `CreatedTool<TInput, TOutput>`

*Interface* — `packages/core/src/create-tool.ts`

A created tool that can be registered with MCPWeb.

Created tools are validated at creation time but not yet registered.
Use `mcpWeb.addTool(createdTool)` or `useTools(createdTool)` to register.

**Properties:**

```ts
__brand: 'CreatedTool'
```

Marker to identify this as a created tool.

```ts
definition: ToolDefinitionZod
```

The tool definition.

```ts
config: CreateToolConfig<TInput, TOutput>
```

The original config for type inference.

### SchemaIndexRole

*Interface* — `packages/core/src/schema-index.ts`

A group of property names in the index, such as the encoding channels of a
visualization grammar.

**Properties:**

```ts
name: string
```

The role's name, e.g. `channels`.

```ts
key: string
```

The letter that marks the role's lines in the index, e.g. `C`.

```ts
patterns: readonly string[]
```

Case-insensitive regular expressions matched against definition names.
A definition takes the first role with a matching pattern, or the root
role if none matches. A property name is listed under the role whose
definitions declare it most often, and a tie goes to the earlier role.

### SchemaIndexOptions

*Interface* — `packages/core/src/schema-index.ts`

**Properties:**

```ts
maxBytes?: number
```

The most bytes the index may take with types added (default: 8 KiB). The
names are always all listed, even beyond it.

```ts
roles?: readonly SchemaIndexRole[]
```

Groups property names by the role of the definitions that declare them.
Without roles, names are listed in one alphabetical list.

### `ZodSchemasToToolsOptions<T>`

*Interface* — `packages/core/src/zod-schemas-to-tools.ts`

**Properties:**

```ts
schema: z.ZodType<T>
```

Zod schema describing the state shape. Same rules as `createStateTools`.

```ts
get: () => T
```

Function to get the current state value.

```ts
set: (value: T) => void
```

Function to set the state value.

```ts
name?: string
```

Name prefix for generated tools (default: 'state').

```ts
description?: string
```

Description for generated tools.

### OnBeforeChange

*Type* — `packages/core/src/before-change.ts`

Runs before a generated state tool stores a change. Return nothing to store
`next`, return another state to store that instead, or throw to reject the
change. The error message is what the AI sees. If it throws right after the
user said no or closed the question, the call returns `success: false` with
the message as `reason` instead of failing.

If the state changes while the user answers, `elicit` throws and the change
is rejected.

### CreatedStateTools

*Type* — `packages/core/src/create-state-tools.ts`

Union type for created state tools.

### ToolHandler

*Type* — `packages/core/src/create-tool.ts`

A tool handler typed by its schemas. The second argument lets it ask the
user a question with `elicit`.

### StateTriple

*Type* — `packages/core/src/group-state.ts`

A tuple representing a single piece of state: [getter, setter, schema]
Follows the familiar [value, setter] pattern from React/Jotai hooks.

### StateTriples

*Type* — `packages/core/src/group-state.ts`

Configuration object mapping state names to their getter/setter/schema triples.
Uses `any` instead of `unknown` to avoid contravariance issues with the setter function.

### GroupedState

*Type* — `packages/core/src/group-state.ts`

The result of groupState: combined schema, getter, and setter.

### QueryResponseResult

*Type* — `packages/core/src/types.ts`

```ts
z.infer<typeof QueryResponseResultSchema>
```

### QueryRequest

*Type* — `packages/core/src/types.ts`

```ts
Omit<z.input<typeof QueryRequestSchema>, 'responseTool' | 'tools' | 'context'> & {
  responseTool?: ToolDefinition;
  tools?: ToolDefinition[];
  context?: (ToolDefinition | EphemeralContext)[];
}
```

### QueryRequestOutput

*Type* — `packages/core/src/types.ts`

```ts
z.infer<typeof QueryRequestSchema>
```

### QueryResponseResultAccepted

*Type* — `packages/core/src/types.ts`

```ts
z.infer<typeof QueryResponseResultAcceptedSchema>
```

### QueryResponseResultProgress

*Type* — `packages/core/src/types.ts`

```ts
z.infer<typeof QueryResponseResultProgressSchema>
```

### QueryResponseResultComplete

*Type* — `packages/core/src/types.ts`

```ts
z.infer<typeof QueryResponseResultCompleteSchema>
```

### QueryResponseResultFailure

*Type* — `packages/core/src/types.ts`

```ts
z.infer<typeof QueryResponseResultFailureSchema>
```

### ContextItem

*Type* — `packages/core/src/types.ts`

```ts
z.infer<typeof ContextItemSchema>
```

### EphemeralContext

*Type* — `packages/core/src/types.ts`

```ts
z.infer<typeof EphemeralContextSchema>
```

### beforeChange

*Function* — `packages/core/src/before-change.ts`

Runs `onBeforeChange` before a change is stored. Generated tools call the
returned `set`, which records the change. `wrap` makes a tool pass the
recorded change to `onBeforeChange` and then store it.

```ts
beforeChange<T>({
  name,
  get,
  set,
  schema,
  onBeforeChange,
}: BeforeChangeConfig<T>): void
```

### createStateTools

*Function* — `packages/core/src/create-state-tools.ts`

```ts
createStateTools<T>(config: CreateStateToolsConfig<...>): CreatedStateToolsBasic<...>
```

### isCreatedStateTools

*Function* — `packages/core/src/create-state-tools.ts`

Type guard to check if a value is CreatedStateTools.

```ts
isCreatedStateTools(value: unknown): value is CreatedStateTools<unknown>
```

### createTool

*Function* — `packages/core/src/create-tool.ts`

Creates a tool definition without registering it.

Useful for:
- Read-only tools (derived state, computed values)
- Custom action tools that don't map directly to state
- Tools that need to be conditionally registered

This follows the Jotai pattern of creating atoms outside React components.
Tools can be defined at module scope and registered when needed.

```ts
createTool<TInput, TOutput>(config: CreateToolConfig<TInput, TOutput>): CreatedTool<TInput, TOutput>
```

### isCreatedTool

*Function* — `packages/core/src/create-tool.ts`

Type guard to check if a value is a CreatedTool.

```ts
isCreatedTool(value: unknown): value is CreatedTool
```

### askInDialog

*Function* — `packages/core/src/elicitation-dialog.ts`

Asks the user in a native `<dialog>`: Escape or closing the dialog cancels,
"No" or "Decline" declines, and submitting the form accepts. Aborting
`signal` closes the dialog.

```ts
askInDialog(request: ElicitationRequest, signal?: AbortSignal): Promise<ElicitationResult>
```

### toQuestion

*Function* — `packages/core/src/elicitation.ts`

Turns the arguments of `elicit` into a question.

```ts
toQuestion(message: unknown, form?: unknown): Question
```

### createElicit

*Function* — `packages/core/src/elicitation.ts`

Creates the `elicit` function that tool handlers get.

```ts
createElicit(ask: (request: ElicitationRequest) => Promise<...>): Elicit
```

### groupState

*Function* — `packages/core/src/group-state.ts`

Groups multiple atomic state variables into a single schema/getter/setter
that can be spread into `addStateTools`.

This reduces tool explosion when using declarative reactive state (like Jotai atoms)
by exposing semantically related state through one tool set.

```ts
groupState<T>(atoms: T): GroupedState<T>
```

### createSchemaIndex

*Function* — `packages/core/src/schema-index.ts`

Describes a JSON Schema compactly: every property name once, marked `*`
where it is required in at least one place, then the TypeScript types of
properties declared with the same schema everywhere, as many as fit in
`maxBytes`. The names are always complete, even beyond `maxBytes`.

```ts
createSchemaIndex(schema: object, options: SchemaIndexOptions): string
```

### createMutex

*Function* — `packages/core/src/serialize.ts`

Run tasks one at a time.

Needed where handlers share state that is only correct for the duration of
one call. `createStateTools` is the case in hand: a deep-path tool carries
the indices naming which collection element it addresses, and the generated
`get`/`set` pair for that path reads them from one shared object, because the
generator builds the pair once and has no per-call channel. A handler that
awaits anywhere lets a second call overwrite the indices while the first is
suspended, and the first then reads or writes a different element — silently,
and to a plausible-looking place.

The generated handlers happen to be synchronous today, so the interleaving
cannot occur; this holds regardless, because nothing states that as a
contract and a handler that starts awaiting would not look like a change to
the state tools at all.

```ts
createMutex(): <R>(task: () => Promise<R>) => Promise<R>
```

### isZodSchema

*Function* — `packages/core/src/utils.ts`

```ts
isZodSchema(schema: z.ZodType<unknown> | z.core.JSONSchema.JSONSchema): schema is z.ZodType<unknown>
```

### toJSONSchema

*Function* — `packages/core/src/utils.ts`

```ts
toJSONSchema(schema: z.ZodType | z.core.JSONSchema.JSONSchema): z.core.JSONSchema.JSONSchema
```

### toOutputJSONSchema

*Function* — `packages/core/src/utils.ts`

Converts a Zod output schema to JSON Schema draft-07, the dialect the MCP
TypeScript SDK client checks tool results with. Zod's default 2020-12 output
writes tuples in a form that draft-07 rejects. A JSON Schema is returned as
is.

```ts
toOutputJSONSchema(schema: z.ZodType | z.core.JSONSchema.JSONSchema): z.core.JSONSchema.JSONSchema
```

### toToolZodSchema

*Function* — `packages/core/src/utils.ts`

```ts
toToolZodSchema<T>(schema?: z.ZodType<T> | z.core.JSONSchema.JSONSchema): z.ZodObject
```

### toToolSchema

*Function* — `packages/core/src/utils.ts`

```ts
toToolSchema<T>(schema?: z.ZodType<T> | z.core.JSONSchema.JSONSchema): z.ZodObject | z.core.JSONSchema.JSONSchema
```

### validateInput

*Function* — `packages/core/src/utils.ts`

```ts
validateInput<T>(input: unknown, schema: z.ZodType<T> | z.core.JSONSchema.JSONSchema): T
```

### validateOutput

*Function* — `packages/core/src/utils.ts`

Validates a tool result and returns the value to send: Zod's parsed data,
which drops unknown keys and fills in defaults, or the result itself for a
JSON Schema.

A `_meta` field is left out of the check and kept, because it carries
transport data such as an MCP App's resource URI, not tool output.

```ts
validateOutput(output: unknown, schema: z.ZodType | z.core.JSONSchema.JSONSchema): unknown
```

### getOutputValidator

*Function* — `packages/core/src/utils.ts`

Returns a function that validates a tool result like `validateOutput`.
A JSON Schema is compiled here, so a broken schema fails before the tool
runs. Returns `undefined` when the page blocks compiling, which a Content
Security Policy without `unsafe-eval` does, and the result goes unchecked.

```ts
getOutputValidator(schema: z.ZodType | z.core.JSONSchema.JSONSchema): ((output: unknown) => unknown) | undefined
```

### toToolMetadataJson

*Function* — `packages/core/src/utils.ts`

Convert a ToolDefinition to ToolMetadataJson for wire transmission.
Removes the handler and converts Zod schemas to JSON Schema.

```ts
toToolMetadataJson(tool: ToolDefinition): ToolMetadataJson
```

### deepMerge

*Function* — `packages/core/src/utils.ts`

Deep merge two objects recursively.
Used for partial updates to state objects.

```ts
deepMerge(target: unknown, source: unknown): unknown
```

### zodSchemasToTools

*Function* — `packages/core/src/zod-schemas-to-tools.ts`

Converts a Zod schema into an array of MCP tool definitions.

Analyzes the schema shape and generates appropriate CRUD tools:
- Fixed-shape objects -> get + set (with deep merge)
- Arrays -> get + add + set + delete
- Records -> get + set + delete
- Mixed objects -> root get/set + collection tools

```ts
zodSchemasToTools<T>(options: ZodSchemasToToolsOptions<T>): ToolDefinitionZod[]
```

### CHOICE_FIELD

*Variable* — `packages/core/src/elicitation.ts`

The field that holds the answer to a question with choices.

### VISUALIZATION_SCHEMA_ROLES

*Variable* — `packages/core/src/schema-index.ts`

Roles for visualization grammars such as Vega-Lite, Gosling and GenomeSpy.

### EphemeralContextSchema

*Variable* — `packages/core/src/schemas.ts`

```ts
unknown
```

### ContextItemSchema

*Variable* — `packages/core/src/schemas.ts`

```ts
unknown
```

### QueryRequestSchema

*Variable* — `packages/core/src/schemas.ts`

```ts
unknown
```

### QueryResponseResultAcceptedSchema

*Variable* — `packages/core/src/schemas.ts`

Client-side query response result schemas.

These schemas represent individual query lifecycle events as consumed by the web library from the bridge.
They differ slightly from the wire-format schemas in

### QueryResponseResultProgressSchema

*Variable* — `packages/core/src/schemas.ts`

```ts
unknown
```

### QueryResponseResultCompleteSchema

*Variable* — `packages/core/src/schemas.ts`

```ts
unknown
```

### QueryResponseResultFailureSchema

*Variable* — `packages/core/src/schemas.ts`

```ts
unknown
```

### QueryResponseResultCancelSchema

*Variable* — `packages/core/src/schemas.ts`

```ts
unknown
```

### QueryResponseResultSchema

*Variable* — `packages/core/src/schemas.ts`

```ts
unknown
```
