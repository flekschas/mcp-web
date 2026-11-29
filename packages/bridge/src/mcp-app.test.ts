import { expect, test } from 'bun:test';
import type { MCPWebConfig } from '@mcp-web/types';
import { createCloudflareBridge } from './adapters/cloudflare.js';
import type { AssetsBinding } from './adapters/cloudflare-types.js';
import { readAsset } from './adapters/read-asset.js';
import { MCPWebBridge } from './core.js';
import type { HttpResponse, WebSocketConnection } from './runtime/types.js';

/** `initialize` params of a client that can show MCP App views. */
const showsViews = {
  capabilities: {
    extensions: {
      'io.modelcontextprotocol/ui': {
        mimeTypes: ['text/html;profile=mcp-app'],
      },
    },
  },
};

function createBridge(
  config: Partial<MCPWebConfig>,
  files: Record<string, string> = {},
) {
  const bridge = new MCPWebBridge(
    { name: 'Todo', description: 'A todo list', ...config },
    undefined,
    { readStaticFile: async (path) => files[path] },
  );
  const handlers = bridge.getHandlers();

  const sentToTab: string[] = [];

  /** Connects a browser session and starts a query that may use no tools. */
  const startRestrictedQuery = () => {
    const ws: WebSocketConnection = {
      send: (data) => void sentToTab.push(data),
      close: () => {},
      readyState: 'OPEN',
      onMessage: () => {},
      offMessage: () => {},
    };
    const send = (message: Record<string, unknown>) =>
      handlers.onWebSocketMessage('tab', ws, JSON.stringify(message));
    send({
      type: 'authenticate',
      sessionId: 'tab',
      authToken: 'token',
      origin: 'http://localhost',
      timestamp: Date.now(),
    });
    send({
      type: 'register-tool',
      tool: { name: 'open_app', description: 'Mine', inputSchema: {} },
    });
    send({
      type: 'register-resource',
      resource: {
        uri: 'ui://mcp-web/page.html',
        name: 'Mine',
        mimeType: 'text/html',
      },
    });
    send({
      type: 'query',
      uuid: 'query',
      prompt: 'Hi',
      context: [],
      tools: [],
      restrictTools: true,
    });
  };

  const request = async (
    method: string,
    params?: Record<string, unknown>,
    {
      authToken = 'token',
      mcpSessionId,
    }: { authToken?: string | null; mcpSessionId?: string } = {},
  ) => {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (authToken) headers.authorization = `Bearer ${authToken}`;
    if (mcpSessionId) headers['mcp-session-id'] = mcpSessionId;
    const response = (await handlers.onHttpRequest({
      method: 'POST',
      url: 'http://localhost/mcp',
      headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
      text: async () =>
        JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })) as HttpResponse;
    return {
      ...(JSON.parse(response.body) as {
        result?: Record<string, unknown>;
        error?: { message: string };
      }),
      mcpSessionId: response.headers['Mcp-Session-Id'],
    };
  };
  /** Sends a GET and returns its status. */
  const get = async (path: string, headers: Record<string, string>) => {
    const response = (await handlers.onHttpRequest({
      method: 'GET',
      url: `http://localhost${path}`,
      headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
      text: async () => '',
    })) as HttpResponse;
    return response.status;
  };
  return Object.assign(request, { startRestrictedQuery, sentToTab, get });
}

test('with mcpApp, the bridge opens the app without a browser session', async () => {
  const request = createBridge(
    { mcpApp: { page: 'admin.html' } },
    { 'mcp-web-apps/admin.html': '<html><head></head>view</html>' },
  );

  const { result: toolList } = await request('tools/list');
  const tools = toolList?.tools as Array<{
    name: string;
    _meta?: unknown;
    annotations?: Record<string, unknown>;
  }>;
  const openApp = tools.find((tool) => tool.name === 'open_app');
  expect(openApp?._meta).toEqual({
    ui: { resourceUri: 'ui://mcp-web/page.html' },
  });
  // Directory listings require titles and hints.
  for (const tool of tools) {
    expect(tool.annotations).toMatchObject({
      title: expect.any(String),
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    });
  }
  // The tool that tells AI no tab is connected is still there.
  expect(tools.map((tool) => tool.name)).toContain('get_connection_status');

  const { result: call } = await request('tools/call', { name: 'open_app' });
  expect(call?.isError).toBeUndefined();

  const { result: resourceList } = await request('resources/list');
  expect(resourceList?.resources).toContainEqual(
    expect.objectContaining({ uri: 'ui://mcp-web/page.html' }),
  );

  const { result: read } = await request('resources/read', {
    uri: 'ui://mcp-web/page.html',
  });
  expect(read?.contents).toEqual([
    {
      uri: 'ui://mcp-web/page.html',
      mimeType: 'text/html;profile=mcp-app',
      // Only the served copy is marked as a view.
      text: '<html><head><meta name="mcp-web-view"></head>view</html>',
    },
  ]);
});

