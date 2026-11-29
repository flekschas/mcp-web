import { expect, test } from 'bun:test';
import { ClientNotConextualizedErrorCode, QueryDoneErrorCode } from '@mcp-web/types';
import { MCPWebClient } from './client.js';

// Store original fetch for tests that need to mock it
const originalFetch = globalThis.fetch;

test('MCPWebClient initializes with config', () => {
  const client = new MCPWebClient({
    serverUrl: 'http://localhost:3002',
  });

  expect(client).toBeDefined();
});

test('contextualize creates new client instance with query', () => {
  const client = new MCPWebClient({
    serverUrl: 'http://localhost:3002',
  });

  const query = {
    uuid: 'test-query-123',
    prompt: 'Test prompt',
    context: [],
  };

  const contextClient = client.contextualize(query);

  expect(contextClient).toBeDefined();
  expect(contextClient !== client).toBe(true);
});

test('callTool validates restrictTools', async () => {
  const client = new MCPWebClient({
    serverUrl: 'http://localhost:3002',
  });

  const query = {
    uuid: 'test-query',
    prompt: 'test',
    context: [],
    tools: [
      {
        name: 'allowed-tool',
        description: 'Allowed tool',
        handler: () => {},
      },
    ],
    restrictTools: true,
  };

  const contextClient = client.contextualize(query);

  // Should throw when calling a tool not in the allowed list
  expect(async () => {
    await contextClient.callTool('forbidden-tool', {});
  }).toThrow('not allowed');
});

