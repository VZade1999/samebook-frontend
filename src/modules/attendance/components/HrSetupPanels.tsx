import React, { useEffect, useMemo, useState } from "react";
import { Checkbox, Input, InputNumber, Modal, Popconfirm, Radio, Slider, Spin, Switch, TimePicker, message } from "antd";
import dayjs, { Dayjs } from "dayjs";
import {
  AimOutlined,
  BankOutlined,
  CheckOutlined,
  ClockCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  EnvironmentOutlined,
  HomeOutlined,
  PlusOutlined,
  SolutionOutlined,
  ThunderboltOutlined,
  WalletOutlined,
} from "@ant-design/icons";
import { WEEKDAYS, fmtMinutes } from "../constants";
import { EmptyState } from "./AttendanceUI";
import { LeaveTypePayload, OfficePayload, ShiftPayload, errorText, hrService } from "../services/hrService";
import { formatDistance, getLocation, mapsLink, osmEmbedUrl, parseMapLink } from "../utils/geo";

const MIN_RADIUS = 50;
const MAX_RADIUS = 5000;
const SWATCHES = ["#4F46E5", "#DC2626", "#059669", "#D97706", "#0891B2", "#7C3AED", "#BE185D", "#64748B"];

const hm = (v: string) => dayjs(`2000-01-01T${v}:00`);
const offsLabel = (offs: number[]) => (offs.length ? offs.map((d) => WEEKDAYS[d]).join(", ") + " off" : "No weekly off");

/** Wraps a call that resolves to `{ success, message }` and shows the outcome. */
async function run(p: Promise<any>, done: string): Promise<boolean> {
  try {
    const r = await p;
    if (r && r.success === false) throw { response: { data: r } };
    message.success(r?.message && typeof r.message === "string" ? r.message : done);
    return true;
  } catch (e) {
    message.error(errorText(e));
    return false;
  }
}

const Label: React.FC<{ children: React.ReactNode; hint?: string }> = ({ children, hint }) => (
  <div className="att-field-label">
    {children}
    {hint && <span className="hint">{hint}</span>}
  </div>
);

// ── Offices ────────────────────────────────────────────────────────────────

interface Office extends OfficePayload {
  id: number;
  people: number;
}

const blankOffice: OfficePayload = { name: "", address: "", latitude: NaN, longitude: NaN, radius_m: 300, is_active: true };

