import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Popover, message as toast } from "antd";
import { CloseOutlined, EditOutlined, LoadingOutlined, NumberOutlined, PaperClipOutlined, RollbackOutlined, SendOutlined, SmileOutlined, WarningOutlined } from "@ant-design/icons";
import {
  type Attachment,
  type ChatDetail,
  type ChatMessage,
  type RecordCard,
  type RecordRef,
  type RecordType,
  MAX_FILES,
  MAX_FILE_MB,
  MAX_REFS,
  apiError,
  chatApi,
  messagePreview,
  refKey,
  sizeText,
  uploadChatFile,
} from "./api";
import { Avatar, EMOJI, fileIcon } from "./ChatBits";
import { RecordPickList } from "./ChatRecords";
import { chatLive } from "./live";

export interface Outgoing {
  body: string;
  mentions: number[];
  files: { key: string; name: string; mime: string; width?: number; height?: number }[];
  localFiles: Attachment[];
  refs: RecordRef[];
}

/** Unsent text per chat (and the records linked in it), kept while you switch between chats. */
const drafts = new Map<number, string>();
const draftRefs = new Map<number, Map<string, RecordRef>>();

/** Records written inline as "#QT/0381" that are still in the text. */
const inlineRefs = (body: string, refs: Iterable<RecordRef>) => [...refs].filter((r) => body.includes(`#${r.label}`));

