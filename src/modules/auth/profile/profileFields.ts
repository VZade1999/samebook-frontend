import type { Rule } from "antd/es/form";
import { StorageService } from "@/storage";

// ── What the server sends ───────────────────────────────────────────────────

export interface WorkInfo {
  designation: string | null;
  department: string | null;
  company: string | null;
  manager: { id: number; name: string; designation: string | null; email: string | null; phone: string | null } | null;
  employee: {
    employee_code: string | null;
    employment_type: string | null;
    joining_date: string | null;
    probation_end: string | null;
    exit_date: string | null;
    office: { id: number; name: string } | null;
    shift: { id: number; name: string; start: string; end: string } | null;
  } | null;
}

export interface Me {
  id: number;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  date_of_birth: string | null;
  gender: string | null;
  marital_status: string | null;
  blood_group: string | null;
  permanent_address: string | null;
  aadhar_no: string | null;
  pan_no: string | null;
  emergency_contact: string | null;
  bank_name: string | null;
  branch_name: string | null;
  account_number: string | null;
  account_type: string | null;
  ifsc_code: string | null;
  micr_code: string | null;
  salary_payment_mode: string | null;
  avatar: string | null;
  last_login: string | null;
  created_at: string | null;
  work?: WorkInfo;
}

// ── Choices ─────────────────────────────────────────────────────────────────

