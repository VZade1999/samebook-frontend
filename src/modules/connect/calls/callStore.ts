// 1-to-1 voice and video calls. The two browsers connect straight to each
// other (WebRTC); the set-up messages (offer, answer, network candidates)
// travel through the live relay, and the server only records the call
// (ringing → answered → ended) as a chat message. One call at a time per tab.
//
// Roles are fixed so the two sides never talk over each other: the person
// who ANSWERS makes the offer (they know when their camera and mic are
// ready); the caller replies. Reconnecting (ICE restart) is also driven by
// the answering side.
import { useSyncExternalStore } from "react";
import { type CallConfig, type CallInfo, type ChatMessage, type IceServer, apiError, chatApi, clientId } from "../api";
import { type LiveEvent, chatLive } from "../live";
import { ringback, ringtone } from "./tones";
import { pushOnHere } from "../push";

/** This tab's id, so the call set-up reaches the one tab that took the call. */
export const DEVICE = clientId().slice(0, 40);

export type Phase = "idle" | "incoming" | "outgoing" | "connecting" | "active" | "ended";
export type Quality = "good" | "weak" | "poor";

export interface Peer {
  id: number;
  name: string;
}

export interface CallView {
  phase: Phase;
  messageId: number | null;
  conversationId: number | null;
  kind: "voice" | "video";
  peer: Peer | null;
  iAmCaller: boolean;
  /** When the call was answered (this device's clock), for the timer. */
  answeredAt: number | null;
  local: MediaStream | null;
  remote: MediaStream | null;
  muted: boolean;
  camera: boolean;
  sharing: boolean;
  peerMuted: boolean;
  peerCamera: boolean;
  peerSharing: boolean;
  quality: Quality | null;
  reconnecting: boolean;
  minimized: boolean;
  lowData: boolean;
  canSwitchCamera: boolean;
  /** "Ringing…", "No answer", "Call ended · 4:12" … */
  note: string | null;
}

const IDLE: CallView = {
  phase: "idle",
  messageId: null,
  conversationId: null,
  kind: "voice",
  peer: null,
  iAmCaller: false,
  answeredAt: null,
  local: null,
  remote: null,
  muted: false,
  camera: false,
  sharing: false,
  peerMuted: false,
  peerCamera: false,
  peerSharing: false,
  quality: null,
  reconnecting: false,
  minimized: false,
  lowData: false,
  canSwitchCamera: false,
  note: null,
};

const RING_SECONDS = 45;
/** After answering, the two browsers have this long to connect. */
const CONNECT_SECONDS = 25;
/** A dropped connection gets this long to come back before the call ends (a network switch takes a few seconds). */
const RECONNECT_SECONDS = 30;
const ENDED_SHOW_MS = 1800;

type Signal = {
  call: number;
  from_device: string;
  to_device: string;
  k: "offer" | "answer" | "ice" | "bye" | "restart";
  sdp?: RTCSessionDescriptionInit;
  cands?: RTCIceCandidateInit[];
};

const mediaError = (e: any, what: string) => {
  const n = e?.name || "";
  if (n === "NotAllowedError" || n === "SecurityError") return `Allow the ${what} in your browser to make calls (the lock icon next to the address).`;
  if (n === "NotFoundError" || n === "OverconstrainedError") return `No ${what} found on this device.`;
  if (n === "NotReadableError") return `The ${what} is busy in another app.`;
  return `Couldn't start the ${what}.`;
};

