// One meeting: when, Join, your answer, who's coming, agenda, guest link,
// guests waiting to be let in, and the shared notes. Edit / cancel for the
// organiser.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Button, Drawer, Input, Modal, Skeleton, Tag, Tooltip, message as toast } from "antd";
import {
  CalendarOutlined,
  CheckOutlined,
  CloseOutlined,
  CopyOutlined,
  EditOutlined,
  LinkOutlined,
  MessageOutlined,
  PhoneOutlined,
  ReloadOutlined,
  StopOutlined,
  TeamOutlined,
  UserAddOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { useNavigate } from "react-router-dom";
import { type MeetingDetail, type MeetingResponse, apiError, meetingApi } from "../api";
import { Avatar, myUserId } from "../ChatBits";
import { groupCall, useGroupCall } from "../calls/groupCall";
import { useLiveEvent } from "../live";
import { dayText, repeatLine, spanText } from "./time";
// The avatars are Chat's.
import "../chat.scss";

const RESPONSE: Record<MeetingResponse, { label: string; color: string }> = {
  yes: { label: "Going", color: "green" },
  maybe: { label: "Maybe", color: "gold" },
  no: { label: "Not going", color: "red" },
  pending: { label: "No answer yet", color: "default" },
};

/** Joins (or starts) the meeting's call. */
export const joinMeeting = (m: { conversation_id: number | null; title: string; kind: "voice" | "video"; attendees?: { user_id: number | null; name: string }[] }) => {
  if (!m.conversation_id) {
    toast.error("This meeting has no call room");
    return;
  }
  groupCall.remember((m.attendees || []).filter((a) => a.user_id).map((a) => ({ id: a.user_id!, name: a.name })));
  groupCall.start(m.conversation_id, m.title, m.kind).catch((e) => toast.error(e?.message || "Couldn't join the call"));
};

export const NotesBox: React.FC<{ m: MeetingDetail; onSaved: (n: { notes: string; notes_by: string; notes_at: string }) => void }> = ({ m, onSaved }) => {
  const [text, setText] = useState(m.notes);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const dirty = useRef(false);
  const timer = useRef<number | null>(null);
  const focused = useRef(false);

  // Someone else saved: show theirs unless you're typing.
  useEffect(() => {
    if (!dirty.current && !focused.current) setText(m.notes);
  }, [m.notes]);

  const save = useCallback(
    async (value: string) => {
      setState("saving");
      try {
        const r = await meetingApi.saveNotes(m.id, value);
        dirty.current = false;
        setState("saved");
        onSaved(r);
      } catch (e) {
        setState("failed");
        toast.error(apiError(e, "Couldn't save the notes"));
      }
    },
    [m.id, onSaved],
  );

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  return (
    <div className="mt-notes">
      <Input.TextArea
        value={text}
        disabled={!m.can.notes}
        onFocus={() => (focused.current = true)}
        onBlur={() => {
          focused.current = false;
          if (dirty.current) {
            if (timer.current) window.clearTimeout(timer.current);
            save(text);
          }
        }}
        onChange={(e) => {
          const v = e.target.value;
          setText(v);
          dirty.current = true;
          setState("idle");
          if (timer.current) window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => save(v), 1200);
        }}
        autoSize={{ minRows: 4, maxRows: 14 }}
        maxLength={20000}
        placeholder={m.can.notes ? "Decisions, action points… Everyone invited can see and edit these." : "No notes yet"}
      />
      <span className={`mt-notes-state ${state}`}>
        {state === "saving"
          ? "Saving…"
          : state === "failed"
            ? "Not saved — check your connection"
            : m.notes_at
              ? `Saved${m.notes_by ? ` by ${m.notes_by}` : ""} · ${dayText(m.notes_at)} ${dayjs(m.notes_at).format("h:mm a")}`
              : "Saved as you type"}
      </span>
    </div>
  );
};

