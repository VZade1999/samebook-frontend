// Group calls. Everyone connects to Cloudflare's meeting server (SFU), not to
// each other: each tab keeps ONE connection to it, sends its own mic (and
// camera / screen when on) up once, and pulls down everyone else's.
//
// Our server records who is in the call (a chat message of kind CALL, mode
// "sfu") and passes the set-up steps on to Cloudflare (only it holds the app
// secret). Which tracks each person is sending, and whether they're muted,
// goes tab to tab through the live relay as small "gstate" messages — so
// turning a camera on or off never touches the database.
//
// Every step that renegotiates the connection runs one at a time (Cloudflare
// requires it, and so does WebRTC).
import { useSyncExternalStore } from "react";
import { StorageService } from "@/storage";
import { type CallInfo, type ChatMessage, type GroupCallEntry, type IceServer, apiError, chatApi } from "../api";
import { type LiveEvent, chatLive } from "../live";
import { DEVICE, callStore } from "./callStore";
import { cameraTrack, canShareScreen, hasTwoCameras, mediaError, micTrack, screenTrack } from "./media";
import { ringtone } from "./tones";
import { pushOnHere } from "../push";

export type GroupPhase = "idle" | "ringing" | "joining" | "active" | "ended";
export type Quality = "good" | "weak" | "poor";

/** One person on the call screen. */
export interface Tile {
  id: number;
  /** "You" for yourself. */
  name: string;
  /** The real name, for the initials. */
  fullName: string;
  me: boolean;
  video: MediaStream | null;
  screen: MediaStream | null;
  muted: boolean;
  camera: boolean;
  sharing: boolean;
  speaking: boolean;
  /** In the call, but their sound isn't here yet. */
  waiting: boolean;
}

export interface GroupView {
  phase: GroupPhase;
  callId: number | null;
  conversationId: number | null;
  /** The group's name. */
  title: string;
  kind: "voice" | "video";
  /** Ringing: who started the call. */
  by: string | null;
  startedAt: number | null;
  /** You first, then the others in the order they joined. */
  tiles: Tile[];
  /** The others' voices (each played by its own <audio>). */
  voices: { id: number; stream: MediaStream }[];
  muted: boolean;
  camera: boolean;
  sharing: boolean;
  lowData: boolean;
  minimized: boolean;
  canSwitchCamera: boolean;
  quality: Quality | null;
  reconnecting: boolean;
  note: string | null;
}

const IDLE: GroupView = {
  phase: "idle",
  callId: null,
  conversationId: null,
  title: "",
  kind: "voice",
  by: null,
  startedAt: null,
  tiles: [],
  voices: [],
  muted: false,
  camera: false,
  sharing: false,
  lowData: false,
  minimized: false,
  canSwitchCamera: false,
  quality: null,
  reconnecting: false,
  note: null,
};

/** The connection to the meeting server gets this long to come up. */
const CONNECT_SECONDS = 20;
/** A dropped connection gets this long to come back (as a fresh session) before we give up. */
const RECONNECT_SECONDS = 40;
const ENDED_SHOW_MS = 1800;
/** A track that isn't ready on the meeting server yet is asked for again, this many times. */
const PULL_TRIES = 6;
/** Someone whose state we haven't heard within this long is asked for it again. */
const ASK_AFTER_MS = 6000;
const TICK_MS = 500;
/** A voice this loud (average over a second, 0–1) counts as talking; the tile stays lit this long after. */
const LOUD = 0.02;
const SPEAK_HOLD_MS = 1500;

/** What someone says about themselves: their session, name, track names and mute. */
interface PeerState {
  s: string;
  name: string;
  a: string | null;
  v: string | null;
  sc: string | null;
  muted: boolean;
}

interface Pulled {
  mid: string;
  track: MediaStreamTrack | null;
}

interface Remote {
  u: number;
  d: string;
  s: string;
  t: string;
  state: PeerState | null;
  pulled: Map<string, Pulled>;
  pending: Set<string>;
  tries: Map<string, number>;
  audio: MediaStream | null;
  video: MediaStream | null;
  screen: MediaStream | null;
  speaking: boolean;
  loudAt: number;
  addedAt: number;
  asked: number;
  askedAt: number;
}

type GSignal = {
  gc: number;
  k: "gstate";
  from_device: string;
  to_device: string;
  s: string;
  name: string;
  a: string | null;
  v: string | null;
  sc: string | null;
  muted: boolean;
  want?: boolean;
};

const TRACK_NAME = /^[a-z0-9-]{1,40}$/;
const trackOrNull = (v: unknown) => (typeof v === "string" && TRACK_NAME.test(v) ? v : null);

/** The signed-in person's name, for the others' screens. */
const myName = (): string => {
  try {
    const u = JSON.parse(new StorageService().getItem(StorageService.STORAGE_KEYS.USER_DETAILS) || "{}");
    const full = [u?.firstName || u?.first_name, u?.lastName || u?.last_name].filter(Boolean).join(" ").trim();
    return (full || u?.name || u?.email || "Colleague").slice(0, 80);
  } catch {
    return "Colleague";
  }
};

const statusOf = (e: any) => Number(e?.response?.status || 0);

/**
 * How the engine reaches our server and the live relay: as a signed-in
 * colleague (the app), or as a meeting guest on the join-link page.
 */
export interface CallLink {
  /** The app's own engine: rings for group calls, and keeps 1-to-1 calls out while busy. */
  app: boolean;
  me(): number;
  name(): string;
  liveReady(): boolean;
  send(msg: unknown): boolean;
  onLive(fn: (e: LiveEvent) => void): void;
  join(callId: number, device: string): Promise<GroupCallEntry>;
  leave(callId: number, device: string, reason?: "hangup" | "lost"): Promise<unknown>;
  leaveOnExit(callId: number, device: string): void;
  renewPass(callId: number, device: string): Promise<{ pass: string; expires_in: number }>;
  media<T>(op: "push" | "pull" | "answer" | "close", body: Record<string, unknown>): Promise<T>;
}

