/**
 * Hook system for OpenClaw agent events
 *
 * Provides an extensible event-driven hook system for agent events
 * like command processing, session lifecycle, etc.
 */

import type { WorkspaceBootstrapFile } from "../agents/workspace.js";
import type { OpenClawConfig } from "../config/config.js";

export type InternalHookEventType = "command" | "session" | "agent" | "gateway" | "message";

export type AgentBootstrapHookContext = {
  workspaceDir: string;
  bootstrapFiles: WorkspaceBootstrapFile[];
  cfg?: OpenClawConfig;
  sessionKey?: string;
  sessionId?: string;
  agentId?: string;
};

export type AgentBootstrapHookEvent = InternalHookEvent & {
  type: "agent";
  action: "bootstrap";
  context: AgentBootstrapHookContext;
};

export interface InternalHookEvent {
  /** The type of event (command, session, agent, gateway, etc.) */
  type: InternalHookEventType;
  /** The specific action within the type (e.g., 'new', 'reset', 'stop') */
  action: string;
  /** The session key this event relates to */
  sessionKey: string;
  /** Additional context specific to the event */
  context: Record<string, unknown>;
  /** Timestamp when the event occurred */
  timestamp: Date;
  /** Messages to send back to the user (hooks can push to this array) */
  messages: string[];
}

export type InternalHookHandler = (event: InternalHookEvent) => Promise<void> | void;

// ==========================================
// MESSAGE HOOK TYPES (declared early for handler registry)
// ==========================================

/**
 * Context for message:received hook
 */
export interface MessageReceivedContext {
  /** Sender phone number (E.164 format) */
  from: string;
  /** Message body */
  body: string;
  /** Chat type */
  chatType: "direct" | "group";
  /** Chat ID (JID) */
  chatId: string;
  /** Sender name (push name) */
  senderName?: string;
  /** Sender phone for groups */
  senderE164?: string;
  /** Account ID */
  accountId: string;
  /** Message timestamp */
  timestamp?: number;
  /** Group subject */
  groupSubject?: string;
  /** Function to send a reply */
  reply: (text: string) => Promise<void>;
  /** Index signature for compatibility with Record<string, unknown> */
  [key: string]: unknown;
}

/**
 * Result from a message:received hook handler
 */
export interface MessageHookResult {
  /** If true, block the message from reaching the agent */
  blocked?: boolean;
  /** If blocked, optionally send this reply to the sender */
  reply?: string;
  /** Modified message content (if handler wants to transform the message) */
  modifiedContent?: string;
}

export type MessageReceivedHookEvent = InternalHookEvent & {
  type: "message";
  action: "received";
  context: MessageReceivedContext;
};

export type MessageHookHandler = (
  event: MessageReceivedHookEvent,
) => Promise<MessageHookResult | void> | MessageHookResult | void;

// ==========================================
// MESSAGE:SENDING HOOK TYPES
// ==========================================

/**
 * Context for message:sending hook
 */
export interface MessageSendingContext {
  /** Recipient phone number or chat ID */
  to: string;
  /** Message content to be sent */
  content: string;
  /** Channel being used (whatsapp, telegram, etc.) */
  channel: string;
  /** Account ID */
  accountId?: string;
  /** Session key */
  sessionKey?: string;
  /** Additional metadata */
  metadata?: Record<string, unknown>;
  /** Index signature for compatibility with Record<string, unknown> */
  [key: string]: unknown;
}

/**
 * Result from a message:sending hook handler
 */
export interface MessageSendingHookResult {
  /** If true, cancel the message (don't send it) */
  cancel?: boolean;
  /** Modified message content (if handler wants to transform the message) */
  modifiedContent?: string;
}

export type MessageSendingHookEvent = InternalHookEvent & {
  type: "message";
  action: "sending";
  context: MessageSendingContext;
};

export type MessageSendingHookHandler = (
  event: MessageSendingHookEvent,
) => Promise<MessageSendingHookResult | void> | MessageSendingHookResult | void;

// ==========================================
// HANDLER REGISTRIES
// ==========================================

