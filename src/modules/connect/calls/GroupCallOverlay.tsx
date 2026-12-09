// A group call on screen: the ringing card when one starts in your group, the
// call screen (everyone in a grid; a shared screen big with people beside
// it), and the small bar while you keep working.
import React from "react";
import { createPortal } from "react-dom";
import { Tooltip } from "antd";
import {
  ArrowsAltOutlined,
  AudioMutedOutlined,
  AudioOutlined,
  CloseOutlined,
  DesktopOutlined,
  PhoneFilled,
  ShrinkOutlined,
  SwapOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  VideoCameraOutlined,
  WifiOutlined,
} from "@ant-design/icons";
import { Ctl, PlayAudio, QUALITY, StreamVideo, clock, initials, run, useTick } from "./bits";
import { type GroupView, type Tile, groupCall, useGroupCall } from "./groupCall";

const people = (n: number) => (n === 1 ? "1 person" : `${n} people`);

const statusText = (v: GroupView) => {
  if (v.phase === "joining") return "Joining…";
  if (v.phase === "ended") return v.note || "Call ended";
  if (v.reconnecting) return "Reconnecting…";
  return `${people(v.tiles.length)} · ${v.startedAt ? clock(Date.now() - v.startedAt) : ""}`;
};

/** Columns for the grid: 2 people side by side, 4 in a square, up to 12 in rows of 4. */
const columns = (n: number) => (n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4);

const TileView: React.FC<{ t: Tile; small?: boolean; lowData: boolean }> = ({ t, small, lowData }) => {
  const showVideo = !!t.video && t.camera;
  return (
    <div className={`cg-tile${t.speaking ? " speaking" : ""}${showVideo ? " has-video" : ""}${small ? " small" : ""}`} aria-label={`${t.name}${t.muted ? ", muted" : ""}`}>
      {showVideo ? (
        <StreamVideo stream={t.video} className="cg-video" mirror={t.me} />
      ) : (
        <span className={`cc-av ${small ? "sm" : "lg"}`}>{initials(t.fullName)}</span>
      )}
      <span className="cg-name">
        {t.muted && <AudioMutedOutlined className="cg-muted" aria-label="muted" />}
        <b>{t.name}</b>
      </span>
      {t.waiting && !t.me && <span className="cg-wait">Connecting…</span>}
      {!t.me && !t.waiting && t.camera && !t.video && lowData && <span className="cg-wait">Video paused (data saver)</span>}
    </div>
  );
};

const GroupScreen: React.FC<{ v: GroupView }> = ({ v }) => {
  useTick(v.phase === "active");
  const live = v.phase === "active" || v.phase === "joining";
  // Someone else's shared screen goes big; your own shows as a note (a mirror of a mirror helps nobody).
  const presenter = v.tiles.find((t) => !t.me && t.sharing && t.screen) || null;
  const n = v.tiles.length;
  return (
    <div className={`cc-screen cg-screen${presenter ? " presenting" : ""}`} role="dialog" aria-label={`Group call in ${v.title}`}>
      <header className="cc-top cg-top">
        <span className="cg-badge" aria-hidden>
          <TeamOutlined />
        </span>
        <div className="cc-who cg-who">
          <b>{v.title}</b>
          <span>
            {v.kind === "video" ? <VideoCameraOutlined /> : <PhoneFilled />} {statusText(v)}
          </span>
        </div>
        {v.quality && QUALITY[v.quality] && (
          <span className={`cc-quality ${v.quality}`}>
            <WifiOutlined /> {QUALITY[v.quality]}
          </span>
        )}
        {v.phase !== "ended" && (
          <Tooltip title="Keep working — the call continues">
            <button type="button" className="cc-icon" onClick={() => groupCall.setMinimized(true)} aria-label="Shrink the call">
              <ShrinkOutlined />
            </button>
          </Tooltip>
        )}
      </header>

      <div className="cg-stage">
        {v.phase === "ended" || (v.phase === "joining" && n <= 1) ? (
          <div className="cc-hero">
            <span className="cc-av xl">{initials(v.title)}</span>
            <b>{v.title}</b>
            <span className="cc-status">{statusText(v)}</span>
          </div>
        ) : presenter ? (
          <>
            <div className="cg-present">
              <StreamVideo stream={presenter.screen} className="cg-screen-video" />
              <span className="cg-present-label">
                <DesktopOutlined /> {presenter.name} is sharing their screen
              </span>
            </div>
            <div className="cg-strip">
              {v.tiles.map((t) => (
                <TileView key={t.id} t={t} small lowData={v.lowData} />
              ))}
            </div>
          </>
        ) : (
          <div className={`cg-grid n${Math.min(n, 12)}`} style={{ "--cg-cols": columns(n), "--cg-rows": Math.ceil(n / columns(n)) } as React.CSSProperties}>
            {v.tiles.map((t) => (
              <TileView key={t.id} t={t} lowData={v.lowData} />
            ))}
          </div>
        )}
      </div>

      {v.sharing && live && (
        <div className="cg-sharing-note">
          <DesktopOutlined /> You're sharing your screen
          <button type="button" onClick={() => run(() => groupCall.toggleShare())}>
            Stop
          </button>
        </div>
      )}

      {v.phase !== "ended" && (
        <footer className="cc-controls">
          <Ctl label={v.muted ? "Unmute" : "Mute"} on={v.muted} onClick={() => groupCall.toggleMute()}>
            {v.muted ? <AudioMutedOutlined /> : <AudioOutlined />}
          </Ctl>
          <Ctl label="Camera" aria={v.camera ? "Turn camera off" : "Turn camera on"} off={!v.camera} onClick={() => run(() => groupCall.toggleCamera())}>
            <VideoCameraOutlined />
          </Ctl>
          {groupCall.canShare && (
            <Ctl label={v.sharing ? "Stop sharing" : "Share screen"} on={v.sharing} onClick={() => run(() => groupCall.toggleShare())}>
              <DesktopOutlined />
            </Ctl>
          )}
          {v.canSwitchCamera && v.camera && (
            <Ctl label="Flip" onClick={() => run(() => groupCall.switchCamera())}>
              <SwapOutlined />
            </Ctl>
          )}
          <Ctl label={v.lowData ? "Data saver on" : "Data saver"} on={v.lowData} onClick={() => groupCall.setLowData(!v.lowData)}>
            <ThunderboltOutlined />
          </Ctl>
          <Ctl label="Leave" danger onClick={() => groupCall.leave()}>
            <PhoneFilled className="cc-hangup" />
          </Ctl>
        </footer>
      )}
    </div>
  );
};

