// Schedule or change a meeting: when, who (colleagues and people outside),
// repeat, agenda, voice/video, reminder and the guest link.
import React, { useEffect, useMemo, useState } from "react";
import { DatePicker, Form, Input, Modal, Segmented, Select, Switch, TimePicker, message as toast } from "antd";
import { PhoneOutlined, VideoCameraOutlined } from "@ant-design/icons";
import dayjs, { type Dayjs } from "dayjs";
import { type ChatPerson, type MeetingDetail, type MeetingForm, type Repeat, apiError, chatApi, meetingApi } from "../api";
import { REPEAT_TEXT } from "./time";

const DURATIONS = [15, 30, 45, 60, 90, 120, 180];
const REMINDERS = [
  { value: 0, label: "No reminder" },
  { value: 5, label: "5 minutes before" },
  { value: 10, label: "10 minutes before" },
  { value: 15, label: "15 minutes before" },
  { value: 30, label: "30 minutes before" },
  { value: 60, label: "1 hour before" },
];
const EMAIL = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[A-Za-z]{2,}$/;
const durText = (m: number) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`);

interface Values {
  title: string;
  day: Dayjs;
  time: Dayjs;
  duration_min: number;
  repeat_rule: Repeat;
  repeat_until: Dayjs | null;
  user_ids: number[];
  outside: string[];
  agenda: string;
  kind: "voice" | "video";
  remind_min: number;
  guests: boolean;
}

/** The next half hour from now (a sensible default start). */
const nextSlot = () => {
  const d = dayjs().add(30, "minute");
  return d.minute(d.minute() < 30 ? 30 : 0).add(d.minute() < 30 ? 0 : 1, "hour").second(0).millisecond(0);
};

const MeetingFormModal: React.FC<{
  open: boolean;
  /** Editing this meeting (null = a new one). */
  meeting: MeetingDetail | null;
  /** A new meeting at this time (from a click on the calendar). */
  at?: Dayjs | null;
  /** A new meeting with these colleagues already picked (e.g. from a group chat). */
  presetPeople?: number[];
  presetTitle?: string;
  onClose: () => void;
  onSaved: (m: MeetingDetail) => void;
}> = ({ open, meeting, at, presetPeople, presetTitle, onClose, onSaved }) => {
  const [form] = Form.useForm<Values>();
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [saving, setSaving] = useState(false);
  const repeat = Form.useWatch("repeat_rule", form);
  const outside = Form.useWatch("outside", form);

  useEffect(() => {
    if (!open) return;
    chatApi
      .people()
      .then(setPeople)
      .catch(() => setPeople([]));
    if (meeting) {
      const s = dayjs(meeting.starts_at);
      form.setFieldsValue({
        title: meeting.title,
        day: s.startOf("day"),
        time: s,
        duration_min: meeting.duration_min,
        repeat_rule: meeting.repeat_rule,
        repeat_until: meeting.repeat_until ? dayjs(meeting.repeat_until) : null,
        user_ids: meeting.attendees.filter((a) => a.user_id && a.user_id !== meeting.organizer.id).map((a) => a.user_id!),
        outside: meeting.attendees.filter((a) => a.outside && a.email).map((a) => a.email!),
        agenda: meeting.agenda || "",
        kind: meeting.kind,
        remind_min: meeting.remind_min,
        guests: !!meeting.guest_link,
      });
    } else {
      const s = at || nextSlot();
      form.resetFields();
      form.setFieldsValue({
        title: presetTitle || "",
        day: s.startOf("day"),
        time: s,
        duration_min: 30,
        repeat_rule: "none",
        repeat_until: null,
        user_ids: presetPeople || [],
        outside: [],
        agenda: "",
        kind: "video",
        remind_min: 10,
        guests: false,
      });
    }
  }, [open, meeting, at, presetPeople, presetTitle, form]);

  // Inviting someone from outside turns the guest link on (they need it to join).
  useEffect(() => {
    if (open && outside?.length && !form.getFieldValue("guests")) form.setFieldValue("guests", true);
  }, [outside?.length, open, form]);

  const options = useMemo(
    () =>
      people
        .filter((p) => !p.is_me)
        .map((p) => ({ value: p.id, label: p.name, search: `${p.name} ${p.email} ${p.designation || ""} ${p.department || ""}`.toLowerCase(), sub: p.designation || p.department || "" })),
    [people],
  );

  const save = async () => {
    let v: Values;
    try {
      v = await form.validateFields();
    } catch {
      return;
    }
    const start = v.day.hour(v.time.hour()).minute(v.time.minute()).second(0).millisecond(0);
    const body: MeetingForm = {
      title: v.title,
      agenda: v.agenda || "",
      kind: v.kind,
      starts_at: start.toISOString(),
      duration_min: v.duration_min,
      repeat_rule: v.repeat_rule,
      repeat_until: v.repeat_rule !== "none" && v.repeat_until ? v.repeat_until.format("YYYY-MM-DD") : null,
      tz_offset: -start.toDate().getTimezoneOffset(),
      remind_min: v.remind_min,
      user_ids: v.user_ids || [],
      outside: (v.outside || []).map((email) => ({ email })),
      guests: !!v.guests,
    };
    setSaving(true);
    try {
      const saved = meeting ? await meetingApi.update(meeting.id, body) : await meetingApi.create(body);
      const mail =
        saved.email === "sent"
          ? " Invites emailed."
          : saved.email === "off"
            ? " Email isn't set up, so invites show in SameBook only."
            : saved.email === "failed"
              ? " The invite emails couldn't be sent."
              : "";
      toast.success(`${meeting ? "Meeting updated." : "Meeting scheduled."}${mail}`);
      onSaved(saved);
    } catch (e) {
      toast.error(apiError(e, "Couldn't save the meeting"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={meeting ? "Change meeting" : "New meeting"}
      okText={meeting ? "Save changes" : "Schedule"}
      onOk={save}
      confirmLoading={saving}
      onCancel={onClose}
      width={620}
      destroyOnHidden
      className="mt-form-modal"
    >
      <Form form={form} layout="vertical" requiredMark={false} className="mt-form">
        <Form.Item name="title" label="Title" rules={[{ required: true, whitespace: true, message: "Give the meeting a title" }]}>
          <Input maxLength={120} placeholder="e.g. Weekly sales review" autoFocus={!meeting} />
        </Form.Item>
        <div className="mt-form-row">
          <Form.Item name="day" label="Date" rules={[{ required: true, message: "Pick a date" }]}>
            <DatePicker format="ddd D MMM YYYY" allowClear={false} disabledDate={(d) => !meeting && d.isBefore(dayjs().startOf("day"))} />
          </Form.Item>
          <Form.Item name="time" label="Starts" rules={[{ required: true, message: "Pick a time" }]}>
            <TimePicker format="h:mm a" use12Hours minuteStep={5} allowClear={false} needConfirm={false} />
          </Form.Item>
          <Form.Item name="duration_min" label="Length">
            <Select options={DURATIONS.map((m) => ({ value: m, label: durText(m) }))} />
          </Form.Item>
        </div>
        <div className="mt-form-row">
          <Form.Item name="repeat_rule" label="Repeat">
            <Select options={(Object.keys(REPEAT_TEXT) as Repeat[]).map((r) => ({ value: r, label: REPEAT_TEXT[r] }))} />
          </Form.Item>
          {repeat && repeat !== "none" && (
            <Form.Item name="repeat_until" label="Until (optional)">
              <DatePicker format="D MMM YYYY" placeholder="Keeps going" />
            </Form.Item>
          )}
        </div>
        <Form.Item name="user_ids" label="Colleagues">
          <Select
            mode="multiple"
            placeholder="Add people from your company"
            options={options}
            optionFilterProp="search"
            filterOption={(input, o) => String((o as any)?.search || "").includes(input.toLowerCase())}
            optionRender={(o) => (
              <span className="mt-opt">
                <b>{o.label}</b>
                {(o.data as any).sub && <em>{(o.data as any).sub}</em>}
              </span>
            )}
            maxTagCount="responsive"
          />
        </Form.Item>
        <Form.Item
          name="outside"
          label="People outside your company"
          extra="They get an email invite and join with the guest link."
          rules={[
            {
              validator: async (_, list: string[]) => {
                const bad = (list || []).find((e) => !EMAIL.test(String(e).trim()));
                if (bad) throw new Error(`"${bad}" isn't an email address`);
              },
            },
          ]}
        >
          <Select mode="tags" placeholder="Type an email and press Enter" tokenSeparators={[",", " ", ";"]} open={false} suffixIcon={null} />
        </Form.Item>
        <Form.Item name="agenda" label="Agenda">
          <Input.TextArea rows={3} maxLength={4000} placeholder="What will you cover?" />
        </Form.Item>
        <div className="mt-form-row">
          <Form.Item name="kind" label="Call">
            <Segmented
              options={[
                { value: "video", label: "Video", icon: <VideoCameraOutlined /> },
                { value: "voice", label: "Voice", icon: <PhoneOutlined /> },
              ]}
            />
          </Form.Item>
          <Form.Item name="remind_min" label="Reminder">
            <Select options={REMINDERS} />
          </Form.Item>
          <Form.Item name="guests" label="Guest link" valuePropName="checked" tooltip="People outside the company join with this link and wait until someone lets them in.">
            <Switch />
          </Form.Item>
        </div>
      </Form>
    </Modal>
  );
};

export default MeetingFormModal;
