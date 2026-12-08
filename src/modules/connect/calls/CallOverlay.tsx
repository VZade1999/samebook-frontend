// The call on screen, wherever you are in SameBook: a ringing card for an
// incoming call, the full call screen, or a small bar while you keep working.
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Tooltip, message as toast } from "antd";
import {
  ArrowsAltOutlined,
  AudioMutedOutlined,
  AudioOutlined,
  DesktopOutlined,
  PhoneFilled,
  ShrinkOutlined,
  SwapOutlined,
  ThunderboltOutlined,
  VideoCameraOutlined,
  WifiOutlined,
} from "@ant-design/icons";
import { type CallView, callStore, useCall } from "./callStore";
import "./calls.scss";

const initials = (name: string) => {
  const p = (name || "").trim().split(/\s+/).filter(Boolean);
  return p.length ? (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase() : "?";
};

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(m % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/** A <video> showing a stream (srcObject can't be set as a prop). */
const StreamVideo: React.FC<{ stream: MediaStream | null; className: string; mirror?: boolean }> = ({ stream, className, mirror }) => {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    el.play().catch(() => undefined);
  }, [stream]);
  return <video ref={ref} className={`${className}${mirror ? " mirror" : ""}`} autoPlay playsInline muted />;
};

/** The other person's voice. Kept outside the screens so it plays when minimised too. */
const RemoteAudio: React.FC<{ stream: MediaStream | null }> = ({ stream }) => {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    el.play().catch(() => undefined);
  }, [stream]);
  return <audio ref={ref} className="cc-remote-audio" autoPlay />;
};

