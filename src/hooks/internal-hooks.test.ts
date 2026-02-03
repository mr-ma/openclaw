import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearInternalHooks,
  createInternalHookEvent,
  getRegisteredEventKeys,
  hasMessageHooks,
  isAgentBootstrapEvent,
  registerInternalHook,
  registerMessageHook,
  triggerInternalHook,
  triggerMessageReceivedHook,
  unregisterInternalHook,
  unregisterMessageHook,
  type AgentBootstrapHookContext,
  type InternalHookEvent,
  type MessageHookHandler,
  type MessageReceivedContext,
} from "./internal-hooks.js";

describe("hooks", () => {
  beforeEach(() => {
    clearInternalHooks();
  });

  afterEach(() => {
    clearInternalHooks();
  });

  describe("registerInternalHook", () => {
    it("should register a hook handler", () => {
      const handler = vi.fn();
      registerInternalHook("command:new", handler);

      const keys = getRegisteredEventKeys();
      expect(keys).toContain("command:new");
    });

    it("should allow multiple handlers for the same event", () => {
      const handler1 = vi.fn();
      const handler2 = vi.fn();

      registerInternalHook("command:new", handler1);
      registerInternalHook("command:new", handler2);

      const keys = getRegisteredEventKeys();
      expect(keys).toContain("command:new");
    });
  });

  describe("unregisterInternalHook", () => {
    it("should unregister a specific handler", () => {
      const handler1 = vi.fn();
      const handler2 = vi.fn();

      registerInternalHook("command:new", handler1);
      registerInternalHook("command:new", handler2);

      unregisterInternalHook("command:new", handler1);

      const event = createInternalHookEvent("command", "new", "test-session");
      void triggerInternalHook(event);

      expect(handler1).not.toHaveBeenCalled();
      expect(handler2).toHaveBeenCalled();
    });

    it("should clean up empty handler arrays", () => {
      const handler = vi.fn();

      registerInternalHook("command:new", handler);
      unregisterInternalHook("command:new", handler);

      const keys = getRegisteredEventKeys();
      expect(keys).not.toContain("command:new");
    });
  });

  describe("triggerInternalHook", () => {
    it("should trigger handlers for general event type", async () => {
      const handler = vi.fn();
      registerInternalHook("command", handler);

      const event = createInternalHookEvent("command", "new", "test-session");
      await triggerInternalHook(event);

      expect(handler).toHaveBeenCalledWith(event);
    });

    it("should trigger handlers for specific event action", async () => {
      const handler = vi.fn();
      registerInternalHook("command:new", handler);

      const event = createInternalHookEvent("command", "new", "test-session");
      await triggerInternalHook(event);

      expect(handler).toHaveBeenCalledWith(event);
    });

    it("should trigger both general and specific handlers", async () => {
      const generalHandler = vi.fn();
      const specificHandler = vi.fn();

      registerInternalHook("command", generalHandler);
      registerInternalHook("command:new", specificHandler);

      const event = createInternalHookEvent("command", "new", "test-session");
      await triggerInternalHook(event);

      expect(generalHandler).toHaveBeenCalledWith(event);
      expect(specificHandler).toHaveBeenCalledWith(event);
    });

    it("should handle async handlers", async () => {
      const handler = vi.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });

      registerInternalHook("command:new", handler);

      const event = createInternalHookEvent("command", "new", "test-session");
      await triggerInternalHook(event);

      expect(handler).toHaveBeenCalledWith(event);
    });

    it("should catch and log errors from handlers", async () => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      const errorHandler = vi.fn(() => {
        throw new Error("Handler failed");
      });
      const successHandler = vi.fn();

      registerInternalHook("command:new", errorHandler);
      registerInternalHook("command:new", successHandler);

      const event = createInternalHookEvent("command", "new", "test-session");
      await triggerInternalHook(event);

      expect(errorHandler).toHaveBeenCalled();
      expect(successHandler).toHaveBeenCalled();
      expect(consoleError).toHaveBeenCalledWith(
        expect.stringContaining("Hook error"),
        expect.stringContaining("Handler failed"),
      );

      consoleError.mockRestore();
    });

    it("should not throw if no handlers are registered", async () => {
      const event = createInternalHookEvent("command", "new", "test-session");
      await expect(triggerInternalHook(event)).resolves.not.toThrow();
    });
  });

  describe("createInternalHookEvent", () => {
    it("should create a properly formatted event", () => {
      const event = createInternalHookEvent("command", "new", "test-session", {
        foo: "bar",
      });

      expect(event.type).toBe("command");
      expect(event.action).toBe("new");
      expect(event.sessionKey).toBe("test-session");
      expect(event.context).toEqual({ foo: "bar" });
      expect(event.timestamp).toBeInstanceOf(Date);
    });

    it("should use empty context if not provided", () => {
      const event = createInternalHookEvent("command", "new", "test-session");

      expect(event.context).toEqual({});
    });
  });

  describe("isAgentBootstrapEvent", () => {
    it("returns true for agent:bootstrap events with expected context", () => {
      const context: AgentBootstrapHookContext = {
        workspaceDir: "/tmp",
        bootstrapFiles: [],
      };
      const event = createInternalHookEvent("agent", "bootstrap", "test-session", context);
      expect(isAgentBootstrapEvent(event)).toBe(true);
    });

    it("returns false for non-bootstrap events", () => {
      const event = createInternalHookEvent("command", "new", "test-session");
      expect(isAgentBootstrapEvent(event)).toBe(false);
    });
  });

  describe("getRegisteredEventKeys", () => {
    it("should return all registered event keys", () => {
      registerInternalHook("command:new", vi.fn());
      registerInternalHook("command:stop", vi.fn());
      registerInternalHook("session:start", vi.fn());

      const keys = getRegisteredEventKeys();
      expect(keys).toContain("command:new");
      expect(keys).toContain("command:stop");
      expect(keys).toContain("session:start");
    });

    it("should return empty array when no handlers are registered", () => {
      const keys = getRegisteredEventKeys();
      expect(keys).toEqual([]);
    });
  });

  describe("clearInternalHooks", () => {
    it("should remove all registered handlers", () => {
      registerInternalHook("command:new", vi.fn());
      registerInternalHook("command:stop", vi.fn());

      clearInternalHooks();

      const keys = getRegisteredEventKeys();
      expect(keys).toEqual([]);
    });
  });

  describe("integration", () => {
    it("should handle a complete hook lifecycle", async () => {
      const results: InternalHookEvent[] = [];
      const handler = vi.fn((event: InternalHookEvent) => {
        results.push(event);
      });

      // Register
      registerInternalHook("command:new", handler);

      // Trigger
      const event1 = createInternalHookEvent("command", "new", "session-1");
      await triggerInternalHook(event1);

      const event2 = createInternalHookEvent("command", "new", "session-2");
      await triggerInternalHook(event2);

      // Verify
      expect(results).toHaveLength(2);
      expect(results[0].sessionKey).toBe("session-1");
      expect(results[1].sessionKey).toBe("session-2");

      // Unregister
      unregisterInternalHook("command:new", handler);

      // Trigger again - should not call handler
      const event3 = createInternalHookEvent("command", "new", "session-3");
      await triggerInternalHook(event3);

      expect(results).toHaveLength(2);
    });
  });
});