class CallStore {
  private view: CallView = IDLE;
  private watchers = new Set<() => void>();

  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private ice: IceServer[] = [{ urls: ["stun:stun.cloudflare.com:3478"] }];
  private peerDevice: string | null = null;
  private offerer = false;
  private mic: MediaStreamTrack | null = null;
  private cam: MediaStreamTrack | null = null;
  private screen: MediaStreamTrack | null = null;
  private facing: "user" | "environment" = "user";
  private remoteStream: MediaStream | null = null;
  private pendingRemote: RTCIceCandidateInit[] = [];
  private outCands: RTCIceCandidateInit[] = [];
  private candTimer: number | null = null;
  private timers = new Set<number>();
  private statsTimer: number | null = null;
  private lastLoss: { lost: number; recv: number } | null = null;
  private poorStreak = 0;
  private goodStreak = 0;
  private autoLow = false;
  private stopTone: (() => void) | null = null;
  private notice: Notification | null = null;
  private everConnected = false;
  private reconnectSince: number | null = null;
  /** Calls this tab already rang for / declined, so a repeat event doesn't ring again. */
  private seen = new Set<number>();
  config: CallConfig | null = null;
  /** Busy elsewhere (in a group call): set by the group-call engine. */
  alsoBusy: () => boolean = () => false;

  constructor() {
    chatLive.on((e) => this.onLive(e));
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
  private set(patch: Partial<CallView>) {
    this.view = { ...this.view, ...patch };
    this.watchers.forEach((fn) => fn());
  }
  get busy() {
    return this.view.phase !== "idle" && this.view.phase !== "ended";
  }

  async loadConfig() {
    if (this.config) return this.config;
    try {
      this.config = await chatApi.callConfig();
    } catch {
      this.config = { available: false, relay: false, ring_seconds: RING_SECONDS, reason: "Couldn't check calls" };
    }
    this.set({});
    return this.config;
  }

  private later(fn: () => void, ms: number) {
    const t = window.setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
    return t;
  }

  // ── starting a call ─────────────────────────────────────────────────────
  /** Rings the other person of a 1-to-1 chat. Throws a message to show if it can't. */
  async start(conversationId: number, peer: Peer, kind: "voice" | "video") {
    if (this.busy || this.alsoBusy()) throw new Error("You're already in a call.");
    if (chatLive.state !== "live") throw new Error("Calls need the live connection. Wait for the green Live badge and try again.");
    this.reset();
    this.set({ ...IDLE, phase: "outgoing", conversationId, peer, kind, iAmCaller: true, note: "Starting…" });
    try {
      await this.openMedia(kind === "video");
    } catch (e: any) {
      this.reset();
      throw new Error(e?.message || "Couldn't start the microphone.");
    }
    let started: { message: ChatMessage; ice_servers: IceServer[] };
    try {
      started = await chatApi.startCall(conversationId, kind, DEVICE);
    } catch (e) {
      this.reset();
      throw new Error(apiError(e, "Couldn't start the call."));
    }
    // Hung up while the request was on its way.
    if (this.view.phase !== "outgoing") {
      chatApi.endCall(started.message.id).catch(() => undefined);
      return;
    }
    this.seen.add(started.message.id);
    this.ice = started.ice_servers?.length ? started.ice_servers : this.ice;
    this.set({ messageId: started.message.id, note: "Ringing…" });
    this.stopTone = ringback();
    this.later(() => {
      if (this.view.phase === "outgoing" && this.view.messageId === started.message.id) this.hangup("no_answer");
    }, RING_SECONDS * 1000);
  }

  // ── someone calls this tab ──────────────────────────────────────────────
  private incoming(m: ChatMessage, conversationTitle?: string | null) {
    const c = m.call;
    if (!c || c.status !== "ringing" || !m.sender || this.seen.has(m.id)) return;
    this.seen.add(m.id);
    if (this.busy || this.alsoBusy()) {
      // Already on a call here: tell the caller we're busy.
      chatApi.declineCall(m.id, true).catch(() => undefined);
      return;
    }
    this.reset();
    this.set({
      ...IDLE,
      phase: "incoming",
      messageId: m.id,
      conversationId: m.conversation_id,
      kind: c.kind,
      peer: { id: m.sender.id, name: m.sender.name || conversationTitle || "A colleague" },
      note: c.kind === "video" ? "Incoming video call" : "Incoming voice call",
    });
    this.peerDevice = c.devices?.caller || null;
    this.stopTone = ringtone();
    // With phone notifications on here, the service worker shows it instead.
    if (document.hidden && !pushOnHere() && typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        this.notice = new Notification(`${m.sender.name} is calling`, { body: c.kind === "video" ? "Video call — open SameBook to answer" : "Voice call — open SameBook to answer", tag: `samebook-call-${m.id}`, requireInteraction: true });
        this.notice.onclick = () => window.focus();
      } catch {
        // phones only allow notifications from a service worker
      }
    }
    // The caller gives up after RING_SECONDS; stop ringing a little after, whatever happens.
    this.later(() => {
      if (this.view.phase === "incoming" && this.view.messageId === m.id) this.finish("Missed call");
    }, (RING_SECONDS + 5) * 1000);
  }

