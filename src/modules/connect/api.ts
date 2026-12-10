// Chat & Meetings (add-on "connect"): the API calls, types and file helpers.
import axios from "axios";
import type { AxiosProgressEvent } from "axios";
import api from "@/api/axios";

export type ChatKind = "DIRECT" | "GROUP";
export type Presence = "online" | "away" | "offline";

export interface ChatPerson {
  id: number;
  name: string;
  email: string;
  designation: string | null;
  department: string | null;
  is_me: boolean;
}

export interface ChatOther {
  id: number;
  name: string;
  designation: string | null;
  active: boolean;
}

export interface ChatSummary {
  id: number;
  kind: ChatKind;
  title: string;
  color: string | null;
  description: string | null;
  other: ChatOther | null;
  member_count: number;
  unread: number;
  pinned: boolean;
  muted: boolean;
  role: string;
  last_read_message_id: number;
  last_message: {
    id: number;
    kind: string;
    sender_id: number | null;
    sender_name: string | null;
    preview: string;
    created_at: string | null;
  } | null;
  last_message_at: string | null;
}

export interface ChatMember {
  user_id: number;
  name: string;
  designation: string | null;
  role: "OWNER" | "ADMIN" | "MEMBER";
  active: boolean;
  last_read_message_id: number;
  is_me: boolean;
}

export interface ChatDetail {
  id: number;
  kind: ChatKind;
  title: string;
  description: string | null;
  color: string | null;
  created_at: string | null;
  other: ChatOther | null;
  members: ChatMember[];
  as_admin: boolean;
  can: { send: boolean; run_group: boolean; leave: boolean; delete_any: boolean };
  pinned: boolean;
  muted: boolean;
  /** This chat belongs to a scheduled meeting. */
  meeting_id?: number | null;
}

export interface ChatFile {
  id: number;
  name: string;
  mime: string;
  size: number;
  kind: string;
  inline_safe: boolean;
  width: number | null;
  height: number | null;
}

export interface ChatReaction {
  emoji: string;
  users: number[];
}

/** Records a message can point to (shown as cards that open them). */
export type RecordType = "quotation" | "invoice" | "customer" | "task";
export const RECORD_TYPES: RecordType[] = ["quotation", "invoice", "customer", "task"];
export const RECORD_NAME: Record<RecordType, string> = { quotation: "Quotation", invoice: "Invoice", customer: "Customer", task: "Task" };
/** What someone needs to see each kind (the same as its own page). */
export const RECORD_PERMISSION: Record<RecordType, string> = {
  quotation: "quotations.view",
  invoice: "invoices.view",
  customer: "customers.view",
  task: "tasks.view",
};
export const MAX_REFS = 5;

/** A record on a message: which one and its label when it was sent. */
export interface RecordRef {
  type: RecordType;
  id: number;
  label: string;
}

/** A record as the person looking may see it (worked out by the server for them). */
export interface RecordCard {
  type: RecordType;
  id: number;
  access: "ok" | "locked" | "missing";
  label?: string;
  title?: string | null;
  sub?: string | null;
  status?: string | null;
  amount?: number | null;
  balance?: number | null;
  date?: string | null;
  due?: string | null;
  overdue?: boolean;
  priority?: string | null;
  assignee?: string | null;
  link?: string;
  note?: string;
}

export const refKey = (r: { type: string; id: number }) => `${r.type}:${r.id}`;

/** A call, saved on a chat message of kind CALL (its state as it stands now). */
/** Someone in a group call: user, tab, meeting-server session, ticket, joined at. */
export interface CallMember {
  u: number;
  d: string;
  s: string;
  t: string;
  at: string;
  /** A meeting guest (outside the company) and the name they typed. */
  g?: 1;
  n?: string;
}

export interface CallInfo {
  kind: "voice" | "video";
  /** p2p = 1-to-1; sfu = group call through the meeting server. */
  mode: "p2p" | "sfu";
  status: "ringing" | "ongoing" | "ended" | "missed" | "declined" | "cancelled" | "failed";
  by: number;
  started_at: string;
  answered_at?: string | null;
  answered_by?: number | null;
  ended_at?: string | null;
  duration?: number | null;
  reason?: string | null;
  devices?: { caller?: string | null; callee?: string | null };
  /** Group calls: who is in it now; everyone who joined; the most at once. */
  members?: CallMember[];
  joined?: number[];
  peak?: number;
}

