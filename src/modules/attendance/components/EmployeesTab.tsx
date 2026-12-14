import React, { useEffect, useMemo, useState } from "react";
import { Checkbox, DatePicker, Drawer, Input, Select, Spin, Table, Tooltip, message } from "antd";
import dayjs from "dayjs";
import {
  CalendarOutlined,
  EditOutlined,
  GiftOutlined,
  IdcardOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  TeamOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import { avatarColor, fmtDay, initials } from "../constants";
import { EmptyState } from "./AttendanceUI";
import { EmployeePayload, errorText, hrService } from "../services/hrService";

const TYPES = [
  { value: "FULL_TIME", label: "Full-time" },
  { value: "PART_TIME", label: "Part-time" },
  { value: "CONTRACT", label: "Contract" },
  { value: "INTERN", label: "Intern" },
];
const typeLabel = (v?: string | null) => TYPES.find((t) => t.value === v)?.label ?? null;

const REMOTE_RULES = [
  { value: "", label: "Company rule" },
  { value: "ALLOW", label: "Always allow Remote" },
  { value: "APPROVAL", label: "Remote needs approval" },
  { value: "BLOCK", label: "Office only" },
];

type Filter = "all" | "missing" | "probation" | "leaving" | "left";

const short = (d?: string | null) => (d ? fmtDay(d, { day: "numeric", month: "short", year: "numeric" }) : null);

/** "2 yrs 3 mos" since joining. */
const tenure = (joined: string | null, today: string) => {
  if (!joined || joined > today) return null;
  const a = dayjs(joined);
  const b = dayjs(today);
  const months = b.diff(a, "month");
  const y = Math.floor(months / 12);
  const m = months % 12;
  if (!y && !m) return `${b.diff(a, "day")} days`;
  return [y ? `${y} yr${y === 1 ? "" : "s"}` : "", m ? `${m} mo${m === 1 ? "" : "s"}` : ""].filter(Boolean).join(" ");
};

const Highlight: React.FC<{
  icon: React.ReactNode;
  title: string;
  color: string;
  rows: { user_id: number; name: string; date: string; upcoming?: boolean; years?: number }[];
  empty: string;
  line: (r: any) => string;
}> = ({ icon, title, color, rows, empty, line }) => (
  <div className="att-hl" style={{ ["--hl" as any]: color }}>
    <div className="att-hl-head">
      <span className="att-hl-icon">{icon}</span>
      {title}
      <span className="att-hl-count">{rows.length}</span>
    </div>
    {rows.length === 0 ? (
      <div className="att-hl-empty">{empty}</div>
    ) : (
      rows.slice(0, 4).map((r) => (
        <div className="att-hl-row" key={`${r.user_id}-${r.date}`}>
          <span className="att-avatar xs" style={{ background: avatarColor(r.user_id) }}>{initials(r.name)}</span>
          <span className="n">{r.name}</span>
          <span className="d">{line(r)}</span>
        </div>
      ))
    )}
    {rows.length > 4 && <div className="att-hl-empty">+{rows.length - 4} more</div>}
  </div>
);

const EditDrawer: React.FC<{
  person: any | null;
  items: string[];
  nextCode: string;
  offices: any[];
  shifts: any[];
  onClose: () => void;
  onSaved: () => void;
}> = ({ person, items, nextCode, offices, shifts, onClose, onSaved }) => {
  const [v, setV] = useState<EmployeePayload>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!person) return;
    setV({
      employee_code: person.employee_code ?? "",
      joining_date: person.joining_date,
      employment_type: person.employment_type,
      probation_end: person.probation_end,
      exit_date: person.exit_date,
      exit_reason: person.exit_reason ?? "",
      office_id: person.office_id,
      shift_id: person.shift_id,
      remote_rule: person.remote_rule ?? "",
      onboarding_done: person.onboarding_done ?? [],
    });
  }, [person]);

  const date = (k: "joining_date" | "probation_end" | "exit_date") => ({
    value: v[k] ? dayjs(v[k] as string) : null,
    onChange: (d: dayjs.Dayjs | null) => setV({ ...v, [k]: d ? d.format("YYYY-MM-DD") : null }),
    format: "DD MMM YYYY",
    style: { width: "100%" },
  });

  const probationIn = (months: number) => {
    const base = v.joining_date ? dayjs(v.joining_date) : dayjs();
    setV({ ...v, probation_end: base.add(months, "month").subtract(1, "day").format("YYYY-MM-DD") });
  };

  const save = async () => {
    setSaving(true);
    try {
      await hrService.saveEmployee(person.user_id, {
        ...v,
        employee_code: (v.employee_code || "").trim() || null,
        exit_reason: v.exit_date ? (v.exit_reason || "").trim() || null : null,
        remote_rule: v.remote_rule || null,
      });
      message.success(`${person.name} saved`);
      onSaved();
    } catch (e) {
      message.error(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  const done = new Set(v.onboarding_done ?? []);
  const toggle = (item: string, on: boolean) => {
    const next = new Set(done);
    if (on) next.add(item);
    else next.delete(item);
    setV({ ...v, onboarding_done: items.filter((x) => next.has(x)) });
  };

  return (
    <Drawer
      open={!!person}
      onClose={onClose}
      size="min(460px, 100vw)"
      rootClassName="att-portal"
      title={
        person && (
          <div className="att-person">
            <span className="att-avatar" style={{ background: avatarColor(person.user_id) }}>{initials(person.name, person.email)}</span>
            <div style={{ minWidth: 0 }}>
              <div className="att-person-name">{person.name}</div>
              <div className="att-person-email">{[person.designation, person.department].filter(Boolean).join(" · ") || person.email}</div>
            </div>
          </div>
        )
      }
      footer={
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button className="att-btn" onClick={onClose}>Cancel</button>
          <button className="att-btn primary" onClick={save} disabled={saving}>
            {saving ? <Spin size="small" /> : null} Save
          </button>
        </div>
      }
    >
      {person && (
        <div className="att-form-stack">
          <div className="att-drawer-section">Job</div>
          <div className="att-form-grid">
            <div>
              <div className="att-field-label">Employee code</div>
              <Input
                value={v.employee_code ?? ""}
                maxLength={30}
                placeholder={nextCode}
                onChange={(e) => setV({ ...v, employee_code: e.target.value })}
                suffix={
                  !v.employee_code ? (
                    <button type="button" className="att-link-btn" onClick={() => setV({ ...v, employee_code: nextCode })}>
                      Use {nextCode}
                    </button>
                  ) : undefined
                }
              />
            </div>
            <div>
              <div className="att-field-label">Type</div>
              <Select
                allowClear
                placeholder="Pick"
                value={v.employment_type || undefined}
                options={TYPES}
                onChange={(x) => setV({ ...v, employment_type: x ?? null })}
                style={{ width: "100%" }}
              />
            </div>
            <div>
              <div className="att-field-label">Joining date</div>
              <DatePicker {...date("joining_date")} />
            </div>
            <div>
              <div className="att-field-label">
                Probation ends
                <span className="hint">
                  <button type="button" className="att-link-btn" onClick={() => probationIn(3)}>3 mo</button>
                  <button type="button" className="att-link-btn" onClick={() => probationIn(6)}>6 mo</button>
                </span>
              </div>
              <DatePicker {...date("probation_end")} />
            </div>
          </div>
          <div className="att-list-sub">
            Manager: <b>{person.manager_name || "none"}</b> — change it from Users &amp; Roles. Leave balances are prorated from the joining date.
          </div>

          <div className="att-drawer-section">Where and when</div>
          <div className="att-form-grid">
            <div>
              <div className="att-field-label">Home office</div>
              <Select
                allowClear
                placeholder="Nearest office"
                value={v.office_id ?? undefined}
                options={offices.map((o) => ({ value: o.id, label: o.is_active ? o.name : `${o.name} (off)` }))}
                onChange={(x) => setV({ ...v, office_id: x ?? null })}
                style={{ width: "100%" }}
              />
            </div>
            <div>
              <div className="att-field-label">Shift</div>
              <Select
                allowClear
                placeholder="Company default"
                value={v.shift_id ?? undefined}
                options={shifts.map((s) => ({ value: s.id, label: `${s.name} · ${s.shift_start}–${s.shift_end}` }))}
                onChange={(x) => setV({ ...v, shift_id: x ?? null })}
                style={{ width: "100%" }}
              />
            </div>
          </div>
          <div>
            <div className="att-field-label">Remote punch-in</div>
            <Select value={v.remote_rule ?? ""} options={REMOTE_RULES} onChange={(x) => setV({ ...v, remote_rule: x })} style={{ width: "100%" }} />
          </div>

          {items.length > 0 && (
            <>
              <div className="att-drawer-section">
                Joining checklist · {done.size}/{items.length}
              </div>
              <div className="att-checklist">
                {items.map((it) => (
                  <Checkbox key={it} checked={done.has(it)} onChange={(e) => toggle(it, e.target.checked)}>
                    {it}
                  </Checkbox>
                ))}
              </div>
            </>
          )}

          <div className="att-drawer-section">Leaving</div>
          <div className="att-form-grid">
            <div>
              <div className="att-field-label">Last working day</div>
              <DatePicker {...date("exit_date")} />
            </div>
            <div>
              <div className="att-field-label">Reason</div>
              <Input
                value={v.exit_reason ?? ""}
                maxLength={255}
                disabled={!v.exit_date}
                placeholder="Resigned, contract ended…"
                onChange={(e) => setV({ ...v, exit_reason: e.target.value })}
              />
            </div>
          </div>
          {v.exit_date && (
            <div className="att-appr-note warn">
              <WarningOutlined /> After this day they can't punch in and drop off the live board. Their login stays — switch it off from Users if needed.
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
};

/** Team → Employees: codes, joining, probation, office, shift and onboarding. */
const EmployeesTab: React.FC = () => {
  const [data, setData] = useState<any>(null);
  const [offices, setOffices] = useState<any[]>([]);
  const [shifts, setShifts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [editing, setEditing] = useState<any | null>(null);

  const load = () => {
    setLoading(true);
    Promise.all([hrService.employees(), hrService.offices().catch(() => []), hrService.shifts().catch(() => [])])
      .then(([d, o, s]) => {
        setData(d);
        setOffices(Array.isArray(o) ? o : []);
        setShifts(Array.isArray(s) ? s : []);
      })
      .catch((e) => message.error(errorText(e, "Couldn't load employees")))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const today: string = data?.today || dayjs().format("YYYY-MM-DD");
  const items: string[] = data?.onboarding_items || [];
  const all: any[] = data?.employees || [];
  const counts = data?.counts || {};
  const hl = data?.highlights || { new_joiners: [], probation_ending: [], anniversaries: [] };

  const q = search.trim().toLowerCase();
  const rows = useMemo(
    () =>
      all.filter((e) => {
        if (q && ![e.name, e.email, e.employee_code, e.designation, e.department].some((x) => String(x || "").toLowerCase().includes(q))) return false;
        if (filter === "left") return e.left;
        if (e.left) return false;
        if (filter === "missing") return !e.joining_date || !e.employee_code;
        if (filter === "probation") return e.probation_end && e.probation_end >= today;
        if (filter === "leaving") return !!e.exit_date;
        return true;
      }),
    [all, q, filter, today],
  );
  const leftCount = all.filter((e) => e.left).length;

  const chips: { key: Filter; label: string; n?: number }[] = [
    { key: "all", label: "Everyone", n: counts.total },
    { key: "missing", label: "Missing details", n: counts.missing_profile },
    { key: "probation", label: "On probation", n: counts.on_probation },
    { key: "leaving", label: "Leaving", n: counts.leaving },
    ...(leftCount ? [{ key: "left" as Filter, label: "Left", n: leftCount }] : []),
  ];

  const progressCell = (e: any) => {
    const { total, done } = e.onboarding || { total: 0, done: 0 };
    if (!total) return <span className="att-dash">—</span>;
    const pct = Math.round((done / total) * 100);
    return (
      <Tooltip title={`${done} of ${total} joining steps done`}>
        <div className="att-onb">
          <div className="att-progress"><span style={{ width: `${pct}%`, background: pct === 100 ? "#059669" : "#4F46E5" }} /></div>
          <span>{done}/{total}</span>
        </div>
      </Tooltip>
    );
  };

  const columns = [
    {
      title: "Employee",
      key: "name",
      render: (_: any, e: any) => (
        <div className="att-person">
          <span className="att-avatar" style={{ background: avatarColor(e.user_id) }}>{initials(e.name, e.email)}</span>
          <div style={{ minWidth: 0 }}>
            <div className="att-person-name">
              {e.name}
              {e.left && <span className="att-mini-tag">left</span>}
              {!e.left && e.exit_date && <span className="att-mini-tag" style={{ color: "#BE185D" }}>leaving {short(e.exit_date)}</span>}
            </div>
            <div className="att-person-email">{[e.designation, e.department].filter(Boolean).join(" · ") || e.email}</div>
          </div>
        </div>
      ),
    },
    { title: "Code", key: "code", width: 100, render: (_: any, e: any) => e.employee_code || <span className="att-missing">add</span> },
    {
      title: "Joined",
      key: "joined",
      width: 150,
      render: (_: any, e: any) =>
        e.joining_date ? (
          <div>
            <div className="att-num">{short(e.joining_date)}</div>
            <div className="att-person-email">
              {e.joining_date > today ? "joins soon" : tenure(e.joining_date, today)}
              {e.probation_end && e.probation_end >= today && ` · probation to ${fmtDay(e.probation_end, { day: "numeric", month: "short" })}`}
            </div>
          </div>
        ) : (
          <span className="att-missing">add</span>
        ),
    },
    { title: "Type", key: "type", width: 100, render: (_: any, e: any) => typeLabel(e.employment_type) || <span className="att-dash">—</span> },
    {
      title: "Office · shift",
      key: "office",
      width: 170,
      render: (_: any, e: any) => (
        <div>
          <div>{e.office_name || <span className="att-dash">Nearest office</span>}</div>
          <div className="att-person-email">
            {e.shift_name || "Default shift"}
            {e.remote_rule && ` · ${REMOTE_RULES.find((r) => r.value === e.remote_rule)?.label}`}
          </div>
        </div>
      ),
    },
    { title: "Manager", key: "mgr", width: 140, render: (_: any, e: any) => e.manager_name || <span className="att-dash">—</span> },
    { title: "Joining steps", key: "onb", width: 130, render: (_: any, e: any) => progressCell(e) },
    {
      title: "",
      key: "edit",
      width: 56,
      fixed: "right" as const,
      render: (_: any, e: any) => (
        <button
          className="att-btn sm icon"
          onClick={(ev) => {
            ev.stopPropagation();
            setEditing(e);
          }}
          aria-label={`Edit ${e.name}`}
        >
          <EditOutlined />
        </button>
      ),
    },
  ];

  return (
    <div className="att-body">
      <div className="att-hls">
        <Highlight
          icon={<RocketOutlined />}
          title="New joiners"
          color="#4F46E5"
          rows={hl.new_joiners}
          empty="Nobody joined in the last 30 days"
          line={(r) => (r.upcoming ? `joins ${fmtDay(r.date, { day: "numeric", month: "short" })}` : fmtDay(r.date, { day: "numeric", month: "short" }))}
        />
        <Highlight
          icon={<SafetyCertificateOutlined />}
          title="Probation ending"
          color="#D97706"
          rows={hl.probation_ending}
          empty="None in the next 30 days"
          line={(r) => fmtDay(r.date, { day: "numeric", month: "short" })}
        />
        <Highlight
          icon={<GiftOutlined />}
          title="Work anniversaries"
          color="#059669"
          rows={hl.anniversaries}
          empty="None this month"
          line={(r) => `${r.years} yr${r.years === 1 ? "" : "s"} · ${fmtDay(r.date, { day: "numeric", month: "short" })}`}
        />
      </div>

      <div className="att-card">
        <div className="att-card-header wrap">
          <span className="att-card-icon"><IdcardOutlined /></span>
          <div className="att-card-title">
            Employees
            <div className="att-card-sub">Codes, joining dates, office, shift and joining checklist</div>
          </div>
          <div className="att-chips">
            {chips.map((c) => (
              <button key={c.key} type="button" className={`att-chip${filter === c.key ? " active" : ""}`} onClick={() => setFilter(c.key)}>
                {c.label}
                {c.n ? ` · ${c.n}` : ""}
              </button>
            ))}
          </div>
          <div className="att-search-wrap">
            <SearchOutlined className="att-search-icon" />
            <input className="att-input" placeholder="Search name, code, team" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>

        <div className="att-table-wrap">
          <Table
            rowKey="user_id"
            loading={loading && !!data}
            columns={columns as any}
            dataSource={rows}
            scroll={{ x: "max-content" }}
            pagination={rows.length > 25 ? { pageSize: 25, showSizeChanger: false } : false}
            onRow={(e) => ({ onClick: () => setEditing(e), style: { cursor: "pointer" } })}
            locale={{
              emptyText:
                loading && !data ? (
                  <div className="att-center"><Spin /></div>
                ) : (
                  <EmptyState icon={<TeamOutlined />} text="Nobody here" sub={q ? "Try another search." : undefined} />
                ),
            }}
          />
        </div>

        <div className="att-mobile-list">
          {loading && !data ? (
            <div className="att-center"><Spin /></div>
          ) : rows.length === 0 ? (
            <EmptyState icon={<TeamOutlined />} text="Nobody here" />
          ) : (
            rows.map((e) => (
              <button type="button" className="att-mobile-card" key={e.user_id} onClick={() => setEditing(e)}>
                <div className="att-mobile-top">
                  <div className="att-person">
                    <span className="att-avatar" style={{ background: avatarColor(e.user_id) }}>{initials(e.name, e.email)}</span>
                    <div style={{ minWidth: 0 }}>
                      <div className="att-person-name">{e.name}</div>
                      <div className="att-person-email">{e.employee_code || "No code"} · {e.designation || e.email}</div>
                    </div>
                  </div>
                  <EditOutlined />
                </div>
                <div className="att-mobile-figs">
                  <div>
                    <div className="att-mobile-label">Joined</div>
                    <div className="att-mobile-val">{short(e.joining_date) || "—"}</div>
                  </div>
                  <div>
                    <div className="att-mobile-label">Office</div>
                    <div className="att-mobile-val">{e.office_name || "Nearest"}</div>
                  </div>
                  <div>
                    <div className="att-mobile-label">Steps</div>
                    <div className="att-mobile-val">{e.onboarding?.total ? `${e.onboarding.done}/${e.onboarding.total}` : "—"}</div>
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
        {data && (
          <div className="att-card-footer">
            <CalendarOutlined /> Codes and joining dates show on payroll exports. Next free code: <b>{data.next_code}</b>
          </div>
        )}
      </div>

      <EditDrawer
        person={editing}
        items={items}
        nextCode={data?.next_code || "EMP-001"}
        offices={offices}
        shifts={shifts}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          load();
        }}
      />
    </div>
  );
};

export default EmployeesTab;