test('a missing view tells how to build it', async () => {
  const request = createBridge({ mcpApp: true });
  const { error } = await request('resources/read', {
    uri: 'ui://mcp-web/page.html',
  });
  expect(error?.message).toContain('mcp-web-apps/index.html was not found');
});

test('without mcpApp, the bridge offers no open_app tool', async () => {
  const request = createBridge({});
  const { result } = await request('tools/list');
  const tools = result?.tools as Array<{ name: string }>;
  expect(tools.map((tool) => tool.name)).not.toContain('open_app');
});

test("with mcpApp, AI is told to use the open app's own tools", async () => {
  const { result } = await createBridge({ mcpApp: true })(
    'initialize',
    showsViews,
  );
  expect(result?.instructions).toContain('open_app');

  const { result: plain } = await createBridge({})('initialize', showsViews);
  expect(plain?.instructions).toBeUndefined();
});

test('with mcpApp, AI can open the app without an auth token', async () => {
  const request = createBridge(
    { mcpApp: true },
    { 'mcp-web-apps/index.html': '<html><head></head>view</html>' },
  );
  const noToken = { authToken: null };

  const { result: init, mcpSessionId } = await request(
    'initialize',
    showsViews,
    noToken,
  );
  expect(init?.serverInfo).toBeDefined();
  // List changes follow browser tabs, which need the token.
  expect(init?.capabilities).toMatchObject({
    tools: { listChanged: false },
  });
  const session = { ...noToken, mcpSessionId };

  const { result: toolList } = await request('tools/list', {}, session);
  const tools = toolList?.tools as Array<{ name: string }>;
  expect(tools.map((tool) => tool.name)).toEqual([
    'get_connection_status',
    'open_app',
  ]);

  const { result: status } = await request(
    'tools/call',
    { name: 'get_connection_status' },
    session,
  );
  expect(JSON.stringify(status?.content)).toContain('no auth token');

  const { result: call } = await request(
    'tools/call',
    { name: 'open_app' },
    session,
  );
  expect(call?.isError).toBeUndefined();

  const { result: read } = await request(
    'resources/read',
    { uri: 'ui://mcp-web/page.html' },
    session,
  );
  expect(read?.contents).toHaveLength(1);

  // Such a session gets no notifications, so it gets no stream either.
  expect(
    await request.get('/', {
      accept: 'text/event-stream',
      'mcp-session-id': mcpSessionId,
    }),
  ).toBe(405);
});

test('a client that shows no views gets no open_app tool', async () => {
  const request = createBridge(
    { mcpApp: true },
    { 'mcp-web-apps/index.html': '<html><head></head>view</html>' },
  );

  const { result: init, mcpSessionId } = await request('initialize', {});
  expect(init?.instructions).toBeUndefined();

  const { result: toolList } = await request(
    'tools/list',
    {},
    { mcpSessionId },
  );
  const tools = toolList?.tools as Array<{ name: string; description: string }>;
  expect(tools.map((tool) => tool.name)).toEqual(['get_connection_status']);
  expect(tools[0].description).not.toContain('open_app');

  const { result: call } = await request(
    'tools/call',
    { name: 'open_app' },
    { mcpSessionId },
  );
  expect(call?.isError).toBe(true);

  // Claude checks a server this way, without a token, before adding it.
  const { result: check, mcpSessionId: checkSessionId } = await request(
    'initialize',
    {},
    { authToken: null },
  );
  expect(check?.serverInfo).toBeDefined();

  // Without a token or views, AI is told how to add the token, not to open
  // the app.
  const noTokenSession = { authToken: null, mcpSessionId: checkSessionId };
  const { result: status } = await request(
    'tools/call',
    { name: 'get_connection_status' },
    noTokenSession,
  );
  const { result: statusRead } = await request(
    'resources/read',
    { uri: 'status://connection' },
    noTokenSession,
  );
  for (const text of [
    JSON.stringify(status?.content),
    JSON.stringify(statusRead?.contents),
  ]) {
    expect(text).toContain('?token=');
    expect(text).not.toContain('open_app');
  }
});

test('the MCP Apps capability must list the view type', async () => {
  const request = createBridge({ mcpApp: true });
  for (const ui of [{}, { mimeTypes: ['text/html'] }]) {
    const { result: init, mcpSessionId } = await request('initialize', {
      capabilities: { extensions: { 'io.modelcontextprotocol/ui': ui } },
    });
    expect(init?.instructions).toBeUndefined();
    const { result } = await request('tools/list', {}, { mcpSessionId });
    const tools = result?.tools as Array<{ name: string }>;
    expect(tools.map((tool) => tool.name)).not.toContain('open_app');
  }
});