export interface CallConfig {
  available: boolean;
  relay: boolean;
  ring_seconds: number;
  reason?: string;
  /** Group calls are set up on this server. */
  group?: boolean;
  group_max?: number;
  group_ring_seconds?: number;
}

/** What joining (or starting) a group call gives back. */
export interface GroupCallEntry {
  ended: boolean;
  message: ChatMessage;
  session_id?: string;
  pass?: string;
  expires_in?: number;
  ice_servers?: IceServer[];
}

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/** 252 → "4:12". */
export const durationText = (sec: number | null | undefined) => {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
};

/** How a call reads in the chat, from where the viewer stands (same words as the server's previews). */
export const callWords = (c: CallInfo, me: number | null): { title: string; sub: string; missed: boolean; line: string } => {
  const video = c.kind === "video";
  const Kind = video ? "Video call" : "Voice call";
  const what = video ? "video call" : "voice call";
  const icon = video ? "📹" : "📞";
  const mine = me != null && Number(me) === Number(c.by);
  const say = (title: string, sub: string, line: string, missed = false) => ({ title, sub, line: `${icon} ${line}`, missed });
  if (c.mode === "sfu") {
    if (c.status === "ongoing") {
      const n = (c.members || []).length;
      return say(Kind, `${n} in call`, `${Kind} · ${n} in call`);
    }
    const joined = (c.joined || []).length;
    const time = c.duration != null ? durationText(c.duration) : "Ended";
    return say(Kind, joined > 1 ? `${time} · ${joined} joined` : time, `${Kind}${c.duration != null ? ` · ${durationText(c.duration)}` : ""}`);
  }
  switch (c.status) {
    case "ringing":
      return mine ? say("Calling…", Kind, "Calling…") : say(`Incoming ${what}`, "Ringing", `Incoming ${what}`);
    case "ongoing":
      return say(Kind, "In progress", `${Kind} · now`);
    case "ended":
      return say(Kind, c.duration != null ? durationText(c.duration) : "Ended", `${Kind}${c.duration != null ? ` · ${durationText(c.duration)}` : ""}`);
    case "failed":
      return say(Kind, "Couldn't connect", `${Kind} · couldn't connect`);
    case "declined":
      return mine
        ? say(Kind, c.reason === "busy" ? "Busy" : "Declined", `${Kind} · ${c.reason === "busy" ? "busy" : "declined"}`)
        : say(`Declined ${what}`, "You declined", `Declined ${what}`);
    default:
      return mine ? say(Kind, "No answer", `${Kind} · no answer`) : say(`Missed ${what}`, "Tap to call back", `Missed ${what}`, true);
  }
};

export interface ChatMessage {
  id: number;
  conversation_id: number;
  kind: "TEXT" | "SYSTEM" | "CARD" | "CALL";
  sender: { id: number; name: string } | null;
  body: string | null;
  mentions: number[];
  files: ChatFile[];
  /** Quotations, invoices, customers or tasks linked on the message. */
  refs?: RecordRef[];
  /** For kind CALL: the call. */
  call?: CallInfo | null;
  reactions: ChatReaction[];
  reply_to: { id: number; sender_name?: string | null; preview?: string; deleted?: boolean; missing?: boolean } | null;
  client_id: string | null;
  edited: boolean;
  deleted: boolean;
  created_at: string | null;
  /** Only in this browser: still sending, or failed to send. */
  pending?: boolean;
  failed?: string;
}

export interface MessagesPage {
  messages: ChatMessage[];
  has_older: boolean;
  has_newer: boolean;
}

export interface SearchResults {
  messages: { id: number; conversation_id: number; conversation_title: string; sender_name: string; snippet: string; created_at: string | null }[];
  conversations: { id: number; title: string; color: string | null }[];
  people: { id: number; name: string; designation: string | null }[];
}

export interface AdminChat {
  id: number;
  kind: ChatKind;
  title: string;
  color: string | null;
  people: string;
  member_count: number;
  messages: number;
  last_message_at: string | null;
}

export interface UnreadInfo {
  total: number;
  chats: number;
  muted: number[];
}

export interface LiveInfo {
  live: { url: string; token: string; expires_in: number } | null;
  poll_seconds: number;
  /** Why live updates are off on this server (set-up help), when they are. */
  reason?: string | null;
}

