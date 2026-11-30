import type {
  Elicit,
  ToolDefinitionZod,
  ToolHandlerContext,
} from '@mcp-web/types';
import { z } from 'zod';
import { createMutex } from './serialize.js';

/** A change a generated state tool is about to store. */
export interface StateChange<T> {
  /** The state before the change. */
  prev: T;
  /** The state the tool wants to store. */
  next: T;
}

/**
 * Runs before a generated state tool stores a change. Return nothing to store
 * `next`, return another state to store that instead, or throw to reject the
 * change. The error message is what the AI sees. If it throws right after the
 * user said no or closed the question, the call returns `success: false` with
 * the message as `reason` instead of failing.
 *
 * If the state changes while the user answers, `elicit` throws and the change
 * is rejected.
 */
export type OnBeforeChange<T> = (
  change: StateChange<T>,
  context: ToolHandlerContext,
  // biome-ignore lint/suspicious/noConfusingVoidType: a hook that returns nothing is typed `void`, and returning nothing stores `next`
) => T | void | Promise<T | void>;

interface BeforeChangeConfig<T> {
  name: string;
  get: () => T;
  set: (value: T) => void;
  schema: z.ZodType<T>;
  onBeforeChange: OnBeforeChange<T>;
}

/**
 * Runs `onBeforeChange` before a change is stored. Generated tools call the
 * returned `set`, which records the change. `wrap` makes a tool pass the
 * recorded change to `onBeforeChange` and then store it.
 */
export function beforeChange<T>({
  name,
  get,
  set,
  schema,
  onBeforeChange,
}: BeforeChangeConfig<T>) {
  let recording = false;
  let change: StateChange<T> | undefined;
  // One change at a time is worked out, asked about and stored, so a question
  // is about the state as it is, and a recorded change belongs to the tool
  // that made it.
  const runExclusive = createMutex();

  const conflict = () =>
    new Error(
      `The ${name} state changed while this change waited, so it was not ` +
        'stored. Get the state again and retry.',
    );

  const wrap = (tool: ToolDefinitionZod): ToolDefinitionZod => ({
    ...tool,
    // Validating a result drops fields its schema leaves out.
    outputSchema:
      tool.outputSchema instanceof z.ZodObject
        ? tool.outputSchema.extend(resultFields)
        : tool.outputSchema,
    handler: (input: unknown, context: ToolHandlerContext) =>
      runExclusive(async () => {
        // A call cancelled while it waited for its turn changes nothing, so a
        // retry can't store the change twice.
        context.signal.throwIfAborted();
        change = undefined;
        recording = true;
        let result: unknown;
        try {
          result = await tool.handler(input, context);
        } finally {
          recording = false;
        }
        // `set` assigned it while the tool ran, which TypeScript can't see.
        const recorded = change as StateChange<T> | undefined;
        if (!recorded || isEqual(recorded.prev, recorded.next)) return result;

        const { prev, next } = recorded;
        const assertUnchanged = () => {
          if (!isEqual(get(), prev)) throw conflict();
        };
        // Code after an answer runs only if the state is still as asked about.
        const ask = context.elicit as (...args: unknown[]) => Promise<unknown>;
        const userAnswers: UserAnswer[] = [];
        let saidNo = false;
        const elicit = (async (question: string, ...rest: unknown[]) => {
          // A question that fails to be asked isn't a no.
          saidNo = false;
          const answer = await ask(question, ...rest);
          assertUnchanged();
          saidNo = answer === false || answer === undefined;
          // Form answers can hold what the user typed, which the app may not
          // want the AI to see.
          const form = rest[0];
          if (form === undefined || Array.isArray(form)) {
            userAnswers.push({ question, answer: describeAnswer(answer) });
          }
          return answer;
        }) as Elicit;

        let replacement: T | undefined;
        try {
          // Copies, so editing them can't change what is stored or compared.
          replacement = (await onBeforeChange(
            { prev: structuredClone(prev), next: structuredClone(next) },
            { ...context, elicit },
          )) as T | undefined;
        } catch (error) {
          // Rejecting right after the user said no is their decision, not a
          // failure. A conflict or a cancelled call still fails.
          const rejectedByUser =
            saidNo && !context.signal.aborted && isEqual(get(), prev);
          if (!rejectedByUser) throw error;
          return {
            success: false,
            reason: error instanceof Error ? error.message : String(error),
            ...(userAnswers.length > 0 && { userAnswers }),
          };
        }
        assertUnchanged();
        context.signal.throwIfAborted();
        const replaced =
          replacement !== undefined && !isEqual(replacement, next);
        set(replaced ? schema.parse(replacement) : next);

        if (!isPlainObject(result)) return result;
        return {
          ...result,
          ...(replaced && {
            note: 'The app stored a different value than requested. Get the state to see it.',
          }),
          ...(userAnswers.length > 0 && { userAnswers }),
        };
      }),
  });

  return {
    set: (value: T) => {
      if (!recording) return set(value);
      // A copy, so changes made in place while the hook waits still count.
      change = { prev: change?.prev ?? structuredClone(get()), next: value };
    },
    wrap,
  };
}

/** What the wrapped tools add to results that have an output schema. */
const resultFields = {
  reason: z.string().optional(),
  note: z.string().optional(),
  userAnswers: z
    .array(z.object({ question: z.string(), answer: z.string() }))
    .optional(),
};

/** A yes-or-no question or a choice the user answered, for the AI. */
interface UserAnswer {
  question: string;
  answer: string;
}

/**
 * Yes-or-no answers as words. A choice that is declined or cancelled has no
 * answer.
 */
function describeAnswer(answer: unknown): string {
  if (answer === true) return 'yes';
  if (answer === false) return 'no';
  if (answer === undefined) return 'no answer';
  return String(answer);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Compares JSON-compatible values and dates.
 *
 * @throws For other objects, such as maps, which it can't compare
 */
function isEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a instanceof Date || b instanceof Date) {
    return (
      a instanceof Date && b instanceof Date && a.getTime() === b.getTime()
    );
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => isEqual(item, b[i]))
    );
  }
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (!isPlainObject(a) || !isPlainObject(b)) {
    throw new Error(
      'onBeforeChange: state must consist of JSON-compatible values and ' +
        'dates, so changes can be compared.',
    );
  }
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => key in b && isEqual(a[key], b[key]))
  );
}
