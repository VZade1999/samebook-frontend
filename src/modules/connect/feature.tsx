import React, { lazy, useEffect, useRef } from "react";
import { Badge, notification } from "antd";
import { CalendarOutlined, MessageOutlined } from "@ant-design/icons";
import { useLocation, useNavigate } from "react-router-dom";
import type { FeatureManifest } from "@/features/types";
import { messagePreview } from "./api";
import CallOverlay from "./calls/CallOverlay";
import { myUserId } from "./ChatBits";
import { type LiveEvent, chatLive, useLive, useLiveEvent } from "./live";
import MeetingsGlobal from "./meetings/MeetingsGlobal";
import { onNotificationTap, pushOnHere, refreshPush } from "./push";

const ChatPage = lazy(() => import("./ChatPage"));
const MeetingsPage = lazy(() => import("./meetings/MeetingsPage"));


/** Sidebar label with the unread count. */
const ChatLabel: React.FC = () => {
  const live = useLive();
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      Chat
      {live.unread > 0 && <Badge count={live.unread} size="small" overflowCount={99} color="#0D9488" title={`${live.unread} unread message${live.unread === 1 ? "" : "s"}`} />}
    </span>
  );
};

/** A soft two-note chime made in the browser (no sound file to load). */
let audio: AudioContext | null = null;
let lastChime = 0;
const chime = () => {
  if (Date.now() - lastChime < 1500) return;
  lastChime = Date.now();
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    audio = audio || new Ctx();
    if (audio.state === "suspended") audio.resume().catch(() => undefined);
    const now = audio.currentTime;
    [880, 1320].forEach((freq, i) => {
      const osc = audio!.createOscillator();
      const gain = audio!.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.08, now + i * 0.12 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.12 + 0.25);
      osc.connect(gain).connect(audio!.destination);
      osc.start(now + i * 0.12);
      osc.stop(now + i * 0.12 + 0.3);
    });
  } catch {
    // no sound on this device
  }
};

/**
 * Mounted once in the app shell while Chat is on: keeps the live connection,
 * shows the unread count in the tab title, and chimes / pops up for new
 * messages that aren't on screen (muted chats stay quiet).
 */
const ChatGlobal: React.FC = () => {
  // Everyone in a company with Chat connected may chat; this only mounts then.
  const allowed = true;
  const live = useLive();
  const navigate = useNavigate();
  const location = useLocation();
  const onChatPage = location.pathname.startsWith("/app/chat");
  const pageRef = useRef(onChatPage);
  pageRef.current = onChatPage;

  useEffect(() => {
    const me = myUserId();
    if (!allowed || !me) return;
    chatLive.start(me);
    return () => chatLive.stop();
  }, [allowed]);

  // Phone notifications: keep this browser's sign-up current, and open the
  // right page when one is tapped while SameBook is already open.
  useEffect(() => {
    void refreshPush();
    return onNotificationTap((path) => navigate(path));
  }, [navigate]);

  // "(3) SameBook" in the tab title while there are unread messages.
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\+?\)\s+/, "");
    const n = live.unread;
    document.title = n > 0 ? `(${n > 99 ? "99+" : n}) ${base}` : base;
  }, [live.unread, location.pathname]);

  useLiveEvent((e: LiveEvent) => {
    if (e.t !== "msg.new" || !allowed) return;
    const m = e.message;
    const me = chatLive.me;
    // Calls ring on their own (calls/callStore); a missed one shows in the bell.
    if (!m || m.kind === "SYSTEM" || m.kind === "CALL" || m.sender?.id === me || chatLive.muted.has(e.conversation_id)) return;
    const onScreen = chatLive.viewing === e.conversation_id && !document.hidden;
    if (onScreen) return;
    chime();
    const mentioned = me != null && m.mentions?.includes(me);
    const where = e.conversation?.kind === "GROUP" && e.conversation.title ? ` in ${e.conversation.title}` : "";
    const title = `${m.sender?.name || "Someone"}${mentioned ? " mentioned you" : ""}${where}`;
    const body = m.body
      ? m.body.replace(/\s+/g, " ").slice(0, 140)
      : m.files?.length
        ? m.files.length === 1
          ? "📎 Sent a file"
          : `📎 Sent ${m.files.length} files`
        : m.refs?.length
          ? messagePreview(m, 140)
          : "New message";
    const link = `/app/chat?c=${e.conversation_id}`;
    if (document.hidden) {
      // With phone notifications on here, the service worker shows it instead.
      if (!pushOnHere() && typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          const n = new Notification(title, { body, tag: `samebook-chat-${e.conversation_id}` });
          n.onclick = () => {
            window.focus();
            navigate(link);
            n.close();
          };
        } catch {
          // some phones only allow notifications from a service worker
        }
      }
      return;
    }
    if (pageRef.current) return; // on the Chat page the list shows it
    const key = `chat-${e.conversation_id}`;
    notification.open({
      key,
      message: title,
      description: body,
      icon: <MessageOutlined style={{ color: "#0D9488" }} />,
      placement: "bottomRight",
      duration: 6,
      onClick: () => {
        navigate(link);
        notification.destroy(key);
      },
      style: { cursor: "pointer" },
    });
  });

  // Calls show over any page: ringing, the call screen, or the mini bar;
  // and meeting pop-ups (starting soon, a guest waiting to be let in).
  return (
    <>
      <CallOverlay />
      <MeetingsGlobal />
    </>
  );
};

/**
 * Chat & Meetings (the add-on "connect"): chat, records in chat, 1-to-1 and
 * group calls, and scheduled meetings (with guests from outside).
 */
const connectFeature: FeatureManifest = {
  key: "connect",
  module: "connect",
  name: "Chat & Meetings",
  // Everyone in the company (no permission needed); the add-on switch decides.
  routes: [
    { path: "/chat", element: <ChatPage /> },
    { path: "/meetings", element: <MeetingsPage /> },
  ],
  sidebar: [
    { key: "/app/chat", label: <ChatLabel />, icon: <MessageOutlined /> },
    { key: "/app/meetings", label: "Meetings", icon: <CalendarOutlined /> },
  ],
  globals: [ChatGlobal],
};

export default connectFeature;