  /** Answer: with video for a video call unless `voiceOnly`. */
  async accept(voiceOnly = false) {
    const id = this.view.messageId;
    if (this.view.phase !== "incoming" || !id) return;
    this.stopRinging();
    this.set({ phase: "connecting", note: "Connecting…" });
    try {
      await this.openMedia(this.view.kind === "video" && !voiceOnly);
    } catch (e: any) {
      chatApi.declineCall(id).catch(() => undefined);
      this.finish(e?.message || "Couldn't start the microphone.");
      return;
    }
    let answered: { message: ChatMessage; ice_servers: IceServer[] };
    try {
      answered = await chatApi.answerCall(id, DEVICE);
    } catch (e) {
      this.finish(apiError(e, "This call has ended."));
      return;
    }
    this.ice = answered.ice_servers?.length ? answered.ice_servers : this.ice;
    this.peerDevice = answered.message.call?.devices?.caller || this.peerDevice;
    this.answeredNow();
    this.connectDeadline();
    this.offerer = true;
    await this.makeConnection();
    try {
      await this.sendOffer();
    } catch {
      this.hangup("failed");
    }
  }

  async decline() {
    const id = this.view.messageId;
    if (this.view.phase !== "incoming" || !id) return;
    this.finish(null);
    chatApi.declineCall(id).catch(() => undefined);
  }

  // ── ending ──────────────────────────────────────────────────────────────
  async hangup(reason: "hangup" | "no_answer" | "failed" | "lost" = "hangup") {
    const id = this.view.messageId;
    const phase = this.view.phase;
    if (phase === "idle" || phase === "ended") return;
    this.signal("bye");
    const talked = this.view.answeredAt ? Math.round((Date.now() - this.view.answeredAt) / 1000) : null;
    this.finish(
      reason === "no_answer"
        ? "No answer"
        : reason === "failed"
          ? "Couldn't connect. One of you may be on a network that blocks calls."
          : reason === "lost"
            ? "The connection was lost"
            : talked != null
              ? `Call ended · ${fmt(talked)}`
              : "Call ended",
    );
    if (id) chatApi.endCall(id, reason).catch(() => undefined);
  }

  private onPageHide = () => {
    const id = this.view.messageId;
    if (!id || !this.busy || this.view.phase === "incoming") return;
    this.signal("bye");
    chatApi.endCallOnExit(id, "hangup");
  };

  /** Closes everything; shows `note` for a moment (null = close at once). */
  private finish(note: string | null) {
    this.stopRinging();
    this.closeMedia();
    if (!note) {
      this.reset();
      return;
    }
    this.set({ phase: "ended", note, local: null, remote: null, reconnecting: false, quality: null });
    const id = this.view.messageId;
    this.later(() => {
      if (this.view.phase === "ended" && this.view.messageId === id) this.reset();
    }, ENDED_SHOW_MS);
  }

