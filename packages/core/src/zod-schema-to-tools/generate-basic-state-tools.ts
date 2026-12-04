import type {
  DecomposedSchema,
  DecompositionOptions,
  SplitPlan,
} from '@mcp-web/decompose-zod-schema';
import {
  applyPartialUpdate,
  decomposeSchema,
} from '@mcp-web/decompose-zod-schema';
import type { ToolDefinitionZod } from '@mcp-web/types';
import { ZodObject, z } from 'zod';
import { isZodSchema, validateInput, validateOutput } from '../utils.js';

export interface BasicStateToolOptions<T> {
  name: string;
  description: string;
  get: () => T;
  set: (value: T) => void;
  schema: z.ZodType<T> | z.core.JSONSchema.JSONSchema;
  schemaSplit?: SplitPlan | DecompositionOptions;
  /**
   * A schema index from `createSchemaIndex`. The tools' schemas then leave
   * out `schema`, which the index describes instead, but values are still
   * checked against it.
   */
  schemaIndex?: string;
  /** Whether the setter's description includes the schema index. */
  describeWithIndex?: boolean;
}

export interface BasicStateToolsResult {
  getter: ToolDefinitionZod;
  setters: ToolDefinitionZod[];
}

/**
 * Generates basic getter and setter tools for state management.
 * Returns tool definitions without registering them - the caller is responsible for registration.
 *
 * @returns Object containing getter tool and array of setter tools (1 for simple, N for decomposed)
 */
export function generateBasicStateTools<T>(
  options: BasicStateToolOptions<T>,
): BasicStateToolsResult {
  const { name, description, get, set, schema, schemaSplit, schemaIndex } =
    options;

  // Always create a getter tool
  const getter: ToolDefinitionZod = {
    name: `get_${name}`,
    description: `Get the current value of ${name}. ${description}`,
    annotations: { readOnlyHint: true },
    // With an index, an output schema would describe the whole schema again,
    // so the result is checked here instead.
    ...(schemaIndex === undefined
      ? { handler: get, outputSchema: schema as z.ZodType<T> }
      : { handler: () => validateOutput(get(), schema) }),
  };

  const setters: ToolDefinitionZod[] = [];

  // Determine if we should decompose the schema
  const isZodObjectSchema = isZodSchema(schema) && schema instanceof ZodObject;
  const shouldDecompose = isZodObjectSchema && schemaSplit !== undefined;

  let decomposedSchemas: DecomposedSchema[] = [];

  if (shouldDecompose && schemaSplit) {
    try {
      decomposedSchemas = decomposeSchema(
        schema as unknown as Parameters<typeof decomposeSchema>[0],
        schemaSplit,
      );
    } catch (error) {
      console.warn(`Failed to decompose schema for ${name}:`, error);
    }
  }

  if (decomposedSchemas.length > 0) {
    // Add decomposed setter tools
    for (const decomposed of decomposedSchemas) {
      const setterTool: ToolDefinitionZod = {
        name: `set_${name}_${decomposed.name}`,
        description: `Set ${decomposed.name} properties of ${name}. ${description}`,
        handler: (partialValue: z.infer<typeof decomposed.schema>) => {
          try {
            const currentValue = get();
            const updatedValue = applyPartialUpdate(
              currentValue,
              decomposed.targetPaths,
              partialValue,
            );
            const validatedValue = validateInput(updatedValue, schema);
            set(validatedValue);
            return { success: true };
          } catch (error) {
            return {
              success: false,
              error: error instanceof Error ? error.message : 'Unknown error',
            };
          }
        },
        inputSchema: decomposed.schema,
        outputSchema: z.object({
          success: z.boolean(),
          error: z.string().optional(),
        }),
      };
      setters.push(setterTool);
    }
  } else {
    // Add single setter tool
    // Wrap non-object schemas in a value property (MCP requires object inputs)
    const wrapped = !isZodObjectSchema || schemaIndex !== undefined;
    const inputSchema =
      schemaIndex !== undefined
        ? z.object({
            value: indexedValue(schema as z.ZodType<T>).describe(
              `The complete new value of ${name}, as described by the schema index.`,
            ),
          })
        : isZodObjectSchema
          ? (schema as z.ZodObject<z.ZodRawShape>)
          : z.object({ value: schema as z.ZodType<T> });

    const setterTool: ToolDefinitionZod = {
      name: `set_${name}`,
      description:
        options.describeWithIndex && schemaIndex !== undefined
          ? `Set the value of ${name}. ${description}\n\n${schemaIndex}`
          : `Set the value of ${name}. ${description}`,
      handler: (newValue: unknown) => {
        try {
          // Unwrap if we wrapped in value property
          const actualValue = wrapped
            ? (newValue as { value: unknown }).value
            : newValue;
          const validatedValue = validateInput(actualValue, schema);
          set(validatedValue);
          return { success: true };
        } catch (error) {
          return {
            success: false,
            error: error instanceof Error ? error.message : 'Unknown error',
          };
        }
      },
      inputSchema,
      outputSchema: z.object({
        success: z.boolean(),
        error: z.string().optional(),
      }),
    };
    setters.push(setterTool);
  }

  return { getter, setters };
}

/**
 * The setter's `value` with an index: an object or an array where `schema`
 * only takes one, and any value otherwise. Its JSON Schema leaves `schema`
 * out, while invalid values still fail input parsing with `schema`'s issues.
 */
function indexedValue<T>(schema: z.ZodType<T>) {
  const shape =
    schema instanceof z.ZodArray
      ? z.array(z.unknown())
      : takesOnlyObjects(schema)
        ? z.record(z.string(), z.unknown())
        : z.unknown();
  return shape.superRefine((value, ctx) => {
    for (const issue of schema.safeParse(value).error?.issues ?? []) {
      ctx.addIssue({ ...issue });
    }
  });
}

function takesOnlyObjects(schema: z.ZodType): boolean {
  if (schema instanceof z.ZodObject || schema instanceof z.ZodRecord) {
    return true;
  }
  return (
    schema instanceof z.ZodUnion &&
    (schema.options as z.ZodType[]).every(takesOnlyObjects)
  );
}