/** Registry of hook handlers by event key */
const handlers = new Map<string, InternalHookHandler[]>();

/** Registry of message:received hook handlers */
const messageHandlers: MessageHookHandler[] = [];

/** Registry of message:sending hook handlers */
const messageSendingHandlers: MessageSendingHookHandler[] = [];

/**
 * Register a hook handler for a specific event type or event:action combination
 *
 * @param eventKey - Event type (e.g., 'command') or specific action (e.g., 'command:new')
 * @param handler - Function to call when the event is triggered
 *
 * @example
 * ```ts
 * // Listen to all command events
 * registerInternalHook('command', async (event) => {
 *   console.log('Command:', event.action);
 * });
 *
 * // Listen only to /new commands
 * registerInternalHook('command:new', async (event) => {
 *   await saveSessionToMemory(event);
 * });
 * ```
 */
export function registerInternalHook(eventKey: string, handler: InternalHookHandler): void {
  if (!handlers.has(eventKey)) {
    handlers.set(eventKey, []);
  }
  handlers.get(eventKey)!.push(handler);
}

/**
 * Unregister a specific hook handler
 *
 * @param eventKey - Event key the handler was registered for
 * @param handler - The handler function to remove
 */
export function unregisterInternalHook(eventKey: string, handler: InternalHookHandler): void {
  const eventHandlers = handlers.get(eventKey);
  if (!eventHandlers) {
    return;
  }

  const index = eventHandlers.indexOf(handler);
  if (index !== -1) {
    eventHandlers.splice(index, 1);
  }

  // Clean up empty handler arrays
  if (eventHandlers.length === 0) {
    handlers.delete(eventKey);
  }
}

/**
 * Clear all registered hooks (useful for testing)
 */
export function clearInternalHooks(): void {
  handlers.clear();
  messageHandlers.length = 0;
  messageSendingHandlers.length = 0;
}

/**
 * Get all registered event keys (useful for debugging)
 */
export function getRegisteredEventKeys(): string[] {
  return Array.from(handlers.keys());
}

/**
 * Trigger a hook event
 *
 * Calls all handlers registered for:
 * 1. The general event type (e.g., 'command')
 * 2. The specific event:action combination (e.g., 'command:new')
 *
 * Handlers are called in registration order. Errors are caught and logged
 * but don't prevent other handlers from running.
 *
 * @param event - The event to trigger
 */
