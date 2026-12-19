import React from "react";
import { useNavigate } from "react-router-dom";
import dayjs from "dayjs";
import {
  AuditOutlined,
  CheckCircleFilled,
  CalendarOutlined,
  CheckSquareOutlined,
  FieldTimeOutlined,
  IdcardOutlined,
  KeyOutlined,
  MailOutlined,
  PhoneOutlined,
  RocketOutlined,
  SolutionOutlined,
  WalletOutlined,
  RightOutlined,
} from "@ant-design/icons";
import { Card, Empty } from "@/modules/dashboard/components/Bits";
import { initialsOf } from "@/permissions/standing";
import { EMPLOYMENT_LABEL, type Me, type Step, type TabKey, fmtDate, tenure } from "../profileFields";

export interface LeaveRow {
  leave_type_id: number;
  name: string;
  is_paid: boolean;
  quota: number | null;
  used: number;
  pending: number;
  available: number | null;
}

const fmtDays = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

const Row: React.FC<{ label: string; children?: React.ReactNode }> = ({ label, children }) => (
  <div className="mp-job-row">
    <dt>{label}</dt>
    <dd className={children ? "" : "empty"}>{children || "Not set yet"}</dd>
  </div>
);

const OverviewTab: React.FC<{
  me: Me;
  steps: Step[];
  onStep: (s: Step) => void;
  onTab: (t: TabKey) => void;
  leave: { year: number; rows: LeaveRow[]; colors: Record<number, string | null> } | null;
  links: { attendance: boolean; approvals: number | null; tasks: boolean };
}> = ({ me, steps, onStep, onTab, leave, links }) => {
  const navigate = useNavigate();
  const w = me.work;
  const e = w?.employee;
  const missing = steps.filter((s) => !s.done);
  const today = dayjs().format("YYYY-MM-DD");
  const onProbation = e?.probation_end && e.probation_end >= today;

  const shortcuts = [
    links.attendance && { icon: <FieldTimeOutlined />, label: "My attendance", sub: "Punch in, calendar, leave", go: () => navigate("/app/attendance") },
    links.approvals !== null && {
      icon: <AuditOutlined />,
      label: "Approvals",
      sub: links.approvals ? `${links.approvals} waiting for you` : "Nothing waiting",
      go: () => navigate("/app/attendance/approvals"),
      badge: links.approvals || 0,
    },
    links.tasks && { icon: <CheckSquareOutlined />, label: "My tasks", sub: "What's on your plate", go: () => navigate("/app/tasks") },
    { icon: <KeyOutlined />, label: "Password & devices", sub: "Change password, log out others", go: () => onTab("security") },
  ].filter(Boolean) as { icon: React.ReactNode; label: string; sub: string; go: () => void; badge?: number }[];

  return (
    <>
      <div className="db-row">
        <div className="db-cell" style={{ gridColumn: "span 7" }}>
          <Card icon={<SolutionOutlined />} tint="var(--db-s1)" title="My job" sub="Set by your Admin or HR — ask them if something is wrong">
            <dl className="mp-job">
              <Row label="Designation">{w?.designation}</Row>
              <Row label="Department">{w?.department}</Row>
              <Row label="Reports to">
                {w?.manager && (
                  <span className="mp-person">
                    <span className="mp-avatar-xs">{initialsOf(w.manager.name)}</span>
                    <span>
                      <b>{w.manager.name}</b>
                      {w.manager.designation && <small> · {w.manager.designation}</small>}
                      <span className="mp-person-links">
                        {w.manager.email && (
                          <a href={`mailto:${w.manager.email}`} aria-label={`Email ${w.manager.name}`}>
                            <MailOutlined />
                          </a>
                        )}
                        {w.manager.phone && (
                          <a href={`tel:${w.manager.phone.replace(/[^\d+]/g, "")}`} aria-label={`Call ${w.manager.name}`}>
                            <PhoneOutlined />
                          </a>
                        )}
                      </span>
                    </span>
                  </span>
                )}
              </Row>
              {links.attendance && (
                <>
                  <Row label="Employee code">{e?.employee_code && <code className="mp-code">{e.employee_code}</code>}</Row>
                  <Row label="Type">{e?.employment_type && (EMPLOYMENT_LABEL[e.employment_type] || e.employment_type)}</Row>
                  <Row label="Joined">
                    {e?.joining_date && (
                      <>
                        {fmtDate(e.joining_date)} <small className="mp-muted">· {tenure(e.joining_date)}</small>
                      </>
                    )}
                  </Row>
                  <Row label="Probation">
                    {e?.probation_end && (onProbation ? <span className="mp-pill warn">Ends {fmtDate(e.probation_end)}</span> : <span className="mp-pill good">Confirmed</span>)}
                  </Row>
                  <Row label="Office">{e?.office?.name || (e ? "Any office / Remote" : null)}</Row>
                  <Row label="Shift">{e?.shift && `${e.shift.name} · ${e.shift.start}–${e.shift.end}`}</Row>
                </>
              )}
            </dl>
          </Card>
        </div>
        <div className="db-cell mp-stack" style={{ gridColumn: "span 5" }}>
          <Card
            icon={<RocketOutlined />}
            tint="var(--db-s3)"
            title={missing.length ? "Finish your profile" : "Profile complete"}
            sub={missing.length ? `${missing.length} thing${missing.length === 1 ? "" : "s"} left — HR and payroll need these` : "Everything HR needs is filled in"}
          >
            <ul className="mp-steps">
              {steps.map((s) => (
                <li key={s.key} className={s.done ? "done" : ""}>
                  {s.done ? (
                    <span className="mp-step">
                      <CheckCircleFilled /> {s.label}
                    </span>
                  ) : (
                    <button type="button" className="mp-step todo" onClick={() => onStep(s)}>
                      <span className="mp-step-dot" /> {s.label}
                      <RightOutlined className="mp-step-go" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>

      <div className="db-row">
        {leave && (
          <div className="db-cell" style={{ gridColumn: "span 7" }}>
            <Card
              icon={<WalletOutlined />}
              tint="var(--db-s4)"
              title={`Leave left · ${leave.year}`}
              sub="January – December · waiting requests are held back"
              link={{ label: "Apply for leave", onClick: () => navigate("/app/attendance") }}
            >
              {leave.rows.length === 0 ? (
                <Empty icon={<CalendarOutlined />} title="No leave types yet" sub="Your Admin sets them up in Team Attendance → Settings." />
              ) : (
                <ul className="mp-leave">
                  {leave.rows.map((r) => {
                    const quota = r.quota ?? 0;
                    const usedPct = quota ? Math.min(100, (r.used / quota) * 100) : 0;
                    const pendPct = quota ? Math.min(100 - usedPct, (r.pending / quota) * 100) : 0;
                    const color = leave.colors[r.leave_type_id] || "var(--db-s1)";
                    return (
                      <li key={r.leave_type_id} style={{ ["--c" as any]: color }}>
                        <span className="mp-leave-name">
                          <i className="mp-dot" />
                          {r.name}
                          {!r.is_paid && !/unpaid/i.test(r.name) && <small className="mp-muted"> · unpaid</small>}
                        </span>
                        <span className="mp-leave-left">
                          {r.available === null ? "No limit" : <><b>{fmtDays(r.available)}</b> left</>}
                        </span>
                        {r.quota !== null && (
                          <span
                            className="mp-leave-track"
                            role="img"
                            aria-label={`${r.name}: used ${fmtDays(r.used)}, waiting ${fmtDays(r.pending)}, of ${fmtDays(quota)}`}
                          >
                            <span className="used" style={{ width: `${usedPct}%` }} />
                            <span className="pending" style={{ width: `${pendPct}%` }} />
                          </span>
                        )}
                        <span className="mp-leave-foot">
                          {fmtDays(r.used)} used{r.pending ? ` · ${fmtDays(r.pending)} waiting` : ""}
                          {r.quota !== null ? ` · ${fmtDays(quota)} a year` : ""}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          </div>
        )}
        <div className="db-cell" style={{ gridColumn: leave ? "span 5" : "span 12" }}>
          <Card icon={<IdcardOutlined />} tint="var(--db-s7)" title="Shortcuts" sub="Things people open from here">
            <div className={`mp-links${leave ? "" : " wide"}`}>
              {shortcuts.map((s) => (
                <button key={s.label} type="button" className="mp-link" onClick={s.go}>
                  <span className="mp-link-icon">{s.icon}</span>
                  <span className="mp-link-text">
                    <b>{s.label}</b>
                    <span>{s.sub}</span>
                  </span>
                  {!!s.badge && <span className="mp-badge">{s.badge}</span>}
                  <RightOutlined className="mp-link-go" />
                </button>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </>
  );
};

export default OverviewTab;
