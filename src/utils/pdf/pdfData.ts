// What the quotation and invoice PDFs read from a document: the seller (from
// the document's own snapshot), bank details, the totals rows (reconciled to
// the grand total) and the HSN-wise tax summary.

import { StorageService } from "@/storage";
import { docTaxesTransport, gstBase } from "@/utils/transportGst";
import { GST_STATE_CODES, getStateCodeFromGstin } from "@/utils/taxType";
import { amount, parseJson, pct, qty, stateWithCode } from "./pdfFormat";
import type { Column, ItemCell, Seller, TotalRow } from "./pdfKit";

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** The company saved at sign-in (name, logo…), if any. */
export const storedCompany = (): any => {
  try {
    return JSON.parse(new StorageService().getItem(StorageService.STORAGE_KEYS.COMPANY_DETAILS) || "null");
  } catch {
    return null;
  }
};

/** A company logo as a data URL, whichever shape the API sent (data URL, base64, Buffer JSON). */
export const logoDataUrl = (logo: any): string | null => {
  if (!logo) return null;
  if (typeof logo === "string") return logo.startsWith("data:image") ? logo : logo.length ? `data:image/png;base64,${logo}` : null;
  if (!Array.isArray(logo?.data) || !logo.data.length) return null;
  try {
    const bytes = new Uint8Array(logo.data);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const png = bytes[0] === 0x89 && bytes[1] === 0x50;
    const jpg = bytes[0] === 0xff && bytes[1] === 0xd8;
    return `data:${png ? "image/png" : jpg ? "image/jpeg" : "image/png"};base64,${btoa(binary)}`;
  } catch {
    return null;
  }
};

/** The seller as printed on the document (its business-details snapshot), falling back to the company. */
export const sellerFromSnapshot = (snapshot: unknown, company: any): Seller => {
  const s = parseJson(snapshot) || {};
  const lines =
    typeof s.businessAddress === "string"
      ? s.businessAddress
          .split("\n")
          .map((l: string) => l.trim())
          .filter(Boolean)
      : [];
  const extra = Array.isArray(s.businessMeta)
    ? s.businessMeta
        .filter((m: any) => m?.key && m?.value && m.key !== "undefined" && m.value !== "undefined")
        .map((m: any) => `${m.key}: ${m.value}`)
    : [];
  return {
    name: s.businessName || company?.name || "Your Company",
    lines,
    gstin: s.businessGST || company?.gst_no || null,
    phone: s.businessPhone || company?.primary_phone || null,
    email: s.businessEmail || company?.primary_email || null,
    extra,
    logo: logoDataUrl(company?.logo || s.logo),
  };
};

export const bankRows = (snapshot: unknown): [string, string][] => {
  const b = parseJson(snapshot) || {};
  const rows: [string, unknown][] = [
    ["Bank", b.bank_name],
    ["A/c holder", b.account_holder_name],
    ["A/c number", b.account_number],
    ["IFSC", b.ifsc_code],
    ["Branch", b.branch_name],
  ];
  return rows.filter(([, v]) => v !== null && v !== undefined && String(v).trim()).map(([k, v]) => [k, String(v).trim()]);
};

/**
 * "Maharashtra (27)": the place of supply saved on a quotation or invoice
 * (what its CGST + SGST / IGST split used). Older documents: the billing or
 * shipping address state, else the state in the customer's GSTIN.
 */
export const placeOfSupplyText = (data: any, billing?: any, shipping?: any): string | null => {
  const saved = String(data?.place_of_supply_code || "").trim();
  if (GST_STATE_CODES[saved]) return `${GST_STATE_CODES[saved]} (${saved})`;
  const state = String(billing?.state || shipping?.state || "").trim();
  if (state) return stateWithCode(state);
  const code = getStateCodeFromGstin(data?.customer_gst_number);
  return code ? `${GST_STATE_CODES[code]} (${code})` : null;
};

/** A line's value after its own discount. */
export const lineNet = (it: any) =>
  it?.total !== undefined && it?.total !== null ? num(it.total) : round2(num(it?.qty) * num(it?.rate) * (1 - num(it?.discount_percent) / 100));

/**
 * The items table of a quotation or invoice. With item discounts the customer
 * sees the list rate, the discount and the price per unit after it (net
 * rate); without any, the plain columns (more room for the item name).
 */