  private reset() {
    this.stopRinging();
    this.closeMedia();
    this.timers.forEach((t) => window.clearTimeout(t));
    this.timers.clear();
    this.peerDevice = null;
    this.offerer = false;
    this.everConnected = false;
    this.reconnectSince = null;
    this.autoLow = false;
    this.poorStreak = this.goodStreak = 0;
    this.lastLoss = null;
    this.view = { ...IDLE };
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

  // ── what the server and the other side say ─────────────────────────────
  private onLive(e: LiveEvent) {
    if (e.t === "msg.new" && e.message?.kind === "CALL") {
      const m = e.message;
      if (m.sender?.id !== chatLive.me) this.incoming(m, e.conversation?.title);
      return;
    }
    if (e.t === "msg.edit" && e.message?.kind === "CALL" && e.message.id === this.view.messageId) {
      this.callChanged(e.message.call || null);
      return;
    }
    if (e.t === "signal") this.onSignal(e.from, e.data as Signal);
  }

  private callChanged(c: CallInfo | null) {
    if (!c) return;
    const phase = this.view.phase;
    if (phase === "incoming") {
      // Answered on another device, or the caller gave up: stop ringing here.
      if (c.status !== "ringing") this.finish(c.status === "ongoing" ? null : "Missed call");
      return;
    }
    if (phase === "outgoing") {
      if (c.status === "ongoing") {
        this.stopRinging();
        this.peerDevice = c.devices?.callee || this.peerDevice;
        this.answeredNow();
        this.set({ phase: "connecting", note: "Connecting…" });
        this.connectDeadline();
      } else if (c.status === "declined") {
        this.finish(c.reason === "busy" ? `${this.view.peer?.name || "They"} is on another call` : "Declined");
      } else if (c.status !== "ringing") {
        this.finish("Call ended");
      }
      return;
    }
    if ((phase === "connecting" || phase === "active") && !["ringing", "ongoing"].includes(c.status)) {
      const t = c.duration ?? (this.view.answeredAt ? Math.round((Date.now() - this.view.answeredAt) / 1000) : null);
      this.finish(t != null ? `Call ended · ${fmt(t)}` : "Call ended");
    }
  }

  /** The timer runs from the answer, on this device's clock (the server's clock may differ). */
  private answeredNow() {
    if (!this.view.answeredAt) this.set({ answeredAt: Date.now() });
  }

  /** Both browsers get CONNECT_SECONDS to find a way to each other. */
  private connectDeadline() {
    const id = this.view.messageId;
    this.later(() => {
      if (this.view.messageId === id && this.view.phase === "connecting" && !this.everConnected) this.hangup("failed");
    }, CONNECT_SECONDS * 1000);
  }

  private async onSignal(from: number, s: Signal) {
    if (!s || s.call !== this.view.messageId || s.to_device !== DEVICE || from !== this.view.peer?.id) return;
    if (this.peerDevice && s.from_device !== this.peerDevice && s.k !== "offer") return;
    try {
      switch (s.k) {
        case "offer": {
          if (this.offerer) return;
          // The offer can beat the server's "answered" news here.
          if (this.view.phase === "outgoing") {
            this.stopRinging();
            this.peerDevice = s.from_device;
            this.answeredNow();
            this.set({ phase: "connecting", note: "Connecting…" });
            this.connectDeadline();
          }
          if (this.peerDevice !== s.from_device) return;
          if (!this.pc) await this.makeConnection();
          const pc = this.pc!;
          await pc.setRemoteDescription(s.sdp!);
          this.attachLocalTracks();
          await this.flushRemoteCandidates();
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          this.signal("answer", { sdp: pc.localDescription!.toJSON() });
          break;
        }
        case "answer":
          if (!this.offerer || !this.pc) return;
          await this.pc.setRemoteDescription(s.sdp!);
          await this.flushRemoteCandidates();
          break;
        case "ice":
          for (const c of s.cands || []) {
            if (this.pc?.remoteDescription) await this.pc.addIceCandidate(c).catch(() => undefined);
            else this.pendingRemote.push(c);
          }
          break;
        case "restart":
          if (this.offerer) await this.sendOffer(true);
          break;
        case "bye":
          if (this.busy) {
            const t = this.view.answeredAt ? Math.round((Date.now() - this.view.answeredAt) / 1000) : null;
            this.finish(t != null && this.everConnected ? `Call ended · ${fmt(t)}` : "Call ended");
          }
          break;
      }
    } catch {
      if (s.k === "offer" || s.k === "answer") this.hangup("failed");
    }
  }

  private signal(k: Signal["k"], extra: Partial<Signal> = {}) {
    const to = this.view.peer?.id;
    if (!to || !this.view.messageId || !this.peerDevice) return false;
    return chatLive.send({ t: "signal", to, data: { call: this.view.messageId, from_device: DEVICE, to_device: this.peerDevice, k, ...extra } });
  }

  // ── the connection ──────────────────────────────────────────────────────
  private async makeConnection() {
    const pc = new RTCPeerConnection({ iceServers: this.ice as RTCIceServer[], bundlePolicy: "max-bundle" });
    this.pc = pc;
    this.remoteStream = new MediaStream();
    this.set({ remote: this.remoteStream });
    pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      // Sent in small batches: fewer relay messages.
      this.outCands.push(e.candidate.toJSON());
      if (!this.candTimer)
        this.candTimer = window.setTimeout(() => {
          this.candTimer = null;
          const cands = this.outCands.splice(0);
          if (cands.length) this.signal("ice", { cands });
        }, 150);
    };
    pc.ontrack = (e) => {
      const rs = this.remoteStream!;
      if (!rs.getTracks().includes(e.track)) rs.addTrack(e.track);
      this.set({ remote: rs });
    };
    pc.onconnectionstatechange = () => this.onConnectionState();
    pc.ondatachannel = (e) => this.useChannel(e.channel);
    if (this.offerer) {
      const audio = pc.addTransceiver("audio", { direction: "sendrecv" });
      const video = pc.addTransceiver("video", { direction: "sendrecv" });
      await audio.sender.replaceTrack(this.mic);
      await video.sender.replaceTrack(this.screen || this.cam);
      this.useChannel(pc.createDataChannel("state"));
    }
    this.applyVideoLimits();
  }

