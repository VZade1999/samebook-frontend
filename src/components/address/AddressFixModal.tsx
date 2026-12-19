import React, { useCallback, useEffect, useState } from "react";
import { Form, Input, Modal, Select, Spin, Switch, message } from "antd";
import { CarOutlined, EnvironmentOutlined, ExclamationCircleFilled, ReloadOutlined } from "@ant-design/icons";
import { indianStates } from "@/utils/masterData/stata";
import { andList, isIndia, pinOk } from "@/utils/address";
import { addressError, addressService, type AddressFields, type AddressSaved, type AddressTarget, type AddressView } from "./addressService";
import "@/modules/quotation/styles/quotation.scss";
import "./addressFix.scss";

const fieldsOf = (a: Partial<AddressFields> | null | undefined): AddressFields => ({
  address_line_1: a?.address_line_1 ?? "",
  address_line_2: a?.address_line_2 ?? "",
  city: a?.city ?? "",
  state: a?.state || null,
  postal_code: a?.postal_code ?? "",
  country: a?.country || "India",
});

/** One address: line 1–2, city, state, PIN, country. India asks for state and PIN; abroad only line and city. */
const AddressBlock: React.FC<{ side: "billing" | "shipping"; title: string; icon: React.ReactNode; missing?: string[] }> = ({ side, title, icon, missing }) => {
  const form = Form.useFormInstance();
  const country = Form.useWatch([side, "country"], form);
  const india = isIndia(country);
  return (
    <fieldset className="af-block">
      <legend>
        {icon} {title}
        {missing && missing.length > 0 && <span className="af-missing">Missing {andList(missing)}</span>}
      </legend>
      <Form.Item name={[side, "address_line_1"]} label="Address line 1" rules={[{ required: true, whitespace: true, message: "Enter the building and street" }]}>
        <Input placeholder="Plot / building, street" maxLength={255} autoComplete="address-line1" />
      </Form.Item>
      <Form.Item name={[side, "address_line_2"]} label="Address line 2">
        <Input placeholder="Area, landmark (optional)" maxLength={255} autoComplete="address-line2" />
      </Form.Item>
      <div className="af-grid">
        <Form.Item name={[side, "city"]} label="City" rules={[{ required: true, whitespace: true, message: "Enter the city" }]}>
          <Input placeholder="City" maxLength={100} autoComplete="address-level2" />
        </Form.Item>
        {india ? (
          <Form.Item name={[side, "state"]} label="State" rules={[{ required: true, message: "Choose the state" }]}>
            <Select
              showSearch
              placeholder="Choose state"
              options={indianStates.map((s) => ({ value: s, label: s }))}
              filterOption={(input, o) => String(o?.label || "").toLowerCase().includes(input.toLowerCase())}
              popupMatchSelectWidth={false}
            />
          </Form.Item>
        ) : (
          <Form.Item name={[side, "state"]} label="State / region">
            <Input placeholder="Optional" maxLength={100} />
          </Form.Item>
        )}
        <Form.Item
          name={[side, "postal_code"]}
          label={india ? "PIN code" : "Postal code"}
          rules={
            india
              ? [
                  { required: true, message: "Enter the PIN code" },
                  { validator: (_, v) => (!v || pinOk(v) ? Promise.resolve() : Promise.reject(new Error("6 digits, like 411019"))) },
                ]
              : []
          }
        >
          <Input placeholder={india ? "411019" : "Optional"} maxLength={20} inputMode={india ? "numeric" : "text"} autoComplete="postal-code" />
        </Form.Item>
        <Form.Item name={[side, "country"]} label="Country">
          <Input placeholder="India" maxLength={100} autoComplete="country-name" />
        </Form.Item>
      </div>
    </fieldset>
  );
};

/**
 * "Add address": fills in a customer's address where a challan or an invoice
 * needs it — on a quotation (even a locked one, its prices don't change), a
 * challan, or the customer's own address book. Saved to the customer too, so
 * the next document already has it.
 */
