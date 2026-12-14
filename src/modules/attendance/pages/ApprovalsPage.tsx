import React, { useEffect, useMemo, useState } from "react";
import { Input, Popconfirm, Spin, message } from "antd";
import {
  AuditOutlined,
  CalendarOutlined,
  CheckOutlined,
  CloseOutlined,
  EnvironmentOutlined,
  FileTextOutlined,
  HistoryOutlined,
  HomeOutlined,
  ReloadOutlined,
  RollbackOutlined,
  SafetyCertificateOutlined,
  TeamOutlined,
  ToolOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import { useSearchParams } from "react-router-dom";
import { avatarColor, fmtDay, fmtTime, initials } from "../constants";
import { EmptyState } from "../components/AttendanceUI";
import { errorText, hrService } from "../services/hrService";
import { mapsLink } from "../utils/geo";
import "../styles/attendance.scss";

type TabKey = "leave" | "fixes" | "remote" | "approved" | "history";
const TAB_KEYS: TabKey[] = ["leave", "fixes", "remote", "approved", "history"];

const STATUS_STYLE: Record<string, { color: string; bg: string; label?: string }> = {
  approved: { color: "#059669", bg: "rgba(5,150,105,.13)" },
  rejected: { color: "#DC2626", bg: "rgba(220,38,38,.12)" },
  revoked: { color: "#BE185D", bg: "rgba(190,24,93,.12)", label: "Taken back" },
  cancelled: { color: "#64748B", bg: "rgba(100,116,139,.13)" },
  pending: { color: "#D97706", bg: "rgba(217,119,6,.13)", label: "Waiting" },
};

const fmtDays = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} day${n === 1 ? "" : "s"}`;
const range = (from: string, to: string) =>
  from === to
    ? fmtDay(from, { weekday: "short", day: "numeric", month: "short" })
    : `${fmtDay(from, { day: "numeric", month: "short" })} – ${fmtDay(to, { day: "numeric", month: "short", year: "numeric" })}`;

const Who: React.FC<{ row: any; extra?: React.ReactNode }> = ({ row, extra }) => (
  <>
    <span className="att-avatar" style={{ background: avatarColor(row.user_id ?? row.name) }}>
      {initials(row.name)}
    </span>
    <div className="att-who">
      <div className="att-list-title">
        {row.name}
        {extra}
      </div>
      {(row.designation || row.department) && (
        <div className="att-person-email">{[row.designation, row.department].filter(Boolean).join(" · ")}</div>
      )}
    </div>
  </>
);

/** Approve / reject buttons with an optional note; reject opens a small box. */
const Decide: React.FC<{
  busy: boolean;
  approveText?: string;
  onApprove: () => void;
  onReject: (note: string) => void;
}> = ({ busy, approveText = "Approve", onApprove, onReject }) => {
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  if (rejecting) {
    return (
      <div className="att-reject-box">
        <Input
          size="small"
          placeholder="Why? (optional, they will see this)"
          value={note}
          maxLength={255}
          onChange={(e) => setNote(e.target.value)}
          onPressEnter={() => onReject(note.trim())}
          autoFocus
        />
        <button className="att-btn sm reject" disabled={busy} onClick={() => onReject(note.trim())}>
          Confirm reject
        </button>
        <button className="att-btn sm" onClick={() => setRejecting(false)}>
          Back
        </button>
      </div>
    );
  }
  return (
    <div className="att-leave-actions">
      <Popconfirm title={`${approveText}?`} okText={approveText} onConfirm={onApprove}>
        <button className="att-btn sm approve" disabled={busy}>
          {busy ? <Spin size="small" /> : <CheckOutlined />} {approveText}
        </button>
      </Popconfirm>
      <button className="att-btn sm reject" disabled={busy} onClick={() => setRejecting(true)}>
        <CloseOutlined /> Reject
      </button>
    </div>
  );
};

/** Take back approved leave: a reason is required. */
const Revoke: React.FC<{ busy: boolean; onRevoke: (note: string) => void }> = ({ busy, onRevoke }) => {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const ok = note.trim().length >= 3;
  if (!open) {
    return (
      <button className="att-btn sm" disabled={busy} onClick={() => setOpen(true)}>
        <RollbackOutlined /> Take back
      </button>
    );
  }
  return (
    <div className="att-reject-box">
      <Input
        size="small"
        placeholder="Reason (required) — e.g. release moved, need you on site"
        value={note}
        maxLength={255}
        onChange={(e) => setNote(e.target.value)}
        onPressEnter={() => ok && onRevoke(note.trim())}
        autoFocus
      />
      <button className="att-btn sm reject" disabled={busy || !ok} onClick={() => onRevoke(note.trim())}>
        Take back leave
      </button>
      <button className="att-btn sm" onClick={() => setOpen(false)}>
        Back
      </button>
    </div>
  );
};

const ApprovalsPage: React.FC = () => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab") as TabKey | null;
  const tab: TabKey = tabParam && TAB_KEYS.includes(tabParam) ? tabParam : "leave";
  const setTab = (t: TabKey) => {
    const next = new URLSearchParams(searchParams);
    if (t === "leave") next.delete("tab");
    else next.set("tab", t);
    setSearchParams(next, { replace: true });
  };

  const load = () => {
    setLoading(true);
    hrService
      .approvals()
      .then((d) => {
        setData(d);
        setLoadError(null);
      })
      .catch((e) => setLoadError(errorText(e, "Couldn't load approvals")))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  // Land on the first tab that has something waiting, unless one was asked for.
  useEffect(() => {
    if (!data || tabParam) return;
    const c = data.counts || {};
    if (!c.leave && c.fixes) setTab("fixes");
    else if (!c.leave && !c.fixes && c.remote) setTab("remote");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const tz: string = data?.timezone || "Asia/Kolkata";
  const scope = data?.scope;
  const counts = data?.counts || { leave: 0, fixes: 0, remote: 0, total: 0 };

  const act = async (key: string, run: () => Promise<any>, done: string) => {
    setBusyKey(key);
    try {
      const res = await run();
      if (res && res.success === false) throw { response: { data: res } };
      message.success(res?.message || done);
      load();
    } catch (e) {
      message.error(errorText(e));
    } finally {
      setBusyKey(null);
    }
  };

  const decideLeave = (id: number, action: "approve" | "reject" | "revoke", note?: string) =>
    act(`leave-${id}`, () => hrService.decideLeave(id, action, note || undefined), action === "approve" ? "Leave approved" : action === "reject" ? "Leave rejected" : "Leave taken back");
  const decideFix = (id: number, action: "approve" | "reject", note?: string) =>
    act(`fix-${id}`, () => hrService.decideFix(id, action, note || undefined), action === "approve" ? "Punch fixed" : "Fix rejected");
  const decideRemote = (id: number, action: "approve" | "reject", note?: string) =>
    act(`remote-${id}`, () => hrService.decideRemote(id, action, note || undefined), action === "approve" ? "Remote day approved" : "Remote day rejected");

  const scopeLine = useMemo(() => {
    if (!scope) return " ";
    if (scope.admin) return "You're an Admin — you can decide for everyone except yourself.";
    const parts: string[] = [];
    if (scope.team_size > 0) parts.push(`${scope.team_size} ${scope.team_size === 1 ? "person reports" : "people report"} to you (directly or through their manager)`);
    if (scope.manages_attendance) parts.push("as HR you also decide for people with no manager");
    return parts.length ? parts.join(" · ") : "Nobody reports to you yet.";
  }, [scope]);

  const tiles: { key: TabKey; label: string; value: number; color: string; icon: React.ReactNode; note: string }[] = [
    { key: "leave", label: "Leave", value: counts.leave, color: "#7C3AED", icon: <FileTextOutlined />, note: "waiting for you" },
    { key: "fixes", label: "Punch fixes", value: counts.fixes, color: "#0891B2", icon: <ToolOutlined />, note: "forgot to punch" },
    { key: "remote", label: "Remote days", value: counts.remote, color: "#D97706", icon: <HomeOutlined />, note: "away from office" },
    { key: "history", label: "Decided", value: (data?.history || []).length, color: "#059669", icon: <HistoryOutlined />, note: "last 14 days" },
  ];

  const tabs: { key: TabKey; label: string; icon: React.ReactNode; count?: number }[] = [
    { key: "leave", label: "Leave", icon: <FileTextOutlined />, count: counts.leave },
    { key: "fixes", label: "Punch fixes", icon: <ToolOutlined />, count: counts.fixes },
    { key: "remote", label: "Remote", icon: <HomeOutlined />, count: counts.remote },
    { key: "approved", label: "Approved leave", icon: <SafetyCertificateOutlined /> },
    { key: "history", label: "History", icon: <HistoryOutlined /> },
  ];

  const firstLoad = loading && !data;
  const canApprove = !!scope?.can_approve;

  const list = (rows: any[], render: (r: any) => React.ReactNode, empty: { text: string; sub?: string; icon: React.ReactNode }) =>
    firstLoad ? (
      <div className="att-center"><Spin /></div>
    ) : rows.length === 0 ? (
      <EmptyState icon={empty.icon} text={empty.text} sub={empty.sub} />
    ) : (
      <Spin spinning={loading}>{rows.map(render)}</Spin>
    );

  return (
    <div className="att-root">
      <div className="att-hero">
        <div className="att-hero-gradient" />
        <div className="att-hero-noise" />
        <div className="att-hero-orb one" />
        <div className="att-hero-orb two" />
        <div className="att-hero-inner">
          <div className="att-hero-row">
            <div>
              <div className="att-page-title">
                <div className="att-page-title-icon"><AuditOutlined /></div>
                Approvals
              </div>
              <div className="att-page-subtitle">
                Leave, punch fixes and Remote days from your team — only their manager (or someone above) can decide.
                <span style={{ display: "block", marginTop: 4, color: "rgba(255,255,255,.55)" }}>{scopeLine}</span>
              </div>
            </div>
            <div className="att-hero-actions">
              <button className="att-hero-btn ghost" onClick={load} disabled={loading}>
                <ReloadOutlined spin={loading} />
                <span className="lbl">Refresh</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="att-stats-wrap">
        <div className="att-stats four">
          {tiles.map((c) => (
            <button
              key={c.key}
              type="button"
              className={`att-stat-card clickable${tab === c.key ? " active" : ""}`}
              style={{ borderLeftColor: c.color, ["--att-stat-color" as any]: c.color }}
              onClick={() => setTab(c.key)}
            >
              <div className="att-stat-label">
                <span style={{ color: c.color }}>{c.icon}</span>
                {c.label}
              </div>
              <div className="att-stat-value" style={{ color: c.color }}>{firstLoad ? "—" : c.value}</div>
              <div className="att-stat-note">{c.note}</div>
            </button>
          ))}
        </div>
      </div>

      <div className="att-toolbar">
        <div className="att-toolbar-inner">
          <div className="att-tabs" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.key}
                role="tab"
                aria-selected={tab === t.key}
                className={`att-tab${tab === t.key ? " active" : ""}`}
                onClick={() => setTab(t.key)}
                title={t.label}
              >
                {t.icon}
                <span className="lbl">{t.label}</span>
                {t.count ? <span className="count">{t.count}</span> : null}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="att-body">
        {loadError && !loading && <div className="att-error">{loadError}</div>}

        {data && !canApprove ? (
          <div className="att-card">
            <EmptyState
              icon={<TeamOutlined />}
              text="Nothing to approve"
              sub="Nobody reports to you. When your Admin sets you as someone's manager, their leave, punch fixes and Remote days will land here."
            />
          </div>
        ) : (
          <div className="att-card">
            {/* ── Leave ─────────────────────────────────────────────────── */}
            {tab === "leave" &&
              list(
                data?.leave || [],
                (l) => {
                  const b = l.balance;
                  return (
                    <div className="att-leave-row" key={l.id}>
                      <div className="att-leave-main">
                        <Who
                          row={l}
                          extra={
                            <>
                              {l.type?.name && (
                                <span className="att-mini-tag" style={{ color: l.type.color || undefined }}>{l.type.name}</span>
                              )}
                              {l.leave_type === "HALF_DAY" && (
                                <span className="att-mini-tag">Half day{l.half_day_period ? ` · ${l.half_day_period}` : ""}</span>
                              )}
                            </>
                          }
                        />
                      </div>
                      <div className="att-appr-body">
                        <div className="att-list-sub">
                          <CalendarOutlined /> {range(l.from_date, l.to_date)}
                          {l.days != null && <b> · {fmtDays(Number(l.days))}</b>}
                        </div>
                        <div className="att-leave-reason">{l.reason}</div>
                        {b && b.quota != null && (
                          <div className={`att-appr-note${b.available < 0 ? " warn" : ""}`}>
                            {b.name}: {Math.max(0, b.available)} of {b.quota} left if you approve
                            {b.used > 0 ? ` · ${b.used} already taken` : ""}
                          </div>
                        )}
                        {l.clashes?.length > 0 && (
                          <div className="att-appr-note warn">
                            <WarningOutlined /> Also off then: {l.clashes.join(", ")}
                          </div>
                        )}
                        <Decide
                          busy={busyKey === `leave-${l.id}`}
                          onApprove={() => decideLeave(l.id, "approve")}
                          onReject={(note) => decideLeave(l.id, "reject", note)}
                        />
                      </div>
                    </div>
                  );
                },
                { icon: <FileTextOutlined />, text: "No leave waiting", sub: "You're all caught up." },
              )}

            {/* ── Punch fixes ───────────────────────────────────────────── */}
            {tab === "fixes" &&
              list(
                data?.fixes || [],
                (f) => (
                  <div className="att-leave-row" key={f.id}>
                    <div className="att-leave-main">
                      <Who row={f} />
                    </div>
                    <div className="att-appr-body">
                      <div className="att-list-sub">
                        <CalendarOutlined /> {fmtDay(f.work_date, { weekday: "short", day: "numeric", month: "short" })}
                      </div>
                      <div className="att-fix-compare">
                        <div>
                          <span className="k">Now</span>
                          {f.old_punch_in ? (
                            <span>
                              {fmtTime(f.old_punch_in, tz)} – {f.old_punch_out ? fmtTime(f.old_punch_out, tz) : "open"}
                              {f.auto_closed && <span className="att-late"> · auto closed</span>}
                            </span>
                          ) : (
                            <span className="att-dash">No punch</span>
                          )}
                        </div>
                        <div>
                          <span className="k">Asked</span>
                          <b>
                            {fmtTime(f.punch_in, tz)} – {fmtTime(f.punch_out, tz)}
                          </b>
                        </div>
                      </div>
                      <div className="att-leave-reason">{f.reason}</div>
                      <Decide
                        busy={busyKey === `fix-${f.id}`}
                        approveText="Fix it"
                        onApprove={() => decideFix(f.id, "approve")}
                        onReject={(note) => decideFix(f.id, "reject", note)}
                      />
                    </div>
                  </div>
                ),
                { icon: <ToolOutlined />, text: "No punch fixes waiting", sub: "People ask for these from a day in their calendar." },
              )}

            {/* ── Remote days ───────────────────────────────────────────── */}
            {tab === "remote" &&
              list(
                data?.remote || [],
                (a) => (
                  <div className="att-leave-row" key={a.id}>
                    <div className="att-leave-main">
                      <Who row={a} />
                    </div>
                    <div className="att-appr-body">
                      <div className="att-list-sub">
                        <CalendarOutlined /> {fmtDay(a.work_date, { weekday: "short", day: "numeric", month: "short" })} · in at{" "}
                        {fmtTime(a.punch_in, tz)}
                        {a.punch_out ? ` · out ${fmtTime(a.punch_out, tz)}` : " · still working"}
                      </div>
                      <div className="att-appr-note">
                        <HomeOutlined />{" "}
                        {a.distance_m != null && a.office_name ? `${a.distance_label} from ${a.office_name}` : `Remote · ${a.distance_label}`}
                        {a.accuracy_m ? ` (±${a.accuracy_m} m)` : ""}
                        {a.lat != null && a.lng != null && (
                          <a className="att-link-btn" href={mapsLink(a.lat, a.lng)} target="_blank" rel="noreferrer" style={{ marginLeft: 8 }}>
                            <EnvironmentOutlined /> Map
                          </a>
                        )}
                      </div>
                      {a.remote_reason && <div className="att-leave-reason">{a.remote_reason}</div>}
                      <Decide
                        busy={busyKey === `remote-${a.id}`}
                        onApprove={() => decideRemote(a.id, "approve")}
                        onReject={(note) => decideRemote(a.id, "reject", note)}
                      />
                    </div>
                  </div>
                ),
                { icon: <HomeOutlined />, text: "No Remote days waiting", sub: "Only shows up when the Remote rule is “needs approval”." },
              )}

            {/* ── Approved leave (take back) ───────────────────────────── */}
            {tab === "approved" &&
              list(
                data?.approved_leave || [],
                (l) => {
                  const started = data?.today && l.from_date <= data.today;
                  return (
                    <div className="att-leave-row" key={l.id}>
                      <div className="att-leave-main">
                        <Who
                          row={l}
                          extra={l.type?.name && <span className="att-mini-tag" style={{ color: l.type.color || undefined }}>{l.type.name}</span>}
                        />
                      </div>
                      <div className="att-appr-body">
                        <div className="att-list-sub">
                          <CalendarOutlined /> {range(l.from_date, l.to_date)}
                          {l.days != null && <b> · {fmtDays(Number(l.days))}</b>}
                          {started && <span className="att-mini-tag">started</span>}
                        </div>
                        <div className="att-leave-reason">{l.reason}</div>
                        <Revoke busy={busyKey === `leave-${l.id}`} onRevoke={(note) => decideLeave(l.id, "revoke", note)} />
                      </div>
                    </div>
                  );
                },
                { icon: <SafetyCertificateOutlined />, text: "No approved leave in the last 30 days or ahead" },
              )}

            {/* ── History ──────────────────────────────────────────────── */}
            {tab === "history" &&
              list(
                data?.history || [],
                (h) => {
                  const st = STATUS_STYLE[h.status] || STATUS_STYLE.pending;
                  return (
                    <div className="att-list-row" key={`${h.kind}-${h.id}-${h.when}`}>
                      <div style={{ display: "flex", gap: 10, minWidth: 0 }}>
                        <span className="att-avatar sm" style={{ background: avatarColor(h.user_id) }}>{initials(h.name)}</span>
                        <div style={{ minWidth: 0 }}>
                          <div className="att-list-title">{h.name}</div>
                          <div className="att-list-sub">{h.summary}</div>
                          {h.note && <div className="att-list-sub">“{h.note}”</div>}
                        </div>
                      </div>
                      <div className="att-list-side">
                        <span className="att-status" style={{ background: st.bg, color: st.color, textTransform: "capitalize" }}>
                          <span className="att-status-dot" style={{ background: st.color }} />
                          {st.label || h.status}
                        </span>
                        {h.when && (
                          <span className="att-person-email">
                            {new Date(h.when).toLocaleDateString("en-IN", { timeZone: tz, day: "numeric", month: "short" })}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                },
                { icon: <HistoryOutlined />, text: "Nothing decided in the last 14 days" },
              )}
          </div>
        )}
      </div>
    </div>
  );
};

export default ApprovalsPage;
