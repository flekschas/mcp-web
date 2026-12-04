import type {
  DecomposedSchema,
  SplitPlan,
} from '@mcp-web/decompose-zod-schema';
import {
  decomposeSchema,
  getSchemaAtDeepPath,
} from '@mcp-web/decompose-zod-schema';
import type { CodeMode, ToolDefinitionZod } from '@mcp-web/types';
import { ZodObject, type ZodType, z } from 'zod';
import { beforeChange, type OnBeforeChange } from './before-change.js';
import { createMutex } from './serialize.js';
import {
  generateBasicStateTools,
  generateToolsForSchema,
} from './zod-schema-to-tools/index.js';
import { assertNoTransforms } from './zod-schema-to-tools/utils.js';

const ASKS_USER =
  "The web app may ask the user to confirm this change, so don't ask them first.";

/**
 * Configuration for creating state tools.
 */
export interface CreateStateToolsConfig<T> {
  /** The name of the state (used as prefix for tool names). */
  name: string;
  /** Description of what this state represents. */
  description: string;
  /** Function to get the current state value. */
  get: () => T;
  /** Function to set the state value. */
  set: (value: T) => void;
  /**
   * Zod schema for validating state values.
   *
   * It must not transform values, as with a transform, a pipe or
   * `z.preprocess`, and any `overwrite` step must give the same value when
   * applied again, as `trim()` does: generated tools validate state again
   * before storing it.
   */
  schema: z.ZodType<T>;
  /** Optional split plan for decomposing the schema into multiple setter tools. */
  schemaSplit?: SplitPlan;
  /** When true, generates expanded tools for arrays and records. */
  expand?: boolean;
  /**
   * A compact index of the schema from `createSchemaIndex`, which describes
   * the schema to AI instead of the whole schema. This saves many tokens for a
   * large schema such as a visualization grammar. The tools' schemas then
   * leave out `schema`, but values are still checked against it.
   *
   * Index the format's official JSON Schema, which `schema` checks values
   * against. An index of `z.toJSONSchema(schema)` works too, but AI doesn't
   * know an app's own schema, and that use is untested.
   *
   * The setter's `value` is typed only as an object or an array when `schema`
   * takes nothing else, and not at all otherwise.
   *
   * Only for a whole state, without `expand` or `schemaSplit`. In code mode,
   * the index is in the code tool's description.
   *
   * @example
   * ```typescript
   * schemaIndex: createSchemaIndex(vegaLiteSchema, {
   *   roles: VISUALIZATION_SCHEMA_ROLES,
   * }),
   * ```
   */
  schemaIndex?: string;
  /**
   * Offers the generated tools through one code tool, so AI can combine them
   * in a program. The getter is also registered on its own. Create it with
   * `createCodeMode` from `@mcp-web/core/code`.
   *
   * A failed program's changes to this state are undone by restoring a
   * snapshot, so `get` must return a value `structuredClone` can copy.
   */
  codeMode?: CodeMode;
  /**
   * Runs before a generated tool stores a change, with the state before
   * (`prev`) and after it (`next`). It can ask the user with `elicit`.
   *
   * Return nothing to store `next`, return another state to store that
   * instead, or throw to reject the change. The error message is what the AI
   * sees. If the state changes while it waits, the change is rejected:
   * `elicit` throws once the user answers.
   *
   * Results list the answers to yes-or-no questions and choices as
   * `userAnswers`, but not form answers. If it throws right after the user
   * said no or closed the question, the call returns `success: false` with
   * the message as `reason` instead of failing. Set `asksUser` so the AI
   * doesn't ask the user first.
   *
   * Changes to the same state wait for each other, and `get` must return a
   * value `structuredClone` can copy.
   *
   * Only changes made by the tools run it, not changes made elsewhere, as in
   * your UI. Tools called from a code tool program can't ask the user.
   *
   * @example
   * ```typescript
   * onBeforeChange: async ({ prev, next }, { elicit }) => {
   *   const removed = Object.keys(prev).filter((id) => !(id in next));
   *   if (removed.length > 0 && !(await elicit(`Delete ${removed.length} projects?`))) {
   *     throw new Error('The user chose not to delete.');
   *   }
   * },
   * ```
   */
  onBeforeChange?: OnBeforeChange<T>;
  /**
   * Set when `onBeforeChange` asks the user to confirm changes. The generated
   * tools that change the state then tell the AI that the web app may ask the
   * user, so it doesn't ask first. Ignored in code mode, whose programs can't
   * ask.
   */
  asksUser?: boolean;
}

