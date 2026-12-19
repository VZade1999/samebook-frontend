import api from "@/api/axios";

/** What the "Add address" dialog is for: a document (its customer's address), or a customer's own address. */
export type AddressTarget =
  | { quotationId: number }
  | { challanId: number }
  | { customerId: number; addressId?: number | null; addressType?: "BILLING" | "SHIPPING" };

export interface AddressFields {
  address_line_1: string | null;
  address_line_2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country: string | null;
}

export interface AddressSide {
  address: AddressFields | null;
  address_id: number | null;
  missing: string[];
  empty: boolean;
}

export interface AddressView {
  customer: { id: number; name: string };
  document: { type: "quotation" | "challan"; id: number; number: string } | null;
  billing: AddressSide;
  shipping: AddressSide;
  same_as_billing: boolean;
  can_edit: boolean;
}

export interface AddressSaved {
  customer_id: number;
  quotation_id?: number | null;
  challan_ids?: number[];
  billing?: any;
  shipping?: any;
  /** Customer-only saves: the address-book row. */
  address?: any;
}

const query = (t: AddressTarget) =>
  "quotationId" in t
    ? { quotation_id: t.quotationId }
    : "challanId" in t
      ? { challan_id: t.challanId }
      : { customer_id: t.customerId, ...(t.addressId ? { address_id: t.addressId } : {}) };

export const addressService = {
  load: (t: AddressTarget) => api.get("/document-address", { params: query(t) }).then((r) => r.data?.data as AddressView),

  save: (t: AddressTarget, billing: AddressFields, shipping: AddressFields | null) => {
    const body =
      "customerId" in t
        ? { ...query(t), address_type: t.addressType, address: billing }
        : { ...query(t), billing, shipping };
    return api.post("/document-address", body).then((r) => {
      if (r.data?.success === false) throw Object.assign(new Error(r.data?.message || "The address wasn't saved"), { response: r });
      return { message: r.data?.message as string, data: r.data?.data as AddressSaved };
    });
  },
};

/** The server's sentence for a failed call, else a fallback. */
export const addressError = (e: any, fallback = "The address wasn't saved — please try again") =>
  e?.response?.data?.message || e?.message || fallback;
