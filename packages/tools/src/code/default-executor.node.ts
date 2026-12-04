import type { CodeExecutor } from './executor.js';
import { WorkerExecutor } from './worker-executor.js';

/**
 * The executor a code tool uses in Node and Bun unless it is given one: a
 * worker thread, which can stop a program that never yields.
 */
export function createDefaultExecutor(): CodeExecutor {
  return new WorkerExecutor();
}
