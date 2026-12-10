import React, { useCallback, useEffect, useState } from "react";
import { CalendarOutlined, MessageOutlined, PhoneOutlined, VideoCameraOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import dayjs from "dayjs";
import { Card } from "@/modules/dashboard/components/Bits";
import { useModules } from "@/session/useModules";
import { type MeetingItem, meetingApi } from "./api";
import { useGroupCall } from "./calls/groupCall";
import { useLive, useLiveEvent } from "./live";
import { joinMeeting } from "./meetings/MeetingDrawer";
import { timeText } from "./meetings/time";
import "./chat.scss";

/** Is the Chat & Meetings card for this person? (Everyone, when the add-on is on.) */
export const useShowsConnect = () => useModules().hasModule("connect");

/**
 * Dashboard: unread messages, today's meetings, the next one (with Join when
 * it's about to start or people are already in it), and calls going on now.
 */
const ConnectCard: React.FC = () => {
  const navigate = useNavigate();
  const live = useLive();
  const call = useGroupCall();
  const [items, setItems] = useState<MeetingItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(() => {
    setFailed(false);
    const from = dayjs().startOf("day");
    meetingApi
      .list(from.toDate(), from.add(1, "day").toDate())
      .then((r) => setItems(r.items))
      .catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);
  // Keep "starts in" and the Join button current.
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  useLiveEvent((e) => {
    if (e.t === "meeting.update" || e.t === "meeting.soon") load();
  });

  const today = items || [];
  const ahead = today.filter((m) => Date.parse(m.end) > now).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const next = ahead[0] || null;
  const liveNow = today.filter((m) => m.live > 0 && Date.parse(m.end) > now - 60 * 60_000);
  const inThis = (m: MeetingItem) => !!m.conversation_id && call.conversationId === m.conversation_id && (call.phase === "active" || call.phase === "joining");
  const joinable = (m: MeetingItem) => m.live > 0 || (Date.parse(m.start) - now <= 15 * 60_000 && Date.parse(m.end) > now);
  const startsIn = next ? Math.round((Date.parse(next.start) - now) / 60_000) : 0;

  return (
    <Card
      icon={<MessageOutlined />}
      tint="#0d9488"
      title="Chat & Meetings"
      sub="Messages waiting for you and today's meetings"
      failed={failed}
      onRetry={load}
      link={{ label: "Meetings", onClick: () => navigate("/app/meetings") }}
    >
      <div className="cn-dash">
        <button type="button" className={`cn-dash-tile${live.unread ? " hot" : ""}`} onClick={() => navigate("/app/chat")}>
          <span>Unread messages</span>
          <b>{live.unread}</b>
          <small>{live.unread ? "Open Chat to read them" : "You're all caught up"}</small>
        </button>
        <button type="button" className="cn-dash-tile" onClick={() => navigate("/app/meetings")}>
          <span>Meetings today</span>
          <b>{items ? today.length : "–"}</b>
          <small>{items ? (ahead.length ? `${ahead.length} still to come` : today.length ? "All done for today" : "Nothing scheduled") : "Loading…"}</small>
        </button>
        <div className={`cn-dash-tile wide${next && joinable(next) ? " hot" : ""}`}>
          <span>Next up</span>
          {next ? (
            <>
              <button type="button" className="cn-dash-next" onClick={() => navigate(`/app/meetings?m=${next.meeting_id}`)} title="Meeting details">
                {next.title}
              </button>
              <small>
                {timeText(next.start)} · {next.live > 0 ? `${next.live} in the call now` : startsIn > 0 ? `in ${startsIn < 60 ? `${startsIn} min` : `${Math.floor(startsIn / 60)} h ${startsIn % 60 ? `${startsIn % 60} min` : ""}`.trim()}` : "starting now"}
              </small>
              {joinable(next) && (
                <button type="button" className="cn-join" disabled={inThis(next)} onClick={() => joinMeeting(next)}>
                  {next.kind === "voice" ? <PhoneOutlined /> : <VideoCameraOutlined />} {inThis(next) ? "You're in it" : "Join"}
                </button>
              )}
            </>
          ) : (
            <>
              <b className="cn-dash-quiet">
                <CalendarOutlined />
              </b>
              <small>No more meetings today</small>
            </>
          )}
        </div>
        {liveNow.length > 0 && (
          <button type="button" className="cn-dash-tile hot" onClick={() => (liveNow.length === 1 ? joinMeeting(liveNow[0]) : navigate("/app/meetings"))}>
            <span>In a call now</span>
            <b>{liveNow.reduce((n, m) => n + m.live, 0)}</b>
            <small>{liveNow.length === 1 ? `in ${liveNow[0].title} · tap to join` : `in ${liveNow.length} meetings`}</small>
          </button>
        )}
      </div>
    </Card>
  );
};

export default ConnectCard;