describe("message hooks", () => {
  const registeredHandlers: MessageHookHandler[] = [];

  beforeEach(() => {
    clearInternalHooks();
    for (const handler of registeredHandlers) {
      unregisterMessageHook(handler);
    }
    registeredHandlers.length = 0;
  });

  afterEach(() => {
    for (const handler of registeredHandlers) {
      unregisterMessageHook(handler);
    }
    registeredHandlers.length = 0;
  });

  const createMockContext = (
    overrides: Partial<MessageReceivedContext> = {},
  ): MessageReceivedContext => ({
    from: "+491234567890",
    body: "Hello, world!",
    chatType: "direct",
    chatId: "491234567890@s.whatsapp.net",
    senderName: "Test User",
    accountId: "account-123",
    timestamp: Date.now(),
    reply: async () => {},
    ...overrides,
  });

  describe("hasMessageHooks", () => {
    it("returns false when no handlers registered", () => {
      expect(hasMessageHooks()).toBe(false);
    });

    it("returns true when handlers are registered", () => {
      const handler: MessageHookHandler = () => {};
      registerMessageHook(handler);
      registeredHandlers.push(handler);
      expect(hasMessageHooks()).toBe(true);
    });
  });

  describe("registerMessageHook", () => {
    it("registers a handler", () => {
      const handler: MessageHookHandler = () => {};
      registerMessageHook(handler);
      registeredHandlers.push(handler);
      expect(hasMessageHooks()).toBe(true);
    });

    it("allows multiple handlers", () => {
      const handler1: MessageHookHandler = () => {};
      const handler2: MessageHookHandler = () => {};
      registerMessageHook(handler1);
      registerMessageHook(handler2);
      registeredHandlers.push(handler1, handler2);
      expect(hasMessageHooks()).toBe(true);
    });
  });

  describe("unregisterMessageHook", () => {
    it("removes a registered handler", () => {
      const handler: MessageHookHandler = () => {};
      registerMessageHook(handler);
      unregisterMessageHook(handler);
      expect(hasMessageHooks()).toBe(false);
    });

    it("does nothing for unregistered handler", () => {
      const handler1: MessageHookHandler = () => {};
      const handler2: MessageHookHandler = () => {};
      registerMessageHook(handler1);
      registeredHandlers.push(handler1);

      // Unregister handler that was never registered
      unregisterMessageHook(handler2);

      expect(hasMessageHooks()).toBe(true);
    });
  });

  describe("triggerMessageReceivedHook", () => {
    it("returns empty result when no handlers", async () => {
      const context = createMockContext();
      const result = await triggerMessageReceivedHook(context);
      expect(result).toEqual({});
    });

    it("calls handler with correct event structure", async () => {
      let receivedEvent: unknown = null;
      const handler: MessageHookHandler = (event) => {
        receivedEvent = event;
      };
      registerMessageHook(handler);
      registeredHandlers.push(handler);

      const context = createMockContext({
        from: "+491111111111",
        body: "Test message",
        chatType: "group",
      });
      await triggerMessageReceivedHook(context);

      expect(receivedEvent).not.toBeNull();
      const event = receivedEvent as { type: string; action: string; context: MessageReceivedContext };
      expect(event.type).toBe("message");
      expect(event.action).toBe("received");
      expect(event.context.from).toBe("+491111111111");
      expect(event.context.body).toBe("Test message");
      expect(event.context.chatType).toBe("group");
    });

    it("returns blocked result when handler blocks", async () => {
      const handler: MessageHookHandler = () => ({
        blocked: true,
        reply: "Access denied",
      });
      registerMessageHook(handler);
      registeredHandlers.push(handler);

      const context = createMockContext();
      const result = await triggerMessageReceivedHook(context);

      expect(result.blocked).toBe(true);
      expect(result.reply).toBe("Access denied");
    });

    it("stops processing after first blocking handler", async () => {
      let handler2Called = false;

      const handler1: MessageHookHandler = () => ({
        blocked: true,
        reply: "Blocked by handler 1",
      });
      const handler2: MessageHookHandler = () => {
        handler2Called = true;
        return { blocked: true, reply: "Blocked by handler 2" };
      };

      registerMessageHook(handler1);
      registerMessageHook(handler2);
      registeredHandlers.push(handler1, handler2);

      const context = createMockContext();
      const result = await triggerMessageReceivedHook(context);

      expect(result.blocked).toBe(true);
      expect(result.reply).toBe("Blocked by handler 1");
      expect(handler2Called).toBe(false);
    });

    it("collects modified content from handlers", async () => {
      const handler: MessageHookHandler = () => ({
        modifiedContent: "Modified message",
      });
      registerMessageHook(handler);
      registeredHandlers.push(handler);

      const context = createMockContext({ body: "Original message" });
      const result = await triggerMessageReceivedHook(context);

      expect(result.blocked).toBeUndefined();
      expect(result.modifiedContent).toBe("Modified message");
    });

    it("chains content modifications through multiple handlers", async () => {
      const handler1: MessageHookHandler = () => ({
        modifiedContent: "First modification",
      });
      const handler2: MessageHookHandler = () => ({
        modifiedContent: "Second modification",
      });

      registerMessageHook(handler1);
      registerMessageHook(handler2);
      registeredHandlers.push(handler1, handler2);

      const context = createMockContext({ body: "Original" });
      const result = await triggerMessageReceivedHook(context);

      // Last handler's modification wins
      expect(result.modifiedContent).toBe("Second modification");
    });

    it("handles async handlers", async () => {
      const handler: MessageHookHandler = async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { blocked: true, reply: "Async block" };
      };
      registerMessageHook(handler);
      registeredHandlers.push(handler);

      const context = createMockContext();
      const result = await triggerMessageReceivedHook(context);

      expect(result.blocked).toBe(true);
      expect(result.reply).toBe("Async block");
    });

    it("continues processing if handler throws", async () => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      let handler2Called = false;

      const handler1: MessageHookHandler = () => {
        throw new Error("Handler error");
      };
      const handler2: MessageHookHandler = () => {
        handler2Called = true;
        return { modifiedContent: "From handler 2" };
      };

      registerMessageHook(handler1);
      registerMessageHook(handler2);
      registeredHandlers.push(handler1, handler2);

      const context = createMockContext();
      const result = await triggerMessageReceivedHook(context);

      // Handler 2 should still run despite handler 1 throwing
      expect(handler2Called).toBe(true);
      expect(result.modifiedContent).toBe("From handler 2");
      expect(consoleError).toHaveBeenCalled();

      consoleError.mockRestore();
    });

    it("generates correct sessionKey from context", async () => {
      let receivedSessionKey: string | undefined;
      const handler: MessageHookHandler = (event) => {
        receivedSessionKey = event.sessionKey;
      };
      registerMessageHook(handler);
      registeredHandlers.push(handler);

      const context = createMockContext({
        accountId: "my-account",
        chatId: "chat-123",
      });
      await triggerMessageReceivedHook(context);

      expect(receivedSessionKey).toBe("my-account:chat-123");
    });

    it("passes reply function through context", async () => {
      let replyCalled = false;
      const mockReply = async (text: string) => {
        replyCalled = true;
        expect(text).toBe("test reply");
      };

      const handler: MessageHookHandler = async (event) => {
        await event.context.reply("test reply");
      };
      registerMessageHook(handler);
      registeredHandlers.push(handler);

      const context = createMockContext({ reply: mockReply });
      await triggerMessageReceivedHook(context);

      expect(replyCalled).toBe(true);
    });
  });
});
