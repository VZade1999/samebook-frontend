// Monthly register exports: an Excel workbook (register + summary) and a
// landscape PDF muster roll. Both read the same rows the Monthly tab shows.

import { downloadXlsx, XlsxCell, XlsxSheet } from "@/utils/xlsx";
import { DayStatus, LEGEND, WEEKDAYS, fmtMonth, statusMeta } from "../constants";

export interface MonthPerson {
  user_id: number;
  name: string;
  email?: string;
  employee_code?: string | null;
  designation?: string | null;
  joining_date?: string | null;
  shift_name?: string | null;
  stats?: any;
  total_minutes?: number;
}

export interface MonthExportInput {
  month: string; // YYYY-MM
  days: string[]; // every date of the month
  people: MonthPerson[];
  dayIndex: Map<any, Map<string, DayStatus>>;
  weeklyOffs: number[];
  company?: string | null;
}

/** Counted as a Remote day: punched in away from the office and not rejected. */
export const isRemoteDay = (d?: DayStatus | null) => !!d && d.work_mode === "REMOTE" && !!d.punch_in && !d.remote_rejected;

/** Register code for a day, e.g. "P", "L·R" (late, remote), "" for upcoming. */
export const dayCode = (d?: DayStatus | null) => {
  if (!d || d.status === "UPCOMING" || d.status === "NA") return "";
  const code = statusMeta(d.status).short;
  return isRemoteDay(d) ? `${code}·R` : code;
};

export const totalsFor = (p: MonthPerson) => {
  const s = p.stats || {};
  return {
    present: s.present ?? 0,
    late: s.late ?? 0,
    half: s.half_day ?? 0,
    absent: s.absent ?? 0,
    leave: s.on_leave ?? 0,
    remote: s.remote_days ?? 0,
    hours: Number(((s.total_worked_minutes || p.total_minutes || 0) / 60).toFixed(2)),
    overtime: Number(((s.overtime_minutes || 0) / 60).toFixed(2)),
    pct: s.attendance_percent ?? 0,
  };
};

/** Mix a "#RRGGBB" colour with white: 0 = white, 1 = the colour. */
const tint = (hex: string, amount: number) => {
  const h = hex.replace("#", "");
  const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mixed = c.map((v) => Math.round(255 - (255 - v) * amount));
  return "#" + mixed.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
};

const dayHead = (d: string) => `${Number(d.slice(8))} ${WEEKDAYS[new Date(d + "T00:00:00Z").getUTCDay()].slice(0, 2)}`;
const HEAD = "#EEF2FF";
const ink = "#1E293B";

// ── Excel ──────────────────────────────────────────────────────────────────

export function downloadMonthXlsx(x: MonthExportInput) {
  const head = (v: string): XlsxCell => ({ v, bold: true, fill: HEAD, center: true, color: ink });
  const title = `${x.company ? `${x.company} · ` : ""}Attendance register · ${fmtMonth(x.month)}`;

  const register: XlsxSheet = {
    name: "Register",
    rows: [
      [{ v: title, bold: true }],
      [],
      [
        head("Code"),
        head("Employee"),
        ...x.days.map((d) => {
          const off = x.weeklyOffs.includes(new Date(d + "T00:00:00Z").getUTCDay());
          return { v: dayHead(d), bold: true, center: true, fill: off ? "#F1F5F9" : HEAD, color: ink } as XlsxCell;
        }),
        head("P"),
        head("L"),
        head("HD"),
        head("A"),
        head("LV"),
        head("R"),
        head("Hours"),
        head("%"),
      ],
      ...x.people.map((p) => {
        const days = x.dayIndex.get(p.user_id) || new Map<string, DayStatus>();
        const t = totalsFor(p);
        return [
          p.employee_code || "",
          p.name || p.email || "",
          ...x.days.map((d) => {
            const day = days.get(d);
            const code = dayCode(day);
            if (!code || !day) return "";
            const m = statusMeta(day.status);
            return { v: code, center: true, fill: tint(m.color, 0.16), color: m.color, bold: isRemoteDay(day) } as XlsxCell;
          }),
          t.present,
          t.late,
          t.half,
          t.absent,
          t.leave,
          t.remote,
          t.hours,
          t.pct,
        ];
      }),
      [],
      ["Legend: " + LEGEND.map((s) => `${statusMeta(s).short} = ${statusMeta(s).label}`).join(", ") + ", ·R = worked Remote"],
    ],
    widths: [11, 24, ...x.days.map(() => 6), 5, 5, 5, 5, 5, 5, 8, 6],
    freeze: { rows: 3, cols: 2 },
  };

  const summary: XlsxSheet = {
    name: "Summary",
    rows: [
      [{ v: title, bold: true }],
      [],
      [
        "Code",
        "Employee",
        "Designation",
        "Joined",
        "Shift",
        "Present",
        "Late",
        "Half day",
        "Absent",
        "Leave",
        "Remote days",
        "Hours worked",
        "Overtime hours",
        "Attendance %",
      ].map(head),
      ...x.people.map((p) => {
        const t = totalsFor(p);
        return [
          p.employee_code || "",
          p.name || p.email || "",
          p.designation || "",
          p.joining_date || "",
          p.shift_name || "Default",
          t.present,
          t.late,
          t.half,
          t.absent,
          t.leave,
          t.remote,
          t.hours,
          t.overtime,
          t.pct,
        ];
      }),
    ],
    widths: [11, 24, 20, 12, 14, 9, 7, 9, 8, 8, 12, 13, 14, 13],
    freeze: { rows: 3, cols: 2 },
  };

  downloadXlsx(`attendance-${x.month}.xlsx`, [register, summary]);
}

