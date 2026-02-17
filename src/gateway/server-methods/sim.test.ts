import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { simHandlers } from "./sim.js";
import { simOutbox, simMonitorWebInbox, isSimMode } from "../../web/sim/index.js";
import type { GatewayRequestHandlerOptions } from "./types.js";

// ── Test helpers ─────────────────────────────────────────────────────────────

function makeOpts(
  method: string,
  params: Record<string, unknown> = {},
): GatewayRequestHandlerOptions & { respond: ReturnType<typeof vi.fn> } {
  const respond = vi.fn();
  return {
    req: { type: "req" as const, id: "test-1", method },
    params,
    client: null,
    isWebchatConnect: () => false,
    respond,
    context: {} as GatewayRequestHandlerOptions["context"],
  };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe("sim gateway handlers", () => {
  let cleanup: (() => Promise<void>) | null = null;

  afterEach(async () => {
    simOutbox.clear();
    if (cleanup) {
      await cleanup();
      cleanup = null;
    }
  });

  async function activateSimMode() {
    const listener = await simMonitorWebInbox({
      verbose: false,
      accountId: "default",
      authDir: "/tmp/fake",
      onMessage: async (msg) => {
        // Simulate bot replying to the conversation
        simOutbox.push(msg.conversationId, `echo: ${msg.body}`);
      },
    });
    cleanup = async () => {
      await listener.close!();
    };
  }

  // ── sim.inject ───────────────────────────────────────────────────────────

  describe("sim.inject", () => {
    it("rejects when sim mode not active", async () => {
      const opts = makeOpts("sim.inject", { from: "+111", body: "hi" });
      await simHandlers["sim.inject"](opts);
      expect(opts.respond).toHaveBeenCalledWith(
        false,
        undefined,
        expect.objectContaining({ message: expect.stringContaining("sim mode not active") }),
      );
    });

    it("rejects missing from param", async () => {
      await activateSimMode();
      const opts = makeOpts("sim.inject", { body: "hi" });
      await simHandlers["sim.inject"](opts);
      expect(opts.respond).toHaveBeenCalledWith(
        false,
        undefined,
        expect.objectContaining({ message: expect.stringContaining("missing required params") }),
      );
    });

    it("rejects missing body param", async () => {
      await activateSimMode();
      const opts = makeOpts("sim.inject", { from: "+111" });
      await simHandlers["sim.inject"](opts);
      expect(opts.respond).toHaveBeenCalledWith(
        false,
        undefined,
        expect.objectContaining({ message: expect.stringContaining("missing required params") }),
      );
    });

    it("succeeds and returns seq", async () => {
      await activateSimMode();
      const opts = makeOpts("sim.inject", { from: "+111", body: "hello" });
      await simHandlers["sim.inject"](opts);
      expect(opts.respond).toHaveBeenCalledWith(true, { ok: true, seq: expect.any(Number) });
    });

    it("passes group params correctly", async () => {
      await activateSimMode();
      const opts = makeOpts("sim.inject", {
        from: "+111",
        body: "in",
        name: "Mason",
        groupJid: "123@g.us",
        groupSubject: "Padel",
        senderPhone: "+111",
      });
      await simHandlers["sim.inject"](opts);
      expect(opts.respond).toHaveBeenCalledWith(true, { ok: true, seq: expect.any(Number) });

      // Wait for the mock handler to process
      await vi.waitFor(() => expect(simOutbox.all().length).toBeGreaterThan(0));
      const entry = simOutbox.all().find((e) => e.to === "123@g.us");
      expect(entry).toBeDefined();
      expect(entry!.text).toBe("echo: in");
    });
  });

  // ── sim.outbox ───────────────────────────────────────────────────────────

  describe("sim.outbox", () => {
    it("returns empty when no messages", async () => {
      const opts = makeOpts("sim.outbox", {});
      await simHandlers["sim.outbox"](opts);
      expect(opts.respond).toHaveBeenCalledWith(true, { messages: [], seq: 0 });
    });

    it("returns all messages", async () => {
      simOutbox.push("+111", "a");
      simOutbox.push("+222", "b");
      const opts = makeOpts("sim.outbox", {});
      await simHandlers["sim.outbox"](opts);
      expect(opts.respond).toHaveBeenCalledWith(
        true,
        expect.objectContaining({
          messages: expect.arrayContaining([
            expect.objectContaining({ to: "+111", text: "a" }),
            expect.objectContaining({ to: "+222", text: "b" }),
          ]),
          seq: 2,
        }),
      );
    });

    it("filters by afterSeq", async () => {
      simOutbox.push("+111", "a");
      const afterFirst = simOutbox.seq;
      simOutbox.push("+222", "b");
      const opts = makeOpts("sim.outbox", { afterSeq: afterFirst });
      await simHandlers["sim.outbox"](opts);
      const payload = opts.respond.mock.calls[0][1] as { messages: unknown[] };
      expect(payload.messages).toHaveLength(1);
    });
  });

  // ── sim.clear ──────────────────────────────────────────────────────────

  describe("sim.clear", () => {
    it("clears the outbox", async () => {
      simOutbox.push("+111", "a");
      simOutbox.push("+222", "b");
      expect(simOutbox.all()).toHaveLength(2);

      const opts = makeOpts("sim.clear");
      await simHandlers["sim.clear"](opts);
      expect(opts.respond).toHaveBeenCalledWith(true, { ok: true });
      expect(simOutbox.all()).toHaveLength(0);
      expect(simOutbox.seq).toBe(0);
    });
  });

  // ── sim.replies ────────────────────────────────────────────────────────

  describe("sim.replies", () => {
    it("rejects when sim mode not active", async () => {
      const opts = makeOpts("sim.replies", { afterSeq: 0, timeoutMs: 100 });
      await simHandlers["sim.replies"](opts);
      expect(opts.respond).toHaveBeenCalledWith(
        false,
        undefined,
        expect.objectContaining({ message: expect.stringContaining("sim mode not active") }),
      );
    });

    it("returns immediately when replies already exist", async () => {
      await activateSimMode();
      // Pre-populate outbox
      simOutbox.push("+111", "pre-existing");
      const afterSeq = 0;

      const opts = makeOpts("sim.replies", { afterSeq, timeoutMs: 5000 });
      await simHandlers["sim.replies"](opts);

      expect(opts.respond).toHaveBeenCalledWith(
        true,
        expect.objectContaining({
          messages: expect.arrayContaining([
            expect.objectContaining({ to: "+111", text: "pre-existing" }),
          ]),
        }),
      );
    });

    it("times out and returns empty when no replies arrive", async () => {
      await activateSimMode();
      const opts = makeOpts("sim.replies", { afterSeq: simOutbox.seq, timeoutMs: 1000 });
      await simHandlers["sim.replies"](opts);

      expect(opts.respond).toHaveBeenCalledWith(
        true,
        expect.objectContaining({ messages: [], timeout: true }),
      );
    });
  });
});
