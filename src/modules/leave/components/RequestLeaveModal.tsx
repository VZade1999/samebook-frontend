import React, { useEffect, useState } from "react";
import { Modal, DatePicker, Input, Button, message, Segmented, Radio, Select } from "antd";
import { useDispatch } from "react-redux";
import dayjs, { Dayjs } from "dayjs";
import { requestLeave } from "../redux/leaveActions";
import { hrService } from "@/modules/attendance/services/hrService";

interface TypeOption {
  id: number;
  name: string;
  color: string | null;
  is_paid: boolean;
  available: number | null;
  quota: number | null;
}

const fmtDays = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const leftLabel = (t: TypeOption) =>
  t.quota == null ? (t.is_paid ? "no limit" : "unpaid") : `${fmtDays(Math.max(0, t.available ?? 0))} left`;

const { RangePicker } = DatePicker;

interface Props {
  visible: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

const MIN_CHARS = 10;
const MIN_WORDS = 4;

type LeaveType = "FULL_DAY" | "HALF_DAY";
type HalfDayPeriod = "AM" | "PM";

const RequestLeaveModal: React.FC<Props> = ({ visible, onClose, onSuccess }) => {
  const dispatch = useDispatch();
  const [leaveType, setLeaveType] = useState<LeaveType>("FULL_DAY");
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>([dayjs(), dayjs()]);
  const [halfDayDate, setHalfDayDate] = useState<Dayjs | null>(dayjs());
  const [halfDayPeriod, setHalfDayPeriod] = useState<HalfDayPeriod>("AM");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [types, setTypes] = useState<TypeOption[]>([]);
  const [typeId, setTypeId] = useState<number | null>(null);

  // Leave types and this year's balance, fresh every time the form opens.
  useEffect(() => {
    if (!visible) return;
    let live = true;
    hrService
      .balance()
      .then((d: any) => {
        if (!live) return;
        const byType = new Map<number, any>((d?.balances ?? []).map((b: any) => [Number(b.leave_type_id), b]));
        setTypes(
          (d?.types ?? []).map((t: any) => {
            const b = byType.get(Number(t.id));
            return {
              id: Number(t.id),
              name: t.name,
              color: t.color ?? null,
              is_paid: !!t.is_paid,
              quota: b?.quota ?? null,
              available: b?.available ?? null,
            };
          }),
        );
      })
      .catch(() => live && setTypes([]));
    return () => {
      live = false;
    };
  }, [visible]);

  const picked = types.find((t) => t.id === typeId) ?? null;
  const typeValid = types.length === 0 || !!picked;

  const wordCount = reason.trim().split(/\s+/).filter(Boolean).length;
  const reasonValid = reason.trim().length >= MIN_CHARS && wordCount >= MIN_WORDS;
  const datesValid = leaveType === "FULL_DAY" ? !!range : !!halfDayDate;
  const isValid = reasonValid && datesValid && typeValid;

  const reset = () => {
    setLeaveType("FULL_DAY");
    setRange([dayjs(), dayjs()]);
    setHalfDayDate(dayjs());
    setHalfDayPeriod("AM");
    setReason("");
    setTypeId(null);
  };

  const handleSubmit = async () => {
    if (!isValid) return;
    setLoading(true);
    try {
      const payload =
        leaveType === "FULL_DAY"
          ? {
              from_date: range![0].format("YYYY-MM-DD"),
              to_date: range![1].format("YYYY-MM-DD"),
              leave_type: "FULL_DAY" as const,
              reason: reason.trim(),
              ...(picked && { leave_type_id: picked.id }),
            }
          : {
              from_date: halfDayDate!.format("YYYY-MM-DD"),
              to_date: halfDayDate!.format("YYYY-MM-DD"),
              leave_type: "HALF_DAY" as const,
              half_day_period: halfDayPeriod,
              reason: reason.trim(),
              ...(picked && { leave_type_id: picked.id }),
            };

      const response = await dispatch(requestLeave(payload) as any);
      if (response.meta.requestStatus === "fulfilled") {
        message.success("Leave requested — pending approval");
        reset();
        onSuccess();
        onClose();
      } else {
        message.error(response.payload?.message || "Failed to request leave");
      }
    } catch {
      message.error("Failed to request leave");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      title="Request Leave"
      open={visible}
      onCancel={onClose}
      afterClose={reset}
      footer={[
        <Button key="cancel" onClick={onClose}>
          Cancel
        </Button>,
        <Button key="save" type="primary" loading={loading} disabled={!isValid} onClick={handleSubmit}>
          Submit Request
        </Button>,
      ]}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {types.length > 0 && (
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: "var(--muted-foreground)" }}>
              Kind of leave
            </div>
            <Select
              style={{ width: "100%" }}
              placeholder="Pick casual, sick, earned…"
              value={typeId ?? undefined}
              onChange={(v) => setTypeId(v)}
              options={types.map((t) => ({
                value: t.id,
                disabled: t.quota != null && (t.available ?? 0) <= 0,
                label: (
                  <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ width: 8, height: 8, borderRadius: 99, background: t.color || "#4F46E5", flex: "none" }} />
                    <span style={{ flex: 1 }}>{t.name}</span>
                    <span style={{ fontSize: 12, color: "var(--muted-foreground)" }}>{leftLabel(t)}</span>
                  </span>
                ),
              }))}
            />
            {picked && picked.quota != null && (
              <div style={{ fontSize: 11.5, marginTop: 4, color: "var(--muted-foreground)" }}>
                {fmtDays(Math.max(0, picked.available ?? 0))} of {fmtDays(picked.quota)} days left this year. Weekly offs and holidays are not counted.
              </div>
            )}
          </div>
        )}

        <div>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: "var(--muted-foreground)" }}>
            Full or half day
          </div>
          <Segmented
            block
            value={leaveType}
            onChange={(val) => setLeaveType(val as LeaveType)}
            options={[
              { label: "Full Day", value: "FULL_DAY" },
              { label: "Half Day", value: "HALF_DAY" },
            ]}
          />
        </div>

        {leaveType === "FULL_DAY" ? (
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: "var(--muted-foreground)" }}>
              Leave Dates
            </div>
            <RangePicker
              style={{ width: "100%" }}
              value={range as any}
              onChange={(vals) => setRange(vals as [Dayjs, Dayjs] | null)}
              format="DD MMM YYYY"
            />
          </div>
        ) : (
          <div style={{ display: "flex", gap: 12 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: "var(--muted-foreground)" }}>
                Date
              </div>
              <DatePicker
                style={{ width: "100%" }}
                value={halfDayDate}
                onChange={(val) => setHalfDayDate(val)}
                format="DD MMM YYYY"
              />
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: "var(--muted-foreground)" }}>
                Half
              </div>
              <Radio.Group
                value={halfDayPeriod}
                onChange={(e) => setHalfDayPeriod(e.target.value)}
                optionType="button"
              >
                <Radio.Button value="AM">AM</Radio.Button>
                <Radio.Button value="PM">PM</Radio.Button>
              </Radio.Group>
            </div>
          </div>
        )}

        <div>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: "var(--muted-foreground)" }}>
            Reason
          </div>
          <Input.TextArea
            rows={4}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Briefly explain why you need this leave (at least 10 characters, 4 words)"
          />
          <div
            style={{
              fontSize: 11.5,
              marginTop: 4,
              color: reasonValid ? "#059669" : "var(--muted-foreground)",
            }}
          >
            {reason.trim().length} characters, {reason.trim() ? wordCount : 0} words
            {!reasonValid && reason.length > 0 ? ` — need at least ${MIN_CHARS} characters and ${MIN_WORDS} words` : ""}
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default RequestLeaveModal;
