import React, { useEffect, useMemo, useState } from "react";
import { Modal, message as toast } from "antd";
import { CheckOutlined, MessageOutlined, SearchOutlined, SendOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { type ChatPerson, type ChatSummary, type RecordRef, RECORD_NAME, apiError, chatApi, clientId } from "./api";
import { Avatar } from "./ChatBits";
import { RecordCards } from "./ChatRecords";
import "./chat.scss";

/** Share to at most this many chats at once. */
const MAX_TARGETS = 5;

interface Target {
  key: string;
  title: string;
  sub: string;
  group: boolean;
  color: string | null;
  personId: number | null;
  convId: number | null;
}

/** Pick chats (or colleagues) and send them this record as a card, with an optional note. */
const ShareToChatModal: React.FC<{ record: RecordRef; onClose: () => void }> = ({ record, onClose }) => {
  const navigate = useNavigate();
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const name = RECORD_NAME[record.type].toLowerCase();

  useEffect(() => {
    let alive = true;
    // One after the other: each request may cost a database connection.
    (async () => {
      try {
        const list = await chatApi.conversations();
        if (alive) setChats(list);
      } catch {
        if (alive) setChats([]);
      }
      try {
        const ps = await chatApi.people();
        if (alive) setPeople(ps);
      } catch {
        // chats alone still work
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  /** Your chats first (most recent on top), then colleagues you haven't chatted with yet. */
  const targets = useMemo<Target[]>(() => {
    const out: Target[] = [];
    const talkedTo = new Set<number>();
    for (const c of chats || []) {
      if (c.kind === "DIRECT" && c.other) {
        talkedTo.add(c.other.id);
        if (!c.other.active) continue;
      }
      out.push({
        key: `c${c.id}`,
        title: c.title,
        sub: c.kind === "GROUP" ? `Group · ${c.member_count} people` : c.other?.designation || "1-to-1 chat",
        group: c.kind === "GROUP",
        color: c.color,
        personId: c.other?.id ?? null,
        convId: c.id,
      });
    }
    for (const p of people) {
      if (p.is_me || talkedTo.has(p.id)) continue;
      out.push({ key: `u${p.id}`, title: p.name, sub: [p.designation, p.department].filter(Boolean).join(" · ") || p.email, group: false, color: null, personId: p.id, convId: null });
    }
    return out;
  }, [chats, people]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? targets.filter((t) => t.title.toLowerCase().includes(s) || t.sub.toLowerCase().includes(s)) : targets;
  }, [targets, q]);

  const toggle = (key: string) =>
    setPicked((cur) => {
      if (cur.includes(key)) return cur.filter((k) => k !== key);
      if (cur.length >= MAX_TARGETS) {
        toast.info(`Share with at most ${MAX_TARGETS} chats at a time.`);
        return cur;
      }
      return [...cur, key];
    });

  const share = async () => {
    if (!picked.length) return;
    setBusy(true);
    const done: { id: number; title: string }[] = [];
    const failed: string[] = [];
    let label = record.label;
    for (const key of picked) {
      const t = targets.find((x) => x.key === key);
      if (!t) continue;
      try {
        const convId = t.convId ?? (await chatApi.openDirect(t.personId!)).id;
        const saved = await chatApi.send(convId, { body: note.trim(), refs: [{ type: record.type, id: record.id }], client_id: clientId() });
        label = saved.refs?.[0]?.label || label; // the server's own label for it
        done.push({ id: convId, title: t.title });
      } catch (e) {
        failed.push(`${t.title}: ${apiError(e, "couldn't send")}`);
      }
    }
    setBusy(false);
    if (done.length) {
      const first = done[0];
      toast.success({
        key: "cx-shared",
        duration: 5,
        content: (
          <span>
            Shared {RECORD_NAME[record.type].toLowerCase()} {label} with {done.length === 1 ? first.title : `${done.length} chats`}.{" "}
            <a
              onClick={() => {
                toast.destroy("cx-shared");
                navigate(`/app/chat?c=${first.id}`);
              }}
            >
              Open chat
            </a>
          </span>
        ),
      });
    }
    if (failed.length) {
      toast.error(failed.join(" · "));
      setPicked((cur) => cur.filter((k) => !done.some((d) => k === `c${d.id}`)));
      return;
    }
    onClose();
  };

  return (
    <Modal open onCancel={() => !busy && onClose()} footer={null} width={520} title={null} rootClassName="cx-portal cx-modal cx-share" centered destroyOnHidden>
      <div className="cx-modal-head">
        <span className="cx-modal-icon">
          <MessageOutlined />
        </span>
        <div>
          <h2>Share in chat</h2>
          <p>
            Everyone in the chat sees this {name} as a card. People whose role can’t open {name}s see only its {record.type === "customer" ? "name" : "number"}.
          </p>
        </div>
      </div>

      <div className="cx-share-preview">
        <RecordCards refs={[record]} />
      </div>

      <label className="cx-field">
        <span>
          Add a message <em>(optional)</em>
        </span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} rows={2} placeholder={`e.g. Please check this ${name} before 5 pm`} />
      </label>

      <div className="cx-field">
        <span>
          Send to <em>{picked.length ? `${picked.length} picked` : `up to ${MAX_TARGETS}`}</em>
        </span>
        <div className="cx-pick">
          <label className="cx-search">
            <SearchOutlined />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats and colleagues" autoFocus aria-label="Search chats and colleagues" />
          </label>
          <ul className="cx-pick-list">
            {chats === null ? (
              <li className="cx-pick-empty">Loading your chats…</li>
            ) : (
              shown.map((t) => {
                const on = picked.includes(t.key);
                return (
                  <li key={t.key}>
                    <button type="button" className={on ? "on" : undefined} onClick={() => toggle(t.key)} aria-pressed={on}>
                      <Avatar name={t.title} id={t.personId} group={t.group} color={t.color} />
                      <span className="cx-pick-text">
                        <b>{t.title}</b>
                        <em>{t.sub}</em>
                      </span>
                      <span className={`cx-check${on ? " on" : ""}`}>{on && <CheckOutlined />}</span>
                    </button>
                  </li>
                );
              })
            )}
            {chats !== null && !shown.length && <li className="cx-pick-empty">{targets.length ? "No chat or colleague matches that search." : "You're the only one in your company so far."}</li>}
          </ul>
        </div>
      </div>

      <div className="cx-modal-foot">
        <button type="button" className="cx-btn" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="cx-btn primary" onClick={share} disabled={busy || !picked.length}>
          <SendOutlined /> {busy ? "Sending…" : picked.length > 1 ? `Send to ${picked.length} chats` : "Send"}
        </button>
      </div>
    </Modal>
  );
};

export default ShareToChatModal;
