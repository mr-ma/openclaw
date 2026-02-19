/**
 * Sim transport — drop-in replacement for Baileys-backed WhatsApp I/O.
 *
 * Inbound:  call `simInject(params)` to push a message through the same
 *           `onMessage` pipeline that real WhatsApp messages follow.
 * Outbound: every `sendMessage` / `sendPoll` is captured in `simOutbox`
 *           instead of hitting WhatsApp servers.
 *
 * Activate via `OPENCLAW_SIM=1` env or `channels.whatsapp.sim: true` in config.
 */

import type { WebInboundMessage, WebListenerCloseReason } from "../inbound/types.js";
import type { ActiveWebListener, ActiveWebSendOptions } from "../active-listener.js";
import type { PollInput } from "../../polls.js";
import { triggerMessageReceivedHook, hasMessageHooks } from "../../hooks/internal-hooks.js";

// ── Shared state via globalThis ──────────────────────────────────────────────
// The whatsapp extension loads this module via Jiti (runtime TS loader) while
// gateway server-methods load it via native ESM — creating two module instances.
// Using globalThis ensures both instances share the same outbox and handler map.

export type SimOutboxEntry = {
  seq: number;
  to: string;
  text: string;
  ts: number;
  mediaUrl?: string;
};

type SimGlobalState = {
  handlers: Map<string, (msg: WebInboundMessage) => Promise<void>>;
  outbox: SimOutboxEntry[];
  seq: number;
};

const _g = globalThis as unknown as { __openclawSim?: SimGlobalState };
const _state: SimGlobalState = (_g.__openclawSim ??= {
  handlers: new Map(),
  outbox: [],
  seq: 0,
});

// ── Outbox ──────────────────────────────────────────────────────────────────

export const simOutbox = {
  push(to: string, text: string, mediaUrl?: string): SimOutboxEntry {
    const entry: SimOutboxEntry = { seq: ++_state.seq, to, text, ts: Date.now(), mediaUrl };
    _state.outbox.push(entry);
    console.log(`[sim] → ${to}: ${text.slice(0, 120)}`);
    return entry;
  },
  /** Return entries whose seq is strictly greater than `afterSeq`. */
  after(afterSeq = 0): SimOutboxEntry[] {
    return _state.outbox.filter((e) => e.seq > afterSeq);
  },
  all(): SimOutboxEntry[] {
    return [..._state.outbox];
  },
  clear(): void {
    _state.outbox.length = 0;
    _state.seq = 0;
  },
  get seq(): number {
    return _state.seq;
  },
};

export function simInject(params: {
  from: string;
  body: string;
  name?: string;
  chatType?: "direct" | "group";
  groupJid?: string;
  groupSubject?: string;
  senderPhone?: string;
  selfE164?: string;
  accountId?: string;
}): { seq: number; promise: Promise<void> } {
  const accountId = params.accountId ?? "default";
  const handler = _state.handlers.get(accountId);
  if (!handler) {
    throw new Error(`[sim] no handler registered for account "${accountId}"`);
  }

  const isGroup = params.chatType === "group" || Boolean(params.groupJid);
  const conversationId = isGroup ? params.groupJid! : params.from;
  const senderE164 = isGroup ? (params.senderPhone ?? params.from) : params.from;

  const msg: WebInboundMessage = {
    id: `sim-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    from: conversationId,
    conversationId,
    to: params.selfE164 ?? "+10000000000",
    accountId,
    body: params.body,
    pushName: params.name,
    timestamp: Math.floor(Date.now() / 1000),
    chatType: isGroup ? "group" : "direct",
    chatId: conversationId,
    senderJid: senderE164.replace("+", "") + "@s.whatsapp.net",
    senderE164,
    senderName: params.name,
    groupSubject: isGroup ? (params.groupSubject ?? "Sim Group") : undefined,
    selfE164: params.selfE164 ?? "+10000000000",
    sendComposing: async () => {},
    reply: async (text: string) => {
      simOutbox.push(conversationId, text);
    },
    sendMedia: async (payload: any) => {
      const caption = payload.caption ?? "";
      const mediaType = payload.image ? "image" : payload.audio ? "audio" : payload.video ? "video" : payload.document ? "document" : "unknown";
      const mediaUrl = `sim://media/${mediaType}/${Date.now()}`;
      simOutbox.push(conversationId, caption, mediaUrl);
    },
  };

  const seq = simOutbox.seq;

  // Dispatch message:received hooks (same as Baileys monitor does)
  const promise = (async () => {
    if (hasMessageHooks()) {
      try {
        const hookResult = await triggerMessageReceivedHook({
          from: conversationId,
          body: params.body,
          chatType: isGroup ? "group" : "direct",
          chatId: conversationId,
          senderName: params.name,
          senderE164: senderE164,
          accountId,
          timestamp: Math.floor(Date.now() / 1000),
          groupSubject: isGroup ? (params.groupSubject ?? "Sim Group") : undefined,
          reply: async (text: string) => {
            simOutbox.push(conversationId, text);
          },
        });

        if (hookResult.blocked) {
          if (hookResult.reply) {
            // Reply to the conversation (same as Baileys monitor's reply())
            simOutbox.push(conversationId, hookResult.reply);
          }
          return; // Don't pass to agent
        }

        if (hookResult.modifiedContent !== undefined) {
          msg.body = hookResult.modifiedContent;
        }
      } catch (hookErr) {
        console.error(`[sim] hook error (non-fatal): ${String(hookErr)}`);
      }
    }

    await handler(msg);
  })();

  return { seq, promise };
}

// ── Listener factory (replaces monitorWebInbox) ─────────────────────────────

export async function simMonitorWebInbox(options: {
  verbose: boolean;
  accountId: string;
  authDir: string;
  onMessage: (msg: WebInboundMessage) => Promise<void>;
  [key: string]: unknown;
}): Promise<
  ActiveWebListener & {
    onClose: Promise<WebListenerCloseReason>;
    signalClose?: (reason?: WebListenerCloseReason) => void;
  }
> {
  _state.handlers.set(options.accountId, options.onMessage);
  console.log(`[sim] listener ready (account: ${options.accountId})`);

  let resolveClose!: (reason: WebListenerCloseReason) => void;
  const onClose = new Promise<WebListenerCloseReason>((r) => {
    resolveClose = r;
  });

  return {
    sendMessage: async (
      to: string,
      text: string,
      mediaBuffer?: Buffer,
      _mediaType?: string,
      _options?: ActiveWebSendOptions,
    ) => {
      const mediaUrl = mediaBuffer ? `sim://media/${Date.now()}` : undefined;
      simOutbox.push(to, text, mediaUrl);
      return { messageId: `sim-out-${Date.now()}` };
    },
    sendPoll: async (to: string, poll: PollInput) => {
      simOutbox.push(to, `[poll] ${poll.question}: ${poll.options.join(" | ")}`);
      return { messageId: `sim-poll-${Date.now()}` };
    },
    sendReaction: async () => {},
    sendComposingTo: async () => {},
    close: async () => {
      _state.handlers.delete(options.accountId);
    },
    onClose,
    signalClose: (reason?: WebListenerCloseReason) =>
      resolveClose(reason ?? { status: 0, isLoggedOut: false }),
  };
}

export function isSimMode(): boolean {
  return _state.handlers.size > 0;
}
