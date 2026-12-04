/**
 * A compact index of a JSON Schema, for tool descriptions. It lists every
 * declared property name once, marks the names required in at least one
 * declaration, and adds the types of properties while space remains.
 */

type JsonScalar = string | number | boolean | null;
type JsonValue = JsonScalar | JsonValue[] | { [key: string]: JsonValue };
type JsonObject = { [key: string]: JsonValue };

/**
 * A group of property names in the index, such as the encoding channels of a
 * visualization grammar.
 */
export interface SchemaIndexRole {
  /** The role's name, e.g. `channels`. */
  name: string;
  /** The letter that marks the role's lines in the index, e.g. `C`. */
  key: string;
  /**
   * Case-insensitive regular expressions matched against definition names.
   * A definition takes the first role with a matching pattern, or the root
   * role if none matches. A property name is listed under the role whose
   * definitions declare it most often, and a tie goes to the earlier role.
   */
  patterns: readonly string[];
}

export interface SchemaIndexOptions {
  /**
   * The most bytes the index may take with types added (default: 8 KiB). The
   * names are always all listed, even beyond it.
   */
  maxBytes?: number;
  /**
   * Groups property names by the role of the definitions that declare them.
   * Without roles, names are listed in one alphabetical list.
   */
  roles?: readonly SchemaIndexRole[];
}

/**
 * Roles for visualization grammars such as Vega-Lite, Gosling and GenomeSpy.
 */
export const VISUALIZATION_SCHEMA_ROLES: readonly SchemaIndexRole[] = [
  {
    name: 'interaction',
    key: 'I',
    patterns: [
      'Interaction',
      'Mouse',
      'Tooltip',
      'Selection',
      'Brush',
      'Zoom',
      'Semantic',
      'Visibility',
      'Event',
    ],
  },
  {
    name: 'transforms',
    key: 'T',
    patterns: [
      'Transform',
      'Aggregate',
      'Filter',
      'Formula',
      'Calculate',
      'Coverage',
      'Pileup',
      'Params$',
    ],
  },
  {
    name: 'data',
    key: 'D',
    patterns: [
      'Data',
      'Dataset',
      'Source',
      'File',
      'Format',
      'Url',
      'Assembly',
      'Chrom',
    ],
  },
  {
    name: 'channels',
    key: 'C',
    patterns: [
      '^Encoding$',
      'Channel',
      'FieldDef',
      'ValueDef',
      'DatumDef',
      '^X$',
      '^Y$',
      '^Color$',
      '^Opacity$',
      '^Size$',
      '^Text$',
      '^Row$',
    ],
  },
  {
    name: 'scale',
    key: 'S',
    patterns: ['Scale', 'Axis', 'Legend', 'Domain', 'Range'],
  },
  {
    name: 'track-mark',
    key: 'M',
    patterns: ['Track', 'Mark', 'Props?$', 'Properties$', 'Glyph'],
  },
  {
    name: 'view-composition',
    key: 'V',
    patterns: [
      'View',
      'Composition',
      'Concat',
      'Overlay',
      'Layer',
      'Facet',
      'Repeat',
      'Spec$',
    ],
  },
  {
    name: 'layout-style',
    key: 'L',
    patterns: [
      'Style',
      'Theme',
      'Config',
      'Layout',
      'Font',
      'Spacing',
      'Padding',
      'Title',
      'Responsive',
    ],
  },
];

const ROOT_ROLE = { name: 'root', key: 'R' } as const;
const DEFAULT_MAX_BYTES = 8 * 1024;
const NAMES_PER_LINE = 12;

/**
 * The keywords whose values hold subschemas, and how each changes the
 * location of the properties below it: `[]` for array items, `.*` for any
 * key. `properties` and the definitions are handled on their own.
 */
const CHILD_KEYWORDS = new Map<string, string>([
  ['additionalItems', '[]'],
  ['additionalProperties', '.*'],
  ['allOf', ''],
  ['anyOf', ''],
  ['contains', '[]'],
  ['dependencies', ''],
  ['dependentSchemas', ''],
  ['else', ''],
  ['if', ''],
  ['items', '[]'],
  ['not', ''],
  ['oneOf', ''],
  ['patternProperties', '.*'],
  ['prefixItems', '[]'],
  ['propertyNames', ''],
  ['then', ''],
  ['unevaluatedItems', '[]'],
  ['unevaluatedProperties', '.*'],
]);
/** Keywords whose values map names to subschemas. */
const MAP_KEYWORDS = new Set([
  'dependencies',
  'dependentSchemas',
  'patternProperties',
]);
/** A reference to a whole definition. */
const DEFINITION_REF = /^#\/(?:definitions|\$defs)\/([^/]+)$/;