/** A file picked for the next message: uploading, ready, or failed. */
export interface Attachment {
  local: string;
  file: File;
  progress: number;
  key?: string;
  name: string;
  mime: string;
  width?: number;
  height?: number;
  error?: string;
  preview?: string;
}

export const MAX_FILE_MB = 25;
export const MAX_FILES = 10;

export const apiError = (e: any, fallback: string): string => {
  const m = e?.response?.data?.message ?? e?.message;
  return (Array.isArray(m) ? m.join(", ") : m) || fallback;
};

const d = <T,>(p: Promise<any>): Promise<T> => p.then((r) => r.data?.data as T);

// ── meetings (step 4) ──────────────────────────────────────────────────────

export type Repeat = "none" | "daily" | "weekdays" | "weekly" | "monthly";
export type MeetingResponse = "pending" | "yes" | "maybe" | "no";

/** One meeting (or one repeat of a series) on the calendar. */
export interface MeetingItem {
  key: string;
  meeting_id: number;
  title: string;
  kind: "voice" | "video";
  start: string;
  end: string;
  repeat_rule: Repeat;
  organizer: { id: number; name: string };
  my_response: MeetingResponse;
  people: number;
  conversation_id: number | null;
  /** People in its call right now. */
  live: number;
}

export interface MeetingAttendee {
  user_id: number | null;
  name: string;
  email: string | null;
  response: MeetingResponse;
  outside: boolean;
}

export interface MeetingDetail {
  id: number;
  title: string;
  agenda: string | null;
  notes: string;
  notes_by: string | null;
  notes_at: string | null;
  kind: "voice" | "video";
  starts_at: string;
  duration_min: number;
  repeat_rule: Repeat;
  repeat_until: string | null;
  tz_offset: number;
  remind_min: number;
  organizer: { id: number; name: string };
  conversation_id: number | null;
  cancelled: boolean;
  next_start: string | null;
  attendees: MeetingAttendee[];
  my_response: MeetingResponse | null;
  guest_link: string | null;
  waiting_guests: { id: number; name: string; since: string | null }[];
  live: { call_id: number; count: number } | null;
  can: { edit: boolean; notes: boolean; join: boolean };
  /** After saving: whether the emails went out ("off" = email isn't set up). */
  email?: "sent" | "off" | "failed" | "none";
}

export interface MeetingForm {
  title: string;
  agenda: string;
  kind: "voice" | "video";
  starts_at: string;
  duration_min: number;
  repeat_rule: Repeat;
  repeat_until: string | null;
  tz_offset: number;
  remind_min: number;
  user_ids: number[];
  outside: { email: string; name?: string | null }[];
  guests: boolean;
}

// ── Settings (step 5) ─────────────────────────────────────────────────────

export type WhoMay = "everyone" | "roles";
export interface ConnectSettings {
  groups_by: WhoMay;
  group_role_ids: number[];
  meetings_by: WhoMay;
  meeting_role_ids: number[];
}
/** What I may do; Admins (manage) also get the settings and the company's roles. */
export interface ConnectAccess {
  can: { groups: boolean; meetings: boolean };
  manage: boolean;
  settings?: ConnectSettings;
  roles?: { id: number; name: string }[];
}

/** Phone notifications: is it set up on the server, and my phones / computers with it on. */
export interface PushStatus {
  enabled: boolean;
  key: string | null;
  devices: { id: number; device: string; since: string | null; last_used: string | null }[];
}

export const pushApi = {
  status: () => d<PushStatus>(api.get("/connect/push")),
  on: (subscription: PushSubscriptionJSON) => d<PushStatus>(api.post("/connect/push", { subscription })),
  off: (body: { endpoint?: string; id?: number }) => d<PushStatus>(api.post("/connect/push/remove", body)),
  test: () => d<{ sent: number; failed: number }>(api.post("/connect/push/test")),
};

export const settingsApi = {
  get: () => d<ConnectAccess>(api.get("/connect/settings")),
  save: (body: Partial<ConnectSettings>) => d<ConnectAccess>(api.put("/connect/settings", body)),
};

