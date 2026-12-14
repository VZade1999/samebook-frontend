import React, { useEffect, useState } from "react";
import { Input, Modal, Spin } from "antd";
import { AimOutlined, EnvironmentOutlined, HomeOutlined, LoginOutlined, StopOutlined } from "@ant-design/icons";
import { formatDistance } from "../utils/geo";

export interface LocationCheck {
  mode: "OFFICE" | "REMOTE" | null;
  office_name: string | null;
  distance_m: number | null;
  located: boolean;
  policy: "ALLOW" | "APPROVAL" | "BLOCK";
  allowed: boolean;
  needs_approval: boolean;
  message: string;
}

interface Props {
  open: boolean;
  check: LocationCheck | null;
  /** Why the browser gave no location. */
  geoError: string | null;
  accuracy?: number | null;
  busy: boolean;
  retrying: boolean;
  onRetry: () => void;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}

/** Shown when a punch-in is away from every office: confirm Remote, or see why it's blocked. */
const RemotePunchModal: React.FC<Props> = ({ open, check, geoError, accuracy, busy, retrying, onRetry, onConfirm, onClose }) => {
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (open) setReason("");
  }, [open]);

  const blocked = !!check && !check.allowed;
  const located = !!check?.located;
  const where = located
    ? `You're ${formatDistance(check?.distance_m)} from ${check?.office_name}`
    : geoError || "We couldn't get your location";

  return (
    <Modal open={open} onCancel={onClose} footer={null} rootClassName="att-portal" width={460} centered destroyOnHidden>
      <div className="att-remote">
        <div className={`att-remote-icon${blocked ? " blocked" : ""}`}>{blocked ? <StopOutlined /> : <HomeOutlined />}</div>
        <div className="att-remote-title">{blocked ? "You can't punch in from here" : "You're not at the office"}</div>
        <div className="att-remote-where">
          <EnvironmentOutlined /> {where}
          {located && accuracy ? <span className="acc"> · accurate to about {formatDistance(accuracy)}</span> : null}
        </div>

        {!located && (
          <div className="att-note warn">
            Without your location you can only punch in as Remote. On a laptop, location comes from Wi-Fi and can be off —
            a phone is more accurate.
          </div>
        )}

        {blocked ? (
          <div className="att-note warn">
            Your company doesn't allow punching in away from the office. Punch in when you reach the office, or ask your
            Admin if you should be allowed to work remotely.
          </div>
        ) : (
          <>
            <div className="att-note info">
              {check?.needs_approval
                ? "Your manager will be asked to approve this Remote day. It shows as waiting until they do."
                : "You'll be marked Remote for today."}
            </div>
            <div className="att-remote-label">Why are you working away from the office?</div>
            <Input.TextArea
              rows={2}
              maxLength={255}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Client visit at Baner, working from home today"
            />
          </>
        )}

        <div className="att-remote-actions">
          <button className="att-btn" onClick={onRetry} disabled={busy || retrying}>
            <AimOutlined spin={retrying} /> Check my location again
          </button>
          {!blocked && (
            <button className="att-btn primary" onClick={() => onConfirm(reason.trim())} disabled={busy || retrying}>
              {busy ? <Spin size="small" /> : <LoginOutlined />} Punch in as Remote
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
};

export default RemotePunchModal;
