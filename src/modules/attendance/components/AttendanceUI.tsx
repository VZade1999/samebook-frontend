import React from "react";
import { Drawer } from "antd";
import { EditOutlined, EnvironmentOutlined, ExclamationCircleOutlined, HomeOutlined, InfoCircleOutlined } from "@ant-design/icons";
import {
  DayStatus,
  fmtDay,
  fmtMinutes,
  fmtTime,
  leaveLabel,
  statusMeta,
} from "../constants";
import { formatDistance } from "../utils/geo";

/** "Office · Pune HQ" / "Remote · 3.4 km · waiting approval" for a day or a team row. */
export const WhereTag: React.FC<{
  mode?: string | null;
  office?: string | null;
  distance?: number | null;
  remoteStatus?: string | null;
  rejected?: boolean;
  compact?: boolean;
}> = ({ mode, office, distance, remoteStatus, rejected, compact }) => {
  if (rejected) return <span className="att-where rejected"><HomeOutlined /> Remote · rejected</span>;
  if (!mode) return null;
  if (mode === "OFFICE") {
    return (
      <span className="att-where office" title={office ? `At ${office}` : "At the office"}>
        <EnvironmentOutlined /> {office || "Office"}
      </span>
    );
  }
  const dist = distance !== null && distance !== undefined ? formatDistance(distance) : null;
  return (
    <span className={`att-where remote${remoteStatus === "pending" ? " pending" : ""}`} title={dist && office ? `${dist} from ${office}` : undefined}>
      <HomeOutlined /> Remote{!compact && dist ? ` · ${dist}` : ""}
      {remoteStatus === "pending" ? " · waiting" : ""}
    </span>
  );
};

export const StatusPill: React.FC<{ status?: string; label?: string; lg?: boolean }> = ({ status, label, lg }) => {
  const s = statusMeta(status);
  return (
    <span className={`att-status${lg ? " lg" : ""}`} style={{ background: s.bg, color: s.color }}>
      <span className="att-status-dot" style={{ background: s.color }} />
      {label || s.label}
    </span>
  );
};

export const EmptyState: React.FC<{ icon: React.ReactNode; text: string; sub?: string }> = ({ icon, text, sub }) => (
  <div className="att-empty">
    <div className="att-empty-icon">{icon}</div>
    <div className="att-empty-text">{text}</div>
    {sub && <div className="att-empty-sub">{sub}</div>}
  </div>
);

interface DayDrawerProps {
  open: boolean;
  day: DayStatus | null;
  timezone?: string;
  /** Optional heading above the date (e.g. the employee's name). */
  person?: string;
  /** Raw attendance rows for that date, when available. */
  sessions?: any[];
  /** Office names by id (for "Office · Pune HQ"). */
  officeNames?: Map<number, string>;
  /** Shows a "Fix this day" button (own attendance, last 30 days). */
  onFixPunch?: (day: DayStatus) => void;
  onClose: () => void;
}

