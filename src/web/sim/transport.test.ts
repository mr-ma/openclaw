import { afterEach, describe, expect, it, vi } from "vitest";
import { simOutbox, simInject, simMonitorWebInbox, isSimMode } from "./transport.js";

afterEach(() => {
  simOutbox.clear();
});

// ── simOutbox ────────────────────────────────────────────────────────────────

describe("simOutbox", () => {
  it("push increments seq and stores entry", () => {
    const entry = simOutbox.push("+111", "hello");
    expect(entry.seq).toBe(1);
    expect(entry.to).toBe("+111");
    expect(entry.text).toBe("hello");
    expect(entry.ts).toBeGreaterThan(0);
    expect(entry.mediaUrl).toBeUndefined();
  });

  it("push stores mediaUrl when provided", () => {
    const entry = simOutbox.push("+111", "pic", "sim://media/123");
    expect(entry.mediaUrl).toBe("sim://media/123");
  });

  it("seq increments across pushes", () => {
    simOutbox.push("+111", "a");
    simOutbox.push("+222", "b");
    expect(simOutbox.seq).toBe(2);
  });

  it("all returns copies", () => {
    simOutbox.push("+111", "a");
    const all = simOutbox.all();
    expect(all).toHaveLength(1);
    // Mutating the returned array shouldn't affect internal state
    all.pop();
    expect(simOutbox.all()).toHaveLength(1);
  });

  it("after filters by seq", () => {
    simOutbox.push("+111", "a");
    const seqAfterFirst = simOutbox.seq;
    simOutbox.push("+222", "b");
    simOutbox.push("+333", "c");

    const after = simOutbox.after(seqAfterFirst);
    expect(after).toHaveLength(2);
    expect(after[0].text).toBe("b");
    expect(after[1].text).toBe("c");
  });

  it("after(0) returns all", () => {
    simOutbox.push("+111", "a");
    simOutbox.push("+222", "b");
    expect(simOutbox.after(0)).toHaveLength(2);
  });

  it("clear resets outbox and seq", () => {
    simOutbox.push("+111", "a");
    simOutbox.push("+222", "b");
    simOutbox.clear();
    expect(simOutbox.all()).toHaveLength(0);
    expect(simOutbox.seq).toBe(0);
  });
});

// ── isSimMode ────────────────────────────────────────────────────────────────

describe("isSimMode", () => {
  it("returns false when no handlers registered", () => {
    expect(isSimMode()).toBe(false);
  });

  it("returns true after simMonitorWebInbox registers a handler", async () => {
    const listener = await simMonitorWebInbox({
      verbose: false,
      accountId: "test",
      authDir: "/tmp/fake",
      onMessage: async () => {},
    });
    expect(isSimMode()).toBe(true);
    await listener.close!();
    expect(isSimMode()).toBe(false);
  });
});

// ── simInject ────────────────────────────────────────────────────────────────

describe("simInject", () => {
  it("throws when no handler registered", () => {
    expect(() => simInject({ from: "+111", body: "hi" })).toThrow(/no handler/);
  });

  it("invokes onMessage handler for DM", async () => {
    const onMessage = vi.fn().mockResolvedValue(undefined);
    const listener = await simMonitorWebInbox({
      verbose: false,
      accountId: "default",
      authDir: "/tmp/fake",
      onMessage,
    });

    const { seq, promise } = simInject({ from: "+111", body: "hello", name: "Alice" });
    await promise;

    expect(onMessage).toHaveBeenCalledOnce();
    const msg = onMessage.mock.calls[0][0];
    expect(msg.body).toBe("hello");
    expect(msg.conversationId).toBe("+111");
    expect(msg.chatType).toBe("direct");
    expect(msg.pushName).toBe("Alice");
    expect(msg.senderE164).toBe("+111");
    expect(msg.selfE164).toBe("+10000000000");
    expect(typeof seq).toBe("number");

    await listener.close!();
  });

  it("invokes onMessage handler for group message", async () => {
    const onMessage = vi.fn().mockResolvedValue(undefined);
    const listener = await simMonitorWebInbox({
      verbose: false,
      accountId: "default",
      authDir: "/tmp/fake",
      onMessage,
    });

    simInject({
      from: "+111",
      body: "in",
      name: "Bob",
      groupJid: "123@g.us",
      groupSubject: "Padel Gang",
      senderPhone: "+111",
    });

    await vi.waitFor(() => expect(onMessage).toHaveBeenCalledOnce());
    const msg = onMessage.mock.calls[0][0];
    expect(msg.conversationId).toBe("123@g.us");
    expect(msg.chatType).toBe("group");
    expect(msg.groupSubject).toBe("Padel Gang");
    expect(msg.senderE164).toBe("+111");
    expect(msg.senderJid).toBe("111@s.whatsapp.net");

    await listener.close!();
  });

  it("defaults groupSubject when not provided for group", async () => {
    const onMessage = vi.fn().mockResolvedValue(undefined);
    const listener = await simMonitorWebInbox({
      verbose: false,
      accountId: "default",
      authDir: "/tmp/fake",
      onMessage,
    });

    simInject({ from: "+111", body: "test", chatType: "group", groupJid: "g@g.us" });
    await vi.waitFor(() => expect(onMessage).toHaveBeenCalledOnce());
    expect(onMessage.mock.calls[0][0].groupSubject).toBe("Sim Group");

    await listener.close!();
  });

  it("routes to correct account handler", async () => {
    const handler1 = vi.fn().mockResolvedValue(undefined);
    const handler2 = vi.fn().mockResolvedValue(undefined);

    const l1 = await simMonitorWebInbox({
      verbose: false,
      accountId: "acct1",
      authDir: "/tmp/fake1",
      onMessage: handler1,
    });
    const l2 = await simMonitorWebInbox({
      verbose: false,
      accountId: "acct2",
      authDir: "/tmp/fake2",
      onMessage: handler2,
    });

    simInject({ from: "+111", body: "to acct2", accountId: "acct2" });
    await vi.waitFor(() => expect(handler2).toHaveBeenCalledOnce());
    expect(handler1).not.toHaveBeenCalled();

    await l1.close!();
    await l2.close!();
  });
});

