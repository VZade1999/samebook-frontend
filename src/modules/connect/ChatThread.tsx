import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Dropdown, Tooltip, message as toast } from "antd";
import {
  ArrowDownOutlined,
  CheckSquareOutlined,
  ClockCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  EllipsisOutlined,
  ExclamationCircleOutlined,
  PhoneOutlined,
  RollbackOutlined,
  SmileOutlined,
  StopOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import { type ChatDetail, type ChatMessage, callWords, clockTime, dayKey, dayLabel } from "./api";
import { Avatar, MessageFiles, QUICK_REACTIONS, RichText, toneFor } from "./ChatBits";
import { RecordCards } from "./ChatRecords";

const GROUP_GAP_MS = 5 * 60 * 1000;

/** Centres an element inside the chat's own scroll box (scrollIntoView would scroll the whole page too). */
const centreIn = (box: HTMLElement, el: HTMLElement, smooth = false) => {
  const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  box.scrollTo({ top: Math.max(0, top - box.clientHeight / 2 + el.offsetHeight / 2), behavior: smooth ? "smooth" : "auto" });
};

/** ✓ sent · ✓✓ seen by some (grey) · ✓✓ seen by everyone (blue). */
const Ticks: React.FC<{ state: "sent" | "some" | "all" }> = ({ state }) => (
  <svg className={`cx-ticks ${state}`} viewBox="0 0 18 11" width="16" height="10" aria-hidden>
    <path d="M1 6l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    {state !== "sent" && <path d="M7.5 8.6l.9.9 6-7" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />}
  </svg>
);

interface Props {
  conv: ChatDetail;
  me: number | null;
  messages: ChatMessage[];
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  /** The first message that was unread when the chat opened. */
  firstUnreadId: number | null;
  highlightId: number | null;
  onReply: (m: ChatMessage) => void;
  onEdit: (m: ChatMessage) => void;
  onDelete: (m: ChatMessage) => void;
  onReact: (m: ChatMessage, emoji: string) => void;
  onRetry: (m: ChatMessage) => void;
  onDiscard: (m: ChatMessage) => void;
  onJumpTo: (id: number) => void;
  onAtBottom: (atBottom: boolean) => void;
  typingNames: string[];
  /** Offered when this person may create tasks. */
  onMakeTask?: (m: ChatMessage) => void;
  /** Call again from a call in the history (1-to-1: the other person; group: the group). */
  onCallBack?: (kind: "voice" | "video") => void;
  /** Groups: join the call that's going on (from its card). */
  onJoinCall?: (m: ChatMessage) => void;
  /** The group call you're in (its card says so instead of "Join"). */
  inCallId?: number | null;
}

const ChatThread: React.FC<Props> = ({
  conv,
  me,
  messages,
  hasOlder,
  loadingOlder,
  onLoadOlder,
  firstUnreadId,
  highlightId,
  onReply,
  onEdit,
  onDelete,
  onReact,
  onRetry,
  onDiscard,
  onJumpTo,
  onAtBottom,
  typingNames,
  onMakeTask,
  onCallBack,
  onJoinCall,
  inCallId,
}) => {
  const box = useRef<HTMLDivElement>(null);
  const [actionsFor, setActionsFor] = useState<number | null>(null);
  const [reactFor, setReactFor] = useState<number | null>(null);
  const [newBelow, setNewBelow] = useState(0);
  const atBottom = useRef(true);
  const prev = useRef<{ conv: number; first: number | null; last: number | null; height: number; count: number }>({ conv: 0, first: null, last: null, height: 0, count: 0 });

  const others = useMemo(() => conv.members.filter((m) => m.user_id !== me), [conv.members, me]);
  const mentionable = useMemo(() => conv.members.map((m) => ({ id: m.user_id, name: m.name })), [conv.members]);

  const nearBottom = () => {
    const el = box.current;
    return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  const toBottom = useCallback((smooth = false) => {
    const el = box.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    setNewBelow(0);
  }, []);

  // Keep the reader's place: jump in on open, stick to the bottom for new
  // messages, and don't jump when older ones load above.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const first = messages[0]?.id ?? null;
    const last = messages[messages.length - 1]?.id ?? null;
    const p = prev.current;
    if (p.conv !== conv.id) {
      const target =
        (highlightId && el.querySelector<HTMLElement>(`[data-mid="${highlightId}"]`)) ||
        (firstUnreadId && el.querySelector<HTMLElement>(".cx-unread-line")) ||
        null;
      if (target) centreIn(el, target);
      else el.scrollTop = el.scrollHeight;
      setNewBelow(0);
    } else if (first !== p.first && last === p.last && p.height) {
      el.scrollTop += el.scrollHeight - p.height; // older messages loaded above
    } else if (last !== p.last && messages.length >= p.count) {
      const lastMsg = messages[messages.length - 1];
      if (atBottom.current || lastMsg?.sender?.id === me) toBottom(!!p.last);
      else if (lastMsg && lastMsg.sender?.id !== me) setNewBelow((n) => n + 1);
    }
    prev.current = { conv: conv.id, first, last, height: el.scrollHeight, count: messages.length };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, conv.id]);

  // Jumping to a message (from search or a reply) after it's loaded.
  useEffect(() => {
    if (!highlightId) return;
    const b = box.current;
    const el = b?.querySelector<HTMLElement>(`[data-mid="${highlightId}"]`);
    if (b && el) centreIn(b, el, true);
  }, [highlightId, messages]);

  // Images loading push content down; keep the bottom pinned if we were there.
  useEffect(() => {
    const el = box.current;
    if (!el || !("ResizeObserver" in window)) return;
    const inner = el.firstElementChild;
    if (!inner) return;
    const ro = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
      prev.current.height = el.scrollHeight;
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, [conv.id]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    const bottom = nearBottom();
    if (bottom !== atBottom.current) {
      atBottom.current = bottom;
      onAtBottom(bottom);
    }
    if (bottom && newBelow) setNewBelow(0);
    if (el.scrollTop < 120 && hasOlder && !loadingOlder) onLoadOlder();
  };

  useEffect(() => {
    atBottom.current = true;
    onAtBottom(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conv.id]);

  const tickState = (m: ChatMessage): "sent" | "some" | "all" => {
    if (!others.length) return "sent";
    const readers = others.filter((o) => o.last_read_message_id >= m.id).length;
    return readers === others.length ? "all" : readers > 0 ? "some" : "sent";
  };
  const seenBy = (m: ChatMessage) => others.filter((o) => o.last_read_message_id >= m.id).map((o) => o.name);

  const copy = async (m: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(m.body || "");
      toast.success("Copied");
    } catch {
      toast.error("Couldn't copy");
    }
  };

  const rows: React.ReactNode[] = [];
  let lastDay = "";
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const day = dayKey(m.created_at);
    if (day && day !== lastDay) {
      rows.push(
        <div key={`d${day}`} className="cx-day" role="separator">
          <span>{dayLabel(m.created_at)}</span>
        </div>,
      );
      lastDay = day;
    }
    if (firstUnreadId && m.id === firstUnreadId) {
      rows.push(
        <div key="unread" className="cx-unread-line" role="separator">
          <span>New messages</span>
        </div>,
      );
    }
    if (m.kind === "SYSTEM") {
      rows.push(
        <div key={m.id} className="cx-system" data-mid={m.id}>
          <span>{m.body}</span>
          <time>{clockTime(m.created_at)}</time>
        </div>,
      );
      continue;
    }
    if (m.kind === "CALL" && m.call && !m.deleted) {
      // A call in the history: who called, how it went, and call back.
      const w = callWords(m.call, me);
      const callMine = m.sender?.id === me;
      const over = !["ringing", "ongoing"].includes(m.call.status);
      const callKind = m.call.kind;
      rows.push(
        <div key={m.id} data-mid={m.id} className={`cx-msg cx-callrow${callMine ? " mine" : ""}${highlightId === m.id ? " flash" : ""}`}>
          {!callMine && (
            <span className="cx-msg-av">
              <Avatar name={m.sender?.name || "?"} id={m.sender?.id} size="sm" />
            </span>
          )}
          <div className="cx-msg-col">
            {conv.kind === "GROUP" && !callMine && <span className={`cx-msg-name t-${toneFor(m.sender?.id)}`}>{m.sender?.name}</span>}
            <div className={`cx-callcard${w.missed ? " missed" : ""}${over ? "" : " live"}`}>
              <span className="cx-callcard-icon">{callKind === "video" ? <VideoCameraOutlined /> : <PhoneOutlined />}</span>
              <span className="cx-callcard-text">
                <b>{w.title}</b>
                <em>
                  {w.sub} · {clockTime(m.created_at)}
                </em>
              </span>
              {onCallBack && over && (
                <button type="button" className="cx-callback" onClick={() => onCallBack(callKind)}>
                  {w.missed ? "Call back" : "Call again"}
                </button>
              )}
              {onJoinCall && !over && m.call.mode === "sfu" && (
                <button type="button" className={`cx-callback join${inCallId === m.id ? " in" : ""}`} onClick={() => onJoinCall(m)}>
                  {inCallId === m.id ? "In call" : "Join"}
                </button>
              )}
            </div>
          </div>
        </div>,
      );
      continue;
    }
    const before = messages[i - 1];
    const after = messages[i + 1];
    const mine = m.sender?.id === me;
    const t = new Date(m.created_at || 0).getTime();
    const standalone = (x: ChatMessage) => x.kind === "SYSTEM" || x.kind === "CALL";
    const joinsPrev =
      !!before && !standalone(before) && before.sender?.id === m.sender?.id && dayKey(before.created_at) === day && t - new Date(before.created_at || 0).getTime() < GROUP_GAP_MS && !(firstUnreadId && m.id === firstUnreadId);
    const joinsNext =
      !!after && !standalone(after) && after.sender?.id === m.sender?.id && dayKey(after.created_at) === day && new Date(after.created_at || 0).getTime() - t < GROUP_GAP_MS && !(firstUnreadId && after.id === firstUnreadId);
    const showName = conv.kind === "GROUP" && !mine && !joinsPrev;
    const open = actionsFor === m.id;
    const canAct = !m.deleted && !m.pending && !m.failed && !conv.as_admin;
    const refs = m.refs || [];
    const menu = [
      onMakeTask && m.kind === "TEXT" ? { key: "task", icon: <CheckSquareOutlined />, label: "Make a task", onClick: () => onMakeTask(m) } : null,
      m.body ? { key: "copy", icon: <CopyOutlined />, label: "Copy text", onClick: () => copy(m) } : null,
      mine && m.kind === "TEXT" && !m.deleted && m.body !== null ? { key: "edit", icon: <EditOutlined />, label: "Edit", onClick: () => onEdit(m) } : null,
      (mine || conv.can.delete_any) && !m.deleted ? { key: "delete", icon: <DeleteOutlined />, label: mine ? "Delete" : "Delete (Admin)", danger: true, onClick: () => onDelete(m) } : null,
    ].filter(Boolean) as any[];

    rows.push(
      <div
        key={m.client_id && m.pending ? m.client_id : m.id}
        data-mid={m.id}
        className={`cx-msg${mine ? " mine" : ""}${joinsPrev ? " joined" : ""}${joinsNext ? " joins" : ""}${m.pending ? " pending" : ""}${m.failed ? " failed" : ""}${highlightId === m.id ? " flash" : ""}${open ? " acting" : ""}`}
      >
        {!mine && <span className="cx-msg-av">{!joinsNext ? <Avatar name={m.sender?.name || "?"} id={m.sender?.id} size="sm" /> : null}</span>}
        <div className="cx-msg-col">
          {showName && <span className={`cx-msg-name t-${toneFor(m.sender?.id)}`}>{m.sender?.name}</span>}
          <div className="cx-bubble-row">
            <div
              className={`cx-bubble${m.deleted ? " deleted" : ""}${m.files.length && !m.body ? " files-only" : ""}${refs.length && !m.body && !m.files.length ? " cards-only" : ""}`}
              onClick={() => {
                if (window.matchMedia("(hover: none)").matches && canAct) setActionsFor(open ? null : m.id);
              }}
            >
              {m.reply_to && !m.deleted && (
                <button type="button" className="cx-quote" onClick={(e) => (e.stopPropagation(), onJumpTo(m.reply_to!.id))} disabled={m.reply_to.missing}>
                  <b>{m.reply_to.sender_name || "Message"}</b>
                  <span>{m.reply_to.deleted ? "Message deleted" : m.reply_to.preview || "…"}</span>
                </button>
              )}
              {m.deleted ? (
                <span className="cx-deleted">
                  <StopOutlined /> This message was deleted
                </span>
              ) : (
                <>
                  {m.files.length > 0 && <MessageFiles files={m.files} />}
                  {m.body && (
                    <span className="cx-text">
                      <RichText text={m.body} mentions={mentionable.filter((x) => m.mentions.includes(x.id))} me={me} records={refs} />
                    </span>
                  )}
                  {refs.length > 0 && <RecordCards refs={refs} />}
                </>
              )}
              <span className="cx-meta">
                {m.edited && !m.deleted && <em>edited</em>}
                <time dateTime={m.created_at || undefined}>{clockTime(m.created_at)}</time>
                {mine && !m.deleted && (m.pending ? <ClockCircleOutlined className="cx-pending" aria-label="Sending" /> : m.failed ? null : (
                  conv.kind === "GROUP" && others.length > 1 ? (
                    <Tooltip title={seenBy(m).length ? `Seen by ${seenBy(m).join(", ")}` : "Sent"}>
                      <span>
                        <Ticks state={tickState(m)} />
                      </span>
                    </Tooltip>
                  ) : (
                    <span title={tickState(m) === "all" ? "Seen" : "Sent"}>
                      <Ticks state={tickState(m)} />
                    </span>
                  )
                ))}
              </span>
            </div>
            {canAct && (
              <div className="cx-actions" onClick={(e) => e.stopPropagation()}>
                <Dropdown
                  trigger={["click"]}
                  open={reactFor === m.id}
                  onOpenChange={(o) => setReactFor(o ? m.id : null)}
                  placement={mine ? "topRight" : "topLeft"}
                  popupRender={() => (
                    <div className="cx-react-pop">
                      {QUICK_REACTIONS.map((e) => (
                        <button key={e} type="button" onClick={() => (onReact(m, e), setReactFor(null), setActionsFor(null))} aria-label={`React ${e}`}>
                          {e}
                        </button>
                      ))}
                    </div>
                  )}
                >
                  <button type="button" className="cx-icon-btn sm" aria-label="React">
                    <SmileOutlined />
                  </button>
                </Dropdown>
                {conv.can.send && (
                  <button type="button" className="cx-icon-btn sm" aria-label="Reply" onClick={() => (onReply(m), setActionsFor(null))}>
                    <RollbackOutlined />
                  </button>
                )}
                {menu.length > 0 && (
                  <Dropdown trigger={["click"]} menu={{ items: menu, onClick: () => setActionsFor(null) }} placement={mine ? "bottomRight" : "bottomLeft"}>
                    <button type="button" className="cx-icon-btn sm" aria-label="More">
                      <EllipsisOutlined />
                    </button>
                  </Dropdown>
                )}
              </div>
            )}
          </div>
          {m.failed && (
            <div className="cx-failed">
              <ExclamationCircleOutlined /> Not sent{m.failed !== "1" ? ` — ${m.failed}` : ""}.
              <button type="button" onClick={() => onRetry(m)}>
                Try again
              </button>
              <button type="button" onClick={() => onDiscard(m)}>
                Remove
              </button>
            </div>
          )}
          {m.reactions.length > 0 && !m.deleted && (
            <div className="cx-reactions">
              {m.reactions.map((r) => {
                const names = r.users.map((u) => conv.members.find((x) => x.user_id === u)?.name || "Someone");
                const minePick = me != null && r.users.includes(me);
                return (
                  <Tooltip key={r.emoji} title={names.join(", ")}>
                    <button type="button" className={minePick ? "on" : undefined} onClick={() => !conv.as_admin && onReact(m, r.emoji)} disabled={conv.as_admin}>
                      {r.emoji} <b>{r.users.length}</b>
                    </button>
                  </Tooltip>
                );
              })}
            </div>
          )}
        </div>
      </div>,
    );
  }

  return (
    <div className="cx-thread-wrap">
      <div className="cx-thread" ref={box} onScroll={onScroll} aria-live="polite" onClick={() => actionsFor && setActionsFor(null)}>
        <div className="cx-thread-inner">
          {hasOlder ? (
            <div className="cx-older">{loadingOlder ? <span className="cx-dots"><i /><i /><i /></span> : <button type="button" onClick={onLoadOlder}>Load earlier messages</button>}</div>
          ) : (
            <div className="cx-start">
              {conv.kind === "GROUP" ? `This is the start of ${conv.title}.` : `This is the start of your chat with ${conv.title}.`}
            </div>
          )}
          {rows}
          {typingNames.length > 0 && (
            <div className="cx-typing" aria-live="polite">
              <span className="cx-dots">
                <i />
                <i />
                <i />
              </span>
              {typingNames.length === 1 ? `${typingNames[0]} is typing…` : typingNames.length === 2 ? `${typingNames[0]} and ${typingNames[1]} are typing…` : "Several people are typing…"}
            </div>
          )}
        </div>
      </div>
      {newBelow > 0 && (
        <button type="button" className="cx-new-below" onClick={() => toBottom(true)}>
          <ArrowDownOutlined /> {newBelow} new message{newBelow === 1 ? "" : "s"}
        </button>
      )}
    </div>
  );
};

export default ChatThread;
