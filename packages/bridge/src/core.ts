/**
 * @fileoverview MCPWebBridge - Runtime-agnostic core for the MCP Web Bridge.
 *
 * This module provides the core bridge functionality that connects web frontends
 * to AI agents via the Model Context Protocol (MCP). The bridge acts as an
 * intermediary, handling WebSocket connections from frontends and HTTP requests
 * from MCP clients.
 * @module @mcp-web/bridge
 */

import {
  type AvailableSession,
  checkResultShape,
  clientShowsMCPApps,
  type ErroredListPromptsResult,
  type ErroredListResourcesResult,
  type ErroredListToolsResult,
  type FatalError,
  getMCPAppPage,
  getMCPAppViewPath,
  getMcpOutputSchema,
  InternalErrorCode,
  InvalidSessionErrorCode,
  isErrorResult,
  MCP_APP_RESOURCE_URI,
  MCP_APP_TOOL_NAME,
  MCP_APP_VIEW_META_NAME,
  type MCPWebConfig,
  type MCPWebConfigOutput,
  type McpRequestMetaParams,
  McpWebConfigSchema,
  MissingAuthenticationErrorCode,
  NoSessionsFoundErrorCode,
  QueryAcceptedMessageSchema,
  type QueryCancelMessage,
  QueryCancelMessageSchema,
  QueryCompleteBridgeMessageSchema,
  QueryCompleteClientMessageSchema,
  QueryFailureMessageSchema,
  QueryLimitExceededErrorCode,
  type QueryMessage,
  QueryMessageSchema,
  QueryNotActiveErrorCode,
  QueryNotFoundErrorCode,
  QueryProgressMessageSchema,
  RESOURCE_MIME_TYPE,
  type ResourceMetadata,
  SessionExpiredErrorCode,
  SessionLimitExceededErrorCode,
  SessionNameAlreadyInUseErrorCode,
  SessionNotFoundErrorCode,
  SessionNotSpecifiedErrorCode,
  type ToolAnnotations,
  type ToolMetadata,
  ToolNameRequiredErrorCode,
  ToolNameReservedErrorCode,
  ToolNotAllowedErrorCode,
  ToolNotFoundErrorCode,
  ToolSchemaConflictErrorCode,
  toCallToolResult,
  UnknownMethodErrorCode,
} from '@mcp-web/types';
import type {
  ListPromptsResult,
  ListResourcesResult,
  ListToolsResult,
  Resource,
  Tool,
} from '@modelcontextprotocol/sdk/types.js';
import type { z } from 'zod';
import { readAuthToken } from './runtime/auth-token.js';
import type { Scheduler } from './runtime/scheduler.js';
import { TimerScheduler } from './runtime/scheduler.js';
import type {
  BridgeHandlers,
  HttpRequest,
  HttpResponse,
  SSEResponse,
  SSEWriter,
  WebSocketConnection,
} from './runtime/types.js';
import { jsonResponse, sseResponse } from './runtime/types.js';
import type {
  ElicitationAnsweredMessage,
  ElicitationWaitingMessage,
  ToolCallCancelledMessage,
  UnregisterResourceMessage,
  UnregisterToolMessage,
} from './types.js';
import { VERSION } from './version.js';

/** How long a tool call may run, not counting time spent waiting on the user. */
const TOOL_CALL_TIMEOUT_MS = 30_000;

/** How long a tool call may wait in total for the user to answer questions. */
const USER_ANSWER_TIMEOUT_MS = 5 * 60_000;

/**
 * Identifies a request of the AI app by everything that names the caller (its
 * query, MCP session and auth token) and its JSON-RPC ID, so only the caller
 * can cancel it.
 */
const hostCallKey = (
  caller: {
    queryId?: unknown;
    mcpSessionId?: string | null;
    authToken?: string;
  },
  id: unknown,
) =>
  id === undefined || id === null
    ? undefined
    : JSON.stringify([
        caller.queryId ?? null,
        caller.mcpSessionId ?? null,
        caller.authToken ?? null,
        id,
      ]);

const SessionNotSpecifiedErrorDetails =
  'Multiple sessions available. See `available_sessions` or call the `list_sessions` tool to discover available sessions and specify the session using `_meta.sessionId`.';

// ============================================
// Internal Types
// ============================================

interface AuthenticateMessage {
  type: 'authenticate';
  sessionId: string;
  authToken: string;
  origin: string;
  pageTitle?: string;
  sessionName?: string;
  userAgent?: string;
  timestamp: number;
}

interface RegisterToolMessage {
  type: 'register-tool';
  tool: {
    name: string;
    description: string;
    inputSchema?: z.core.JSONSchema.JSONSchema;
    outputSchema?: z.core.JSONSchema.JSONSchema;
    annotations?: ToolAnnotations;
    _meta?: Record<string, unknown>;
  };
}

interface RegisterResourceMessage {
  type: 'register-resource';
  resource: {
    uri: string;
    name: string;
    description?: string;
    mimeType?: string;
  };
}

interface ResourceReadMessage {
  type: 'resource-read';
  requestId: string;
  uri: string;
}

interface ResourceResponseMessage {
  type: 'resource-response';
  requestId: string;
  content?: string;
  blob?: string;
  mimeType: string;
  error?: string;
}

interface ActivityMessage {
  type: 'activity';
  timestamp: number;
}

interface ToolCallMessage {
  type: 'tool-call';
  requestId: string;
  toolName: string;
  toolInput?: Record<string, unknown>;
  queryId?: string;
}

interface ToolResponseMessage {
  type: 'tool-response';
  requestId: string;
  result: unknown;
}

type FrontendMessage =
  | AuthenticateMessage
  | RegisterToolMessage
  | UnregisterToolMessage
  | RegisterResourceMessage
  | UnregisterResourceMessage
  | ActivityMessage
  | ToolResponseMessage
  | ElicitationWaitingMessage
  | ElicitationAnsweredMessage
  | ResourceResponseMessage
  | QueryMessage
  | QueryCancelMessage;

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema?: z.core.JSONSchema.JSONSchema;
  outputSchema?: z.core.JSONSchema.JSONSchema;
  handler?: string;
  annotations?: ToolAnnotations;
  _meta?: Record<string, unknown>;
}

interface SessionData {
  ws: WebSocketConnection;
  authToken: string;
  origin: string;
  pageTitle?: string;
  sessionName?: string;
  userAgent?: string;
  connectedAt: number;
  lastActivity: number;
  tools: Map<string, ToolDefinition>;
  resources: Map<string, ResourceMetadata>;
}

/** A tool call forwarded to a page that hasn't answered yet. */
interface PendingToolCall {
  sessionId: string;
  /** Pauses the timeout while the page waits on the user. */
  waitOnUser(): void;
  /** Resumes the timeout once the user has answered. */
  userAnswered(): void;
  /** Answers the call with an error. */
  fail(error: string): void;
}

interface TrackedToolCall {
  tool: string;
  arguments: unknown;
  result: unknown;
}

type QueryState = 'active' | 'completed' | 'failed' | 'cancelled';

interface QueryTracking {
  sessionId: string;
  responseTool?: string;
  toolCalls: TrackedToolCall[];
  ws: WebSocketConnection;
  state: QueryState;
  tools?: ToolMetadata[];
  restrictTools?: boolean;
}

interface McpRequest {
  jsonrpc: string;
  id: string | number;
  method: string;
  params?: {
    name?: string;
    uri?: string;
    arguments?: Record<string, unknown>;
    _meta?: McpRequestMetaParams;
  };
}

interface McpResponse {
  jsonrpc: string;
  id: string | number;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

/**
 * MCP protocol session for Remote MCP (Streamable HTTP) connections.
 * Tracks Claude Desktop connections and enables server-initiated notifications.
 */
interface McpSession {
  /** Unique session identifier (returned in Mcp-Session-Id header) */
  id: string;
  /** Auth token associated with this MCP session */
  authToken?: string;
  /** Whether the client may show MCP App views. */
  showsMCPApps: boolean;
  /** Whether the client closed the session with `DELETE`. */
  closed?: boolean;
  /** When the session was created */
  createdAt: number;
  /** Last activity timestamp for idle timeout */
  lastActivity: number;
  /** SSE writer for pushing notifications (if GET stream is open) */
  sseWriter?: SSEWriter;
  /** Cleanup function to call when SSE stream closes */
  sseCleanup?: () => void;
}

// ============================================
// Helper Functions
// ============================================

/**
 * Base64-encodes binary data using only web-standard APIs.
 *
 * Encodes in chunks because `String.fromCharCode(...bytes)` overflows the call
 * stack on large inputs.
 */
function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';

  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }

  return btoa(binary);
}

/** Copies a JSON value with object keys sorted, keeping array order. */
const sortKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
  );
};

/** Copies a schema without its root `$schema`. */
const withoutDialect = (schema?: Record<string, unknown>) => {
  if (!schema) return schema;
  const { $schema: _, ...rest } = schema;
  return rest;
};

/**
 * Identifies a tool's input and output schemas, which tools with the same name
 * must share across sessions. The root `$schema` doesn't count, so a page on
 * an older `@mcp-web/core`, which leaves it out, can share a tool with a newer
 * page.
 */
const getSchemaKey = (tool: ToolDefinition): string =>
  JSON.stringify(
    sortKeys([
      withoutDialect(tool.inputSchema) ?? {},
      withoutDialect(tool.outputSchema) ?? null,
    ]),
  );

/**
 * Builds the query URL by appending the UUID to the agent URL.
 * If no protocol is specified, defaults to http://.
 */
const buildQueryUrl = (agentUrl: string, uuid: string): string => {
  // Add http:// if no protocol specified
  const urlWithProtocol = agentUrl.includes('://')
    ? agentUrl
    : `http://${agentUrl}`;
  const url = new URL(urlWithProtocol);

  if (url.pathname === '/' || url.pathname === '') {
    url.pathname = '/query';
  }

  if (url.pathname.endsWith('/')) {
    url.pathname = url.pathname.slice(0, -1);
  }

  url.pathname = `${url.pathname}/${uuid}`;

  return url.toString();
};

// ============================================
// MCPWebBridge Core Class
// ============================================

/**
 * Adds the view mark to the HTML of the `mcpApp` view. Only the copy served
 * to the host has it, so the public file can't offer tools to a site that
 * frames it.
 */
/** A session ID the bridge issues, with its suffix in the first group. */
const SESSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\..+)$/;

