// The live side of Chat: one WebSocket per tab to the SameBook relay (a
// Cloudflare Worker), reconnecting by itself. It only carries "something
// changed" news — everything is saved and loaded through the API, so when
// the relay is off or down the chat still works and refreshes every 20 s.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { chatApi, type ChatMessage, type Presence } from "./api";

export type LiveState = "starting" | "live" | "reconnecting" | "polling";

export type LiveEvent =
  | { t: "hello"; user_id: number; presence: Record<string, "online" | "away"> }
  | { t: "presence"; presence: Record<string, "online" | "away"> }
  | { t: "presence.update"; user_id: number; status: Presence }
  | { t: "typing"; conversation_id: number; user_id: number; on: boolean }
  | { t: "msg.new"; conversation_id: number; conversation?: { kind: string; title: string | null }; message: ChatMessage }
  | { t: "msg.edit"; conversation_id: number; message: ChatMessage }
  | { t: "msg.delete"; conversation_id: number; message_id: number }
  | { t: "msg.react"; conversation_id: number; message_id: number; reactions: { emoji: string; users: number[] }[] }
  | { t: "conv.read"; conversation_id: number; user_id: number; message_id: number }
  | { t: "conv.new"; conversation_id: number }
  | { t: "conv.update"; conversation_id: number }
  | { t: "conv.removed"; conversation_id: number }
  | { t: "signal"; from: number; data: unknown }
  | { t: "meeting.update"; meeting_id: number }
  | { t: "meeting.notes"; meeting_id: number; notes: string; notes_by: string; notes_at: string; by: number }
  | { t: "meeting.knock"; meeting_id: number; title: string; conversation_id: number | null; guest: { id: number; name: string } }
  | { t: "meeting.guest"; meeting_id: number; guest: { id: number; name: string; status: string }; by: string }
  | { t: "meeting.soon"; meeting_id: number; title: string; kind: "voice" | "video"; start: string; minutes: number; conversation_id: number | null }
  | { t: "guest.decision"; meeting_id: number; status: string; by: string }
  | { t: "pong" };

type Listener = (e: LiveEvent) => void;

const PING_MS = 25_000;
const AWAY_AFTER_MS = 2 * 60_000;
const TYPING_TTL_MS = 6_000;

class ChatLive {
  private ws: WebSocket | null = null;
  private listeners = new Set<Listener>();
  private watchers = new Set<() => void>();
  private retry = 0;
  private retryTimer: number | null = null;
  private pingTimer: number | null = null;
  private awayTimer: number | null = null;
  private running = false;
  /** Bumped on every start/stop, so a connect from an earlier start gives up. */
  private gen = 0;
  private status: "online" | "away" = "online";

  state: LiveState = "starting";
  pollSeconds = 90;
  /** Why the server has live updates off (shown on the badge). */
  offReason: string | null = null;
  me: number | null = null;
  presence = new Map<number, Presence>();
  /** conversation id → (user id → until) */
  typing = new Map<number, Map<number, number>>();
  /** The chat open on screen (so it doesn't ring or count as unread). */
  viewing: number | null = null;
  /** Unread messages across chats (muted ones excluded) — for the sidebar badge and tab title. */
  unread = 0;
  muted = new Set<number>();
  private version = 0;

  // ── store plumbing (for useSyncExternalStore) ────────────────────────────
  subscribe = (fn: () => void) => {
    this.watchers.add(fn);
    return () => {
      this.watchers.delete(fn);
    };
  };
  snapshot = () => this.version;
  private changed() {
    this.version++;
    this.watchers.forEach((fn) => fn());
  }

  on(fn: Listener) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit(e: LiveEvent) {
    this.listeners.forEach((fn) => {
      try {
        fn(e);
      } catch {
        // one broken listener must not stop the others
      }
    });
  }

  // ── connection ───────────────────────────────────────────────────────────
  start(me: number) {
    this.me = me;
    if (this.running) return;
    this.running = true;
    this.gen++;
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("online", this.onOnline);
    this.connect();
    this.refreshUnread();
  }