const OfficeModal: React.FC<{ open: boolean; office: Office | null; onClose: () => void; onSaved: () => void }> = ({
  open,
  office,
  onClose,
  onSaved,
}) => {
  const [v, setV] = useState<OfficePayload>(blankOffice);
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setV(office ? { ...office, address: office.address ?? "" } : blankOffice);
    setLink("");
    setLinkError(null);
    setAccuracy(null);
  }, [open, office]);

  const hasPin = Number.isFinite(v.latitude) && Number.isFinite(v.longitude);
  const ok = v.name.trim().length > 0 && hasPin && v.radius_m >= MIN_RADIUS && v.radius_m <= MAX_RADIUS;

  const useMyLocation = async () => {
    setLocating(true);
    const { fix, error } = await getLocation(15_000);
    setLocating(false);
    if (!fix) return message.error(error || "Couldn't find your location");
    setV((x) => ({ ...x, latitude: fix.lat, longitude: fix.lng }));
    setAccuracy(fix.accuracy_m);
    setLinkError(null);
  };

  const onLink = (text: string) => {
    setLink(text);
    if (!text.trim()) return setLinkError(null);
    const p = parseMapLink(text);
    if (!p) return setLinkError("Couldn't read a location from that. Open the place in Google Maps and copy the link from the address bar.");
    setLinkError(null);
    setAccuracy(null);
    setV((x) => ({ ...x, latitude: p.lat, longitude: p.lng }));
  };

  const save = async () => {
    if (!ok) return;
    setSaving(true);
    const payload: OfficePayload = {
      name: v.name.trim(),
      address: (v.address || "").trim() || null,
      latitude: Number(v.latitude.toFixed(7)),
      longitude: Number(v.longitude.toFixed(7)),
      radius_m: Math.round(v.radius_m),
      is_active: v.is_active !== false,
    };
    const done = await run(hrService.saveOffice(office?.id ?? null, payload).then(() => ({ success: true })), "Office saved");
    setSaving(false);
    if (done) onSaved();
  };

  return (
    <Modal
      title={office ? `Edit ${office.name}` : "Add an office"}
      open={open}
      onCancel={onClose}
      onOk={save}
      okText="Save office"
      okButtonProps={{ disabled: !ok, loading: saving }}
      width={640}
      destroyOnHidden
      rootClassName="att-portal"
    >
      <div className="att-form-stack">
        <div className="att-form-grid">
          <div>
            <Label>Office name</Label>
            <Input value={v.name} maxLength={100} placeholder="e.g. Pune HQ" onChange={(e) => setV({ ...v, name: e.target.value })} />
          </div>
          <div>
            <Label>Address</Label>
            <Input value={v.address ?? ""} maxLength={255} placeholder="Optional" onChange={(e) => setV({ ...v, address: e.target.value })} />
          </div>
        </div>

        <div>
          <Label hint="Stand in the office and tap the button, or paste a Google Maps link">Where is it?</Label>
          <div className="att-office-pin">
            <button type="button" className="att-btn" onClick={useMyLocation} disabled={locating}>
              {locating ? <Spin size="small" /> : <AimOutlined />} Use my location
            </button>
            <Input
              value={link}
              placeholder="Paste a Google Maps link or “18.5308, 73.8475”"
              onChange={(e) => onLink(e.target.value)}
              allowClear
            />
          </div>
          {linkError && <div className="att-fix-err">{linkError}</div>}
          {hasPin && (
            <div className="att-list-sub" style={{ marginTop: 6 }}>
              <EnvironmentOutlined /> {v.latitude.toFixed(5)}, {v.longitude.toFixed(5)}
              {accuracy != null && ` · your phone said ±${accuracy} m`}
              {accuracy != null && accuracy > 150 && (
                <span className="att-late"> — that's rough; try again near a window or paste a Maps link</span>
              )}
            </div>
          )}
        </div>

        <div>
          <Label hint="People inside this circle are “at the office”">Radius · {formatDistance(v.radius_m)}</Label>
          <div className="att-office-radius">
            <Slider
              min={MIN_RADIUS}
              max={2000}
              step={25}
              value={Math.min(v.radius_m, 2000)}
              onChange={(n) => setV({ ...v, radius_m: Number(n) })}
              tooltip={{ formatter: (n) => formatDistance(Number(n)) }}
            />
            <InputNumber
              min={MIN_RADIUS}
              max={MAX_RADIUS}
              step={50}
              value={v.radius_m}
              onChange={(n) => setV({ ...v, radius_m: Number(n) || MIN_RADIUS })}
              suffix="m"
              style={{ width: 130 }}
            />
          </div>
          <div className="att-list-sub">Laptops guess location from Wi-Fi and can be a few hundred metres off — 200–500 m suits most offices.</div>
        </div>

        {hasPin && (
          <div className="att-office-map">
            <iframe title="Office location" src={osmEmbedUrl(v.latitude, v.longitude, v.radius_m)} loading="lazy" />
            <a href={mapsLink(v.latitude, v.longitude)} target="_blank" rel="noreferrer">
              Open in Google Maps
            </a>
          </div>
        )}

        {office && (
          <div className="att-switch-row">
            <Switch checked={v.is_active !== false} onChange={(c) => setV({ ...v, is_active: c })} />
            <span>Active — switched-off offices don't count for punch-in</span>
          </div>
        )}
      </div>
    </Modal>
  );
};

