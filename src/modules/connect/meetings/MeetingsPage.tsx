// Meetings: a day / week calendar and a list of what's coming, with Join on
// any meeting whose call is going. Each meeting has its own chat; its call is
// a group call in that chat.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, Segmented, Spin } from "antd";
import {
  CalendarOutlined,
  ClockCircleOutlined,
  LeftOutlined,
  PhoneOutlined,
  PlusOutlined,
  RightOutlined,
  ScheduleOutlined,
  SettingOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  UnorderedListOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import dayjs, { type Dayjs } from "dayjs";
import { useSearchParams } from "react-router-dom";
import "@/modules/dashboard/styles/dashboard.scss";
import { StatTile } from "@/modules/dashboard/components/Bits";
import { type MeetingDetail, type MeetingItem, meetingApi } from "../api";
import { companyName } from "../ChatBits";
import { useGroupCall } from "../calls/groupCall";
import { useLiveEvent } from "../live";
import MeetingDrawer, { joinMeeting } from "./MeetingDrawer";
import MeetingFormModal from "./MeetingFormModal";
import ConnectSettingsModal from "../ConnectSettingsModal";
import { useConnectAccess } from "../settingsStore";
import { HOUR_PX, dayText, lanes, mondayOf, spanText, timeText, untilText } from "./time";
import "./meetings.scss";

type View = "day" | "week" | "list";
const isPhone = () => typeof window !== "undefined" && window.matchMedia("(max-width: 760px)").matches;

/** The meeting's block on the calendar. */
const Block: React.FC<{ m: MeetingItem; lane: { lane: number; of: number }; onOpen: () => void; now: number }> = ({ m, lane, onOpen, now }) => {
  const s = dayjs(m.start);
  const mins = s.hour() * 60 + s.minute();
  const dur = Math.max(20, (Date.parse(m.end) - Date.parse(m.start)) / 60_000);
  const height = Math.max(24, (Math.min(dur, 24 * 60 - mins) * HOUR_PX) / 60 - 3);
  const past = Date.parse(m.end) < now;
  return (
    <button
      type="button"
      className={`mt-block r-${m.my_response}${m.live ? " live" : ""}${past ? " past" : ""}${height < 44 ? " short" : ""}`}
      style={{ top: (mins * HOUR_PX) / 60 + 1, height, left: `calc(${(lane.lane * 100) / lane.of}% + 2px)`, width: `calc(${100 / lane.of}% - 4px)` }}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      aria-label={`${m.title}, ${spanText(m.start, m.end)}${m.live ? `, ${m.live} in the call now` : ""}`}
      title={`${m.title} · ${spanText(m.start, m.end)}`}
    >
      <b>{m.title}</b>
      <span>
        {m.live ? (
          <em className="mt-live-dot">Live · {m.live}</em>
        ) : (
          <>
            {m.kind === "voice" ? <PhoneOutlined /> : <VideoCameraOutlined />} {spanText(m.start, m.end)}
          </>
        )}
      </span>
    </button>
  );
};

const MeetingsPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<View>(() => (isPhone() ? "day" : "week"));
  const [cursor, setCursor] = useState<Dayjs>(() => dayjs().startOf("day"));
  const [items, setItems] = useState<MeetingItem[]>([]);
  const [soon, setSoon] = useState<MeetingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now());
  const { canMeetings, manage: managesChat } = useConnectAccess();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [form, setForm] = useState<{ open: boolean; meeting: MeetingDetail | null; at: Dayjs | null; people?: number[]; title?: string }>({ open: false, meeting: null, at: null });
  const openId = Number(params.get("m")) || null;
  const company = useMemo(() => companyName(), []);
  const call = useGroupCall();
  const scroller = useRef<HTMLDivElement>(null);

  const range = useMemo(() => {
    if (view === "day") return [cursor.startOf("day"), cursor.startOf("day").add(1, "day")] as const;
    if (view === "week") return [mondayOf(cursor), mondayOf(cursor).add(7, "day")] as const;
    return [dayjs().startOf("day"), dayjs().startOf("day").add(30, "day")] as const;
  }, [view, cursor]);

  const load = useCallback(async () => {
    try {
      const [inRange, upcoming] = await Promise.all([
        meetingApi.list(range[0].toDate(), range[1].toDate()),
        meetingApi.list(dayjs().startOf("day").toDate(), dayjs().startOf("day").add(8, "day").toDate()),
      ]);
      setItems(inRange.items);
      setSoon(upcoming.items);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  // The clock line and "in 5 min" labels move along.
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  // Start the day at 8 am (or just before the first meeting).
  useLayoutEffect(() => {
    if (view === "list" || !scroller.current) return;
    const first = items.map((m) => dayjs(m.start)).sort((a, b) => a.hour() * 60 + a.minute() - (b.hour() * 60 + b.minute()))[0];
    const h = Math.min(8, first ? first.hour() : 8);
    scroller.current.scrollTop = Math.max(0, h * HOUR_PX - 8);
  }, [view, range, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  // New or changed meetings, and calls starting or ending in a meeting's chat.
  const reloadSoon = useRef<number | null>(null);
  useLiveEvent((e) => {
    const again = () => {
      if (reloadSoon.current) window.clearTimeout(reloadSoon.current);
      reloadSoon.current = window.setTimeout(load, 400);
    };
    if (e.t === "meeting.update" || e.t === "conv.new") again();
    if ((e.t === "msg.new" || e.t === "msg.edit") && e.message?.kind === "CALL" && e.message.call?.mode === "sfu") {
      const c = e.message.call;
      const n = c.status === "ongoing" ? (c.members || []).length : 0;
      const patch = (list: MeetingItem[]) => list.map((m) => (m.conversation_id === e.conversation_id ? { ...m, live: n } : m));
      setItems(patch);
      setSoon(patch);
    }
  });

  const setOpen = (id: number | null) => {
    const p = new URLSearchParams(params);
    if (id) p.set("m", String(id));
    else p.delete("m");
    setParams(p, { replace: true });
  };

  useEffect(() => {
    if (params.get("new") === "1") {
      // From a group chat: its people and name are filled in.
      const people = (params.get("with") || "")
        .split(",")
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0);
      setForm({ open: true, meeting: null, at: null, people, title: params.get("title") || undefined });
      const p = new URLSearchParams(params);
      p.delete("new");
      p.delete("with");
      p.delete("title");
      setParams(p, { replace: true });
    }
  }, [params, setParams]);

  // ── stats ───────────────────────────────────────────────────────────────
  const today = soon.filter((m) => dayjs(m.start).isSame(dayjs(), "day"));
  const week = soon.filter((m) => Date.parse(m.start) < mondayOf(dayjs()).add(7, "day").valueOf());
  const next = soon.find((m) => Date.parse(m.end) > now && m.my_response !== "no") || null;
  const liveNow = soon.filter((m) => m.live > 0);

  const step = (dir: 1 | -1) => setCursor((c) => c.add(dir * (view === "week" ? 7 : 1), "day"));
  const label =
    view === "week"
      ? `${range[0].format("D MMM")} – ${range[1].subtract(1, "day").format("D MMM YYYY")}`
      : view === "day"
        ? `${dayText(cursor)}${dayText(cursor).includes(" ") ? "" : ` · ${cursor.format("ddd D MMM")}`}`
        : "Next 30 days";

  const days = view === "week" ? Array.from({ length: 7 }, (_, i) => range[0].add(i, "day")) : [range[0]];
  const byDay = (d: Dayjs) => items.filter((m) => dayjs(m.start).isSame(d, "day"));
  const newAt = (d: Dayjs, e: React.MouseEvent<HTMLDivElement>) => {
    if (!canMeetings) return;
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
    const mins = Math.max(0, Math.min(23 * 60 + 30, Math.floor((y / HOUR_PX) * 2) * 30));
    setForm({ open: true, meeting: null, at: d.startOf("day").add(mins, "minute") });
  };

  const grouped = useMemo(() => {
    const out: { day: string; list: MeetingItem[] }[] = [];
    for (const m of items) {
      if (Date.parse(m.end) < now) continue;
      const k = dayjs(m.start).format("YYYY-MM-DD");
      const g = out.find((x) => x.day === k);
      if (g) g.list.push(m);
      else out.push({ day: k, list: [m] });
    }
    return out;
  }, [items, now]);

  const inCall = (m: MeetingItem) => !!m.conversation_id && call.conversationId === m.conversation_id && (call.phase === "active" || call.phase === "joining");
  const JoinBtn: React.FC<{ m: MeetingItem; small?: boolean }> = ({ m, small }) => {
    const startsIn = Date.parse(m.start) - now;
    if (!m.live && (startsIn > 15 * 60_000 || Date.parse(m.end) < now)) return null;
    return (
      <Button
        type="primary"
        size={small ? "small" : "middle"}
        className={`mt-join${m.live ? " live" : ""}`}
        icon={m.kind === "voice" ? <PhoneOutlined /> : <VideoCameraOutlined />}
        onClick={(e) => {
          e.stopPropagation();
          joinMeeting(m);
        }}
        disabled={inCall(m)}
      >
        {inCall(m) ? "In call" : m.live ? `Join · ${m.live}` : "Start"}
      </Button>
    );
  };

  return (
    <div className="db-root mt-root">
      <div className="db-hero mt-hero">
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
                <CalendarOutlined />
              </span>
              Meetings
            </div>
            <div className="db-hero-sub">Schedule calls with your team and with customers. Everyone gets an invite and a reminder, and each meeting has its own chat and shared notes.</div>
          </div>
          <div className="db-hero-right mt-hero-btns">
            {managesChat && (
              <Button size="large" icon={<SettingOutlined />} className="mt-settings" onClick={() => setSettingsOpen(true)}>
                Settings
              </Button>
            )}
            {canMeetings && (
              <Button type="primary" size="large" icon={<PlusOutlined />} className="mt-new" onClick={() => setForm({ open: true, meeting: null, at: null })}>
                New meeting
              </Button>
            )}
          </div>
        </div>
      </div>

      <main className="db-main mt-main">
        <div className="db-tiles mt-tiles">
          <StatTile
            index={0}
            icon={<CalendarOutlined />}
            label="Today"
            value={String(today.length)}
            tint="var(--db-s1)"
            sub={today.length ? `${today.filter((m) => Date.parse(m.end) > now).length} still to come` : "Nothing booked"}
            onClick={() => {
              setView("day");
              setCursor(dayjs().startOf("day"));
            }}
          />
          <StatTile
            index={1}
            icon={<ScheduleOutlined />}
            label="This week"
            value={String(week.length)}
            tint="var(--db-s4)"
            sub="Meetings you're invited to"
            onClick={() => {
              setView("week");
              setCursor(dayjs().startOf("day"));
            }}
          />
          <StatTile
            index={2}
            icon={<ClockCircleOutlined />}
            label="Next"
            value={next ? (Date.parse(next.start) <= now ? "Now" : timeText(next.start)) : "—"}
            tint="var(--db-s7)"
            sub={next ? `${next.title} · ${untilText(next.start, next.end, now)}` : "No meetings coming up"}
            onClick={next ? () => setOpen(next.meeting_id) : undefined}
          />
          <StatTile
            index={3}
            icon={<ThunderboltOutlined />}
            label="Live now"
            value={String(liveNow.length)}
            tint="var(--db-good)"
            sub={liveNow.length ? liveNow.map((m) => m.title).join(", ") : "No calls going on"}
            onClick={liveNow.length ? () => setOpen(liveNow[0].meeting_id) : undefined}
          />
        </div>

        <div className="mt-bar">
          <Segmented
            value={view}
            onChange={(v) => setView(v as View)}
            options={[
              { value: "day", label: "Day" },
              { value: "week", label: "Week" },
              { value: "list", label: "List", icon: <UnorderedListOutlined /> },
            ]}
          />
          {view !== "list" && (
            <div className="mt-nav">
              <Button onClick={() => setCursor(dayjs().startOf("day"))}>Today</Button>
              <Button icon={<LeftOutlined />} onClick={() => step(-1)} aria-label="Earlier" />
              <Button icon={<RightOutlined />} onClick={() => step(1)} aria-label="Later" />
            </div>
          )}
          <b className="mt-label">{label}</b>
          {loading && <Spin size="small" />}
        </div>

        {failed && !items.length ? (
          <div className="mt-empty">
            <p>Couldn't load your meetings.</p>
            <Button onClick={load}>Try again</Button>
          </div>
        ) : view === "list" ? (
          <div className="mt-list">
            {!loading && !grouped.length && (
              <div className="mt-empty">
                <CalendarOutlined />
                <p>No meetings in the next 30 days.</p>
                {canMeetings && (
                  <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ open: true, meeting: null, at: null })}>
                    New meeting
                  </Button>
                )}
              </div>
            )}
            {grouped.map((g) => (
              <section key={g.day} className="mt-list-day">
                <h3>{dayText(g.day)}</h3>
                {g.list.map((m) => (
                  <div key={m.key} className={`mt-row r-${m.my_response}${m.live ? " live" : ""}`} role="button" tabIndex={0} onClick={() => setOpen(m.meeting_id)} onKeyDown={(e) => e.key === "Enter" && setOpen(m.meeting_id)}>
                    <span className="mt-row-time">
                      <b>{timeText(m.start)}</b>
                      <em>{untilText(m.start, m.end, now)}</em>
                    </span>
                    <span className="mt-row-icon">{m.kind === "voice" ? <PhoneOutlined /> : <VideoCameraOutlined />}</span>
                    <span className="mt-row-main">
                      <b>{m.title}</b>
                      <em>
                        <TeamOutlined /> {m.people} · {m.organizer.name}
                        {m.my_response === "pending" ? " · not answered" : m.my_response === "no" ? " · not going" : ""}
                      </em>
                    </span>
                    <JoinBtn m={m} />
                  </div>
                ))}
              </section>
            ))}
          </div>
        ) : (
          <div className={`mt-cal v-${view}`}>
            <div className="mt-cal-head" style={{ ["--cols" as any]: days.length }}>
              <span />
              {days.map((d) => (
                <button key={d.valueOf()} type="button" className={`mt-cal-day${d.isSame(dayjs(), "day") ? " today" : ""}`} onClick={() => (setView("day"), setCursor(d))}>
                  <em>{d.format("ddd")}</em>
                  <b>{d.format("D")}</b>
                </button>
              ))}
            </div>
            <div className="mt-cal-body" ref={scroller}>
              <div className="mt-cal-grid" style={{ ["--cols" as any]: days.length, height: 24 * HOUR_PX }}>
                <div className="mt-hours">
                  {Array.from({ length: 24 }, (_, h) => (
                    <span key={h} style={{ top: h * HOUR_PX }}>
                      {h === 0 ? "" : dayjs().hour(h).minute(0).format("h a")}
                    </span>
                  ))}
                </div>
                {days.map((d) => {
                  const list = byDay(d);
                  const lane = lanes(list);
                  const isToday = d.isSame(dayjs(), "day");
                  const nowTop = ((dayjs(now).hour() * 60 + dayjs(now).minute()) * HOUR_PX) / 60;
                  return (
                    <div key={d.valueOf()} className={`mt-col${isToday ? " today" : ""}`} onClick={(e) => newAt(d, e)} title="Click to schedule a meeting here">
                      {isToday && <span className="mt-now" style={{ top: nowTop }} />}
                      {list.map((m) => (
                        <Block key={m.key} m={m} lane={lane.get(m.key) || { lane: 0, of: 1 }} onOpen={() => setOpen(m.meeting_id)} now={now} />
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </main>

      <MeetingDrawer
        id={openId}
        onClose={() => setOpen(null)}
        onEdit={(m) => setForm({ open: true, meeting: m, at: null })}
        onChanged={load}
      />
      <ConnectSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <MeetingFormModal
        open={form.open}
        meeting={form.meeting}
        at={form.at}
        presetPeople={form.people}
        presetTitle={form.title}
        onClose={() => setForm({ open: false, meeting: null, at: null })}
        onSaved={(m) => {
          setForm({ open: false, meeting: null, at: null });
          load();
          setOpen(m.id);
        }}
      />
    </div>
  );
};

export default MeetingsPage;
