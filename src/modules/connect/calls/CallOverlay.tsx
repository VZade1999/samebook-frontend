// The call on screen, wherever you are in SameBook: a ringing card for an
// incoming call, the full call screen, or a small bar while you keep working.
import React from "react";
import { createPortal } from "react-dom";
import { Tooltip } from "antd";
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
import { Ctl, PlayAudio, QUALITY, StreamVideo, clock, explainNoShare, initials, run, useTick } from "./bits";
import { type CallView, callStore, useCall } from "./callStore";
import GroupCallOverlay from "./GroupCallOverlay";
import "./calls.scss";

const statusText = (v: CallView) => {
  if (v.phase === "active") return v.reconnecting ? "Reconnecting…" : v.answeredAt ? clock(Date.now() - v.answeredAt) : "";
  if (v.phase === "connecting") return "Connecting…";
  return v.note || "";
};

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
          <Ctl
            label={v.sharing ? "Stop sharing" : "Share screen"}
            on={v.sharing}
            dim={!callStore.canShare}
            onClick={() => (callStore.canShare ? run(() => callStore.toggleShare()) : explainNoShare())}
          >
            <DesktopOutlined />
          </Ctl>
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
  if (v.phase === "idle") return <GroupCallOverlay />;
  const audible = v.phase === "connecting" || v.phase === "active";
  return createPortal(
    <div className="cc-root">
      {audible && <PlayAudio stream={v.remote} />}
      {v.phase === "incoming" ? <Incoming v={v} /> : v.minimized ? <MiniCall v={v} /> : <CallScreen v={v} />}
    </div>,
    document.body,
  );
};

export default CallOverlay;
