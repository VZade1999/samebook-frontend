import React, { useEffect, useRef, useState } from "react";
import {
  DownloadOutlined,
  FileExcelOutlined,
  FileImageOutlined,
  FileOutlined,
  FilePdfOutlined,
  FilePptOutlined,
  FileTextOutlined,
  FileWordOutlined,
  FileZipOutlined,
  PlayCircleOutlined,
  SoundOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import { StorageService } from "@/storage";
import { type ChatFile, type Presence, type RecordRef, chatFileUrl, downloadChatFile, initials, openChatFile, sizeText } from "./api";

/** The signed-in person's id (from the session). */
export const myUserId = (): number | null => {
  try {
    const u = JSON.parse(new StorageService().getItem(StorageService.STORAGE_KEYS.USER_DETAILS) || "{}");
    const id = Number(u?.id ?? u?.user_id);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
};

export const companyName = (): string => {
  try {
    return JSON.parse(new StorageService().getItem(StorageService.STORAGE_KEYS.COMPANY_DETAILS) || "{}")?.name || "your company";
  } catch {
    return "your company";
  }
};

const TONES = ["indigo", "blue", "teal", "green", "amber", "orange", "rose", "violet"];
/** A stable colour per person. */
export const toneFor = (id: number | null | undefined) => TONES[Math.abs(Number(id) || 0) % TONES.length];

export const PRESENCE_TEXT: Record<Presence, string> = { online: "Online", away: "Away", offline: "Offline" };

/** Round initials with an online/away dot; groups get a group icon on their colour. */
export const Avatar: React.FC<{
  name: string;
  id?: number | null;
  group?: boolean;
  color?: string | null;
  presence?: Presence | null;
  size?: "sm" | "md" | "lg";
}> = ({ name, id, group, color, presence, size = "md" }) => (
  <span className={`cx-av ${size} t-${group ? color || "indigo" : toneFor(id)}${group ? " group" : ""}`} aria-hidden>
    {group ? <TeamOutlined /> : initials(name)}
    {presence && presence !== "offline" && <i className={`cx-dot ${presence}`} />}
  </span>
);

const FILE_ICON: Record<string, React.ReactNode> = {
  image: <FileImageOutlined />,
  pdf: <FilePdfOutlined />,
  doc: <FileWordOutlined />,
  sheet: <FileExcelOutlined />,
  slides: <FilePptOutlined />,
  text: <FileTextOutlined />,
  archive: <FileZipOutlined />,
  video: <PlayCircleOutlined />,
  audio: <SoundOutlined />,
};
export const fileIcon = (kind: string) => FILE_ICON[kind] || <FileOutlined />;

/** A picture in a message: loads when it scrolls into view, keeps its shape while loading. */
const ChatImage: React.FC<{ file: ChatFile }> = ({ file }) => {
  const ref = useRef<HTMLButtonElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let alive = true;
    const load = () =>
      chatFileUrl(file.id, true)
        .then((v) => alive && setSrc(v.href))
        .catch(() => alive && setFailed(true));
    if (!("IntersectionObserver" in window)) {
      load();
      return () => {
        alive = false;
      };
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          load();
        }
      },
      { rootMargin: "300px" },
    );
    io.observe(el);
    return () => {
      alive = false;
      io.disconnect();
    };
  }, [file.id]);
  const ratio = file.width && file.height ? Math.min(Math.max(file.width / file.height, 0.5), 2.2) : 4 / 3;
  return (
    <button type="button" ref={ref} className="cx-img" style={{ aspectRatio: String(ratio) }} onClick={() => openChatFile(file.id)} title={`${file.name} — open`}>
      {src && !failed ? <img src={src} alt={file.name} loading="lazy" /> : <span className="cx-img-ph">{failed ? "Couldn't load picture" : <FileImageOutlined />}</span>}
    </button>
  );
};

/** Files on a message: pictures as thumbnails, everything else as a chip you can open or save. */
export const MessageFiles: React.FC<{ files: ChatFile[] }> = ({ files }) => {
  const pics = files.filter((f) => f.kind === "image" && f.inline_safe);
  const rest = files.filter((f) => !pics.includes(f));
  return (
    <div className="cx-files">
      {pics.length > 0 && (
        <div className={`cx-imgs n${Math.min(pics.length, 4)}`}>
          {pics.map((f) => (
            <ChatImage key={f.id} file={f} />
          ))}
        </div>
      )}
      {rest.map((f) => (
        <div key={f.id} className="cx-file">
          <span className={`cx-file-icon k-${f.kind}`}>{fileIcon(f.kind)}</span>
          <button type="button" className="cx-file-name" onClick={() => (f.inline_safe ? openChatFile(f.id) : downloadChatFile(f.id))} title={f.inline_safe ? "Open" : "Download"}>
            <b>{f.name}</b>
            <em>{sizeText(f.size)}</em>
          </button>
          <button type="button" className="cx-icon-btn sm" onClick={() => downloadChatFile(f.id)} aria-label={`Download ${f.name}`}>
            <DownloadOutlined />
          </button>
        </div>
      ))}
    </div>
  );
};

/**
 * Message text with @mentions and #records highlighted and web links
 * clickable. Never renders HTML. (The record's card below opens it.)
 */
export const RichText: React.FC<{ text: string; mentions: { id: number; name: string }[]; me: number | null; records?: RecordRef[] }> = ({ text, mentions, me, records }) => {
  const names = mentions.filter((m) => m.name).sort((a, b) => b.name.length - a.name.length);
  const labels = (records || []).map((r) => r.label).filter(Boolean).sort((a, b) => b.length - a.length);
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts: React.ReactNode[] = [];
  const pattern = new RegExp(
    [
      names.length ? `@(?:${names.map((m) => escape(m.name)).join("|")})` : null,
      labels.length ? `#(?:${labels.map(escape).join("|")})` : null,
      "https?:\\/\\/[^\\s<]+[^\\s<.,:;\"')\\]!?]",
    ]
      .filter(Boolean)
      .join("|"),
    "g",
  );
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = pattern.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const hit = m[0];
    if (hit.startsWith("#")) {
      parts.push(
        <span key={i++} className="cx-rec-tag">
          {hit}
        </span>,
      );
    } else if (hit.startsWith("@")) {
      const who = names.find((n) => `@${n.name}` === hit);
      parts.push(
        <span key={i++} className={`cx-mention${who?.id === me ? " me" : ""}`}>
          {hit}
        </span>,
      );
    } else {
      parts.push(
        <a key={i++} href={hit} target="_blank" rel="noopener noreferrer nofollow">
          {hit}
        </a>,
      );
    }
    last = m.index + hit.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
};

/** Quick reactions offered on every message. */
export const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "🙏", "🎉"];

/** A small emoji palette for the message box. */
export const EMOJI = [
  "😀", "😁", "😂", "🤣", "😊", "😍", "😘", "😎", "🤔", "😅", "😇", "🙂",
  "😉", "😢", "😡", "😴", "🤝", "👍", "👎", "👏", "🙏", "💪", "👌", "✌️",
  "🎉", "🔥", "✅", "❌", "⚠️", "⭐", "💯", "❤️", "📌", "📎", "📞", "📦",
  "🚚", "💰", "🧾", "📈", "⏰", "☕",
];