/** Side drawer with the full breakdown of one day. */
export const DayDetailsDrawer: React.FC<DayDrawerProps> = ({ open, day, timezone, person, sessions, officeNames, onFixPunch, onClose }) => {
  const width = typeof window !== "undefined" ? Math.min(400, window.innerWidth) : 400;
  const hasPunch = !!day?.punch_in;
  return (
    <Drawer
      open={open}
      onClose={onClose}
      size={width}
      rootClassName="att-portal"
      title={person || "Day details"}
      destroyOnHidden
    >
      {day && (
        <div>
          <div className="att-detail-head">
            <div>
              <div className="att-detail-date">
                {fmtDay(day.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
              </div>
              {day.holiday_name && <div className="att-detail-sub">{day.holiday_name}</div>}
            </div>
            <StatusPill status={day.status} lg />
          </div>

          {hasPunch && (
            <div className="att-detail-figs">
              <div className="att-detail-fig">
                <div className="k">In</div>
                <div className="v">{fmtTime(day.punch_in, timezone)}</div>
              </div>
              <div className="att-detail-fig">
                <div className="k">Out</div>
                <div className="v">{day.in_progress ? "Working" : fmtTime(day.punch_out, timezone)}</div>
              </div>
              <div className="att-detail-fig">
                <div className="k">Worked</div>
                <div className="v">{fmtMinutes(day.worked_minutes)}</div>
              </div>
            </div>
          )}

          <div>
            <div className="att-detail-row">
              <span className="k">Late by</span>
              <span className="v" style={{ color: day.late_minutes > 0 ? "#D97706" : undefined }}>
                {day.late_minutes > 0 ? fmtMinutes(day.late_minutes) : "—"}
              </span>
            </div>
            <div className="att-detail-row">
              <span className="k">Overtime</span>
              <span className="v">{day.overtime_minutes > 0 ? fmtMinutes(day.overtime_minutes) : "—"}</span>
            </div>
            {(day.work_mode || day.remote_rejected) && (
              <div className="att-detail-row">
                <span className="k">Where</span>
                <span className="v">
                  <WhereTag
                    mode={day.work_mode}
                    office={day.office_id ? officeNames?.get(day.office_id) ?? null : null}
                    distance={day.distance_m}
                    remoteStatus={day.remote_status}
                    rejected={day.remote_rejected && !day.punch_in}
                  />
                </span>
              </div>
            )}
            {day.leave && (
              <div className="att-detail-row">
                <span className="k">Leave</span>
                <span className="v">{leaveLabel(day.leave)}</span>
              </div>
            )}
            {day.holiday_name && (
              <div className="att-detail-row">
                <span className="k">Holiday</span>
                <span className="v">{day.holiday_name}</span>
              </div>
            )}
          </div>

          {day.in_progress && (
            <div className="att-note info">
              <InfoCircleOutlined style={{ marginTop: 2 }} />
              Session in progress — hours update until punch-out.
            </div>
          )}
          {day.missed_punch_out && (
            <div className="att-note warn">
              <ExclamationCircleOutlined style={{ marginTop: 2 }} />
              Punch-out was missed and the system closed the session automatically. Hours are capped at the shift length
              and no overtime is counted.
            </div>
          )}
          {day.worked_on_off && (
            <div className="att-note info">
              <InfoCircleOutlined style={{ marginTop: 2 }} />
              Worked on a {day.status === "HOLIDAY" ? "holiday" : "weekly off"} — all hours count as overtime.
            </div>
          )}
          {day.remote_status === "pending" && (
            <div className="att-note info">
              <InfoCircleOutlined style={{ marginTop: 2 }} />
              Remote day waiting for the manager's approval.
            </div>
          )}
          {day.remote_rejected && !hasPunch && (
            <div className="att-note warn">
              <ExclamationCircleOutlined style={{ marginTop: 2 }} />
              The manager rejected this Remote day, so it doesn't count as worked.
            </div>
          )}
          {!hasPunch && day.status === "ABSENT" && (
            <div className="att-note warn">
              <ExclamationCircleOutlined style={{ marginTop: 2 }} />
              No attendance was recorded on this working day.
            </div>
          )}

          {onFixPunch && (
            <button type="button" className="att-btn" style={{ marginTop: 14, width: "100%" }} onClick={() => onFixPunch(day)}>
              <EditOutlined /> {hasPunch ? "Fix this day's punch" : "I worked this day — add my punch"}
            </button>
          )}

          {sessions && sessions.length > 1 && (
            <div className="att-detail-sessions">
              <div className="att-detail-sessions-title">Sessions</div>
              {sessions.map((s: any) => (
                <div className="att-detail-row" key={s.id}>
                  <span className="k">
                    {fmtTime(s.punch_in, timezone)} – {s.punch_out ? fmtTime(s.punch_out, timezone) : "now"}
                  </span>
                  <span className="v">{s.punch_out ? fmtMinutes(s.total_minutes) : "In progress"}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
};
