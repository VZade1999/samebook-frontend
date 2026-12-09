import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Checkbox, Modal, Spin, message } from "antd";
import {
  AppstoreAddOutlined,
  CheckCircleFilled,
  CheckSquareOutlined,
  CloudOutlined,
  DisconnectOutlined,
  FieldTimeOutlined,
  FileTextOutlined,
  FunnelPlotOutlined,
  LinkOutlined,
  MessageOutlined,
  ReloadOutlined,
  RobotOutlined,
  ShoppingCartOutlined,
  BookOutlined,
  SafetyCertificateOutlined,
} from "@ant-design/icons";
import { useDispatch } from "react-redux";
import { useNavigate } from "react-router-dom";
import api from "@/api/axios";
import { StorageService } from "@/storage";
import { useAccess } from "@/permissions/useAccess";
import { refreshAccess } from "@/session/session";
import "../styles/apps.scss";

interface CompanyModule {
  key: string;
  name: string;
  description: string;
  core: boolean;
  plan: string;
  enabled: boolean;
  enabled_at: string | null;
  enabled_by: { id: number; name: string } | null;
  disabled_at: string | null;
}

interface Role {
  id: number;
  name: string;
  company_id?: number;
  is_system?: number;
}

// Presentation per module; unknown modules fall back to a generic look.
interface ModuleLook {
  icon: React.ReactNode;
  color: string;
  bg: string;
  openPath?: string;
  features: string[];
  /** Shown in the connect dialog under "Who should get access now?". */
  accessHint?: string;
  /** Everyone in the company gets it: no roles to pick when connecting. */
  everyone?: boolean;
  /** Shown at the bottom of the connect dialog. */
  afterConnect?: string;
}
const FALLBACK_LOOK: ModuleLook = { icon: <AppstoreAddOutlined />, color: "#4F46E5", bg: "#EEF2FF", features: [] };
const LOOK: Record<string, ModuleLook> = {
  billing: {
    icon: <FileTextOutlined />,
    color: "#4F46E5",
    bg: "#EEF2FF",
    features: ["Quotations & approvals", "GST invoices & payments", "Delivery challans", "Products, stock & customers"],
  },
  attendance: {
    icon: <FieldTimeOutlined />,
    color: "#059669",
    bg: "#ECFDF5",
    openPath: "/app/attendance",
    features: ["Punch in / out with live clock", "Shift rules, grace time & holidays", "Monthly calendar & team view", "Leave requests & approvals"],
    accessHint:
      "Roles that already have attendance permissions get access automatically. Tick any other roles that should be able to use My Attendance.",
    afterConnect:
      "Shift timings, grace minutes, weekly offs and holidays can be adjusted afterwards in Team Attendance → Settings.",
  },
  tasks: {
    icon: <CheckSquareOutlined />,
    color: "#4F46E5",
    bg: "#EEF2FF",
    openPath: "/app/tasks",
    features: ["Epics, goals, tasks & subtasks", "Assign work and follow up", "Calendar & due-date reminders", "Team overview for managers"],
    accessHint:
      "Ticked roles can see their own tasks and create tasks. Give tasks.manage in Roles & Permissions to anyone who should see everyone's work.",
  },
  drive: {
    icon: <CloudOutlined />,
    color: "#0891B2",
    bg: "#ECFEFF",
    openPath: "/app/drive",
    features: ["Nested folders with colours", "Tags & descriptions on every file", "Full version history & restore", "Who changed what, and when"],
    accessHint:
      "Ticked roles can browse, upload and update files (new versions, renames, tags). Nothing can be deleted — every version is kept.",
    afterConnect: "You can fine-tune view / create / update access per role later in Roles & Permissions.",
  },
  crm: {
    icon: <FunnelPlotOutlined />,
    color: "#7C3AED",
    bg: "#F5F3FF",
    openPath: "/app/crm/leads",
    features: [
      "Leads, pipeline board & follow-ups",
      "IndiaMART & website enquiries arrive by themselves",
      "Lead → customer → quotation in one click",
      "Insights: sources, win rate, speed to lead",
    ],
    accessHint:
      "Ticked roles can work on their own and unassigned leads and add leads. Give crm.manage in Roles & Permissions to anyone who should see all leads, assign them and connect lead sources.",
    afterConnect: "Next: open CRM → Lead sources to connect IndiaMART or your website form.",
  },
  purchases: {
    icon: <ShoppingCartOutlined />,
    color: "#1D4ED8",
    bg: "#EFF6FF",
    openPath: "/app/purchase-orders",
    features: [
      "Purchase orders in Indian GST format, with approval",
      "Goods received straight into stock (GRN)",
      "Supplier bills, payments and advances",
      "MSME 45-day and GST-credit reminders",
    ],
    accessHint:
      "Ticked roles can see suppliers and make purchase orders. In Roles & Permissions give \"Approve\" to whoever approves POs, \"Receive\" to the store, and \"Bills\" to accounts.",
    afterConnect: "Next: add your suppliers, then make your first purchase order.",
  },
  accounts: {
    icon: <BookOutlined />,
    color: "#0E7490",
    bg: "#ECFEFF",
    openPath: "/app/ledger",
    features: [
      "Customer & supplier ledgers, recorded from your invoices and bills",
      "Statements as PDF — share on WhatsApp",
      "Opening balances, cash and bank",
      "Cash-limit warnings (Sections 269ST and 40A(3))",
    ],
    accessHint:
      "Ticked roles can see ledgers and statements. In Roles & Permissions give \"Record\" to whoever enters opening balances and payments, and \"Reports\" for profit & loss and GST.",
    afterConnect: "Next: open Accounts → Ledgers and enter your opening balances.",
  },
  ai_agent: {
    icon: <RobotOutlined />,
    color: "#DB2777",
    bg: "#FDF2F8",
    openPath: "/app/ai-agent",
    features: [
      "Answers about sales, dues, stock and documents",
      "Makes quotations, records payments, moves stock",
      "Only what each role allows — Confirm before anything risky",
      "Daily limit, look-up-only mode and a log of every change",
    ],
    accessHint:
      "Ticked roles can open the assistant and talk to it. Give \"Configure AI Assistant\" in Roles & Permissions to anyone who should change its settings or see the team's usage.",
    afterConnect: "Admins can set a daily message limit or switch it to look-up only from the assistant's Settings.",
  },
  connect: {
    icon: <MessageOutlined />,
    color: "#0D9488",
    bg: "#F0FDFA",
    openPath: "/app/chat",
    features: [
      "1-to-1 chats and groups, live",
      "Voice and video calls with screen sharing — one-to-one or the whole group (up to 12)",
      "Files and photos up to 25 MB",
      "Who's online, typing and read ticks",
      "@mentions, replies, reactions and search",
      "Share quotations, invoices, customers and tasks; turn a message into a task",
    ],
    everyone: true,
    accessHint:
      "Everyone in your company gets Chat as soon as it's connected — nothing to pick. Admins can read every chat (staff are told so on the Chat page). Chats never leave your company.",
    afterConnect: "Open Chat and say hello to your team.",
  },
};