export const itemTable = (items: any[], cur: string): { cols: Column[]; rows: (string | ItemCell)[][] } => {
  const discounted = items.some((it) => num(it?.discount_percent) > 0);
  const netRate = (it: any) =>
    it?.discounted_rate !== undefined && it?.discounted_rate !== null ? num(it.discounted_rate) : num(it?.qty) ? lineNet(it) / num(it.qty) : num(it?.rate);
  const cols: Column[] = discounted
    ? [
        { header: "#", width: 22, align: "center" },
        { header: "ITEM & DESCRIPTION" },
        { header: "HSN/SAC", width: 54, align: "center" },
        { header: "QTY", width: 56, align: "right" },
        { header: `RATE (${cur})`, width: 64, align: "right" },
        { header: "DISC.", width: 40, align: "right" },
        { header: `NET RATE (${cur})`, width: 68, align: "right" },
        { header: `AMOUNT (${cur})`, width: 78, align: "right" },
      ]
    : [
        { header: "#", width: 24, align: "center" },
        { header: "ITEM & DESCRIPTION" },
        { header: "HSN/SAC", width: 58, align: "center" },
        { header: "QTY", width: 62, align: "right" },
        { header: `RATE (${cur})`, width: 76, align: "right" },
        { header: `AMOUNT (${cur})`, width: 86, align: "right" },
      ];
  const rows = items.map((it, i) => [
    String(i + 1),
    {
      content: it.description ? `${it.product_name || ""}\n${it.description}` : String(it.product_name || ""),
      name: String(it.product_name || "—"),
      sub: it.description || null,
    } as ItemCell,
    it.hsn_code || "—",
    `${qty(it.qty)}${it.unit ? ` ${it.unit}` : ""}`,
    amount(it.rate),
    ...(discounted ? [num(it.discount_percent) > 0 ? pct(it.discount_percent) : "—", amount(netRate(it))] : []),
    amount(lineNet(it)),
  ]);
  return { cols, rows };
};

/** A percentage for a label: 48.56 → "48.56%", 5 → "5%". */
const pctText = (v: number) => `${Number(v.toFixed(2))}%`;

/**
 * Where the price came from, for the customer: the list price (qty × rate),
 * the items' own discounts, the overall discount on top, and what's left to
 * tax. The stored discount_amount holds both discounts together, so the
 * overall one is what the items' net value exceeds the taxable value by
 * (also right for older documents that stored the subtotal after the item
 * discounts).
 */
export const discountBreakdown = (data: any, items: any[]) => {
  const gross = round2(items.reduce((s, it) => s + num(it?.qty ?? it?.quantity) * num(it?.rate ?? it?.price), 0));
  const itemsNet = round2(items.reduce((s, it) => s + lineNet(it), 0));
  const taxable = round2(num(data?.sub_total) - num(data?.discount_amount));
  const lineDiscount = Math.max(0, round2(gross - itemsNet));
  const overall = Math.max(0, round2(itemsNet - taxable));
  const saved = round2(lineDiscount + overall);
  return {
    /** Qty × rate, before any discount. */
    gross,
    /** Taken off by the items' own discounts. */
    lineDiscount,
    /** After the items' own discounts. */
    itemsNet,
    /** The overall discount on top, and its % of the items' net value (as entered on the form). */
    overall,
    overallPct: itemsNet > 0 ? (overall / itemsNet) * 100 : 0,
    /** Items' value after every discount (transport not included). */
    taxable,
    /** Both discounts together, and that as a % of the list price. */
    saved,
    savedPct: gross > 0 ? (saved / gross) * 100 : 0,
  };
};

/**
 * The overall discount % to show when a saved document is opened for editing
 * (the server keeps only the amount, together with the item discounts).
 */
export const overallDiscountPercent = (data: any) => {
  const b = discountBreakdown(data, Array.isArray(data?.items) ? data.items : []);
  return b.overall > 0.005 ? Number(b.overallPct.toFixed(2)) : 0;
};

/**
 * The totals rows, adding up to the grand total. With a discount the
 * customer sees where the price came from: the list price, the items' own
 * discounts, the overall discount, then the taxable value, GST, transport,
 * and a round-off line only when the stored figures need one. Transport that
 * carried GST (transport_gst) is part of the taxable value, so it is listed
 * before it; older documents list it after the GST.
 */