const OfficesCard: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const [rows, setRows] = useState<Office[]>([]);
  const [loading, setLoading] = useState(true);
  const [edit, setEdit] = useState<{ office: Office | null } | null>(null);
  const [testing, setTesting] = useState(false);

  const load = () => {
    setLoading(true);
    hrService
      .offices()
      .then((r) => setRows(Array.isArray(r) ? r : []))
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const remove = async (o: Office) => {
    if (await run(hrService.removeOffice(o.id), "Office removed")) {
      load();
      onChanged?.();
    }
  };

  const test = async () => {
    setTesting(true);
    const { fix, error } = await getLocation(15_000);
    try {
      const c: any = await hrService.locationCheck(fix);
      if (!fix) message.warning(`${error || "No location"} — this would count as Remote`);
      else if (c?.mode === "OFFICE") message.success(`You're at ${c.office_name} (±${fix.accuracy_m} m)`);
      else if (c?.mode === "REMOTE") message.info(`Remote — ${formatDistance(c.distance_m)} from ${c.office_name} (±${fix.accuracy_m} m)`);
      else message.info("No active offices yet, so there's no location check");
    } catch (e) {
      message.error(errorText(e));
    } finally {
      setTesting(false);
    }
  };

  const active = rows.filter((o) => o.is_active);

  return (
    <div className="att-card">
      <div className="att-card-header">
        <span className="att-card-icon"><BankOutlined /></span>
        <div className="att-card-title">
          Offices
          <div className="att-card-sub">
            {active.length ? `Punch-in inside any of these counts as Office — ${active.length} active` : "No offices yet — anyone can punch in from anywhere"}
          </div>
        </div>
        {active.length > 0 && (
          <button className="att-btn sm" onClick={test} disabled={testing}>
            {testing ? <Spin size="small" /> : <AimOutlined />} <span className="lbl">Test my spot</span>
          </button>
        )}
        <button className="att-btn sm primary" onClick={() => setEdit({ office: null })}>
          <PlusOutlined /> Add
        </button>
      </div>
      <div className="att-card-body">
        {loading && rows.length === 0 ? (
          <div className="att-center"><Spin /></div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<BankOutlined />} text="Add your first office" sub="Then punch-ins away from it are marked Remote, with the distance." />
        ) : (
          rows.map((o) => (
            <div className={`att-list-row${o.is_active ? "" : " off"}`} key={o.id}>
              <div style={{ minWidth: 0 }}>
                <div className="att-list-title">
                  {o.name}
                  {!o.is_active && <span className="att-mini-tag">off</span>}
                </div>
                <div className="att-list-sub">
                  {o.address ? `${o.address} · ` : ""}
                  {formatDistance(o.radius_m)} circle · {o.people} {o.people === 1 ? "person" : "people"} based here
                </div>
              </div>
              <div className="att-list-side">
                <a className="att-btn sm icon" href={mapsLink(o.latitude, o.longitude)} target="_blank" rel="noreferrer" aria-label="Open map">
                  <EnvironmentOutlined />
                </a>
                <button className="att-btn sm icon" onClick={() => setEdit({ office: o })} aria-label="Edit office">
                  <EditOutlined />
                </button>
                <Popconfirm
                  title={`Remove ${o.name}?`}
                  description="If people have punched in here it's switched off instead, so history stays."
                  onConfirm={() => remove(o)}
                >
                  <button className="att-btn sm icon" aria-label="Remove office">
                    <DeleteOutlined />
                  </button>
                </Popconfirm>
              </div>
            </div>
          ))
        )}
      </div>
      <OfficeModal
        open={!!edit}
        office={edit?.office ?? null}
        onClose={() => setEdit(null)}
        onSaved={() => {
          setEdit(null);
          load();
          onChanged?.();
        }}
      />
    </div>
  );
};

// ── Remote rule + joining checklist (both live in HR settings) ─────────────

const POLICIES = [
  { value: "ALLOW", title: "Allow", text: "Punch in from anywhere; it's marked Remote with the distance." },
  { value: "APPROVAL", title: "Needs approval", text: "Remote punch-ins count, but their manager must approve the day." },
  { value: "BLOCK", title: "Block", text: "No punch-in outside an office. Set exceptions per person under Employees." },
];

