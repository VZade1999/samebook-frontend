import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AutoComplete,
  Col,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Spin,
  Switch,
  Tooltip,
  Typography,
  message,
} from "antd";
import {
  CarOutlined,
  DeleteOutlined,
  EditOutlined,
  ExclamationCircleFilled,
  FileTextOutlined,
  HomeOutlined,
  InfoCircleOutlined,
  PlusOutlined,
  ShoppingOutlined,
  SwapOutlined,
  TagOutlined,
  UserOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { useDispatch, useSelector } from "react-redux";
import CustomerService from "@/modules/customers/redux";
import ProductService from "@/modules/products/redux";
import { challanService } from "../services/challanService";
import { createChallan, updateChallan } from "../redux/challanActions";
import SeriesField from "../../numbering/SeriesField";
import AddressFixModal from "@/components/address/AddressFixModal";
import AddressNote from "@/components/address/AddressNote";
import type { AddressSaved, AddressTarget } from "@/components/address/addressService";
import { MAY_FIX_ADDRESS, missingAddress, shipTo } from "@/utils/address";
import { useAccess } from "@/permissions/useAccess";
import {
  loadWarehouses,
  CHALLAN_REASONS,
  addressLines,
  errorMessage,
  formatMoney,
  formatQty,
  parseJson,
} from "../constants";

const { Text } = Typography;

interface Props {
  open: boolean;
  onClose: () => void;
  onSaved: (challan: any) => void;
  /** Present when editing an existing DRAFT challan (full details object). */
  challan?: any;
  /** Present when creating a challan from an approved quotation. */
  quotationId?: number | string | null;
  /** Reason to start a new standalone challan with (e.g. STOCK_TRANSFER). */
  initialReason?: string | null;
}

const customerService = new CustomerService();
const productService = new ProductService();

const QUOTATION_REASONS = ["SALE", "PARTIAL_SUPPLY", "SUPPLY_ON_APPROVAL"];

const addressLabel = (a: any) => {
  const place = [a.city, a.state].filter(Boolean).join(", ");
  return `${a.label || a.address_type || "Address"}${place ? ` — ${place}` : ""}`;
};

const useDebounced = (fn: (v: string) => void, delay = 400) => {
  const timer = useRef<any>(null);
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  }, [fn]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return useCallback(
    (v: string) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => fnRef.current(v), delay);
    },
    [delay],
  );
};

const clean = (obj: Record<string, any>) => {
  const out: Record<string, any> = {};
  Object.entries(obj).forEach(([k, v]) => {
    if (v === undefined || v === null) return;
    if (typeof v === "string" && v.trim() === "") return;
    out[k] = typeof v === "string" ? v.trim() : v;
  });
  return out;
};

/** Section heading inside the form. */
const Section: React.FC<{ icon: React.ReactNode; title: string; hint?: string }> = ({ icon, title, hint }) => (
  <div className="dc-sec">
    <span className="dc-sec-icon" aria-hidden>
      {icon}
    </span>
    <b>{title}</b>
    {hint && <small>{hint}</small>}
  </div>
);