export const meetingApi = {
  list: (from: Date, to: Date) => d<{ items: MeetingItem[] }>(api.get("/connect/meetings", { params: { from: from.toISOString(), to: to.toISOString() } })),
  get: (id: number) => d<MeetingDetail>(api.get(`/connect/meetings/${id}`)),
  create: (body: MeetingForm) => d<MeetingDetail>(api.post("/connect/meetings", body)),
  update: (id: number, body: MeetingForm) => d<MeetingDetail>(api.patch(`/connect/meetings/${id}`, body)),
  cancel: (id: number) => d<{ cancelled: true; email?: string }>(api.post(`/connect/meetings/${id}/cancel`)),
  respond: (id: number, response: "yes" | "maybe" | "no") => d<MeetingDetail>(api.post(`/connect/meetings/${id}/respond`, { response })),
  saveNotes: (id: number, notes: string) => d<{ notes: string; notes_by: string; notes_at: string }>(api.put(`/connect/meetings/${id}/notes`, { notes })),
  guestLink: (id: number, action: "on" | "off" | "new") => d<{ guest_link: string | null }>(api.post(`/connect/meetings/${id}/guest-link`, { action })),
  decide: (id: number, guestId: number, admit: boolean) => d<{ id: number; name: string; status: string }>(api.post(`/connect/meetings/${id}/guests/${guestId}`, { admit })),
};

/** Meeting guests have their own id range in calls (never clashes with a colleague). */
export const GUEST_ID_BASE = 1_000_000_000;

/** The join-link page (no SameBook login). */
export interface GuestMeetingInfo {
  title: string;
  company: string;
  organizer: string;
  kind: "voice" | "video";
  next_start: string | null;
  duration_min: number;
  tz_offset: number;
  live: boolean;
}

export const guestApi = {
  info: (token: string) => d<GuestMeetingInfo>(api.get(`/public/meet/${encodeURIComponent(token)}`)),
  knock: (token: string, name: string) =>
    d<{ secret: string; guest: { id: number; name: string; status: string }; live: LiveInfo["live"]; meeting: GuestMeetingInfo }>(api.post(`/public/meet/${encodeURIComponent(token)}/knock`, { name })),
  status: (secret: string) => d<{ guest: { id: number; name: string; status: string }; live: LiveInfo["live"]; call_live: boolean }>(api.post("/public/meet-guest/status", { secret })),
  join: (secret: string, device: string) => d<GroupCallEntry & { me?: number; title?: string }>(api.post("/public/meet-guest/join", { secret, device })),
  leave: (secret: string, callId: number, device: string) => d<{ left: true }>(api.post("/public/meet-guest/leave", { secret, call_id: callId, device })),
  leaveOnExit: (secret: string, callId: number, device: string) => {
    try {
      fetch(`${(api.defaults.baseURL || "/api").replace(/\/$/, "")}/public/meet-guest/leave`, {
        method: "POST",
        keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ secret, call_id: callId, device }),
      }).catch(() => undefined);
    } catch {
      // the page is going anyway
    }
  },
  pass: (secret: string, callId: number, device: string) => d<{ pass: string; expires_in: number }>(api.post("/public/meet-guest/pass", { secret, call_id: callId, device })),
  media: <T,>(op: "push" | "pull" | "answer" | "close", body: Record<string, unknown>) => d<T>(api.post(`/public/meet-guest/media/${op}`, body)),
};

