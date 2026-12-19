import React from "react";
import { EditOutlined, ExclamationCircleFilled } from "@ant-design/icons";
import { andList } from "@/utils/address";
import "./addressFix.scss";

/**
 * "The delivery address has no PIN code or state. [Add address]" — shown
 * wherever a missing address stops a challan or an invoice. Without onFix
 * (no permission) it only says who can help.
 */
const AddressNote: React.FC<{
  /** What's missing, in words ("PIN code", "state"). */
  missing: string[];
  /** Whose address: "The delivery address", "The customer's address". */
  what?: string;
  /** Why it matters, after the first sentence. */
  why?: React.ReactNode;
  /** "bad" when it blocks saving; soft otherwise. */
  tone?: "soft" | "bad";
  onFix?: () => void;
  fixLabel?: string;
}> = ({ missing, what = "The customer's address", why, tone = "soft", onFix, fixLabel = "Add address" }) => {
  const none = missing.length >= 4;
  return (
    <div className={`af-note${tone === "bad" ? " bad" : ""}`} role={tone === "bad" ? "alert" : "status"}>
      <ExclamationCircleFilled />
      <span>
        {none ? `${what} isn't filled in yet.` : <>{what} has no <b>{andList(missing)}</b>.</>} {why}
        {!onFix && " Ask someone who can edit customers to add it."}
      </span>
      {onFix && (
        <button type="button" className="af-note-btn" onClick={onFix}>
          <EditOutlined /> {fixLabel}
        </button>
      )}
    </div>
  );
};

export default AddressNote;