// ── PDF muster roll ────────────────────────────────────────────────────────

const rgb = (hex: string): [number, number, number] => {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};

export async function downloadMonthPdf(x: MonthExportInput) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 24;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(`Attendance register · ${fmtMonth(x.month)}`, margin, 34);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(`${x.company ? `${x.company} · ` : ""}${x.people.length} employees · generated ${new Date().toLocaleDateString("en-IN")}`, margin, 48);

  const head = [["Employee", ...x.days.map((d) => `${Number(d.slice(8))}\n${WEEKDAYS[new Date(d + "T00:00:00Z").getUTCDay()].slice(0, 2)}`), "P", "L", "HD", "A", "LV", "R", "Hrs", "%"]];
  const body = x.people.map((p) => {
    const days = x.dayIndex.get(p.user_id) || new Map<string, DayStatus>();
    const t = totalsFor(p);
    return [
      `${p.name || p.email || ""}${p.employee_code ? `\n${p.employee_code}` : ""}`,
      ...x.days.map((d) => dayCode(days.get(d))),
      t.present,
      t.late,
      t.half,
      t.absent,
      t.leave,
      t.remote,
      Math.round(t.hours),
      `${t.pct}`,
    ];
  });

  const nameW = 92;
  const totW = 20;
  const dayW = (pageW - margin * 2 - nameW - totW * 8) / x.days.length;
  const columnStyles: Record<number, any> = { 0: { cellWidth: nameW, halign: "left", fontStyle: "bold" } };
  x.days.forEach((_, i) => (columnStyles[i + 1] = { cellWidth: dayW }));
  for (let i = 0; i < 8; i++) columnStyles[x.days.length + 1 + i] = { cellWidth: totW, fontStyle: "bold" };

  autoTable(doc, {
    head,
    body,
    startY: 60,
    margin: { left: margin, right: margin, bottom: 40 },
    theme: "grid",
    styles: { font: "helvetica", fontSize: 6.5, cellPadding: 2, halign: "center", valign: "middle", lineColor: [226, 232, 240], lineWidth: 0.4, textColor: [51, 65, 85] },
    headStyles: { fillColor: [238, 242, 255], textColor: [30, 41, 59], fontStyle: "bold", fontSize: 6.5 },
    columnStyles,
    didParseCell: (h: any) => {
      if (h.section !== "body") return;
      const col = h.column.index;
      if (col < 1 || col > x.days.length) return;
      const p = x.people[h.row.index];
      const day = x.dayIndex.get(p.user_id)?.get(x.days[col - 1]);
      if (!day || !dayCode(day)) return;
      const m = statusMeta(day.status);
      h.cell.styles.fillColor = rgb(tint(m.color, 0.16));
      h.cell.styles.textColor = rgb(m.color);
      if (isRemoteDay(day)) h.cell.styles.fontStyle = "bold";
    },
  });

  const pages = doc.getNumberOfPages();
  const legend = LEGEND.map((s) => `${statusMeta(s).short} ${statusMeta(s).label}`).join("   ") + "   ·R worked Remote";
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    const y = doc.internal.pageSize.getHeight() - 20;
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(legend, margin, y);
    doc.text(`Page ${i} of ${pages}`, pageW - margin, y, { align: "right" });
  }

  doc.save(`attendance-${x.month}.pdf`);
}