const appLink: CallLink = {
  app: true,
  me: () => chatLive.me || 0,
  name: myName,
  liveReady: () => chatLive.state === "live",
  send: (m) => chatLive.send(m),
  onLive: (fn) => {
    chatLive.on(fn);
  },
  join: (id, device) => chatApi.joinGroupCall(id, device),
  leave: (id, device, reason) => chatApi.leaveGroupCall(id, device, reason),
  leaveOnExit: (id, device) => chatApi.leaveGroupCallOnExit(id, device),
  renewPass: (id, device) => chatApi.renewCallPass(id, device),
  media: (op, body) => chatApi.media(op, body),
};

export class GroupCall {
  private view: GroupView = IDLE;
  private watchers = new Set<() => void>();

  private pc: RTCPeerConnection | null = null;
  private ice: IceServer[] = [{ urls: ["stun:stun.cloudflare.com:3478"] }];
  private session: string | null = null;
  private pass: string | null = null;
  private passUntil = 0;
  private call: CallInfo | null = null;
  private me = 0;
  private mic: MediaStreamTrack | null = null;
  private cam: MediaStreamTrack | null = null;
  private screen: MediaStreamTrack | null = null;
  private camStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private facing: "user" | "environment" = "user";
  /** My own transceivers and the names their tracks have on the meeting server. */
  private out: { a: RTCRtpTransceiver | null; v: RTCRtpTransceiver | null; s: RTCRtpTransceiver | null } = { a: null, v: null, s: null };
  private outNames: { a: string | null; v: string | null; s: string | null } = { a: null, v: null, s: null };
  private seq = 0;
  private remotes = new Map<number, Remote>();
  /** States that arrived before the roster showed that person. */
  private early = new Map<number, PeerState>();
  /** Pulled track → whose and which. */
  private midInfo = new Map<string, { u: number; s: string; name: string }>();
  /** Pulled tracks to stop on the next sync (people who left or rejoined). */
  private closing = new Set<string>();
  private chain: Promise<unknown> = Promise.resolve();
  private syncTimer: number | null = null;
  private names = new Map<number, string>();
  private timers = new Set<number>();
  private ticker: number | null = null;
  private ticks = 0;
  private selfLoudAt = 0;
  /** Each voice's running sound energy, to work out how loud it was over the last second. */
  private energy = new Map<string, { e: number; d: number }>();
  private stopTone: (() => void) | null = null;
  private notice: Notification | null = null;
  private seen = new Set<number>();
  private everConnected = false;
  private reconnectSince: number | null = null;
  private rejoining = false;
  private lastLoss: { lost: number; recv: number } | null = null;
  private poorStreak = 0;
  private goodStreak = 0;
  private autoLow = false;
  private sizeForLimits = 0;
  /** Bumped by reset(): async work from an earlier call stops when it sees a different number. */
  private gen = 0;

  constructor(private readonly link: CallLink = appLink) {
    link.onLive((e) => this.onLive(e));
    // A 1-to-1 call can't ring through while you're in a group call, and the other way round.
    if (link.app) callStore.alsoBusy = () => this.busy;
    if (typeof window !== "undefined") window.addEventListener("pagehide", this.onPageHide);
  }

  // ── store plumbing ──────────────────────────────────────────────────────
  subscribe = (fn: () => void) => {
    this.watchers.add(fn);
    return () => {
      this.watchers.delete(fn);
    };
  };
  snapshot = () => this.view;
  get state() {
    return this.view;
  }
  private set(patch: Partial<GroupView>) {
    this.view = { ...this.view, ...patch };
    this.watchers.forEach((fn) => fn());
  }
  /** In a group call (joining or joined). */
  get busy() {
    return this.view.phase === "joining" || this.view.phase === "active";
  }
  get canShare() {
    return canShareScreen();
  }

  /** Names for people's tiles (from the chat's member list). */
  remember(people: { id: number; name: string }[]) {
    for (const p of people) if (p.id && p.name) this.names.set(p.id, p.name);
  }

  private later(fn: () => void, ms: number) {
    const t = window.setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
    return t;
  }

  // ── starting and joining ────────────────────────────────────────────────
  /** Starts a call in a group (or joins the one already going there). */
  start(conversationId: number, title: string, kind: "voice" | "video") {
    return this.enter(() => chatApi.startGroupCall(conversationId, kind, DEVICE), { conversationId, title, kind }, kind === "video");
  }

  /** Joins a group call from its card in the chat. */
  join(callId: number, conversationId: number, title: string, kind: "voice" | "video", withVideo = kind === "video") {
    return this.enter(() => this.link.join(callId, DEVICE), { conversationId, title, kind }, withVideo);
  }

  /** Joins the call that's ringing. */
  accept(withVideo: boolean) {
    const v = this.view;
    if (v.phase !== "ringing" || !v.callId || !v.conversationId) return Promise.resolve();
    return this.join(v.callId, v.conversationId, v.title, v.kind, withVideo);
  }

  /** Stops the ringing (the call carries on without you; join later from the chat). */
  ignore() {
    if (this.view.phase === "ringing") this.reset();
  }