const HrSettingsCards: React.FC = () => {
  const [policy, setPolicy] = useState<string>("ALLOW");
  const [items, setItems] = useState<string[]>([]);
  const [savedItems, setSavedItems] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<"policy" | "items" | null>(null);

  useEffect(() => {
    hrService
      .hrSettings()
      .then((d: any) => {
        setPolicy(d?.remote_policy || "ALLOW");
        setItems(d?.onboarding_items || []);
        setSavedItems(d?.onboarding_items || []);
      })
      .finally(() => setLoading(false));
  }, []);

  const savePolicy = async (p: string) => {
    const before = policy;
    setPolicy(p);
    setSaving("policy");
    const ok = await run(hrService.saveHrSettings({ remote_policy: p }).then(() => ({ success: true })), "Remote rule saved");
    if (!ok) setPolicy(before);
    setSaving(null);
  };

  const saveItems = async () => {
    setSaving("items");
    const ok = await run(hrService.saveHrSettings({ onboarding_items: items }).then(() => ({ success: true })), "Joining checklist saved");
    if (ok) setSavedItems(items);
    setSaving(null);
  };

  const addItem = () => {
    const t = draft.trim();
    if (!t || items.some((x) => x.toLowerCase() === t.toLowerCase())) return;
    setItems([...items, t]);
    setDraft("");
  };

  const dirty = JSON.stringify(items) !== JSON.stringify(savedItems);

  return (
    <>
      <div className="att-card">
        <div className="att-card-header">
          <span className="att-card-icon"><HomeOutlined /></span>
          <div className="att-card-title">
            Remote punch-in
            <div className="att-card-sub">What happens when someone punches in away from every office</div>
          </div>
          {saving === "policy" && <Spin size="small" />}
        </div>
        <div className="att-card-body">
          {loading ? (
            <div className="att-center"><Spin /></div>
          ) : (
            <Radio.Group value={policy} onChange={(e) => savePolicy(e.target.value)} className="att-policy">
              {POLICIES.map((p) => (
                <Radio key={p.value} value={p.value} className={`att-policy-opt${policy === p.value ? " on" : ""}`}>
                  <b>{p.title}</b>
                  <span>{p.text}</span>
                </Radio>
              ))}
            </Radio.Group>
          )}
        </div>
      </div>

      <div className="att-card">
        <div className="att-card-header">
          <span className="att-card-icon"><SolutionOutlined /></span>
          <div className="att-card-title">
            Joining checklist
            <div className="att-card-sub">Ticked off per new joiner under Employees</div>
          </div>
        </div>
        <div className="att-card-body">
          {items.map((it, i) => (
            <div className="att-check-item" key={it}>
              <span className="n">{i + 1}</span>
              <span className="t">{it}</span>
              <button className="att-btn sm icon" onClick={() => setItems(items.filter((x) => x !== it))} aria-label={`Remove ${it}`}>
                <DeleteOutlined />
              </button>
            </div>
          ))}
          <div className="att-holiday-add" style={{ marginTop: 10 }}>
            <Input value={draft} maxLength={80} placeholder="e.g. Laptop handed over" onChange={(e) => setDraft(e.target.value)} onPressEnter={addItem} />
            <button className="att-btn" onClick={addItem} disabled={!draft.trim() || items.length >= 30}>
              <PlusOutlined /> Add
            </button>
          </div>
        </div>
        {dirty && (
          <div className="att-card-footer">
            <button className="att-btn primary" onClick={saveItems} disabled={saving === "items"}>
              {saving === "items" ? <Spin size="small" /> : <CheckOutlined />} Save checklist
            </button>
          </div>
        )}
      </div>
    </>
  );
};

// ── Shifts ─────────────────────────────────────────────────────────────────

interface Shift extends ShiftPayload {
  id: number;
  people: number;
}

const blankShift: ShiftPayload = {
  name: "",
  shift_start: "09:30",
  shift_end: "18:30",
  grace_minutes: 15,
  half_day_minutes: 240,
  full_day_minutes: 480,
  weekly_offs: [0],
  is_active: true,
};