export const chatApi = {
  live: () => d<LiveInfo>(api.get("/connect/live")),
  people: () => d<ChatPerson[]>(api.get("/connect/people")),
  conversations: () => d<ChatSummary[]>(api.get("/connect/conversations")),
  unread: () => d<UnreadInfo>(api.get("/connect/unread")),
  conversation: (id: number) => d<ChatDetail>(api.get(`/connect/conversations/${id}`)),
  openDirect: (userId: number) => d<ChatDetail>(api.post("/connect/conversations/direct", { user_id: userId })),
  createGroup: (body: { title: string; description?: string; member_ids: number[] }) => d<ChatDetail>(api.post("/connect/conversations/group", body)),
  updateGroup: (id: number, body: { title?: string; description?: string }) => d<ChatDetail>(api.patch(`/connect/conversations/${id}`, body)),
  addMembers: (id: number, userIds: number[]) => d<ChatDetail>(api.post(`/connect/conversations/${id}/members`, { user_ids: userIds })),
  removeMember: (id: number, userId: number) => d<ChatDetail | { left: true }>(api.delete(`/connect/conversations/${id}/members/${userId}`)),
  setRole: (id: number, userId: number, role: "ADMIN" | "MEMBER") => d<ChatDetail>(api.patch(`/connect/conversations/${id}/members/${userId}`, { role })),
  setPrefs: (id: number, prefs: { pinned?: boolean; muted?: boolean }) => d<{ pinned: boolean; muted: boolean }>(api.patch(`/connect/conversations/${id}/me`, prefs)),
  messages: (id: number, params: { before?: number; after?: number; around?: number; limit?: number } = {}) =>
    d<MessagesPage>(api.get(`/connect/conversations/${id}/messages`, { params })),
  send: (
    id: number,
    body: {
      body: string;
      reply_to_id?: number | null;
      mentions?: number[];
      files?: { key: string; name: string; mime: string; width?: number; height?: number }[];
      refs?: { type: RecordType; id: number }[];
      client_id: string;
    },
  ) => d<ChatMessage>(api.post(`/connect/conversations/${id}/messages`, body)),
  read: (id: number, messageId: number) => d<{ last_read_message_id: number }>(api.post(`/connect/conversations/${id}/read`, { message_id: messageId })),
  edit: (messageId: number, body: string, mentions?: number[], refs?: { type: RecordType; id: number }[]) =>
    d<ChatMessage>(api.patch(`/connect/messages/${messageId}`, { body, mentions, ...(refs ? { refs } : {}) })),
  /** The "#" picker: matching quotations, invoices, customers and tasks. */
  records: (q: string, type?: RecordType) =>
    d<{ types: RecordType[]; results: RecordCard[] }>(api.get("/connect/records", { params: { q, today: localDay(), ...(type ? { type } : {}) } })),
  /** Cards for records on messages, as this person may see them. */
  cards: (keys: string[]) => d<RecordCard[]>(api.get("/connect/cards", { params: { refs: keys.join(","), today: localDay() } })),
  // ── calls ──
  callConfig: () => d<CallConfig>(api.get("/connect/calls/config")),
  startCall: (conversationId: number, kind: "voice" | "video", device: string) =>
    d<{ message: ChatMessage; ice_servers: IceServer[] }>(api.post(`/connect/conversations/${conversationId}/calls`, { kind, device })),
  answerCall: (messageId: number, device: string) => d<{ message: ChatMessage; ice_servers: IceServer[] }>(api.post(`/connect/calls/${messageId}/answer`, { device })),
  declineCall: (messageId: number, busy = false) => d<{ message: ChatMessage }>(api.post(`/connect/calls/${messageId}/decline`, busy ? { reason: "busy" } : {})),
  endCall: (messageId: number, reason?: "no_answer" | "failed" | "lost" | "hangup") => d<{ message: ChatMessage }>(api.post(`/connect/calls/${messageId}/end`, reason ? { reason } : {})),
  /** Ends a call while the page is closing (the request outlives the page). */
  endCallOnExit: (messageId: number, reason: "hangup" | "lost" = "hangup") => {
    try {
      fetch(`${(api.defaults.baseURL || "/api").replace(/\/$/, "")}/connect/calls/${messageId}/end`, {
        method: "POST",
        keepalive: true,
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason }),
      }).catch(() => undefined);
    } catch {
      // the page is going anyway
    }
  },
  // group calls
  startGroupCall: (conversationId: number, kind: "voice" | "video", device: string) =>
    d<GroupCallEntry>(api.post(`/connect/conversations/${conversationId}/group-calls`, { kind, device })),
  joinGroupCall: (messageId: number, device: string) => d<GroupCallEntry>(api.post(`/connect/calls/${messageId}/join`, { device })),
  leaveGroupCall: (messageId: number, device: string, reason?: "hangup" | "lost") =>
    d<{ message: ChatMessage }>(api.post(`/connect/calls/${messageId}/leave`, { device, ...(reason ? { reason } : {}) })),
  /** Leaves while the page is closing (the request outlives the page). */
  leaveGroupCallOnExit: (messageId: number, device: string) => {
    try {
      fetch(`${(api.defaults.baseURL || "/api").replace(/\/$/, "")}/connect/calls/${messageId}/leave`, {
        method: "POST",
        keepalive: true,
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ device }),
      }).catch(() => undefined);
    } catch {
      // the page is going anyway
    }
  },
  renewCallPass: (messageId: number, device: string) => d<{ pass: string; expires_in: number }>(api.post(`/connect/calls/${messageId}/pass`, { device })),
  /** The meeting server's set-up steps (push / pull / answer / close), passed on by our server. */
  media: <T,>(op: "push" | "pull" | "answer" | "close", body: Record<string, unknown>) => d<T>(api.post(`/connect/media/${op}`, body)),
  remove: (messageId: number) => d<{ id: number; deleted: true }>(api.delete(`/connect/messages/${messageId}`)),
  react: (messageId: number, emoji: string) => d<{ message_id: number; reactions: ChatReaction[] }>(api.post(`/connect/messages/${messageId}/reactions`, { emoji })),
  search: (q: string) => d<SearchResults>(api.get("/connect/search", { params: { q } })),
  adminConversations: (q?: string) => d<AdminChat[]>(api.get("/connect/admin/conversations", { params: q ? { q } : {} })),
};

