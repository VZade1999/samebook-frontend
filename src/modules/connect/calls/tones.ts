// Call sounds, made in the browser (no files to load). Each returns a stop function.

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

/** Someone is calling you: a bright two-note ring. */
export const ringtone = () =>
  loop(
    [
      [[784, 1047], 0.35, 0.12],
      [[784, 1047], 0.35, 1.6],
    ],
    0.09,
  );

/** You are calling: the Indian ring-back tone (400 + 450 Hz, ring-ring, pause). */
export const ringback = () =>
  loop(
    [
      [[400, 450], 0.4, 0.2],
      [[400, 450], 0.4, 2.0],
    ],
    0.05,
  );