const ShiftModal: React.FC<{ open: boolean; shift: Shift | null; onClose: () => void; onSaved: () => void }> = ({ open, shift, onClose, onSaved }) => {
  const [v, setV] = useState<ShiftPayload>(blankShift);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (open) setV(shift ? { ...shift } : blankShift);
  }, [open, shift]);

  const startM = hm(v.shift_start);
  const endM = hm(v.shift_end);
  const timeOk = endM.isAfter(startM);
  const minsOk = v.half_day_minutes < v.full_day_minutes;
  const ok = v.name.trim().length > 0 && timeOk && minsOk;

  const save = async () => {
    setSaving(true);
    const done = await run(
      hrService.saveShift(shift?.id ?? null, { ...v, name: v.name.trim() }).then(() => ({ success: true })),
      "Shift saved",
    );
    setSaving(false);
    if (done) onSaved();
  };

  const setTime = (k: "shift_start" | "shift_end") => (d: Dayjs | null) => d && setV({ ...v, [k]: d.format("HH:mm") });

  return (
    <Modal
      title={shift ? `Edit ${shift.name}` : "Add a shift"}
      open={open}
      onCancel={onClose}
      onOk={save}
      okText="Save shift"
      okButtonProps={{ disabled: !ok, loading: saving }}
      destroyOnHidden
      rootClassName="att-portal"
    >
      <div className="att-form-stack">
        <div>
          <Label>Name</Label>
          <Input value={v.name} maxLength={60} placeholder="e.g. Morning, Support (UK)" onChange={(e) => setV({ ...v, name: e.target.value })} />
        </div>
        <div className="att-form-grid">
          <div>
            <Label>Starts</Label>
            <TimePicker value={startM} format="HH:mm" minuteStep={5} allowClear={false} style={{ width: "100%" }} onChange={setTime("shift_start")} />
          </div>
          <div>
            <Label>Ends</Label>
            <TimePicker value={endM} format="HH:mm" minuteStep={5} allowClear={false} style={{ width: "100%" }} onChange={setTime("shift_end")} status={timeOk ? undefined : "error"} />
          </div>
          <div>
            <Label>Grace (min)</Label>
            <InputNumber min={0} max={240} value={v.grace_minutes} onChange={(n) => setV({ ...v, grace_minutes: Number(n) || 0 })} style={{ width: "100%" }} />
          </div>
          <div>
            <Label>Half day after (min)</Label>
            <InputNumber min={30} max={1440} value={v.half_day_minutes} onChange={(n) => setV({ ...v, half_day_minutes: Number(n) || 30 })} style={{ width: "100%" }} status={minsOk ? undefined : "error"} />
          </div>
          <div>
            <Label>Full day after (min)</Label>
            <InputNumber min={60} max={1440} value={v.full_day_minutes} onChange={(n) => setV({ ...v, full_day_minutes: Number(n) || 60 })} style={{ width: "100%" }} />
          </div>
        </div>
        {!timeOk && <div className="att-fix-err">The end must be after the start — night shifts that cross midnight aren't supported yet.</div>}
        {!minsOk && <div className="att-fix-err">Half-day minutes must be less than full-day minutes.</div>}
        <div>
          <Label>Weekly off</Label>
          <Checkbox.Group
            value={v.weekly_offs}
            onChange={(vals) => setV({ ...v, weekly_offs: (vals as number[]).map(Number).sort() })}
            options={[1, 2, 3, 4, 5, 6, 0].map((d) => ({ label: WEEKDAYS[d], value: d }))}
          />
        </div>
        {shift && (
          <div className="att-switch-row">
            <Switch checked={v.is_active !== false} onChange={(c) => setV({ ...v, is_active: c })} />
            <span>Active</span>
          </div>
        )}
        <div className="att-preview">
          Late after <b>{startM.add(v.grace_minutes || 0, "minute").format("HH:mm")}</b> · full day at <b>{fmtMinutes(v.full_day_minutes)}</b> · half day
          at <b>{fmtMinutes(v.half_day_minutes)}</b> · {offsLabel(v.weekly_offs)}
        </div>
      </div>
    </Modal>
  );
};

