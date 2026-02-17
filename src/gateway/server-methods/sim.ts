/**
 * Gateway RPC methods for the sim (simulation) transport.
 *
 * These methods allow test scripts to inject inbound WhatsApp messages
 * and read outbound replies without a real Baileys connection.
 *
 * Activate sim mode via `OPENCLAW_SIM=1` env or `channels.whatsapp.sim: true` in config.
 */

import type { GatewayRequestHandlers } from "./types.js";
import { simInject, simOutbox, isSimMode } from "../../web/sim/index.js";
import { ErrorCodes, errorShape } from "../protocol/index.js";

export const simHandlers: GatewayRequestHandlers = {
  "sim.inject": async ({ params, respond }) => {
    if (!isSimMode()) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, "sim mode not active — start gateway with OPENCLAW_SIM=1"),
      );
      return;
    }
    const p = params as Record<string, unknown>;
    if (!p.from || !p.body) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, "missing required params: from, body"),
      );
      return;
    }
    const seq = simOutbox.seq;
    simInject({
      from: String(p.from),
      body: String(p.body),
      name: p.name ? String(p.name) : undefined,
      chatType: p.groupJid ? "group" : "direct",
      groupJid: p.groupJid ? String(p.groupJid) : undefined,
      groupSubject: p.groupSubject ? String(p.groupSubject) : undefined,
      senderPhone: p.senderPhone ? String(p.senderPhone) : undefined,
      selfE164: p.selfE164 ? String(p.selfE164) : undefined,
      accountId: p.accountId ? String(p.accountId) : undefined,
    });
    // Return immediately with seq — don't await agent processing
    respond(true, { ok: true, seq });
  },

  "sim.replies": async ({ params, respond }) => {
    if (!isSimMode()) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, "sim mode not active"),
      );
      return;
    }
    const p = params as Record<string, unknown>;
    const afterSeq = typeof p.afterSeq === "number" ? p.afterSeq : 0;
    const timeoutMs = typeof p.timeoutMs === "number" ? p.timeoutMs : 30_000;
    const start = Date.now();

    // Poll for new outbox entries after the given seq
    while (Date.now() - start < timeoutMs) {
      const entries = simOutbox.after(afterSeq);
      if (entries.length > 0) {
        // Wait a beat for trailing messages (agent may send DM + group)
        await new Promise((r) => setTimeout(r, 2000));
        respond(true, { messages: simOutbox.after(afterSeq) });
        return;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    respond(true, { messages: [], timeout: true });
  },

  "sim.outbox": async ({ params, respond }) => {
    const p = params as Record<string, unknown>;
    const afterSeq = typeof p.afterSeq === "number" ? p.afterSeq : 0;
    respond(true, { messages: simOutbox.after(afterSeq), seq: simOutbox.seq });
  },

  "sim.clear": async ({ respond }) => {
    simOutbox.clear();
    respond(true, { ok: true });
  },
};
