import React, { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { Checkbox, Form, Input, Popconfirm, Spin, message } from "antd";
import {
  BellOutlined,
  DesktopOutlined,
  KeyOutlined,
  LaptopOutlined,
  LogoutOutlined,
  MailOutlined,
  SafetyCertificateOutlined,
} from "@ant-design/icons";
import { Card } from "@/modules/dashboard/components/Bits";
import { useModules } from "@/session/useModules";
import { usePushOnHere } from "@/modules/connect/push";
import { type ProfileSession, profileError, profileService } from "../redux/profileService";
import { type Me, ago, fmtDate, passwordStrength } from "../profileFields";

const PushModal = lazy(() => import("@/modules/connect/PushModal"));

const PasswordCard: React.FC<{ onChanged: () => void }> = ({ onChanged }) => {
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const pw: string = Form.useWatch("new_password", form) || "";
  const strength = passwordStrength(pw);

  const submit = async (v: any) => {
    setBusy(true);
    try {
      const r = await profileService.changePassword({
        current_password: v.current_password,
        new_password: v.new_password,
        sign_out_others: v.sign_out_others !== false,
      });
      message.success(r.message || "Password changed");
      form.resetFields();
      onChanged();
    } catch (e) {
      const text = profileError(e);
      if (/current password/i.test(text)) form.setFields([{ name: "current_password", errors: [text] }]);
      else message.error(text);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card icon={<KeyOutlined />} tint="var(--db-s7)" title="Change password" sub="You'll stay signed in here">
      <Form form={form} layout="vertical" requiredMark={false} className="mp-form" onFinish={submit} initialValues={{ sign_out_others: true }}>
        <Form.Item name="current_password" label="Current password" rules={[{ required: true, message: "Type your current password" }]}>
          <Input.Password autoComplete="current-password" />
        </Form.Item>
        <Form.Item
          name="new_password"
          label="New password"
          rules={[
            { required: true, message: "Choose a new password" },
            { validator: (_r, v) => (!v || !passwordStrength(v).problem ? Promise.resolve() : Promise.reject(new Error(passwordStrength(v).problem!))) },
            ({ getFieldValue }) => ({
              validator: (_r, v) =>
                v && v === getFieldValue("current_password") ? Promise.reject(new Error("Pick something different from the current one")) : Promise.resolve(),
            }),
          ]}
          extra={
            <div className="mp-strength" data-score={pw ? strength.score : -1}>
              <span className="mp-strength-bar" aria-hidden>
                {[0, 1, 2, 3].map((i) => (
                  <i key={i} className={pw && i < Math.max(1, strength.score) ? "on" : ""} />
                ))}
              </span>
              <span>{pw ? strength.label : "8+ characters, letters and numbers"}</span>
            </div>
          }
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Form.Item
          name="confirm"
          label="Type the new password again"
          dependencies={["new_password"]}
          rules={[
            { required: true, message: "Type it again to be sure" },
            ({ getFieldValue }) => ({
              validator: (_r, v) => (!v || v === getFieldValue("new_password") ? Promise.resolve() : Promise.reject(new Error("The two don't match"))),
            }),
          ]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Form.Item name="sign_out_others" valuePropName="checked" className="mp-check">
          <Checkbox>Also log out my other phones and computers</Checkbox>
        </Form.Item>
        <div className="mp-form-foot">
          <button type="submit" className="mp-btn primary" disabled={busy}>
            <KeyOutlined /> {busy ? "Changing…" : "Change password"}
          </button>
        </div>
      </Form>
    </Card>
  );
};

const DevicesCard: React.FC<{ reloadKey: number; onCount: (n: number) => void }> = ({ reloadKey, onCount }) => {
  const [rows, setRows] = useState<ProfileSession[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<number | "all" | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    profileService
      .sessions()
      .then((d) => {
        setRows(d?.sessions ?? []);
        onCount((d?.sessions ?? []).length);
      })
      .catch(() => setFailed(true));
  }, [onCount]);

  useEffect(load, [load, reloadKey]);

  const end = async (id: number | "all") => {
    setBusy(id);
    try {
      const r = id === "all" ? await profileService.endOtherSessions() : await profileService.endSession(id);
      message.success(r.message);
      load();
    } catch (e) {
      message.error(profileError(e));
    } finally {
      setBusy(null);
    }
  };

  const others = (rows || []).filter((r) => !r.current);
  return (
    <Card
      icon={<LaptopOutlined />}
      tint="var(--db-s1)"
      title="Where you're signed in"
      sub={rows ? `${rows.length} device${rows.length === 1 ? "" : "s"} signed in now` : "Loading…"}
      failed={failed}
      onRetry={load}
      extra={
        others.length > 0 && (
          <Popconfirm
            title="Log out everywhere else?"
            description={`${others.length} other device${others.length === 1 ? "" : "s"} will be asked to sign in again.`}
            okText="Log them out"
            onConfirm={() => end("all")}
          >
            <button type="button" className="mp-btn soft danger" disabled={busy !== null}>
              <LogoutOutlined /> Log out others
            </button>
          </Popconfirm>
        )
      }
    >
      {!rows ? (
        <div className="mp-center"><Spin /></div>
      ) : (
        <ul className="mp-devices">
          {rows.map((r) => (
            <li key={r.id} className={r.current ? "current" : ""}>
              <span className="mp-device-icon">{r.current ? <DesktopOutlined /> : <LaptopOutlined />}</span>
              <span className="mp-device-text">
                <b>{r.current ? "This device" : `Other device ${others.indexOf(r) + 1}`}</b>
                <span>
                  {r.current ? "Using it now" : `Last active ${ago(r.last_active)}`} · signed in till {fmtDate(r.expires_at)}
                </span>
              </span>
              {r.current ? (
                <span className="mp-pill good">You're here</span>
              ) : (
                <Popconfirm title="Log this device out?" okText="Log out" onConfirm={() => end(r.id)}>
                  <button type="button" className="mp-btn ghost small" disabled={busy !== null}>
                    {busy === r.id ? "…" : "Log out"}
                  </button>
                </Popconfirm>
              )}
            </li>
          ))}
          {rows.length === 0 && <li className="mp-muted">No active sign-ins found.</li>}
        </ul>
      )}
      <p className="mp-note">
        A device stays signed in until 7 days pass without use. Don't recognise one? Log it out and change your password — it stops working within 15 minutes.
      </p>
    </Card>
  );
};

/** Password, signed-in devices, phone notifications and account facts. */
const SecurityTab: React.FC<{ me: Me; onDevices: (n: number) => void }> = ({ me, onDevices }) => {
  const { hasModule } = useModules();
  const pushOn = usePushOnHere();
  const [pushOpen, setPushOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  return (
    <div className="db-row">
      <div className="db-cell" style={{ gridColumn: "span 6" }}>
        <PasswordCard onChanged={() => setReloadKey((k) => k + 1)} />
      </div>
      <div className="db-cell mp-stack" style={{ gridColumn: "span 6" }}>
        <DevicesCard reloadKey={reloadKey} onCount={onDevices} />
        <Card icon={<SafetyCertificateOutlined />} tint="var(--db-s3)" title="Your account" sub="Ask your Admin to change your login email">
          <dl className="mp-fields two">
            <div className="full">
              <dt><MailOutlined /> Login email</dt>
              <dd>{me.email || "—"}</dd>
            </div>
            <div>
              <dt>Last login</dt>
              <dd>{me.last_login ? `${fmtDate(me.last_login)} · ${ago(me.last_login)}` : "—"}</dd>
            </div>
            <div>
              <dt>Member since</dt>
              <dd>{fmtDate(me.created_at) || "—"}</dd>
            </div>
          </dl>
        </Card>
        {hasModule("connect") && (
          <Card
            icon={<BellOutlined />}
            tint="var(--db-s2)"
            title="Phone notifications"
            sub={pushOn ? "On for this browser — chats, calls and meetings reach you even when SameBook is closed" : "Off for this browser"}
            extra={
              <button type="button" className="mp-btn soft" onClick={() => setPushOpen(true)}>
                {pushOn ? "Manage" : "Turn on"}
              </button>
            }
          >
            <span className={`mp-pill ${pushOn ? "good" : ""}`}>{pushOn ? "On here" : "Off here"}</span>
          </Card>
        )}
      </div>
      {pushOpen && (
        <Suspense fallback={null}>
          <PushModal open={pushOpen} onClose={() => setPushOpen(false)} />
        </Suspense>
      )}
    </div>
  );
};

export default SecurityTab;
