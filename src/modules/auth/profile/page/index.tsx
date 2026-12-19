import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal, Popconfirm, Spin, message } from "antd";
import {
  AuditOutlined,
  BankOutlined,
  CameraOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  FieldTimeOutlined,
  HeartOutlined,
  IdcardOutlined,
  LaptopOutlined,
  LockOutlined,
  PhoneOutlined,
  SafetyOutlined,
  UserOutlined,
  WalletOutlined,
} from "@ant-design/icons";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate, useSearchParams } from "react-router-dom";
import { StatTile } from "@/modules/dashboard/components/Bits";
import "@/modules/dashboard/styles/dashboard.scss";
import "../profile.scss";
import { initialsOf, standingLabel, useStanding } from "@/permissions/standing";
import { useAccess } from "@/permissions/useAccess";
import { useModules } from "@/session/useModules";
import { attendanceService } from "@/modules/attendance/services/attendanceService";
import { hrService } from "@/modules/attendance/services/hrService";
import { getProfile, updateProfile } from "../redux/profileActions";
import { profileService } from "../redux/profileService";
import DetailSection, { type SectionDef } from "../components/DetailSection";
import OverviewTab, { type LeaveRow } from "../components/OverviewTab";
import SecurityTab from "../components/SecurityTab";
import {
  ACCOUNT_TYPES,
  BLOOD,
  GENDERS,
  MARITAL,
  type Me,
  PAY_MODES,
  RULES,
  type Step,
  type TabKey,
  ago,
  fmtDate,
  fullName,
  maskAadhaar,
  maskAccount,
  maskPan,
  shrinkPhoto,
  stepsFor,
  syncHeader,
} from "../profileFields";

const TABS: { key: TabKey; label: string; short: string; icon: React.ReactNode }[] = [
  { key: "overview", label: "Overview", short: "Overview", icon: <UserOutlined /> },
  { key: "personal", label: "Personal", short: "Personal", icon: <IdcardOutlined /> },
  { key: "bank", label: "Bank & salary", short: "Bank", icon: <BankOutlined /> },
  { key: "security", label: "Password & devices", short: "Security", icon: <LockOutlined /> },
];

const SECTIONS: Record<string, SectionDef> = {
  about: {
    key: "about",
    title: "About you",
    sub: "Your name as it should appear on documents",
    icon: <UserOutlined />,
    tint: "var(--db-s1)",
    fields: [
      { key: "first_name", label: "First name", required: true, rules: [RULES.max(100)] },
      { key: "last_name", label: "Last name", rules: [RULES.max(100)] },
      { key: "date_of_birth", label: "Date of birth", kind: "date" },
      { key: "gender", label: "Gender", kind: "select", options: GENDERS },
      { key: "marital_status", label: "Marital status", kind: "select", options: MARITAL },
      { key: "blood_group", label: "Blood group", kind: "select", options: BLOOD },
    ],
  },
  contact: {
    key: "contact",
    title: "Contact & IDs",
    sub: "Numbers are hidden until you press the eye",
    icon: <PhoneOutlined />,
    tint: "var(--db-s3)",
    fields: [
      { key: "phone", label: "Phone", rules: [RULES.phone], placeholder: "98765 43210", inputMode: "tel" },
      { key: "emergency_contact", label: "Emergency contact", rules: [RULES.max(50)], placeholder: "Name – phone", help: "Who should we call if something happens to you?" },
      { key: "permanent_address", label: "Permanent address", kind: "textarea", full: true, placeholder: "House, street, city, PIN" },
      { key: "aadhar_no", label: "Aadhaar number", rules: [RULES.aadhaar], mask: maskAadhaar, placeholder: "1234 5678 9012", inputMode: "numeric" },
      { key: "pan_no", label: "PAN", rules: [RULES.pan], mask: maskPan, upper: true, placeholder: "ABCDE1234F" },
    ],
  },
  bank: {
    key: "bank",
    title: "Salary account",
    sub: "Where your company pays your salary",
    icon: <BankOutlined />,
    tint: "var(--db-s4)",
    fields: [
      { key: "account_number", label: "Account number", rules: [RULES.account], mask: maskAccount, confirm: true, inputMode: "numeric" },
      { key: "ifsc_code", label: "IFSC code", rules: [RULES.ifsc], upper: true, placeholder: "SBIN0001234", help: "Printed on your cheque book or passbook" },
      { key: "bank_name", label: "Bank name", rules: [RULES.max(150)], placeholder: "State Bank of India" },
      { key: "branch_name", label: "Branch", rules: [RULES.max(150)] },
      { key: "account_type", label: "Account type", kind: "select", options: ACCOUNT_TYPES },
      { key: "micr_code", label: "MICR code", rules: [RULES.micr], placeholder: "9 digits", inputMode: "numeric" },
      { key: "salary_payment_mode", label: "Salary paid by", kind: "select", options: PAY_MODES },
    ],
  },
};