  /** The caller's side: its mic and camera go on the transceivers the offer made. */
  private attachLocalTracks() {
    const pc = this.pc;
    if (!pc) return;
    for (const t of pc.getTransceivers()) {
      const kind = t.receiver.track?.kind;
      if (kind !== "audio" && kind !== "video") continue;
      if (t.direction === "recvonly" || t.direction === "inactive") t.direction = "sendrecv";
      t.sender.replaceTrack(kind === "audio" ? this.mic : this.screen || this.cam).catch(() => undefined);
    }
    this.applyVideoLimits();
  }

  private async sendOffer(restart = false) {
    const pc = this.pc;
    if (!pc) return;
    const offer = await pc.createOffer(restart ? { iceRestart: true } : undefined);
    await pc.setLocalDescription(offer);
    this.signal("offer", { sdp: pc.localDescription!.toJSON() });
  }

  private async flushRemoteCandidates() {
    const pc = this.pc;
    if (!pc?.remoteDescription) return;
    for (const c of this.pendingRemote.splice(0)) await pc.addIceCandidate(c).catch(() => undefined);
  }

  private onConnectionState() {
    const pc = this.pc;
    if (!pc) return;
    const s = pc.connectionState;
    if (s === "connected") {
      this.everConnected = true;
      this.reconnectSince = null;
      if (!this.view.answeredAt) this.set({ answeredAt: Date.now() });
      this.set({ phase: "active", note: null, reconnecting: false });
      this.startStats();
      this.sendState();
      return;
    }
    if (s === "disconnected" || s === "failed") {
      if (!this.everConnected) {
        if (s === "failed") this.hangup("failed");
        return;
      }
      this.set({ reconnecting: true });
      if (this.reconnectSince) return; // already trying
      this.reconnectSince = Date.now();
      // Try a fresh route (e.g. Wi-Fi → mobile data), driven by the answering
      // side. Asked again every few seconds: the live relay may itself be
      // reconnecting after the network change, and lose the first try.
      const since = this.reconnectSince;
      const id = this.view.messageId;
      const kick = () => {
        if (!this.pc || this.view.messageId !== id || this.reconnectSince !== since || this.pc.connectionState === "connected") return;
        if (Date.now() - since >= RECONNECT_SECONDS * 1000) {
          this.hangup("lost");
          return;
        }
        if (this.offerer) this.sendOffer(true).catch(() => undefined);
        else this.signal("restart");
        this.later(kick, 4000);
      };
      this.later(kick, s === "failed" ? 0 : 2500);
    }
  }