/**
 * Result type for created state tools without schemaSplit or expand.
 * Returns a single getter and single setter.
 */
export interface CreatedStateToolsBasic<T> {
  /** Marker to identify this as created state tools. */
  readonly __brand: 'CreatedStateTools';
  /** The getter tool definition. */
  readonly getter: ToolDefinitionZod;
  /** The setter tool definition(s). Single setter for basic mode. */
  readonly setters: ToolDefinitionZod;
  /** All tool definitions as an array. */
  readonly tools: ToolDefinitionZod[];
  /** A frozen copy of the config, so it keeps matching these tools. */
  readonly config: Readonly<CreateStateToolsConfig<T>>;
  /** Whether this uses expanded/decomposed tools. */
  readonly isExpanded: false;
  /** Whether the tools are offered through a code tool (`config.codeMode`). */
  readonly codeMode: boolean;
}

/**
 * Result type for created state tools with schemaSplit or expand.
 * Returns a getter and array of setters.
 */
export interface CreatedStateToolsExpanded<T> {
  /** Marker to identify this as created state tools. */
  readonly __brand: 'CreatedStateTools';
  /** The getter tool definition. */
  readonly getter: ToolDefinitionZod;
  /** The setter tool definition(s). Array for expanded/decomposed mode. */
  readonly setters: ToolDefinitionZod[];
  /** All tool definitions as an array. */
  readonly tools: ToolDefinitionZod[];
  /** A frozen copy of the config, so it keeps matching these tools. */
  readonly config: Readonly<CreateStateToolsConfig<T>>;
  /** Whether this uses expanded/decomposed tools. */
  readonly isExpanded: true;
  /** Whether the tools are offered through a code tool (`config.codeMode`). */
  readonly codeMode: boolean;
}

/** Union type for created state tools. */
export type CreatedStateTools<T> =
  | CreatedStateToolsBasic<T>
  | CreatedStateToolsExpanded<T>;

// Overload: No schemaSplit, no expand → single setter
export function createStateTools<T>(
  config: CreateStateToolsConfig<T> & {
    schemaSplit?: undefined;
    expand?: false;
    codeMode?: undefined;
  },
): CreatedStateToolsBasic<T> & { readonly codeMode: false };

// Overload: With schemaSplit → array of setters
export function createStateTools<T>(
  config: CreateStateToolsConfig<T> & {
    schemaSplit: SplitPlan;
    expand?: boolean;
    codeMode?: undefined;
  },
): CreatedStateToolsExpanded<T> & { readonly codeMode: false };

// Overload: With expand → array of setters
export function createStateTools<T>(
  config: CreateStateToolsConfig<T> & {
    schemaSplit?: SplitPlan;
    expand: true;
    codeMode?: undefined;
  },
): CreatedStateToolsExpanded<T> & { readonly codeMode: false };

// Overload: With codeMode → tools for a code tool
export function createStateTools<T>(
  config: CreateStateToolsConfig<T> & { codeMode: CodeMode },
): CreatedStateTools<T> & { readonly codeMode: true };

// Overload: codeMode not known at compile time
export function createStateTools<T>(
  config: CreateStateToolsConfig<T>,
): CreatedStateTools<T>;