  private async enter(request: () => Promise<GroupCallEntry>, info: { conversationId: number; title: string; kind: "voice" | "video" }, video: boolean) {
    if (this.busy || (this.link.app && callStore.busy)) throw new Error("You're already in a call.");
    if (!this.link.liveReady()) throw new Error("Calls need the live connection. Wait for the green Live badge and try again.");
    this.reset();
    const gen = this.gen;
    this.me = this.link.me();
    this.set({ ...IDLE, phase: "joining", conversationId: info.conversationId, title: info.title || "Group call", kind: info.kind, note: "Joining…" });
    try {
      await this.openMedia(video);
    } catch (e: any) {
      this.reset();
      throw new Error(e?.message || "Couldn't start the microphone.");
    }
    let entry: GroupCallEntry;
    try {
      entry = await request();
    } catch (e) {
      this.reset();
      throw new Error(apiError(e, "Couldn't join the call."));
    }
    if (gen !== this.gen) {
      // Left while the request was on its way.
      if (!entry.ended) this.link.leave(entry.message.id, DEVICE).catch(() => undefined);
      return;
    }
    if (entry.ended || !entry.pass || !entry.session_id) {
      this.finish("That call has ended");
      return;
    }
    this.seen.add(entry.message.id);
    this.useEntry(entry);
    this.set({ callId: entry.message.id, startedAt: Date.parse(entry.message.call?.started_at || "") || Date.now(), kind: entry.message.call?.kind || info.kind });
    this.applyRoster(entry.message.call || null);
    try {
      await this.connect(gen);
    } catch {
      if (gen === this.gen) this.leave("failed");
    }
  }

  private useEntry(entry: GroupCallEntry) {
    this.pass = entry.pass || null;
    this.passUntil = Date.now() + (entry.expires_in || 1800) * 1000;
    this.session = entry.session_id || null;
    if (entry.ice_servers?.length) this.ice = entry.ice_servers;
  }

  // ── leaving ─────────────────────────────────────────────────────────────
  leave(reason: "hangup" | "failed" | "lost" = "hangup") {
    const id = this.view.callId;
    const phase = this.view.phase;
    if (phase === "idle" || phase === "ended") return;
    if (phase === "ringing") {
      this.reset();
      return;
    }
    this.finish(
      reason === "failed" ? "Couldn't connect to the call. Your network may block calls." : reason === "lost" ? "The connection was lost" : "You left the call",
    );
    if (id) this.link.leave(id, DEVICE, reason === "lost" ? "lost" : "hangup").catch(() => undefined);
  }

  private onPageHide = () => {
    const id = this.view.callId;
    if (id && this.busy) this.link.leaveOnExit(id, DEVICE);
  };

  /** Closes everything; shows `note` for a moment (null = close at once). */
  private finish(note: string | null) {
    this.gen++; // anything still on its way for this call stops
    this.stopRinging();
    this.closeMedia();
    if (!note) {
      this.reset();
      return;
    }
    const id = this.view.callId;
    this.set({ phase: "ended", note, tiles: [], voices: [], reconnecting: false, quality: null });
    this.later(() => {
      if (this.view.phase === "ended" && this.view.callId === id) this.reset();
    }, ENDED_SHOW_MS);
  }

  private reset() {
    this.gen++;
    this.stopRinging();
    this.closeMedia();
    this.timers.forEach((t) => window.clearTimeout(t));
    this.timers.clear();
    this.everConnected = false;
    this.reconnectSince = null;
    this.rejoining = false;
    this.autoLow = false;
    this.poorStreak = this.goodStreak = 0;
    this.lastLoss = null;
    this.call = null;
    this.session = this.pass = null;
    this.passUntil = 0;
    this.early.clear();
    this.view = { ...IDLE, lowData: this.view.lowData };
    this.watchers.forEach((fn) => fn());
  }

  private stopRinging() {
    this.stopTone?.();
    this.stopTone = null;
    try {
      this.notice?.close();
    } catch {
      // gone already
    }
    this.notice = null;
  }

  // ── news from the server and the other tabs ────────────────────────────
  private onLive(e: LiveEvent) {
    if (e.t === "msg.new" && e.message?.kind === "CALL" && e.message.call?.mode === "sfu") {
      this.ring(e.message, e.conversation?.title);
      return;
    }
    if (e.t === "msg.edit" && e.message?.kind === "CALL" && e.message.id === this.view.callId) {
      this.applyRoster(e.message.call || null);
      return;
    }
    if (e.t === "signal") {
      this.onSignal(e.from, e.data as GSignal);
      return;
    }
    // The live connection came back (e.g. after a network switch): tell everyone where we are again.
    if (e.t === "hello" && this.view.phase === "active" && this.everConnected) {
      this.announce(true);
      return;
    }
    if (e.t === "conv.removed" && e.conversation_id === this.view.conversationId && this.view.phase !== "idle") {
      this.finish(this.busy ? "You're no longer in this group" : null);
    }
  }