// ── files ──────────────────────────────────────────────────────────────────

interface UploadTarget {
  url: string;
  method: "PUT";
  headers: Record<string, string>;
  via_api: boolean;
  chunk_size?: number;
}

interface FileLink {
  url: string;
  via_api: boolean;
  filename: string;
  mime: string;
  chunked?: { parts: number; size: number; mime: string };
}

const apiBase = () => (api.defaults.baseURL || "/api").replace(/\/$/, "");
const LONG = { timeout: 0 };

const withRetry = async <T,>(fn: () => Promise<T>, tries = 3): Promise<T> => {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e: any) {
      const status = e?.response?.status;
      if (i >= tries || (status && status < 500)) throw e;
      await new Promise((r) => setTimeout(r, 400 * i));
    }
  }
};

/** Width and height of a picture, so the chat can keep its place while it loads. */
const imageSize = (file: File): Promise<{ width: number; height: number } | null> =>
  new Promise((resolve) => {
    if (!/^image\/(png|jpe?g|gif|webp|bmp|avif)$/.test(file.type)) return resolve(null);
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      resolve(null);
      URL.revokeObjectURL(url);
    };
    img.src = url;
  });

/**
 * presign → send the bytes (2 MB parts to the API for database storage, or
 * straight to the bucket) → the key to put on the message.
 */
export async function uploadChatFile(convId: number, file: File, onProgress: (pct: number) => void, signal?: AbortSignal) {
  const [pre, dims] = await Promise.all([
    api.post("/connect/uploads/presign", { conversation_id: convId, name: file.name || "file", size: file.size, mime: file.type || "application/octet-stream" }),
    imageSize(file),
  ]);
  const { key, upload, name, mime } = pre.data.data as { key: string; upload: UploadTarget; name: string; mime: string };
  if (upload.chunk_size) {
    const size = upload.chunk_size;
    const parts = Math.max(1, Math.ceil(file.size / size));
    for (let i = 0; i < parts; i++) {
      const slice = file.slice(i * size, Math.min(file.size, (i + 1) * size));
      await withRetry(() =>
        api.put(`${upload.url}?part=${i}`, slice, {
          ...LONG,
          signal,
          headers: upload.headers,
          onUploadProgress: (e: AxiosProgressEvent) => onProgress(Math.min(99, Math.round(((i * size + (e.loaded || 0)) / file.size) * 100))),
        }),
      );
    }
  } else {
    const opts = {
      ...LONG,
      signal,
      headers: upload.headers,
      onUploadProgress: (e: AxiosProgressEvent) => onProgress(e.total ? Math.min(99, Math.round((e.loaded / e.total) * 100)) : 0),
    };
    if (upload.via_api) await api.put(upload.url, file, opts);
    else await axios.put(upload.url, file, { ...opts, withCredentials: false, transformRequest: [(x) => x] });
  }
  onProgress(100);
  return { key, name, mime, ...(dims || {}) };
}

/** Fetches every part of a database-stored file (3 at a time) and joins them. */
async function fetchParts(href: string, parts: number, mime: string): Promise<Blob> {
  const sep = href.includes("?") ? "&" : "?";
  const out: Blob[] = new Array(parts);
  let next = 0;
  const worker = async () => {
    while (next < parts) {
      const i = next++;
      out[i] = await withRetry(async () => {
        const res = await fetch(`${href}${sep}part=${i}`, { credentials: "include" });
        if (!res.ok) throw Object.assign(new Error(`Couldn't load the file (${res.status})`), { response: { status: res.status } });
        return res.blob();
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, parts) }, worker));
  return new Blob(out, { type: mime });
}