const opts = (xs: string[]) => xs.map((x) => ({ value: x, label: x }));
export const GENDERS = opts(["Male", "Female", "Other", "Prefer not to say"]);
export const MARITAL = opts(["Single", "Married", "Divorced", "Widowed", "Separated"]);
export const BLOOD = opts(["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]);
export const ACCOUNT_TYPES = opts(["Savings", "Current", "Salary", "NRE", "NRO"]);
export const PAY_MODES = opts(["Bank transfer", "Cheque", "Cash", "UPI"]);
export const EMPLOYMENT_LABEL: Record<string, string> = {
  FULL_TIME: "Full-time",
  PART_TIME: "Part-time",
  CONTRACT: "Contract",
  INTERN: "Intern",
};

/** A Select keeps showing an old free-text value that isn't one of the choices. */
export const withCurrent = (options: { value: string; label: string }[], current?: string | null) =>
  current && !options.some((o) => o.value.toLowerCase() === current.toLowerCase())
    ? [...options, { value: current, label: current }]
    : options;

// ── Checks (same rules as the server's profile.rules.ts) ────────────────────

const V_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const V_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
const verhoeffOk = (num: string) => {
  let c = 0;
  num.split("").reverse().map(Number).forEach((d, i) => (c = V_D[c][V_P[i % 8][d]]));
  return c === 0;
};

const check = (test: (v: string) => string | null): Rule => ({
  validator: (_r, raw) => {
    const v = String(raw ?? "").trim();
    if (!v) return Promise.resolve();
    const problem = test(v);
    return problem ? Promise.reject(new Error(problem)) : Promise.resolve();
  },
});

export const RULES = {
  phone: check((v) => {
    const d = v.replace(/\D/g, "");
    return /^\+?[\d\s()-]+$/.test(v) && d.length >= 8 && d.length <= 15 ? null : "8–15 digits, like 98765 43210";
  }),
  aadhaar: check((v) => {
    const d = v.replace(/[\s-]/g, "");
    if (!/^\d{12}$/.test(d)) return "Aadhaar has 12 digits";
    return /^[01]/.test(d) || !verhoeffOk(d) ? "This number doesn't look right — check the digits" : null;
  }),
  pan: check((v) => (/^[A-Z]{5}\d{4}[A-Z]$/.test(v.replace(/\s/g, "").toUpperCase()) ? null : "Like ABCDE1234F")),
  ifsc: check((v) => (/^[A-Z]{4}0[A-Z0-9]{6}$/.test(v.replace(/\s/g, "").toUpperCase()) ? null : "11 characters, like SBIN0001234")),
  micr: check((v) => (/^\d{9}$/.test(v.replace(/\s/g, "")) ? null : "9 digits")),
  account: check((v) => (/^\d{6,20}$/.test(v.replace(/[\s-]/g, "")) ? null : "6–20 digits")),
  max: (n: number): Rule => ({ max: n, message: `At most ${n} characters` }),
};

/** 0–4 for the strength bar, plus the one thing to fix (null = good enough). */
export const passwordStrength = (pw: string): { score: number; label: string; problem: string | null } => {
  let problem: string | null = null;
  if (pw.length < 8) problem = "Use at least 8 characters";
  else if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) problem = "Mix letters and numbers";
  else if (/^\s|\s$/.test(pw)) problem = "Don't start or end with a space";
  else if (new TextEncoder().encode(pw).length > 72) problem = "Use at most 72 characters";
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++;
  if (problem) score = Math.min(score, 1);
  const label = ["Too weak", "Weak", "Okay", "Good", "Strong"][score];
  return { score, label, problem };
};

// ── Hiding numbers ──────────────────────────────────────────────────────────

const dots = (n: number) => "•".repeat(Math.max(0, n));
export const maskAadhaar = (v?: string | null) => {
  const d = String(v || "").replace(/\D/g, "");
  return d.length >= 4 ? `•••• •••• ${d.slice(-4)}` : v || "";
};
export const maskPan = (v?: string | null) => {
  const s = String(v || "");
  return s.length >= 6 ? `${s.slice(0, 2)}${dots(s.length - 5)}${s.slice(-3)}` : s;
};
export const maskAccount = (v?: string | null) => {
  const s = String(v || "").replace(/\s/g, "");
  return s.length > 4 ? `${dots(Math.min(8, s.length - 4))} ${s.slice(-4)}` : s;
};

// ── How complete is it ──────────────────────────────────────────────────────

export type TabKey = "overview" | "personal" | "bank" | "security";

export interface Step {
  key: string;
  label: string;
  done: boolean;
  tab: TabKey;
  section: "about" | "contact" | "bank" | "photo";
}

export const stepsFor = (me: Me): Step[] => [
  { key: "photo", label: "Add a photo", done: !!me.avatar, tab: "overview", section: "photo" },
  { key: "dob", label: "Date of birth", done: !!me.date_of_birth, tab: "personal", section: "about" },
  { key: "phone", label: "Phone number", done: !!me.phone, tab: "personal", section: "contact" },
  { key: "emergency", label: "Emergency contact", done: !!me.emergency_contact, tab: "personal", section: "contact" },
  { key: "address", label: "Address", done: !!me.permanent_address, tab: "personal", section: "contact" },
  { key: "ids", label: "PAN and Aadhaar", done: !!(me.pan_no && me.aadhar_no), tab: "personal", section: "contact" },
  { key: "bank", label: "Salary bank account", done: !!(me.account_number && me.ifsc_code), tab: "bank", section: "bank" },
];

// ── Small helpers ───────────────────────────────────────────────────────────

export const fullName = (me: Pick<Me, "first_name" | "last_name">) =>
  [me.first_name, me.last_name].filter(Boolean).join(" ").trim();

export const fmtDate = (v?: string | null) => {
  if (!v) return "";
  const d = new Date(v.length === 10 ? `${v}T00:00:00` : v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

export const ago = (v?: string | null) => {
  if (!v) return "";
  const ms = Date.now() - new Date(v).getTime();
  if (Number.isNaN(ms)) return "";
  const m = Math.round(ms / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} day${d === 1 ? "" : "s"} ago`;
  return fmtDate(v);
};

/** "2 yr 3 mo" from a YYYY-MM-DD date to today. */
export const tenure = (from?: string | null) => {
  if (!from) return "";
  const a = new Date(`${from}T00:00:00`);
  const b = new Date();
  if (Number.isNaN(a.getTime()) || a > b) return "";
  let months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  if (b.getDate() < a.getDate()) months -= 1;
  const y = Math.floor(months / 12);
  const mo = months % 12;
  if (y === 0 && mo === 0) return "joined this month";
  return [y ? `${y} yr` : "", mo ? `${mo} mo` : ""].filter(Boolean).join(" ");
};

// ── Photo: square crop + shrink before upload ───────────────────────────────

/** Centre-crops to a square and shrinks to `size` px JPEG (~20–60 KB). */
export const shrinkPhoto = (file: File, size = 320): Promise<string> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - side) / 2;
      const sy = (img.naturalHeight - side) / 2;
      const out = Math.min(size, side);
      const canvas = document.createElement("canvas");
      canvas.width = out;
      canvas.height = out;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error("Your browser couldn't read that photo"));
        return;
      }
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, out, out);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, sx, sy, side, side, 0, 0, out, out);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.86));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That file isn't a photo we can read"));
    };
    img.src = url;
  });

// ── Keep the header in step ─────────────────────────────────────────────────

export const AVATAR_STORAGE_KEY = "user_avatar";
export const PROFILE_EVENT = "samebook:profile";

/**
 * Saves only what the header needs (name, email, phone, role, id) — never ID
 * or bank numbers — plus a small photo, then tells the header to redraw.
 */
export const syncHeader = (me: Me) => {
  const storage = new StorageService();
  let prev: any = {};
  try {
    prev = JSON.parse(storage.getItem(StorageService.STORAGE_KEYS.USER_DETAILS) || "{}");
  } catch {
    prev = {};
  }
  const slim = {
    id: prev.id ?? me.id,
    firstName: me.first_name ?? prev.firstName,
    lastName: me.last_name ?? "",
    email: me.email ?? prev.email,
    role: prev.role,
    phone: me.phone ?? "",
  };
  storage.setItem(StorageService.STORAGE_KEYS.USER_DETAILS, JSON.stringify(slim));
  try {
    if (me.avatar && me.avatar.length < 300_000) sessionStorage.setItem(AVATAR_STORAGE_KEY, me.avatar);
    else sessionStorage.removeItem(AVATAR_STORAGE_KEY);
  } catch {
    // storage full or blocked — the header just shows the icon
  }
  window.dispatchEvent(new Event(PROFILE_EVENT));
};