const ChallanFormModal: React.FC<Props> = ({ open, onClose, onSaved, challan, quotationId, initialReason }) => {
  const [form] = Form.useForm();
  const dispatch = useDispatch<any>();
  const saving = useSelector((state: any) => state.challans?.saving);

  const isEdit = !!challan?.id;
  // Quotation-linked: either creating from a quotation or editing a challan
  // that was created from one. Customer and item lines are then fixed.
  const linkedQuotationId = isEdit ? challan?.quotation_id : quotationId;
  const quotationMode = !!linkedQuotationId;

  const [initLoading, setInitLoading] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [quotation, setQuotation] = useState<any>(null);
  const [maxQtyMap, setMaxQtyMap] = useState<Record<string, number>>({});
  const [warehouses, setWarehouses] = useState<any[]>([]);
  // Consignee values as loaded for edit — the backend rebuilds the address
  // snapshots whenever customer/address ids are sent, so they are only sent
  // when the user actually changed them.
  const initialConsignee = useRef<Record<string, any>>({});
  // "Add address": the dialog's target, the address it saved (shown until the
  // data reloads), and whether a picked address was completed in place (an
  // edit then re-sends the ids so the server copies the completed address).
  const { canAny } = useAccess();
  const mayFixAddress = canAny(MAY_FIX_ADDRESS);
  const [fixTarget, setFixTarget] = useState<AddressTarget | null>(null);
  const [fixedSnap, setFixedSnap] = useState<{ billing: any; shipping: any } | null>(null);
  const addressTouched = useRef(false);

  const [customerOptions, setCustomerOptions] = useState<any[]>([]);
  const [customerLoading, setCustomerLoading] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<any>(null);

  const [products, setProducts] = useState<any[]>([]);
  const [productLoading, setProductLoading] = useState(false);

  const reason = Form.useWatch("reason", form);
  const isTransfer = reason === "STOCK_TRANSFER";
  const watchedItems = Form.useWatch("items", form);

  // ─── Remote searches ───────────────────────────────────────────────────────
  const searchCustomers = useCallback(async (search: string) => {
    setCustomerLoading(true);
    try {
      const res = await customerService.getCustomers({ search, page: 1, limit: 10 });
      setCustomerOptions(res?.data?.data?.customers || []);
    } catch (err) {
      setCustomerOptions([]);
      message.warning(errorMessage(err, "Unable to load customers"));
    } finally {
      setCustomerLoading(false);
    }
  }, []);
  const debouncedCustomerSearch = useDebounced(searchCustomers);

  const searchProducts = useCallback(async (search: string) => {
    if (!search?.trim()) {
      setProducts([]);
      return;
    }
    setProductLoading(true);
    try {
      const res = await productService.getProducts({ search: search.trim(), page: 1, limit: 20 });
      setProducts(res?.data?.data?.products || []);
    } catch (err) {
      setProducts([]);
      // e.g. 403 without products.view — items can still be typed as free text.
      message.warning(errorMessage(err, "Unable to search the product catalog"));
    } finally {
      setProductLoading(false);
    }
  }, []);
  const debouncedProductSearch = useDebounced(searchProducts);

  const loadCustomerWithAddresses = useCallback(async (customer: any) => {
    if (!customer?.id) return null;
    if (Array.isArray(customer.addresses)) return customer;
    try {
      const res = await customerService.getCustomerDetails(customer.id);
      return { ...customer, ...(res?.data?.data || {}) };
    } catch {
      return customer;
    }
  }, []);

  // ─── Initialise on open ────────────────────────────────────────────────────
  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    form.resetFields();
    setQuotation(null);
    setMaxQtyMap({});
    setSelectedCustomer(null);
    setProducts([]);
    setInitError(null);
    initialConsignee.current = {};
    setFixTarget(null);
    setFixedSnap(null);
    addressTouched.current = false;

    const init = async () => {
      setInitLoading(true);
      try {
        loadWarehouses()
          .then((list) => !cancelled && setWarehouses(list))
          .catch((err) => {
            if (cancelled) return;
            setWarehouses([]);
            // e.g. 403 without warehouses.view — stock transfers need it.
            message.warning(errorMessage(err, "Unable to load warehouses"));
          });

        let remaining: any = null;
        if (linkedQuotationId) {
          try {
            const res = await challanService.getQuotationRemaining(linkedQuotationId);
            remaining = res?.data?.data;
          } catch (err) {
            // Editing can proceed without client-side max qty — the server
            // re-validates against remaining quantities anyway.
            if (!isEdit) throw err;
          }
          if (cancelled) return;
          setQuotation(remaining?.quotation || null);
        }

        if (isEdit) {
          const items = (challan.items || []).map((it: any) => ({
            quotation_item_id: it.quotation_item_id ?? undefined,
            product_id: it.product_id ?? undefined,
            variant_id: it.variant_id ?? undefined,
            catalog_name: it.product_id ? it.item_name : undefined,
            item_name: it.item_name,
            description: it.description || undefined,
            hsn_code: it.hsn_code || undefined,
            quantity: Number(it.quantity),
            unit: it.unit || undefined,
            rate: Number(it.rate || 0),
          }));

          if (remaining?.items) {
            // This draft's own quantities are already counted as "dispatched"
            // in remaining_qty, so they are added back for the max.
            const ownQty: Record<string, number> = {};
            items.forEach((it: any) => {
              if (it.quotation_item_id) {
                ownQty[it.quotation_item_id] = (ownQty[it.quotation_item_id] || 0) + Number(it.quantity || 0);
              }
            });
            const map: Record<string, number> = {};
            remaining.items.forEach((r: any) => {
              map[r.quotation_item_id] = Number(r.remaining_qty || 0) + (ownQty[r.quotation_item_id] || 0);
            });
            setMaxQtyMap(map);
          }

          if (challan.customer_id && !challan.quotation_id) {
            setCustomerOptions([{ id: challan.customer_id, display_name: challan.customer_name }]);
            loadCustomerWithAddresses({ id: challan.customer_id, display_name: challan.customer_name }).then((c) => {
              if (cancelled) return;
              setSelectedCustomer(c);
              // Pre-select the stored addresses (snapshots are customer_addresses
              // rows, so they carry the id) so they are kept on save.
              const addrs: any[] = c?.addresses || [];
              const has = (id: any) => id != null && addrs.some((a) => Number(a.id) === Number(id));
              const bId = parseJson(challan.billing_address_snapshot)?.id;
              const sId = parseJson(challan.shipping_address_snapshot)?.id;
              const patch: Record<string, any> = {};
              if (has(bId)) patch.billing_address_id = bId;
              if (has(sId)) patch.shipping_address_id = sId;
              initialConsignee.current = {
                ...initialConsignee.current,
                billing_address_id: patch.billing_address_id,
                shipping_address_id: patch.shipping_address_id,
              };
              if (!form.isFieldTouched("billing_address_id") && !form.isFieldTouched("shipping_address_id")) {
                form.setFieldsValue(patch);
              }
            });
          }
          initialConsignee.current = {
            customer_id: challan.customer_id ?? undefined,
            billing_address_id: undefined,
            shipping_address_id: undefined,
          };

          form.setFieldsValue({
            challan_date: challan.challan_date ? dayjs(challan.challan_date) : dayjs(),
            reason: challan.reason,
            customer_id: challan.customer_id ?? undefined,
            place_of_supply: challan.place_of_supply || undefined,
            from_warehouse_id: challan.from_warehouse_id ?? undefined,
            to_warehouse_id: challan.to_warehouse_id ?? undefined,
            transporter_name: challan.transporter_name || undefined,
            vehicle_number: challan.vehicle_number || undefined,
            eway_bill_number: challan.eway_bill_number || undefined,
            notes: challan.notes || undefined,
            affects_stock: challan.affects_stock === undefined ? true : !!Number(challan.affects_stock),
            items,
          });
        } else if (remaining) {
          const map: Record<string, number> = {};
          const items = (remaining.items || [])
            .filter((r: any) => Number(r.remaining_qty) > 0)
            .map((r: any) => {
              map[r.quotation_item_id] = Number(r.remaining_qty);
              return {
                quotation_item_id: r.quotation_item_id,
                product_id: r.product_id ?? undefined,
                variant_id: r.variant_id ?? undefined,
                catalog_name: r.product_id ? r.item_name : undefined,
                item_name: r.item_name,
                description: r.description || undefined,
                hsn_code: r.hsn_code || undefined,
                quantity: Number(r.remaining_qty),
                unit: r.unit || undefined,
                rate: Number(r.rate || 0),
              };
            });
          setMaxQtyMap(map);
          const q = remaining.quotation || {};
          const billing = parseJson(q.billing_address_snapshot);
          form.setFieldsValue({
            challan_date: dayjs(),
            reason: "SALE",
            affects_stock: true,
            place_of_supply: q.place_of_supply || billing?.state || undefined,
            items,
          });
        } else {
          form.setFieldsValue({
            challan_date: dayjs(),
            affects_stock: true,
            items: [{}],
            ...(initialReason ? { reason: initialReason } : {}),
          });
          if (initialReason !== "STOCK_TRANSFER") searchCustomers("");
        }
      } catch (err: any) {
        if (!cancelled) setInitError(errorMessage(err, "Unable to load challan form"));
      } finally {
        if (!cancelled) setInitLoading(false);
      }
    };
    init();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, linkedQuotationId, challan?.id, initialReason]);

  // ─── Customer selection ────────────────────────────────────────────────────
  const handleCustomerChange = async (id: any) => {
    const picked = customerOptions.find((c) => Number(c.id) === Number(id));
    if (!picked) {
      setSelectedCustomer(null);
      form.setFieldsValue({ billing_address_id: undefined, shipping_address_id: undefined });
      return;
    }
    const customer = await loadCustomerWithAddresses(picked);
    setSelectedCustomer(customer);
    const addresses: any[] = customer?.addresses || [];
    // Same preference as the backend: primary of the type, then any of the type.
    const ofType = (type: string) =>
      addresses.find((a) => a.address_type === type && Number(a.is_primary) === 1) ||
      addresses.find((a) => a.address_type === type);
    const billing =
      ofType("BILLING") ||
      addresses.find((a) => Number(a.is_primary) === 1) ||
      addresses[0];
    const shipping = ofType("SHIPPING") || billing;
    form.setFieldsValue({
      billing_address_id: billing?.id,
      shipping_address_id: shipping?.id,
      place_of_supply: shipping?.state || billing?.state || form.getFieldValue("place_of_supply"),
    });
  };

  const customerAddresses: any[] = selectedCustomer?.addresses || [];
  const billingId = Form.useWatch("billing_address_id", form);
  const shippingId = Form.useWatch("shipping_address_id", form);
  const billingAddr = customerAddresses.find((a) => Number(a.id) === Number(billingId));
  const shippingAddr = customerAddresses.find((a) => Number(a.id) === Number(shippingId));

  // ─── Where the goods go — the server refuses a challan without it ─────────
  // From a quotation: the quotation's address (fixing it there fixes this
  // challan too). Otherwise: the picked address, or — on an old draft whose
  // address isn't in the customer's book any more — the challan's own copy.
  const delivery = useMemo((): { snap: any; target: AddressTarget } | null => {
    if (isTransfer) return null;
    if (quotationMode) {
      const src = fixedSnap
        ? { billing_address_snapshot: fixedSnap.billing, shipping_address_snapshot: fixedSnap.shipping }
        : quotation || challan;
      if (!src) return null;
      const target: AddressTarget = quotation ? { quotationId: Number(quotation.id) } : { challanId: Number(challan.id) };
      return { snap: shipTo(src.shipping_address_snapshot, src.billing_address_snapshot), target };
    }
    if (!selectedCustomer?.id) return null;
    const picked = shippingAddr || billingAddr;
    if (picked) return { snap: picked, target: { customerId: Number(selectedCustomer.id), addressId: Number(picked.id) } };
    if (isEdit && challan && Number(challan.customer_id) === Number(selectedCustomer.id) && !billingId && !shippingId) {
      const src = fixedSnap ? { billing_address_snapshot: fixedSnap.billing, shipping_address_snapshot: fixedSnap.shipping } : challan;
      return { snap: shipTo(src.shipping_address_snapshot, src.billing_address_snapshot), target: { challanId: Number(challan.id) } };
    }
    // No address picked (or none on file): add one to the customer.
    return { snap: null, target: { customerId: Number(selectedCustomer.id), addressType: "BILLING" } };
  }, [isTransfer, quotationMode, fixedSnap, quotation, challan, selectedCustomer, shippingAddr, billingAddr, isEdit, billingId, shippingId]);
  const deliveryMissing = delivery ? missingAddress(delivery.snap) : [];
  const noAddressOnFile = !!delivery && !quotationMode && "customerId" in delivery.target && !customerAddresses.length;

  const onAddressSaved = async (saved: AddressSaved) => {
    if (saved.billing || saved.shipping) {
      // A quotation or this challan was fixed on the server.
      setFixedSnap({ billing: saved.billing, shipping: saved.shipping });
      if (quotation) setQuotation({ ...quotation, billing_address_snapshot: saved.billing, shipping_address_snapshot: saved.shipping });
    }
    if (saved.address && selectedCustomer?.id) {
      // The customer's address book changed: reload it and use the address.
      addressTouched.current = true;
      try {
        const res = await customerService.getCustomerDetails(selectedCustomer.id);
        setSelectedCustomer({ ...selectedCustomer, ...(res?.data?.data || {}) });
      } catch {
        setSelectedCustomer({ ...selectedCustomer, addresses: [...customerAddresses.filter((a) => Number(a.id) !== Number(saved.address.id)), saved.address] });
      }
      const id = Number(saved.address.id);
      form.setFieldsValue({
        billing_address_id: billingId ?? id,
        shipping_address_id: shippingId ?? id,
      });
    }
    const state = saved.address?.state || saved.shipping?.state || saved.billing?.state;
    if (state && !form.getFieldValue("place_of_supply")) form.setFieldsValue({ place_of_supply: state });
  };

  const addressNote =
    delivery && deliveryMissing.length > 0 ? (
      <div style={{ marginBottom: 12 }}>
        <AddressNote
          tone="bad"
          missing={deliveryMissing}
          what={noAddressOnFile ? `${selectedCustomer?.display_name || "This customer"}'s address` : "The delivery address"}
          why="A challan needs the full address before the goods can leave."
          onFix={mayFixAddress ? () => setFixTarget(delivery.target) : undefined}
          fixLabel={noAddressOnFile || deliveryMissing.length >= 4 ? "Add address" : "Complete address"}
        />
      </div>
    ) : null;

  // ─── Product pick (auto-fill) ──────────────────────────────────────────────
  const productOptions = useMemo(
    () =>
      products.map((p) => ({
        key: String(p.id),
        value: p.name,
        product: p,
        label: (
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <span>{p.name}</span>
            <span style={{ color: "#8c8c8c", fontSize: 12 }}>
              {[p.product_code, p.unit].filter(Boolean).join(" · ")}
            </span>
          </div>
        ),
      })),
    [products],
  );

  const handleProductSelect = (index: number, option: any) => {
    const p = option?.product;
    if (!p) return;
    const items = [...(form.getFieldValue("items") || [])];
    items[index] = {
      ...items[index],
      product_id: p.id,
      variant_id: undefined,
      catalog_name: p.name,
      item_name: p.name,
      hsn_code: p.product_code || p.hsn_code || items[index]?.hsn_code,
      unit: p.unit || items[index]?.unit,
      rate: p.price != null ? Number(p.price) : items[index]?.rate,
    };
    form.setFieldsValue({ items });
  };

  // ─── Submit ────────────────────────────────────────────────────────────────
  const handleFinish = async (values: any) => {
    const items = (values.items || []).map((it: any) => {
      // A row only stays linked to a catalog product while its name still
      // matches the picked product — retyping the name makes it free text.
      const keepProduct = it.product_id && (quotationMode || it.item_name === it.catalog_name);
      return clean({
        quotation_item_id: it.quotation_item_id,
        product_id: keepProduct ? it.product_id : undefined,
        variant_id: keepProduct ? it.variant_id : undefined,
        item_name: it.item_name,
        description: it.description,
        hsn_code: it.hsn_code,
        quantity: Number(it.quantity),
        unit: it.unit,
        rate: it.rate != null ? Number(it.rate) : undefined,
      });
    });

    if (!items.length) {
      message.error("Add at least one item");
      return;
    }
    if (deliveryMissing.length) {
      message.error("Add the delivery address first — use “Add address” above");
      return;
    }

    const transfer = values.reason === "STOCK_TRANSFER";
    const optionalHeader = {
      place_of_supply: values.place_of_supply,
      from_warehouse_id: values.from_warehouse_id,
      to_warehouse_id: transfer ? values.to_warehouse_id : undefined,
      transporter_name: values.transporter_name,
      vehicle_number: values.vehicle_number ? String(values.vehicle_number).toUpperCase() : undefined,
      eway_bill_number: values.eway_bill_number,
      notes: values.notes,
    };

    let payload: Record<string, any>;
    if (!isEdit) {
      payload = clean({
        challan_date: values.challan_date ? dayjs(values.challan_date).format("YYYY-MM-DD") : undefined,
        reason: values.reason,
        quotation_id: quotationId ? Number(quotationId) : undefined,
        customer_id: !quotationMode && !transfer ? values.customer_id : undefined,
        billing_address_id: !quotationMode && !transfer ? values.billing_address_id : undefined,
        shipping_address_id: !quotationMode && !transfer ? values.shipping_address_id : undefined,
        ...optionalHeader,
        affects_stock: values.affects_stock !== false,
        series_id: values.series_id,
      });
    } else {
      // The update API keeps the stored value for any field that is left out,
      // so cleared optional fields are sent as explicit nulls.
      const header: Record<string, any> = {};
      Object.entries(optionalHeader).forEach(([k, v]) => {
        const s = typeof v === "string" ? v.trim() : v;
        header[k] = s === undefined || s === null || s === "" ? null : s;
      });
      payload = {
        ...header,
        challan_date: values.challan_date ? dayjs(values.challan_date).format("YYYY-MM-DD") : undefined,
        reason: values.reason,
        affects_stock: values.affects_stock !== false,
      };
      if (!payload.challan_date) delete payload.challan_date;

      if (!quotationMode) {
        if (transfer) {
          // A stock transfer has no consignee customer — clear the stored one.
          if (challan?.customer_id != null) payload.customer_id = null;
        } else {
          const init = initialConsignee.current;
          const same = (a: any, b: any) => (a == null && b == null) || Number(a) === Number(b);
          const changed =
            !same(values.customer_id, init.customer_id) ||
            !same(values.billing_address_id, init.billing_address_id) ||
            !same(values.shipping_address_id, init.shipping_address_id) ||
            // A picked address completed in place: re-send it so the copy updates.
            addressTouched.current ||
            challan?.reason === "STOCK_TRANSFER";
          if (changed) {
            payload.customer_id = values.customer_id ?? null;
            payload.billing_address_id = values.billing_address_id ?? null;
            payload.shipping_address_id = values.shipping_address_id ?? null;
          }
        }
      }
    }
    payload.items = items;

    try {
      const result = isEdit
        ? await dispatch(updateChallan({ id: challan.id, payload })).unwrap()
        : await dispatch(createChallan(payload)).unwrap();
      const number = result?.challan_number || challan?.challan_number;
      message.success(isEdit ? `${number || "Challan"} saved` : `${number || "Delivery challan"} created — dispatch it when the goods leave`);
      onSaved(result || challan);
    } catch (err: any) {
      message.error(errorMessage(err, "Unable to save delivery challan"));
    }
  };

  const reasonOptions = quotationMode
    ? CHALLAN_REASONS.filter((r) => QUOTATION_REASONS.includes(r.value))
    : CHALLAN_REASONS;

  const warehouseOptions = warehouses.map((w) => ({ label: w.name, value: w.id }));

  const title = isEdit
    ? `Edit ${challan?.challan_number || "delivery challan"}`
    : quotationMode
      ? "New challan from a quotation"
      : isTransfer
        ? "New stock transfer"
        : "New delivery challan";
  const subtitle = isEdit
    ? "Only drafts can be edited. Nothing moves until you dispatch it."
    : quotationMode
      ? "Customer, addresses and items come from the quotation. Lower a quantity to send part of it."
      : isTransfer
        ? "Pick the two warehouses and the goods. Stock moves when you dispatch it."
        : "Pick the customer and add the goods. It stays a draft until you dispatch it.";

  const noRemaining = quotationMode && !isEdit && !initLoading && quotation && !(watchedItems || []).length;

  return (
    <Modal
      title={null}
      open={open}
      onCancel={onClose}
      width={1040}
      destroyOnHidden
      // A half-filled challan isn't thrown away by a stray click outside or by
      // Esc (which also closes the item and customer pickers); Cancel / × close it.
      mask={{ closable: false }}
      keyboard={false}
      footer={null}
      rootClassName="qp-portal ip-portal dc-portal"
    >
      <div className="dc-form-head">
        <span className="ip-pm-icon dc-icon" aria-hidden>
          {isEdit ? <EditOutlined /> : isTransfer ? <SwapOutlined /> : <CarOutlined />}
        </span>
        <div>
          <h3>{title}</h3>
          <p>{subtitle}</p>
        </div>
      </div>
      <Spin spinning={initLoading}>
        {initError && (
          <div className="ip-pm-error" role="alert" style={{ marginBottom: 12 }}>
            <ExclamationCircleFilled /> {initError}
          </div>
        )}

        <div className="qf-root dc-form">
        {/* series_id starts as "" (not undefined) so the series field's hidden input is controlled from the first render. */}
        <Form form={form} layout="vertical" onFinish={handleFinish} requiredMark="optional" initialValues={{ series_id: "" }}>
          {quotationMode && quotation && (
            <div className="dc-note">
              <FileTextOutlined />
              <span>
                Quotation <b>{quotation.quotation_number}</b> · {quotation.customer_name || "Customer"}
                {quotation.place_of_supply ? ` · ${quotation.place_of_supply}` : ""}. Quantities start at what is still to send.
              </span>
            </div>
          )}
          {quotationMode && addressNote}
          {noRemaining && (
            <div className="ip-pm-error soft" role="status" style={{ marginBottom: 12 }}>
              <ExclamationCircleFilled /> Every item of this quotation has already gone out on other challans.
            </div>
          )}
          {!isEdit && <SeriesField docType="DELIVERY_CHALLAN" form={form} />}

          <Section icon={<TagOutlined />} title="The basics" />
          <Row gutter={16}>
            <Col xs={24} sm={12} md={6}>
              <Form.Item name="challan_date" label="Challan Date" rules={[{ required: true, message: "Select a date" }]}>
                <DatePicker style={{ width: "100%" }} format="DD MMM YYYY" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={8}>
              <Form.Item name="reason" label="Reason for Movement" rules={[{ required: true, message: "Select a reason" }]}>
                <Select
                  placeholder="Select reason"
                  options={reasonOptions}
                  onChange={(v) => {
                    if (v !== "STOCK_TRANSFER") form.setFieldsValue({ to_warehouse_id: undefined });
                  }}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={10}>
              <Form.Item name="place_of_supply" label="Place of Supply">
                <Input placeholder="e.g. Maharashtra" maxLength={100} />
              </Form.Item>
            </Col>
          </Row>

          {/* ── Consignee / transfer ─────────────────────────────────────── */}
          {!quotationMode && !isTransfer && (
            <>
              <Section icon={<UserOutlined />} title="Consignee" hint="Who receives the goods" />
              <Row gutter={16}>
                <Col xs={24} md={8}>
                  <Form.Item
                    name="customer_id"
                    label="Customer"
                    rules={[{ required: true, message: "Select a customer" }]}
                  >
                    <Select
                      showSearch={{ filterOption: false, onSearch: debouncedCustomerSearch }}
                      allowClear
                      placeholder="Search customer"
                      onChange={handleCustomerChange}
                      notFoundContent={customerLoading ? <Spin size="small" /> : "No customers found"}
                      options={customerOptions.map((c) => ({
                        value: c.id,
                        label: c.display_name || c.company_name || c.name || `Customer #${c.id}`,
                      }))}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={8}>
                  <Form.Item name="billing_address_id" label="Billing Address" extra={addressLines(billingAddr).join(", ")}>
                    <Select
                      allowClear
                      placeholder={isEdit ? "Keep current address" : "Select billing address"}
                      options={customerAddresses.map((a) => ({ value: a.id, label: addressLabel(a) }))}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={8}>
                  <Form.Item name="shipping_address_id" label="Shipping Address" extra={addressLines(shippingAddr).join(", ")}>
                    <Select
                      allowClear
                      placeholder={isEdit ? "Keep current address" : "Select shipping address"}
                      options={customerAddresses.map((a) => ({ value: a.id, label: addressLabel(a) }))}
                      onChange={(id) => {
                        const a = customerAddresses.find((x) => Number(x.id) === Number(id));
                        if (a?.state) form.setFieldsValue({ place_of_supply: a.state });
                      }}
                    />
                  </Form.Item>
                </Col>
              </Row>
              {addressNote}
            </>
          )}

          <Section
            icon={isTransfer ? <SwapOutlined /> : <HomeOutlined />}
            title={isTransfer ? "Stock transfer" : "Warehouse & stock"}
            hint={isTransfer ? "From one of your warehouses to another" : "Where the goods leave from"}
          />
          <Row gutter={16}>
            <Col xs={24} md={isTransfer ? 8 : 12}>
              <Form.Item
                name="from_warehouse_id"
                label="From Warehouse"
                rules={isTransfer ? [{ required: true, message: "Select source warehouse" }] : []}
                extra={!isTransfer ? "Stock is deducted from this warehouse when the challan is dispatched." : undefined}
              >
                <Select allowClear placeholder="Select warehouse" options={warehouseOptions} />
              </Form.Item>
            </Col>
            {isTransfer && (
              <Col xs={24} md={8}>
                <Form.Item
                  name="to_warehouse_id"
                  label="To Warehouse"
                  dependencies={["from_warehouse_id"]}
                  rules={[
                    { required: true, message: "Select destination warehouse" },
                    ({ getFieldValue }) => ({
                      validator(_, value) {
                        if (!value || value !== getFieldValue("from_warehouse_id")) return Promise.resolve();
                        return Promise.reject(new Error("Must differ from the source warehouse"));
                      },
                    }),
                  ]}
                >
                  <Select allowClear placeholder="Select warehouse" options={warehouseOptions} />
                </Form.Item>
              </Col>
            )}
            <Col xs={24} md={isTransfer ? 8 : 12}>
              <Form.Item
                name="affects_stock"
                label="Update stock"
                valuePropName="checked"
                extra="Turn off for goods you don't track in stock."
              >
                <Switch checkedChildren="Yes" unCheckedChildren="No" />
              </Form.Item>
            </Col>
          </Row>

          <Section icon={<CarOutlined />} title="Transport" hint="Printed on the challan" />
          <Row gutter={16}>
            <Col xs={24} md={8}>
              <Form.Item name="transporter_name" label="Transporter">
                <Input placeholder="Transporter name" maxLength={255} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={8}>
              <Form.Item name="vehicle_number" label="Vehicle Number">
                <Input placeholder="e.g. MH12AB1234" maxLength={32} style={{ textTransform: "uppercase" }} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={8}>
              <Form.Item
                name="eway_bill_number"
                label="E-way bill number"
                extra={
                  <Form.Item noStyle shouldUpdate>
                    {() => {
                      const items = form.getFieldValue("items") || [];
                      const value = items.reduce((s: number, it: any) => s + Number(it?.quantity || 0) * Number(it?.rate || 0), 0);
                      return value >= 50000 && !String(form.getFieldValue("eway_bill_number") || "").trim() ? (
                        <span className="dc-warn-text">
                          <ExclamationCircleFilled /> Goods worth ₹50,000 or more usually need one
                        </span>
                      ) : null;
                    }}
                  </Form.Item>
                }
              >
                <Input placeholder="Optional" maxLength={32} />
              </Form.Item>
            </Col>
          </Row>

          {/* ── Items ─────────────────────────────────────────────────────── */}
          <Section icon={<ShoppingOutlined />} title="Goods" hint={quotationMode ? "Lower a quantity to send part of it" : "Search your catalogue or type an item"} />
          <Form.List
            name="items"
            rules={[
              {
                validator: async (_, items) => {
                  if (!items || items.length < 1) throw new Error("Add at least one item");
                },
              },
            ]}
          >
            {(fields, { add, remove }, { errors }) => (
              <>
                <Row gutter={8} className="dc-items-head">
                  <Col xs={0} md={8}>Item / description</Col>
                  <Col xs={0} md={3}>HSN</Col>
                  <Col xs={0} md={3}>Qty</Col>
                  <Col xs={0} md={2}>Unit</Col>
                  <Col xs={0} md={3}>Rate (₹)</Col>
                  <Col xs={0} md={4} style={{ textAlign: "right" }}>Value</Col>
                  <Col xs={0} md={1} />
                </Row>
                {fields.map(({ key, name }, index) => {
                  const qItemId = form.getFieldValue(["items", name, "quotation_item_id"]);
                  const maxQty = qItemId != null ? maxQtyMap[qItemId] : undefined;
                  return (
                    <Row key={key} gutter={8} align="top" className="dc-item">
                      <Form.Item name={[name, "quotation_item_id"]} hidden><Input /></Form.Item>
                      <Form.Item name={[name, "product_id"]} hidden><Input /></Form.Item>
                      <Form.Item name={[name, "variant_id"]} hidden><Input /></Form.Item>
                      <Form.Item name={[name, "catalog_name"]} hidden><Input /></Form.Item>
                      <Col xs={24} md={8}>
                        <Form.Item
                          name={[name, "item_name"]}
                          rules={[{ required: true, message: "Item name is required" }]}
                          style={{ marginBottom: 6 }}
                        >
                          {quotationMode ? (
                            <Input disabled />
                          ) : (
                            <AutoComplete
                              options={productOptions}
                              showSearch={{ onSearch: debouncedProductSearch }}
                              onSelect={(_: any, option: any) => handleProductSelect(index, option)}
                              notFoundContent={productLoading ? <Spin size="small" /> : null}
                              placeholder="Search catalog or type item"
                            />
                          )}
                        </Form.Item>
                        <Form.Item name={[name, "description"]} style={{ marginBottom: 8 }}>
                          <Input size="small" placeholder="Description (optional)" />
                        </Form.Item>
                        <Form.Item noStyle shouldUpdate>
                          {() => {
                            const row = form.getFieldValue(["items", name]) || {};
                            const linked = row.product_id && (quotationMode || row.item_name === row.catalog_name);
                            return linked ? <span className="dc-tag">From your catalogue</span> : null;
                          }}
                        </Form.Item>
                      </Col>
                      <Col xs={12} md={3}>
                        <Form.Item name={[name, "hsn_code"]} style={{ marginBottom: 8 }}>
                          <Input placeholder="HSN" maxLength={20} />
                        </Form.Item>
                      </Col>
                      <Col xs={12} md={3}>
                        <Form.Item
                          name={[name, "quantity"]}
                          style={{ marginBottom: 8 }}
                          extra={maxQty != null ? <Text type="secondary" style={{ fontSize: 11 }}>Pending: {formatQty(maxQty)}</Text> : undefined}
                          rules={[
                            { required: true, message: "Qty required" },
                            {
                              validator: async (_, v) => {
                                if (v == null || v === "") return;
                                if (Number(v) <= 0) throw new Error("Must be > 0");
                                if (maxQty != null && Number(v) > maxQty) {
                                  throw new Error(`Max ${formatQty(maxQty)}`);
                                }
                              },
                            },
                          ]}
                        >
                          <InputNumber
                            min={0.001}
                            max={maxQty}
                            step={1}
                            precision={3}
                            style={{ width: "100%" }}
                            placeholder="Qty"
                          />
                        </Form.Item>
                      </Col>
                      <Col xs={8} md={2}>
                        <Form.Item name={[name, "unit"]} style={{ marginBottom: 8 }}>
                          <Input placeholder="pcs" maxLength={32} />
                        </Form.Item>
                      </Col>
                      <Col xs={8} md={3}>
                        <Form.Item name={[name, "rate"]} style={{ marginBottom: 8 }}>
                          <InputNumber min={0} step={0.01} precision={2} style={{ width: "100%" }} placeholder="0.00" />
                        </Form.Item>
                      </Col>
                      <Col xs={6} md={4} style={{ textAlign: "right", paddingTop: 5 }}>
                        <Form.Item noStyle shouldUpdate>
                          {() => {
                            const row = form.getFieldValue(["items", name]) || {};
                            return <Text strong>{formatMoney(Number(row.quantity || 0) * Number(row.rate || 0))}</Text>;
                          }}
                        </Form.Item>
                      </Col>
                      <Col xs={2} md={1} style={{ textAlign: "right" }}>
                        <Tooltip title={fields.length <= 1 ? "A challan needs at least one item" : "Remove item"}>
                          <button
                            type="button"
                            className="qp-act del dc-item-del"
                            aria-label="Remove item"
                            disabled={fields.length <= 1}
                            onClick={() => remove(name)}
                          >
                            <DeleteOutlined />
                          </button>
                        </Tooltip>
                      </Col>
                    </Row>
                  );
                })}
                <Form.ErrorList errors={errors} />
                {!quotationMode && (
                  <button type="button" className="dc-add" onClick={() => add({})}>
                    <PlusOutlined /> Add an item
                  </button>
                )}
              </>
            )}
          </Form.List>

          <Form.Item noStyle shouldUpdate>
            {() => {
              const items = form.getFieldValue("items") || [];
              const qty = items.reduce((s: number, it: any) => s + Number(it?.quantity || 0), 0);
              const value = items.reduce(
                (s: number, it: any) => s + Number(it?.quantity || 0) * Number(it?.rate || 0),
                0,
              );
              return (
                <div className="dc-form-totals">
                  <span>
                    {items.length} item{items.length === 1 ? "" : "s"} · total qty <b>{formatQty(qty)}</b>
                  </span>
                  <span>
                    Goods value <b>{formatMoney(value)}</b>
                  </span>
                </div>
              );
            }}
          </Form.Item>

          <Form.Item name="notes" label="Notes">
            <Input.TextArea rows={2} placeholder="Any remarks to print on the challan" />
          </Form.Item>
          <div className="dc-foot-note">
            <InfoCircleOutlined /> A delivery challan is not a tax invoice — no GST is charged on it. Values are for reference only.
          </div>
        </Form>
        </div>
      </Spin>
      <div className="ip-pm-foot dc-form-foot">
        <button type="button" className="qp-btn ghost" onClick={onClose} disabled={saving}>
          Cancel
        </button>
        <button
          type="button"
          className="qp-btn primary"
          disabled={saving || initLoading || !!initError || !!noRemaining || deliveryMissing.length > 0}
          title={deliveryMissing.length ? "Add the delivery address first" : undefined}
          onClick={() => form.submit()}
        >
          {saving ? "Saving…" : isEdit ? "Save changes" : "Create challan"}
        </button>
      </div>
      <AddressFixModal open={!!fixTarget} target={fixTarget} onClose={() => setFixTarget(null)} onSaved={onAddressSaved} />
    </Modal>
  );
};

export default ChallanFormModal;
