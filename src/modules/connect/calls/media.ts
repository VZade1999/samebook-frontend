// Microphone, camera and screen helpers shared by 1-to-1 and group calls.

/** Why a mic / camera couldn't start, in plain words. */
export const mediaError = (e: any, what: string) => {
  const n = e?.name || "";
  if (n === "NotAllowedError" || n === "SecurityError") return `Allow the ${what} in your browser to make calls (the lock icon next to the address).`;
  if (n === "NotFoundError" || n === "OverconstrainedError") return `No ${what} found on this device.`;
  if (n === "NotReadableError") return `The ${what} is busy in another app.`;
  return `Couldn't start the ${what}.`;
};

export const micTrack = async (): Promise<MediaStreamTrack> => {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't make calls. Use Chrome, Edge, Firefox or Safari.");
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    const t = s.getAudioTracks()[0];
    if (!t) throw Object.assign(new Error("no mic"), { name: "NotFoundError" });
    return t;
  } catch (e) {
    throw new Error(mediaError(e, "microphone"));
  }
};

/** A camera picture; group calls ask for less (everyone receives everyone). */
export const cameraTrack = async (facing: "user" | "environment", group = false): Promise<MediaStreamTrack> => {
  const s = await navigator.mediaDevices.getUserMedia({
    video: group
      ? { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 20, max: 24 }, facingMode: facing }
      : { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 }, facingMode: facing },
  });
  return s.getVideoTracks()[0];
};

export const hasTwoCameras = async () => {
  try {
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput").length > 1;
  } catch {
    return false;
  }
};

/** Screen sharing works on computers (phones can't share their screen from a browser). */
export const canShareScreen = () =>
  typeof navigator !== "undefined" && !!navigator.mediaDevices && "getDisplayMedia" in navigator.mediaDevices && !window.matchMedia("(hover: none)").matches;

/** Why "Share screen" is greyed out on this device. */
export const noShareReason = () =>
  window.matchMedia("(hover: none)").matches
    ? "Phones and tablets can't share their screen. To share, join the call from a computer."
    : "This browser can't share the screen. Try Chrome, Edge or Firefox.";

/** Asks which screen or window to share; null when they press Cancel. */
export const screenTrack = async (): Promise<MediaStreamTrack | null> => {
  let s: MediaStream;
  try {
    s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 15 } }, audio: false });
  } catch {
    return null;
  }
  const t = s.getVideoTracks()[0] || null;
  if (t) {
    try {
      t.contentHint = "detail";
    } catch {
      // older browsers
    }
  }
  return t;
};
