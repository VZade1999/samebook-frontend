// "Share in chat" for a quotation, invoice, customer or task page. Shown only
// while Chat & Meetings is on; the chat code loads when someone clicks.
import React, { Suspense, lazy, useState } from "react";
import { Button, Tooltip } from "antd";
import { MessageOutlined } from "@ant-design/icons";
import { useModules } from "@/session/useModules";
import type { RecordType } from "./api";

const ShareToChatModal = lazy(() => import("./ShareToChatModal"));

const NAME: Record<RecordType, string> = { quotation: "quotation", invoice: "invoice", customer: "customer", task: "task" };

export const ShareToChatButton: React.FC<{
  type: RecordType;
  id: number | null | undefined;
  label: string | null | undefined;
  /** "button" = a plain <button> with your class; "antd" = a small antd Button; "icon" = an icon button with a tooltip. */
  look?: "button" | "antd" | "icon";
  className?: string;
  disabled?: boolean;
}> = ({ type, id, label, look = "button", className, disabled }) => {
  const { hasModule } = useModules();
  const [open, setOpen] = useState(false);
  if (!hasModule("connect") || !id) return null;
  const hint = `Send this ${NAME[type]} to a colleague or a group in Chat`;
  const start = () => setOpen(true);
  return (
    <>
      {look === "antd" ? (
        <Button size="small" icon={<MessageOutlined />} onClick={start} title={hint} disabled={disabled}>
          Share in chat
        </Button>
      ) : look === "icon" ? (
        <Tooltip title="Share in chat">
          <button type="button" className={className} onClick={start} aria-label={hint} disabled={disabled}>
            <MessageOutlined />
          </button>
        </Tooltip>
      ) : (
        <button type="button" className={className} onClick={start} title={hint} disabled={disabled}>
          <MessageOutlined /> Share in chat
        </button>
      )}
      {open && (
        <Suspense fallback={null}>
          <ShareToChatModal record={{ type, id, label: String(label || `#${id}`) }} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
};

export default ShareToChatButton;