  stop() {
    this.running = false;
    this.gen++;
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("online", this.onOnline);
    this.clearTimers();
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.close(1000, "bye");
    } catch {
      // already closed
    }
  }

  private clearTimers() {
    if (this.retryTimer) window.clearTimeout(this.retryTimer);
    if (this.pingTimer) window.clearInterval(this.pingTimer);
    if (this.awayTimer) window.clearTimeout(this.awayTimer);
    this.retryTimer = this.pingTimer = this.awayTimer = null;
  }

  private setState(s: LiveState) {
    if (this.state === s) return;
    this.state = s;
    this.changed();
  }

  private async connect() {
    if (!this.running) return;
    const gen = this.gen;
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) return; // already connected or connecting
    let info;
    try {
      info = await chatApi.live();
    } catch {
      if (gen === this.gen) this.scheduleRetry();
      return;
    }
    // Stopped (or stopped and started again) while we waited: that start connects itself.
    if (!this.running || gen !== this.gen || this.ws) return;
    this.pollSeconds = info?.poll_seconds || 90;
    this.offReason = info?.live ? null : info?.reason || null;
    if (!info?.live) {
      // Live updates aren't set up on this server: the chat page polls instead.
      this.setState("polling");
      return;
    }
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${info.live.url}?token=${encodeURIComponent(info.live.token)}`);
    } catch {
      this.scheduleRetry();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.retry = 0;
      this.setState("live");
      if (this.pingTimer) window.clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => this.send({ t: "ping" }), PING_MS);
      if (document.hidden) this.onVisibility();
      // Anything missed while disconnected: the page reloads its lists.
      this.emit({ t: "conv.update", conversation_id: 0 });
      this.refreshUnread();
    };
    ws.onmessage = (m) => {
      let e: LiveEvent;
      try {
        e = JSON.parse(String(m.data));
      } catch {
        return;
      }
      this.handle(e);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.pingTimer) window.clearInterval(this.pingTimer);
      this.pingTimer = null;
      this.presence.clear();
      this.changed();
      this.scheduleRetry();
    };
    ws.onerror = () => {
      // onclose follows and handles the retry
    };
  }

  private scheduleRetry() {
    if (!this.running) return;
    this.setState(this.state === "polling" ? "polling" : "reconnecting");
    // Back off patiently: each try asks the server (and its database) again.
    // A hidden tab waits until it's shown again (onVisibility reconnects).
    if (this.retryTimer) window.clearTimeout(this.retryTimer);
    if (document.hidden) return;
    const wait = [2000, 5000, 15000, 30000, 60000, 120000, 300000][Math.min(this.retry++, 6)];
    this.retryTimer = window.setTimeout(() => this.connect(), wait + Math.round(Math.random() * 500));
  }

  private onOnline = () => {
    if (!this.ws && this.running) {
      this.retry = 0;
      this.connect();
    }
  };

  /**
   * Away when the tab has been hidden for 2 minutes; back online when it shows.
   * "On screen or not" goes at once: when hidden, new messages and calls also
   * come as phone notifications (the phone may freeze this page).
   */
  private onVisibility = () => {
    this.send({ t: "screen", v: !document.hidden });
    if (document.hidden) {
      if (this.awayTimer) window.clearTimeout(this.awayTimer);
      this.awayTimer = window.setTimeout(() => this.setStatus("away"), AWAY_AFTER_MS);
    } else {
      if (this.awayTimer) window.clearTimeout(this.awayTimer);
      this.awayTimer = null;
      this.setStatus("online");
      if (!this.ws && this.running && this.state !== "polling") {
        this.retry = 0;
        this.connect();
      }
    }
  };

  private setStatus(s: "online" | "away") {
    if (this.status === s) return;
    this.status = s;
    this.send({ t: "status", s });
  }

  send(obj: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(obj));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  /** "I'm typing in this chat" to its other members (at most every 3 s). */
  private lastTyping = new Map<number, number>();
  typingIn(conversationId: number, to: number[], on = true) {
    const now = Date.now();
    if (on && now - (this.lastTyping.get(conversationId) || 0) < 3000) return;
    this.lastTyping.set(conversationId, on ? now : 0);
    this.send({ t: "typing", conversation_id: conversationId, to: to.filter((id) => id !== this.me), on });
  }

  whoIsTyping(conversationId: number): number[] {
    const m = this.typing.get(conversationId);
    if (!m) return [];
    const now = Date.now();
    return [...m.entries()].filter(([, until]) => until > now).map(([id]) => id);
  }

  presenceOf(userId: number | null | undefined): Presence {
    return (userId && this.presence.get(userId)) || "offline";
  }

  private handle(e: LiveEvent) {
    switch (e.t) {
      case "hello":
      case "presence":
        this.presence = new Map(Object.entries(e.presence).map(([k, v]) => [Number(k), v]));
        if (this.me) this.presence.set(this.me, "online");
        this.changed();
        break;
      case "presence.update":
        if (e.status === "offline") this.presence.delete(e.user_id);
        else this.presence.set(e.user_id, e.status);
        this.changed();
        break;
      case "typing": {
        const m = this.typing.get(e.conversation_id) || new Map<number, number>();
        if (e.on) m.set(e.user_id, Date.now() + TYPING_TTL_MS);
        else m.delete(e.user_id);
        this.typing.set(e.conversation_id, m);
        this.changed();
        window.setTimeout(() => this.changed(), TYPING_TTL_MS + 50);
        break;
      }
      case "msg.new": {
        // Their message arrived: they've stopped typing.
        const sender = e.message?.sender?.id;
        if (sender) this.typing.get(e.conversation_id)?.delete(sender);
        const mine = sender === this.me;
        const watching = this.viewing === e.conversation_id && !document.hidden;
        if (!mine && !watching && !this.muted.has(e.conversation_id) && e.message?.kind !== "SYSTEM") {
          this.unread++;
          this.changed();
        }
        break;
      }
      case "conv.read":
        if (e.user_id === this.me) this.refreshUnreadSoon();
        break;
      case "conv.new":
      case "conv.removed":
        this.refreshUnreadSoon();
        break;
      default:
        break;
    }
    this.emit(e);
  }

  // ── unread badge ────────────────────────────────────────────────────────
  private unreadTimer: number | null = null;
  refreshUnreadSoon() {
    if (this.unreadTimer) window.clearTimeout(this.unreadTimer);
    this.unreadTimer = window.setTimeout(() => this.refreshUnread(), 1200);
  }
  async refreshUnread() {
    try {
      const u = await chatApi.unread();
      this.unread = u.total;
      this.muted = new Set(u.muted || []);
      this.changed();
    } catch {
      // keep the last count
    }
  }
  /** The Chat page knows the exact numbers while it's open. */
  setUnread(total: number, muted: number[]) {
    if (total === this.unread && muted.length === this.muted.size && muted.every((id) => this.muted.has(id))) return;
    this.unread = total;
    this.muted = new Set(muted);
    this.changed();
  }
}

export const chatLive = new ChatLive();

/** Re-renders when presence, typing, unread or the connection state change. */
export function useLive() {
  useSyncExternalStore(chatLive.subscribe, chatLive.snapshot);
  return chatLive;
}

/** Runs the handler for every live event while the component is mounted. */
export function useLiveEvent(handler: (e: LiveEvent) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => chatLive.on((e) => ref.current(e)), []);
}