function markAsView(html: string): string {
  const mark = `<meta name="${MCP_APP_VIEW_META_NAME}">`;
  let end = html.match(/^\s*<!doctype[^>]*>/i)?.[0].length ?? 0;
  for (const tag of html.matchAll(/<!--[\s\S]*?-->|<head(?=[\s>])[^>]*>/gi)) {
    if (tag[0].startsWith('<!--')) continue;
    end = tag.index + tag[0].length;
    break;
  }
  // Without a <head> tag, the parser still puts the mark in the head.
  return html.slice(0, end) + mark + html.slice(end);
}

/** Options that depend on the runtime the bridge runs in. */
export interface MCPWebBridgeOptions {
  /**
   * Reads a static file of the web app, such as a built MCP App view, by its
   * path relative to the directory the app's static files are served from.
   * Resolves to `undefined` when the file doesn't exist. Required for
   * `mcpApp`.
   */
  readStaticFile?: (path: string) => Promise<string | undefined>;
}

/**
 * Core bridge server that connects web frontends to AI agents via MCP.
 *
 * MCPWebBridge manages WebSocket connections from frontends, routes tool calls,
 * handles queries, and exposes an HTTP API for MCP clients. It is runtime-agnostic
 * and delegates I/O operations to adapters.
 *
 * @example Using with Node.js adapter (recommended)
 * ```typescript
 * import { MCPWebBridgeNode } from '@mcp-web/bridge';
 *
 * const bridge = new MCPWebBridgeNode({
 *   name: 'My App Bridge',
 *   description: 'Bridge for my web application',
 * });
 * ```
 *
 * @example Using core class with custom adapter
 * ```typescript
 * import { MCPWebBridge } from '@mcp-web/bridge';
 *
 * const bridge = new MCPWebBridge(config);
 * const handlers = bridge.getHandlers();
 * // Wire handlers to your runtime's WebSocket/HTTP servers
 * ```
 */
export class MCPWebBridge {
  #sessions = new Map<string, SessionData>();
  #readStaticFile: MCPWebBridgeOptions['readStaticFile'];
  #queries = new Map<string, QueryTracking>();
  #config: MCPWebConfigOutput;
  #scheduler: Scheduler;

  // Session & Query limit tracking
  #tokenSessionIds = new Map<string, Set<string>>();
  #tokenQueryCounts = new Map<string, number>();
  #sessionTimeoutIntervalId?: string;

  // Message handlers for tool responses (keyed by requestId)
  #toolResponseHandlers = new Map<string, (data: string) => void>();
  // Tool calls waiting for a response (keyed by requestId)
  #pendingToolCalls = new Map<string, PendingToolCall>();
  // Message handlers for resource responses (keyed by requestId)
  #resourceResponseHandlers = new Map<string, (data: string) => void>();

  // MCP protocol sessions (Remote MCP / Streamable HTTP)
  #mcpSessions = new Map<string, McpSession>();

  /**
   * Suffixes of session IDs that tell whether the client may show MCP App
   * views. Session IDs are `<UUID><suffix>`.
   */
  static readonly #VIEWS_SUFFIX = '.views';
  static readonly #NO_VIEWS_SUFFIX = '.noviews';

  /**
   * Running `tools/call` requests, by the AI app's MCP session or auth token
   * and its request ID, so that `notifications/cancelled` can cancel them.
   */
  #hostToolCalls = new Map<string, AbortController>();
  #mcpSessionTimeoutIntervalId?: string;
  static readonly MCP_SESSION_IDLE_TIMEOUT_MS = 60 * 60 * 1000; // 1 hour

  // Resolved icon (data URI), populated asynchronously if icon is a URL
  #resolvedIcon: string | undefined;
  #iconReady: Promise<void>;

  /**
   * Creates a new MCPWebBridge instance.
   *
   * @param config - Bridge configuration options
   * @param scheduler - Schedules timeouts. Defaults to timers; tests pass their
   * own.
   * @param options - Options that depend on the runtime
   * @throws {Error} If configuration validation fails
   */
  constructor(
    config: MCPWebConfig,
    scheduler?: Scheduler,
    options: MCPWebBridgeOptions = {},
  ) {
    const parsedConfig = McpWebConfigSchema.safeParse(config);
    if (!parsedConfig.success) {
      throw new Error(
        `Invalid bridge server configuration: ${parsedConfig.error.message}`,
      );
    }

    this.#config = parsedConfig.data;
    this.#scheduler = scheduler ?? new TimerScheduler();
    this.#readStaticFile = options.readStaticFile;

    // Resolve icon: if it's a URL, fetch and convert to base64 data URI
    this.#iconReady = this.#resolveIcon();

    // Start session timeout checker if configured
    if (this.#config.sessionMaxDurationMs) {
      this.#startSessionTimeoutChecker();
    }

    // Start MCP session idle timeout checker
    this.#startMcpSessionTimeoutChecker();
  }

  /**
   * The validated bridge configuration.
   * @returns The complete configuration object with defaults applied
   */
  get config(): MCPWebConfigOutput {
    return this.#config;
  }

  /**
   * Returns handlers for wiring to runtime-specific I/O.
   *
   * Use these handlers to connect the bridge to your runtime's WebSocket
   * and HTTP servers. Pre-built adapters (Node, Bun, Cloudflare) handle
   * this automatically.
   *
   * @returns Object containing WebSocket and HTTP handlers
   */
  getHandlers(): BridgeHandlers {
    return {
      onWebSocketConnect: (sessionId, ws, url) =>
        this.#handleWebSocketConnect(sessionId, ws, url),
      onWebSocketMessage: (sessionId, ws, data) =>
        this.#handleWebSocketMessage(sessionId, ws, data),
      onWebSocketClose: (sessionId) => this.#handleWebSocketClose(sessionId),
      onHttpRequest: (req) => this.#handleHttpRequest(req),
    };
  }

  /**
   * Gracefully shuts down the bridge.
   *
   * Closes all WebSocket connections, cancels scheduled tasks, and clears
   * all internal state. Call this when shutting down your server.
   *
   * @returns Promise that resolves when shutdown is complete
   */
  async close(): Promise<void> {
    for (const call of [...this.#pendingToolCalls.values()]) {
      call.fail('The bridge shut down before the tool call finished');
    }

    // Stop session timeout checker
    if (this.#sessionTimeoutIntervalId) {
      this.#scheduler.cancelInterval(this.#sessionTimeoutIntervalId);
      this.#sessionTimeoutIntervalId = undefined;
    }

    // Stop MCP session timeout checker
    if (this.#mcpSessionTimeoutIntervalId) {
      this.#scheduler.cancelInterval(this.#mcpSessionTimeoutIntervalId);
      this.#mcpSessionTimeoutIntervalId = undefined;
    }

    // Close all WebSocket connections
    for (const session of this.#sessions.values()) {
      if (session.ws.readyState === 'OPEN') {
        session.ws.close(1000, 'Server shutting down');
      }
    }
    this.#sessions.clear();

    // Clean up MCP sessions (close SSE streams)
    for (const mcpSession of this.#mcpSessions.values()) {
      if (mcpSession.sseCleanup) {
        mcpSession.sseCleanup();
      }
    }
    this.#mcpSessions.clear();

    // Clear queries and tracking maps
    this.#queries.clear();
    this.#tokenSessionIds.clear();
    this.#tokenQueryCounts.clear();
    this.#toolResponseHandlers.clear();

    // Dispose scheduler
    this.#scheduler.dispose();
  }

  // ============================================
  // WebSocket Handlers
  // ============================================

  #handleWebSocketConnect(
    _sessionId: string,
    _ws: WebSocketConnection,
    url: URL,
  ): boolean {
    const session = url.searchParams.get('session');
    if (!session) {
      return false;
    }
    return true;
  }

