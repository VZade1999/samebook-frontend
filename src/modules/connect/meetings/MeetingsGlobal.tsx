// Meeting pop-ups on any page: "starts in 10 minutes — Join", and a guest
// waiting in the lobby — Admit / Deny. Mounted once with Chat's globals.
import React, { useEffect, useRef } from "react";
import { Button, Space, message as toast, notification } from "antd";
import { CalendarOutlined, UserAddOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { apiError, chatApi, meetingApi } from "../api";
import { useGroupCall } from "../calls/groupCall";
import { useLiveEvent } from "../live";
import { pushOnHere } from "../push";
import { joinMeeting } from "./MeetingDrawer";
import { timeText } from "./time";

const MeetingsGlobal: React.FC = () => {
  const navigate = useNavigate();
  const call = useGroupCall();
  const checked = useRef<number | null>(null);

  const showKnock = (meetingId: number, title: string, guest: { id: number; name: string }) => {
    const key = `mt-knock-${guest.id}`;
    const decide = (admit: boolean) =>
      meetingApi
        .decide(meetingId, guest.id, admit)
        .then(() => notification.destroy(key))
        .catch((e) => toast.error(apiError(e, "Couldn't do that")));
    notification.open({
      key,
      message: `${guest.name} is waiting to join`,
      description: `A guest from outside your company · ${title}`,
      icon: <UserAddOutlined style={{ color: "#d97706" }} />,
      placement: "bottomRight",
      duration: 0,
      actions: (
        <Space>
          <Button size="small" onClick={() => decide(false)}>
            Deny
          </Button>
          <Button size="small" type="primary" onClick={() => decide(true)}>
            Admit
          </Button>
        </Space>
      ),
    });
  };

  useLiveEvent((e) => {
    if (e.t === "meeting.knock") {
      showKnock(e.meeting_id, e.title, e.guest);
      return;
    }
    if (e.t === "meeting.guest") {
      notification.destroy(`mt-knock-${e.guest.id}`);
      return;
    }
    if (e.t === "meeting.soon") {
      const key = `mt-soon-${e.meeting_id}`;
      const title = e.minutes > 1 ? `"${e.title}" starts in ${e.minutes} minutes` : `"${e.title}" is starting`;
      // With phone notifications on here, the service worker shows it instead.
      if (document.hidden && !pushOnHere() && typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          const n = new Notification(title, { body: `At ${timeText(e.start)} — open SameBook to join`, tag: key });
          n.onclick = () => window.focus();
        } catch {
          // phones only allow notifications from a service worker
        }
      }
      notification.open({
        key,
        message: title,
        description: `At ${timeText(e.start)}`,
        icon: <CalendarOutlined style={{ color: "#0d9488" }} />,
        placement: "bottomRight",
        duration: 0,
        actions: (
          <Space>
            <Button size="small" onClick={() => (notification.destroy(key), navigate(`/app/meetings?m=${e.meeting_id}`))}>
              Details
            </Button>
            <Button
              size="small"
              type="primary"
              onClick={() => {
                notification.destroy(key);
                joinMeeting({ conversation_id: e.conversation_id, title: e.title, kind: e.kind });
              }}
            >
              Join
            </Button>
          </Space>
        ),
      });
    }
  });

  // Joining a meeting's call: show anyone already waiting in its lobby.
  useEffect(() => {
    const convId = call.conversationId;
    if (call.phase !== "active" || !convId || !call.callId || checked.current === call.callId) return;
    checked.current = call.callId;
    chatApi
      .conversation(convId)
      .then((c) => (c.meeting_id ? meetingApi.get(c.meeting_id) : null))
      .then((m) => m?.waiting_guests.forEach((g) => showKnock(m.id, m.title, g)))
      .catch(() => undefined);
  }, [call.phase, call.callId, call.conversationId]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
};

export default MeetingsGlobal;