export async function triggerInternalHook(event: InternalHookEvent): Promise<void> {
  const typeHandlers = handlers.get(event.type) ?? [];
  const specificHandlers = handlers.get(`${event.type}:${event.action}`) ?? [];

  const allHandlers = [...typeHandlers, ...specificHandlers];

  if (allHandlers.length === 0) {
    return;
  }

  for (const handler of allHandlers) {
    try {
      await handler(event);
    } catch (err) {
      console.error(
        `Hook error [${event.type}:${event.action}]:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}

/**
 * Create a hook event with common fields filled in
 *
 * @param type - The event type
 * @param action - The action within that type
 * @param sessionKey - The session key
 * @param context - Additional context
 */
export function createInternalHookEvent(
  type: InternalHookEventType,
  action: string,
  sessionKey: string,
  context: Record<string, unknown> = {},
): InternalHookEvent {
  return {
    type,
    action,
    sessionKey,
    context,
    timestamp: new Date(),
    messages: [],
  };
}

export function isAgentBootstrapEvent(event: InternalHookEvent): event is AgentBootstrapHookEvent {
  if (event.type !== "agent" || event.action !== "bootstrap") {
    return false;
  }
  const context = event.context as Partial<AgentBootstrapHookContext> | null;
  if (!context || typeof context !== "object") {
    return false;
  }
  if (typeof context.workspaceDir !== "string") {
    return false;
  }
  return Array.isArray(context.bootstrapFiles);
}

// ==========================================
// MESSAGE HOOK FUNCTIONS
// ==========================================

/**
 * Register a handler for message:received events
 *
 * Unlike regular hooks, message hooks can return a result to block/modify messages.
 */
export function registerMessageHook(handler: MessageHookHandler): void {
  messageHandlers.push(handler);
}

/**
 * Unregister a message hook handler
 */
export function unregisterMessageHook(handler: MessageHookHandler): void {
  const index = messageHandlers.indexOf(handler);
  if (index !== -1) {
    messageHandlers.splice(index, 1);
  }
}

/**
 * Trigger message:received hook and collect results
 *
 * If any handler returns { blocked: true }, the message is blocked.
 * The first blocking handler's reply is used.
 */
export async function triggerMessageReceivedHook(
  context: MessageReceivedContext,
): Promise<MessageHookResult> {
  if (messageHandlers.length === 0) {
    return {};
  }

  const event: MessageReceivedHookEvent = {
    type: "message",
    action: "received",
    sessionKey: `${context.accountId}:${context.chatId}`,
    context,
    timestamp: new Date(),
    messages: [],
  };

  let result: MessageHookResult = {};
  let modifiedContent = context.body;

  for (const handler of messageHandlers) {
    try {
      const handlerResult = await handler(event);
      if (handlerResult) {
        // If blocked, stop processing and return immediately
        if (handlerResult.blocked) {
          return {
            blocked: true,
            reply: handlerResult.reply,
          };
        }
        // Collect content modifications
        if (handlerResult.modifiedContent !== undefined) {
          modifiedContent = handlerResult.modifiedContent;
        }
      }
    } catch (err) {
      console.error(
        `Message hook error:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  // Return any modifications
  if (modifiedContent !== context.body) {
    result.modifiedContent = modifiedContent;
  }

  return result;
}

/**
 * Check if any message hooks are registered
 */
export function hasMessageHooks(): boolean {
  return messageHandlers.length > 0;
}

// ==========================================
// MESSAGE:SENDING HOOK FUNCTIONS
// ==========================================

/**
 * Register a handler for message:sending events
 *
 * Unlike regular hooks, message sending hooks can return a result to modify/cancel messages.
 */
export function registerMessageSendingHook(handler: MessageSendingHookHandler): void {
  messageSendingHandlers.push(handler);
}

/**
 * Unregister a message sending hook handler
 */
export function unregisterMessageSendingHook(handler: MessageSendingHookHandler): void {
  const index = messageSendingHandlers.indexOf(handler);
  if (index !== -1) {
    messageSendingHandlers.splice(index, 1);
  }
}

/**
 * Trigger message:sending hook and collect results
 *
 * If any handler returns { cancel: true }, the message is not sent.
 * Handlers can also modify the content via { modifiedContent: "..." }.
 */
export async function triggerMessageSendingHook(
  context: MessageSendingContext,
): Promise<MessageSendingHookResult> {
  if (messageSendingHandlers.length === 0) {
    return {};
  }

  // Save original content for comparison at the end
  const originalContent = context.content;

  const event: MessageSendingHookEvent = {
    type: "message",
    action: "sending",
    sessionKey: context.sessionKey ?? `${context.accountId ?? "unknown"}:${context.to}`,
    context,
    timestamp: new Date(),
    messages: [],
  };

  let modifiedContent = context.content;

  for (const handler of messageSendingHandlers) {
    try {
      const handlerResult = await handler(event);
      if (handlerResult) {
        // If cancelled, stop processing and return immediately
        if (handlerResult.cancel) {
          return { cancel: true };
        }
        // Collect content modifications
        if (handlerResult.modifiedContent !== undefined) {
          modifiedContent = handlerResult.modifiedContent;
          // Update context for next handler in chain
          event.context.content = modifiedContent;
        }
      }
    } catch (err) {
      console.error(
        `Message sending hook error:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  // Return any modifications (compare against original, not context.content which may have been mutated)
  if (modifiedContent !== originalContent) {
    return { modifiedContent };
  }

  return {};
}

/**
 * Check if any message sending hooks are registered
 */
export function hasMessageSendingHooks(): boolean {
  return messageSendingHandlers.length > 0;
}