  #handleWebSocketMessage(
    sessionId: string,
    ws: WebSocketConnection,
    data: string,
  ): void {
    try {
      const message = JSON.parse(data) as FrontendMessage;

      // Check if this is a tool response
      if (message.type === 'tool-response') {
        const handler = this.#toolResponseHandlers.get(
          (message as ToolResponseMessage).requestId,
        );
        if (handler) {
          handler(data);
          return;
        }
      }

      // Check if this is a resource response
      if (message.type === 'resource-response') {
        const handler = this.#resourceResponseHandlers.get(
          (message as ResourceResponseMessage).requestId,
        );
        if (handler) {
          handler(data);
          return;
        }
      }

      this.#handleFrontendMessage(sessionId, message, ws);
    } catch (error) {
      console.error('Invalid JSON message:', error);
      ws.close(1003, 'Invalid JSON');
    }
  }

  #handleWebSocketClose(sessionId: string): void {
    this.#cleanupSession(sessionId);
  }

  // ============================================
  // Frontend Message Handling
  // ============================================

  #handleFrontendMessage(
    sessionId: string,
    message: FrontendMessage,
    ws: WebSocketConnection,
  ): void {
    switch (message.type) {
      case 'authenticate':
        this.#handleAuthentication(sessionId, message, ws);
        break;
      case 'register-tool':
        this.#handleToolRegistration(sessionId, message);
        break;
      case 'unregister-tool':
        this.#handleToolUnregistration(sessionId, message);
        break;
      case 'register-resource':
        this.#handleResourceRegistration(sessionId, message);
        break;
      case 'unregister-resource':
        this.#handleResourceUnregistration(sessionId, message);
        break;
      case 'activity':
        this.#handleActivity(sessionId, message);
        break;
      case 'tool-response':
        // Handled by per-request listeners
        break;
      case 'elicitation-waiting':
        this.#getPendingToolCall(sessionId, message.requestId)?.waitOnUser();
        break;
      case 'elicitation-answered':
        this.#getPendingToolCall(sessionId, message.requestId)?.userAnswered();
        break;
      case 'resource-response':
        // Handled by per-request listeners
        break;
      case 'query':
        this.#handleQuery(sessionId, message, ws);
        break;
      case 'query_cancel':
        this.#handleQueryCancel(message);
        break;
      default:
        console.warn(
          `Unknown message type: ${(message as { type: string }).type}`,
        );
    }
  }

  #handleAuthentication(
    sessionId: string,
    message: AuthenticateMessage,
    ws: WebSocketConnection,
  ): void {
    const { authToken } = message;

    // Check session limit
    if (this.#config.maxSessionsPerToken) {
      const existingSessions = this.#tokenSessionIds.get(authToken);
      const currentCount = existingSessions?.size ?? 0;

      if (currentCount >= this.#config.maxSessionsPerToken) {
        if (this.#config.onSessionLimitExceeded === 'close_oldest') {
          this.#closeOldestSessionForToken(authToken);
        } else {
          ws.send(
            JSON.stringify({
              type: 'authentication-failed',
              error: 'Session limit exceeded',
              code: SessionLimitExceededErrorCode,
            }),
          );
          ws.close(1008, 'Session limit exceeded');
          return;
        }
      }
    }

    // Check for duplicate session name
    if (message.sessionName) {
      const existingSessionIds = this.#tokenSessionIds.get(authToken);
      if (existingSessionIds) {
        for (const existingId of existingSessionIds) {
          const existingSession = this.#sessions.get(existingId);
          if (existingSession?.sessionName === message.sessionName) {
            ws.send(
              JSON.stringify({
                type: 'authentication-failed',
                error: `Session name "${message.sessionName}" is already in use`,
                code: SessionNameAlreadyInUseErrorCode,
              }),
            );
            ws.close(1008, 'Session name already in use');
            return;
          }
        }
      }
    }

    const sessionData: SessionData = {
      ws,
      authToken: message.authToken,
      origin: message.origin,
      pageTitle: message.pageTitle,
      sessionName: message.sessionName,
      userAgent: message.userAgent,
      connectedAt: Date.now(),
      lastActivity: Date.now(),
      tools: new Map(),
      resources: new Map(),
    };

    this.#sessions.set(sessionId, sessionData);

    // Track session for this token
    const sessionIds = this.#tokenSessionIds.get(authToken) ?? new Set();
    sessionIds.add(sessionId);
    this.#tokenSessionIds.set(authToken, sessionIds);

    // A new session changes the listings even before it registers anything.
    this.#notifyListChanged(authToken, 'tools');
    this.#notifyListChanged(authToken, 'resources');

    ws.send(
      JSON.stringify({
        type: 'authenticated',
        sessionId,
        success: true,
      }),
    );
  }

  #handleToolRegistration(
    sessionId: string,
    message: RegisterToolMessage,
  ): void {
    const session = this.#sessions.get(sessionId);
    if (!session) {
      console.warn(`Tool registration for unknown session: ${sessionId}`);
      return;
    }

    const toolName = message.tool.name;
    const newSchema = getSchemaKey(message.tool);

    if (toolName === MCP_APP_TOOL_NAME && getMCPAppPage(this.#config.mcpApp)) {
      session.ws.send(
        JSON.stringify({
          type: 'tool-registration-error',
          toolName,
          error: ToolNameReservedErrorCode,
          message: `The bridge offers '${toolName}' itself, because \`mcpApp\` is set. Rename the tool.`,
        }),
      );
      return;
    }

    // Check sibling sessions (same auth token) for schema conflicts
    const siblingSessionIds = this.#tokenSessionIds.get(session.authToken);
    if (siblingSessionIds) {
      for (const siblingId of siblingSessionIds) {
        if (siblingId === sessionId) continue;
        const sibling = this.#sessions.get(siblingId);
        if (!sibling) continue;
        const existingTool = sibling.tools.get(toolName);
        if (existingTool) {
          const existingSchema = getSchemaKey(existingTool);
          if (existingSchema !== newSchema) {
            console.warn(
              `Tool schema conflict: '${toolName}' registered by session ${siblingId} has a different schema. Rejecting registration from session ${sessionId}.`,
            );
            // The frontend drops a rejected tool, so an earlier registration
            // of it in this session no longer has a handler.
            if (session.tools.delete(toolName)) {
              this.#notifyListChanged(session.authToken, 'tools');
            }
            session.ws.send(
              JSON.stringify({
                type: 'tool-registration-error',
                toolName,
                error: ToolSchemaConflictErrorCode,
                message: `Tool '${toolName}' is already registered by another session with a different schema. Tools with the same name must have identical schemas across sessions.`,
              }),
            );
            return;
          }
        }
      }
    }

    console.log('registering tool for session', sessionId, message);
    session.tools.set(message.tool.name, message.tool);

    // Notify connected MCP clients (Claude Desktop) about tool changes
    this.#notifyListChanged(session.authToken, 'tools');
  }

  #handleToolUnregistration(
    sessionId: string,
    message: UnregisterToolMessage,
  ): void {
    const session = this.#sessions.get(sessionId);
    if (!session?.tools.delete(message.toolName)) return;

    this.#notifyListChanged(session.authToken, 'tools');
  }

  #handleResourceRegistration(
    sessionId: string,
    message: RegisterResourceMessage,
  ): void {
    const session = this.#sessions.get(sessionId);
    if (!session) {
      console.warn(`Resource registration for unknown session: ${sessionId}`);
      return;
    }

    if (
      message.resource.uri === MCP_APP_RESOURCE_URI &&
      getMCPAppPage(this.#config.mcpApp)
    ) {
      console.warn(
        `Ignoring resource ${MCP_APP_RESOURCE_URI} of session ${sessionId}: the bridge serves it itself, because \`mcpApp\` is set.`,
      );
      return;
    }

    console.log('registering resource for session', sessionId, message);
    session.resources.set(message.resource.uri, message.resource);
    this.#notifyListChanged(session.authToken, 'resources');
  }

  #handleResourceUnregistration(
    sessionId: string,
    message: UnregisterResourceMessage,
  ): void {
    const session = this.#sessions.get(sessionId);
    if (!session?.resources.delete(message.uri)) return;

    this.#notifyListChanged(session.authToken, 'resources');
  }

  #handleActivity(sessionId: string, message: ActivityMessage): void {
    const session = this.#sessions.get(sessionId);
    if (session) {
      session.lastActivity = message.timestamp;
    }
  }

  async #handleQueryCancel(message: QueryCancelMessage): Promise<void> {
    const cancelMessage = QueryCancelMessageSchema.parse(message);
    const { uuid } = cancelMessage;
    const query = this.#queries.get(uuid);

    if (!query) {
      console.warn(`Cancel requested for unknown query: ${uuid}`);
      return;
    }

    query.state = 'cancelled';

    if (this.#config.agentUrl) {
      try {
        await fetch(buildQueryUrl(this.#config.agentUrl, uuid), {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
        });
      } catch (error) {
        console.debug(
          `Failed to notify agent of query deletion (optional): ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    this.#decrementQueryCountForQuery(query);
    this.#queries.delete(uuid);
  }

  async #handleQuery(
    sessionId: string,
    message: QueryMessage,
    ws: WebSocketConnection,
  ): Promise<void> {
    const { uuid, responseTool, tools, restrictTools } = message;

    if (!this.#config.agentUrl) {
      ws.send(
        JSON.stringify(
          QueryFailureMessageSchema.parse({
            uuid,
            error: 'Missing Agent URL',
          }),
        ),
      );
      return;
    }

    const session = this.#sessions.get(sessionId);
    if (!session) {
      ws.send(
        JSON.stringify(
          QueryFailureMessageSchema.parse({
            uuid,
            error: 'Session not found',
          }),
        ),
      );
      return;
    }

    // Check query limit
    if (this.#config.maxInFlightQueriesPerToken) {
      const currentQueries = this.#tokenQueryCounts.get(session.authToken) ?? 0;

      if (currentQueries >= this.#config.maxInFlightQueriesPerToken) {
        ws.send(
          JSON.stringify(
            QueryFailureMessageSchema.parse({
              uuid,
              error:
                'Query limit exceeded. Wait for existing queries to complete.',
              code: QueryLimitExceededErrorCode,
            }),
          ),
        );
        return;
      }
    }

    // Increment query count
    this.#tokenQueryCounts.set(
      session.authToken,
      (this.#tokenQueryCounts.get(session.authToken) ?? 0) + 1,
    );

    try {
      this.#queries.set(uuid, {
        sessionId,
        responseTool: responseTool?.name,
        toolCalls: [],
        ws,
        state: 'active',
        tools,
        restrictTools,
      });

      const response = await fetch(buildQueryUrl(this.#config.agentUrl, uuid), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(this.#config.authToken && {
            Authorization: `Bearer ${this.#config.authToken}`,
          }),
        },
        body: JSON.stringify(QueryMessageSchema.parse(message)),
      });

      if (!response.ok) {
        throw new Error(
          `Agent responded with ${response.status}: ${response.statusText}`,
        );
      }

      ws.send(JSON.stringify(QueryAcceptedMessageSchema.parse({ uuid })));
    } catch (error) {
      console.error(`Error forwarding query ${uuid}:`, error);
      this.#queries.delete(uuid);
      this.#decrementQueryCount(session.authToken);
      ws.send(
        JSON.stringify(
          QueryFailureMessageSchema.parse({
            uuid,
            error: `${error instanceof Error ? error.message : String(error)}`,
          }),
        ),
      );
    }
  }

  // ============================================
  // HTTP Request Handling
  // ============================================

  async #handleHttpRequest(
    req: HttpRequest,
  ): Promise<HttpResponse | SSEResponse> {
    const startTime = Date.now();

    // Debug logging helper
    const debug = (message: string, data?: unknown) => {
      if (this.#config.debug) {
        if (data !== undefined) {
          console.log(`[MCP Debug] ${message}`, data);
        } else {
          console.log(`[MCP Debug] ${message}`);
        }
      }
    };

    debug(`→ ${req.method} ${req.url}`);
    debug(`  Headers:`, {
      accept: req.headers.get('accept'),
      contentType: req.headers.get('content-type'),
      authorization: req.headers.get('authorization')
        ? '[PRESENT]'
        : '[ABSENT]',
      mcpSessionId: req.headers.get('mcp-session-id'),
    });

    // Handle CORS preflight
    if (req.method === 'OPTIONS') {
      debug(`← 200 (CORS preflight)`);
      return jsonResponse(200, '');
    }

    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    // Route query endpoints
    const queryProgressMatch = pathname.match(/^\/query\/([^/]+)\/progress$/);
    const queryCompleteMatch = pathname.match(/^\/query\/([^/]+)\/complete$/);
    const queryFailMatch = pathname.match(/^\/query\/([^/]+)\/fail$/);
    const queryCancelMatch = pathname.match(/^\/query\/([^/]+)\/cancel$/);

    if (req.method === 'POST' && queryProgressMatch) {
      return this.#handleQueryProgressEndpoint(queryProgressMatch[1], req);
    }

    if (req.method === 'PUT' && queryCompleteMatch) {
      return this.#handleQueryCompleteEndpoint(queryCompleteMatch[1], req);
    }

    if (req.method === 'PUT' && queryFailMatch) {
      return this.#handleQueryFailEndpoint(queryFailMatch[1], req);
    }

    if (req.method === 'PUT' && queryCancelMatch) {
      return this.#handleQueryCancelEndpoint(queryCancelMatch[1], req);
    }

    // Handle MCP session deletion (client closing session)
    if (req.method === 'DELETE') {
      const mcpSessionId = req.headers.get('mcp-session-id');
      if (mcpSessionId) {
        debug(`  Processing DELETE for session ${mcpSessionId}`);
        const response = this.#handleMcpSessionDelete(mcpSessionId);
        debug(
          `← ${response.status} (session delete) [${Date.now() - startTime}ms]`,
        );
        return response;
      }
      debug(`← 400 (missing Mcp-Session-Id) [${Date.now() - startTime}ms]`);
      return jsonResponse(400, { error: 'Mcp-Session-Id header required' });
    }

    // Handle GET requests for SSE stream (Remote MCP server-initiated messages)
    if (req.method === 'GET') {
      // MCP clients look here for sign-in (OAuth) details. The bridge has no
      // sign-in, so answering with server info would send them into one.
      if (pathname.startsWith('/.well-known/')) {
        debug(`← 404 (${pathname}) [${Date.now() - startTime}ms]`);
        return jsonResponse(404, { error: 'Not found' });
      }

      const acceptsSSE = req.headers
        .get('accept')
        ?.includes('text/event-stream');
      if (acceptsSSE) {
        const mcpSessionId = req.headers.get('mcp-session-id');
        // Notifications follow browser tabs, which need the token, so a
        // forgotten session is rebuilt here only from a request with one.
        const mcpSession = mcpSessionId
          ? this.#resumeMcpSession(mcpSessionId, readAuthToken(req), false)
          : undefined;
        // Token-free sessions get no notifications, so they get no stream
        // either.
        if (mcpSession && !mcpSession.authToken) {
          debug(`← 405 (no SSE without a token) [${Date.now() - startTime}ms]`);
          return jsonResponse(405, { error: 'Method not allowed' });
        }
        debug(`  Opening SSE stream`);
        return this.#handleSSEStream(mcpSessionId, mcpSession);
      }

      // Plain GET returns server info (no auth required)
      debug(`← 200 (server info) [${Date.now() - startTime}ms]`);
      const icon = await this.#getIcon();
      return jsonResponse(200, {
        name: this.#config.name,
        description: this.#config.description,
        version: VERSION,
        ...(icon && { icon, icons: [{ src: icon }] }),
      });
    }

    // Handle MCP JSON-RPC requests
    if (req.method === 'POST') {
      debug(`  Processing MCP request`);
      const response = await this.#handleMCPRequest(req);
      debug(`← ${response.status} [${Date.now() - startTime}ms]`);
      return response;
    }

    debug(`← 404 (not found) [${Date.now() - startTime}ms]`);
    return jsonResponse(404, { error: 'Not Found' });
  }

  async #handleQueryProgressEndpoint(
    uuid: string,
    req: HttpRequest,
  ): Promise<HttpResponse> {
    try {
      const body = await req.text();
      const message = JSON.parse(body);
      const progressMessage = QueryProgressMessageSchema.parse({
        uuid,
        ...message,
      });

      const query = this.#queries.get(uuid);
      if (!query) {
        return jsonResponse(404, { error: QueryNotFoundErrorCode });
      }

      if (query.ws.readyState === 'OPEN') {
        query.ws.send(JSON.stringify(progressMessage));
      }

      return jsonResponse(200, { success: true });
    } catch (error) {
      console.error('Error handling query progress:', error);
      return jsonResponse(400, { error: 'Invalid request body' });
    }
  }

  async #handleQueryCompleteEndpoint(
    uuid: string,
    req: HttpRequest,
  ): Promise<HttpResponse> {
    try {
      const body = await req.text();
      const message = JSON.parse(body);
      const completeMessage = QueryCompleteClientMessageSchema.parse({
        uuid,
        ...message,
      });

      const query = this.#queries.get(uuid);
      if (!query) {
        return jsonResponse(404, { error: QueryNotFoundErrorCode });
      }

      if (query.responseTool) {
        const errorMessage = QueryFailureMessageSchema.parse({
          uuid,
          error: `Query specified responseTool '${query.responseTool}' but agent called queryComplete() instead`,
        });

        if (query.ws.readyState === 'OPEN') {
          query.ws.send(JSON.stringify(errorMessage));
        }

        this.#decrementQueryCountForQuery(query);
        this.#queries.delete(uuid);
        return jsonResponse(400, { error: errorMessage.error });
      }

      query.state = 'completed';

      const bridgeMessage = QueryCompleteBridgeMessageSchema.parse({
        uuid,
        message: completeMessage.message,
        toolCalls: query.toolCalls,
      });

      if (query.ws.readyState === 'OPEN') {
        query.ws.send(JSON.stringify(bridgeMessage));
      }

      this.#decrementQueryCountForQuery(query);
      this.#queries.delete(uuid);
      return jsonResponse(200, { success: true });
    } catch (error) {
      console.error('Error handling query complete:', error);
      return jsonResponse(400, { error: 'Invalid request body' });
    }
  }

  async #handleQueryFailEndpoint(
    uuid: string,
    req: HttpRequest,
  ): Promise<HttpResponse> {
    try {
      const body = await req.text();
      const message = JSON.parse(body);
      const failureMessage = QueryFailureMessageSchema.parse({
        uuid,
        ...message,
      });

      const query = this.#queries.get(uuid);
      if (!query) {
        return jsonResponse(404, { error: QueryNotFoundErrorCode });
      }

      query.state = 'failed';

      if (query.ws.readyState === 'OPEN') {
        query.ws.send(JSON.stringify(failureMessage));
      }

      this.#decrementQueryCountForQuery(query);
      this.#queries.delete(uuid);
      return jsonResponse(200, { success: true });
    } catch (error) {
      console.error('Error handling query fail:', error);
      return jsonResponse(400, { error: 'Invalid request body' });
    }
  }

  async #handleQueryCancelEndpoint(
    uuid: string,
    req: HttpRequest,
  ): Promise<HttpResponse> {
    try {
      const query = this.#queries.get(uuid);
      if (!query) {
        return jsonResponse(404, { error: QueryNotFoundErrorCode });
      }

      query.state = 'cancelled';

      const body = await req.text();
      const cancellationMessage = QueryCancelMessageSchema.parse({
        uuid,
        reason: body ? JSON.parse(body).reason : undefined,
      });

      if (query.ws.readyState === 'OPEN') {
        query.ws.send(JSON.stringify(cancellationMessage));
      }

      this.#decrementQueryCountForQuery(query);
      this.#queries.delete(uuid);
      return jsonResponse(200, { success: true });
    } catch (error) {
      console.error('Error handling query cancel:', error);
      return jsonResponse(400, { error: 'Invalid request body' });
    }
  }

  // ============================================
  // MCP JSON-RPC Handling
  // ============================================

  async #handleMCPRequest(req: HttpRequest): Promise<HttpResponse> {
    let requestId: string | number = 0;
    try {
      const body = await req.text();
      const mcpRequest: McpRequest = JSON.parse(body);
      requestId = mcpRequest.id;

      // Debug logging
      if (this.#config.debug) {
        console.log(
          `[MCP Debug]   Method: ${mcpRequest.method}, ID: ${mcpRequest.id}`,
        );
        if (mcpRequest.params && Object.keys(mcpRequest.params).length > 0) {
          console.log(
            `[MCP Debug]   Params:`,
            JSON.stringify(mcpRequest.params).substring(0, 200),
          );
        }
      }

      const authToken = readAuthToken(req);
      const mcpSessionId = req.headers.get('mcp-session-id');
      const queryId = mcpRequest.params?._meta?.queryId;
      const hasMCPApp = !!getMCPAppPage(this.#config.mcpApp);

      // Handle initialize separately - it creates an MCP session
      if (mcpRequest.method === 'initialize') {
        const showsMCPApps = clientShowsMCPApps(
          (mcpRequest.params as { capabilities?: unknown } | undefined)
            ?.capabilities,
        );
        // Without a token, AI can't reach browser tabs, but can still open
        // the app in the chat. Clients that check a server before adding it,
        // such as Claude, declare no capabilities, so the token can't depend
        // on them.
        if (!authToken && !hasMCPApp) {
          if (this.#config.debug) {
            console.log(`[MCP Debug]   Error: Missing authentication token`);
          }
          return this.#mcpErrorResponse(
            mcpRequest.id,
            -32600,
            MissingAuthenticationErrorCode,
          );
        }
        const { result, sessionId } = await this.#handleInitialize(
          authToken,
          showsMCPApps,
        );
        if (this.#config.debug) {
          console.log(`[MCP Debug]   Created MCP session: ${sessionId}`);
        }
        return this.#mcpSuccessResponseWithHeaders(mcpRequest.id, result, {
          'Mcp-Session-Id': sessionId,
        });
      }

      // Handle initialized notification (no response needed per spec, but we accept it)
      if (mcpRequest.method === 'notifications/initialized') {
        // Update MCP session activity
        if (mcpSessionId) {
          const mcpSession = this.#mcpSessions.get(mcpSessionId);
          if (mcpSession) {
            mcpSession.lastActivity = Date.now();
          }
        }
        return jsonResponse(202, '');
      }

      if (mcpRequest.method === 'notifications/cancelled') {
        const id = (mcpRequest.params as { requestId?: string | number })
          ?.requestId;
        const key = hostCallKey({ queryId, mcpSessionId, authToken }, id);
        if (key) this.#hostToolCalls.get(key)?.abort();
        return jsonResponse(202, '');
      }

      const mcpSession = mcpSessionId
        ? this.#resumeMcpSession(mcpSessionId, authToken, hasMCPApp)
        : undefined;
      if (mcpSession) mcpSession.lastActivity = Date.now();

      // A query can only use the tools of its browser session. Anyone else
      // who calls `open_app` or reads its view gets them, even if the tool
      // isn't listed for them. They need no MCP session, so they work for an
      // unknown one too.
      if (!queryId) {
        const mcpAppResponse = await this.#handleMCPAppRequest(mcpRequest);
        if (mcpAppResponse) return mcpAppResponse;
      }

      if (mcpSessionId && !mcpSession) {
        return jsonResponse(404, { error: 'MCP session not found' });
      }
      // The stdio client sends whether its host shows views with each
      // request. Older ones don't, and get the view.
      const offersMCPApp =
        hasMCPApp &&
        (mcpSession?.showsMCPApps ??
          mcpRequest.params?._meta?.showsMCPApps ??
          true);

      const sessions = new Map<string, SessionData>();

      if (queryId) {
        const query = this.#queries.get(queryId);
        if (!query) {
          return this.#mcpErrorResponse(
            mcpRequest.id,
            -32600,
            QueryNotFoundErrorCode,
          );
        }
        if (query.state !== 'active') {
          return this.#mcpErrorResponse(
            mcpRequest.id,
            -32600,
            QueryNotActiveErrorCode,
          );
        }
        const session = this.#sessions.get(query.sessionId);
        if (!session) {
          return this.#mcpErrorResponse(
            mcpRequest.id,
            -32600,
            InvalidSessionErrorCode,
          );
        }
        sessions.set(query.sessionId, session);
      } else if (authToken) {
        for (const [sessionId, session] of this.#sessions.entries()) {
          if (session.authToken === authToken) {
            sessions.set(sessionId, session);
          }
        }
      } else if (!hasMCPApp) {
        return this.#mcpErrorResponse(
          mcpRequest.id,
          -32600,
          MissingAuthenticationErrorCode,
        );
      }

      if (sessions.size === 0) {
        // No browser sessions connected — return synthetic fallback responses
        // instead of an error. This is critical because Claude Desktop disables
        // servers that return errors for tools/list (the toggle stays off).
        // By returning at least one tool, we keep the server enabled and give
        // the AI a way to check connection status.
        return this.#handleNoSessionsFallback(
          mcpRequest,
          !!authToken,
          offersMCPApp,
        );
      }

      let result: unknown;
      switch (mcpRequest.method) {
        case 'tools/list':
          result = await this.#handleToolsList(sessions, mcpRequest.params);
          break;
        case 'tools/call': {
          const key = hostCallKey(
            { queryId, mcpSessionId, authToken },
            mcpRequest.id,
          );
          const host = new AbortController();
          if (key) this.#hostToolCalls.set(key, host);
          try {
            const { result: toolResult, outputSchema } =
              await this.#handleToolCall(
                sessions,
                mcpRequest.params,
                host.signal,
              );
            result = toCallToolResult(toolResult, outputSchema);
          } finally {
            if (key && this.#hostToolCalls.get(key) === host) {
              this.#hostToolCalls.delete(key);
            }
          }
          break;
        }
        case 'resources/list':
          result = await this.#handleResourcesList(sessions, mcpRequest.params);
          break;
        case 'resources/read':
          result = await this.#handleResourceRead(sessions, mcpRequest.params);
          break;
        case 'prompts/list':
          result = await this.#handlePromptsList(sessions, mcpRequest.params);
          break;
        default:
          return this.#mcpErrorResponse(
            mcpRequest.id,
            -32601,
            UnknownMethodErrorCode,
          );
      }

      // Check for fatal errors
      if (
        result &&
        typeof result === 'object' &&
        'error_is_fatal' in result &&
        result.error_is_fatal === true
      ) {
        const fatalError = result as FatalError;
        return this.#mcpErrorResponse(
          mcpRequest.id,
          -32602,
          fatalError.error_message,
          fatalError,
        );
      }

      return this.#mcpSuccessResponse(
        mcpRequest.id,
        queryId || !offersMCPApp
          ? result
          : this.#withMCPApp(mcpRequest.method, result),
      );
    } catch (error) {
      console.error('MCP request error:', error);
      return this.#mcpErrorResponse(requestId, -32603, InternalErrorCode);
    }
  }

  #mcpSuccessResponse(id: string | number, result: unknown): HttpResponse {
    const response: McpResponse = {
      jsonrpc: '2.0',
      id,
      result,
    };
    return jsonResponse(200, response);
  }

  #mcpSuccessResponseWithHeaders(
    id: string | number,
    result: unknown,
    headers: Record<string, string>,
  ): HttpResponse {
    const response: McpResponse = {
      jsonrpc: '2.0',
      id,
      result,
    };
    return {
      status: 200,
      headers: {
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(response),
    };
  }

  #mcpErrorResponse(
    id: string | number,
    code: number,
    message: string,
    data?: unknown,
  ): HttpResponse {
    const response: McpResponse = {
      jsonrpc: '2.0',
      id,
      error: { code, message, data },
    };
    return jsonResponse(200, response);
  }

  /**
   * Returns synthetic fallback responses when no browser sessions are connected.
   *
   * Claude Desktop disables MCP servers that return errors for tools/list or
   * that return zero tools. By returning a synthetic `get_connection_status` tool
   * and `status://connection` resource, we keep the server toggle enabled and
   * give the AI a way to understand why no real tools are available.
   *
   * This applies to both Remote MCP (Streamable HTTP) and STDIO transport
   * (the client has its own equivalent fallback for the STDIO path).
   */
  #handleNoSessionsFallback(
    mcpRequest: McpRequest,
    hasToken: boolean,
    offersMCPApp: boolean,
  ): HttpResponse {
    const { name } = this.#config;
    let result: unknown;
    // Without a token, opening the app in a browser can't help, because AI
    // would still not reach it.
    const noTokenFact = `This connection has no auth token, so it can't reach ${name} in the user's browser.`;
    const addToken = `the user can add the app's auth token to the server URL as \`?token=…\``;
    const noToken = offersMCPApp
      ? `${noTokenFact} Open the app in the chat with \`${MCP_APP_TOOL_NAME}\` instead.`
      : `${noTokenFact} To reach it, ${addToken}.`;
    // A copy opened in the chat counts as a browser session only when it
    // connects to the bridge.
    const chatCopyNote =
      offersMCPApp && !this.#config.disableAppTools
        ? ` Or open the app in the chat with \`${MCP_APP_TOOL_NAME}\`. A copy opened in the chat isn't a browser session, so it doesn't show up here: its tools come from the open app itself.`
        : offersMCPApp
          ? ` Or open the app in the chat with \`${MCP_APP_TOOL_NAME}\`.`
          : '';

    switch (mcpRequest.method) {
      case 'tools/list':
        result = {
          tools: [
            {
              name: 'get_connection_status',
              description: hasToken
                ? `Returns whether ${name} is open in the user's browser and connected to this server.${offersMCPApp && !this.#config.disableAppTools ? ` A copy opened in the chat with \`${MCP_APP_TOOL_NAME}\` doesn't count.` : ''}`
                : `Returns whether this connection can reach ${name} in the user's browser. ${noTokenFact}`,
              annotations: {
                title: 'Get connection status',
                readOnlyHint: true,
                destructiveHint: false,
                idempotentHint: true,
                openWorldHint: false,
              },
              inputSchema: {
                type: 'object',
                properties: {},
                required: [],
              },
            },
          ],
        };
        break;

      case 'tools/call': {
        const toolName = mcpRequest.params?.name;

        if (toolName === 'get_connection_status') {
          result = {
            content: [
              {
                type: 'text',
                text: hasToken
                  ? `No browser sessions are currently connected to this MCP-Web server. Ask the user to open the web app in their browser, or to switch back to it if it is already open, since pages can disconnect after a while without use. Once connected, tools from the web app will become available automatically.${chatCopyNote}`
                  : offersMCPApp
                    ? `${noToken} To also control the app in their browser, ${addToken}.`
                    : noToken,
              },
            ],
          };
        } else {
          result = {
            content: [
              {
                type: 'text',
                text: hasToken
                  ? 'No browser sessions connected. Ask the user to open the web app in a browser, or to switch back to it if it is already open.'
                  : noToken,
              },
            ],
            isError: true,
          };
        }
        break;
      }

      case 'resources/list':
        result = {
          resources: [
            {
              uri: 'status://connection',
              name: 'Connection Status',
              description: hasToken
                ? 'No browser sessions connected. Open the web app in a browser to enable tools.'
                : noTokenFact,
              mimeType: 'text/plain',
            },
          ],
        };
        break;

      case 'resources/read': {
        const uri = mcpRequest.params?.uri;

        if (uri === 'status://connection') {
          result = {
            contents: [
              {
                uri: 'status://connection',
                mimeType: 'text/plain',
                text: hasToken
                  ? 'No browser sessions are currently connected. Please open the web app in a browser to enable tools and resources.'
                  : noToken,
              },
            ],
          };
        } else {
          return this.#mcpErrorResponse(
            mcpRequest.id,
            -32600,
            NoSessionsFoundErrorCode,
          );
        }
        break;
      }

      case 'prompts/list':
        result = { prompts: [] };
        break;

      default:
        // For any other method, still return the original error
        return this.#mcpErrorResponse(
          mcpRequest.id,
          -32600,
          NoSessionsFoundErrorCode,
        );
    }

    return this.#mcpSuccessResponse(
      mcpRequest.id,
      offersMCPApp ? this.#withMCPApp(mcpRequest.method, result) : result,
    );
  }

  /**
   * Answers calls of the `open_app` tool and reads of its view, which work
   * without a browser session. Returns `undefined` for other requests.
   */
  async #handleMCPAppRequest(
    mcpRequest: McpRequest,
  ): Promise<HttpResponse | undefined> {
    const page = getMCPAppPage(this.#config.mcpApp);
    if (!page) return undefined;

    if (
      mcpRequest.method === 'tools/call' &&
      mcpRequest.params?.name === MCP_APP_TOOL_NAME
    ) {
      // The host loads the view after this reply, so whether it loads is
      // unknown here.
      const loading = `The chat shows ${this.#config.name} once it loads. You can't tell whether it loaded, so don't tell the user it's open.`;
      return this.#mcpSuccessResponse(mcpRequest.id, {
        content: [
          {
            type: 'text',
            text: this.#config.disableAppTools
              ? `${loading} Once it has loaded and connected, its tools come through this server.`
              : `${loading} Its tools come from the app, not from this server, and may reach you only with the user's next message. If the user asked for more than opening the app and its tools aren't among yours yet, don't wait for them: tell the user you'll continue once they reply, such as with "go ahead". Otherwise, don't ask them to reply.`,
          },
        ],
      });
    }

    if (
      mcpRequest.method === 'resources/read' &&
      mcpRequest.params?.uri === MCP_APP_RESOURCE_URI
    ) {
      const path = getMCPAppViewPath(page);
      const html = await this.#readStaticFile?.(path);
      const { mcpApp } = this.#config;
      const csp = typeof mcpApp === 'object' ? mcpApp.csp : undefined;
      if (html === undefined) {
        return this.#mcpErrorResponse(
          mcpRequest.id,
          -32002,
          `The MCP App view ${path} was not found. Build it with the Vite config from defineMCPAppsConfig() of @mcp-web/app, which builds the pages that \`mcpApp\` names when it's written inline in the config.`,
        );
      }
      return this.#mcpSuccessResponse(mcpRequest.id, {
        contents: [
          {
            uri: MCP_APP_RESOURCE_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: markAsView(html),
            ...(csp && { _meta: { ui: { csp } } }),
          },
        ],
      });
    }

    return undefined;
  }

  /** Server instructions that MCP clients pass to the AI. */
  #getInstructions(offersMCPApp: boolean): string | undefined {
    if (
      !offersMCPApp ||
      this.#config.disableAppTools ||
      !getMCPAppPage(this.#config.mcpApp)
    ) {
      return undefined;
    }
    const { name } = this.#config;
    return `After you open ${name} in the chat with \`${MCP_APP_TOOL_NAME}\`, the open app offers its own tools to you directly. Use those tools for requests about ${name}: they control the copy in the chat. \`get_connection_status\` only covers ${name} in the user's browser, not the copy in the chat.`;
  }

  /** Adds the `open_app` tool and its view to tool and resource lists. */
  #withMCPApp(method: string, result: unknown): unknown {
    if (!getMCPAppPage(this.#config.mcpApp)) return result;
    if (!result || typeof result !== 'object') return result;
    const { name, description } = this.#config;

    const { tools } = result as { tools?: unknown };
    if (method === 'tools/list' && Array.isArray(tools)) {
      const openApp: Tool = {
        name: MCP_APP_TOOL_NAME,
        description: `Use this when the user wants to see or work with ${name} in the chat. Opens a new copy of ${name} that starts fresh, doesn't share its state with ${name} in the user's browser, and ${this.#config.disableAppTools ? `connects to this server like ${name} in the user's browser` : 'offers its own tools'}. ${description}`,
        inputSchema: { type: 'object', properties: {}, required: [] },
        annotations: {
          title: `Open ${name}`,
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
        _meta: { ui: { resourceUri: MCP_APP_RESOURCE_URI } },
      };
      return { ...result, tools: [...tools, openApp] };
    }

    const { resources } = result as { resources?: unknown };
    if (method === 'resources/list' && Array.isArray(resources)) {
      const view: Resource = {
        uri: MCP_APP_RESOURCE_URI,
        name,
        description: `${name} as an MCP App`,
        mimeType: RESOURCE_MIME_TYPE,
      };
      return { ...result, resources: [...resources, view] };
    }

    return result;
  }

  // ============================================
  // MCP Method Handlers
  // ============================================

  /**
   * Resolves the icon config value to a data URI.
   * If icon is already a data URI, uses it directly.
   * If icon is an HTTP(S) URL, fetches it and converts to a base64 data URI.
   * Fails gracefully — icon is simply omitted if resolution fails.
   */
  async #resolveIcon(): Promise<void> {
    const icon = this.#config.icon;
    if (!icon) return;

    // Already a data URI — use as-is
    if (icon.startsWith('data:')) {
      this.#resolvedIcon = icon;
      return;
    }

    // HTTP(S) URL — fetch and convert
    if (icon.startsWith('http://') || icon.startsWith('https://')) {
      try {
        const response = await fetch(icon);
        if (!response.ok) {
          console.warn(
            `[MCPWebBridge] Failed to fetch icon from ${icon}: HTTP ${response.status}`,
          );
          return;
        }

        const contentType = response.headers.get('content-type') || 'image/png';
        const buffer = await response.arrayBuffer();
        this.#resolvedIcon = `data:${contentType};base64,${toBase64(buffer)}`;
      } catch (error) {
        console.warn(
          `[MCPWebBridge] Failed to fetch icon from ${icon}:`,
          error instanceof Error ? error.message : error,
        );
      }
      return;
    }

    // Unrecognized format — use as-is (could be a relative URL)
    this.#resolvedIcon = icon;
  }

  /**
   * Returns the resolved icon data URI, waiting for resolution if needed.
   */
  async #getIcon(): Promise<string | undefined> {
    await this.#iconReady;
    return this.#resolvedIcon;
  }

  /**
   * Handles MCP initialize request and creates a new MCP session.
   * Returns the initialize result along with a session ID for the Mcp-Session-Id header.
   */
  async #handleInitialize(
    authToken: string | undefined,
    showsMCPApps: boolean,
  ): Promise<{ result: unknown; sessionId: string }> {
    const suffix = showsMCPApps
      ? MCPWebBridge.#VIEWS_SUFFIX
      : MCPWebBridge.#NO_VIEWS_SUFFIX;
    const sessionId = `${crypto.randomUUID()}${suffix}`;
    this.#addMcpSession(sessionId, authToken, showsMCPApps);

    const icon = await this.#getIcon();
    const instructions = this.#getInstructions(showsMCPApps);
    const result = {
      protocolVersion: '2024-11-05',
      capabilities: {
        // List changes follow browser tabs, which need the token.
        tools: { listChanged: !!authToken },
        resources: { listChanged: !!authToken },
        prompts: {},
      },
      serverInfo: {
        name: this.#config.name,
        description: this.#config.description,
        version: VERSION,
        ...(icon && { icon, icons: [{ src: icon }] }),
      },
      ...(instructions && { instructions }),
    };

    return { result, sessionId };
  }

  #getSessionAndSessionId(
    sessions: Map<string, SessionData>,
    sessionId?: string,
  ): [string, SessionData] | undefined {
    if (!sessionId) {
      if (sessions.size === 1) {
        sessionId = sessions.keys().next().value;
        if (!sessionId) {
          return undefined;
        }
      } else {
        return undefined;
      }
    }

    const session = sessions.get(sessionId);
    if (!session) {
      return undefined;
    }

    return [sessionId, session];
  }

  #getSessionFromMetaParams(
    sessions: Map<string, SessionData>,
    params?: McpRequest['params'],
  ): SessionData | undefined {
    const sessionId = params?._meta?.sessionId as string | undefined;
    return this.#getSessionAndSessionId(sessions, sessionId)?.[1];
  }

  #createSessionNotFoundError(sessions: Map<string, SessionData>): {
    error: string;
    error_message?: string;
    available_sessions?: unknown;
  } {
    if (sessions.size > 1) {
      return {
        error: SessionNotSpecifiedErrorCode,
        error_message: SessionNotSpecifiedErrorDetails,
        available_sessions: this.#listSessions(sessions),
      };
    }
    return { error: SessionNotFoundErrorCode };
  }

  async #handleToolsList(
    sessions: Map<string, SessionData>,
    params?: McpRequest['params'],
  ): Promise<ListToolsResult | ErroredListToolsResult | FatalError> {
    const session = this.#getSessionFromMetaParams(sessions, params);

    const listSessionsTool: Tool = {
      name: 'list_sessions',
      description: 'List all browser sessions with their available tools',
      inputSchema: {
        type: 'object',
        properties: {},
        required: [],
      },
      annotations: { readOnlyHint: true },
    };

    if (!session && sessions.size > 1) {
      // Multiple sessions: expose all tools (deduplicated) with session_id required
      const tools: Tool[] = [listSessionsTool];
      const seen = new Set<string>();

      // Pages can disagree on a tool's hints, and a wrong hint, such as
      // read-only on a destructive tool, is worse than none.
      const sharedAnnotations = new Map<string, ToolAnnotations | undefined>();
      for (const s of sessions.values()) {
        for (const tool of s.tools.values()) {
          if (!sharedAnnotations.has(tool.name)) {
            sharedAnnotations.set(tool.name, tool.annotations);
          } else if (
            JSON.stringify(sharedAnnotations.get(tool.name)) !==
            JSON.stringify(tool.annotations)
          ) {
            sharedAnnotations.set(tool.name, undefined);
          }
        }
      }

      for (const s of sessions.values()) {
        for (const tool of s.tools.values()) {
          if (seen.has(tool.name)) continue;
          seen.add(tool.name);
          const annotations = sharedAnnotations.get(tool.name);
          tools.push({
            name: tool.name,
            description: tool.description,
            inputSchema: {
              type: 'object',
              properties: {
                session_id: {
                  type: 'string',
                  description:
                    'Session ID (required) — use list_sessions to see available sessions',
                },
                ...(tool.inputSchema?.properties || {}),
              },
              required: ['session_id', ...(tool.inputSchema?.required || [])],
            },
            outputSchema: getMcpOutputSchema(tool.outputSchema),
            ...(annotations ? { annotations } : {}),
            // Forward _meta (e.g., _meta.ui.resourceUri for MCP Apps)
            ...(tool._meta ? { _meta: tool._meta } : {}),
          });
        }
      }

      return {
        tools,
        _meta: { available_sessions: this.#listSessions(sessions) },
      } satisfies ListToolsResult;
    }

    if (!session) {
      return {
        error: SessionNotFoundErrorCode,
        error_message: 'No session found for the provided authentication',
        error_is_fatal: true,
      } satisfies FatalError;
    }

    const tools: Tool[] = [listSessionsTool];

    for (const tool of session.tools.values()) {
      const sessionAwareTool: Tool = {
        name: tool.name,
        description: tool.description,
        inputSchema: {
          type: 'object',
          properties: {
            session_id: {
              type: 'string',
              description:
                'Session ID (optional - will auto-select if only one session active)',
            },
            ...(tool.inputSchema?.properties || {}),
          },
          required: tool.inputSchema?.required || [],
        },
        outputSchema: getMcpOutputSchema(tool.outputSchema),
        ...(tool.annotations ? { annotations: tool.annotations } : {}),
        // Forward _meta (e.g., _meta.ui.resourceUri for MCP Apps)
        ...(tool._meta ? { _meta: tool._meta } : {}),
      };
      tools.push(sessionAwareTool);
    }

    return { tools } satisfies ListToolsResult;
  }

  async #handleToolCall(
    sessions: Map<string, SessionData>,
    params?: McpRequest['params'],
    hostSignal?: AbortSignal,
  ): Promise<{ result: unknown; outputSchema?: Tool['outputSchema'] }> {
    const { name: toolName, arguments: toolInput, _meta } = params || {};

    if (!toolName) {
      return { result: { error: ToolNameRequiredErrorCode } };
    }

    const queryId = _meta?.queryId;

    if (queryId) {
      const query = this.#queries.get(queryId);
      if (!query) {
        return { result: { error: QueryNotFoundErrorCode } };
      }
      if (query.state !== 'active') {
        return { result: { error: QueryNotActiveErrorCode } };
      }

      if (query.restrictTools && query.tools) {
        const allowed = query.tools.some((t) => t.name === toolName);
        if (!allowed) {
          return {
            result: {
              error: ToolNotAllowedErrorCode,
              details:
                'The query restricts the allowed tool calls. Use one of `allowed_tools`.',
              allowed_tools: query.tools.map((t) => t.name),
            },
          };
        }
      }
    }

    if (toolName === 'list_sessions') {
      return { result: { sessions: this.#listSessions(sessions) } };
    }

    const [sessionId, session] =
      this.#getSessionAndSessionId(
        sessions,
        (toolInput?.session_id as string | undefined) || _meta?.sessionId,
      ) || [];

    if (!sessionId || !session) {
      return { result: this.#createSessionNotFoundError(sessions) };
    }

    const tool = session.tools.get(toolName);
    if (!tool) {
      return {
        result: {
          error: ToolNotFoundErrorCode,
          available_tools: Array.from(session.tools.keys()),
        },
      };
    }

    // Strip session_id from tool input before forwarding — it's a routing
    // parameter injected by the bridge, not an actual tool argument.
    const { session_id: _, ...forwardedInput } = toolInput || {};

    const outputSchema = getMcpOutputSchema(tool.outputSchema);
    const result = await this.#forwardToolCallToSession(
      sessionId,
      toolName,
      forwardedInput,
      queryId,
      outputSchema,
      hostSignal,
    );
    return { result, outputSchema };
  }

  async #handleResourcesList(
    sessions: Map<string, SessionData>,
    params?: McpRequest['params'],
  ): Promise<ListResourcesResult | ErroredListResourcesResult | FatalError> {
    const session = this.#getSessionFromMetaParams(sessions, params);

    const sessionListResource: Resource = {
      uri: 'sessions://list',
      name: 'sessions',
      description:
        'List of all active browser sessions for this authentication context',
      mimeType: 'application/json',
    };

    if (!session && sessions.size > 1) {
      return {
        resources: [sessionListResource],
        isError: true,
        error: SessionNotSpecifiedErrorCode,
        error_message: SessionNotSpecifiedErrorDetails,
        error_is_fatal: false,
        available_sessions: this.#listSessions(sessions),
      } satisfies ErroredListResourcesResult;
    }

    if (!session) {
      return {
        error: SessionNotFoundErrorCode,
        error_message: 'No session found for the provided authentication',
        error_is_fatal: true,
      } satisfies FatalError;
    }

    const resources: Resource[] = [sessionListResource];

    // Add frontend-registered resources
    for (const resource of session.resources.values()) {
      resources.push({
        uri: resource.uri,
        name: resource.name,
        description: resource.description,
        mimeType: resource.mimeType ?? 'text/html',
      });
    }

    return { resources } satisfies ListResourcesResult;
  }

  async #handleResourceRead(
    sessions: Map<string, SessionData>,
    params?: McpRequest['params'],
  ): Promise<unknown> {
    const { uri, _meta } =
      (params as { uri?: string; _meta?: { sessionId?: string } }) || {};

    if (!uri) {
      return { error: 'Resource URI is required' };
    }

    if (uri === 'sessions://list') {
      const sessionData = this.#listSessions(sessions);
      return {
        contents: [
          {
            uri: 'sessions://list',
            mimeType: 'application/json',
            text: JSON.stringify(sessionData, null, 2),
          },
        ],
      };
    }

    // Look for frontend-registered resource
    const [sessionId, session] =
      this.#getSessionAndSessionId(sessions, _meta?.sessionId) || [];

    if (!sessionId || !session) {
      // If no session specified and multiple sessions, check all sessions for the resource
      for (const [sid, sess] of sessions.entries()) {
        if (sess.resources.has(uri)) {
          return this.#forwardResourceReadToSession(sid, uri);
        }
      }
      return { error: 'Resource not found' };
    }

    if (!session.resources.has(uri)) {
      return { error: 'Resource not found' };
    }

    return this.#forwardResourceReadToSession(sessionId, uri);
  }

  #listSessions(sessions: Map<string, SessionData>): AvailableSession[] {
    return Array.from(sessions.entries()).map(([key, session]) => ({
      session_id: key,
      session_name: session.sessionName,
      origin: session.origin,
      page_title: session.pageTitle,
      connected_at: new Date(session.connectedAt).toISOString(),
      last_activity: new Date(session.lastActivity).toISOString(),
      available_tools: Array.from(session.tools.keys()),
    }));
  }

  async #handlePromptsList(
    sessions: Map<string, SessionData>,
    params?: McpRequest['params'],
  ): Promise<ListPromptsResult | ErroredListPromptsResult | FatalError> {
    const session = this.#getSessionFromMetaParams(sessions, params);

    if (!session && sessions.size > 1) {
      return {
        prompts: [],
        isError: true,
        error: SessionNotSpecifiedErrorCode,
        error_message: SessionNotSpecifiedErrorDetails,
        error_is_fatal: false,
        available_sessions: this.#listSessions(sessions),
      } satisfies ErroredListPromptsResult;
    }

    if (!session) {
      return {
        error: SessionNotFoundErrorCode,
        error_message: 'No session found for the provided authentication',
        error_is_fatal: true,
      } satisfies FatalError;
    }

    return { prompts: [] } satisfies ListPromptsResult;
  }

  /**
   * @param hostSignal - Aborts when the AI app cancels the call
   */
  async #forwardToolCallToSession(
    sessionId: string,
    toolName: string,
    toolInput?: Record<string, unknown>,
    queryId?: string,
    outputSchema?: Tool['outputSchema'],
    hostSignal?: AbortSignal,
  ): Promise<unknown> {
    const session = this.#sessions.get(sessionId);
    if (!session || session.ws.readyState !== 'OPEN') {
      return { error: 'Session not available' };
    }
    if (hostSignal?.aborted) {
      return { error: 'The AI app cancelled the tool call' };
    }

    const requestId = crypto.randomUUID();

    const toolCall: ToolCallMessage = {
      type: 'tool-call',
      requestId,
      toolName,
      toolInput,
      ...(queryId && { queryId }),
    };

    return new Promise((resolve) => {
      let waitingOnUser = 0;
      // The call has 30 seconds of work and 5 minutes of waiting on the user
      // in total, however often it switches between the two.
      const workTimer = this.#pausableTimer(TOOL_CALL_TIMEOUT_MS, () =>
        giveUp('Tool call timeout'),
      );
      const answerTimer = this.#pausableTimer(USER_ANSWER_TIMEOUT_MS, () =>
        giveUp('The user did not answer in time'),
      );
      const onHostCancel = () => giveUp('The AI app cancelled the tool call');

      const finish = (result: unknown) => {
        workTimer.stop();
        answerTimer.stop();
        hostSignal?.removeEventListener('abort', onHostCancel);
        this.#toolResponseHandlers.delete(requestId);
        this.#pendingToolCalls.delete(requestId);
        session.ws.offMessage(handleResponse);
        resolve(result);
      };

      // Tells the page too, so that a late answer from the user can't change
      // anything after the call failed.
      const giveUp = (error: string) => {
        finish({ error });
        if (session.ws.readyState !== 'OPEN') return;
        const cancelled: ToolCallCancelledMessage = {
          type: 'tool-call-cancelled',
          requestId,
          reason: error,
        };
        session.ws.send(JSON.stringify(cancelled));
      };

      const handleResponse = (data: string): void => {
        try {
          const message: ToolResponseMessage = JSON.parse(data);
          if (
            message.type === 'tool-response' &&
            message.requestId === requestId
          ) {
            // Pages on an older @mcp-web/core don't check results themselves.
            const toolResult = checkResultShape(message.result, outputSchema);

            if (queryId) {
              const query = this.#queries.get(queryId);
              if (query) {
                query.toolCalls.push({
                  tool: toolName,
                  arguments: toolInput,
                  result: toolResult,
                });

                if (query.responseTool === toolName) {
                  if (!isErrorResult(toolResult)) {
                    const bridgeMessage =
                      QueryCompleteBridgeMessageSchema.parse({
                        uuid: queryId,
                        message: undefined,
                        toolCalls: query.toolCalls,
                      });

                    if (query.ws.readyState === 'OPEN') {
                      query.ws.send(JSON.stringify(bridgeMessage));
                    }

                    this.#queries.delete(queryId);
                  }
                }
              }
            }

            finish(toolResult);
          }
        } catch (parseError) {
          // Non-JSON messages are expected (e.g., heartbeats), but log
          // a warning for debugging malformed tool responses.
          if (typeof data === 'string' && data.includes('tool-response')) {
            console.warn(
              `[MCPWebBridge] Failed to parse tool response:`,
              parseError instanceof Error ? parseError.message : parseError,
            );
          }
        }
      };

      // A handler can ask several questions at once, so the timeout resumes
      // only once all of them are answered.
      this.#pendingToolCalls.set(requestId, {
        sessionId,
        waitOnUser: () => {
          if (waitingOnUser++ > 0) return;
          workTimer.stop();
          answerTimer.start();
        },
        userAnswered: () => {
          if (waitingOnUser === 0 || --waitingOnUser > 0) return;
          answerTimer.stop();
          workTimer.start();
        },
        fail: (error) => finish({ error }),
      });

      hostSignal?.addEventListener('abort', onHostCancel);
      workTimer.start();
      this.#toolResponseHandlers.set(requestId, handleResponse);
      session.ws.onMessage(handleResponse);
      session.ws.send(JSON.stringify(toolCall));
    });
  }

  /** A timer that can pause, so that it only counts the time it runs. */
  #pausableTimer(ms: number, onExpire: () => void) {
    let remainingMs = ms;
    let id: string | undefined;
    let startedAt = 0;
    return {
      start: () => {
        startedAt = Date.now();
        id = this.#scheduler.schedule(onExpire, remainingMs);
      },
      stop: () => {
        if (id === undefined) return;
        this.#scheduler.cancel(id);
        id = undefined;
        remainingMs -= Date.now() - startedAt;
      },
    };
  }

  /** A pending tool call, if the given session owns it. */
  #getPendingToolCall(
    sessionId: string,
    requestId: string,
  ): PendingToolCall | undefined {
    const call = this.#pendingToolCalls.get(requestId);
    return call?.sessionId === sessionId ? call : undefined;
  }

  async #forwardResourceReadToSession(
    sessionId: string,
    uri: string,
  ): Promise<unknown> {
    const session = this.#sessions.get(sessionId);
    if (!session || session.ws.readyState !== 'OPEN') {
      return { error: 'Session not available' };
    }

    const requestId = crypto.randomUUID();

    const resourceRead: ResourceReadMessage = {
      type: 'resource-read',
      requestId,
      uri,
    };

    return new Promise((resolve) => {
      let timeoutId: string | undefined;

      const handleResponse = (data: string): void => {
        try {
          const message: ResourceResponseMessage = JSON.parse(data);
          if (
            message.type === 'resource-response' &&
            message.requestId === requestId
          ) {
            if (timeoutId) {
              this.#scheduler.cancel(timeoutId);
            }
            this.#resourceResponseHandlers.delete(requestId);
            session.ws.offMessage(handleResponse);

            if (message.error) {
              resolve({ error: message.error });
              return;
            }

            // Build MCP resource read response
            if (message.blob) {
              // Binary content (base64 encoded)
              resolve({
                contents: [
                  {
                    uri,
                    mimeType: message.mimeType,
                    blob: message.blob,
                  },
                ],
              });
            } else {
              // Text content
              resolve({
                contents: [
                  {
                    uri,
                    mimeType: message.mimeType,
                    text: message.content,
                  },
                ],
              });
            }
          }
        } catch (parseError) {
          // Non-JSON messages are expected (e.g., heartbeats), but log
          // a warning for debugging malformed resource responses.
          if (typeof data === 'string' && data.includes('resource-response')) {
            console.warn(
              `[MCPWebBridge] Failed to parse resource response:`,
              parseError instanceof Error ? parseError.message : parseError,
            );
          }
        }
      };

      // Set up timeout
      timeoutId = this.#scheduler.schedule(() => {
        this.#resourceResponseHandlers.delete(requestId);
        session.ws.offMessage(handleResponse);
        resolve({ error: 'Resource read timeout' });
      }, 30000);

      this.#resourceResponseHandlers.set(requestId, handleResponse);
      session.ws.onMessage(handleResponse);
      session.ws.send(JSON.stringify(resourceRead));
    });
  }

  // ============================================
  // Session & Query Limit Helpers
  // ============================================

  #decrementQueryCount(authToken: string): void {
    const count = this.#tokenQueryCounts.get(authToken) ?? 0;
    if (count <= 1) {
      this.#tokenQueryCounts.delete(authToken);
    } else {
      this.#tokenQueryCounts.set(authToken, count - 1);
    }
  }

  #decrementQueryCountForQuery(query: QueryTracking): void {
    const session = this.#sessions.get(query.sessionId);
    if (session) {
      this.#decrementQueryCount(session.authToken);
    }
  }

  #closeOldestSessionForToken(authToken: string): void {
    const sessionIds = this.#tokenSessionIds.get(authToken);
    if (!sessionIds || sessionIds.size === 0) return;

    let oldest: { sessionId: string; connectedAt: number } | null = null;

    for (const sessionId of sessionIds) {
      const session = this.#sessions.get(sessionId);
      if (session && (!oldest || session.connectedAt < oldest.connectedAt)) {
        oldest = { sessionId, connectedAt: session.connectedAt };
      }
    }

    if (oldest) {
      const session = this.#sessions.get(oldest.sessionId);
      if (session) {
        session.ws.send(
          JSON.stringify({
            type: 'session-closed',
            reason: 'Session limit exceeded, closing oldest session',
            code: SessionLimitExceededErrorCode,
          }),
        );
        session.ws.close(1008, 'Session limit exceeded');
      }
    }
  }

  #cleanupSession(sessionId: string): void {
    // The page that would answer these calls is gone.
    for (const call of this.#pendingToolCalls.values()) {
      if (call.sessionId === sessionId) {
        call.fail('Session closed before the tool call finished');
      }
    }

    const session = this.#sessions.get(sessionId);
    if (session) {
      const sessionIds = this.#tokenSessionIds.get(session.authToken);
      if (sessionIds) {
        sessionIds.delete(sessionId);
        if (sessionIds.size === 0) {
          this.#tokenSessionIds.delete(session.authToken);
        }
      }

      // The session's tools and resources are gone with it.
      this.#notifyListChanged(session.authToken, 'tools');
      this.#notifyListChanged(session.authToken, 'resources');
    }
    this.#sessions.delete(sessionId);
  }

  #startSessionTimeoutChecker(): void {
    const maxDuration = this.#config.sessionMaxDurationMs;
    if (!maxDuration) return;

    this.#sessionTimeoutIntervalId = this.#scheduler.scheduleInterval(() => {
      const now = Date.now();
      for (const [_sessionId, session] of this.#sessions) {
        if (now - session.connectedAt > maxDuration) {
          session.ws.send(
            JSON.stringify({
              type: 'session-expired',
              code: SessionExpiredErrorCode,
            }),
          );
          session.ws.close(1008, 'Session expired');
        }
      }
    }, 60000);
  }

  // ============================================
  // Remote MCP (Streamable HTTP) Support
  // ============================================

  /**
   * Starts periodic checker to clean up idle MCP sessions.
   * Sessions are removed after MCP_SESSION_IDLE_TIMEOUT_MS of inactivity.
   */
  #startMcpSessionTimeoutChecker(): void {
    // Check every minute
    this.#mcpSessionTimeoutIntervalId = this.#scheduler.scheduleInterval(() => {
      const now = Date.now();
      for (const [sessionId, mcpSession] of this.#mcpSessions) {
        const idleTime = now - mcpSession.lastActivity;
        if (idleTime > MCPWebBridge.MCP_SESSION_IDLE_TIMEOUT_MS) {
          // Clean up SSE stream if open
          if (mcpSession.sseCleanup) {
            mcpSession.sseCleanup();
          }
          this.#mcpSessions.delete(sessionId);
          console.log(
            `MCP session ${sessionId} expired after ${idleTime}ms of inactivity`,
          );
        }
      }
    }, 60000);
  }

  /**
   * Sends `notifications/<list>/list_changed` via SSE to the MCP sessions
   * (e.g., Claude Desktop) with a matching auth token.
   */
  #notifyListChanged(authToken: string, list: 'tools' | 'resources'): void {
    const notification = JSON.stringify({
      jsonrpc: '2.0',
      method: `notifications/${list}/list_changed`,
    });
    for (const mcpSession of this.#mcpSessions.values()) {
      if (mcpSession.authToken === authToken && mcpSession.sseWriter) {
        mcpSession.sseWriter(notification);
      }
    }
  }

  /**
   * Handles GET requests for SSE stream (Remote MCP server-initiated messages).
   * Claude Desktop opens this stream to receive notifications like tools/list_changed.
   */
  #handleSSEStream(
    mcpSessionId: string | null,
    mcpSession: McpSession | undefined,
  ): SSEResponse {
    if (this.#config.debug) {
      console.log(
        `[MCP Debug]   SSE stream request, session: ${mcpSessionId || '[NONE]'}`,
      );
    }

    if (!mcpSessionId) {
      if (this.#config.debug) {
        console.log(`[MCP Debug]   SSE Error: Missing Mcp-Session-Id header`);
      }
      return sseResponse((writer, onClose) => {
        writer(
          JSON.stringify({
            jsonrpc: '2.0',
            error: {
              code: -32600,
              message: 'Mcp-Session-Id header required for SSE stream',
            },
          }),
        );
        // Nothing further will be sent on an error stream; leaving it open
        // holds the connection until the client gives up.
        onClose();
      });
    }

    if (!mcpSession) {
      if (this.#config.debug) {
        console.log(`[MCP Debug]   SSE Error: MCP session not found`);
      }
      return sseResponse((writer, onClose) => {
        writer(
          JSON.stringify({
            jsonrpc: '2.0',
            error: {
              code: -32600,
              message: 'MCP session not found',
            },
          }),
        );
        onClose();
      });
    }

    if (this.#config.debug) {
      console.log(`[MCP Debug]   SSE stream opened successfully`);
    }

    return sseResponse((writer, onClose) => {
      // One stream per session: the session holds a single writer, so an
      // earlier stream would keep running with nothing to deliver.
      mcpSession.sseCleanup?.();

      // Store the writer so we can push notifications later
      mcpSession.sseWriter = writer;
      mcpSession.lastActivity = Date.now();

      // Ending the session ends the stream.
      const cleanup = () => {
        if (this.#config.debug) {
          console.log(
            `[MCP Debug]   SSE stream closed for session ${mcpSessionId}`,
          );
        }
        mcpSession.sseWriter = undefined;
        mcpSession.sseCleanup = undefined;
        onClose();
      };
      mcpSession.sseCleanup = cleanup;
    });
  }

  #addMcpSession(
    id: string,
    authToken: string | undefined,
    showsMCPApps: boolean,
  ): McpSession {
    const mcpSession: McpSession = {
      id,
      authToken,
      showsMCPApps,
      createdAt: Date.now(),
      lastActivity: Date.now(),
    };
    this.#mcpSessions.set(id, mcpSession);
    return mcpSession;
  }

  /**
   * Returns the MCP session with this ID, or `undefined` if it's closed or
   * unknown.
   *
   * A session the bridge doesn't know, such as one it lost on a restart, is
   * rebuilt from its ID alone, since clients may keep using it instead of
   * starting a new one. Its suffix tells whether the client may show views,
   * and the request's token becomes its token. Only IDs of the form the
   * bridge issues are rebuilt, and only from a request with a token unless
   * `withoutToken` is set. A session without a token takes the token of a
   * later request.
   */
  #resumeMcpSession(
    id: string,
    authToken: string | undefined,
    withoutToken: boolean,
  ): McpSession | undefined {
    const mcpSession = this.#mcpSessions.get(id);
    if (mcpSession) {
      if (mcpSession.closed) return undefined;
      mcpSession.authToken ??= authToken;
      return mcpSession;
    }
    if (!authToken && !withoutToken) return undefined;
    const suffix = id.match(SESSION_ID_PATTERN)?.[1];
    if (suffix === MCPWebBridge.#VIEWS_SUFFIX) {
      return this.#addMcpSession(id, authToken, true);
    }
    if (suffix === MCPWebBridge.#NO_VIEWS_SUFFIX) {
      return this.#addMcpSession(id, authToken, false);
    }
    return undefined;
  }

  /**
   * Handles MCP session deletion (client explicitly closing session).
   */
  #handleMcpSessionDelete(sessionId: string): HttpResponse {
    const mcpSession = this.#mcpSessions.get(sessionId);

    if (!mcpSession || mcpSession.closed) {
      return jsonResponse(404, { error: 'MCP session not found' });
    }

    mcpSession.sseCleanup?.();
    // Kept until it expires, so that the closed session isn't rebuilt.
    mcpSession.closed = true;
    mcpSession.lastActivity = Date.now();
    return jsonResponse(200, { success: true });
  }
}