/**
 * Creates state tool definitions without registering them.
 *
 * This follows the Jotai pattern of creating atoms outside React components.
 * State tools can be defined at module scope and registered when needed.
 *
 * @example Basic state tools (module-level definition)
 * ```typescript
 * // tools.ts
 * import { createStateTools } from '@mcp-web/core';
 * import { z } from 'zod';
 * import { store, todosAtom } from './states';
 *
 * const TodoSchema = z.object({
 *   id: z.string(),
 *   title: z.string(),
 *   completed: z.boolean(),
 * });
 *
 * export const todoTools = createStateTools({
 *   name: 'todos',
 *   description: 'Todo list',
 *   get: () => store.get(todosAtom),
 *   set: (value) => store.set(todosAtom, value),
 *   schema: z.array(TodoSchema),
 *   expand: true, // Generates get_todos, add_todos, set_todos, delete_todos
 * });
 * ```
 *
 * @example Registration options
 * ```typescript
 * // Option 1: Direct registration
 * mcpWeb.addStateTools(todoTools);
 *
 * // Option 2: React hook (auto cleanup on unmount)
 * function App() {
 *   useTools(todoTools);
 *   return <div>...</div>;
 * }
 * ```
 *
 * @example With schema decomposition
 * ```typescript
 * export const settingsTools = createStateTools({
 *   name: 'settings',
 *   description: 'App settings',
 *   get: () => store.get(settingsAtom),
 *   set: (value) => store.set(settingsAtom, value),
 *   schema: SettingsSchema,
 *   schemaSplit: ['theme', ['sortBy', 'sortOrder']], // Creates separate setter tools
 * });
 * ```
 */
export function createStateTools<T>(
  input: CreateStateToolsConfig<T>,
): CreatedStateTools<T> {
  const config = Object.freeze({ ...input });
  assertNoTransforms(config.schema, config.name);
  if (
    config.schemaIndex !== undefined &&
    (config.expand || config.schemaSplit)
  ) {
    throw new Error(
      `${config.name}: schemaIndex describes a whole state, so it can't be combined with expand or schemaSplit.`,
    );
  }
  const { onBeforeChange } = config;
  if (!onBeforeChange) return generateStateTools(config, config.set);

  const { set, wrap } = beforeChange({ ...config, onBeforeChange });
  const created = generateStateTools(config, set);
  const note = config.asksUser && !config.codeMode ? `\n\n${ASKS_USER}` : '';
  // Generated tools that read are named `get_…` and never change anything, so
  // they don't wait for a question.
  const wrapped = new Map(
    created.tools
      .filter((tool) => !tool.name.startsWith('get_'))
      .map((tool) => [
        tool,
        wrap({
          ...tool,
          description: tool.description + note,
          // The hook can store any state instead, so no tool is known to only
          // add.
          annotations:
            tool.annotations?.destructiveHint === false
              ? undefined
              : tool.annotations,
        }),
      ]),
  );
  const toWrapped = (tool: ToolDefinitionZod) => wrapped.get(tool) ?? tool;
  return {
    ...created,
    setters: Array.isArray(created.setters)
      ? created.setters.map(toWrapped)
      : toWrapped(created.setters),
    tools: created.tools.map(toWrapped),
  } as CreatedStateTools<T>;
}