interface Declaration {
  schema: JsonValue;
  /** Where the property is, such as `Chart.encoding.x`. */
  location: string;
}

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function propertyKey(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** The definition a reference names, or null if it isn't one. */
function referencedDefinition(ref: unknown): string | null {
  const match = typeof ref === 'string' ? ref.match(DEFINITION_REF) : null;
  return match ? match[1].replace(/~1/g, '/').replace(/~0/g, '~') : null;
}

/** JSON with sorted keys, so equal schemas give equal text. */
function canonicalJson(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * A compact TypeScript type for a schema that `rendersFaithfully` accepts.
 * References keep their names.
 */
function typeOf(schema: JsonValue): string {
  if (!isObject(schema)) return 'unknown';

  const name = referencedDefinition(schema.$ref);
  if (name) return name;

  if (Array.isArray(schema.enum)) {
    return schema.enum.map((value) => JSON.stringify(value)).join(' | ');
  }

  const variants = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(variants)) {
    return [...new Set(variants.map(typeOf))].join(' | ');
  }

  const { type } = schema;
  if (Array.isArray(type)) {
    return [
      ...new Set(
        type.map((member) =>
          member === 'null'
            ? 'null'
            : typeOf({ ...schema, type: member } as JsonObject),
        ),
      ),
    ].join(' | ');
  }

  switch (type) {
    case 'string':
    case 'boolean':
    case 'null':
      return type;
    case 'number':
    case 'integer':
      return 'number';
    case 'array': {
      if (!schema.items) return 'unknown[]';
      const item = typeOf(schema.items);
      return item.includes(' | ') ? `(${item})[]` : `${item}[]`;
    }
    case 'object': {
      const { properties, additionalProperties } = schema;
      if (!isObject(properties)) {
        return isObject(additionalProperties)
          ? `Record<string, ${typeOf(additionalProperties)}>`
          : 'Record<string, unknown>';
      }
      const required = new Set(
        Array.isArray(schema.required) ? schema.required : [],
      );
      const entries = Object.entries(properties).map(
        ([key, value]) =>
          `${propertyKey(key)}${required.has(key) ? '' : '?'}: ${typeOf(value)}`,
      );
      return `{ ${entries.join('; ')} }`;
    }
    default:
      return schema.properties
        ? typeOf({ ...schema, type: 'object' })
        : 'unknown';
  }
}

/**
 * Whether `typeOf` can render a schema without dropping a variant, a
 * property, or a reference. Constraints such as `minimum` are dropped.
 */
function rendersFaithfully(schema: JsonObject, depth = 0): boolean {
  if ('allOf' in schema || 'const' in schema) return false;
  if (Array.isArray(schema.enum)) return schema.enum.length <= 12;
  if ('$ref' in schema) {
    if (referencedDefinition(schema.$ref) === null) return false;
    return Object.keys(schema).every((key) =>
      ['$ref', 'default', 'description', 'title'].includes(key),
    );
  }
  const faithful = (child: JsonValue) =>
    isObject(child) && rendersFaithfully(child, depth + 1);
  const variants = schema.anyOf ?? schema.oneOf;
  const { properties, items, additionalProperties } = schema;
  // Deeper nesting gets no type, to keep types short.
  const nested = Array.isArray(variants) || isObject(properties) || items;
  if (depth > 2 && nested) return false;
  // `typeOf` renders only the variants, and a closed object without
  // properties as a record.
  if (Array.isArray(variants)) {
    return !isObject(properties) && variants.every(faithful);
  }
  if (additionalProperties === false && !isObject(properties)) return false;
  if (Array.isArray(items) || 'prefixItems' in schema) return false;
  if (isObject(properties) && !Object.values(properties).every(faithful)) {
    return false;
  }
  if (isObject(items) && !faithful(items)) return false;
  if (isObject(additionalProperties) && !faithful(additionalProperties)) {
    return false;
  }
  return schema.type !== undefined || isObject(properties);
}

/**
 * Describes a JSON Schema compactly: every property name once, marked `*`
 * where it is required in at least one place, then the TypeScript types of
 * properties declared with the same schema everywhere, as many as fit in
 * `maxBytes`. The names are always complete, even beyond `maxBytes`.
 *
 * @example
 * ```typescript
 * import vegaLiteSchema from 'vega-lite/vega-lite-schema.json';
 *
 * const index = createSchemaIndex(vegaLiteSchema, {
 *   roles: VISUALIZATION_SCHEMA_ROLES,
 * });
 * ```
 */
export function createSchemaIndex(
  schema: object,
  options: SchemaIndexOptions = {},
): string {
  const root = schema as JsonValue;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const roles = options.roles ?? [];
  const rootDefinition = isObject(root)
    ? referencedDefinition(root.$ref)
    : null;

  const patterns = roles.map((role) => ({
    name: role.name,
    patterns: role.patterns.map((pattern) => new RegExp(pattern, 'i')),
  }));
  const roleOf = (definition: string | null): string => {
    if (definition === null || definition === rootDefinition) {
      return ROOT_ROLE.name;
    }
    for (const role of patterns) {
      if (role.patterns.some((pattern) => pattern.test(definition))) {
        return role.name;
      }
    }
    return ROOT_ROLE.name;
  };

  /** How often each role declares each property name. */
  const names = new Map<string, Map<string, number>>();
  const requiredNames = new Set<unknown>();
  const declarations = new Map<string, Declaration[]>();

  /** @param location Where `node` is, such as `Chart.encoding`. */
  const visit = (
    node: JsonValue,
    definition: string | null,
    location: string,
  ): void => {
    if (!isObject(node)) return;
    const role = roleOf(definition);
    // Includes requirements in other subschemas, such as a `then` branch.
    if (Array.isArray(node.required)) {
      for (const name of node.required) requiredNames.add(name);
    }

    if (isObject(node.properties)) {
      for (const [name, property] of Object.entries(node.properties)) {
        const roleCounts = names.get(name) ?? new Map<string, number>();
        roleCounts.set(role, (roleCounts.get(role) ?? 0) + 1);
        names.set(name, roleCounts);

        const list = declarations.get(name) ?? [];
        list.push({
          schema: property,
          location: `${location}.${name}`,
        });
        declarations.set(name, list);
        visit(property, definition, `${location}.${name}`);
      }
    }

    for (const keyword of ['definitions', '$defs']) {
      const definitions = node[keyword];
      if (!isObject(definitions)) continue;
      for (const name of Object.keys(definitions).sort()) {
        visit(definitions[name], name, name);
      }
    }

    for (const [keyword, child] of Object.entries(node)) {
      const suffix = CHILD_KEYWORDS.get(keyword);
      if (suffix === undefined) continue;
      const at = `${location}${suffix}`;
      if (Array.isArray(child)) {
        for (const value of child) visit(value, definition, at);
      } else if (MAP_KEYWORDS.has(keyword) && isObject(child)) {
        for (const key of Object.keys(child).sort()) {
          visit(child[key], definition, at);
        }
      } else {
        visit(child, definition, at);
      }
    }
  };
  visit(root, null, 'Root');

  // The names, by the role that declares each most often.
  const roleOrder = [ROOT_ROLE.name, ...roles.map((role) => role.name)];
  const keyOf = new Map<string, string>([
    [ROOT_ROLE.name, ROOT_ROLE.key],
    ...roles.map((role) => [role.name, role.key] as [string, string]),
  ]);
  const namesByRole = new Map<string, string[]>();
  for (const [name, roleCounts] of names) {
    const role = [...roleCounts].sort(
      ([a, aCount], [b, bCount]) =>
        bCount - aCount || roleOrder.indexOf(a) - roleOrder.indexOf(b),
    )[0][0];
    const list = namesByRole.get(role) ?? [];
    list.push(`${name}${requiredNames.has(name) ? '*' : ''}`);
    namesByRole.set(role, list);
  }
  const grouped = roles.length > 0;
  const lexicalRoles = [...namesByRole.keys()].sort();
  for (const list of namesByRole.values()) {
    list.sort((a, b) =>
      a.replace(/\*$/, '').localeCompare(b.replace(/\*$/, '')),
    );
  }
  const longest = Math.max(
    0,
    ...[...namesByRole.values()].map((l) => l.length),
  );
  const nameLines: string[] = [];
  for (let offset = 0; offset < longest; offset += NAMES_PER_LINE) {
    for (const role of lexicalRoles) {
      const chunk = namesByRole
        .get(role)
        ?.slice(offset, offset + NAMES_PER_LINE);
      if (!chunk || chunk.length === 0) continue;
      const line = chunk.join(', ');
      nameLines.push(grouped ? `${keyOf.get(role)}: ${line}` : line);
    }
  }

  const legend = grouped
    ? ` The letter is the role of the definitions that declare the property: ${[
        ...keyOf,
      ]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, key]) => `${key}=${name}`)
        .join(', ')}.`
    : '';
  let text = [
    '# Schema index',
    '',
    `Every property name in the schema appears once. \`*\` marks a name that is required in at least one place.${legend}`,
    '',
    '## Property names',
    '',
    ...nameLines,
  ].join('\n');
  let bytes = byteLength(text);
  if (bytes >= maxBytes) return text;

  // Added with the first type.
  let typesIntro = [
    '',
    '',
    '## Property types',
    '',
    'The types of properties declared with the same schema everywhere. Each heading names where the property is declared, or only its name if it is declared in several places.',
    'A type name is the name of a definition in the schema.',
  ].join('\n');

  // The types, alphabetically, as many as fit.
  for (const name of [...declarations.keys()].sort((a, b) =>
    a.localeCompare(b),
  )) {
    const list = declarations.get(name) ?? [];
    const contract = list[0].schema;
    const canonical = canonicalJson(contract);
    if (list.some(({ schema }) => canonicalJson(schema) !== canonical)) {
      continue;
    }
    if (!isObject(contract) || !rendersFaithfully(contract)) continue;

    const entry = [
      typesIntro,
      '',
      '',
      `### ${list.length === 1 ? list[0].location : name}`,
      '```typescript',
      typeOf(contract),
      '```',
      ...(typeof contract.description === 'string'
        ? [contract.description]
        : []),
    ].join('\n');
    const entryBytes = byteLength(entry);
    if (bytes + entryBytes > maxBytes) continue;
    text += entry;
    bytes += entryBytes;
    typesIntro = '';
  }

  return text;
}