const errText = (err: any, fallback: string) => {
  const m = err?.response?.data?.message;
  return Array.isArray(m) ? m.join(", ") : m || fallback;
};

const fmtDate = (v?: string | null) =>
  v ? new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "";

const AppsPage: React.FC = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { can } = useAccess();

  const [modules, setModules] = useState<CompanyModule[]>([]);
  const [loading, setLoading] = useState(true);
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [connecting, setConnecting] = useState<CompanyModule | null>(null);
  const [disconnecting, setDisconnecting] = useState<CompanyModule | null>(null);
  const [grantIds, setGrantIds] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);

  const companyId = useMemo(() => {
    try {
      const raw = new StorageService().getItem(StorageService.STORAGE_KEYS.COMPANY_DETAILS);
      return raw ? Number(JSON.parse(raw)?.id) : null;
    } catch {
      return null;
    }
  }, []);
  const isSuperAdmin = useMemo(() => {
    try {
      const raw = new StorageService().getItem(StorageService.STORAGE_KEYS.USER_DETAILS);
      const r = raw ? JSON.parse(raw)?.role : [];
      return Array.isArray(r) && r.includes("SUPER_ADMIN");
    } catch {
      return false;
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get("/companies/modules");
      setModules(Array.isArray(res?.data?.data) ? res.data.data : []);
    } catch (err) {
      message.error(errText(err, "Unable to load apps"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Roles the owner may give access to while connecting: only roles that
  // belong to this company (the server rejects others), and SUPER_ADMIN only
  // for super admins.
  const openConnect = async (m: CompanyModule) => {
    setConnecting(m);
    setGrantIds([]);
    if (roles === null && can("roles.view")) {
      try {
        const res = await api.get("/roles/all");
        const list: Role[] = Array.isArray(res?.data?.data) ? res.data.data : Array.isArray(res?.data) ? res.data : [];
        setRoles(list);
      } catch {
        setRoles([]);
      }
    }
  };

  const grantable = useMemo(
    () =>
      (roles || []).filter(
        (r) =>
          (r.company_id === undefined || companyId === null || Number(r.company_id) === companyId) &&
          (r.name !== "SUPER_ADMIN" || isSuperAdmin),
      ),
    [roles, companyId, isSuperAdmin],
  );

  const doConnect = async () => {
    if (!connecting) return;
    setBusy(true);
    try {
      const res = await api.post(`/companies/modules/${connecting.key}/connect`, { grant_role_ids: grantIds });
      message.success(res?.data?.message || `${connecting.name} connected`);
      setConnecting(null);
      await refreshAccess(dispatch); // new JWT + live permissions/modules
      await load();
    } catch (err) {
      message.error(errText(err, "Could not connect"));
    } finally {
      setBusy(false);
    }
  };

  const doDisconnect = async () => {
    if (!disconnecting) return;
    setBusy(true);
    try {
      const res = await api.post(`/companies/modules/${disconnecting.key}/disconnect`);
      message.success(res?.data?.message || `${disconnecting.name} disconnected`);
      setDisconnecting(null);
      await refreshAccess(dispatch);
      await load();
    } catch (err) {
      message.error(errText(err, "Could not disconnect"));
    } finally {
      setBusy(false);
    }
  };

  const connectedCount = modules.filter((m) => !m.core && m.enabled).length;
  const addOnCount = modules.filter((m) => !m.core).length;

  return (
    <div className="apps-root">
      <div className="apps-hero">
        <div className="apps-hero-noise" />
        <div className="apps-hero-inner">
          <div>
            <div className="apps-title">
              <div className="apps-title-icon"><AppstoreAddOutlined /></div>
              Apps &amp; Add-ons
            </div>
            <div className="apps-subtitle">
              Billing is included with SameBook. Connect add-ons only when your team needs them.
            </div>
          </div>
          <button className="apps-hero-btn" onClick={load} disabled={loading}>
            <ReloadOutlined spin={loading} /> <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="apps-stats">
        <div className="apps-stat">
          <div className="apps-stat-label">Add-ons connected</div>
          <div className="apps-stat-value">{loading ? "–" : `${connectedCount} / ${addOnCount}`}</div>
        </div>
        <div className="apps-stat">
          <div className="apps-stat-label">Current plan</div>
          <div className="apps-stat-value small"><SafetyCertificateOutlined /> Free</div>
        </div>
      </div>

      <div className="apps-body">
        {loading && !modules.length ? (
          <div className="apps-loading"><Spin /></div>
        ) : (
          <div className="apps-grid">
            {modules.map((m) => {
              const look = LOOK[m.key] || FALLBACK_LOOK;
              return (
                <div key={m.key} className={`apps-card${m.enabled ? " is-on" : ""}`} style={{ ["--app-color" as any]: look.color }}>
                  <div className="apps-card-head">
                    <div className="apps-card-icon" style={{ background: look.bg, color: look.color }}>{look.icon}</div>
                    <div className="apps-card-titles">
                      <div className="apps-card-name">{m.name}</div>
                      <div className="apps-card-badges">
                        {m.core ? (
                          <span className="apps-badge included">Included</span>
                        ) : (
                          <span className="apps-badge free">Free</span>
                        )}
                        <span className={`apps-badge ${m.enabled ? "on" : "off"}`}>
                          <span className="dot" /> {m.core ? "Always on" : m.enabled ? "Connected" : "Not connected"}
                        </span>
                      </div>
                    </div>
                  </div>

                  <p className="apps-card-desc">{m.description}</p>
                  {look.features.length > 0 && (
                    <ul className="apps-card-features">
                      {look.features.map((f) => (
                        <li key={f}><CheckCircleFilled /> {f}</li>
                      ))}
                    </ul>
                  )}

                  <div className="apps-card-foot">
                    <div className="apps-card-meta">
                      {!m.core && m.enabled && m.enabled_at && (
                        <>Connected {fmtDate(m.enabled_at)}{m.enabled_by ? ` by ${m.enabled_by.name}` : ""}</>
                      )}
                      {!m.core && !m.enabled && m.disabled_at && <>Disconnected {fmtDate(m.disabled_at)} · data kept</>}
                    </div>
                    {!m.core && (
                      <div className="apps-card-actions">
                        {m.enabled ? (
                          <>
                            {look.openPath && (
                              <button className="apps-btn ghost" onClick={() => navigate(look.openPath!)}>Open</button>
                            )}
                            <button className="apps-btn danger" onClick={() => setDisconnecting(m)}>
                              <DisconnectOutlined /> Disconnect
                            </button>
                          </>
                        ) : (
                          <button className="apps-btn primary" onClick={() => openConnect(m)}>
                            <LinkOutlined /> Connect
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Modal
        open={!!connecting}
        title={connecting ? `Connect ${connecting.name}` : ""}
        onCancel={() => !busy && setConnecting(null)}
        onOk={doConnect}
        okText="Connect"
        okButtonProps={{ loading: busy }}
        cancelButtonProps={{ disabled: busy }}
        destroyOnHidden
      >
        {connecting && (
          <div className="apps-modal">
            <p>
              {connecting.description} It's <b>free</b>, and you can disconnect it at any time. Your data is
              kept.
            </p>
            <div className="apps-modal-label">Who should get access now?</div>
            <p className="apps-modal-hint">
              {(LOOK[connecting.key] || FALLBACK_LOOK).accessHint ||
                "Roles that already have this add-on's permissions get access automatically. Tick any other roles that should be able to use it."}
            </p>
            {(LOOK[connecting.key] || FALLBACK_LOOK).everyone ? null : roles === null && can("roles.view") ? (
              <Spin size="small" />
            ) : grantable.length ? (
              <Checkbox.Group
                className="apps-role-list"
                value={grantIds}
                onChange={(v) => setGrantIds(v as number[])}
                options={grantable.map((r) => ({ label: r.name, value: r.id }))}
              />
            ) : (
              <p className="apps-modal-hint">You can give roles access later from Roles &amp; Permissions.</p>
            )}
            {(LOOK[connecting.key] || FALLBACK_LOOK).afterConnect && (
              <p className="apps-modal-hint" style={{ marginTop: 12 }}>
                {(LOOK[connecting.key] || FALLBACK_LOOK).afterConnect}
              </p>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={!!disconnecting}
        title={disconnecting ? `Disconnect ${disconnecting.name}?` : ""}
        onCancel={() => !busy && setDisconnecting(null)}
        onOk={doDisconnect}
        okText="Disconnect"
        okButtonProps={{ danger: true, loading: busy }}
        cancelButtonProps={{ disabled: busy }}
        destroyOnHidden
      >
        <div className="apps-modal">
          <p>Everyone in your company loses access to {disconnecting?.name} immediately.</p>
          <p>
            <b>No data is deleted.</b> Attendance records, settings, holidays and leave requests are kept and come
            back when you connect again.
          </p>
        </div>
      </Modal>
    </div>
  );
};

export default AppsPage;