  /** A group call started: ring here unless you're busy, it's yours, or the chat is muted. */
  private ring(m: ChatMessage, title?: string | null) {
    const c = m.call;
    if (!this.link.app || !c || c.status !== "ongoing" || this.seen.has(m.id)) return;
    this.seen.add(m.id);
    const me = chatLive.me;
    if (!me || m.sender?.id === me || (c.members || []).some((x) => x.u === me)) return;
    if (this.busy || callStore.busy || this.view.phase === "ringing" || chatLive.muted.has(m.conversation_id)) return;
    this.reset();
    if (m.sender) this.names.set(m.sender.id, m.sender.name);
    this.call = c;
    const who = m.sender?.name || "A colleague";
    const group = title || "your group";
    this.set({
      ...IDLE,
      phase: "ringing",
      callId: m.id,
      conversationId: m.conversation_id,
      title: title || "Group call",
      kind: c.kind,
      by: who,
      startedAt: Date.parse(c.started_at) || Date.now(),
    });
    this.stopTone = ringtone();
    // With phone notifications on here, the service worker shows it instead.
    if (document.hidden && !pushOnHere() && typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        this.notice = new Notification(`${who} started a ${c.kind === "video" ? "video" : "voice"} call`, {
          body: `In ${group} — open SameBook to join`,
          tag: `samebook-gcall-${m.id}`,
        });
        this.notice.onclick = () => window.focus();
      } catch {
        // phones only allow notifications from a service worker
      }
    }
    const secs = callStore.config?.group_ring_seconds || 30;
    this.later(() => {
      if (this.view.phase === "ringing" && this.view.callId === m.id) this.reset();
    }, secs * 1000);
  }

  /** Who is in the call now (from the server). */
  private applyRoster(c: CallInfo | null) {
    if (!c || c.mode !== "sfu") return;
    this.call = c;
    const phase = this.view.phase;
    const members = c.members || [];
    if (phase === "ringing") {
      // Over, or I joined it on another device: stop ringing.
      if (c.status !== "ongoing" || members.some((m) => m.u === this.link.me())) this.reset();
      return;
    }
    if (!this.busy) return;
    if (c.status !== "ongoing") {
      this.finish("The call has ended");
      return;
    }
    const mine = members.find((m) => m.u === this.me);
    if (this.session && !this.rejoining) {
      if (!mine) {
        // The server dropped us (it thought our page had gone, e.g. during a
        // network blip): get back in. Being taken out of the group arrives
        // separately (conv.removed) and ends the call here.
        if (this.everConnected) this.rejoin();
        else this.finish("You're no longer in this call");
        return;
      }
      if (mine.d !== DEVICE) {
        this.finish("You joined this call on another device");
        return;
      }
    }
    const here = new Set<number>();
    for (const m of members) {
      if (m.u === this.me) continue;
      here.add(m.u);
      let r = this.remotes.get(m.u);
      if (r && r.s !== m.s) {
        // They rejoined (new connection): what we pulled from the old one is gone.
        this.drop(r);
        r = undefined;
      }
      if (!r) {
        const now = Date.now();
        r = {
          u: m.u,
          d: m.d,
          s: m.s,
          t: m.t,
          state: null,
          pulled: new Map(),
          pending: new Set(),
          tries: new Map(),
          audio: null,
          video: null,
          screen: null,
          speaking: false,
          loudAt: 0,
          addedAt: now,
          asked: 0,
          askedAt: now,
        };
        const st = this.early.get(m.u);
        if (st && st.s === m.s) r.state = st;
        this.remotes.set(m.u, r);
      } else {
        r.d = m.d;
        r.t = m.t;
      }
    }
    for (const [u, r] of this.remotes) {
      if (!here.has(u)) {
        this.drop(r);
        this.remotes.delete(u);
      }
    }
    this.render();
    this.applyVideoLimits();
    this.syncSoon();
  }

  /** Forget what we pulled from this person (stopped on the next sync). */
  private drop(r: Remote) {
    for (const p of r.pulled.values()) {
      this.closing.add(p.mid);
      this.midInfo.delete(p.mid);
    }
    r.pulled.clear();
    r.pending.clear();
    r.audio = r.video = r.screen = null;
  }

  private onSignal(from: number, s: GSignal) {
    if (!s || s.k !== "gstate" || s.gc !== this.view.callId || s.to_device !== DEVICE || !this.busy) return;
    const st: PeerState = {
      s: String(s.s || ""),
      name: String(s.name || "").slice(0, 80),
      a: trackOrNull(s.a),
      v: trackOrNull(s.v),
      sc: trackOrNull(s.sc),
      muted: !!s.muted,
    };
    if (st.name) this.names.set(from, st.name);
    const r = this.remotes.get(from);
    if (r && r.s === st.s) r.state = st;
    else this.early.set(from, st);
    // They've just arrived and want to know about us.
    if (s.want && this.everConnected) this.announce(false, { u: from, d: String(s.from_device || "") });
    this.render();
    this.syncSoon();
  }

  /** Tells the others (or one person) my session, tracks and mute — `want` asks them to say theirs back. */
  private announce(want: boolean, only?: { u: number; d: string }) {
    const callId = this.view.callId;
    if (!callId || !this.session) return;
    const base = {
      gc: callId,
      k: "gstate" as const,
      from_device: DEVICE,
      s: this.session,
      name: this.link.name(),
      a: this.out.a ? this.outNames.a : null,
      v: this.out.v ? this.outNames.v : null,
      sc: this.out.s ? this.outNames.s : null,
      muted: this.view.muted,
      ...(want ? { want: true } : {}),
    };
    const to = only ? [only] : (this.call?.members || []).filter((m) => m.u !== this.me).map((m) => ({ u: m.u, d: m.d }));
    for (const t of to) if (t.u && t.d) this.link.send({ t: "signal", to: t.u, data: { ...base, to_device: t.d } });
  }

  // ── the connection to the meeting server ───────────────────────────────
  /** One renegotiation at a time. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.catch(() => undefined).then(fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** A request to the meeting server (through our server), with a fresh call pass. */
  private async media<T>(op: "push" | "pull" | "answer" | "close", body: Record<string, unknown>): Promise<T> {
    await this.freshPass();
    try {
      return await this.link.media<T>(op, { ...body, pass: this.pass });
    } catch (e) {
      if (statusOf(e) !== 419) throw e;
      this.passUntil = 0;
      await this.freshPass();
      return this.link.media<T>(op, { ...body, pass: this.pass });
    }
  }

  private async freshPass() {
    if (this.pass && Date.now() < this.passUntil - 60_000) return;
    const id = this.view.callId;
    if (!id) throw new Error("Not in a call");
    try {
      const r = await this.link.renewPass(id, DEVICE);
      this.pass = r.pass;
      this.passUntil = Date.now() + r.expires_in * 1000;
    } catch (e) {
      if (statusOf(e) === 410) this.finish("You're no longer in this call");
      throw e;
    }
  }

  private newName(prefix: "a" | "v" | "s") {
    return prefix === "a" ? "a" : `${prefix}${++this.seq}`;
  }

  /** Opens the connection, sends my tracks up, waits until it's through, then tells the others. */
  private async connect(gen: number) {
    if (gen !== this.gen) return; // the call ended while we were joining
    const pc = new RTCPeerConnection({ iceServers: this.ice as RTCIceServer[], bundlePolicy: "max-bundle" });
    this.pc = pc;
    pc.ontrack = (e) => this.onTrack(e);
    pc.onconnectionstatechange = () => this.onConnectionState(pc);
    this.out = { a: null, v: null, s: null };
    const adds: { t: RTCRtpTransceiver; name: string }[] = [];
    if (this.mic) {
      this.out.a = pc.addTransceiver(this.mic, { direction: "sendonly" });
      this.outNames.a = this.newName("a");
      adds.push({ t: this.out.a, name: this.outNames.a });
    }
    if (this.cam) {
      this.out.v = pc.addTransceiver(this.cam, { direction: "sendonly" });
      this.outNames.v = this.newName("v");
      adds.push({ t: this.out.v, name: this.outNames.v });
    }
    if (this.screen) {
      this.out.s = pc.addTransceiver(this.screen, { direction: "sendonly" });
      this.outNames.s = this.newName("s");
      adds.push({ t: this.out.s, name: this.outNames.s });
    }
    await this.serial(async () => {
      await pc.setLocalDescription(await pc.createOffer());
      const r = await this.media<{ sdp: string | null }>("push", {
        sdp: pc.localDescription!.sdp,
        tracks: adds.map((x) => ({ mid: x.t.mid, name: x.name })),
      });
      if (!r.sdp) throw new Error("The call server didn't answer");
      await pc.setRemoteDescription({ type: "answer", sdp: r.sdp });
    });
    await this.connected(pc, CONNECT_SECONDS * 1000);
    if (gen !== this.gen || pc !== this.pc) return;
    this.everConnected = true;
    this.reconnectSince = null;
    this.set({ phase: "active", note: null, reconnecting: false });
    // Camera or screen switched on while we were still connecting.
    const cam = this.cam;
    const screen = this.screen;
    if (cam && !this.out.v) await this.serial(() => this.pushTrack("v", cam)).catch(() => undefined);
    if (screen && !this.out.s) await this.serial(() => this.pushTrack("s", screen)).catch(() => undefined);
    this.applyVideoLimits(true);
    this.startTicker();
    this.announce(true);
    this.render();
    this.syncSoon();
  }

  /** Resolves once the connection is up; fails if it can't get there in time. */
  private connected(pc: RTCPeerConnection, ms: number) {
    return new Promise<void>((resolve, reject) => {
      if (pc.connectionState === "connected") return resolve();
      const done = (ok: boolean) => {
        window.clearTimeout(timer);
        pc.removeEventListener("connectionstatechange", check);
        if (ok) resolve();
        else reject(new Error("couldn't connect"));
      };
      const check = () => {
        if (pc.connectionState === "connected") done(true);
        else if (pc.connectionState === "failed" || pc.connectionState === "closed") done(false);
      };
      const timer = window.setTimeout(() => done(false), ms);
      pc.addEventListener("connectionstatechange", check);
    });
  }

  private onConnectionState(pc: RTCPeerConnection) {
    if (pc !== this.pc || !this.everConnected) return;
    const s = pc.connectionState;
    if (s === "connected") {
      this.reconnectSince = null;
      if (this.view.reconnecting) this.set({ reconnecting: false });
      return;
    }
    if (s !== "disconnected" && s !== "failed") return;
    this.set({ reconnecting: true });
    if (this.reconnectSince) return;
    const since = (this.reconnectSince = Date.now());
    // A short blip often heals by itself; otherwise reconnect as a fresh session.
    this.later(
      () => {
        if (this.reconnectSince === since && this.pc?.connectionState !== "connected") this.rejoin();
      },
      s === "failed" ? 0 : 4000,
    );
  }

  /** Back into the same call over a new connection (e.g. Wi-Fi → mobile data). */
  private async rejoin() {
    const id = this.view.callId;
    const gen = this.gen;
    if (!id || this.rejoining || !this.busy) return;
    if (!this.reconnectSince) this.reconnectSince = Date.now();
    if (Date.now() - this.reconnectSince > RECONNECT_SECONDS * 1000) {
      this.leave("lost");
      return;
    }
    this.rejoining = true;
    this.set({ reconnecting: true });
    this.closeConnection();
    try {
      const entry = await this.link.join(id, DEVICE);
      if (gen !== this.gen) return;
      if (entry.ended || !entry.pass) {
        this.finish("The call has ended");
        return;
      }
      this.useEntry(entry);
      this.rejoining = false;
      this.applyRoster(entry.message.call || null);
      await this.connect(gen);
    } catch {
      if (gen !== this.gen) return;
      this.rejoining = false;
      this.closeConnection();
      this.later(() => this.rejoin(), 4000);
    }
  }

  /** Brings what we pull in line with what each person sends (batched: one close, one pull). */
  private syncSoon() {
    if (this.syncTimer) return;
    this.syncTimer = window.setTimeout(() => {
      this.syncTimer = null;
      this.serial(() => this.sync()).catch(() => this.later(() => this.syncSoon(), 2000));
    }, 60);
  }

  /** The others' tracks we want: their voice, screen, and camera (not in data-saver mode). */
  private wanted(r: Remote): string[] {
    const st = r.state;
    if (!st || st.s !== r.s) return [];
    return [st.a, this.view.lowData ? null : st.v, st.sc].filter((x): x is string => !!x);
  }

  private async sync() {
    const pc = this.pc;
    if (!pc || !this.everConnected || pc.connectionState !== "connected") return;
    // 1. Stop what nobody sends any more.
    const mids = [...this.closing];
    this.closing.clear();
    for (const r of this.remotes.values()) {
      const want = this.wanted(r);
      for (const [name, p] of r.pulled) {
        if (want.includes(name)) continue;
        mids.push(p.mid);
        this.midInfo.delete(p.mid);
        r.pulled.delete(name);
        if (name.startsWith("v")) r.video = null;
        else if (name.startsWith("s")) r.screen = null;
        else r.audio = null;
      }
    }
    const live = mids.filter((mid) => pc.getTransceivers().some((t) => t.mid === mid && t.currentDirection !== "stopped"));
    if (live.length) await this.closeTracks(pc, live);
    // 2. Pull what's new.
    const asks: { r: Remote; name: string }[] = [];
    for (const r of this.remotes.values()) {
      for (const name of this.wanted(r)) {
        if (!r.pulled.has(name) && !r.pending.has(name) && (r.tries.get(name) || 0) < PULL_TRIES) asks.push({ r, name });
      }
    }
    if (asks.length) await this.pull(pc, asks);
    this.render();
  }

  private async pull(pc: RTCPeerConnection, asks: { r: Remote; name: string }[]) {
    asks.forEach((x) => x.r.pending.add(x.name));
    const retry = () => this.later(() => this.syncSoon(), 1500);
    let res: { renegotiate: boolean; sdp: string | null; tracks: { mid: string | null; session: string | null; name: string | null; error: string | null }[] };
    try {
      res = await this.media("pull", { tracks: asks.map((x) => ({ session: x.r.s, name: x.name, ticket: x.r.t })) });
    } catch {
      asks.forEach((x) => {
        x.r.pending.delete(x.name);
        x.r.tries.set(x.name, (x.r.tries.get(x.name) || 0) + 1);
      });
      retry();
      return;
    }
    let failed = false;
    res.tracks.forEach((t, i) => {
      const x = asks.find((a) => a.r.s === t.session && a.name === t.name) || asks[i];
      if (!x) return;
      x.r.pending.delete(x.name);
      if (t.error || !t.mid) {
        // Usually: they're still connecting. Ask again shortly.
        x.r.tries.set(x.name, (x.r.tries.get(x.name) || 0) + 1);
        failed = true;
        return;
      }
      this.midInfo.set(t.mid, { u: x.r.u, s: x.r.s, name: x.name });
      x.r.pulled.set(x.name, { mid: t.mid, track: null });
    });
    if (res.renegotiate && res.sdp) {
      await pc.setRemoteDescription({ type: "offer", sdp: res.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await this.media("answer", { sdp: pc.localDescription!.sdp });
    }
    if (failed) retry();
  }

  private async closeTracks(pc: RTCPeerConnection, mids: string[]) {
    for (const t of pc.getTransceivers()) {
      if (t.mid && mids.includes(t.mid)) {
        try {
          t.stop();
        } catch {
          // stopped already
        }
      }
    }
    await pc.setLocalDescription(await pc.createOffer());
    try {
      const r = await this.media<{ sdp: string | null }>("close", { mids, sdp: pc.localDescription!.sdp });
      if (r.sdp) await pc.setRemoteDescription({ type: "answer", sdp: r.sdp });
    } catch (e) {
      await pc.setLocalDescription({ type: "rollback" }).catch(() => undefined);
      throw e;
    }
  }

  /** Sends one more of my tracks up (camera or screen). */
  private async pushTrack(key: "v" | "s", track: MediaStreamTrack) {
    const pc = this.pc;
    if (!pc) return;
    const t = pc.addTransceiver(track, { direction: "sendonly" });
    const name = this.newName(key);
    await pc.setLocalDescription(await pc.createOffer());
    try {
      const r = await this.media<{ sdp: string | null }>("push", { sdp: pc.localDescription!.sdp, tracks: [{ mid: t.mid, name }] });
      if (!r.sdp) throw new Error("The call server didn't answer");
      await pc.setRemoteDescription({ type: "answer", sdp: r.sdp });
    } catch (e) {
      await pc.setLocalDescription({ type: "rollback" }).catch(() => undefined);
      try {
        t.stop();
      } catch {
        // fine
      }
      throw e;
    }
    this.out[key] = t;
    this.outNames[key] = name;
    this.applyVideoLimits(true);
  }

  /** Stops sending one of my tracks (camera or screen). */
  private async stopTrack(key: "v" | "s") {
    const pc = this.pc;
    const t = this.out[key];
    this.out[key] = null;
    this.outNames[key] = null;
    if (!pc || !t?.mid) return;
    await this.closeTracks(pc, [t.mid]);
  }

  private onTrack(e: RTCTrackEvent) {
    const mid = e.transceiver?.mid;
    const info = mid ? this.midInfo.get(mid) : null;
    if (!info) return;
    const r = this.remotes.get(info.u);
    if (!r || r.s !== info.s) return;
    const p = r.pulled.get(info.name);
    if (p) p.track = e.track;
    const stream = new MediaStream([e.track]);
    if (info.name.startsWith("v")) r.video = stream;
    else if (info.name.startsWith("s")) r.screen = stream;
    else r.audio = stream;
    this.render();
  }

  // ── what's on screen ────────────────────────────────────────────────────
  private render() {
    if (!this.busy) return;
    const tiles: Tile[] = [
      {
        id: this.me,
        name: "You",
        fullName: this.link.name(),
        me: true,
        video: this.camStream,
        screen: this.screenStream,
        muted: this.view.muted,
        camera: !!this.cam,
        sharing: !!this.screen,
        speaking: !this.view.muted && Date.now() - this.selfLoudAt < SPEAK_HOLD_MS,
        waiting: false,
      },
    ];
    const voices: GroupView["voices"] = [];
    for (const m of this.call?.members || []) {
      if (m.u === this.me) continue;
      const r = this.remotes.get(m.u);
      if (!r) continue;
      const st = r.state && r.state.s === r.s ? r.state : null;
      const name = m.g ? `${m.n || st?.name || "Guest"} (guest)` : st?.name || this.names.get(m.u) || "Colleague";
      tiles.push({
        id: m.u,
        name,
        fullName: name,
        me: false,
        video: r.video,
        screen: r.screen,
        muted: !!st?.muted,
        camera: !!st?.v,
        sharing: !!st?.sc,
        speaking: r.speaking,
        waiting: !r.audio,
      });
      if (r.audio) voices.push({ id: m.u, stream: r.audio });
    }
    this.set({ tiles, voices });
  }

  // ── mute / camera / screen ──────────────────────────────────────────────
  toggleMute() {
    if (!this.mic) return;
    const muted = !this.view.muted;
    this.mic.enabled = !muted;
    this.set({ muted });
    this.render();
    this.announce(false);
  }

  async toggleCamera() {
    if (this.cam) {
      const old = this.cam;
      this.cam = null;
      this.camStream = null;
      this.set({ camera: false, canSwitchCamera: false });
      this.render();
      if (this.view.phase === "active") await this.serial(() => this.stopTrack("v")).catch(() => undefined);
      old.stop();
      this.announce(false);
      return;
    }
    let cam: MediaStreamTrack;
    try {
      cam = await cameraTrack(this.facing, true);
    } catch (e) {
      throw new Error(mediaError(e, "camera"));
    }
    this.cam = cam;
    this.camStream = new MediaStream([cam]);
    this.set({ camera: true, canSwitchCamera: await hasTwoCameras() });
    this.render();
    if (this.view.phase !== "active") return; // sent when the connection opens
    try {
      await this.serial(() => this.pushTrack("v", cam));
    } catch {
      cam.stop();
      this.cam = this.camStream = null;
      this.set({ camera: false });
      this.render();
      throw new Error("Couldn't send your camera — try again");
    }
    this.announce(false);
  }

  /** Front ↔ back camera on phones (same track name, no renegotiation). */
  async switchCamera() {
    if (!this.cam) return;
    this.facing = this.facing === "user" ? "environment" : "user";
    let next: MediaStreamTrack;
    try {
      next = await cameraTrack(this.facing, true);
    } catch {
      this.facing = this.facing === "user" ? "environment" : "user";
      return;
    }
    const old = this.cam;
    await this.out.v?.sender.replaceTrack(next).catch(() => undefined);
    old.stop();
    this.cam = next;
    this.camStream = new MediaStream([next]);
    this.render();
  }

  async toggleShare() {
    if (this.screen) {
      const old = this.screen;
      this.screen = null;
      this.screenStream = null;
      this.set({ sharing: false });
      this.render();
      if (this.view.phase === "active") await this.serial(() => this.stopTrack("s")).catch(() => undefined);
      old.stop();
      this.announce(false);
      return;
    }
    const t = await screenTrack();
    if (!t) return; // picked "Cancel"
    t.onended = () => {
      if (this.screen === t) this.toggleShare().catch(() => undefined);
    };
    this.screen = t;
    this.screenStream = new MediaStream([t]);
    this.set({ sharing: true });
    this.render();
    if (this.view.phase !== "active") return;
    try {
      await this.serial(() => this.pushTrack("s", t));
    } catch {
      t.stop();
      this.screen = this.screenStream = null;
      this.set({ sharing: false });
      this.render();
      throw new Error("Couldn't share your screen — try again");
    }
    this.announce(false);
  }

  setMinimized(minimized: boolean) {
    this.set({ minimized });
  }

  /** Data saver: lighter video out, and the others' cameras paused (voices and shared screens stay). */
  setLowData(lowData: boolean) {
    this.set({ lowData });
    this.applyVideoLimits(true);
    this.render();
    this.syncSoon();
  }

  /** Each person's video gets lighter as the call grows (everyone receives everyone). */
  private applyVideoLimits(force = false) {
    const n = Math.max(2, (this.call?.members || []).length);
    if (!force && n === this.sizeForLimits) return;
    this.sizeForLimits = n;
    const low = this.view.lowData || this.autoLow;
    const set = (t: RTCRtpTransceiver | null, enc: (e: RTCRtpEncodingParameters) => void) => {
      const sender = t?.sender;
      if (!sender?.track) return;
      const p = sender.getParameters();
      if (!p.encodings?.length) return;
      enc(p.encodings[0]);
      sender.setParameters(p).catch(() => undefined);
    };
    set(this.out.v, (e) => {
      e.maxBitrate = low ? 150_000 : n <= 2 ? 900_000 : n <= 4 ? 600_000 : n <= 8 ? 350_000 : 220_000;
      e.maxFramerate = low ? 12 : 24;
      e.scaleResolutionDownBy = low ? 2 : 1;
    });
    set(this.out.s, (e) => {
      e.maxBitrate = low ? 500_000 : 1_200_000;
      e.maxFramerate = 15;
      e.scaleResolutionDownBy = 1;
    });
  }

  // ── who's speaking, call quality, asking quiet people again ────────────
  private startTicker() {
    if (this.ticker) return;
    this.ticker = window.setInterval(() => this.tick(), TICK_MS);
  }

  private async tick() {
    const pc = this.pc;
    if (!pc || this.view.phase !== "active") return;
    this.ticks++;
    const now = Date.now();
    // Never heard from someone: ask again (their first message may have been lost).
    for (const r of this.remotes.values()) {
      if ((!r.state || r.state.s !== r.s) && r.asked < 3 && now - r.askedAt > ASK_AFTER_MS) {
        r.asked++;
        r.askedAt = now;
        this.announce(true, { u: r.u, d: r.d });
      }
    }
    if (this.ticks % 2) return; // the rest once a second
    let stats: RTCStatsReport;
    try {
      stats = await pc.getStats();
    } catch {
      return; // closing
    }
    if (pc !== this.pc) return;
    // Who's talking: each voice's average loudness over the last second (a
    // single reading can miss short words), mine included.
    const byTrack = new Map<string, number>();
    for (const r of this.remotes.values()) for (const p of r.pulled.values()) if (p.track) byTrack.set(p.track.id, r.u);
    let selfLoud = false;
    const loud = new Set<number>();
    stats.forEach((s: any) => {
      const self = s.type === "media-source" && s.kind === "audio";
      if (!self && !(s.type === "inbound-rtp" && s.kind === "audio")) return;
      const key = self ? "self" : String(s.mid ?? s.trackIdentifier ?? s.id);
      const e = Number(s.totalAudioEnergy || 0);
      const d = Number(s.totalSamplesDuration || 0);
      const prev = this.energy.get(key);
      this.energy.set(key, { e, d });
      if (!prev || d <= prev.d || Math.sqrt(Math.max(0, e - prev.e) / (d - prev.d)) < LOUD) return;
      if (self) selfLoud = true;
      else {
        const u = (s.mid != null && this.midInfo.get(String(s.mid))?.u) || byTrack.get(String(s.trackIdentifier || ""));
        if (u) loud.add(u);
      }
    });
    let changed = false;
    for (const r of this.remotes.values()) {
      if (loud.has(r.u)) r.loudAt = now;
      const speaking = now - r.loudAt < SPEAK_HOLD_MS && !r.state?.muted;
      if (speaking !== r.speaking) {
        r.speaking = speaking;
        changed = true;
      }
    }
    const was = now - this.selfLoudAt < SPEAK_HOLD_MS;
    if (selfLoud && !this.view.muted) this.selfLoudAt = now;
    if (was !== now - this.selfLoudAt < SPEAK_HOLD_MS) changed = true;
    if (this.ticks % 6 === 0) this.sampleQuality(stats);
    if (changed) this.render();
  }

  /** Round-trip time and lost sound packets → "Weak / Poor connection", and lighter video when poor. */
  private sampleQuality(stats: RTCStatsReport) {
    let rtt: number | null = null;
    let lost = 0;
    let recv = 0;
    stats.forEach((r: any) => {
      if (r.type === "candidate-pair" && r.state === "succeeded" && r.nominated && typeof r.currentRoundTripTime === "number") rtt = r.currentRoundTripTime;
      if (r.type === "inbound-rtp" && r.kind === "audio") {
        lost += Number(r.packetsLost || 0);
        recv += Number(r.packetsReceived || 0);
      }
    });
    let loss = 0;
    if (this.lastLoss) {
      const dl = lost - this.lastLoss.lost;
      const dr = recv - this.lastLoss.recv;
      loss = dl + dr > 0 ? Math.max(0, dl) / (dl + dr) : 0;
    }
    this.lastLoss = { lost, recv };
    const r = rtt ?? 0;
    const quality: Quality = r > 0.6 || loss > 0.08 ? "poor" : r > 0.3 || loss > 0.03 ? "weak" : "good";
    if (quality === "poor") {
      this.goodStreak = 0;
      if (++this.poorStreak >= 2 && !this.autoLow) {
        this.autoLow = true;
        this.applyVideoLimits(true);
      }
    } else if (quality === "good") {
      this.poorStreak = 0;
      if (++this.goodStreak >= 5 && this.autoLow) {
        this.autoLow = false;
        this.applyVideoLimits(true);
      }
    }
    if (quality !== this.view.quality) this.set({ quality });
  }

  // ── devices ─────────────────────────────────────────────────────────────
  private async openMedia(video: boolean) {
    this.mic = await micTrack();
    if (video) {
      try {
        this.cam = await cameraTrack(this.facing, true);
        this.camStream = new MediaStream([this.cam]);
      } catch {
        // No camera (or not allowed): join with voice only.
        this.cam = null;
      }
    }
    this.set({ camera: !!this.cam, canSwitchCamera: !!this.cam && (await hasTwoCameras()) });
  }

  /** Drops the connection (keeps mic / camera / screen, for a rejoin). */
  private closeConnection() {
    if (this.syncTimer) window.clearTimeout(this.syncTimer);
    this.syncTimer = null;
    try {
      this.pc?.close();
    } catch {
      // closed
    }
    this.pc = null;
    this.everConnected = false;
    this.chain = Promise.resolve();
    this.out = { a: null, v: null, s: null };
    this.midInfo.clear();
    this.closing.clear();
    for (const r of this.remotes.values()) {
      r.pulled.clear();
      r.pending.clear();
      r.tries.clear();
      r.audio = r.video = r.screen = null;
    }
  }

  private closeMedia() {
    if (this.ticker) window.clearInterval(this.ticker);
    this.ticker = null;
    this.closeConnection();
    this.remotes.clear();
    this.energy.clear();
    [this.mic, this.cam, this.screen].forEach((t) => t?.stop());
    this.mic = this.cam = this.screen = null;
    this.camStream = this.screenStream = null;
    this.sizeForLimits = 0;
  }
}

export const groupCall = new GroupCall();

/** Re-renders on every change to the group call. */
export const useGroupCall = () => useSyncExternalStore(groupCall.subscribe, groupCall.snapshot);
