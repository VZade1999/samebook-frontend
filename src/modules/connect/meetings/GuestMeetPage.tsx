// The guest link: someone outside the company joins a meeting without a
// SameBook login. They type their name and wait in the lobby; someone in the
// meeting lets them in (or not); then they're in the call, on the same call
// screen as everyone else (without the chat, which is for the company).
import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, Input, Spin } from "antd";
import { CalendarOutlined, CheckCircleFilled, CloseCircleFilled, PhoneOutlined, UserOutlined, VideoCameraOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { useParams } from "react-router-dom";
import { GUEST_ID_BASE, type GuestMeetingInfo, apiError, guestApi } from "../api";
import { type LiveEvent } from "../live";
import { type CallLink, GroupCall } from "../calls/groupCall";
import GroupCallOverlay from "../calls/GroupCallOverlay";
import "./meetings.scss";
import "../calls/calls.scss";

type Stage = "loading" | "missing" | "form" | "waiting" | "denied" | "admitted" | "left";

/** The guest's own live connection (a limited one: only call set-up). */
class GuestSocket {
  private ws: WebSocket | null = null;
  private listeners = new Set<(e: LiveEvent) => void>();
  private pinger: number | null = null;
  private retry = 0;
  private stopped = false;
  open = false;

  constructor(private readonly secret: string) {}

  connect(live: { url: string; token: string } | null) {
    if (!live || this.stopped) return;
    const ws = new WebSocket(`${live.url}?token=${encodeURIComponent(live.token)}`);
    this.ws = ws;
    ws.onopen = () => {
      this.open = true;
      this.retry = 0;
      this.pinger = window.setInterval(() => this.send({ t: "ping" }), 25_000);
    };
    ws.onmessage = (ev) => {
      try {
        const e = JSON.parse(String(ev.data));
        this.listeners.forEach((fn) => fn(e));
      } catch {
        // not for us
      }
    };
    ws.onclose = () => {
      this.open = false;
      if (this.pinger) window.clearInterval(this.pinger);
      if (!this.stopped) this.again();
    };
  }

  /** Back again with a fresh token (and catch up on what we may have missed). */
  private again() {
    const wait = [1000, 3000, 6000, 12_000, 20_000][Math.min(this.retry++, 4)];
    window.setTimeout(async () => {
      try {
        const s = await guestApi.status(this.secret);
        this.listeners.forEach((fn) => fn({ t: "guest.decision", meeting_id: 0, status: s.guest.status, by: "" }));
        this.connect(s.live);
      } catch {
        this.again();
      }
    }, wait);
  }

  send(obj: unknown) {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(obj));
    return true;
  }

  on(fn: (e: LiveEvent) => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  stop() {
    this.stopped = true;
    this.ws?.close();
  }
}

const KEY = (token: string) => `samebook-meet-${token}`;

/**
 * This page's guest, live connection and call engine. Kept outside React so
 * they're made exactly once (development mode renders components twice).
 */
const here: {
  guest: { id: number; name: string; secret: string } | null;
  sock: GuestSocket | null;
  /** The call engine's ears on the live connection. */
  ears: Set<(e: LiveEvent) => void>;
  engine: GroupCall | null;
} = { guest: null, sock: null, ears: new Set(), engine: null };

const guestLink: CallLink = {
  app: false,
  me: () => GUEST_ID_BASE + (here.guest?.id || 0),
  name: () => here.guest?.name || "Guest",
  liveReady: () => !!here.sock?.open,
  send: (m) => !!here.sock?.send(m),
  onLive: (fn) => {
    here.ears.add(fn);
  },
  join: (_id, device) => guestApi.join(here.guest!.secret, device),
  leave: (id, device) => guestApi.leave(here.guest!.secret, id, device),
  leaveOnExit: (id, device) => guestApi.leaveOnExit(here.guest!.secret, id, device),
  renewPass: (id, device) => guestApi.pass(here.guest!.secret, id, device),
  media: (op, body) => guestApi.media(op, body),
};

const guestEngine = () => (here.engine ||= new GroupCall(guestLink));

const GuestMeetPage: React.FC = () => {
  const { token = "" } = useParams();
  const [info, setInfo] = useState<GuestMeetingInfo | null>(null);
  const [stage, setStage] = useState<Stage>("loading");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [by, setBy] = useState("");
  // One call engine for this page, talking through the guest endpoints.
  const engine = guestEngine();
  const call = useSyncExternalStore(engine.subscribe, engine.snapshot);

  useEffect(() => {
    document.title = "Join meeting · SameBook";
    guestApi
      .info(token)
      .then((i) => {
        setInfo(i);
        // Came back (refreshed the page): pick up where they were.
        const saved = sessionStorage.getItem(KEY(token));
        if (saved) {
          try {
            const g = JSON.parse(saved);
            here.guest = g;
            setName(g.name);
            resume(g.secret);
            return;
          } catch {
            sessionStorage.removeItem(KEY(token));
          }
        }
        setStage("form");
      })
      .catch(() => setStage("missing"));
    return () => here.sock?.stop();
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const listen = (secret: string, live: { url: string; token: string } | null) => {
    here.sock?.stop();
    const s = new GuestSocket(secret);
    here.sock = s;
    s.on((e) => {
      here.ears.forEach((fn) => fn(e));
      if (e.t === "guest.decision") {
        if (e.by) setBy(e.by);
        if (e.status === "admitted") setStage((cur) => (cur === "waiting" ? "admitted" : cur));
        if (e.status === "denied") setStage("denied");
      }
    });
    s.connect(live);
  };

  const resume = async (secret: string) => {
    try {
      const st = await guestApi.status(secret);
      listen(secret, st.live);
      setStage(st.guest.status === "admitted" ? "admitted" : st.guest.status === "denied" ? "denied" : "waiting");
    } catch {
      sessionStorage.removeItem(KEY(token));
      here.guest = null;
      setStage("form");
    }
  };

  const knock = async () => {
    const n = name.trim();
    if (n.length < 2) {
      setError("Type your name so they know who is joining");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await guestApi.knock(token, n);
      here.guest = { id: r.guest.id, name: r.guest.name, secret: r.secret };
      sessionStorage.setItem(KEY(token), JSON.stringify(here.guest));
      listen(r.secret, r.live);
      setStage("waiting");
    } catch (e) {
      setError(apiError(e, "Couldn't ask to join. Try again."));
    } finally {
      setBusy(false);
    }
  };

  // Let in: join the call straight away (the click on "Ask to join" lets sound play).
  const joined = useRef(false);
  const join = async () => {
    if (!info) return;
    setError(null);
    try {
      await engine.join(0, 0, info.title, info.kind, info.kind === "video");
      if (engine.state.phase === "ended" || engine.state.phase === "idle") setStage("left");
    } catch (e: any) {
      setError(e?.message || "Couldn't join the call");
      setStage("left");
    }
  };
  useEffect(() => {
    if (stage !== "admitted" || joined.current) return;
    // The live connection may still be opening.
    const t = window.setInterval(() => {
      if (!here.sock?.open) return;
      window.clearInterval(t);
      joined.current = true;
      join();
    }, 200);
    return () => window.clearInterval(t);
  }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps

  // Left the call (or it ended): offer to go back in.
  useEffect(() => {
    if (stage === "admitted" && joined.current && call.phase === "idle") setStage("left");
  }, [call.phase, stage]);

  const when = info?.next_start ? `${dayjs(info.next_start).format("ddd D MMM, h:mm a")} · ${info.duration_min} min` : null;

  return (
    <div className="mt-guest">
      <div className="mt-guest-card">
        <div className="mt-guest-brand">
          <span className="mt-guest-logo">S</span>
          <b>SameBook</b>
          <em>Meeting</em>
        </div>
        {stage === "loading" && <Spin />}
        {stage === "missing" && (
          <>
            <CloseCircleFilled className="mt-guest-big bad" />
            <h1>This link doesn't work</h1>
            <p>The meeting may have been cancelled, or the link was changed. Ask whoever invited you for a new one.</p>
          </>
        )}
        {info && stage !== "missing" && stage !== "loading" && (
          <>
            <p className="mt-guest-company">{info.company}</p>
            <h1>{info.title}</h1>
            <p className="mt-guest-meta">
              {info.kind === "voice" ? <PhoneOutlined /> : <VideoCameraOutlined />} {info.kind === "voice" ? "Voice" : "Video"} meeting · organised by {info.organizer}
            </p>
            {when && (
              <p className="mt-guest-meta">
                <CalendarOutlined /> {when}
              </p>
            )}
            {info.live && <p className="mt-guest-live">The meeting has started</p>}
          </>
        )}
        {stage === "form" && (
          <form
            className="mt-guest-form"
            onSubmit={(e) => {
              e.preventDefault();
              knock();
            }}
          >
            <label htmlFor="guest-name">Your name</label>
            <Input id="guest-name" size="large" prefix={<UserOutlined />} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. Anil Mehta" autoFocus />
            <Button type="primary" size="large" htmlType="submit" loading={busy} block>
              Ask to join
            </Button>
            <p className="mt-hint">Someone in the meeting will let you in. You'll need to allow your microphone{info?.kind === "video" ? " and camera" : ""}.</p>
          </form>
        )}
        {stage === "waiting" && (
          <div className="mt-guest-wait">
            <Spin size="large" />
            <b>Waiting for someone to let you in…</b>
            <p>{info?.live ? "They've been told you're here." : "The meeting hasn't started yet. You'll be let in when it does."}</p>
          </div>
        )}
        {stage === "denied" && (
          <>
            <CloseCircleFilled className="mt-guest-big bad" />
            <h2>You weren't let in</h2>
            <p>{by ? `${by} didn't let you in to this meeting.` : "Nobody let you in to this meeting."} If you think this is a mistake, contact the organiser.</p>
          </>
        )}
        {stage === "admitted" && call.phase === "idle" && (
          <div className="mt-guest-wait">
            <CheckCircleFilled className="mt-guest-big good" />
            <b>You're in — joining the call…</b>
          </div>
        )}
        {stage === "left" && (
          <div className="mt-guest-wait">
            <b>{error || "You've left the meeting"}</b>
            <Button
              type="primary"
              size="large"
              onClick={() => {
                setStage("admitted");
                join();
              }}
            >
              Join again
            </Button>
          </div>
        )}
        {error && stage === "form" && <p className="mt-guest-error">{error}</p>}
      </div>
      <GroupCallOverlay engine={engine} guest />
    </div>
  );
};

export default GuestMeetPage;
