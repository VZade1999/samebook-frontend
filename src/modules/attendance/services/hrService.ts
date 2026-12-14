import api from "@/api/axios";

/** A browser location fix. */
export interface GeoFix {
  lat: number;
  lng: number;
  accuracy_m: number;
}

export interface OfficePayload {
  name: string;
  address?: string | null;
  latitude: number;
  longitude: number;
  radius_m: number;
  is_active?: boolean;
}

export interface ShiftPayload {
  name: string;
  shift_start: string;
  shift_end: string;
  grace_minutes: number;
  half_day_minutes: number;
  full_day_minutes: number;
  weekly_offs: number[];
  is_active?: boolean;
}

export interface LeaveTypePayload {
  name: string;
  code?: string | null;
  yearly_days?: number | null;
  is_paid: boolean;
  color?: string | null;
  is_active?: boolean;
  sort_order?: number;
}

export interface EmployeePayload {
  employee_code?: string | null;
  joining_date?: string | null;
  employment_type?: string | null;
  probation_end?: string | null;
  exit_date?: string | null;
  exit_reason?: string | null;
  office_id?: number | null;
  shift_id?: number | null;
  remote_rule?: string | null;
  onboarding_done?: string[];
}

export type Decision = "approve" | "reject";

/** Every call resolves to the response's `data` field. */
const data = <T = any>(p: Promise<any>): Promise<T> => p.then((r) => r.data?.data as T);

/** Offices, shifts, leave types, employees, approvals and punch fixes. */
export const hrService = {
  hrSettings: () => data(api.get("/attendance/hr-settings")),
  saveHrSettings: (p: { remote_policy?: string; onboarding_items?: string[] }) => data(api.put("/attendance/hr-settings", p)),

  offices: () => data<any[]>(api.get("/attendance/offices")),
  saveOffice: (id: number | null, p: OfficePayload) =>
    data(id ? api.put(`/attendance/offices/${id}`, p) : api.post("/attendance/offices", p)),
  removeOffice: (id: number) => api.delete(`/attendance/offices/${id}`).then((r) => r.data),
  locationCheck: (fix: GeoFix | null) => data(api.post("/attendance/location-check", fix ?? {})),

  shifts: () => data<any[]>(api.get("/attendance/shifts")),
  saveShift: (id: number | null, p: ShiftPayload) =>
    data(id ? api.put(`/attendance/shifts/${id}`, p) : api.post("/attendance/shifts", p)),
  removeShift: (id: number) => api.delete(`/attendance/shifts/${id}`).then((r) => r.data),

  leaveTypes: () => data<any[]>(api.get("/attendance/leave-types")),
  saveLeaveType: (id: number | null, p: LeaveTypePayload) =>
    data(id ? api.put(`/attendance/leave-types/${id}`, p) : api.post("/attendance/leave-types", p)),
  removeLeaveType: (id: number) => api.delete(`/attendance/leave-types/${id}`).then((r) => r.data),
  addCommonLeaveTypes: () => api.post("/attendance/leave-types/common").then((r) => r.data),

  employees: () => data(api.get("/attendance/employees")),
  saveEmployee: (userId: number, p: EmployeePayload) => data(api.put(`/attendance/employees/${userId}`, p)),

  approvals: () => data(api.get("/attendance/approvals")),
  decideLeave: (id: number, action: Decision | "revoke", note?: string) =>
    api.post(`/leave/${id}/${action}`, note ? { review_note: note } : {}).then((r) => r.data),
  cancelLeave: (id: number) => api.post(`/leave/${id}/cancel`).then((r) => r.data),
  balance: (year?: number) => data(api.get("/leave/balance", { params: year ? { year } : undefined })),

  requestFix: (p: { work_date: string; in_time: string; out_time: string; reason: string }) =>
    api.post("/attendance/corrections", p).then((r) => r.data),
  myFixes: () => data<any[]>(api.get("/attendance/corrections/my")),
  cancelFix: (id: number) => api.post(`/attendance/corrections/${id}/cancel`).then((r) => r.data),
  decideFix: (id: number, action: Decision, note?: string) =>
    api.post(`/attendance/corrections/${id}/${action}`, note ? { note } : {}).then((r) => r.data),
  decideRemote: (id: number, action: Decision, note?: string) =>
    api.post(`/attendance/remote/${id}/${action}`, note ? { note } : {}).then((r) => r.data),
};

/** The server's message from a failed call. */
export const errorText = (e: any, fallback = "Something went wrong") =>
  e?.response?.data?.message || e?.message || fallback;