test('callTool allows tools when restrictTools is false', async () => {
  // Mock fetch to return success
  globalThis.fetch = (async () => {
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: { data: 'success' },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const client = new MCPWebClient({
    serverUrl: 'http://localhost:3002',
  });

  const query = {
    uuid: 'test-query',
    prompt: 'test',
    context: [],
    tools: [
      {
        name: 'allowed-tool',
        description: 'Allowed tool',
        handler: () => {},
      },
    ],
    restrictTools: false, // Not restricting tools
  };

  const contextClient = client.contextualize(query);

  // Should succeed even with forbidden tool
  const result = await contextClient.callTool('any-tool', {});
  expect(result).toBeDefined();

  globalThis.fetch = originalFetch;
});

test('callTool includes query context in request', async () => {
  let capturedBody: unknown;

  // Mock fetch and capture the request body
  globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
    // Capture the body from init if it's a string
    if (init && typeof init.body === 'string') {
      capturedBody = JSON.parse(init.body);
    } else if (input instanceof Request) {
      // If input is a Request object, clone and read it
      capturedBody = await input.clone().json();
    }

    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: { data: 'success' },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const client = new MCPWebClient({
    serverUrl: 'http://localhost:3002',
  });

  const query = {
    uuid: 'test-query-123',
    prompt: 'test',
    context: [],
  };

  const contextClient = client.contextualize(query);
  await contextClient.callTool('test_tool', { arg: 'value' });

  // Verify _meta was included in request body
  expect(capturedBody).toBeDefined();
  const requestBody = capturedBody as Record<string, unknown>;
  expect(requestBody.params).toBeDefined();
  const params = requestBody.params as Record<string, unknown>;
  expect(params._meta).toBeDefined();
  const metaParams = params._meta as Record<string, unknown>;
  expect(metaParams.queryId).toBe('test-query-123');

  globalThis.fetch = originalFetch;
});

test('listTools returns query tools when available', async () => {
  const client = new MCPWebClient({
    serverUrl: 'http://localhost:3002',
  });

  const query = {
    uuid: 'test-query',
    prompt: 'test',
    context: [],
    tools: [
      {
        name: 'tool1',
        description: 'Tool 1',
        handler: () => {},
        inputSchema: { type: 'object' as const, properties: {} },
      },
      {
        name: 'tool2',
        description: 'Tool 2',
        handler: () => {},
        annotations: { readOnlyHint: true },
      },
    ],
  };

  const contextClient = client.contextualize(query);
  const result = await contextClient.listTools();

  expect(result.tools.length).toBe(2);
  expect(result.tools[0].name).toBe('tool1');
  expect(result.tools[1].name).toBe('tool2');
  expect(result.tools[1].annotations).toEqual({ readOnlyHint: true });
});

test('listTools keeps object output schemas of query tools', async () => {
  const client = new MCPWebClient({
    serverUrl: 'http://localhost:3002',
  });

  const outputSchema = {
    type: 'object' as const,
    properties: { count: { type: 'number' } },
  };
  const contextClient = client.contextualize({
    uuid: 'test-query',
    prompt: 'test',
    context: [],
    tools: [
      { name: 'get_count', description: 'Count', handler: () => {}, outputSchema },
      {
        name: 'get_name',
        description: 'Name',
        handler: () => {},
        outputSchema: { type: 'string' },
      },
    ],
  });
  const result = await contextClient.listTools();

  expect(result.tools[0].outputSchema).toEqual(outputSchema);
  expect(result.tools[1]).not.toHaveProperty('outputSchema');
});

test('complete marks query as completed and prevents further calls', async () => {
  globalThis.fetch = (async () => {
    return new Response(JSON.stringify({}), { status: 200 });
  }) as unknown as typeof fetch;

  const client = new MCPWebClient({
    serverUrl: 'http://localhost:3002',
  });

  const query = {
    uuid: 'test-query',
    prompt: 'test',
    context: [],
  };

  const contextClient = client.contextualize(query);

  // Complete the query
  await contextClient.complete('Done!');

  // Should throw when trying to call tools after completion
  expect(async () => {
    await contextClient.callTool('test_tool', {});
  }).toThrow(QueryDoneErrorCode);

  // Should throw when trying to complete again
  expect(async () => {
    await contextClient.complete('Done again!');
  }).toThrow(QueryDoneErrorCode);

  globalThis.fetch = originalFetch;
});

test('sendProgress throws on non-contextualized client', async () => {
  const client = new MCPWebClient({
    serverUrl: 'http://localhost:3002',
  });

  expect(async () => {
    await client.sendProgress('test');
  }).toThrow(ClientNotConextualizedErrorCode);
});

test('complete throws on non-contextualized client', async () => {
  const client = new MCPWebClient({
    serverUrl: 'http://localhost:3002',
  });

  expect(async () => {
    await client.complete('test');
  }).toThrow(ClientNotConextualizedErrorCode);
});

test('fail marks query as failed and prevents further operations', async () => {
  globalThis.fetch = (async () => {
    return new Response(JSON.stringify({}), { status: 200 });
  }) as unknown as typeof fetch;

  const client = new MCPWebClient({
    serverUrl: 'http://localhost:3002',
  });

  const query = {
    uuid: 'test-query',
    prompt: 'test',
    context: [],
  };

  const contextClient = client.contextualize(query);

  // Fail the query
  await contextClient.fail('Something went wrong');

  // Should throw when trying to call tools after failure
  expect(async () => {
    await contextClient.callTool('test_tool', {});
  }).toThrow(QueryDoneErrorCode);

  globalThis.fetch = originalFetch;
});

/** A fetch that records each body and hangs until its request is aborted. */
function hangingFetch() {
  const bodies: { id?: unknown; method: string; params?: unknown }[] = [];
  globalThis.fetch = ((_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Promise((_, reject) => {
      init.signal?.addEventListener('abort', () =>
        reject(new DOMException('Aborted', 'AbortError')),
      );
    });
  }) as unknown as typeof fetch;
  return bodies;
}

const callGreet = (client: MCPWebClient, signal?: AbortSignal) =>
  (
    client as unknown as {
      makeToolCallRequest(
        request: unknown,
        signal?: AbortSignal,
      ): Promise<{ isError?: boolean; content: { text: string }[] }>;
    }
  ).makeToolCallRequest(
    { method: 'tools/call', params: { name: 'greet' } },
    signal,
  );

test('tells the bridge when the AI app cancels a tool call', async () => {
  const bodies = hangingFetch();
  const client = new MCPWebClient({ serverUrl: 'http://localhost:3002' });
  const host = new AbortController();

  const result = callGreet(client, host.signal);
  host.abort();

  expect((await result).content[0].text).toContain('The AI app cancelled');
  expect(bodies[1]).toEqual({
    jsonrpc: '2.0',
    method: 'notifications/cancelled',
    params: { requestId: bodies[0].id },
  });
  globalThis.fetch = originalFetch;
});

test('a tool call keeps an explicit timeout and then cancels the call', async () => {
  const bodies = hangingFetch();
  const client = new MCPWebClient({
    serverUrl: 'http://localhost:3002',
    timeout: 10,
  });

  expect((await callGreet(client)).content[0].text).toContain(
    'Request timeout',
  );
  expect(bodies[1]).toEqual({
    jsonrpc: '2.0',
    method: 'notifications/cancelled',
    params: { requestId: bodies[0].id },
  });
  globalThis.fetch = originalFetch;
});

test('a cancelled call of a query names the query', async () => {
  const bodies = hangingFetch();
  const client = new MCPWebClient({
    serverUrl: 'http://localhost:3002',
    timeout: 10,
  }).contextualize({ uuid: 'query-1', prompt: 'test', context: [] });

  await callGreet(client);

  expect(bodies[1]).toEqual({
    jsonrpc: '2.0',
    method: 'notifications/cancelled',
    params: { requestId: bodies[0].id, _meta: { queryId: 'query-1' } },
  });
  globalThis.fetch = originalFetch;
});

test('the bridge answers get_connection_status, else the client does', async () => {
  const client = new MCPWebClient({ serverUrl: 'http://localhost:3002' });

  globalThis.fetch = (async () =>
    Response.json({
      jsonrpc: '2.0',
      id: 1,
      result: {
        content: [{ type: 'text', text: 'Or open the app with `open_app`.' }],
      },
    })) as unknown as typeof fetch;
  const fromBridge = await client.callTool('get_connection_status', {});
  expect(JSON.stringify(fromBridge)).toContain('open_app');

  // A bridge that reports no sessions as an error
  globalThis.fetch = (async () =>
    Response.json({
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32600, message: 'NoSessionsFound' },
    })) as unknown as typeof fetch;
  const fromClient = await client.callTool('get_connection_status', {});
  expect(JSON.stringify(fromClient)).toContain('No browser sessions');
  expect((fromClient as { isError?: boolean }).isError).toBeUndefined();

  globalThis.fetch = originalFetch;
});
