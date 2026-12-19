import React, { useEffect, useMemo, useState } from "react";
import { DatePicker, Form, Input, Select, Tooltip } from "antd";
import type { Rule } from "antd/es/form";
import { CloseOutlined, EditOutlined, EyeInvisibleOutlined, EyeOutlined, LockOutlined, SaveOutlined } from "@ant-design/icons";
import dayjs, { type Dayjs } from "dayjs";
import { Card } from "@/modules/dashboard/components/Bits";
import { type Me, fmtDate, withCurrent } from "../profileFields";

export interface FieldDef {
  key: keyof Me;
  label: string;
  kind?: "text" | "select" | "date" | "textarea";
  options?: { value: string; label: string }[];
  rules?: Rule[];
  placeholder?: string;
  full?: boolean;
  /** Stored in capitals (PAN, IFSC). */
  upper?: boolean;
  /** How to hide it until "Show numbers" is pressed. */
  mask?: (v: string) => string;
  required?: boolean;
  /** Small grey line under the field while editing. */
  help?: string;
  /** Also ask for it twice when it changes (account number). */
  confirm?: boolean;
  inputMode?: "numeric" | "tel" | "text";
}

export interface SectionDef {
  key: string;
  title: string;
  sub: string;
  icon: React.ReactNode;
  tint: string;
  fields: FieldDef[];
  /** Read-only rows shown above the fields (e.g. login email). */
  locked?: { label: string; value: string; hint: string }[];
}

const toForm = (f: FieldDef, v: any) => {
  if (f.kind === "date") return v ? dayjs(v) : null;
  if (f.kind === "select") return v || undefined;
  return v ?? "";
};
const fromForm = (f: FieldDef, v: any): string | null => {
  if (f.kind === "date") return v ? (v as Dayjs).format("YYYY-MM-DD") : null;
  const s = String(v ?? "").trim();
  if (!s) return null;
  return f.upper ? s.replace(/\s/g, "").toUpperCase() : s;
};