const GroupMini: React.FC<{ v: GroupView }> = ({ v }) => {
  useTick(v.phase === "active");
  return (
    <div className="cc-mini" role="dialog" aria-label={`Group call in ${v.title}`}>
      <button type="button" className="cc-mini-open" onClick={() => groupCall.setMinimized(false)} aria-label="Open the call">
        <span className="cc-av sm">
          <TeamOutlined />
        </span>
        <span className="cc-mini-text">
          <b>{v.title}</b>
          <em>{statusText(v)}</em>
        </span>
        <ArrowsAltOutlined className="cc-mini-grow" />
      </button>
      {v.phase !== "ended" && (
        <>
          <button type="button" className={`cc-icon${v.muted ? " on" : ""}`} onClick={() => groupCall.toggleMute()} aria-label={v.muted ? "Unmute" : "Mute"}>
            {v.muted ? <AudioMutedOutlined /> : <AudioOutlined />}
          </button>
          <button type="button" className="cc-icon danger" onClick={() => groupCall.leave()} aria-label="Leave the call">
            <PhoneFilled className="cc-hangup" />
          </button>
        </>
      )}
    </div>
  );
};

const GroupRinging: React.FC<{ v: GroupView }> = ({ v }) => {
  const video = v.kind === "video";
  return (
    <div className="cc-incoming" role="alertdialog" aria-label={`${v.by} started a call in ${v.title}`}>
      <span className="cc-av lg ringing">
        <TeamOutlined />
      </span>
      <div className="cc-incoming-text">
        <b>{v.title}</b>
        <span>
          {video ? <VideoCameraOutlined /> : <PhoneFilled />} {v.by} started a {video ? "video" : "voice"} call
        </span>
      </div>
      <div className="cc-incoming-actions">
        <button type="button" className="cc-round plain" onClick={() => groupCall.ignore()} aria-label="Ignore">
          <CloseOutlined />
          <span>Ignore</span>
        </button>
        {video && (
          <button type="button" className="cc-round good soft" onClick={() => run(() => groupCall.accept(false))} aria-label="Join without video">
            <PhoneFilled />
            <span>Voice</span>
          </button>
        )}
        <button type="button" className="cc-round good" onClick={() => run(() => groupCall.accept(video))} aria-label={video ? "Join with video" : "Join"}>
          {video ? <VideoCameraOutlined /> : <PhoneFilled />}
          <span>Join</span>
        </button>
      </div>
    </div>
  );
};

/** Shown by CallOverlay whenever there's no 1-to-1 call. */
const GroupCallOverlay: React.FC = () => {
  const v = useGroupCall();
  if (v.phase === "idle") return null;
  return createPortal(
    <div className="cc-root">
      {v.voices.map((x) => (
        <PlayAudio key={x.id} stream={x.stream} />
      ))}
      {v.phase === "ringing" ? <GroupRinging v={v} /> : v.minimized ? <GroupMini v={v} /> : <GroupScreen v={v} />}
    </div>,
    document.body,
  );
};

export default GroupCallOverlay;
