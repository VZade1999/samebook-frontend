import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Modal, Tooltip, message as toast } from "antd";
import {
  ArrowLeftOutlined,
  BellOutlined,
  CalendarOutlined,
  CloseCircleFilled,
  EyeOutlined,
  InfoCircleOutlined,
  PhoneOutlined,
  VideoCameraOutlined,
  LockOutlined,
  MessageOutlined,
  PlusOutlined,
  PushpinFilled,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
  SoundOutlined,
  TeamOutlined,
  WifiOutlined,
} from "@ant-design/icons";
import { useNavigate, useSearchParams } from "react-router-dom";
import "@/modules/dashboard/styles/dashboard.scss";
import { useAccess } from "@/permissions/useAccess";
import { useModules } from "@/session/useModules";
import {
  type AdminChat,
  type ChatDetail,
  type ChatMessage,
  type ChatPerson,
  type ChatSummary,
  type RecordRef,
  type SearchResults,
  RECORD_NAME,
  apiError,
  chatApi,
  clientId,
  listTime,
  messagePreview,
  shortDate,
} from "./api";
import { Avatar, PRESENCE_TEXT, companyName, myUserId } from "./ChatBits";
import ChatComposer, { type Outgoing } from "./ChatComposer";
import { ChatInfoDrawer, NewChatModal } from "./ChatDialogs";
import { useRecordTypes } from "./ChatRecords";
import { callStore, useCall } from "./calls/callStore";
import { groupCall, useGroupCall } from "./calls/groupCall";
import ChatThread from "./ChatThread";
import ConnectSettingsModal from "./ConnectSettingsModal";
import PushModal from "./PushModal";
import { pushSupport, usePushOnHere } from "./push";
import { useConnectAccess } from "./settingsStore";
import { type LiveEvent, chatLive, useLive, useLiveEvent } from "./live";
import "./chat.scss";

// The Tasks form, only loaded when someone makes a task from a message.
const TaskFormModal = lazy(() => import("@/modules/tasks/components/TaskFormModal"));

