// Small pieces shared by the 1-to-1 and group call screens.
import React, { useEffect, useRef, useState } from "react";
import { message as toast } from "antd";

export const initials = (name: string) => {
  const p = (name || "").trim().split(/\s+/).filter(Boolean);
  return p.length ? (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase() : "?";
};

/** 75 000 ms → "01:15"; an hour or more → "1:02:03". */
export const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(m % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/** A <video> showing a stream (srcObject can't be set as a prop). */
export const StreamVideo: React.FC<{ stream: MediaStream | null; className: string; mirror?: boolean }> = ({ stream, className, mirror }) => {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    el.play().catch(() => undefined);
  }, [stream]);
  return <video ref={ref} className={`${className}${mirror ? " mirror" : ""}`} autoPlay playsInline muted />;
};

/** Someone's voice. Kept outside the screens so it plays when the call is shrunk too. */
export const PlayAudio: React.FC<{ stream: MediaStream | null }> = ({ stream }) => {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    el.play().catch(() => undefined);
  }, [stream]);
  return <audio ref={ref} className="cc-remote-audio" autoPlay />;
};

/** Re-renders every second while `on` (for the call timer). */
export const useTick = (on: boolean) => {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => setN((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [on]);
};

/** Runs a button's action; shows what went wrong, if anything. */
export const run = (fn: () => Promise<unknown> | void) => {
  Promise.resolve()
    .then(fn)
    .catch((e) => toast.error(e?.message || "That didn't work"));
};

export const QUALITY: Record<string, string> = { weak: "Weak connection", poor: "Poor connection" };

/**
 * A call button. White = a special mode is on (muted, sharing, data saver);
 * a line through the icon = that thing is off (the camera).
 */
export const Ctl: React.FC<{ label: string; aria?: string; on?: boolean; danger?: boolean; off?: boolean; onClick: () => void; children: React.ReactNode }> = ({
  label,
  aria,
  on,
  danger,
  off,
  onClick,
  children,
}) => (
  <button type="button" className={`cc-ctl${on ? " on" : ""}${danger ? " danger" : ""}${off ? " slash" : ""}`} onClick={onClick} aria-label={aria || label} aria-pressed={on}>
    <span className="cc-ctl-icon">{children}</span>
    <span className="cc-ctl-label">{label}</span>
  </button>
);
