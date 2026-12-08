// Quotations, invoices, customers and tasks inside chat: the cards under
// messages, the "#" picker, and which kinds this person may link.
import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CheckSquareOutlined, FileDoneOutlined, FileTextOutlined, LockOutlined, RightOutlined, ShopOutlined, StopOutlined } from "@ant-design/icons";
import { useAccess } from "@/permissions/useAccess";
import { useModules } from "@/session/useModules";
import { type RecordCard, type RecordRef, type RecordType, RECORD_NAME, RECORD_PERMISSION, RECORD_TYPES, chatApi, refKey, rupees, shortDate } from "./api";

export const RECORD_ICON: Record<RecordType, React.ReactNode> = {
  quotation: <FileTextOutlined />,
  invoice: <FileDoneOutlined />,
  customer: <ShopOutlined />,
  task: <CheckSquareOutlined />,
};

/** The kinds of record this person may link (tasks only while the Tasks add-on is on). */
export const useRecordTypes = (): RecordType[] => {
  const { can } = useAccess();
  const { hasModule } = useModules();
  return useMemo(() => RECORD_TYPES.filter((t) => can(RECORD_PERMISSION[t]) && (t !== "task" || hasModule("tasks"))), [can, hasModule]);
};

// ── cards: fetched once per record, shared by every message, kept a minute ──

const TTL = 60_000;
const cache = new Map<string, { at: number; card: RecordCard }>();
const waiting = new Map<string, ((c: RecordCard | null) => void)[]>();
let timer: number | null = null;

const flush = () => {
  timer = null;
  const keys = [...waiting.keys()].slice(0, 30);
  if (!keys.length) return;
  const handlers = keys.map((k) => [k, waiting.get(k)!] as const);
  keys.forEach((k) => waiting.delete(k));
  if (waiting.size) timer = window.setTimeout(flush, 0);
  chatApi
    .cards(keys)
    .then((cards) => {
      const byKey = new Map(cards.map((c) => [refKey(c), c]));
      for (const [k, fns] of handlers) {
        const card = byKey.get(k) || null;
        if (card) cache.set(k, { at: Date.now(), card });
        fns.forEach((fn) => fn(card));
      }
    })
    .catch(() => handlers.forEach(([, fns]) => fns.forEach((fn) => fn(null))));
};

const cardFor = (key: string): Promise<RecordCard | null> => {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.card);
  return new Promise((resolve) => {
    waiting.set(key, [...(waiting.get(key) || []), resolve]);
    // Cards asked for in the same moment (a page of messages) go in one request.
    if (!timer) timer = window.setTimeout(flush, 30);
  });
};

/** Drops cached cards, e.g. after a task was made, so the next look is fresh. */
export const forgetCard = (key: string) => cache.delete(key);

const useCards = (refs: RecordRef[]) => {
  const keys = refs.map(refKey).join(",");
  const [cards, setCards] = useState<Record<string, RecordCard | null | undefined>>(() => {
    const now: Record<string, RecordCard> = {};
    refs.forEach((r) => {
      const hit = cache.get(refKey(r));
      if (hit) now[refKey(r)] = hit.card;
    });
    return now;
  });
  useEffect(() => {
    let alive = true;
    for (const k of keys.split(",").filter(Boolean)) {
      cardFor(k).then((c) => alive && setCards((cur) => (cur[k] === c ? cur : { ...cur, [k]: c })));
    }
    return () => {
      alive = false;
    };
  }, [keys]);
  return cards;
};

// ── how a card looks ───────────────────────────────────────────────────────

const STATUS: Record<RecordType, Record<string, [string, string]>> = {
  quotation: {
    draft: ["Draft", "grey"],
    sent: ["Sent", "blue"],
    approved: ["Approved", "green"],
    invoiced: ["Invoiced", "teal"],
    rejected: ["Rejected", "red"],
    expired: ["Expired", "amber"],
  },
  invoice: { unpaid: ["Unpaid", "amber"], partial: ["Part paid", "blue"], paid: ["Paid", "green"], cancelled: ["Cancelled", "grey"] },
  task: { TODO: ["To do", "grey"], IN_PROGRESS: ["In progress", "blue"], IN_REVIEW: ["In review", "violet"], DONE: ["Done", "green"], ON_HOLD: ["On hold", "amber"] },
  customer: { BUSINESS: ["Business", "grey"], INDIVIDUAL: ["Individual", "grey"] },
};
const PRIORITY: Record<string, string> = { LOW: "Low", NORMAL: "", HIGH: "High priority", URGENT: "Urgent" };

const Pill: React.FC<{ type: RecordType; status?: string | null }> = ({ type, status }) => {
  if (!status) return null;
  const [text, tone] = STATUS[type][status] || [status.replace(/_/g, " ").toLowerCase(), "grey"];
  return <span className={`cx-rc-pill ${tone}`}>{text}</span>;
};

