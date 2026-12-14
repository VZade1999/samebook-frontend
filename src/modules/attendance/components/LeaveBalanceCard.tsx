import React from "react";
import { Spin, Tooltip } from "antd";
import { WalletOutlined } from "@ant-design/icons";

export interface BalanceRow {
  leave_type_id: number;
  name: string;
  is_paid: boolean;
  quota: number | null;
  used: number;
  pending: number;
  available: number | null;
}

const PALETTE = ["#4F46E5", "#DC2626", "#059669", "#D97706", "#0891B2", "#7C3AED"];
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** This year's leave balance per type: used, waiting and left. */
const LeaveBalanceCard: React.FC<{ year: number; rows: BalanceRow[]; colors?: Record<number, string | null>; loading?: boolean }> = ({
  year,
  rows,
  colors = {},
  loading,
}) => {
  if (!loading && rows.length === 0) return null;
  return (
    <div className="att-card">
      <div className="att-card-header">
        <span className="att-card-icon"><WalletOutlined /></span>
        <div className="att-card-title">
          Leave balance
          <div className="att-card-sub">January – December {year} · waiting requests are held from the balance</div>
        </div>
      </div>
      <div className="att-card-body">
        {loading && rows.length === 0 ? (
          <div className="att-center"><Spin /></div>
        ) : (
          <div className="att-bal">
            {rows.map((r, i) => {
              const color = colors[r.leave_type_id] || PALETTE[i % PALETTE.length];
              const quota = r.quota ?? 0;
              const usedPct = quota ? Math.min(100, (r.used / quota) * 100) : 0;
              const pendPct = quota ? Math.min(100 - usedPct, (r.pending / quota) * 100) : 0;
              return (
                <div className="att-bal-row" key={r.leave_type_id}>
                  <div className="att-bal-top">
                    <span className="att-bal-name">
                      <span className="dot" style={{ background: color }} />
                      {r.name}
                      {!r.is_paid && <span className="att-mini-tag">Unpaid</span>}
                    </span>
                    <span className="att-bal-left">
                      {r.available === null ? (
                        <>No limit</>
                      ) : (
                        <>
                          <b style={{ color: r.available <= 0 ? "#DC2626" : undefined }}>{fmt(Math.max(0, r.available))}</b> of {fmt(quota)} left
                        </>
                      )}
                    </span>
                  </div>
                  {r.quota !== null && (
                    <Tooltip title={`${fmt(r.used)} used · ${fmt(r.pending)} waiting · ${fmt(Math.max(0, r.available ?? 0))} left`}>
                      <div className="att-bal-bar">
                        <span className="used" style={{ width: `${usedPct}%`, background: color }} />
                        <span className="pend" style={{ width: `${pendPct}%`, ["--c" as any]: color }} />
                      </div>
                    </Tooltip>
                  )}
                  <div className="att-bal-sub">
                    {fmt(r.used)} used{r.pending ? ` · ${fmt(r.pending)} waiting` : ""}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default LeaveBalanceCard;
