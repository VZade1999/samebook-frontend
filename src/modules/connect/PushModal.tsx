import React, { useCallback, useEffect, useState } from "react";
import { Modal, message as toast } from "antd";
import { BellFilled, DeleteOutlined, MobileOutlined, CheckCircleFilled, ExportOutlined, PlusSquareOutlined } from "@ant-design/icons";
import { type PushStatus, apiError, pushApi } from "./api";
import { pushSupport, turnOffPush, turnOnPush, usePushOnHere } from "./push";
import "./chat.scss";

const isAndroid = () => /Android/i.test(navigator.userAgent);
const installed = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as any).standalone === true;

/** Turn phone notifications on or off for this phone / computer, send a test, see my devices. */
const PushModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const on = usePushOnHere();
  const support = pushSupport();
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const blocked = typeof Notification !== "undefined" && Notification.permission === "denied";

  const load = useCallback(() => {
    pushApi
      .status()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);
  useEffect(() => {
    if (open) load();
  }, [open, load, on]);

  const run = async (what: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(what);
    try {
      await fn();
      if (done) toast.success(done);
      load();
    } catch (e: any) {
      toast.error(apiError(e, e?.message || "That didn't work"));
    } finally {
      setBusy(null);
    }
  };

  const serverOff = status && !status.enabled;

  return (
    <Modal open={open} onCancel={onClose} footer={null} width={480} title={null} rootClassName="cx-portal cx-modal" centered destroyOnHidden>
      <div className="cx-modal-head">
        <span className="cx-modal-icon">
          <BellFilled />
        </span>
        <div>
          <h2>Notifications</h2>
          <p>New messages, calls and meeting reminders, even when SameBook is closed.</p>
        </div>
      </div>

      <div className="np-body">
        {support === "install-first" ? (
          <div className="np-steps">
            <b>On iPhone and iPad, add SameBook to your home screen first:</b>
            <ol>
              <li>
                Tap <ExportOutlined /> <b>Share</b> at the bottom of Safari.
              </li>
              <li>
                Tap <PlusSquareOutlined /> <b>Add to Home Screen</b>, then <b>Add</b>.
              </li>
              <li>Open SameBook from the new icon, sign in, and turn notifications on there.</li>
            </ol>
            <small>Needs iOS 16.4 or newer.</small>
          </div>
        ) : support === "unsupported" ? (
          <p className="np-note">This browser can't show notifications when SameBook is closed. Try Chrome, Edge, Firefox or Safari.</p>
        ) : serverOff ? (
          <p className="np-note">Notifications aren't switched on for SameBook yet. Ask your Admin.</p>
        ) : on ? (
          <>
            <div className="np-state on">
              <CheckCircleFilled /> On for this {/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? "phone" : "computer"}
            </div>
            <div className="np-btns">
              <button type="button" className="cx-btn primary" disabled={!!busy} onClick={() => run("test", () => pushApi.test(), "Test sent — it should pop up in a few seconds")}>
                {busy === "test" ? "Sending…" : "Send a test"}
              </button>
              <button type="button" className="cx-btn" disabled={!!busy} onClick={() => run("off", turnOffPush, "Notifications off here")}>
                Turn off
              </button>
            </div>
          </>
        ) : (
          <>
            {blocked ? (
              <p className="np-note warn">Notifications are blocked for SameBook in this browser. Allow them in the site settings (the lock or ⓘ icon next to the address), then tap Turn on.</p>
            ) : (
              <p className="np-note">You'll be asked to allow notifications. Messages from muted chats stay quiet.</p>
            )}
            <div className="np-btns">
              <button type="button" className="cx-btn primary" disabled={!!busy} onClick={() => run("on", turnOnPush, "Notifications on")}>
                <BellFilled /> {busy === "on" ? "Turning on…" : "Turn on"}
              </button>
            </div>
            {isAndroid() && !installed() && <p className="np-tip">Tip: install SameBook too (Chrome menu ⋮ → Add to Home screen) to open it like an app.</p>}
          </>
        )}

        {!!status?.devices.length && (
          <div className="np-devices">
            <span>Your devices with notifications on</span>
            <ul>
              {status.devices.map((d) => (
                <li key={d.id}>
                  <MobileOutlined />
                  <b>{d.device}</b>
                  <button
                    type="button"
                    className="cx-icon-btn"
                    aria-label={`Stop notifications on ${d.device}`}
                    title="Stop notifications there"
                    disabled={!!busy}
                    onClick={() => run(`rm${d.id}`, () => pushApi.off({ id: d.id }))}
                  >
                    <DeleteOutlined />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
};

export default PushModal;
