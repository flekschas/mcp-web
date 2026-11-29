import type {
  McpRequestMetaParams,
  QueryAcceptedMessage,
  QueryCancelMessage,
  QueryCompleteBridgeMessage,
  QueryCompleteClientMessage,
  QueryFailureMessage,
  QueryMessage,
  QueryProgressMessage,
  ResourceMetadata,
  ToolAnnotations,
  ToolMetadata
} from '@mcp-web/types';
import type * as WS from 'ws';
import type { z } from 'zod';

export interface AuthenticateMessage {
  type: 'authenticate';
  sessionId: string;
  authToken: string;
  origin: string;
  pageTitle?: string;
  sessionName?: string;
  userAgent?: string;
  timestamp: number;
}

export interface AuthenticatedMessage {
  type: 'authenticated';
  mcpPort?: number;
  sessionId: string;
  success: boolean;
}

export interface AuthenticationFailedMessage {
  type: 'authentication-failed';
  error: string;
  code: string;
}

export interface RegisterToolMessage {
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

export interface UnregisterToolMessage {
  type: 'unregister-tool';
  toolName: string;
}

export interface RegisterResourceMessage {
  type: 'register-resource';
  resource: ResourceMetadata;
}

export interface UnregisterResourceMessage {
  type: 'unregister-resource';
  uri: string;
}

export interface ResourceReadMessage {
  type: 'resource-read';
  requestId: string;
  uri: string;
}

export interface ResourceResponseMessage {
  type: 'resource-response';
  requestId: string;
  content?: string;
  blob?: string;
  mimeType: string;
  error?: string;
}

export interface ActivityMessage {
  type: 'activity';
  timestamp: number;
}

export interface ToolCallMessage {
  type: 'tool-call';
  requestId: string;
  toolName: string;
  toolInput?: Record<string, unknown>;
  queryId?: string; // Added for query context
}

export interface ToolRegistrationErrorMessage {
  type: 'tool-registration-error';
  toolName: string;
  error: string;
  message: string;
}

export interface ToolResponseMessage {
  type: 'tool-response';
  requestId: string;
  result: unknown;
}

/**
 * Sent by the page when a tool call starts waiting for the user to answer a
 * question. The bridge doesn't count the time until the answer.
 */
export interface ElicitationWaitingMessage {
  type: 'elicitation-waiting';
  /** The tool call's request ID. */
  requestId: string;
}

/** Sent by the page once the user has answered, declined or cancelled. */
export interface ElicitationAnsweredMessage {
  type: 'elicitation-answered';
  /** The tool call's request ID. */
  requestId: string;
}

/**
 * Sent by the bridge when it stops waiting for a tool call, for example after
 * a timeout. The page cancels the call's open questions, so a late answer
 * can't change anything.
 */
export interface ToolCallCancelledMessage {
  type: 'tool-call-cancelled';
  /** The tool call's request ID. */
  requestId: string;
  /** Why the bridge stopped waiting. */
  reason: string;
}

export type FrontendMessage =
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
  | QueryCompleteClientMessage
  | QueryProgressMessage
  | QueryCancelMessage;

export type BridgeMessage =
  | AuthenticatedMessage
  | AuthenticationFailedMessage
  | ToolCallMessage
  | ToolRegistrationErrorMessage
  | ResourceReadMessage
  | QueryAcceptedMessage
  | QueryProgressMessage
  | QueryCompleteBridgeMessage
  | QueryFailureMessage
  | QueryCancelMessage
  | ToolCallCancelledMessage;

export interface TrackedToolCall {
  tool: string;
  arguments: unknown;
  result: unknown;
}

export type QueryState = 'active' | 'completed' | 'failed' | 'cancelled';

export interface QueryTracking {
  sessionId: string;
  responseTool?: string;
  toolCalls: TrackedToolCall[];
  ws: WS.WebSocket;
  state: QueryState;
  tools?: ToolMetadata[];
  restrictTools?: boolean;
}

export interface McpRequest {
  jsonrpc: string;
  id: string | number;
  method: string;
  params?: {
    name?: string;
    arguments?: Record<string, unknown>;
    _meta?: McpRequestMetaParams;
  };
}

export interface McpResponse {
  jsonrpc: string;
  id: string | number;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema?: z.core.JSONSchema.JSONSchema;
  outputSchema?: z.core.JSONSchema.JSONSchema;
  handler?: string; // Reference to frontend handler
}

export interface SessionData {
  ws: WS.WebSocket;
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