const isTab = (v: string | null): v is TabKey => !!v && TABS.some((t) => t.key === v);

const Profile = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab: TabKey = isTab(params.get("tab")) ? (params.get("tab") as TabKey) : "overview";
  const setTab = useCallback(
    (t: TabKey) => {
      const next = new URLSearchParams(params);
      if (t === "overview") next.delete("tab");
      else next.set("tab", t);
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  const profileState = useSelector((s: any) => s.profile);
  const me: Me | null = profileState?.data ?? null;
  const saving: boolean = !!profileState?.saving;
  const standing = useStanding();
  const { can } = useAccess();
  const { hasModule } = useModules();
  const attendanceOn = hasModule("attendance") && can("attendance.view");

  const [editing, setEditing] = useState<string | null>(null);
  const [photo, setPhoto] = useState<{ url: string; busy: boolean } | null>(null);
  const [leave, setLeave] = useState<{ year: number; rows: LeaveRow[]; colors: Record<number, string | null> } | null>(null);
  const [today, setToday] = useState<any | undefined>(undefined);
  const [waiting, setWaiting] = useState<number | null>(null);
  const [devices, setDevices] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    dispatch(getProfile() as any);
  }, [dispatch]);

  useEffect(() => {
    if (me) syncHeader(me);
  }, [me]);

  // Extras for tiles and the Overview — each one is optional.
  useEffect(() => {
    profileService
      .sessions()
      .then((d) => setDevices(d?.sessions?.length ?? 0))
      .catch(() => setDevices(null));
    if (!attendanceOn) return;
    hrService
      .balance()
      .then((d: any) => {
        const colors: Record<number, string | null> = {};
        (d?.types ?? []).forEach((t: any) => (colors[Number(t.id)] = t.color ?? null));
        setLeave({ year: d?.year ?? new Date().getFullYear(), rows: d?.balances ?? [], colors });
      })
      .catch(() => setLeave(null));
    attendanceService
      .getToday()
      .then((r: any) => setToday(r?.data?.data ?? null))
      .catch(() => setToday(undefined));
    hrService
      .approvals()
      .then((d: any) => setWaiting(d?.scope?.can_approve ? Number(d?.counts?.total ?? 0) : null))
      .catch(() => setWaiting(null));
  }, [attendanceOn]);

  const save = useCallback(
    async (changes: Record<string, string | null>): Promise<boolean> => {
      const res: any = await dispatch(updateProfile(changes) as any);
      if (res.meta?.requestStatus === "fulfilled") {
        message.success("Saved");
        return true;
      }
      message.error({ content: res.payload?.message || "Couldn't save — please try again", duration: 6 });
      return false;
    },
    [dispatch],
  );

  const steps = useMemo(() => (me ? stepsFor(me) : []), [me]);
  const doneCount = steps.filter((s) => s.done).length;
  const pct = steps.length ? Math.round((doneCount / steps.length) * 100) : 0;
  const firstMissing = steps.find((s) => !s.done);

  const goStep = (s: Step) => {
    if (s.section === "photo") {
      fileRef.current?.click();
      return;
    }
    setTab(s.tab);
    setEditing(s.section);
    window.setTimeout(() => document.getElementById(`mp-sec-${s.section}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
  };

  // ── Photo ──
  const pickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) {
      message.error("Please pick a JPG, PNG or WEBP photo");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      message.error("That photo is over 15 MB — please pick a smaller one");
      return;
    }
    try {
      setPhoto({ url: await shrinkPhoto(file), busy: false });
    } catch (err: any) {
      message.error(err?.message || "Couldn't read that photo");
    }
  };
  const acceptPhoto = async () => {
    if (!photo) return;
    setPhoto({ ...photo, busy: true });
    const ok = await save({ avatar: photo.url } as any);
    if (ok) setPhoto(null);
    else setPhoto({ ...photo, busy: false });
  };
  const removePhoto = () => save({ avatar: null } as any);

  if (!me) {
    return (
      <div className="db-root mp-root">
        {profileState?.loading || !profileState?.error ? (
          <>
            <div className="db-hero skeleton" />
            <div className="mp-center tall"><Spin size="large" /></div>
          </>
        ) : (
          <div className="db-banner-error">
            Couldn't load your profile. <button onClick={() => dispatch(getProfile() as any)}>Try again</button>
          </div>
        )}
      </div>
    );
  }

  const name = fullName(me) || me.email || "You";
  const w = me.work;
  const roleText = standingLabel(standing);
  const jobLine = [w?.designation, w?.department].filter(Boolean).join(" · ");
  const sinceDate = w?.employee?.joining_date || me.created_at;

  const todayTile = (() => {
    if (today === undefined) return { value: "—", sub: "Couldn't check" };
    if (!today?.punch_in) return { value: "Not in", sub: "You haven't punched in today" };
    const t = new Date(today.punch_in).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
    if (!today.punch_out) return { value: `In ${t}`, sub: "Working now" };
    const out = new Date(today.punch_out).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
    return { value: "Done", sub: `${t} – ${out}` };
  })();
  const leaveLeft = leave?.rows.reduce((sum, r) => sum + (r.is_paid && r.available !== null ? r.available : 0), 0) ?? 0;

  return (
    <div className="db-root mp-root">
      {/* ── Hero ── */}
      <div className="db-hero">
        <div className="db-hero-orb a" />
        <div className="db-hero-orb b" />
        <div className="db-hero-grid" />
        <div className="db-hero-inner">
          <div className="db-hero-left">
            <div className="db-hero-eyebrow">
              My profile
              {w?.company && <span className="db-hero-company">{w.company}</span>}
            </div>
            <div className="mp-id">
              <div className="mp-photo">
                <button type="button" className="mp-photo-btn" onClick={() => fileRef.current?.click()} aria-label={me.avatar ? "Change photo" : "Add a photo"}>
                  {me.avatar ? <img src={me.avatar} alt="" /> : <span className="mp-initials">{initialsOf(name)}</span>}
                  <span className="mp-photo-cam">
                    <CameraOutlined />
                  </span>
                </button>
                {me.avatar && (
                  <Popconfirm title="Remove your photo?" okText="Remove" onConfirm={removePhoto}>
                    <button type="button" className="mp-photo-remove" aria-label="Remove photo">
                      <DeleteOutlined />
                    </button>
                  </Popconfirm>
                )}
                <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={pickPhoto} />
              </div>
              <div className="mp-id-text">
                <div className="db-hero-title mp-name">{name}</div>
                <div className="db-hero-sub">{jobLine || me.email}</div>
                <div className="mp-chips">
                  <span className="mp-chip">{roleText}</span>
                  {w?.employee?.employee_code && <span className="mp-chip mono">{w.employee.employee_code}</span>}
                  {w?.manager && <span className="mp-chip">Reports to {w.manager.name}</span>}
                </div>
              </div>
            </div>
          </div>
          <div className="db-hero-right">
            <div className="db-hero-meter">
              <div className="db-hero-meter-top">
                <span className="db-hero-meter-label">Profile filled</span>
                <b>{pct}%</b>
              </div>
              <div className="db-hero-track" role="img" aria-label={`${doneCount} of ${steps.length} profile items filled`}>
                <span style={{ width: `${pct}%` }} />
              </div>
              <div className="db-hero-meter-foot">
                <span>{doneCount} of {steps.length} done</span>
                <span>{firstMissing ? `Next: ${firstMissing.label}` : "All set"}</span>
              </div>
            </div>
            <div className="db-hero-stats">
              <div className="db-hero-stat">
                <b>{fmtDate(sinceDate) || "—"}</b>
                <span>{w?.employee?.joining_date ? "Joined" : "Member since"}</span>
              </div>
              <div className="db-hero-stat">
                <b>{me.last_login ? ago(me.last_login) : "—"}</b>
                <span>Last login</span>
              </div>
            </div>
            <div className="db-hero-btns">
              <button type="button" className="db-btn glass" onClick={() => setTab("security")}>
                <LockOutlined /> Password
              </button>
              <button type="button" className="db-btn white" onClick={() => (firstMissing ? goStep(firstMissing) : (setTab("personal"), setEditing("about")))}>
                <EditOutlined /> {firstMissing ? "Finish profile" : "Edit details"}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ── Tiles ── */}
      <div className="db-tiles mp-tiles">
        <StatTile
          index={0}
          icon={<CheckCircleOutlined />}
          label="Profile filled"
          value={`${pct}%`}
          tint="var(--db-s3)"
          sub={firstMissing ? `${steps.length - doneCount} left · next: ${firstMissing.label}` : "Nothing missing"}
          onClick={firstMissing ? () => goStep(firstMissing) : undefined}
        />
        {attendanceOn && (
          <StatTile index={1} icon={<FieldTimeOutlined />} label="Today" value={todayTile.value} tint="var(--db-s1)" sub={todayTile.sub} onClick={() => navigate("/app/attendance")} />
        )}
        {attendanceOn && leave && leave.rows.length > 0 && (
          <StatTile
            index={2}
            icon={<WalletOutlined />}
            label="Paid leave left"
            value={`${Number.isInteger(leaveLeft) ? leaveLeft : leaveLeft.toFixed(1)} days`}
            tint="var(--db-s4)"
            sub={`${leave.rows.length} kind${leave.rows.length === 1 ? "" : "s"} of leave · ${leave.year}`}
            onClick={() => navigate("/app/attendance")}
          />
        )}
        {waiting !== null && (
          <StatTile index={3} icon={<AuditOutlined />} label="Waiting for you" value={String(waiting)} tint="var(--db-s2)" sub={waiting ? "leave, fixes or Remote days" : "Nothing to approve"} onClick={() => navigate("/app/attendance/approvals")} />
        )}
        <StatTile
          index={4}
          icon={<LaptopOutlined />}
          label="Signed in on"
          value={devices === null ? "—" : `${devices} device${devices === 1 ? "" : "s"}`}
          tint="var(--db-s7)"
          sub="See or log out devices"
          onClick={() => setTab("security")}
        />
      </div>

      {/* ── Tabs ── */}
      <div className="db-filter mp-tabs" role="tablist" aria-label="Profile sections">
        <div className="db-presets">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              className={`db-preset${tab === t.key ? " active" : ""}`}
              onClick={() => {
                setTab(t.key);
                setEditing(null);
              }}
            >
              <span className="mp-tab-icon">{t.icon}</span>
              <span className="mp-tab-label">{t.label}</span>
              <span className="mp-tab-short">{t.short}</span>
            </button>
          ))}
        </div>
        <span className="mp-tabs-hint">
          <SafetyOutlined /> Only you and your company's HR/Admin use these details
        </span>
      </div>

      <div className="db-main" role="tabpanel">
        {tab === "overview" && (
          <OverviewTab
            me={me}
            steps={steps}
            onStep={goStep}
            onTab={setTab}
            leave={attendanceOn ? leave : null}
            links={{ attendance: attendanceOn, approvals: waiting, tasks: hasModule("tasks") && can("tasks.view") }}
          />
        )}

        {tab === "personal" && (
          <div className="db-row">
            {(["about", "contact"] as const).map((k) => (
              <div key={k} id={`mp-sec-${k}`} className="db-cell" style={{ gridColumn: "span 6" }}>
                <DetailSection
                  def={
                    k === "contact"
                      ? { ...SECTIONS.contact, locked: [{ label: "Login email", value: me.email || "—", hint: "Ask your Admin to change it" }] }
                      : SECTIONS.about
                  }
                  me={me}
                  editing={editing === k}
                  onEdit={(open) => setEditing(open ? k : null)}
                  onSave={save}
                  saving={saving}
                />
              </div>
            ))}
          </div>
        )}

        {tab === "bank" && (
          <div className="db-row">
            <div id="mp-sec-bank" className="db-cell" style={{ gridColumn: "span 7" }}>
              <DetailSection def={SECTIONS.bank} me={me} editing={editing === "bank"} onEdit={(open) => setEditing(open ? "bank" : null)} onSave={save} saving={saving} />
            </div>
            <div className="db-cell" style={{ gridColumn: "span 5" }}>
              <section className="db-card mp-tip">
                <div className="db-card-body">
                  <h4>
                    <HeartOutlined /> Before you save
                  </h4>
                  <ul>
                    <li>Use an account in <b>your own name</b> — salary to someone else's account can bounce.</li>
                    <li>The <b>IFSC</b> is 11 characters and the 5th is always a zero, like SBIN<b>0</b>001234.</li>
                    <li>You'll be asked to type a new account number twice, so a typo can't send money to the wrong place.</li>
                    <li>Numbers stay hidden on screen until you press the eye, so it's safe to open this in a meeting.</li>
                  </ul>
                </div>
              </section>
            </div>
          </div>
        )}

        {tab === "security" && <SecurityTab me={me} onDevices={setDevices} />}
      </div>

      <Modal
        open={!!photo}
        title="Your new photo"
        onCancel={() => setPhoto(null)}
        destroyOnHidden
        footer={null}
        width={360}
        rootClassName="mp-portal"
      >
        {photo && (
          <div className="mp-photo-preview">
            <img src={photo.url} alt="Preview" />
            <p>We cut it to a square from the middle and made it small so pages load fast.</p>
            <div className="mp-form-foot center">
              <button type="button" className="mp-btn primary" disabled={photo.busy} onClick={acceptPhoto}>
                {photo.busy ? "Saving…" : "Use this photo"}
              </button>
              <button type="button" className="mp-btn ghost" disabled={photo.busy} onClick={() => fileRef.current?.click()}>
                Pick another
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default Profile;
