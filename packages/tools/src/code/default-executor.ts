import type { CodeExecutor } from './executor.js';
import { IframeExecutor } from './iframe-executor.js';

/**
 * The executor a code tool uses unless it is given one: a sandboxed iframe.
 * Node and Bun resolve `#default-executor` to `default-executor.node.ts`
 * instead.
 *
 * Without a page, programs fail when they run rather than when the tool is
 * created, so a page rendered on a server can still create its tools.
 */
export function createDefaultExecutor(): CodeExecutor {
  if (typeof document !== 'undefined') return new IframeExecutor();
  return {
    execute: () =>
      Promise.reject(
        new Error(
          'Code mode runs programs in a sandboxed iframe, which needs a ' +
            'page. Outside a page, as in a web worker, pass an executor, ' +
            'e.g. `executor: () => new FunctionExecutor()` for trusted code.',
        ),
      ),
    destroy: () => {},
  };
}