const MeetingDrawer: React.FC<{
  id: number | null;
  onClose: () => void;
  onEdit: (m: MeetingDetail) => void;
  /** Something changed (answer, cancel): the calendar refreshes. */
  onChanged: () => void;
}> = ({ id, onClose, onEdit, onChanged }) => {
  const [m, setM] = useState<MeetingDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const navigate = useNavigate();
  const call = useGroupCall();

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setM(await meetingApi.get(id));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [id]);

  useEffect(() => {
    setM(null);
    load();
  }, [load]);

  useLiveEvent((e) => {
    if (!id) return;
    if ((e.t === "meeting.update" || e.t === "meeting.guest" || e.t === "meeting.knock") && e.meeting_id === id) load();
    if (e.t === "meeting.notes" && e.meeting_id === id) setM((cur) => (cur ? { ...cur, notes: e.notes, notes_by: e.notes_by, notes_at: e.notes_at } : cur));
    if ((e.t === "msg.edit" || e.t === "msg.new") && e.message?.kind === "CALL" && m?.conversation_id === e.conversation_id) load();
  });

  const respond = async (r: "yes" | "maybe" | "no") => {
    if (!m) return;
    try {
      setM(await meetingApi.respond(m.id, r));
      onChanged();
    } catch (e) {
      toast.error(apiError(e, "Couldn't save your answer"));
    }
  };

  const cancel = () => {
    if (!m) return;
    Modal.confirm({
      title: `Cancel "${m.title}"?`,
      content: m.repeat_rule !== "none" ? "This cancels every repeat of this meeting. Everyone invited is told." : "Everyone invited is told.",
      okText: "Cancel meeting",
      okButtonProps: { danger: true },
      cancelText: "Keep it",
      onOk: async () => {
        try {
          const r = await meetingApi.cancel(m.id);
          toast.success(r.email === "sent" ? "Meeting cancelled. Everyone was emailed." : "Meeting cancelled.");
          onChanged();
          onClose();
        } catch (e) {
          toast.error(apiError(e, "Couldn't cancel the meeting"));
        }
      },
    });
  };

  const guestLink = async (action: "on" | "off" | "new") => {
    if (!m) return;
    try {
      const r = await meetingApi.guestLink(m.id, action);
      setM({ ...m, guest_link: r.guest_link });
      toast.success(action === "off" ? "Guest link turned off" : action === "new" ? "New guest link made — the old one no longer works" : "Guest link turned on");
    } catch (e) {
      toast.error(apiError(e, "Couldn't change the guest link"));
    }
  };

  const decide = async (guestId: number, admit: boolean) => {
    if (!m) return;
    try {
      await meetingApi.decide(m.id, guestId, admit);
      load();
    } catch (e) {
      toast.error(apiError(e, "Couldn't do that"));
    }
  };

  const copy = (text: string) => {
    navigator.clipboard?.writeText(text).then(
      () => toast.success("Link copied"),
      () => toast.info(text),
    );
  };

  const start = m?.next_start || m?.starts_at || null;
  const end = start && m ? dayjs(start).add(m.duration_min, "minute").toISOString() : null;
  const inThisCall = !!m?.conversation_id && call.conversationId === m.conversation_id && (call.phase === "active" || call.phase === "joining");
  const iOrganise = !!m && m.organizer.id === myUserId();
  const going = m ? m.attendees.filter((a) => a.response === "yes").length : 0;

  return (
    // No focus trap: the call screen (opened from here) has its own chat box to type in.
    <Drawer open={!!id} onClose={onClose} size={520} focusable={{ trap: false }} className="mt-drawer" title={null} closable={false} destroyOnHidden>
      {!m && !failed && <Skeleton active paragraph={{ rows: 8 }} />}
      {failed && (
        <div className="mt-empty">
          <p>Couldn't open this meeting. It may have been cancelled, or you're not invited.</p>
          <Button icon={<ReloadOutlined />} onClick={load}>
            Try again
          </Button>
        </div>
      )}
      {m && (
        <div className="mt-detail">
          <header className="mt-detail-head">
            <span className={`mt-detail-icon${m.live ? " live" : ""}`}>{m.kind === "voice" ? <PhoneOutlined /> : <VideoCameraOutlined />}</span>
            <div className="mt-detail-title">
              <h2>
                {m.title} {m.cancelled && <Tag color="red">Cancelled</Tag>}
              </h2>
              <span>
                <CalendarOutlined /> {start ? `${dayText(start)}, ${spanText(start, end!)}` : "No more dates"}
              </span>
              {m.repeat_rule !== "none" && <span className="mt-repeat">{repeatLine(m.repeat_rule, m.repeat_until)}</span>}
            </div>
            <button type="button" className="cx-icon-btn" onClick={onClose} aria-label="Close">
              <CloseOutlined />
            </button>
          </header>

          {!m.cancelled && (
            <div className="mt-actions">
              {m.can.join && (
                <Button
                  type="primary"
                  size="large"
                  className={`mt-join${m.live ? " live" : ""}`}
                  icon={m.kind === "voice" ? <PhoneOutlined /> : <VideoCameraOutlined />}
                  onClick={() => (inThisCall ? groupCall.setMinimized(false) : joinMeeting(m))}
                >
                  {inThisCall ? "Open the call" : m.live ? `Join · ${m.live.count} in call` : "Start the call"}
                </Button>
              )}
              {m.conversation_id && (
                <Button size="large" icon={<MessageOutlined />} onClick={() => navigate(`/app/chat?c=${m.conversation_id}`)}>
                  Chat
                </Button>
              )}
              {m.can.edit && (
                <Tooltip title="Change">
                  <Button size="large" icon={<EditOutlined />} onClick={() => onEdit(m)} aria-label="Change meeting" />
                </Tooltip>
              )}
            </div>
          )}

          {!m.cancelled && m.my_response && !iOrganise && (
            <section className="mt-sec">
              <h4>Are you going?</h4>
              {/* Plain buttons: nothing looks chosen until you answer. */}
              <div className="mt-rsvp" role="group" aria-label="Your answer">
                {(["yes", "maybe", "no"] as const).map((r) => (
                  <Button key={r} type={m.my_response === r ? "primary" : "default"} aria-pressed={m.my_response === r} onClick={() => respond(r)}>
                    {r === "yes" ? "Yes" : r === "maybe" ? "Maybe" : "No"}
                  </Button>
                ))}
              </div>
            </section>
          )}

          {m.waiting_guests.length > 0 && (
            <section className="mt-sec mt-lobby">
              <h4>
                <UserAddOutlined /> Waiting to join
              </h4>
              {m.waiting_guests.map((g) => (
                <div key={g.id} className="mt-lobby-row">
                  <Avatar name={g.name} size="sm" />
                  <b>{g.name}</b>
                  <em>guest</em>
                  <Button size="small" onClick={() => decide(g.id, false)}>
                    Deny
                  </Button>
                  <Button size="small" type="primary" icon={<CheckOutlined />} onClick={() => decide(g.id, true)}>
                    Admit
                  </Button>
                </div>
              ))}
            </section>
          )}

          <section className="mt-sec">
            <h4>
              <TeamOutlined /> {m.attendees.length} invited · {going} going
            </h4>
            <ul className="mt-people">
              {m.attendees.map((a, i) => (
                <li key={a.user_id || a.email || i}>
                  <Avatar name={a.name} id={a.user_id || undefined} size="sm" />
                  <span className="mt-person">
                    <b>{a.name}</b>
                    <em>{a.user_id === m.organizer.id ? "Organiser" : a.outside ? a.email : ""}</em>
                  </span>
                  {a.outside && <Tag>Guest</Tag>}
                  <Tag color={RESPONSE[a.response].color}>{RESPONSE[a.response].label}</Tag>
                </li>
              ))}
            </ul>
          </section>

          {m.agenda && (
            <section className="mt-sec">
              <h4>Agenda</h4>
              <p className="mt-agenda">{m.agenda}</p>
            </section>
          )}

          {(m.guest_link || m.can.edit) && !m.cancelled && (
            <section className="mt-sec">
              <h4>
                <LinkOutlined /> Guest link
              </h4>
              {m.guest_link ? (
                <>
                  <div className="mt-link">
                    <Input value={m.guest_link} readOnly onFocus={(e) => e.target.select()} />
                    <Button icon={<CopyOutlined />} onClick={() => copy(m.guest_link!)}>
                      Copy
                    </Button>
                  </div>
                  <p className="mt-hint">People outside your company open this, type their name and wait until someone in the meeting lets them in.</p>
                  {m.can.edit && (
                    <div className="mt-link-actions">
                      <Button size="small" onClick={() => guestLink("new")}>
                        New link
                      </Button>
                      <Button size="small" icon={<StopOutlined />} onClick={() => guestLink("off")}>
                        Turn off
                      </Button>
                    </div>
                  )}
                </>
              ) : (
                <Button onClick={() => guestLink("on")}>Turn on a guest link</Button>
              )}
            </section>
          )}

          <section className="mt-sec">
            <h4>Notes</h4>
            <NotesBox m={m} onSaved={(n) => setM((cur) => (cur ? { ...cur, ...n } : cur))} />
          </section>

          <footer className="mt-detail-foot">
            <span>Organised by {m.organizer.name}</span>
            {m.can.edit && !m.cancelled && (
              <Button danger type="text" onClick={cancel}>
                Cancel meeting
              </Button>
            )}
          </footer>
        </div>
      )}
    </Drawer>
  );
};

export default MeetingDrawer;