// ── globalThis shared state ──────────────────────────────────────────────────

describe("globalThis shared state", () => {
  it("shares handlers map across separate module references via globalThis", async () => {
    // Simulate what happens at runtime: one module instance registers a handler,
    // and another module instance checks isSimMode(). Both should see the same
    // _state via globalThis.__openclawSim.
    const gState = (globalThis as unknown as { __openclawSim: { handlers: Map<string, unknown> } })
      .__openclawSim;

    expect(gState).toBeDefined();
    expect(gState.handlers).toBeInstanceOf(Map);

    // Register via simMonitorWebInbox
    const listener = await simMonitorWebInbox({
      verbose: false,
      accountId: "globaltest",
      authDir: "/tmp/fake",
      onMessage: async () => {},
    });

    // Verify the handler is in the globalThis state
    expect(gState.handlers.has("globaltest")).toBe(true);
    expect(isSimMode()).toBe(true);

    await listener.close!();
    expect(gState.handlers.has("globaltest")).toBe(false);
  });

  it("shares outbox across separate module references via globalThis", () => {
    const gState = (globalThis as unknown as { __openclawSim: { outbox: unknown[]; seq: number } })
      .__openclawSim;

    simOutbox.push("+111", "shared-test");
    expect(gState.outbox.length).toBe(1);
    expect(gState.seq).toBe(1);

    simOutbox.clear();
    expect(gState.outbox.length).toBe(0);
    expect(gState.seq).toBe(0);
  });
});

// ── simMonitorWebInbox ───────────────────────────────────────────────────────

describe("simMonitorWebInbox", () => {
  it("returns an object with all ActiveWebListener methods", async () => {
    const listener = await simMonitorWebInbox({
      verbose: false,
      accountId: "test",
      authDir: "/tmp/fake",
      onMessage: async () => {},
    });

    expect(typeof listener.sendMessage).toBe("function");
    expect(typeof listener.sendPoll).toBe("function");
    expect(typeof listener.sendReaction).toBe("function");
    expect(typeof listener.sendComposingTo).toBe("function");
    expect(typeof listener.close).toBe("function");
    expect(listener.onClose).toBeInstanceOf(Promise);
    expect(typeof listener.signalClose).toBe("function");

    await listener.close!();
  });

  it("sendMessage captures to outbox", async () => {
    const listener = await simMonitorWebInbox({
      verbose: false,
      accountId: "test",
      authDir: "/tmp/fake",
      onMessage: async () => {},
    });

    const result = await listener.sendMessage("+222", "hi there");
    expect(result).toHaveProperty("messageId");
    expect(simOutbox.all()).toHaveLength(1);
    expect(simOutbox.all()[0].to).toBe("+222");
    expect(simOutbox.all()[0].text).toBe("hi there");

    await listener.close!();
  });

  it("sendMessage with media captures mediaUrl", async () => {
    const listener = await simMonitorWebInbox({
      verbose: false,
      accountId: "test",
      authDir: "/tmp/fake",
      onMessage: async () => {},
    });

    await listener.sendMessage("+222", "photo", Buffer.from("fake"));
    const entry = simOutbox.all()[0];
    expect(entry.mediaUrl).toMatch(/^sim:\/\/media\//);

    await listener.close!();
  });

  it("sendPoll captures poll to outbox", async () => {
    const listener = await simMonitorWebInbox({
      verbose: false,
      accountId: "test",
      authDir: "/tmp/fake",
      onMessage: async () => {},
    });

    await listener.sendPoll("+222", { question: "Snack?", options: ["Pizza", "Sushi"] });
    expect(simOutbox.all()).toHaveLength(1);
    expect(simOutbox.all()[0].text).toContain("[poll]");
    expect(simOutbox.all()[0].text).toContain("Snack?");
    expect(simOutbox.all()[0].text).toContain("Pizza");

    await listener.close!();
  });

  it("signalClose resolves onClose promise", async () => {
    const listener = await simMonitorWebInbox({
      verbose: false,
      accountId: "test",
      authDir: "/tmp/fake",
      onMessage: async () => {},
    });

    listener.signalClose!({ status: 0, isLoggedOut: false });
    const reason = await listener.onClose;
    expect(reason).toEqual({ status: 0, isLoggedOut: false });

    await listener.close!();
  });

  it("close unregisters handler", async () => {
    const listener = await simMonitorWebInbox({
      verbose: false,
      accountId: "unreg-test",
      authDir: "/tmp/fake",
      onMessage: async () => {},
    });

    expect(isSimMode()).toBe(true);
    await listener.close!();
    expect(() => simInject({ from: "+111", body: "fail", accountId: "unreg-test" })).toThrow(
      /no handler/,
    );
  });
});
