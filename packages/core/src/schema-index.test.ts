import { describe, expect, test } from 'bun:test';
import { createCodeMode, FunctionExecutor } from '@mcp-web/tools/code';
import { z } from 'zod';
import { createStateTools } from './create-state-tools.js';
import { createSchemaIndex, type SchemaIndexRole } from './schema-index.js';
import { MCPWeb } from './web.js';

/** A small grammar: a chart with an encoding that refers to definitions. */
const grammar = {
  $ref: '#/definitions/Chart',
  definitions: {
    Chart: {
      type: 'object',
      properties: {
        mark: { type: 'string', enum: ['bar', 'line'] },
        encoding: { $ref: '#/definitions/Encoding' },
        title: { type: 'string', description: 'The chart title.' },
      },
      required: ['mark'],
    },
    Encoding: {
      type: 'object',
      properties: {
        x: { $ref: '#/definitions/FieldDef' },
        y: { $ref: '#/definitions/FieldDef' },
      },
    },
    FieldDef: {
      type: 'object',
      properties: {
        field: { type: 'string' },
        // Declared differently in two places, so it gets no type.
        title: { type: 'number' },
      },
      required: ['field'],
    },
  },
};

const roles: SchemaIndexRole[] = [
  { name: 'channels', key: 'C', patterns: ['^Encoding$', 'FieldDef'] },
];