  // ── mute / camera / screen ──────────────────────────────────────────────
  private useChannel(ch: RTCDataChannel) {
    this.dc = ch;
    ch.onopen = () => this.sendState();
    ch.onmessage = (e) => {
      try {
        const m = JSON.parse(String(e.data));
        if (m?.k === "state") this.set({ peerMuted: !!m.muted, peerCamera: !!m.camera, peerSharing: !!m.sharing });
      } catch {
        // ignore
      }
    };
  }

  private sendState() {
    if (this.dc?.readyState !== "open") return;
    const v = this.view;
    try {
      this.dc.send(JSON.stringify({ k: "state", muted: v.muted, camera: v.camera, sharing: v.sharing }));
    } catch {
      // closing
    }
  }

  private async openMedia(video: boolean) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't make calls. Use Chrome, Edge, Firefox or Safari.");
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      this.mic = s.getAudioTracks()[0] || null;
    } catch (e) {
      throw new Error(mediaError(e, "microphone"));
    }
    if (video) {
      try {
        this.cam = await this.cameraTrack();
      } catch {
        // No camera (or not allowed): carry on as a voice call.
        this.cam = null;
      }
    }
    this.set({ camera: !!this.cam, local: this.localStream(), canSwitchCamera: await this.hasTwoCameras() });
  }

  private async cameraTrack() {
    const s = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 }, facingMode: this.facing },
    });
    return s.getVideoTracks()[0];
  }

  private async hasTwoCameras() {
    try {
      return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput").length > 1;
    } catch {
      return false;
    }
  }

  private localStream() {
    const v = this.screen || this.cam;
    return v ? new MediaStream([v]) : null;
  }

  private videoSender(): RTCRtpSender | null {
    return this.pc?.getTransceivers().find((t) => t.receiver.track?.kind === "video")?.sender || null;
  }

  private async showVideo() {
    await this.videoSender()
      ?.replaceTrack(this.screen || this.cam)
      .catch(() => undefined);
    this.set({ local: this.localStream(), camera: !!this.cam, sharing: !!this.screen });
    this.applyVideoLimits();
    this.sendState();
  }

  toggleMute() {
    if (!this.mic) return;
    const muted = !this.view.muted;
    this.mic.enabled = !muted;
    this.set({ muted });
    this.sendState();
  }

  async toggleCamera() {
    if (this.cam) {
      this.cam.stop();
      this.cam = null;
    } else {
      try {
        this.cam = await this.cameraTrack();
      } catch (e) {
        throw new Error(mediaError(e, "camera"));
      }
    }
    await this.showVideo();
    this.set({ canSwitchCamera: !!this.cam && (await this.hasTwoCameras()) });
  }

  async switchCamera() {
    if (!this.cam) return;
    this.facing = this.facing === "user" ? "environment" : "user";
    const old = this.cam;
    try {
      this.cam = await this.cameraTrack();
      old.stop();
    } catch {
      this.facing = this.facing === "user" ? "environment" : "user";
      return;
    }
    await this.showVideo();
  }

  get canShare() {
    return typeof navigator !== "undefined" && !!navigator.mediaDevices && "getDisplayMedia" in navigator.mediaDevices && !window.matchMedia("(hover: none)").matches;
  }

  async toggleShare() {
    if (this.screen) {
      this.screen.stop();
      this.screen = null;
      await this.showVideo();
      return;
    }
    let s: MediaStream;
    try {
      s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 15 } }, audio: false });
    } catch {
      return; // picked "Cancel"
    }
    const t = s.getVideoTracks()[0];
    if (!t) return;
    try {
      t.contentHint = "detail";
    } catch {
      // older browsers
    }
    t.onended = () => {
      if (this.screen === t) {
        this.screen = null;
        this.showVideo();
      }
    };
    this.screen = t;
    await this.showVideo();
  }

  setMinimized(minimized: boolean) {
    this.set({ minimized });
  }

  setLowData(lowData: boolean) {
    this.set({ lowData });
    this.applyVideoLimits();
  }

  /** Lighter video on weak networks or in "low data" mode; sharp text for a shared screen. */
  private applyVideoLimits() {
    const sender = this.videoSender();
    if (!sender?.track) return;
    const p = sender.getParameters();
    if (!p.encodings?.length) return; // not negotiated yet; called again when it is
    const low = this.view.lowData || this.autoLow;
    const e = p.encodings[0];
    if (this.screen) {
      e.maxBitrate = low ? 600_000 : 1_500_000;
      e.maxFramerate = 15;
      e.scaleResolutionDownBy = 1;
    } else {
      e.maxBitrate = low ? 250_000 : 900_000;
      e.maxFramerate = low ? 15 : 30;
      e.scaleResolutionDownBy = low ? 2 : 1;
    }
    sender.setParameters(p).catch(() => undefined);
  }

  // ── call quality ────────────────────────────────────────────────────────
  private startStats() {
    if (this.statsTimer) return;
    this.statsTimer = window.setInterval(() => this.sampleStats(), 3000);
    this.later(() => this.applyVideoLimits(), 500);
  }

  private async sampleStats() {
    const pc = this.pc;
    if (!pc) return;
    let rtt: number | null = null;
    let lost = 0;
    let recv = 0;
    try {
      const stats = await pc.getStats();
      stats.forEach((r: any) => {
        if (r.type === "candidate-pair" && r.state === "succeeded" && r.nominated && typeof r.currentRoundTripTime === "number") rtt = r.currentRoundTripTime;
        if (r.type === "inbound-rtp" && r.kind === "audio") {
          lost += Number(r.packetsLost || 0);
          recv += Number(r.packetsReceived || 0);
        }
      });
    } catch {
      return;
    }
    let loss = 0;
    if (this.lastLoss) {
      const dl = lost - this.lastLoss.lost;
      const dr = recv - this.lastLoss.recv;
      loss = dl + dr > 0 ? Math.max(0, dl) / (dl + dr) : 0;
    }
    this.lastLoss = { lost, recv };
    const r = rtt ?? 0;
    const quality: Quality = r > 0.6 || loss > 0.08 ? "poor" : r > 0.3 || loss > 0.03 ? "weak" : "good";
    // Two poor readings in a row: send lighter video until it's been good for a while.
    if (quality === "poor") {
      this.goodStreak = 0;
      if (++this.poorStreak >= 2 && !this.autoLow) {
        this.autoLow = true;
        this.applyVideoLimits();
      }
    } else if (quality === "good") {
      this.poorStreak = 0;
      if (++this.goodStreak >= 5 && this.autoLow) {
        this.autoLow = false;
        this.applyVideoLimits();
      }
    }
    if (quality !== this.view.quality) this.set({ quality });
  }

  private closeMedia() {
    if (this.statsTimer) window.clearInterval(this.statsTimer);
    this.statsTimer = null;
    if (this.candTimer) window.clearTimeout(this.candTimer);
    this.candTimer = null;
    this.outCands = [];
    this.pendingRemote = [];
    try {
      this.dc?.close();
    } catch {
      // closed
    }
    this.dc = null;
    try {
      this.pc?.close();
    } catch {
      // closed
    }
    this.pc = null;
    [this.mic, this.cam, this.screen].forEach((t) => t?.stop());
    this.mic = this.cam = this.screen = null;
    this.remoteStream = null;
  }
}

const fmt = (sec: number) => {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(m % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${m}:${String(s % 60).padStart(2, "0")}`;
};

export const callStore = new CallStore();

/** Re-renders on every change to the call. */
export const useCall = () => useSyncExternalStore(callStore.subscribe, callStore.snapshot);