/** What "Make a task" fills in from a message. */
const taskSeed = (m: ChatMessage, conv: ChatDetail, recordTypes: string[]) => {
  const text = (m.body || "").trim();
  const first = text.split("\n").find((l) => l.trim())?.trim() || "";
  const refs = m.refs || [];
  const title =
    (first.length > 120 ? `${first.slice(0, 119).trimEnd()}…` : first) ||
    (m.files.length ? `Follow up: ${m.files[0].name}` : refs[0] ? `Follow up on ${RECORD_NAME[refs[0].type].toLowerCase()} ${refs[0].label}` : "Follow up");
  const who = m.sender?.name || "Someone";
  const where = conv.kind === "GROUP" ? `“${conv.title}”` : "a 1-to-1 chat";
  const when = m.created_at ? shortDate(m.created_at.slice(0, 10)) : "";
  const description = [
    `${who} wrote in ${where}${when ? ` on ${when}` : ""}:`,
    text || null,
    m.files.length ? `Files (in the chat): ${m.files.map((f) => f.name).join(", ")}` : null,
    `Open the message: ${window.location.origin}/app/chat?c=${conv.id}&m=${m.id}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  // The first quotation / invoice / customer on the message becomes the task's link.
  const linkable = refs.find((r) => r.type !== "task" && recordTypes.includes(r.type));
  const link = linkable ? { type: linkable.type.toUpperCase(), id: linkable.id, label: linkable.label } : null;
  return { title, description, link, who, where };
};

const byRecent = (a: ChatSummary, b: ChatSummary) =>
  Number(b.pinned) - Number(a.pinned) || String(b.last_message_at || "").localeCompare(String(a.last_message_at || "")) || b.id - a.id;

/** Chat & Meetings → Chat: your chats on the left, the conversation on the right. */
const ChatPage: React.FC = () => {
  const me = useMemo(() => myUserId(), []);
  const company = useMemo(() => companyName(), []);
  const { can } = useAccess();
  const { hasModule } = useModules();
  const canManage = can("connect.manage");
  const recordTypes = useRecordTypes();
  const canMakeTask = hasModule("tasks") && (can("tasks.create") || can("tasks.manage"));
  const [taskFor, setTaskFor] = useState<ChatMessage | null>(null);
  const live = useLive();
  const call = useCall();
  const [callCfg, setCallCfg] = useState(callStore.config);
  useEffect(() => {
    callStore.loadConfig().then(setCallCfg);
  }, []);
  const [params, setParams] = useSearchParams();
  const activeId = Number(params.get("c")) || null;
  const jumpParam = Number(params.get("m")) || null;

  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<"mine" | "all">("mine");
  const [adminChats, setAdminChats] = useState<AdminChat[] | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);

  const [conv, setConv] = useState<ChatDetail | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [hasNewer, setHasNewer] = useState(false);
  const [loadingConv, setLoadingConv] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [firstUnreadId, setFirstUnreadId] = useState<number | null>(null);
  const [highlightId, setHighlightId] = useState<number | null>(null);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [newChat, setNewChat] = useState<{ open: boolean; mode: "person" | "group" }>({ open: false, mode: "person" });
  const [infoOpen, setInfoOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pushOpen, setPushOpen] = useState(false);
  const pushOn = usePushOnHere();
  const pushable = pushSupport() !== "unsupported";
  const { canGroups, canMeetings, manage: managesChat } = useConnectAccess();
  const [dropped, setDropped] = useState<File[] | null>(null);
  const [dragging, setDragging] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const [notifyPerm, setNotifyPerm] = useState<string>(() => (typeof Notification !== "undefined" ? Notification.permission : "unsupported"));

  const seq = useRef(0);
  const chatsRef = useRef<ChatSummary[] | null>(null);
  chatsRef.current = chats;
  const atBottom = useRef(true);
  const readTimer = useRef<number | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const [shellHeight, setShellHeight] = useState<number | null>(null);

  // The chat fills the rest of the screen so the message box is always in view.
  useLayoutEffect(() => {
    const fit = () => {
      const el = shellRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      setShellHeight(Math.max(440, Math.min(1100, Math.round(window.innerHeight - top - 16))));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [chats === null, activeId]);

  // ── loading ──────────────────────────────────────────────────────────────
  const loadChats = useCallback(async () => {
    try {
      const list = await chatApi.conversations();
      setChats(list);
      setFailed(false);
    } catch (e) {
      setFailed(true);
      if (!chats) toast.error(apiError(e, "Couldn't load your chats"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reloadSoon = useRef<number | null>(null);
  const loadChatsSoon = useCallback(() => {
    if (reloadSoon.current) window.clearTimeout(reloadSoon.current);
    reloadSoon.current = window.setTimeout(loadChats, 400);
  }, [loadChats]);

  useEffect(() => {
    loadChats();
    chatApi.people().then(setPeople).catch(() => undefined);
  }, [loadChats]);

  // The sidebar badge and tab title follow this page's numbers while it's open.
  useEffect(() => {
    if (!chats) return;
    const total = chats.filter((c) => !c.muted).reduce((s, c) => s + c.unread, 0);
    chatLive.setUnread(total, chats.filter((c) => c.muted).map((c) => c.id));
  }, [chats]);

  useEffect(() => {
    chatLive.viewing = activeId;
    return () => {
      chatLive.viewing = null;
    };
  }, [activeId]);

  const loadAdmin = useCallback(async (q?: string) => {
    try {
      setAdminChats(await chatApi.adminConversations(q));
    } catch (e) {
      toast.error(apiError(e, "Couldn't load every chat"));
    }
  }, []);
  useEffect(() => {
    if (tab === "all") loadAdmin(query.trim().length >= 2 ? query.trim() : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // Search: people, groups and messages (debounced).
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults(null);
      if (tab === "all" && !q) loadAdmin();
      return;
    }
    const t = window.setTimeout(() => {
      if (tab === "all") loadAdmin(q);
      else chatApi.search(q).then(setResults).catch(() => setResults(null));
    }, 300);
    return () => window.clearTimeout(t);
  }, [query, tab, loadAdmin]);

  const openConv = useCallback(
    async (id: number | null, around?: number | null) => {
      const mine = ++seq.current;
      setReplyTo(null);
      setEditing(null);
      setInfoOpen(false);
      setHighlightId(around || null);
      if (!id) {
        setConv(null);
        setMessages([]);
        return;
      }
      setLoadingConv(true);
      try {
        // One after the other (not in parallel): fewer database connections on the server.
        const detail = await chatApi.conversation(id);
        const page = await chatApi.messages(id, around ? { around } : {});
        if (mine !== seq.current) return;
        const summary = chatsRef.current?.find((c) => c.id === id);
        const lastRead = summary?.last_read_message_id ?? detail.members.find((m) => m.is_me)?.last_read_message_id ?? 0;
        const firstUnread = summary?.unread ? page.messages.find((m) => m.id > lastRead && m.sender?.id !== me && m.kind !== "SYSTEM")?.id ?? null : null;
        setConv(detail);
        setMessages(page.messages);
        setHasOlder(page.has_older);
        setHasNewer(page.has_newer);
        setFirstUnreadId(firstUnread);
        setFocusKey((k) => k + 1);
        if (around) window.setTimeout(() => setHighlightId((h) => (h === around ? null : h)), 2600);
      } catch (e) {
        if (mine !== seq.current) return;
        toast.error(apiError(e, "Couldn't open that chat"));
        setConv(null);
        setMessages([]);
        setParams((p) => {
          p.delete("c");
          p.delete("m");
          return p;
        }, { replace: true });
      } finally {
        if (mine === seq.current) setLoadingConv(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chats === null, me],
  );

  useEffect(() => {
    if (chats === null && activeId) return; // wait for the list, to know where unread starts
    if (activeId !== conv?.id || jumpParam) openConv(activeId, jumpParam);
    if (jumpParam) {
      setParams((p) => {
        p.delete("m");
        return p;
      }, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, jumpParam, chats === null]);

  const select = (id: number | null, around?: number | null) => {
    setParams(
      (p) => {
        if (id) p.set("c", String(id));
        else p.delete("c");
        if (around) p.set("m", String(around));
        else p.delete("m");
        return p;
      },
      { replace: !!activeId === !!id },
    );
    if (id === activeId && around) openConv(id, around);
  };

  const loadOlder = useCallback(async () => {
    if (!conv || loadingOlder || !hasOlder || !messages.length) return;
    setLoadingOlder(true);
    const id = conv.id;
    try {
      const firstReal = messages.find((m) => m.id > 0);
      const page = await chatApi.messages(id, { before: firstReal?.id });
      if (seq.current && id === conv.id) {
        setMessages((cur) => [...page.messages.filter((m) => !cur.some((x) => x.id === m.id)), ...cur]);
        setHasOlder(page.has_older);
      }
    } catch (e) {
      toast.error(apiError(e, "Couldn't load earlier messages"));
    } finally {
      setLoadingOlder(false);
    }
  }, [conv, hasOlder, loadingOlder, messages]);

  // ── reading ──────────────────────────────────────────────────────────────
  const markRead = useCallback(() => {
    if (!conv || conv.as_admin || document.hidden || !atBottom.current) return;
    const last = [...messages].reverse().find((m) => m.id > 0);
    const myLast = conv.members.find((m) => m.is_me)?.last_read_message_id || 0;
    if (!last || last.id <= myLast) {
      setChats((cur) => cur && cur.map((c) => (c.id === conv.id && c.unread ? { ...c, unread: 0 } : c)));
      return;
    }
    if (readTimer.current) window.clearTimeout(readTimer.current);
    readTimer.current = window.setTimeout(async () => {
      try {
        const r = await chatApi.read(conv.id, last.id);
        setConv((c) => c && c.id === conv.id ? { ...c, members: c.members.map((m) => (m.is_me ? { ...m, last_read_message_id: r.last_read_message_id } : m)) } : c);
        setChats((cur) => cur && cur.map((c) => (c.id === conv.id ? { ...c, unread: 0, last_read_message_id: r.last_read_message_id } : c)));
      } catch {
        // tried again on the next message or scroll
      }
    }, 500);
  }, [conv, messages]);

  useEffect(() => {
    markRead();
  }, [markRead]);
  useEffect(() => {
    const onVis = () => !document.hidden && markRead();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [markRead]);

  // ── live updates ─────────────────────────────────────────────────────────
  const upsertMessage = (m: ChatMessage) =>
    setMessages((cur) => {
      const i = cur.findIndex((x) => x.id === m.id || (!!m.client_id && x.client_id === m.client_id && x.sender?.id === m.sender?.id));
      if (i >= 0) {
        const next = cur.slice();
        next[i] = m;
        return next;
      }
      return [...cur, m];
    });

  const touchList = (convId: number, m: ChatMessage, countUnread: boolean) =>
    setChats((cur) => {
      if (!cur) return cur;
      const i = cur.findIndex((c) => c.id === convId);
      if (i < 0) {
        loadChatsSoon();
        return cur;
      }
      const c = cur[i];
      const mine = m.sender?.id === me;
      const updated: ChatSummary = {
        ...c,
        unread: countUnread && !mine && m.kind !== "SYSTEM" ? c.unread + 1 : c.unread,
        last_message: {
          id: m.id,
          kind: m.kind,
          sender_id: m.sender?.id ?? null,
          sender_name: mine ? "You" : m.sender?.name ?? null,
          preview: messagePreview(m, 90, me),
          created_at: m.created_at,
        },
        last_message_at: m.created_at,
      };
      return [...cur.slice(0, i), updated, ...cur.slice(i + 1)].sort(byRecent);
    });

  useLiveEvent((e: LiveEvent) => {
    switch (e.t) {
      case "msg.new": {
        const open = conv?.id === e.conversation_id;
        // While older messages are on screen, new ones wait behind "jump to the latest".
        if (open && (!hasNewer || e.message.sender?.id === me)) upsertMessage(e.message);
        touchList(e.conversation_id, e.message, !(open && !document.hidden && atBottom.current));
        break;
      }
      case "msg.edit":
        if (conv?.id === e.conversation_id) upsertMessage(e.message);
        setChats((cur) => cur && cur.map((c) => (c.id === e.conversation_id && c.last_message?.id === e.message.id ? { ...c, last_message: { ...c.last_message!, preview: messagePreview(e.message, 90, me) } } : c)));
        break;
      case "msg.delete":
        if (conv?.id === e.conversation_id) setMessages((cur) => cur.map((m) => (m.id === e.message_id ? { ...m, deleted: true, body: null, files: [], reactions: [], mentions: [] } : m)));
        setChats((cur) => cur && cur.map((c) => (c.id === e.conversation_id && c.last_message?.id === e.message_id ? { ...c, last_message: { ...c.last_message!, preview: "Message deleted" } } : c)));
        break;
      case "msg.react":
        if (conv?.id === e.conversation_id) setMessages((cur) => cur.map((m) => (m.id === e.message_id ? { ...m, reactions: e.reactions } : m)));
        break;
      case "conv.read":
        if (conv?.id === e.conversation_id) setConv((c) => c && { ...c, members: c.members.map((m) => (m.user_id === e.user_id ? { ...m, last_read_message_id: Math.max(m.last_read_message_id, e.message_id) } : m)) });
        if (e.user_id === me) setChats((cur) => cur && cur.map((c) => (c.id === e.conversation_id ? { ...c, unread: 0 } : c)));
        break;
      case "conv.new":
        loadChatsSoon();
        break;
      case "conv.update":
        loadChatsSoon();
        if (e.conversation_id === 0 && conv) refreshOpen();
        else if (conv?.id === e.conversation_id) chatApi.conversation(conv.id).then((d) => setConv((c) => (c && c.id === d.id ? d : c))).catch(() => undefined);
        if (tab === "all") loadAdmin(query.trim().length >= 2 ? query.trim() : undefined);
        break;
      case "conv.removed":
        setChats((cur) => cur && cur.filter((c) => c.id !== e.conversation_id));
        if (conv?.id === e.conversation_id && !conv.as_admin) {
          toast.info(`You're no longer in ${conv.title}`);
          select(null);
        }
        break;
      default:
        break;
    }
  });

  /** After a reconnect or while polling: fetch what's new in the open chat. */
  const refreshOpen = useCallback(async () => {
    if (!conv) return;
    const id = conv.id;
    const lastReal = [...messages].reverse().find((m) => m.id > 0);
    try {
      const page = await chatApi.messages(id, lastReal ? { after: lastReal.id, limit: 100 } : {});
      if (conv?.id !== id) return;
      // Read ticks and members only when something new arrived.
      if (page.messages.length) setConv(await chatApi.conversation(id));
      if (page.messages.length) setMessages((cur) => [...cur, ...page.messages.filter((m) => !cur.some((x) => x.id === m.id || (m.client_id && x.client_id === m.client_id)))]);
    } catch {
      // next round
    }
  }, [conv, messages]);

  // No live connection (not set up, or reconnecting): refresh on a timer while visible.
  useEffect(() => {
    if (live.state === "live") return;
    // Slow on purpose: every refresh can cost a database connection.
    const every = Math.max(60, live.pollSeconds) * 1000;
    const t = window.setInterval(() => {
      if (document.hidden) return;
      loadChats();
      refreshOpen();
    }, every);
    return () => window.clearInterval(t);
  }, [live.state, live.pollSeconds, loadChats, refreshOpen]);

  // ── sending ──────────────────────────────────────────────────────────────
  const deliver = async (pending: ChatMessage, o: { body: string; mentions: number[]; files: Outgoing["files"]; refs: RecordRef[] }) => {
    if (!conv) return;
    const id = conv.id;
    try {
      const saved = await chatApi.send(id, {
        body: o.body,
        mentions: o.mentions,
        files: o.files,
        ...(o.refs.length ? { refs: o.refs.map((r) => ({ type: r.type, id: r.id })) } : {}),
        reply_to_id: pending.reply_to?.id ?? null,
        client_id: pending.client_id!,
      });
      setMessages((cur) => {
        const has = cur.some((x) => x.id === saved.id);
        return has ? cur.filter((x) => !(x.pending && x.client_id === pending.client_id)) : cur.map((x) => (x.client_id === pending.client_id && x.id === pending.id ? saved : x));
      });
      setConv((c) => c && c.id === id ? { ...c, members: c.members.map((m) => (m.is_me ? { ...m, last_read_message_id: saved.id } : m)) } : c);
      touchList(id, saved, false);
    } catch (e) {
      setMessages((cur) => cur.map((x) => (x.client_id === pending.client_id && x.id === pending.id ? { ...x, pending: false, failed: apiError(e, "1") } : x)));
    }
  };

  const outbox = useRef(new Map<string, { body: string; mentions: number[]; files: Outgoing["files"]; refs: RecordRef[] }>());

  /** Sends now with a "sending" bubble; replies to `reply` (the message being answered, if any). */
  const send = (o: Outgoing, reply: ChatMessage | null = replyTo) => {
    if (!conv || !me) return;
    const cid = clientId();
    const pending: ChatMessage = {
      id: -Date.now(),
      conversation_id: conv.id,
      kind: "TEXT",
      sender: { id: me, name: "You" },
      body: o.body || (o.files.length ? `📎 Sending ${o.files.length === 1 ? "a file" : `${o.files.length} files`}…` : ""),
      mentions: o.mentions,
      files: [],
      refs: o.refs,
      reactions: [],
      reply_to: reply ? { id: reply.id, sender_name: reply.sender?.name, preview: messagePreview(reply, 120) } : null,
      client_id: cid,
      edited: false,
      deleted: false,
      created_at: new Date().toISOString(),
      pending: true,
    };
    o.localFiles.forEach((f) => f.preview && window.setTimeout(() => URL.revokeObjectURL(f.preview!), 60_000));
    outbox.current.set(cid, { body: o.body, mentions: o.mentions, files: o.files, refs: o.refs });
    setMessages((cur) => [...cur, pending]);
    if (reply === replyTo) setReplyTo(null);
    atBottom.current = true;
    deliver(pending, o);
  };

  // ── calls (1-to-1, and group calls in groups) ─────────────────────────────
  const gcall = useGroupCall();
  const navigate = useNavigate();
  const canCall = !!conv && !conv.as_admin && conv.can.send && (conv.kind === "DIRECT" ? !!conv.other : !!callCfg?.group);
  /** Why calling isn't possible right now (shown on the buttons), or null. */
  const callBlocked: string | null = !callCfg
    ? "Checking calls…"
    : !callCfg.available
      ? callCfg.reason || "Calls aren't switched on for this server yet"
      : live.state !== "live"
        ? "Calls need the live connection — wait for the green Live badge"
        : call.phase !== "idle" || gcall.phase === "joining" || gcall.phase === "active"
          ? "You're already in a call"
          : null;
  /** The group call going on in this chat, if its card is among the loaded messages. */
  const liveGroupCall = useMemo(() => {
    if (conv?.kind !== "GROUP") return null;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.kind === "CALL" && m.call?.mode === "sfu") return m.call.status === "ongoing" ? m : null;
    }
    return null;
  }, [messages, conv?.kind]);
  const inLiveCall = !!liveGroupCall && gcall.callId === liveGroupCall.id && (gcall.phase === "joining" || gcall.phase === "active");
  /** Names for the call tiles (people who join before saying hello still get theirs). */
  const rememberPeople = () => conv && groupCall.remember(conv.members.map((m) => ({ id: m.user_id, name: m.name })));
  const startCall = (kind: "voice" | "video") => {
    if (!conv) return;
    if (conv.kind === "GROUP") {
      rememberPeople();
      groupCall.start(conv.id, conv.title, kind).catch((e) => toast.error(e?.message || "Couldn't start the call"));
      return;
    }
    if (!conv.other) return;
    callStore.start(conv.id, { id: conv.other.id, name: conv.other.name }, kind).catch((e) => toast.error(e?.message || "Couldn't start the call"));
  };
  const joinCall = (m: ChatMessage) => {
    if (!conv || !m.call) return;
    if (inLiveCall && gcall.callId === m.id) {
      groupCall.setMinimized(false);
      return;
    }
    rememberPeople();
    groupCall.join(m.id, conv.id, conv.title, m.call.kind).catch((e) => toast.error(e?.message || "Couldn't join the call"));
  };

  // ── make a task from a message ───────────────────────────────────────────
  const taskSeedNow = taskFor && conv ? taskSeed(taskFor, conv, recordTypes) : null;

  /** The new task's card goes in the chat as a reply to the message it came from. */
  const postTask = (m: ChatMessage, task: any) => {
    if (!conv || conv.as_admin || !conv.can.send || conv.id !== m.conversation_id || !task?.id) return;
    send({ body: "", mentions: [], files: [], localFiles: [], refs: [{ type: "task", id: Number(task.id), label: String(task.key || `Task ${task.id}`) }] }, m);
  };

  const retry = (m: ChatMessage) => {
    const o = m.client_id ? outbox.current.get(m.client_id) : null;
    if (!o) return;
    setMessages((cur) => cur.map((x) => (x === m ? { ...x, pending: true, failed: undefined } : x)));
    deliver({ ...m, pending: true, failed: undefined }, o);
  };

  const saveEdit = async (m: ChatMessage, body: string, mentions: number[], refs?: RecordRef[]) => {
    setEditing(null);
    if (body === (m.body || "") && !refs) return;
    if (!body && !m.files.length && !(refs ?? m.refs ?? []).length) return;
    try {
      upsertMessage(await chatApi.edit(m.id, body, mentions, refs?.map((r) => ({ type: r.type, id: r.id }))));
    } catch (e) {
      toast.error(apiError(e, "Couldn't save the change"));
    }
  };

  const remove = (m: ChatMessage) =>
    Modal.confirm({
      title: "Delete this message?",
      content: m.sender?.id === me ? "It's removed for everyone in the chat." : "You're deleting someone else's message as an Admin. It's removed for everyone.",
      okText: "Delete",
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await chatApi.remove(m.id);
          setMessages((cur) => cur.map((x) => (x.id === m.id ? { ...x, deleted: true, body: null, files: [], reactions: [] } : x)));
        } catch (e) {
          toast.error(apiError(e, "Couldn't delete it"));
        }
      },
    });

  const react = async (m: ChatMessage, emoji: string) => {
    try {
      const r = await chatApi.react(m.id, emoji);
      setMessages((cur) => cur.map((x) => (x.id === m.id ? { ...x, reactions: r.reactions } : x)));
    } catch (e) {
      toast.error(apiError(e, "Couldn't react"));
    }
  };

  const jumpTo = (id: number) => {
    if (messages.some((m) => m.id === id)) {
      setHighlightId(id);
      window.setTimeout(() => setHighlightId((h) => (h === id ? null : h)), 2200);
    } else if (conv) openConv(conv.id, id);
  };

  const openDirectWith = async (userId: number) => {
    try {
      const d = await chatApi.openDirect(userId);
      await loadChats();
      setTab("mine");
      setQuery("");
      select(d.id);
    } catch (e) {
      toast.error(apiError(e, "Couldn't open that chat"));
    }
  };

  const askPopups = async () => {
    try {
      const p = await Notification.requestPermission();
      setNotifyPerm(p);
      if (p === "granted") toast.success("Pop-ups are on for new messages while SameBook is in the background.");
    } catch {
      // not supported
    }
  };

  // ── render ───────────────────────────────────────────────────────────────
  const onlineCount = people.filter((p) => !p.is_me && live.presenceOf(p.id) !== "offline").length;
  const totalUnread = (chats || []).filter((c) => !c.muted).reduce((s, c) => s + c.unread, 0);
  const typingNames = conv ? live.whoIsTyping(conv.id).map((id) => conv.members.find((m) => m.user_id === id)?.name.split(" ")[0] || "Someone") : [];
  const stateChip =
    live.state === "live" ? (
      <span className="cx-live on">
        <i /> Live
      </span>
    ) : live.state === "polling" ? (
      <span className="cx-live poll" title={`Live updates are off on this server, so chats refresh every ${live.pollSeconds} seconds.${live.offReason ? ` Why: ${live.offReason}` : ""}`}>
        <ReloadOutlined /> Every {live.pollSeconds}s
      </span>
    ) : (
      <span className="cx-live off">
        <WifiOutlined /> Reconnecting…
      </span>
    );

  const renderChatItem = (c: ChatSummary) => {
    const typing = live.whoIsTyping(c.id).filter((id) => id !== me);
    const pres = c.other ? live.presenceOf(c.other.id) : null;
    const who = c.kind === "GROUP" && c.last_message?.sender_name ? `${c.last_message.sender_name}: ` : c.last_message?.sender_name === "You" ? "You: " : "";
    return (
      <li key={c.id}>
        <button type="button" className={`cx-item${c.id === activeId ? " active" : ""}${c.unread ? " unread" : ""}`} onClick={() => select(c.id)} aria-current={c.id === activeId ? "true" : undefined}>
          <Avatar name={c.title} id={c.other?.id} group={c.kind === "GROUP"} color={c.color} presence={pres} />
          <span className="cx-item-text">
            <span className="cx-item-top">
              <b>{c.title}</b>
              <time>{listTime(c.last_message?.created_at || c.last_message_at)}</time>
            </span>
            <span className="cx-item-bottom">
              {typing.length ? (
                <em className="cx-item-typing">{c.kind === "GROUP" ? `${typing.length === 1 ? people.find((p) => p.id === typing[0])?.name.split(" ")[0] || "Someone" : "Several people"} typing…` : "typing…"}</em>
              ) : (
                <span className="cx-item-preview">{c.last_message ? `${c.last_message.kind === "SYSTEM" ? "" : who}${c.last_message.preview}` : c.kind === "GROUP" ? `${c.member_count} people` : "Say hello 👋"}</span>
              )}
              {c.pinned && <PushpinFilled className="cx-item-pin" aria-label="Pinned" />}
              {c.muted && <SoundOutlined className="cx-item-muted" aria-label="Muted" />}
              {c.unread > 0 && <span className={`cx-count${c.muted ? " muted" : ""}`}>{c.unread > 99 ? "99+" : c.unread}</span>}
            </span>
          </span>
        </button>
      </li>
    );
  };

  const searching = tab === "mine" && query.trim().length >= 2;
  const visibleChats = (chats || []).filter((c) => !query.trim() || query.trim().length >= 2 || c.title.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className={`db-root cx-root${activeId ? " has-active" : ""}`}>
      <div className="db-hero cx-hero">
        <div className="db-hero-orb a" />
        <div className="db-hero-orb b" />
        <div className="db-hero-grid" />
        <div className="db-hero-inner">
          <div className="db-hero-left">
            <div className="db-hero-eyebrow">
              Chat & Meetings
              <span className="db-hero-company">{company}</span>
            </div>
            <div className="db-hero-title">
              <span className="db-hero-icon">
                <MessageOutlined />
              </span>
              Chat
              {stateChip}
            </div>
            <div className="db-hero-sub">Talk with your team live — one-to-one or in groups, with files, replies and reactions. Call anyone — or the whole group — with the phone or video button.</div>
          </div>
          <div className="db-hero-right">
            <div className="db-hero-stats cx-hero-stats">
              <div className="db-hero-stat">
                <b>{totalUnread}</b>
                <span>Unread</span>
              </div>
              <div className="db-hero-stat">
                <b>{onlineCount}</b>
                <span>Online now</span>
              </div>
              <div className="db-hero-stat">
                <b>{(chats || []).filter((c) => c.kind === "GROUP").length}</b>
                <span>Groups</span>
              </div>
            </div>
            <div className="db-hero-btns">
              {managesChat && (
                <button type="button" className="db-btn glass" onClick={() => setSettingsOpen(true)} aria-label="Chat & Meetings settings">
                  <SettingOutlined /> Settings
                </button>
              )}
              {canGroups && (
                <button type="button" className="db-btn glass" onClick={() => setNewChat({ open: true, mode: "group" })}>
                  <TeamOutlined /> New group
                </button>
              )}
              <button type="button" className="db-btn white" onClick={() => setNewChat({ open: true, mode: "person" })}>
                <PlusOutlined /> New chat
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className={`cx-shell${activeId ? " has-active" : ""}`} ref={shellRef} style={shellHeight ? { height: shellHeight } : undefined}>
        {/* ── Chats ── */}
        <aside className="cx-list" aria-label="Your chats">
          <div className="cx-list-head">
            {canManage && (
              <div className="cx-seg small" role="tablist" aria-label="Which chats">
                <button type="button" role="tab" aria-selected={tab === "mine"} className={tab === "mine" ? "on" : undefined} onClick={() => setTab("mine")}>
                  My chats
                </button>
                <button type="button" role="tab" aria-selected={tab === "all"} className={tab === "all" ? "on" : undefined} onClick={() => setTab("all")}>
                  <EyeOutlined /> All chats
                </button>
              </div>
            )}
            <label className="cx-search">
              <SearchOutlined />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tab === "all" ? "Search every chat by name or person" : "Search people, groups and messages"} aria-label="Search chats" />
              {query && (
                <button type="button" onClick={() => setQuery("")} aria-label="Clear search">
                  <CloseCircleFilled />
                </button>
              )}
            </label>
          </div>

          <div className="cx-list-body">
            {tab === "all" ? (
              adminChats === null ? (
                <div className="cx-list-loading">
                  <span className="cx-dots"><i /><i /><i /></span>
                </div>
              ) : (
                <ul className="cx-items">
                  <li className="cx-list-note">
                    <EyeOutlined /> Every chat in {company}. You can read them; only people in a chat can write in it.
                  </li>
                  {adminChats.map((c) => (
                    <li key={c.id}>
                      <button type="button" className={`cx-item${c.id === activeId ? " active" : ""}`} onClick={() => select(c.id)}>
                        <Avatar name={c.title} group={c.kind === "GROUP"} color={c.color} id={c.id} />
                        <span className="cx-item-text">
                          <span className="cx-item-top">
                            <b>{c.title}</b>
                            <time>{listTime(c.last_message_at)}</time>
                          </span>
                          <span className="cx-item-bottom">
                            <span className="cx-item-preview">
                              {c.kind === "GROUP" ? `${c.member_count} people · ` : ""}
                              {c.messages} message{c.messages === 1 ? "" : "s"}
                            </span>
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                  {!adminChats.length && <li className="cx-list-empty">No chats{query.trim() ? " match that search" : " yet"}.</li>}
                </ul>
              )
            ) : searching ? (
              <div className="cx-results">
                {!results ? (
                  <div className="cx-list-loading">
                    <span className="cx-dots"><i /><i /><i /></span>
                  </div>
                ) : (
                  <>
                    {results.people.length > 0 && (
                      <section>
                        <h4>People</h4>
                        <ul className="cx-items">
                          {results.people.map((p) => (
                            <li key={p.id}>
                              <button type="button" className="cx-item" onClick={() => openDirectWith(p.id)}>
                                <Avatar name={p.name} id={p.id} presence={live.presenceOf(p.id)} />
                                <span className="cx-item-text">
                                  <span className="cx-item-top">
                                    <b>{p.name}</b>
                                  </span>
                                  <span className="cx-item-bottom">
                                    <span className="cx-item-preview">{p.designation || PRESENCE_TEXT[live.presenceOf(p.id)]}</span>
                                  </span>
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}
                    {results.conversations.length > 0 && (
                      <section>
                        <h4>Groups</h4>
                        <ul className="cx-items">
                          {results.conversations.map((g) => (
                            <li key={g.id}>
                              <button type="button" className="cx-item" onClick={() => (setQuery(""), select(g.id))}>
                                <Avatar name={g.title} group color={g.color} />
                                <span className="cx-item-text">
                                  <span className="cx-item-top">
                                    <b>{g.title}</b>
                                  </span>
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}
                    <section>
                      <h4>Messages</h4>
                      <ul className="cx-items">
                        {results.messages.map((r) => (
                          <li key={r.id}>
                            <button type="button" className="cx-item hit" onClick={() => select(r.conversation_id, r.id)}>
                              <span className="cx-item-text">
                                <span className="cx-item-top">
                                  <b>{r.conversation_title}</b>
                                  <time>{listTime(r.created_at)}</time>
                                </span>
                                <span className="cx-hit">
                                  <em>{r.sender_name}:</em> {r.snippet}
                                </span>
                              </span>
                            </button>
                          </li>
                        ))}
                        {!results.messages.length && <li className="cx-list-empty">No messages match “{query.trim()}”.</li>}
                      </ul>
                    </section>
                  </>
                )}
              </div>
            ) : chats === null ? (
              <div className="cx-list-loading">
                {failed ? (
                  <button type="button" className="cx-btn sm" onClick={loadChats}>
                    <ReloadOutlined /> Try again
                  </button>
                ) : (
                  <span className="cx-dots"><i /><i /><i /></span>
                )}
              </div>
            ) : visibleChats.length ? (
              <ul className="cx-items">{visibleChats.map(renderChatItem)}</ul>
            ) : (
              <div className="cx-list-empty big">
                <MessageOutlined />
                <b>No chats yet</b>
                <span>Start one with a colleague, or make a group for your team.</span>
                <button type="button" className="cx-btn primary sm" onClick={() => setNewChat({ open: true, mode: "person" })}>
                  <PlusOutlined /> New chat
                </button>
              </div>
            )}
          </div>

          <div className="cx-list-foot">
            {pushable ? (
              <button type="button" className={`cx-link${pushOn ? " quiet" : ""}`} onClick={() => setPushOpen(true)}>
                <BellOutlined /> {pushOn ? "Notifications are on here" : "Get notifications when SameBook is closed"}
              </button>
            ) : (
              notifyPerm === "default" && (
                <button type="button" className="cx-link" onClick={askPopups}>
                  <BellOutlined /> Turn on pop-ups for new messages
                </button>
              )
            )}
            <span className="cx-privacy" title="Your company's Admins can read chats, as for any work messaging.">
              <LockOutlined /> Chats stay inside {company}. Admins can read them.
            </span>
          </div>
        </aside>

        {/* ── Conversation ── */}
        <section
          className={`cx-panel${dragging ? " dragging" : ""}`}
          aria-label="Conversation"
          onDragOver={(e) => {
            if (!conv?.can.send || !e.dataTransfer?.types?.includes("Files")) return;
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDragging(false);
          }}
          onDrop={(e) => {
            if (!conv?.can.send) return;
            e.preventDefault();
            setDragging(false);
            const files = Array.from(e.dataTransfer?.files || []);
            if (files.length) setDropped(files);
          }}
        >
          {!activeId ? (
            <div className="cx-welcome">
              <div className="cx-welcome-icon">
                <MessageOutlined />
              </div>
              <h2>Pick a chat, or start a new one</h2>
              <p>Message a colleague one-to-one, or make a group for a team, a branch or a project.</p>
              <div className="cx-welcome-btns">
                <button type="button" className="cx-btn primary" onClick={() => setNewChat({ open: true, mode: "person" })}>
                  <PlusOutlined /> New chat
                </button>
                {canGroups && (
                  <button type="button" className="cx-btn" onClick={() => setNewChat({ open: true, mode: "group" })}>
                    <TeamOutlined /> New group
                  </button>
                )}
              </div>
              <p className="cx-welcome-note">
                <LockOutlined /> Only people in {company} can see these chats. Your company's Admins can read them.
              </p>
            </div>
          ) : !conv || loadingConv ? (
            <div className="cx-panel-loading">
              <span className="cx-dots"><i /><i /><i /></span>
            </div>
          ) : (
            <>
              <header className="cx-head">
                <button type="button" className="cx-icon-btn cx-back" onClick={() => select(null)} aria-label="Back to chats">
                  <ArrowLeftOutlined />
                </button>
                <button type="button" className="cx-head-who" onClick={() => setInfoOpen(true)}>
                  <Avatar name={conv.title} id={conv.other?.id} group={conv.kind === "GROUP"} color={conv.color} presence={conv.other ? live.presenceOf(conv.other.id) : null} />
                  <span>
                    <b>{conv.title}</b>
                    <em>
                      {typingNames.length
                        ? `${typingNames.join(", ")} ${typingNames.length === 1 ? "is" : "are"} typing…`
                        : conv.kind === "GROUP" || conv.as_admin
                          ? `${conv.members.length} people · ${conv.members.slice(0, 4).map((m) => (m.is_me ? "You" : m.name.split(" ")[0])).join(", ")}${conv.members.length > 4 ? "…" : ""}`
                          : conv.other
                            ? !conv.other.active
                              ? "Account switched off"
                              : [PRESENCE_TEXT[live.presenceOf(conv.other.id)], conv.other.designation].filter(Boolean).join(" · ")
                            : ""}
                    </em>
                  </span>
                </button>
                {conv.as_admin && (
                  <span className="cx-admin-chip" title="You're not in this chat. As an Admin you can read it.">
                    <EyeOutlined /> Reading as Admin
                  </span>
                )}
                {canCall && liveGroupCall && (
                  <Tooltip title={inLiveCall ? "Open the call" : callBlocked || "Join the call going on in this group"}>
                    <button
                      type="button"
                      className="cx-join-btn"
                      onClick={() => joinCall(liveGroupCall)}
                      disabled={!inLiveCall && !!callBlocked}
                      aria-label={inLiveCall ? "Open the call" : `Join the call in ${conv.title}`}
                    >
                      {liveGroupCall.call?.kind === "video" ? <VideoCameraOutlined /> : <PhoneOutlined />}
                      <span>{inLiveCall ? "In call" : "Join"}</span>
                      <em>{(liveGroupCall.call?.members || []).length}</em>
                    </button>
                  </Tooltip>
                )}
                {canCall && !liveGroupCall && (
                  <>
                    <Tooltip title={callBlocked || "Voice call"}>
                      <button type="button" className="cx-icon-btn cx-call-btn" onClick={() => startCall("voice")} disabled={!!callBlocked} aria-label={`Voice call ${conv.title}`}>
                        <PhoneOutlined />
                      </button>
                    </Tooltip>
                    <Tooltip title={callBlocked || "Video call"}>
                      <button type="button" className="cx-icon-btn cx-call-btn" onClick={() => startCall("video")} disabled={!!callBlocked} aria-label={`Video call ${conv.title}`}>
                        <VideoCameraOutlined />
                      </button>
                    </Tooltip>
                  </>
                )}
                {conv.meeting_id ? (
                  <Tooltip title="Meeting details — time, notes, guest link">
                    <button type="button" className="cx-icon-btn" onClick={() => navigate(`/app/meetings?m=${conv.meeting_id}`)} aria-label="Meeting details">
                      <CalendarOutlined />
                    </button>
                  </Tooltip>
                ) : (
                  conv.kind === "GROUP" &&
                  !conv.as_admin &&
                  canMeetings && (
                    <Tooltip title="Schedule a meeting with this group">
                      <button
                        type="button"
                        className="cx-icon-btn cx-call-btn"
                        onClick={() =>
                          navigate(
                            `/app/meetings?new=1&with=${conv.members
                              .filter((m) => !m.is_me)
                              .map((m) => m.user_id)
                              .join(",")}&title=${encodeURIComponent(conv.title)}`,
                          )
                        }
                        aria-label="Schedule a meeting with this group"
                      >
                        <CalendarOutlined />
                      </button>
                    </Tooltip>
                  )
                )}
                <button type="button" className="cx-icon-btn" onClick={() => setInfoOpen(true)} aria-label="Chat info">
                  <InfoCircleOutlined />
                </button>
              </header>

              <ChatThread
                conv={conv}
                me={me}
                messages={messages}
                hasOlder={hasOlder}
                loadingOlder={loadingOlder}
                onLoadOlder={loadOlder}
                firstUnreadId={firstUnreadId}
                highlightId={highlightId}
                onReply={(m) => (setEditing(null), setReplyTo(m))}
                onEdit={(m) => (setReplyTo(null), setEditing(m))}
                onDelete={remove}
                onReact={react}
                onRetry={retry}
                onDiscard={(m) => setMessages((cur) => cur.filter((x) => x !== m))}
                onJumpTo={jumpTo}
                onAtBottom={(b) => {
                  atBottom.current = b;
                  if (b) markRead();
                }}
                typingNames={typingNames}
                onMakeTask={canMakeTask ? setTaskFor : undefined}
                onCallBack={canCall && !callBlocked ? startCall : undefined}
                onJoinCall={canCall ? joinCall : undefined}
                inCallId={inLiveCall ? gcall.callId : null}
              />

              {hasNewer && (
                <button type="button" className="cx-latest" onClick={() => openConv(conv.id)}>
                  You're looking at older messages — jump to the latest
                </button>
              )}

              {conv.as_admin ? (
                <div className="cx-readonly">
                  <EyeOutlined /> You're reading this chat as an Admin. Only people in it can write here.
                </div>
              ) : !conv.can.send ? (
                <div className="cx-readonly">{conv.other && !conv.other.active ? `${conv.other.name}'s account is switched off, so they can't get messages.` : "You can't write in this chat."}</div>
              ) : (
                <ChatComposer
                  conv={conv}
                  me={me}
                  replyTo={replyTo}
                  editing={editing}
                  onCancelReply={() => setReplyTo(null)}
                  onCancelEdit={() => setEditing(null)}
                  onSend={send}
                  onSaveEdit={saveEdit}
                  incoming={dropped}
                  onIncomingTaken={() => setDropped(null)}
                  focusKey={focusKey}
                  recordTypes={recordTypes}
                />
              )}
              {dragging && <div className="cx-drop">Drop files to send them in this chat</div>}
            </>
          )}
        </section>
      </div>

      <ConnectSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <PushModal open={pushOpen} onClose={() => setPushOpen(false)} />
      <NewChatModal
        allowGroups={canGroups}
        open={newChat.open}
        mode={newChat.mode}
        people={people}
        onClose={() => setNewChat((s) => ({ ...s, open: false }))}
        onOpened={async (d) => {
          setNewChat((s) => ({ ...s, open: false }));
          await loadChats();
          setTab("mine");
          select(d.id);
        }}
      />
      <ChatInfoDrawer
        open={infoOpen}
        conv={conv}
        people={people}
        onClose={() => setInfoOpen(false)}
        onChanged={(d) => {
          setConv(d);
          loadChatsSoon();
        }}
        onLeft={(id) => {
          setInfoOpen(false);
          setChats((cur) => cur && cur.filter((c) => c.id !== id));
          select(null);
        }}
        onMessage={(userId) => {
          setInfoOpen(false);
          openDirectWith(userId);
        }}
      />
      {taskFor && taskSeedNow && (
        <Suspense fallback={null}>
          <TaskFormModal
            open
            onClose={() => setTaskFor(null)}
            defaultTitle={taskSeedNow.title}
            defaultDescription={taskSeedNow.description}
            defaultLink={taskSeedNow.link}
            source={
              <>
                <MessageOutlined />
                <span>
                  From {taskSeedNow.who}’s message in {taskSeedNow.where}
                </span>
              </>
            }
            onCreated={(task: any) => postTask(taskFor, task)}
          />
        </Suspense>
      )}
    </div>
  );
};

export default ChatPage;