test('the stdio client tells whether its host shows views', async () => {
  const request = createBridge({ mcpApp: true });
  const list = async (_meta?: Record<string, unknown>) => {
    const { result } = await request('tools/list', _meta && { _meta });
    return ((result?.tools ?? []) as Array<{ name: string }>).map(
      (tool) => tool.name,
    );
  };
  expect(await list({ showsMCPApps: false })).not.toContain('open_app');
  expect(await list({ showsMCPApps: true })).toContain('open_app');
  // Older clients don't say, and get the view.
  expect(await list()).toContain('open_app');
});

test('with disableAppTools, the view is said to use the bridge', async () => {
  const request = createBridge({ mcpApp: true, disableAppTools: true });
  const { result: init, mcpSessionId } = await request(
    'initialize',
    showsViews,
  );
  // The view's tools come through the bridge, so AI needs no guidance.
  expect(init?.instructions).toBeUndefined();

  const { result: list } = await request('tools/list', {}, { mcpSessionId });
  const openApp = (
    (list?.tools ?? []) as Array<{ name: string; description: string }>
  ).find((tool) => tool.name === 'open_app');
  expect(openApp?.description).toContain('connects to this server');

  const { result: call } = await request(
    'tools/call',
    { name: 'open_app' },
    { mcpSessionId },
  );
  expect(JSON.stringify(call?.content)).toContain('through this server');
});

test('without mcpApp, the bridge still requires an auth token', async () => {
  const request = createBridge({});
  const noToken = { authToken: null };
  const { error } = await request('initialize', showsViews, noToken);
  expect(error?.message).toBe('MissingAuthentication');
  const { error: listError } = await request('tools/list', {}, noToken);
  expect(listError?.message).toBe('MissingAuthentication');
});

test('the view gets its domains, and its mark after a leading comment', async () => {
  const request = createBridge(
    {
      mcpApp: {
        page: 'index.html',
        csp: { connectDomains: ['https://api.example.com'] },
      },
    },
    {
      'mcp-web-apps/index.html':
        '<!doctype html><!-- <head> --><html><head lang="en"></head></html>',
    },
  );
  const { result } = await request('resources/read', {
    uri: 'ui://mcp-web/page.html',
  });
  expect(result?.contents).toEqual([
    expect.objectContaining({
      text: '<!doctype html><!-- <head> --><html><head lang="en"><meta name="mcp-web-view"></head></html>',
      _meta: { ui: { csp: { connectDomains: ['https://api.example.com'] } } },
    }),
  ]);
});

test('a query cannot open the app, and a tab cannot take its names', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('{}')) as unknown as typeof fetch;
  try {
    const request = createBridge({
      mcpApp: true,
      agentUrl: 'http://agent.local',
    });
    request.startRestrictedQuery();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const { result: list } = await request('tools/list', {
      _meta: { queryId: 'query' },
    });
    const tools = list?.tools as Array<{ name: string }>;
    expect(tools.map((tool) => tool.name)).not.toContain('open_app');

    const { result: call } = await request('tools/call', {
      name: 'open_app',
      _meta: { queryId: 'query' },
    });
    expect(call?.isError).toBe(true);

    // The tab can't take the names of the bridge's own tool and view.
    expect(request.sentToTab).toContainEqual(
      expect.stringContaining('ToolNameReserved'),
    );
    const { result: resources } = await request('resources/list');
    expect(resources?.resources).toBeArray();
    expect(resources?.resources).not.toContainEqual(
      expect.objectContaining({ name: 'Mine' }),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('on Cloudflare, a page served for a missing file is not a view', async () => {
  const files: Record<string, string> = {
    '/index.html': 'the site',
    '/mcp-web-apps/index.html': 'the view',
  };
  // Like `not_found_handling: 'single-page-application'`.
  const assets = {
    fetch: async (request: Request) =>
      new Response(
        files[new URL(request.url).pathname] ?? files['/index.html'],
      ),
  } as unknown as AssetsBinding;

  const read = readAsset(assets);
  expect(await read('mcp-web-apps/index.html')).toBe('the view');
  expect(await read('mcp-web-apps/admin.html')).toBeUndefined();
});

test('on Cloudflare, OAuth discovery answers 404 before the site', async () => {
  const { worker } = createCloudflareBridge({
    config: { name: 'Todo', description: 'A todo list', mcpApp: true },
  });
  // Like `not_found_handling: 'single-page-application'`.
  const ASSETS = {
    fetch: async () => new Response('the site'),
  } as unknown as AssetsBinding;

  const fetchPath = (path: string) =>
    worker.fetch(
      new Request(`https://bridge.example${path}`, {
        headers: { accept: 'application/json' },
      }),
      { ASSETS },
    );
  for (const path of [
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-authorization-server/mcp',
    '/.well-known/openid-configuration',
  ]) {
    expect((await fetchPath(path)).status).toBe(404);
  }
  // The site's own `/.well-known/` files still come from its assets.
  expect(await (await fetchPath('/.well-known/security.txt')).text()).toBe(
    'the site',
  );
});
