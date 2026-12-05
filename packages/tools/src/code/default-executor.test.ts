import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import { createDefaultExecutor } from './default-executor.js';
import { IframeExecutor } from './iframe-executor.js';
import { CodeTool } from './index.js';

describe('the default executor', () => {
  // `#default-executor` resolves to the built `WorkerExecutor` in `dist`, so
  // this checks only that programs run without an executor.
  test('in Bun, runs programs without an executor', async () => {
    const tool = new CodeTool({
      tools: [
        {
          name: 'double',
          description: 'Doubles a number',
          inputSchema: z.object({ n: z.number() }),
          handler: async ({ n }: { n: number }) => n * 2,
        },
      ],
    });
    try {
      expect(await tool.handler({ code: 'await double({ n: 21 })' })).toEqual({
        result: 42,
      });
    } finally {
      tool.destroy();
    }
  });

  // Node gives the worker its own flags, so it runs as an ES module here.
  test('in Node, runs programs read as an ES module from standard input', async () => {
    const entry = new URL('../../dist/code/index.js', import.meta.url).href;
    const node = Bun.spawn(['node', '--input-type=module'], {
      stdin: new Blob([
        `import { CodeTool } from ${JSON.stringify(entry)};
const tool = new CodeTool({ tools: [] });
console.log(JSON.stringify(await tool.handler({ code: '6 * 7' })));
tool.destroy();`,
      ]),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const output = await new Response(node.stdout).text();
    expect(JSON.parse(output)).toEqual({ result: 42 });
  });

  test('outside Node and without a page, asks for an executor', async () => {
    const executor = createDefaultExecutor();
    await expect(
      executor.execute({
        code: '1',
        executionId: '1',
        functionNames: [],
        callTool: async () => undefined,
      }),
    ).rejects.toThrow('pass an executor');
  });

  test('in a page, uses a sandboxed iframe', () => {
    const globals = globalThis as { document?: unknown };
    globals.document = {};
    try {
      expect(createDefaultExecutor()).toBeInstanceOf(IframeExecutor);
    } finally {
      delete globals.document;
    }
  });
});