/** The facts line under a card's title. */
const facts = (c: RecordCard): React.ReactNode[] => {
  const out: React.ReactNode[] = [];
  const late = (text: string) => <span className="late">{text}</span>;
  if (c.type === "quotation") {
    if (c.amount != null) out.push(<b key="a">{rupees(c.amount)}</b>);
    if (c.due) out.push(c.overdue ? late(`Validity ended ${shortDate(c.due)}`) : `Valid till ${shortDate(c.due)}`);
    else if (c.date) out.push(shortDate(c.date));
  } else if (c.type === "invoice") {
    if (c.amount != null) out.push(<b key="a">{rupees(c.amount)}</b>);
    if (c.balance && c.status !== "paid" && c.status !== "cancelled" && c.balance !== c.amount) out.push(`${rupees(c.balance)} due`);
    if (c.due && c.status !== "paid" && c.status !== "cancelled") out.push(c.overdue ? late(`Overdue since ${shortDate(c.due)}`) : `Due ${shortDate(c.due)}`);
    else if (c.date) out.push(shortDate(c.date));
  } else if (c.type === "task") {
    out.push(c.assignee || "Unassigned");
    if (c.due) out.push(c.overdue ? late(`Overdue · ${shortDate(c.due)}`) : `Due ${shortDate(c.due)}`);
    if (c.priority && PRIORITY[c.priority]) out.push(PRIORITY[c.priority]);
  } else if (c.sub) out.push(c.sub);
  return out;
};

/** One card under a message: opens the record (Ctrl/⌘-click for a new tab). */
export const RecordCardView: React.FC<{ r: RecordRef; card: RecordCard | null | undefined }> = ({ r, card }) => {
  const name = RECORD_NAME[r.type];
  if (!card || card.access !== "ok" || !card.link) {
    const locked = card?.access === "locked";
    const missing = card?.access === "missing";
    return (
      <div className={`cx-rc t-${r.type} off`} aria-busy={card === undefined}>
        <span className="cx-rc-icon">{locked ? <LockOutlined /> : missing ? <StopOutlined /> : RECORD_ICON[r.type]}</span>
        <span className="cx-rc-body">
          <span className="cx-rc-kind">
            <span className="cx-rc-type">{name} · </span>
            <b>{r.label}</b>
          </span>
          <span className="cx-rc-sub">
            {card === undefined ? <i className="cx-rc-skel" /> : locked ? card.note || `You don't have access to this ${name.toLowerCase()}` : missing ? `This ${name.toLowerCase()} was deleted` : "Couldn't load it"}
          </span>
        </span>
      </div>
    );
  }
  const line = facts(card);
  const title = card.type === "customer" ? card.label : card.title;
  return (
    <Link to={card.link} className={`cx-rc t-${card.type}`} onClick={(e) => e.stopPropagation()} title={`Open ${name.toLowerCase()} ${card.label}`}>
      <span className="cx-rc-icon">{RECORD_ICON[card.type]}</span>
      <span className="cx-rc-body">
        <span className="cx-rc-kind">
          {card.type === "customer" ? (
            name
          ) : (
            <>
              <span className="cx-rc-type">{name} · </span>
              <b>{card.label}</b>
            </>
          )}
          <Pill type={card.type} status={card.status} />
        </span>
        {title && <span className="cx-rc-title">{title}</span>}
        {card.type === "customer" && card.title && <span className="cx-rc-sub">{card.title}</span>}
        {line.length > 0 && (
          // Each fact carries its own "·" in front; the one starting a wrapped line is clipped away.
          <span className="cx-rc-facts">
            <span className="cx-rc-facts-in">
              {line.map((x, i) => (
                <span key={i}>{x}</span>
              ))}
            </span>
          </span>
        )}
      </span>
      <RightOutlined className="cx-rc-go" aria-hidden />
    </Link>
  );
};

/** The cards for a message's records. */
export const RecordCards: React.FC<{ refs: RecordRef[] }> = ({ refs }) => {
  const cards = useCards(refs);
  if (!refs.length) return null;
  return (
    <div className="cx-rcs">
      {refs.map((r) => (
        <RecordCardView key={refKey(r)} r={r} card={cards[refKey(r)]} />
      ))}
    </div>
  );
};

// ── the "#" picker ─────────────────────────────────────────────────────────

/** Results of the "#" search, newest first within each kind. */
export const RecordPickList: React.FC<{
  query: string;
  hits: RecordCard[];
  loading: boolean;
  index: number;
  onPick: (c: RecordCard) => void;
  onHover: (i: number) => void;
  types: RecordType[];
}> = ({ query, hits, loading, index, onPick, onHover, types }) => (
  <div className="cx-rec-pop" role="listbox" aria-label="Link a record">
    <div className="cx-rec-head">
      {query ? (
        <>
          Records matching <b>“{query}”</b>
        </>
      ) : (
        <>Link a {types.map((t) => RECORD_NAME[t].toLowerCase()).join(", ").replace(/, ([^,]*)$/, " or $1")} — type to search</>
      )}
      {loading && <i className="cx-rc-skel sm" />}
    </div>
    {hits.length === 0 && !loading ? (
      <div className="cx-rec-empty">{query ? "Nothing matches. Try a number or a customer's name." : "Nothing here yet."}</div>
    ) : (
      <ul>
        {hits.map((c, i) => (
          <li key={refKey(c)} role="option" aria-selected={i === index}>
            <button type="button" className={i === index ? "on" : undefined} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => onHover(i)} onClick={() => onPick(c)}>
              <span className={`cx-rc-icon sm t-${c.type}`}>{RECORD_ICON[c.type]}</span>
              <span className="cx-rec-text">
                <b>{c.label}</b>
                <em>{c.type === "customer" ? c.sub || c.title || "Customer" : c.title || RECORD_NAME[c.type]}</em>
              </span>
              <span className="cx-rec-side">
                <Pill type={c.type} status={c.status} />
                {c.amount != null && <em>{rupees(c.amount)}</em>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    )}
    <div className="cx-rec-foot">
      <kbd>↑</kbd>
      <kbd>↓</kbd> choose · <kbd>Enter</kbd> link · <kbd>Esc</kbd> close
    </div>
  </div>
);