/** One card of profile details: read view with hidden numbers, and an edit form. */
const DetailSection: React.FC<{
  def: SectionDef;
  me: Me;
  editing: boolean;
  onEdit: (open: boolean) => void;
  onSave: (changes: Record<string, string | null>) => Promise<boolean>;
  saving: boolean;
}> = ({ def, me, editing, onEdit, onSave, saving }) => {
  const [form] = Form.useForm();
  const [show, setShow] = useState(false);
  const hasSecrets = def.fields.some((f) => f.mask && me[f.key]);
  const filled = def.fields.filter((f) => !!me[f.key]).length;

  // Hide numbers again after 30 seconds.
  useEffect(() => {
    if (!show) return;
    const t = window.setTimeout(() => setShow(false), 30_000);
    return () => window.clearTimeout(t);
  }, [show]);

  const initial = useMemo(() => {
    const o: Record<string, any> = {};
    def.fields.forEach((f) => (o[f.key] = toForm(f, me[f.key])));
    return o;
  }, [def, me]);

  useEffect(() => {
    if (editing) form.setFieldsValue({ ...initial, __confirm: "" });
  }, [editing, initial, form]);

  const submit = async () => {
    let values: any;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const changes: Record<string, string | null> = {};
    def.fields.forEach((f) => {
      const next = fromForm(f, values[f.key]);
      const prev = (me[f.key] as string | null) || null;
      if ((next || null) !== prev) changes[f.key as string] = next;
    });
    if (!Object.keys(changes).length) {
      onEdit(false);
      return;
    }
    if (await onSave(changes)) onEdit(false);
  };

  const shown = (f: FieldDef) => {
    const v = me[f.key] as string | null;
    if (!v) return null;
    if (f.kind === "date") return fmtDate(v);
    if (f.mask && !show) return f.mask(v);
    return v;
  };

  const actions = editing ? (
    <button type="button" className="mp-btn ghost" onClick={() => onEdit(false)}>
      <CloseOutlined /> Cancel
    </button>
  ) : (
    <>
      {hasSecrets && (
        <Tooltip title={show ? "Hide numbers" : "Show numbers for 30 seconds"}>
          <button type="button" className="db-icon-btn" aria-label={show ? "Hide numbers" : "Show numbers"} aria-pressed={show} onClick={() => setShow((s) => !s)}>
            {show ? <EyeInvisibleOutlined /> : <EyeOutlined />}
          </button>
        </Tooltip>
      )}
      <button type="button" className="mp-btn soft" onClick={() => onEdit(true)}>
        <EditOutlined /> Edit
      </button>
    </>
  );

  return (
    <Card
      icon={def.icon}
      tint={def.tint}
      title={def.title}
      sub={editing ? def.sub : `${filled} of ${def.fields.length} filled · ${def.sub}`}
      extra={actions}
      className="mp-section"
    >
      {def.locked && (
        <div className="mp-locked-list">
          {def.locked.map((l) => (
            <div key={l.label} className="mp-locked">
              <LockOutlined />
              <span className="mp-locked-label">{l.label}</span>
              <b>{l.value}</b>
              <span className="mp-locked-hint">{l.hint}</span>
            </div>
          ))}
        </div>
      )}

      {editing ? (
        <Form form={form} layout="vertical" requiredMark="optional" className="mp-form" onFinish={submit} initialValues={initial}>
          <div className="mp-form-grid">
            {def.fields.map((f) => (
              <React.Fragment key={f.key as string}>
                <Form.Item
                  name={f.key as string}
                  label={f.label}
                  className={f.full ? "full" : ""}
                  rules={[...(f.required ? [{ required: true, whitespace: true, message: `${f.label} is needed` }] : []), ...(f.rules || [])]}
                  extra={f.help}
                  normalize={f.upper ? (v: string) => (v || "").toUpperCase() : undefined}
                >
                  {f.kind === "select" ? (
                    <Select allowClear placeholder={f.placeholder || "Choose"} options={withCurrent(f.options || [], me[f.key] as string)} />
                  ) : f.kind === "date" ? (
                    <DatePicker
                      format="DD MMM YYYY"
                      placeholder="Pick a date"
                      style={{ width: "100%" }}
                      disabledDate={(d) => d.isAfter(dayjs())}
                      defaultPickerValue={dayjs().subtract(25, "year")}
                      inputReadOnly
                    />
                  ) : f.kind === "textarea" ? (
                    <Input.TextArea rows={3} placeholder={f.placeholder} maxLength={1000} showCount />
                  ) : (
                    <Input placeholder={f.placeholder} inputMode={f.inputMode} autoComplete="off" />
                  )}
                </Form.Item>
                {f.confirm && (
                  <Form.Item noStyle dependencies={[f.key as string]}>
                    {({ getFieldValue }) => {
                      const now = String(getFieldValue(f.key as string) || "").replace(/[\s-]/g, "");
                      const was = String(me[f.key] || "").replace(/[\s-]/g, "");
                      if (!now || now === was) return null;
                      return (
                        <Form.Item
                          name="__confirm"
                          label={`Type the ${f.label.toLowerCase()} again`}
                          dependencies={[f.key as string]}
                          rules={[
                            { required: true, message: "Please type it again to be sure" },
                            {
                              validator: (_r, v) =>
                                String(v || "").replace(/[\s-]/g, "") === now
                                  ? Promise.resolve()
                                  : Promise.reject(new Error("The two numbers don't match")),
                            },
                          ]}
                        >
                          <Input inputMode="numeric" autoComplete="off" onPaste={(e) => e.preventDefault()} placeholder="No pasting — type it" />
                        </Form.Item>
                      );
                    }}
                  </Form.Item>
                )}
              </React.Fragment>
            ))}
          </div>
          <div className="mp-form-foot">
            <button type="submit" className="mp-btn primary" disabled={saving}>
              <SaveOutlined /> {saving ? "Saving…" : "Save"}
            </button>
            <button type="button" className="mp-btn ghost" onClick={() => onEdit(false)}>
              Cancel
            </button>
          </div>
        </Form>
      ) : (
        <dl className="mp-fields">
          {def.fields.map((f) => {
            const v = shown(f);
            return (
              <div key={f.key as string} className={f.full ? "full" : ""}>
                <dt>{f.label}</dt>
                <dd className={v ? (f.mask && !show ? "masked" : "") : "empty"}>
                  {v || (
                    <button type="button" className="mp-add" onClick={() => onEdit(true)}>
                      + Add
                    </button>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </Card>
  );
};

export default DetailSection;
