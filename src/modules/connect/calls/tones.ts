// Call sounds. Each returns a stop function. Made in the browser, except the
// incoming ring, which can be an mp3 (see RING_URL).

let ctx: AudioContext | null = null;
const audio = (): AudioContext | null => {
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return null;
    ctx = ctx || new Ctx();
    if (ctx.state === "suspended") ctx.resume().catch(() => undefined);
    return ctx;
  } catch {
    return null;
  }
};

/** Plays [frequencies, on-seconds, off-seconds] steps in a loop until stopped. */
const loop = (steps: [number[], number, number][], volume: number): (() => void) => {
  const a = audio();
  if (!a) return () => undefined;
  let stopped = false;
  let timer: number | null = null;
  const nodes: OscillatorNode[] = [];
  const play = () => {
    if (stopped) return;
    let t = a.currentTime + 0.02;
    for (const [freqs, on, off] of steps) {
      const gain = a.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(volume, t + 0.03);
      gain.gain.setValueAtTime(volume, t + on - 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + on);
      gain.connect(a.destination);
      for (const f of freqs) {
        const o = a.createOscillator();
        o.type = "sine";
        o.frequency.value = f;
        o.connect(gain);
        o.start(t);
        o.stop(t + on + 0.02);
        nodes.push(o);
        o.onended = () => nodes.splice(nodes.indexOf(o), 1);
      }
      t += on + off;
    }
    timer = window.setTimeout(play, (t - a.currentTime) * 1000);
  };
  play();
  return () => {
    stopped = true;
    if (timer) window.clearTimeout(timer);
    nodes.splice(0).forEach((o) => {
      try {
        o.stop();
      } catch {
        // already stopped
      }
    });
  };
};

/** The built-in ring: a bright two-note tone. */
const builtInRing = () =>
  loop(
    [
      [[784, 1047], 0.35, 0.12],
      [[784, 1047], 0.35, 1.6],
    ],
    0.09,
  );

// Your own ring sound: frontend/public/sounds/ringtone.mp3. Without the file,
// the built-in tone plays.
const RING_URL = "/sounds/ringtone.mp3";
/** How loud the mp3 plays (1 = as recorded). */
const RING_VOLUME = 1;
let ringBytes: Promise<ArrayBuffer | null> | null = null;
let ringBuffer: AudioBuffer | null = null;

/** Downloads the mp3 once. A missing file comes back as the app's HTML page, so check it's audio. */
const loadRing = () =>
  (ringBytes ||= fetch(RING_URL)
    .then((r) => (r.ok && /^audio\//i.test(r.headers.get("content-type") || "") ? r.arrayBuffer() : null))
    .catch(() => null));

const ringSound = async (a: AudioContext): Promise<AudioBuffer | null> => {
  if (ringBuffer) return ringBuffer;
  const bytes = await loadRing();
  if (!bytes) return null;
  try {
    ringBuffer = await a.decodeAudioData(bytes.slice(0));
    return ringBuffer;
  } catch {
    ringBytes = Promise.resolve(null); // not a sound the browser can play
    return null;
  }
};

// Fetch it a little after the app opens, so the first call rings at once.
if (typeof window !== "undefined") window.setTimeout(() => void loadRing(), 4000);

/** Someone is calling you: your mp3 on repeat, or the built-in tone. */
export const ringtone = (): (() => void) => {
  const a = audio();
  if (!a) return () => undefined;
  let stopped = false;
  let stopSound: () => void = () => undefined;
  void ringSound(a).then((buf) => {
    if (stopped) return;
    if (!buf) {
      stopSound = builtInRing();
      return;
    }
    const gain = a.createGain();
    gain.gain.value = RING_VOLUME;
    gain.connect(a.destination);
    const src = a.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(gain);
    src.start();
    stopSound = () => {
      try {
        src.stop();
      } catch {
        // already stopped
      }
      gain.disconnect();
    };
  });
  return () => {
    stopped = true;
    stopSound();
  };
};

/** You are calling: the Indian ring-back tone (400 + 450 Hz, ring-ring, pause). */
export const ringback = () =>
  loop(
    [
      [[400, 450], 0.4, 0.2],
      [[400, 450], 0.4, 2.0],
    ],
    0.05,
  );
