// Beside a group call: its chat (the group's or meeting's), and for a meeting
// the shared notes. Simple on purpose — the full chat is one click away.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { message as toast } from "antd";
import { CloseOutlined, SendOutlined } from "@ant-design/icons";
import { type ChatMessage, type MeetingDetail, apiError, callWords, chatApi, clientId, clockTime, meetingApi } from "../api";
import { myUserId } from "../ChatBits";
import { useLiveEvent } from "../live";
import { NotesBox } from "../meetings/MeetingDrawer";

const CallPanel: React.FC<{ conversationId: number; onClose: () => void }> = ({ conversationId, onClose }) => {
  const [tab, setTab] = useState<"chat" | "notes">("chat");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [meeting, setMeeting] = useState<MeetingDetail | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const me = myUserId();

  useEffect(() => {
    let gone = false;
    chatApi
      .messages(conversationId, { limit: 40 })
      .then((p) => !gone && setMessages(p.messages))
      .catch(() => undefined)
      .finally(() => !gone && setLoading(false));
    chatApi
      .conversation(conversationId)
      .then((c) => (c.meeting_id ? meetingApi.get(c.meeting_id) : null))
      .then((m) => !gone && m && setMeeting(m))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [conversationId]);

  // Seen while it's open.
  const lastId = messages.length ? messages[messages.length - 1].id : 0;
  useEffect(() => {
    if (lastId > 0) chatApi.read(conversationId, lastId).catch(() => undefined);
  }, [conversationId, lastId]);

  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, tab]);

  useLiveEvent((e) => {
    if (e.t === "msg.new" && e.conversation_id === conversationId) setMessages((cur) => (cur.some((m) => m.id === e.message.id) ? cur : [...cur, e.message]));
    if (e.t === "msg.edit" && e.conversation_id === conversationId) setMessages((cur) => cur.map((m) => (m.id === e.message.id ? e.message : m)));
    if (e.t === "msg.delete" && e.conversation_id === conversationId) setMessages((cur) => cur.map((m) => (m.id === e.message_id ? { ...m, deleted: true, body: null } : m)));
    if (e.t === "meeting.notes" && meeting && e.meeting_id === meeting.id) setMeeting((m) => (m ? { ...m, notes: e.notes, notes_by: e.notes_by, notes_at: e.notes_at } : m));
  });

  const send = useCallback(async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const m = await chatApi.send(conversationId, { body, client_id: clientId() });
      setMessages((cur) => (cur.some((x) => x.id === m.id) ? cur : [...cur, m]));
      setText("");
    } catch (e) {
      toast.error(apiError(e, "Couldn't send"));
    } finally {
      setSending(false);
    }
  }, [conversationId, text, sending]);

  return (
    <aside className="cg-panel" aria-label="Call chat and notes">
      <header className="cg-panel-head">
        <div className="cg-panel-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "chat"} className={tab === "chat" ? "on" : ""} onClick={() => setTab("chat")}>
            Chat
          </button>
          {meeting && (
            <button type="button" role="tab" aria-selected={tab === "notes"} className={tab === "notes" ? "on" : ""} onClick={() => setTab("notes")}>
              Notes
            </button>
          )}
        </div>
        <button type="button" className="cc-icon" onClick={onClose} aria-label="Close the panel">
          <CloseOutlined />
        </button>
      </header>

      {tab === "chat" ? (
        <>
          <div className="cg-panel-list" ref={list}>
            {loading && <p className="cg-panel-empty">Loading…</p>}
            {!loading && !messages.length && <p className="cg-panel-empty">No messages yet. Say hello — everyone in the group sees it.</p>}
            {messages.map((m) =>
              m.kind === "SYSTEM" ? (
                <p key={m.id} className="cg-panel-sys">
                  {m.body}
                </p>
              ) : m.kind === "CALL" && m.call ? (
                <p key={m.id} className="cg-panel-sys">
                  {callWords(m.call, me).line}
                </p>
              ) : (
                <div key={m.id} className={`cg-panel-msg${m.sender?.id === me ? " mine" : ""}`}>
                  {m.sender?.id !== me && <b>{m.sender?.name}</b>}
                  <span>{m.deleted ? <i>Message deleted</i> : m.body || (m.files?.length ? "📎 File" : m.refs?.length ? `🔗 ${m.refs.map((r) => r.label).join(", ")}` : "")}</span>
                  <time>{clockTime(m.created_at)}</time>
                </div>
              ),
            )}
          </div>
          <form
            className="cg-panel-send"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <textarea
              value={text}
              rows={1}
              maxLength={4000}
              placeholder="Message everyone"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              aria-label="Message everyone in the call's chat"
            />
            <button type="submit" className="cc-icon" disabled={!text.trim() || sending} aria-label="Send">
              <SendOutlined />
            </button>
          </form>
        </>
      ) : (
        meeting && (
          <div className="cg-panel-notes">
            <NotesBox m={meeting} onSaved={(n) => setMeeting((cur) => (cur ? { ...cur, ...n } : cur))} />
          </div>
        )
      )}
    </aside>
  );
};

export default CallPanel;