const fileCache = new Map<string, Promise<{ href: string; filename: string; via_api: boolean }>>();

/**
 * A URL the browser can show or save for a chat file. Database storage is
 * joined into a blob: URL (kept for this page's life, so pictures don't
 * re-download every time the chat re-renders).
 */
export function chatFileUrl(id: number, inline = false) {
  const k = `${id}:${inline ? 1 : 0}`;
  let p = fileCache.get(k);
  if (!p) {
    p = (async () => {
      const l = (await api.get(`/connect/files/${id}/link`, { params: inline ? { inline: 1 } : {} })).data.data as FileLink;
      const href = l.via_api ? `${apiBase()}${l.url}` : l.url;
      if (l.chunked) return { href: URL.createObjectURL(await fetchParts(href, l.chunked.parts, l.chunked.mime)), filename: l.filename, via_api: true };
      return { href, filename: l.filename, via_api: l.via_api };
    })();
    p.catch(() => fileCache.delete(k));
    // Pre-signed links expire after 15 minutes; blob: URLs don't.
    p.then((v) => {
      if (!v.href.startsWith("blob:")) setTimeout(() => fileCache.delete(k), 10 * 60 * 1000);
    }).catch(() => undefined);
    fileCache.set(k, p);
  }
  return p;
}

/** Saves a chat file with its real name. */
export async function downloadChatFile(id: number) {
  const v = await chatFileUrl(id, false);
  const a = document.createElement("a");
  a.href = v.href;
  a.rel = "noopener";
  if (v.via_api) a.download = v.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Opens a picture or PDF in a new tab (opened inside the click so pop-up blockers allow it). */
export function openChatFile(id: number) {
  const tab = window.open("", "_blank");
  chatFileUrl(id, true)
    .then((v) => {
      if (tab) tab.location.href = v.href;
      else window.location.href = v.href;
    })
    .catch(() => tab?.close());
}

// ── formatting ─────────────────────────────────────────────────────────────

export const sizeText = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** "14:05" today, "Yesterday", "Mon", else "8 Dec" (and the year if not this year). */
export const listTime = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "";
  const now = new Date();
  if (sameDay(t, now)) return t.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(t, y)) return "Yesterday";
  if (now.getTime() - t.getTime() < 6 * 86400000) return t.toLocaleDateString("en-IN", { weekday: "short" });
  return t.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(t.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
};

export const clockTime = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? "" : t.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
};

/** "Today", "Yesterday", or "Monday, 8 December". */
export const dayLabel = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const t = new Date(iso);
  const now = new Date();
  if (sameDay(t, now)) return "Today";
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(t, y)) return "Yesterday";
  return t.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", ...(t.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
};

export const dayKey = (iso: string | null | undefined) => {
  if (!iso) return "";
  const t = new Date(iso);
  return `${t.getFullYear()}-${t.getMonth()}-${t.getDate()}`;
};

export const initials = (name: string) => {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
};

/** A random id for a message being sent, so a retry is never saved twice. */
export const clientId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

/** Today on this device as YYYY-MM-DD (for "overdue"). */
export const localDay = () => {
  const t = new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
};

/** One line for the chats list and pop-ups — the same rules as the server's preview. */
export const messagePreview = (m: Pick<ChatMessage, "body" | "files" | "refs" | "deleted"> & { kind?: string; call?: CallInfo | null }, max = 90, me: number | null = null): string => {
  if (m.deleted) return "Message deleted";
  if (m.kind === "CALL" && m.call) return callWords(m.call, me).line;
  const text = (m.body || "").replace(/\s+/g, " ").trim();
  if (text) return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
  if (m.files?.length) return m.files.length === 1 ? "📎 File" : `📎 ${m.files.length} files`;
  const refs = m.refs || [];
  if (refs.length === 1) return `🔗 ${RECORD_NAME[refs[0].type] || "Record"} ${refs[0].label}`;
  if (refs.length > 1) return `🔗 ${refs.length} records`;
  return "";
};

/** ₹1,18,000 (paise only when there are any). */
export const rupees = (n: number | null | undefined) =>
  `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(Number(n || 0)) ? 0 : 2, maximumFractionDigits: 2 })}`;

/** "15 Dec", with the year when it isn't this year. */
export const shortDate = (day: string | null | undefined) => {
  if (!day) return "";
  const t = new Date(`${day.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(t.getTime())) return "";
  return t.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(t.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
};