/** Generates the tools, which store changes with `set`. */
function generateStateTools<T>(
  config: Readonly<CreateStateToolsConfig<T>>,
  set: (value: T) => void,
): CreatedStateTools<T> {
  const { name, description, get, schema, schemaSplit, expand } = config;
  const allTools: ToolDefinitionZod[] = [];

  // Determine if we're expanding (schemaSplit or expand flag)
  const isZodObjectSchema = schema instanceof ZodObject;
  const shouldDecompose = schemaSplit && isZodObjectSchema;

  // Step 1: Apply schemaSplit if provided
  let decomposedSchemas: DecomposedSchema[] = [];
  if (shouldDecompose) {
    decomposedSchemas = decomposeSchema(schema, schemaSplit);
  }

  // Step 2: Generate tools based on mode
  if (expand) {
    if (decomposedSchemas.length > 0) {
      // Expanded + decomposed: root getter + per-segment tools
      const rootGetter: ToolDefinitionZod = {
        name: `get_${name}`,
        description: `Get the current ${description}`,
        annotations: { readOnlyHint: true },
        inputSchema: z.object({}),
        handler: async () => get(),
      };
      allTools.push(rootGetter);

      const zodObjSchema = schema as ZodObject<Record<string, ZodType>>;

      for (const decomposed of decomposedSchemas) {
        const targetPath = decomposed.targetPaths[0];
        const segments = targetPath.split('.');
        const toolName = `${name}_${decomposed.name.replace(/-/g, '_')}`;

        // Check if this is a deep path (traverses through collections)
        const deepResult = getSchemaAtDeepPath(zodObjSchema, targetPath);
        const parentCollections = deepResult
          ? deepResult.segments.filter((s) => s.collectionType !== 'none')
          : [];

        if (parentCollections.length === 0) {
          // Simple top-level path (e.g., 'views', 'settings')
          const topLevelKey = segments[0];
          const rawSchema = zodObjSchema.shape[topLevelKey] as z.ZodTypeAny;
          if (!rawSchema) continue;

          const result = generateToolsForSchema({
            name: toolName,
            description: `${decomposed.name} in ${description}`,
            get: () => (get() as Record<string, unknown>)[topLevelKey],
            set: (value: unknown) => {
              const current = get() as Record<string, unknown>;
              set({ ...current, [topLevelKey]: value } as T);
            },
            schema: rawSchema,
          });

          allTools.push(...result.tools);
          for (const warning of result.warnings) {
            console.warn(warning);
          }
        } else {
          // Deep path with intermediate collections (e.g., 'views.tracks.top')
          // Build parent index schema for intermediate collections
          const parentIndexFields: Record<string, z.ZodTypeAny> = {};
          for (const parent of parentCollections) {
            if (parent.collectionType === 'array') {
              parentIndexFields[`${parent.key}Index`] = z
                .number()
                .int()
                .min(0)
                .describe(`Zero-based index in the ${parent.key} array`);
            } else if (parent.collectionType === 'record') {
              parentIndexFields[`${parent.key}Key`] = z
                .string()
                .describe(`Key in the ${parent.key} record`);
            }
          }
          const parentIndexSchema = z.object(parentIndexFields);

          /**
           * Which element of each intermediate collection this call addresses.
           *
           * Shared rather than passed, because `generateToolsForSchema` builds
           * one `get`/`set` pair for the whole path and has no channel for a
           * per-call argument. `runExclusive` below is what makes that safe.
           */
          let currentParentIndices: Record<string, number | string> = {};

          /**
           * One handler at a time on this path, so a call that suspends cannot
           * have its indices overwritten by the next one. Per path rather than
           * global: two paths share nothing.
           */
          const runExclusive = createMutex();

          const allSegments = deepResult!.segments;

          const nestedGet = () => {
            let current: unknown = get();
            for (const seg of allSegments) {
              current = (current as Record<string, unknown>)[seg.key];
              if (seg.collectionType === 'array') {
                current = (current as unknown[])[
                  currentParentIndices[`${seg.key}Index`] as number
                ];
              } else if (seg.collectionType === 'record') {
                current = (current as Record<string, unknown>)[
                  currentParentIndices[`${seg.key}Key`] as string
                ];
              }
            }
            return current;
          };

          /** Immutably set a value at the deep path. */
          const nestedSet = (value: unknown) => {
            const state = structuredClone(get()) as Record<string, unknown>;
            let current: unknown = state;

            for (let i = 0; i < allSegments.length - 1; i++) {
              const seg = allSegments[i];
              current = (current as Record<string, unknown>)[seg.key];
              if (seg.collectionType === 'array') {
                current = (current as unknown[])[
                  currentParentIndices[`${seg.key}Index`] as number
                ];
              } else if (seg.collectionType === 'record') {
                current = (current as Record<string, unknown>)[
                  currentParentIndices[`${seg.key}Key`] as string
                ];
              }
            }

            const lastSeg = allSegments[allSegments.length - 1];
            (current as Record<string, unknown>)[lastSeg.key] = value;
            set(state as T);
          };

          const result = generateToolsForSchema({
            name: toolName,
            description: `${decomposed.name} in ${description}`,
            get: nestedGet,
            set: nestedSet,
            schema: deepResult!.schema as z.ZodTypeAny,
          });

          // Each tool gains the indices that say which element it addresses.
          for (const tool of result.tools) {
            const originalHandler = tool.handler;
            const originalInputSchema = tool.inputSchema;

            allTools.push({
              ...tool,
              inputSchema: originalInputSchema
                ? parentIndexSchema.merge(
                    originalInputSchema as z.ZodObject<z.ZodRawShape>,
                  )
                : parentIndexSchema,
              handler: async (input: Record<string, unknown>) =>
                runExclusive(async () => {
                  currentParentIndices = {};
                  for (const key of Object.keys(parentIndexFields)) {
                    if (key in input) {
                      currentParentIndices[key] = input[key] as number | string;
                    }
                  }
                  // The indices address the path; the rest is the value, and
                  // the underlying handler validates against a schema that does
                  // not declare them.
                  const remaining: Record<string, unknown> = {};
                  for (const [k, v] of Object.entries(input)) {
                    if (!(k in parentIndexFields)) {
                      remaining[k] = v;
                    }
                  }
                  return originalHandler(remaining);
                }),
            });
          }

          for (const warning of result.warnings) {
            console.warn(warning);
          }
        }
      }

      const setters = allTools.slice(1);
      return {
        __brand: 'CreatedStateTools' as const,
        getter: rootGetter,
        setters,
        tools: allTools,
        config,
        isExpanded: true,
        codeMode: config.codeMode !== undefined,
      };
    } else {
      // Expanded without decomposition: generate tools for full schema
      const result = generateToolsForSchema({
        name,
        description,
        get: get as () => unknown,
        set: set as (value: unknown) => void,
        schema: schema as z.ZodTypeAny,
      });

      allTools.push(...result.tools);
      for (const warning of result.warnings) {
        console.warn(warning);
      }

      const getter = allTools[0];
      const setters = allTools.slice(1);
      return {
        __brand: 'CreatedStateTools' as const,
        getter,
        setters,
        tools: allTools,
        config,
        isExpanded: true,
        codeMode: config.codeMode !== undefined,
      };
    }
  } else if (shouldDecompose) {
    // Decompose mode without expand: use basic state tools with decomposition
    const basicResult = generateBasicStateTools({
      name,
      description,
      get,
      set,
      schema: schema as z.ZodType<T>,
      schemaSplit,
    });

    allTools.push(basicResult.getter, ...basicResult.setters);

    return {
      __brand: 'CreatedStateTools' as const,
      getter: basicResult.getter,
      setters: basicResult.setters,
      tools: allTools,
      config,
      isExpanded: true,
      codeMode: config.codeMode !== undefined,
    };
  } else {
    // Basic mode: simple get/set tools
    const basicResult = generateBasicStateTools({
      name,
      description,
      get,
      set,
      schema: schema as z.ZodType<T>,
      schemaIndex: config.schemaIndex,
      // A code tool has the index in its own description.
      describeWithIndex: !config.codeMode,
    });

    allTools.push(basicResult.getter, ...basicResult.setters);

    return {
      __brand: 'CreatedStateTools' as const,
      getter: basicResult.getter,
      setters: basicResult.setters[0], // Single setter for basic mode
      tools: allTools,
      config,
      isExpanded: false,
      codeMode: config.codeMode !== undefined,
    };
  }
}

/**
 * Type guard to check if a value is CreatedStateTools.
 */
export function isCreatedStateTools(
  value: unknown,
): value is CreatedStateTools<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__brand' in value &&
    (value as CreatedStateTools<unknown>).__brand === 'CreatedStateTools'
  );
}