const ShiftsCard: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const [rows, setRows] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(true);
  const [edit, setEdit] = useState<{ shift: Shift | null } | null>(null);
  const load = () => {
    setLoading(true);
    hrService
      .shifts()
      .then((r) => setRows(Array.isArray(r) ? r : []))
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const remove = async (s: Shift) => {
    if (await run(hrService.removeShift(s.id), "Shift removed")) {
      load();
      onChanged?.();
    }
  };

  return (
    <div className="att-card">
      <div className="att-card-header">
        <span className="att-card-icon"><ClockCircleOutlined /></span>
        <div className="att-card-title">
          Named shifts
          <div className="att-card-sub">Optional — give a person a shift under Employees; everyone else uses the default rules</div>
        </div>
        <button className="att-btn sm primary" onClick={() => setEdit({ shift: null })}>
          <PlusOutlined /> Add
        </button>
      </div>
      <div className="att-card-body">
        {loading && rows.length === 0 ? (
          <div className="att-center"><Spin /></div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<ClockCircleOutlined />} text="No named shifts" sub="Add one if some people work different hours or days." />
        ) : (
          rows.map((s) => (
            <div className={`att-list-row${s.is_active ? "" : " off"}`} key={s.id}>
              <div style={{ minWidth: 0 }}>
                <div className="att-list-title">
                  {s.name}
                  {!s.is_active && <span className="att-mini-tag">off</span>}
                </div>
                <div className="att-list-sub">
                  {s.shift_start}–{s.shift_end} · {s.grace_minutes}m grace · {offsLabel(s.weekly_offs)} · {s.people}{" "}
                  {s.people === 1 ? "person" : "people"}
                </div>
              </div>
              <div className="att-list-side">
                <button className="att-btn sm icon" onClick={() => setEdit({ shift: s })} aria-label="Edit shift">
                  <EditOutlined />
                </button>
                <Popconfirm title={`Remove ${s.name}?`} description={s.people ? "Move its people to another shift first." : undefined} onConfirm={() => remove(s)}>
                  <button className="att-btn sm icon" aria-label="Remove shift">
                    <DeleteOutlined />
                  </button>
                </Popconfirm>
              </div>
            </div>
          ))
        )}
      </div>
      <ShiftModal
        open={!!edit}
        shift={edit?.shift ?? null}
        onClose={() => setEdit(null)}
        onSaved={() => {
          setEdit(null);
          load();
          onChanged?.();
        }}
      />
    </div>
  );
};

// ── Leave types ────────────────────────────────────────────────────────────

interface LeaveType extends LeaveTypePayload {
  id: number;
}

const blankType: LeaveTypePayload = { name: "", code: "", yearly_days: 12, is_paid: true, color: SWATCHES[0], is_active: true };

const LeaveTypeModal: React.FC<{ open: boolean; type: LeaveType | null; onClose: () => void; onSaved: () => void }> = ({ open, type, onClose, onSaved }) => {
  const [v, setV] = useState<LeaveTypePayload>(blankType);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (open) setV(type ? { ...type, code: type.code ?? "" } : blankType);
  }, [open, type]);
  const unlimited = v.yearly_days === null || v.yearly_days === undefined;
  const ok = v.name.trim().length > 0;

  const save = async () => {
    setSaving(true);
    const payload: LeaveTypePayload = {
      ...v,
      name: v.name.trim(),
      code: (v.code || "").trim().toUpperCase() || null,
      yearly_days: unlimited ? null : Number(v.yearly_days),
    };
    const done = await run(hrService.saveLeaveType(type?.id ?? null, payload).then(() => ({ success: true })), "Leave type saved");
    setSaving(false);
    if (done) onSaved();
  };

  return (
    <Modal
      title={type ? `Edit ${type.name}` : "Add a leave type"}
      open={open}
      onCancel={onClose}
      onOk={save}
      okText="Save"
      okButtonProps={{ disabled: !ok, loading: saving }}
      destroyOnHidden
      rootClassName="att-portal"
    >
      <div className="att-form-stack">
        <div className="att-form-grid">
          <div>
            <Label>Name</Label>
            <Input value={v.name} maxLength={60} placeholder="e.g. Casual Leave" onChange={(e) => setV({ ...v, name: e.target.value })} />
          </div>
          <div>
            <Label>Short code</Label>
            <Input value={v.code ?? ""} maxLength={10} placeholder="CL" onChange={(e) => setV({ ...v, code: e.target.value })} />
          </div>
        </div>
        <div>
          <Label hint="New joiners get a share for the months left in the year">Days per year</Label>
          <div className="att-office-pin">
            <InputNumber
              min={0}
              max={365}
              step={0.5}
              value={unlimited ? null : v.yearly_days}
              disabled={unlimited}
              onChange={(n) => setV({ ...v, yearly_days: n == null ? 0 : Number(n) })}
              style={{ width: 140 }}
            />
            <Checkbox checked={unlimited} onChange={(e) => setV({ ...v, yearly_days: e.target.checked ? null : 12 })}>
              No limit
            </Checkbox>
          </div>
        </div>
        <div className="att-switch-row">
          <Switch checked={v.is_paid} onChange={(c) => setV({ ...v, is_paid: c })} />
          <span>{v.is_paid ? "Paid leave" : "Unpaid (loss of pay)"}</span>
        </div>
        <div>
          <Label>Colour</Label>
          <div className="att-swatches">
            {SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                className={`att-swatch${v.color === c ? " on" : ""}`}
                style={{ background: c }}
                onClick={() => setV({ ...v, color: c })}
                aria-label={`Colour ${c}`}
              />
            ))}
          </div>
        </div>
        {type && (
          <div className="att-switch-row">
            <Switch checked={v.is_active !== false} onChange={(c) => setV({ ...v, is_active: c })} />
            <span>Active — people can pick it when asking for leave</span>
          </div>
        )}
      </div>
    </Modal>
  );
};

