import React, { useEffect, useState } from "react";
import { DatePicker, Input, Modal, TimePicker, message } from "antd";
import dayjs, { Dayjs } from "dayjs";
import { hrService, errorText } from "../services/hrService";

interface Props {
  open: boolean;
  /** YYYY-MM-DD to fix. */
  date: string | null;
  /** Today's date in the company timezone. */
  today: string;
  /** Current punch times (HH:mm) to start from. */
  initialIn?: string | null;
  initialOut?: string | null;
  onClose: () => void;
  onDone: () => void;
}

const WINDOW_DAYS = 30;

/** Ask the manager to fix a day's punch-in / punch-out ("forgot to punch out"). */
const FixPunchModal: React.FC<Props> = ({ open, date, today, initialIn, initialOut, onClose, onDone }) => {
  const [day, setDay] = useState<Dayjs | null>(null);
  const [inT, setInT] = useState<Dayjs | null>(null);
  const [outT, setOutT] = useState<Dayjs | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDay(date ? dayjs(date) : dayjs(today));
    setInT(dayjs(`2000-01-01T${initialIn || "09:30"}`));
    setOutT(dayjs(`2000-01-01T${initialOut || "18:30"}`));
    setReason("");
  }, [open, date, today, initialIn, initialOut]);

  const earliest = dayjs(today).subtract(WINDOW_DAYS, "day");
  const timesOk = !!inT && !!outT && outT.hour() * 60 + outT.minute() > inT.hour() * 60 + inT.minute();
  const valid = !!day && timesOk && reason.trim().length >= 10;

  const submit = async () => {
    if (!valid || !day || !inT || !outT) return;
    setSaving(true);
    try {
      await hrService.requestFix({
        work_date: day.format("YYYY-MM-DD"),
        in_time: inT.format("HH:mm"),
        out_time: outT.format("HH:mm"),
        reason: reason.trim(),
      });
      message.success("Sent to your manager");
      onDone();
      onClose();
    } catch (e) {
      message.error(errorText(e, "Couldn't send the request"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Fix a punch"
      open={open}
      onCancel={onClose}
      onOk={submit}
      okText="Send to manager"
      okButtonProps={{ disabled: !valid, loading: saving }}
      rootClassName="att-portal"
      destroyOnHidden
    >
      <div className="att-fix">
        <div className="att-fix-help">
          Forgot to punch out, or punched at the wrong time? Tell your manager the right times. Once they approve, the day
          is corrected.
        </div>
        <div className="att-fix-row">
          <label>
            <span>Day</span>
            <DatePicker
              value={day}
              onChange={setDay}
              format="ddd, DD MMM YYYY"
              allowClear={false}
              style={{ width: "100%" }}
              disabledDate={(d) => d.isAfter(dayjs(today), "day") || d.isBefore(earliest, "day")}
            />
          </label>
        </div>
        <div className="att-fix-row two">
          <label>
            <span>Punch in</span>
            <TimePicker value={inT} onChange={setInT} format="HH:mm" minuteStep={5} allowClear={false} style={{ width: "100%" }} />
          </label>
          <label>
            <span>Punch out</span>
            <TimePicker value={outT} onChange={setOutT} format="HH:mm" minuteStep={5} allowClear={false} style={{ width: "100%" }} />
          </label>
        </div>
        {!timesOk && <div className="att-fix-err">Punch-out must be after punch-in.</div>}
        <label className="att-fix-row">
          <span>Reason</span>
          <Input.TextArea
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Forgot to punch out — left at 6:40 pm after the client call"
          />
        </label>
        <div className="att-fix-foot">You can fix days from the last {WINDOW_DAYS} days.</div>
      </div>
    </Modal>
  );
};

export default FixPunchModal;