const AddressFixModal: React.FC<{
  open: boolean;
  target: AddressTarget | null;
  onClose: () => void;
  onSaved: (saved: AddressSaved) => void;
}> = ({ open, target, onClose, onSaved }) => {
  const [form] = Form.useForm();
  const [view, setView] = useState<AddressView | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const same = Form.useWatch("same", form);
  const customerOnly = !!target && "customerId" in target;
  const key = target ? JSON.stringify(target) : "";

  const load = useCallback(async () => {
    if (!target) return;
    setLoading(true);
    setFailed("");
    setError("");
    try {
      const v = await addressService.load(target);
      setView(v);
      form.setFieldsValue({ billing: fieldsOf(v.billing.address), shipping: fieldsOf(v.shipping.address), same: v.same_as_billing });
    } catch (e) {
      setFailed(addressError(e, "Couldn't load the address"));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, form]);

  useEffect(() => {
    if (open && target) {
      setView(null);
      form.resetFields();
      load();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key]);

  const submit = async () => {
    if (!target) return;
    let values: any;
    try {
      values = await form.validateFields();
    } catch {
      setError("Fill in the highlighted fields");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const r = await addressService.save(target, values.billing, customerOnly || values.same ? null : values.shipping);
      message.success(r.message || "Address saved");
      onSaved(r.data);
      onClose();
    } catch (e) {
      setError(addressError(e));
    } finally {
      setSaving(false);
    }
  };

  const name = view?.customer.name || "the customer";
  const doc = view?.document;
  const title = customerOnly ? `Complete ${name}'s address` : `Add ${name}'s address`;
  const sub = customerOnly
    ? "Challans and invoices need the full address. It's saved to the customer, so every new document gets it."
    : doc?.type === "challan"
      ? `${doc.number} needs it before the goods can leave. It's saved to the customer too.`
      : `${doc?.number || "The quotation"} needs it before a challan or an invoice — its items and prices don't change. It's saved to the customer too.`;

  return (
    <Modal open={open} onCancel={() => !saving && onClose()} footer={null} width={640} rootClassName="qp-portal af-portal" destroyOnHidden title={null} closable={!saving}>
      <div className="af-root">
        <div className="af-head">
          <span className="af-icon" aria-hidden>
            <EnvironmentOutlined />
          </span>
          <div>
            <h3>{title}</h3>
            <p>{view ? sub : "Loading…"}</p>
          </div>
        </div>

        {loading && !view ? (
          <div className="af-state">
            <Spin size="small" /> Loading the address…
          </div>
        ) : failed ? (
          <div className="af-state">
            <span>{failed}</span>
            <button type="button" className="qp-btn ghost sm" onClick={load}>
              <ReloadOutlined /> Try again
            </button>
          </div>
        ) : (
          <Form form={form} layout="vertical" requiredMark={false} className="af-form" onFinish={submit} disabled={saving || (!!view && !view.can_edit)}>
            <AddressBlock side="billing" title={customerOnly ? "Address" : "Billing address"} icon={<EnvironmentOutlined />} missing={view?.billing.missing} />
            {!customerOnly && (
              <>
                <label className="af-same">
                  <Form.Item name="same" valuePropName="checked" noStyle>
                    <Switch size="small" />
                  </Form.Item>
                  <span>
                    <b>Deliver to the same address</b>
                    <small>Turn off when the goods go somewhere else (a site or a warehouse).</small>
                  </span>
                </label>
                {!same && <AddressBlock side="shipping" title="Delivery address" icon={<CarOutlined />} missing={view?.shipping.empty ? undefined : view?.shipping.missing} />}
              </>
            )}
            {view && !view.can_edit && (
              <div className="af-error soft" role="status">
                <ExclamationCircleFilled /> Only someone who can edit quotations, challans, invoices or customers can add it — ask your admin.
              </div>
            )}
            {error && (
              <div className="af-error" role="alert">
                <ExclamationCircleFilled /> {error}
              </div>
            )}
            <div className="af-foot">
              <button type="button" className="qp-btn ghost" onClick={onClose} disabled={saving}>
                Cancel
              </button>
              <button type="submit" className="qp-btn primary" disabled={saving || !view || !view.can_edit}>
                {saving ? "Saving…" : "Save address"}
              </button>
            </div>
          </Form>
        )}
      </div>
    </Modal>
  );
};

export default AddressFixModal;