const LeaveTypesCard: React.FC = () => {
  const [rows, setRows] = useState<LeaveType[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState<{ type: LeaveType | null } | null>(null);
  const load = () => {
    setLoading(true);
    hrService
      .leaveTypes()
      .then((r) => setRows(Array.isArray(r) ? r : []))
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const addCommon = async () => {
    setAdding(true);
    if (await run(hrService.addCommonLeaveTypes(), "Common leave types added")) load();
    setAdding(false);
  };
  const remove = async (t: LeaveType) => {
    if (await run(hrService.removeLeaveType(t.id), "Leave type removed")) load();
  };

  const totalPaid = useMemo(
    () => rows.filter((t) => t.is_active && t.is_paid && t.yearly_days != null).reduce((s, t) => s + Number(t.yearly_days), 0),
    [rows],
  );

  return (
    <div className="att-card">
      <div className="att-card-header">
        <span className="att-card-icon"><WalletOutlined /></span>
        <div className="att-card-title">
          Leave types
          <div className="att-card-sub">
            {rows.length ? `${totalPaid} paid days a year · balances reset every January` : "Without types, leave has no balance"}
          </div>
        </div>
        <button className="att-btn sm" onClick={addCommon} disabled={adding}>
          {adding ? <Spin size="small" /> : <ThunderboltOutlined />} <span className="lbl">Add common</span>
        </button>
        <button className="att-btn sm primary" onClick={() => setEdit({ type: null })}>
          <PlusOutlined /> Add
        </button>
      </div>
      <div className="att-card-body">
        {loading && rows.length === 0 ? (
          <div className="att-center"><Spin /></div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<WalletOutlined />} text="No leave types yet" sub="“Add common” creates Casual 12, Sick 12, Earned 15 and Leave without pay." />
        ) : (
          rows.map((t) => (
            <div className={`att-list-row${t.is_active ? "" : " off"}`} key={t.id}>
              <div style={{ display: "flex", gap: 10, alignItems: "center", minWidth: 0 }}>
                <span className="att-type-dot" style={{ background: t.color || SWATCHES[0] }} />
                <div style={{ minWidth: 0 }}>
                  <div className="att-list-title">
                    {t.name}
                    {t.code && <span className="att-mini-tag">{t.code}</span>}
                    {!t.is_active && <span className="att-mini-tag">off</span>}
                  </div>
                  <div className="att-list-sub">
                    {t.yearly_days == null ? "No limit" : `${t.yearly_days} days a year`} · {t.is_paid ? "paid" : "unpaid"}
                  </div>
                </div>
              </div>
              <div className="att-list-side">
                <button className="att-btn sm icon" onClick={() => setEdit({ type: t })} aria-label="Edit leave type">
                  <EditOutlined />
                </button>
                <Popconfirm title={`Remove ${t.name}?`} description="If it's been used it's switched off instead." onConfirm={() => remove(t)}>
                  <button className="att-btn sm icon" aria-label="Remove leave type">
                    <DeleteOutlined />
                  </button>
                </Popconfirm>
              </div>
            </div>
          ))
        )}
      </div>
      <LeaveTypeModal
        open={!!edit}
        type={edit?.type ?? null}
        onClose={() => setEdit(null)}
        onSaved={() => {
          setEdit(null);
          load();
        }}
      />
    </div>
  );
};

/** Offices, Remote rule, named shifts, leave types and the joining checklist. */
const HrSetupPanels: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => (
  <div className="att-grid-2" style={{ marginTop: 16 }}>
    <div className="att-stack">
      <OfficesCard onChanged={onChanged} />
      <ShiftsCard onChanged={onChanged} />
    </div>
    <div className="att-stack">
      <LeaveTypesCard />
      <HrSettingsCards />
    </div>
  </div>
);

export default HrSetupPanels;
