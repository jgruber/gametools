// Tiny Web Audio helper. Synthesizes clicks / beeps / a bell so the
// project ships without audio files. Lazily creates the AudioContext
// on the first user gesture (required by browsers).
window.Sound = (function () {
  let ctx = null;

  function ensure() {
    if (!ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      ctx = new Ctx();
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function envNote({ freq, duration = 0.12, type = 'sine', gain = 0.2, attack = 0.005, release = 0.08 }) {
    const c = ensure();
    if (!c) return;
    const t0 = c.currentTime;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration + release);
    osc.connect(g).connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + duration + release + 0.02);
  }

  // Short dull tick — a very short triangle blip.
  function tick() {
    envNote({ freq: 880, duration: 0.03, type: 'triangle', gain: 0.08, attack: 0.001, release: 0.04 });
  }
  // Warning beep — higher, squarer, louder than a tick.
  function warn() {
    envNote({ freq: 1200, duration: 0.14, type: 'square', gain: 0.18, release: 0.1 });
  }
  // End-of-timer bell: two tones layered to feel chimed.
  function bell() {
    const c = ensure();
    if (!c) return;
    const t0 = c.currentTime;
    [660, 990].forEach((freq, i) => {
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      const peak = i === 0 ? 0.28 : 0.18;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(peak, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.6);
      osc.connect(g).connect(c.destination);
      osc.start(t0);
      osc.stop(t0 + 1.7);
    });
  }
  // Coin-flip "ting" — a sharp bright blip for landings / selections.
  function ting() {
    envNote({ freq: 1760, duration: 0.08, type: 'sine', gain: 0.22, release: 0.3 });
  }
  // Dice-style rattle — a brief noise burst using multiple detuned saws.
  function rattle() {
    const c = ensure();
    if (!c) return;
    const t0 = c.currentTime;
    [240, 310, 400].forEach((freq) => {
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.06, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.25);
      osc.connect(g).connect(c.destination);
      osc.start(t0);
      osc.stop(t0 + 0.3);
    });
  }

  // Buzzer noise: a short sharp sweep-down for the "buzz!" moment.
  function buzz() {
    const c = ensure();
    if (!c) return;
    const t0 = c.currentTime;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(900, t0);
    osc.frequency.exponentialRampToValueAtTime(220, t0 + 0.22);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(0.28, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3);
    osc.connect(g).connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + 0.32);
  }

  return { tick, warn, bell, ting, rattle, buzz, ensure };
})();
