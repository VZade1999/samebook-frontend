// Dates and times for meetings, on this device's clock.
import dayjs, { type Dayjs } from "dayjs";
import type { MeetingItem, Repeat } from "../api";

export const HOUR_PX = 52;

/** Monday 00:00 of that week. */
export const mondayOf = (d: Dayjs) => d.subtract((d.day() + 6) % 7, "day").startOf("day");

/** "10:00 am". */
export const timeText = (iso: string | number | Date) => dayjs(iso).format("h:mm a");

/** "10:00 – 10:30 am" (or across am/pm: "11:30 am – 12:15 pm"). */
export const spanText = (start: string, end: string) => {
  const a = dayjs(start);
  const b = dayjs(end);
  return a.format("a") === b.format("a") ? `${a.format("h:mm")} – ${b.format("h:mm a")}` : `${a.format("h:mm a")} – ${b.format("h:mm a")}`;
};

/** "Today", "Tomorrow", "Mon 14 Dec". */
export const dayText = (iso: string | Dayjs) => {
  const d = dayjs(iso).startOf("day");
  const today = dayjs().startOf("day");
  if (d.isSame(today)) return "Today";
  if (d.isSame(today.add(1, "day"))) return "Tomorrow";
  if (d.isSame(today.subtract(1, "day"))) return "Yesterday";
  return d.format(d.year() === today.year() ? "ddd D MMM" : "ddd D MMM YYYY");
};

export const REPEAT_TEXT: Record<Repeat, string> = {
  none: "Doesn't repeat",
  daily: "Every day",
  weekdays: "Every weekday (Mon–Fri)",
  weekly: "Every week",
  monthly: "Every month",
};

export const repeatLine = (rule: Repeat, until: string | null) =>
  rule === "none" ? "" : `${REPEAT_TEXT[rule]}${until ? ` until ${dayjs(until).format("D MMM YYYY")}` : ""}`;

/** "in 12 min", "in 2 h", "now", "ended". */
export const untilText = (startIso: string, endIso: string, now = Date.now()) => {
  const s = Date.parse(startIso);
  const e = Date.parse(endIso);
  if (now >= e) return "ended";
  if (now >= s) return "now";
  const min = Math.round((s - now) / 60_000);
  if (min < 60) return `in ${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `in ${h} h` : `in ${Math.round(h / 24)} d`;
};

/** Side-by-side lanes for meetings that overlap in one day column. */
export const lanes = (items: MeetingItem[]): Map<string, { lane: number; of: number }> => {
  const out = new Map<string, { lane: number; of: number }>();
  const sorted = [...items].sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end));
  let cluster: MeetingItem[] = [];
  let clusterEnd = 0;
  let laneEnds: number[] = [];
  const flush = () => {
    const of = Math.max(1, laneEnds.length);
    for (const m of cluster) out.set(m.key, { ...(out.get(m.key) as { lane: number }), of });
    cluster = [];
    laneEnds = [];
  };
  for (const m of sorted) {
    const s = Date.parse(m.start);
    const e = Math.max(Date.parse(m.end), s + 20 * 60_000);
    if (cluster.length && s >= clusterEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= s);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(e);
    } else laneEnds[lane] = e;
    out.set(m.key, { lane, of: 1 });
    cluster.push(m);
    clusterEnd = Math.max(clusterEnd, e);
  }
  flush();
  return out;
};
