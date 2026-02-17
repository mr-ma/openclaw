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

// ── Outbox ──────────────────────────────────────────────────────────────────

export type SimOutboxEntry = {
  seq: number;
  to: string;
  text: string;
  ts: number;
  mediaUrl?: string;
};

let _seq = 0;
const _outbox: SimOutboxEntry[] = [];

export const simOutbox = {
  push(to: string, text: string, mediaUrl?: string): SimOutboxEntry {
    const entry: SimOutboxEntry = { seq: ++_seq, to, text, ts: Date.now(), mediaUrl };
    _outbox.push(entry);
    console.log(`[sim] → ${to}: ${text.slice(0, 120)}`);
    return entry;
  },
  /** Return entries whose seq is strictly greater than `afterSeq`. */
  after(afterSeq = 0): SimOutboxEntry[] {
    return _outbox.filter((e) => e.seq > afterSeq);
  },
  all(): SimOutboxEntry[] {
    return [..._outbox];
  },
  clear(): void {
    _outbox.length = 0;
    _seq = 0;
  },
  get seq(): number {
    return _seq;
  },
};

// ── Handler registry (inbound injection) ────────────────────────────────────

const _handlers = new Map<string, (msg: WebInboundMessage) => Promise<void>>();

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
  const handler = _handlers.get(accountId);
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
    reply: async () => {},
    sendMedia: async () => {},
  };

  const seq = simOutbox.seq;
  const promise = handler(msg);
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
  _handlers.set(options.accountId, options.onMessage);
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
      _handlers.delete(options.accountId);
    },
    onClose,
    signalClose: (reason?: WebListenerCloseReason) =>
      resolveClose(reason ?? { status: 0, isLoggedOut: false }),
  };
}

export function isSimMode(): boolean {
  return _handlers.size > 0;
}