const kindOfMime = (mime: string, name: string) => {
  if (/^image\//.test(mime)) return "image";
  if (mime === "application/pdf" || /\.pdf$/i.test(name)) return "pdf";
  if (/\.(docx?|odt|rtf)$/i.test(name)) return "doc";
  if (/\.(xlsx?|ods|csv)$/i.test(name)) return "sheet";
  if (/\.(pptx?|odp)$/i.test(name)) return "slides";
  if (/\.(zip|rar|7z|tar|gz)$/i.test(name)) return "archive";
  if (/^video\//.test(mime)) return "video";
  if (/^audio\//.test(mime)) return "audio";
  if (/^text\//.test(mime)) return "text";
  return "other";
};

const ChatComposer: React.FC<{
  conv: ChatDetail;
  me: number | null;
  replyTo: ChatMessage | null;
  editing: ChatMessage | null;
  onCancelReply: () => void;
  onCancelEdit: () => void;
  onSend: (o: Outgoing) => void;
  /** refs is only sent when the linked records changed. */
  onSaveEdit: (m: ChatMessage, body: string, mentions: number[], refs?: RecordRef[]) => void;
  /** Files dropped on the chat or pasted elsewhere. */
  incoming: File[] | null;
  onIncomingTaken: () => void;
  focusKey: number;
  /** Kinds of record this person may link with "#" (none = no picker). */
  recordTypes: RecordType[];
}> = ({ conv, me, replyTo, editing, onCancelReply, onCancelEdit, onSend, onSaveEdit, incoming, onIncomingTaken, focusKey, recordTypes }) => {
  const [text, setText] = useState(() => drafts.get(conv.id) || "");
  const [files, setFiles] = useState<Attachment[]>([]);
  const [picked, setPicked] = useState<Map<number, string>>(new Map());
  const [mention, setMention] = useState<{ query: string; start: number; index: number } | null>(null);
  const [refs, setRefs] = useState<Map<string, RecordRef>>(() => new Map(draftRefs.get(conv.id) || []));
  const [rec, setRec] = useState<{ query: string; start: number; index: number } | null>(null);
  const [recHits, setRecHits] = useState<RecordCard[]>([]);
  const [recLoading, setRecLoading] = useState(false);
  const recCache = useRef(new Map<string, RecordCard[]>());
  /** Where a "#" was dismissed with Esc, so it doesn't pop up again while typing on. */
  const recDismissed = useRef<number | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const aborts = useRef(new Map<string, AbortController>());

  const others = useMemo(() => conv.members.filter((m) => !m.is_me), [conv.members]);
  const memberIds = useMemo(() => conv.members.map((m) => m.user_id), [conv.members]);

  // Switching chats: keep this chat's draft, load the next one's.
  useEffect(() => {
    setText(editing ? editing.body || "" : drafts.get(conv.id) || "");
    setFiles([]);
    setPicked(new Map());
    setMention(null);
    setRefs(new Map(draftRefs.get(conv.id) || []));
    setRec(null);
    recCache.current.clear();
    recDismissed.current = null;
    return () => {
      aborts.current.forEach((c) => c.abort());
      aborts.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conv.id]);

  useEffect(() => {
    if (!editing) return;
    setText(editing.body || "");
    const known = new Map<number, string>();
    for (const id of editing.mentions || []) {
      const m = conv.members.find((x) => x.user_id === id);
      if (m) known.set(id, m.name);
    }
    setPicked(known);
    setRefs(new Map((editing.refs || []).map((r) => [refKey(r), r])));
    window.setTimeout(() => {
      const el = area.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }, 0);
  }, [editing, conv.members]);

  useEffect(() => {
    area.current?.focus();
  }, [focusKey, replyTo]);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  const addFiles = useCallback(
    (list: File[]) => {
      if (editing) {
        toast.info("Finish editing first, then attach files to a new message.");
        return;
      }
      const room = MAX_FILES - files.length;
      if (room <= 0) {
        toast.error(`At most ${MAX_FILES} files in one message.`);
        return;
      }
      const take = list.slice(0, room);
      if (list.length > room) toast.warning(`Only the first ${room} file${room === 1 ? "" : "s"} were added (at most ${MAX_FILES} per message).`);
      const fresh: Attachment[] = [];
      for (const file of take) {
        if (file.size > MAX_FILE_MB * 1024 * 1024) {
          toast.error(`"${file.name}" is over ${MAX_FILE_MB} MB.`);
          continue;
        }
        if (!file.size) {
          toast.error(`"${file.name}" is empty.`);
          continue;
        }
        const local = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
        const isPic = /^image\/(png|jpe?g|gif|webp|bmp|avif)$/.test(file.type);
        fresh.push({ local, file, progress: 0, name: file.name || "file", mime: file.type || "application/octet-stream", preview: isPic ? URL.createObjectURL(file) : undefined });
      }
      if (!fresh.length) return;
      setFiles((cur) => [...cur, ...fresh]);
      for (const f of fresh) {
        const ctrl = new AbortController();
        aborts.current.set(f.local, ctrl);
        uploadChatFile(conv.id, f.file, (pct) => setFiles((cur) => cur.map((x) => (x.local === f.local ? { ...x, progress: pct } : x))), ctrl.signal)
          .then((r) => setFiles((cur) => cur.map((x) => (x.local === f.local ? { ...x, ...r, progress: 100 } : x))))
          .catch((e) => {
            if (ctrl.signal.aborted) return;
            setFiles((cur) => cur.map((x) => (x.local === f.local ? { ...x, error: apiError(e, "Upload failed") } : x)));
          })
          .finally(() => aborts.current.delete(f.local));
      }
    },
    [conv.id, editing, files.length],
  );

  useEffect(() => {
    if (!incoming?.length) return;
    addFiles(incoming);
    onIncomingTaken();
  }, [incoming, addFiles, onIncomingTaken]);

  const removeFile = (local: string) => {
    aborts.current.get(local)?.abort();
    setFiles((cur) => {
      const f = cur.find((x) => x.local === local);
      if (f?.preview) URL.revokeObjectURL(f.preview);
      return cur.filter((x) => x.local !== local);
    });
  };

  // ── @mentions ────────────────────────────────────────────────────────────
  const matches = useMemo(() => {
    if (!mention) return [];
    const q = mention.query.toLowerCase();
    return others.filter((m) => m.name.toLowerCase().includes(q)).slice(0, 6);
  }, [mention, others]);

  const findMention = (value: string, caret: number) => {
    const before = value.slice(0, caret);
    const at = before.lastIndexOf("@");
    if (at < 0 || (at > 0 && !/\s|[([{]/.test(before[at - 1]))) return null;
    const query = before.slice(at + 1);
    if (query.length > 30 || /\n/.test(query) || /\s{2}/.test(query)) return null;
    return { query, start: at, index: 0 };
  };

  const pickMention = (m: { user_id: number; name: string }) => {
    if (!mention) return;
    const el = area.current;
    const caret = el?.selectionStart ?? text.length;
    const next = `${text.slice(0, mention.start)}@${m.name} ${text.slice(caret)}`;
    setText(next);
    setPicked((cur) => new Map(cur).set(m.user_id, m.name));
    setMention(null);
    const pos = mention.start + m.name.length + 2;
    window.setTimeout(() => {
      el?.focus();
      el?.setSelectionRange(pos, pos);
    }, 0);
  };

  // ── #records ─────────────────────────────────────────────────────────────
  const findRecord = (value: string, caret: number, linked: Map<string, RecordRef> = refs) => {
    if (!recordTypes.length) return null;
    const before = value.slice(0, caret);
    const hash = before.lastIndexOf("#");
    if (hash < 0 || (hash > 0 && !/\s|[([{]/.test(before[hash - 1]))) return null;
    if (recDismissed.current === hash) return null;
    const query = before.slice(hash + 1);
    if (query.length > 40 || /\n/.test(query) || /\s{2}/.test(query) || query.split(/\s+/).length > 4) return null;
    // Already linked ("#QT/0381 and then more text"): no picker.
    for (const r of linked.values()) if (query === r.label || query.startsWith(`${r.label} `)) return null;
    return { query, start: hash, index: 0 };
  };

  // Search as you type (a short pause first); the newest records show for a bare "#".
  const recQuery = rec ? rec.query.trim() : null;
  useEffect(() => {
    if (recQuery === null) return;
    const hit = recCache.current.get(recQuery);
    if (hit) {
      setRecHits(hit);
      setRecLoading(false);
      return;
    }
    setRecLoading(true);
    let alive = true;
    const t = window.setTimeout(() => {
      chatApi
        .records(recQuery)
        .then((r) => {
          recCache.current.set(recQuery, r.results);
          if (alive) setRecHits(r.results);
        })
        .catch(() => alive && setRecHits([]))
        .finally(() => alive && setRecLoading(false));
    }, recQuery ? 250 : 0);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [recQuery]);

  const pickRecord = (c: RecordCard) => {
    if (!rec) return;
    const key = refKey(c);
    if (!refs.has(key) && inlineRefs(text, refs.values()).length >= MAX_REFS) {
      toast.info(`Link at most ${MAX_REFS} records in one message.`);
      return;
    }
    const label = c.label || `${c.type} ${c.id}`;
    const el = area.current;
    const caret = el?.selectionStart ?? text.length;
    const next = `${text.slice(0, rec.start)}#${label} ${text.slice(caret)}`;
    const linked = new Map(refs).set(key, { type: c.type, id: c.id, label });
    setText(next);
    setRefs(linked);
    if (!editing) {
      drafts.set(conv.id, next);
      draftRefs.set(conv.id, linked);
    }
    setRec(null);
    const pos = rec.start + label.length + 2;
    window.setTimeout(() => {
      el?.focus();
      el?.setSelectionRange(pos, pos);
    }, 0);
  };

  /** The "#" button: starts a link where the cursor is. */
  const startRecord = () => {
    const el = area.current;
    const s = el?.selectionStart ?? text.length;
    const e = el?.selectionEnd ?? s;
    const pre = text.slice(0, s);
    const ins = pre && !/\s$/.test(pre) ? " #" : "#";
    const next = pre + ins + text.slice(e);
    setText(next);
    if (!editing) drafts.set(conv.id, next);
    recDismissed.current = null;
    setMention(null);
    setRec({ query: "", start: s + ins.length - 1, index: 0 });
    window.setTimeout(() => {
      el?.focus();
      el?.setSelectionRange(s + ins.length, s + ins.length);
    }, 0);
  };

  const onChange = (value: string) => {
    setText(value);
    if (!editing) drafts.set(conv.id, value);
    const caret = area.current?.selectionStart ?? value.length;
    const found = others.length ? findMention(value, caret) : null;
    setMention(found);
    setRec(findRecord(value, caret));
    if (recDismissed.current !== null && value[recDismissed.current] !== "#") recDismissed.current = null;
    if (value.trim() && !editing) chatLive.typingIn(conv.id, memberIds);
  };

  // ── send ─────────────────────────────────────────────────────────────────
  const uploading = files.some((f) => !f.key && !f.error);
  const failedFiles = files.some((f) => f.error);
  /** Cards on the message being edited that weren't written in its text (e.g. "Make a task"): they stay. */
  const keptRefs = useMemo(() => (editing ? (editing.refs || []).filter((r) => !(editing.body || "").includes(`#${r.label}`)) : []), [editing]);
  const canSend = !uploading && !failedFiles && (!!text.trim() || (!editing && files.length > 0) || (!!editing && keptRefs.length > 0));

  const send = () => {
    if (!canSend) {
      if (uploading) toast.info("Wait for the files to finish uploading.");
      else if (failedFiles) toast.error("Remove the files that failed, or attach them again.");
      return;
    }
    const body = text.trim();
    const mentions = [...picked.entries()].filter(([, name]) => body.includes(`@${name}`)).map(([id]) => id);
    const linked = inlineRefs(body, refs.values());
    if (editing) {
      const all = [...new Map([...keptRefs, ...linked].map((r) => [refKey(r), r])).values()];
      const changed = all.map(refKey).sort().join(",") !== (editing.refs || []).map(refKey).sort().join(",");
      onSaveEdit(editing, body, mentions, changed ? all : undefined);
    } else {
      onSend({
        body,
        mentions,
        files: files.filter((f) => f.key).map((f) => ({ key: f.key!, name: f.name, mime: f.mime, width: f.width, height: f.height })),
        localFiles: files,
        refs: linked.slice(0, MAX_REFS),
      });
      drafts.delete(conv.id);
      draftRefs.delete(conv.id);
      chatLive.typingIn(conv.id, memberIds, false);
    }
    setText("");
    setFiles([]);
    setPicked(new Map());
    setMention(null);
    setRefs(new Map());
    setRec(null);
    recDismissed.current = null;
  };

  const recOpen = !!rec && !(mention && matches.length) && (recHits.length > 0 || recLoading || rec.query.length > 0);

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (recOpen && rec) {
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && recHits.length) {
        e.preventDefault();
        const d = e.key === "ArrowDown" ? 1 : -1;
        setRec({ ...rec, index: (rec.index + d + recHits.length) % recHits.length });
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && recHits.length && !e.shiftKey) {
        e.preventDefault();
        pickRecord(recHits[Math.min(rec.index, recHits.length - 1)]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        recDismissed.current = rec.start;
        setRec(null);
        return;
      }
    }
    if (mention && matches.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const d = e.key === "ArrowDown" ? 1 : -1;
        setMention({ ...mention, index: (mention.index + d + matches.length) % matches.length });
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pickMention(matches[mention.index] || matches[0]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMention(null);
        return;
      }
    }
    if (e.key === "Escape") {
      if (editing) {
        onCancelEdit();
        setText(drafts.get(conv.id) || "");
        setRefs(new Map(draftRefs.get(conv.id) || []));
      } else if (replyTo) onCancelReply();
      return;
    }
    // Enter sends; Shift+Enter is a new line. On phones the keyboard's return key adds a line.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !window.matchMedia("(hover: none)").matches) {
      e.preventDefault();
      send();
    }
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const list = Array.from(e.clipboardData?.files || []);
    if (list.length) {
      e.preventDefault();
      addFiles(list);
    }
  };

  const insertEmoji = (emoji: string) => {
    const el = area.current;
    const s = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const next = text.slice(0, s) + emoji + text.slice(end);
    onChange(next);
    setEmojiOpen(false);
    window.setTimeout(() => {
      el?.focus();
      el?.setSelectionRange(s + emoji.length, s + emoji.length);
    }, 0);
  };

  const hints = [conv.kind === "GROUP" ? "@ to mention" : null, recordTypes.length ? "# to link a record" : null].filter(Boolean);
  // Phones get the short version: a long hint wraps and makes the box tall.
  const narrow = typeof window !== "undefined" && window.innerWidth <= 760;
  const placeholderHint = hints.length && !narrow ? ` — type ${hints.join(", ")}` : "";

  return (
    <div className="cx-composer">
      {(replyTo || editing) && (
        <div className={`cx-banner${editing ? " edit" : ""}`}>
          {editing ? <EditOutlined /> : <RollbackOutlined />}
          <div>
            <b>{editing ? "Editing your message" : `Replying to ${replyTo?.sender?.id === me ? "yourself" : replyTo?.sender?.name || "message"}`}</b>
            <span>{editing ? "Press Enter to save, Esc to cancel" : replyTo ? messagePreview(replyTo, 140) : ""}</span>
          </div>
          <button
            type="button"
            className="cx-icon-btn sm"
            aria-label={editing ? "Cancel editing" : "Cancel reply"}
            onClick={() => {
              if (editing) {
                onCancelEdit();
                setText(drafts.get(conv.id) || "");
                setRefs(new Map(draftRefs.get(conv.id) || []));
              } else onCancelReply();
            }}
          >
            <CloseOutlined />
          </button>
        </div>
      )}

      {files.length > 0 && (
        <div className="cx-attach-list">
          {files.map((f) => (
            <div key={f.local} className={`cx-attach${f.error ? " bad" : ""}`} title={f.error || f.name}>
              {f.preview ? <img src={f.preview} alt="" /> : <span className="cx-attach-icon">{fileIcon(kindOfMime(f.mime, f.name))}</span>}
              <div className="cx-attach-text">
                <b>{f.name}</b>
                <em>{f.error ? <><WarningOutlined /> {f.error}</> : f.key ? sizeText(f.file.size) : `${f.progress}%`}</em>
              </div>
              {!f.key && !f.error && <span className="cx-attach-bar" style={{ width: `${f.progress}%` }} />}
              <button type="button" className="cx-icon-btn sm" onClick={() => removeFile(f.local)} aria-label={`Remove ${f.name}`}>
                <CloseOutlined />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="cx-input-row">
        {mention && matches.length > 0 && (
          <ul className="cx-mention-pop" role="listbox" aria-label="Mention someone">
            {matches.map((m, i) => (
              <li key={m.user_id} role="option" aria-selected={i === mention.index}>
                <button type="button" className={i === mention.index ? "on" : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => pickMention(m)}>
                  <Avatar name={m.name} id={m.user_id} size="sm" presence={chatLive.presenceOf(m.user_id)} />
                  <b>{m.name}</b>
                  {m.designation && <em>{m.designation}</em>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {recOpen && rec && (
          <RecordPickList
            query={rec.query.trim()}
            hits={recHits}
            loading={recLoading}
            index={Math.min(rec.index, Math.max(0, recHits.length - 1))}
            onPick={pickRecord}
            onHover={(i) => setRec((r) => (r ? { ...r, index: i } : r))}
            types={recordTypes}
          />
        )}
        <button type="button" className="cx-icon-btn" onClick={() => picker.current?.click()} aria-label="Attach files" title={`Attach files (up to ${MAX_FILE_MB} MB each)`} disabled={!!editing}>
          <PaperClipOutlined />
        </button>
        {recordTypes.length > 0 && (
          <button type="button" className="cx-icon-btn cx-hash-btn" onClick={startRecord} aria-label="Link a quotation, invoice, customer or task" title="Link a quotation, invoice, customer or task (or type #)">
            <NumberOutlined />
          </button>
        )}
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            addFiles(Array.from(e.target.files || []));
            e.target.value = "";
          }}
        />
        <textarea
          ref={area}
          value={text}
          rows={1}
          maxLength={4000}
          placeholder={`Message ${conv.title}${placeholderHint}`}
          aria-label="Message"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onClick={(e) => {
            const el = e.currentTarget;
            setMention(others.length ? findMention(el.value, el.selectionStart) : null);
            setRec(findRecord(el.value, el.selectionStart));
          }}
        />
        <Popover
          open={emojiOpen}
          onOpenChange={setEmojiOpen}
          trigger="click"
          placement="topRight"
          content={
            <div className="cx-emoji-grid">
              {EMOJI.map((e) => (
                <button key={e} type="button" onClick={() => insertEmoji(e)} aria-label={`Insert ${e}`}>
                  {e}
                </button>
              ))}
            </div>
          }
        >
          <button type="button" className="cx-icon-btn" aria-label="Emoji">
            <SmileOutlined />
          </button>
        </Popover>
        <button type="button" className="cx-send" onClick={send} disabled={!canSend} aria-label={editing ? "Save" : "Send"}>
          {uploading ? <LoadingOutlined /> : editing ? <EditOutlined /> : <SendOutlined />}
        </button>
      </div>
    </div>
  );
};

export default ChatComposer;