const typesOf = (index: string) =>
  [...index.matchAll(/^### (.+)$/gm)].map((match) => match[1]);

describe('createSchemaIndex', () => {
  test('lists every property name once and marks the required ones', () => {
    const index = createSchemaIndex(grammar);
    expect(index).toContain('encoding, field*, mark*, title, x, y');
    // `title` has two schemas, so it has no type entry either.
    expect(index.match(/\btitle\b/g)).toHaveLength(1);
  });

  test('groups names by the role of the definitions that declare them', () => {
    const index = createSchemaIndex(grammar, { roles });
    expect(index).toContain('C: field*, x, y');
    expect(index).toContain('R: encoding, mark*, title');
    expect(index).toContain('C=channels, R=root');
  });

  test('gives types only to properties declared the same way everywhere', () => {
    const index = createSchemaIndex(grammar);
    expect(typesOf(index)).toEqual([
      'Chart.encoding',
      'FieldDef.field',
      'Chart.mark',
      'Encoding.x',
      'Encoding.y',
    ]);
    expect(index).toContain('### Chart.encoding\n```typescript\nEncoding\n```');
    expect(index).toContain(
      '### Chart.mark\n```typescript\n"bar" | "line"\n```',
    );
  });

  test('gives the same types with roles', () => {
    expect(typesOf(createSchemaIndex(grammar, { roles }))).toEqual(
      typesOf(createSchemaIndex(grammar)),
    );
  });

  test('heads a property declared in several places with its name', () => {
    const index = createSchemaIndex({
      $defs: {
        A: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
        B: { type: 'object', properties: { id: { type: 'string' } } },
      },
    });
    expect(typesOf(index)).toEqual(['id']);
    // Only `A` requires `id`, so its type doesn't say whether it's required.
    expect(index).toContain('\nid*\n');
    expect(index).toContain('### id\n```typescript\nstring\n```');
  });

  test('breaks ties between roles by the order of the roles', () => {
    const schema = {
      $defs: {
        FieldDef: { type: 'object', properties: { type: { type: 'string' } } },
        Scale: { type: 'object', properties: { type: { type: 'string' } } },
      },
    };
    const channels = { name: 'channels', key: 'C', patterns: ['FieldDef'] };
    const scale = { name: 'scale', key: 'S', patterns: ['Scale'] };
    expect(createSchemaIndex(schema, { roles: [channels, scale] })).toContain(
      '\nC: type\n',
    );
    expect(createSchemaIndex(schema, { roles: [scale, channels] })).toContain(
      '\nS: type\n',
    );
  });

  test('marks names required in a conditional branch', () => {
    const index = createSchemaIndex({
      type: 'object',
      properties: { x: { type: 'string' }, y: { type: 'string' } },
      if: { properties: { y: { const: 'a' } } },
      // biome-ignore lint/suspicious/noThenProperty: a JSON Schema keyword
      then: { required: ['x'] },
    });
    expect(index).toContain('\nx*, y\n');
  });

  test('adds types only while they fit, but always lists every name', () => {
    const names = createSchemaIndex(grammar, { maxBytes: 0 });
    expect(names).not.toContain('## Property types');
    expect(names).toContain('encoding, field*, mark*, title, x, y');

    const full = createSchemaIndex(grammar);
    const firstType = full.indexOf('\n\n### ');
    const secondType = full.indexOf('\n\n### ', firstType + 1);
    const one = createSchemaIndex(grammar, { maxBytes: secondType });
    expect(typesOf(one)).toEqual(['Chart.encoding']);
  });

  test('names where a nested property is declared', () => {
    const index = createSchemaIndex(
      z.toJSONSchema(
        z.object({
          settings: z.object({ theme: z.enum(['light', 'dark']) }),
          todos: z.array(z.object({ done: z.boolean() })),
        }),
      ),
    );
    expect(typesOf(index)).toEqual([
      'Root.todos[].done',
      'Root.settings',
      'Root.settings.theme',
      'Root.todos',
    ]);
  });

  test('gives no type where a reference names no whole definition', () => {
    const typesFor = (property: object) =>
      typesOf(
        createSchemaIndex({
          $defs: { Point: { type: 'object', properties: { x: property } } },
          type: 'object',
          properties: {
            a: { anyOf: [{ type: 'string' }, { $ref: '#' }] },
            b: { $ref: '#/$defs/Point/properties/x' },
            c: { anyOf: [{ type: 'string' }, { $ref: 'https://x.org/s' }] },
            d: { type: 'array', items: { $ref: '#' } },
          },
        }),
      );
    expect(typesFor({ type: 'number' })).toEqual(['Point.x']);
  });

  test('gives no type to schemas it would render with parts missing', () => {
    const index = createSchemaIndex({
      type: 'object',
      properties: {
        a: {
          type: 'object',
          properties: { b: { type: 'number' } },
          anyOf: [{ properties: { c: { type: 'number' } } }],
        },
        d: { type: 'object', additionalProperties: false },
      },
    });
    expect(typesOf(index)).toEqual(['Root.a.b', 'Root.a.c']);
  });

  test('gives no type where any declaration allows any value', () => {
    const index = createSchemaIndex({
      anyOf: [
        { type: 'object', properties: { x: true } },
        { type: 'object', properties: { x: { type: 'string' } } },
      ],
    });
    expect(typesOf(index)).toEqual([]);
  });

  test('reads schemas in draft-07 dependencies', () => {
    const index = createSchemaIndex({
      type: 'object',
      properties: { x: { type: 'string' } },
      dependencies: {
        x: { properties: { y: { type: 'number' } } },
        z: ['x'],
      },
    });
    expect(index).toContain('\nx, y\n');
  });

  test('reads a property with an empty name', () => {
    const index = createSchemaIndex({
      type: 'object',
      properties: {
        '': { type: 'object', properties: { x: { type: 'string' } } },
      },
    });
    expect(typesOf(index)).toContain('Root..x');
    expect(index).toContain('{ x?: string }');
  });

  test('quotes keys that are not identifiers', () => {
    const index = createSchemaIndex({
      type: 'object',
      properties: {
        a: { type: 'object', properties: { 'b-c': { type: 'string' } } },
      },
    });
    expect(index).toContain('\n{ "b-c"?: string }\n');
  });

  test('reads $defs, as Zod writes them', () => {
    const Point = z.object({ x: z.number() }).meta({ id: 'Point' });
    const index = createSchemaIndex(
      z.toJSONSchema(z.object({ from: Point, to: Point })),
    );
    expect(index).toContain('from*, to*, x*');
    expect(index).toContain('### Root.from\n```typescript\nPoint\n```');
  });
});

describe('createStateTools with schemaIndex', () => {
  const Spec = z.object({ mark: z.enum(['bar', 'line']), title: z.string() });

  const state = (config: Partial<Parameters<typeof createStateTools>[0]>) => {
    let spec: z.infer<typeof Spec> = { mark: 'bar', title: '' };
    const created = createStateTools({
      name: 'spec',
      description: 'The chart spec.',
      get: () => spec,
      set: (value) => {
        spec = value;
      },
      schema: Spec,
      schemaIndex: createSchemaIndex(z.toJSONSchema(Spec)),
      ...config,
    } as Parameters<typeof createStateTools<z.infer<typeof Spec>>>[0]);
    return { created, current: () => spec };
  };

  test('describes the setter with the index instead of the schema', async () => {
    const { created } = state({});
    const setter = created.tools[1];
    expect(setter.description).toContain('Set the value of spec.');
    expect(setter.description).toContain('mark*, title*');
    expect(z.toJSONSchema(setter.inputSchema as z.ZodType)).toMatchObject({
      properties: { value: { type: 'object', additionalProperties: {} } },
    });
    expect(created.getter.outputSchema).toBeUndefined();
  });

  test('types the value as an object for a union of objects', () => {
    const Union = z.union([Spec, z.object({ layer: z.array(Spec) })]);
    const { setters } = createStateTools({
      name: 'spec',
      description: 'The chart spec.',
      get: () => ({ mark: 'bar' as const, title: '' }),
      set: () => {},
      schema: Union,
      schemaIndex: createSchemaIndex(z.toJSONSchema(Union)),
    });
    const setter = Array.isArray(setters) ? setters[0] : setters;
    expect(z.toJSONSchema(setter.inputSchema as z.ZodType)).toMatchObject({
      properties: { value: { type: 'object' } },
    });
  });

  for (const [kind, schema, value] of [
    ['a nullable object', Spec.nullable(), null],
    [
      'a union of an object and an array',
      z.union([Spec, z.array(z.number())]),
      [5],
    ],
    ['a tuple', z.tuple([z.number()]), [5]],
  ] as const) {
    test(`writes back what it reads, for ${kind}`, async () => {
      let current: unknown = value;
      const { getter, setters } = createStateTools({
        name: 'spec',
        description: 'The chart spec.',
        get: () => current,
        set: (next) => {
          current = next;
        },
        schema: schema as z.ZodType,
        schemaIndex: 'index',
      });
      const setter = Array.isArray(setters) ? setters[0] : setters;
      const input = (setter.inputSchema as z.ZodType).parse({
        value: await getter.handler({}),
      });
      expect(await setter.handler(input)).toEqual({ success: true });
      expect(current).toEqual(value);
    });
  }

  test('runs onBeforeChange with the previous and the new value', async () => {
    const changes: unknown[] = [];
    const { created, current } = state({
      onBeforeChange: (change) => {
        changes.push(change);
      },
    });
    const next = { mark: 'line' as const, title: 'Sales' };
    const context = {
      elicit: async () => true,
      signal: new AbortController().signal,
    } as unknown as Parameters<(typeof created.tools)[1]['handler']>[1];
    expect(await created.tools[1].handler({ value: next }, context)).toEqual({
      success: true,
    });
    expect(changes).toEqual([{ prev: { mark: 'bar', title: '' }, next }]);
    expect(current()).toEqual(next);
  });

  test('checks what the getter returns against the schema', async () => {
    let spec: unknown = { mark: 'bar', title: '', internal: 1 };
    const { created } = state({ get: () => spec as z.infer<typeof Spec> });
    expect(await created.getter.handler({})).toEqual({
      mark: 'bar',
      title: '',
    });
    spec = { mark: 'pie' };
    expect(() => created.getter.handler({})).toThrow('Invalid output');
  });

  test('rejects an invalid value when parsing the input', () => {
    const { created } = state({});
    const input = created.tools[1].inputSchema as z.ZodType;
    const parsed = input.safeParse({ value: { mark: 'pie', title: 'x' } });
    expect(parsed.error?.issues[0].path).toEqual(['value', 'mark']);
  });

  for (const validationErrors of ['collect', 'throw'] as const) {
    test(`in code mode, undoes a program with an invalid write (${validationErrors})`, async () => {
      const mcp = new MCPWeb({
        name: 'test',
        description: 'Test app',
        autoConnect: false,
      });
      const { created, current } = state({
        codeMode: createCodeMode({
          executor: () => new FunctionExecutor(),
          validationErrors,
        }),
      });
      const [, code] = mcp.addStateTools(created);
      const out = await code.handler({
        code: [
          "await set_spec({ value: { mark: 'line', title: 'x' } });",
          "await set_spec({ value: { mark: 'pie', title: 'x' } });",
          'return 42;',
        ].join('\n'),
      });
      expect(out).toHaveProperty('error');
      expect((out as { error: string }).error).toContain('mark');
      expect(current()).toEqual({ mark: 'bar', title: '' });
    });
  }

  test('validates against the schema', async () => {
    const { created, current } = state({});
    const setter = created.tools[1];
    expect(
      await setter.handler({ value: { mark: 'pie', title: 'x' } }),
    ).toMatchObject({
      success: false,
    });
    expect(
      await setter.handler({ value: { mark: 'line', title: 'x' } }),
    ).toEqual({
      success: true,
    });
    expect(current()).toEqual({ mark: 'line', title: 'x' });
  });

  test('can index another schema', () => {
    const { created } = state({ schemaIndex: createSchemaIndex(grammar) });
    expect(created.tools[1].description).toContain('encoding, field*, mark*');
  });

  test("can't describe part of a state", () => {
    expect(() => state({ expand: true })).toThrow('schemaIndex');
    // An empty index is still an index.
    expect(() => state({ expand: true, schemaIndex: '' })).toThrow(
      'schemaIndex',
    );
  });

  test('in code mode, puts the index in the code tool description only', () => {
    const mcp = new MCPWeb({
      name: 'test',
      description: 'Test app',
      autoConnect: false,
    });
    const { created } = state({
      codeMode: createCodeMode({ executor: () => new FunctionExecutor() }),
    });
    expect(created.tools[1].description).not.toContain('# Schema index');

    const [, code] = mcp.addStateTools(created);
    expect(code.description).toContain('# Schema index');
    expect(code.description).toContain('mark*, title*');
  });
});
