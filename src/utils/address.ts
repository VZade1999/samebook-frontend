// Customer addresses on documents — the same rule the server uses
// (customer-backend.service/src/common/address.rules.ts). A quotation may go
// out without one; a delivery challan and an invoice need it complete:
// address line, city, state and PIN code. An empty country means India; an
// address abroad needs only a line and a city.

const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";

/** Snapshots arrive as JSON text, sometimes twice over. */
export const parseAddress = (v: unknown): any => {
  let p: any = v;
  try {
    while (typeof p === "string") p = JSON.parse(p);
  } catch {
    return null;
  }
  return p && typeof p === "object" ? p : null;
};

export const isIndia = (country: unknown) => blank(country) || /^(india|bharat|in|ind)$/i.test(String(country).trim());

const REQUIRED: [string, string][] = [
  ["address_line_1", "address line"],
  ["city", "city"],
  ["state", "state"],
  ["postal_code", "PIN code"],
];

/** What an address is missing, in words; [] when complete. */
export const missingAddress = (snapshot: unknown): string[] => {
  const a = parseAddress(snapshot);
  if (!a) return REQUIRED.map(([, label]) => label);
  const need = isIndia(a.country) ? REQUIRED : REQUIRED.slice(0, 2);
  return need.filter(([k]) => blank(a[k])).map(([, label]) => label);
};

export const addressComplete = (snapshot: unknown) => missingAddress(snapshot).length === 0;

/** No address at all, as opposed to one with gaps. */
export const addressEmpty = (snapshot: unknown) => {
  const a = parseAddress(snapshot);
  return !a || ["address_line_1", "address_line_2", "city", "state", "postal_code"].every((k) => blank(a[k]));
};

/** Where goods go: the delivery address, or the billing one when none was given. */
export const shipTo = (shipping: unknown, billing: unknown) => (addressEmpty(shipping) ? billing : shipping);

/** "a", "a and b", "a, b and c". */
export const andList = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** One line for a note: "Plot 4, Pune, Maharashtra – 411019". */
export const addressText = (snapshot: unknown) => {
  const a = parseAddress(snapshot);
  if (!a) return "";
  const place = [a.city, a.state].filter((x) => !blank(x)).join(", ") + (!blank(a.postal_code) ? ` – ${String(a.postal_code).trim()}` : "");
  return [a.address_line_1, a.address_line_2, place.replace(/^ – /, "")].filter((x) => !blank(x)).join(", ");
};

/** Who may fill in an address (any one of these) — mirrors the server's MAY_FIX_ADDRESS. */
export const MAY_FIX_ADDRESS = ["quotations.edit", "challans.create", "invoices.create", "customers.edit"];

/** A 6-digit Indian PIN code (spaces and dashes allowed while typing). */
export const pinOk = (v: unknown) => /^[1-9]\d{5}$/.test(String(v ?? "").replace(/[\s-]/g, ""));