export const totalRows = (data: any, items: any[], money: (v: unknown) => string, minus = "−"): TotalRow[] => {
  const b = discountBreakdown(data, items);
  const taxable = b.taxable;
  const transport = num(data.transport_charges);
  const taxedTransport = transport > 0 && docTaxesTransport(data);
  const rows: TotalRow[] = [];
  if (b.lineDiscount > 0.005 || b.overall > 0.005) {
    rows.push({ label: "Total at list price", value: money(b.gross) });
    if (b.lineDiscount > 0.005) rows.push({ label: "Item discounts", value: `${minus} ${money(b.lineDiscount)}`, tone: "good" });
    if (b.lineDiscount > 0.005 && b.overall > 0.005) rows.push({ label: "Items total", value: money(b.itemsNet) });
    if (b.overall > 0.005) rows.push({ label: `Overall discount (${pctText(b.overallPct)})`, value: `${minus} ${money(b.overall)}`, tone: "good" });
  } else if (taxedTransport) {
    // Items total only when something is added to it; otherwise it equals the taxable value.
    rows.push({ label: "Items total", value: money(b.itemsNet) });
  }
  if (taxedTransport) rows.push({ label: "Transport", value: money(transport) });
  rows.push({ label: "Taxable value", value: money(gstBase(taxable, transport, taxedTransport)) });
  const cgst = num(data.cgst_amount);
  const sgst = num(data.sgst_amount);
  const igst = num(data.igst_amount);
  if (cgst > 0) rows.push({ label: `CGST @ ${pct(data.cgst_percent)}`, value: money(cgst) });
  if (sgst > 0) rows.push({ label: `SGST @ ${pct(data.sgst_percent)}`, value: money(sgst) });
  if (igst > 0) rows.push({ label: `IGST @ ${pct(data.igst_percent)}`, value: money(igst) });
  if (transport > 0 && !taxedTransport) rows.push({ label: "Transport", value: money(transport) });
  const off = round2(num(data.grand_total) - (taxable + cgst + sgst + igst + transport));
  if (Math.abs(off) >= 0.01) rows.push({ label: "Round off", value: `${off < 0 ? `${minus} ` : "+ "}${money(Math.abs(off))}` });
  return rows;
};

/**
 * HSN-wise tax summary (as Tally prints it): each HSN's share of the taxable
 * value and its tax, adjusted so the columns add up to the invoice's totals.
 * Transport that carried GST is shared out over the HSNs by value — it goes
 * with the goods it delivers (a composite supply). Null when no GST is charged.
 */
export const hsnSummary = (data: any, items: any[]) => {
  const tax = { cgst: num(data.cgst_amount), sgst: num(data.sgst_amount), igst: num(data.igst_amount) };
  if (tax.cgst + tax.sgst + tax.igst <= 0) return null;
  const intra = tax.igst <= 0;
  const groups = new Map<string, number>();
  items.forEach((it) => {
    const k = String(it?.hsn_code || "").trim() || "—";
    groups.set(k, (groups.get(k) || 0) + lineNet(it));
  });
  const itemsNet = [...groups.values()].reduce((s, v) => s + v, 0);
  const taxable = gstBase(round2(num(data.sub_total) - num(data.discount_amount)), data.transport_charges, docTaxesTransport(data));
  const share = itemsNet > 0 ? taxable / itemsNet : 0;
  const rows = [...groups.entries()].map(([hsn, net]) => ({ hsn, taxable: round2(net * share), cgst: 0, sgst: 0, igst: 0 }));
  const fix = (key: "taxable" | "cgst" | "sgst" | "igst", want: number) => {
    const sum = round2(rows.reduce((s, r) => s + r[key], 0));
    rows[rows.length - 1][key] = round2(rows[rows.length - 1][key] + want - sum);
  };
  fix("taxable", taxable);
  rows.forEach((r) => {
    r.cgst = round2((r.taxable * num(data.cgst_percent)) / 100);
    r.sgst = round2((r.taxable * num(data.sgst_percent)) / 100);
    r.igst = round2((r.taxable * num(data.igst_percent)) / 100);
  });
  fix("cgst", tax.cgst);
  fix("sgst", tax.sgst);
  fix("igst", tax.igst);
  const totalTax = round2(tax.cgst + tax.sgst + tax.igst);
  const head = intra
    ? ["HSN/SAC", "Taxable", `CGST ${pct(data.cgst_percent)}`, `SGST ${pct(data.sgst_percent)}`, "Total tax"]
    : ["HSN/SAC", "Taxable", `IGST ${pct(data.igst_percent)}`, "Total tax"];
  const body = rows.map((r) =>
    intra
      ? [r.hsn, amount(r.taxable), amount(r.cgst), amount(r.sgst), amount(r.cgst + r.sgst)]
      : [r.hsn, amount(r.taxable), amount(r.igst), amount(r.igst)],
  );
  if (rows.length > 1) {
    body.push(intra ? ["Total", amount(taxable), amount(tax.cgst), amount(tax.sgst), amount(totalTax)] : ["Total", amount(taxable), amount(tax.igst), amount(totalTax)]);
  }
  return { head, body, widths: intra ? [70, 66, 56, 56, 62] : [80, 80, 70, 70] };
};