const useTick = (on: boolean) => {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => setN((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [on]);
};

const statusText = (v: CallView) => {
  if (v.phase === "active") return v.reconnecting ? "Reconnecting…" : v.answeredAt ? clock(Date.now() - v.answeredAt) : "";
  if (v.phase === "connecting") return "Connecting…";
  return v.note || "";
};

const QUALITY: Record<string, string> = { weak: "Weak connection", poor: "Poor connection" };

const run = (fn: () => Promise<unknown> | void) => {
  Promise.resolve()
    .then(fn)
    .catch((e) => toast.error(e?.message || "That didn't work"));
};

/**
 * A call button. White = a special mode is on (muted, sharing, data saver);
 * a line through the icon = that thing is off (the camera).
 */
const Ctl: React.FC<{ label: string; aria?: string; on?: boolean; danger?: boolean; off?: boolean; onClick: () => void; children: React.ReactNode }> = ({ label, aria, on, danger, off, onClick, children }) => (
  <button type="button" className={`cc-ctl${on ? " on" : ""}${danger ? " danger" : ""}${off ? " slash" : ""}`} onClick={onClick} aria-label={aria || label} aria-pressed={on}>
    <span className="cc-ctl-icon">{children}</span>
    <span className="cc-ctl-label">{label}</span>
  </button>
);

const CallScreen: React.FC<{ v: CallView }> = ({ v }) => {
  const name = v.peer?.name || "Call";
  const live = v.phase === "active" || v.phase === "connecting";
  const showRemoteVideo = live && (v.peerCamera || v.peerSharing) && !!v.remote?.getVideoTracks().length;
  useTick(v.phase === "active");
  return (
    <div className={`cc-screen${showRemoteVideo ? " has-video" : ""}`} role="dialog" aria-label={`Call with ${name}`}>
      <div className="cc-stage">
        {showRemoteVideo ? (
          <StreamVideo stream={v.remote} className={`cc-remote-video${v.peerSharing ? " contain" : ""}`} />
        ) : (
          <div className={`cc-hero${v.phase === "outgoing" ? " ringing" : ""}`}>
            <span className="cc-av xl">{initials(name)}</span>
            <b>{name}</b>
            <span className="cc-status">{statusText(v)}</span>
          </div>
        )}
      </div>

      <header className="cc-top">
        <div className="cc-who">
          <b>{name}</b>
          <span>
            {v.kind === "video" ? <VideoCameraOutlined /> : <PhoneFilled />} {showRemoteVideo ? statusText(v) : v.kind === "video" ? "Video call" : "Voice call"}
          </span>
        </div>
        {v.quality && QUALITY[v.quality] && (
          <span className={`cc-quality ${v.quality}`}>
            <WifiOutlined /> {QUALITY[v.quality]}
          </span>
        )}
        {v.phase !== "ended" && (
          <Tooltip title="Keep working — the call continues">
            <button type="button" className="cc-icon" onClick={() => callStore.setMinimized(true)} aria-label="Shrink the call">
              <ShrinkOutlined />
            </button>
          </Tooltip>
        )}
      </header>

      {v.peerMuted && live && (
        <span className="cc-chip">
          <AudioMutedOutlined /> {name.split(" ")[0]} is muted
        </span>
      )}
      {v.local && v.phase !== "ended" && <StreamVideo stream={v.local} className="cc-self" mirror={v.camera && !v.sharing} />}

      {v.phase !== "ended" && (
        <footer className="cc-controls">
          <Ctl label={v.muted ? "Unmute" : "Mute"} on={v.muted} onClick={() => callStore.toggleMute()}>
            {v.muted ? <AudioMutedOutlined /> : <AudioOutlined />}
          </Ctl>
          <Ctl label="Camera" aria={v.camera ? "Turn camera off" : "Turn camera on"} off={!v.camera} onClick={() => run(() => callStore.toggleCamera())}>
            <VideoCameraOutlined />
          </Ctl>
          {callStore.canShare && (
            <Ctl label={v.sharing ? "Stop sharing" : "Share screen"} on={v.sharing} onClick={() => run(() => callStore.toggleShare())}>
              <DesktopOutlined />
            </Ctl>
          )}
          {v.canSwitchCamera && v.camera && (
            <Ctl label="Flip" onClick={() => run(() => callStore.switchCamera())}>
              <SwapOutlined />
            </Ctl>
          )}
          <Ctl label={v.lowData ? "Data saver on" : "Data saver"} on={v.lowData} onClick={() => callStore.setLowData(!v.lowData)}>
            <ThunderboltOutlined />
          </Ctl>
          <Ctl label={v.phase === "outgoing" ? "Cancel" : "End"} danger onClick={() => callStore.hangup()}>
            <PhoneFilled className="cc-hangup" />
          </Ctl>
        </footer>
      )}
    </div>
  );
};

const MiniCall: React.FC<{ v: CallView }> = ({ v }) => {
  const name = v.peer?.name || "Call";
  useTick(v.phase === "active");
  return (
    <div className="cc-mini" role="dialog" aria-label={`Call with ${name}`}>
      <button type="button" className="cc-mini-open" onClick={() => callStore.setMinimized(false)} aria-label="Open the call">
        <span className="cc-av sm">{initials(name)}</span>
        <span className="cc-mini-text">
          <b>{name}</b>
          <em>{statusText(v)}</em>
        </span>
        <ArrowsAltOutlined className="cc-mini-grow" />
      </button>
      {v.phase !== "ended" && (
        <>
          <button type="button" className={`cc-icon${v.muted ? " on" : ""}`} onClick={() => callStore.toggleMute()} aria-label={v.muted ? "Unmute" : "Mute"}>
            {v.muted ? <AudioMutedOutlined /> : <AudioOutlined />}
          </button>
          <button type="button" className="cc-icon danger" onClick={() => callStore.hangup()} aria-label="End call">
            <PhoneFilled className="cc-hangup" />
          </button>
        </>
      )}
    </div>
  );
};

const Incoming: React.FC<{ v: CallView }> = ({ v }) => {
  const name = v.peer?.name || "A colleague";
  const video = v.kind === "video";
  return (
    <div className="cc-incoming" role="alertdialog" aria-label={`${name} is calling`}>
      <span className="cc-av lg ringing">{initials(name)}</span>
      <div className="cc-incoming-text">
        <b>{name}</b>
        <span>
          {video ? <VideoCameraOutlined /> : <PhoneFilled />} {video ? "Incoming video call" : "Incoming voice call"}
        </span>
      </div>
      <div className="cc-incoming-actions">
        <button type="button" className="cc-round danger" onClick={() => callStore.decline()} aria-label="Decline">
          <PhoneFilled className="cc-hangup" />
          <span>Decline</span>
        </button>
        {video && (
          <button type="button" className="cc-round good soft" onClick={() => callStore.accept(true)} aria-label="Answer without video">
            <PhoneFilled />
            <span>Voice</span>
          </button>
        )}
        <button type="button" className="cc-round good" onClick={() => callStore.accept(false)} aria-label={video ? "Answer with video" : "Answer"}>
          {video ? <VideoCameraOutlined /> : <PhoneFilled />}
          <span>{video ? "Video" : "Answer"}</span>
        </button>
      </div>
    </div>
  );
};

/** Mounted once for the whole app (with Chat). */
const CallOverlay: React.FC = () => {
  const v = useCall();
  if (v.phase === "idle") return null;
  const audible = v.phase === "connecting" || v.phase === "active";
  return createPortal(
    <div className="cc-root">
      {audible && <RemoteAudio stream={v.remote} />}
      {v.phase === "incoming" ? <Incoming v={v} /> : v.minimized ? <MiniCall v={v} /> : <CallScreen v={v} />}
    </div>,
    document.body,
  );
};

export default CallOverlay;
