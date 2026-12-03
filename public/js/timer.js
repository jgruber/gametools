(function () {
  const $ = (id) => document.getElementById(id);
  const minutesInput = $('minutes');
  const secondsInput = $('seconds');
  const display = $('display');
  const startBtn = $('startBtn');
  const pauseBtn = $('pauseBtn');
  const resetBtn = $('resetBtn');
  const fullscreenBtn = $('fullscreenBtn');
  const statusEl = $('status');
  const topSand = $('topSand');
  const bottomSand = $('bottomSand');
  const topSandRim = $('topSandRim');
  const bottomSandRim = $('bottomSandRim');
  const sandStream = $('sandStream');
  const sandWrap = document.querySelector('.sand-timer');
  const soundTick = $('soundTick');
  const soundWarn = $('soundWarn');
  const soundBell = $('soundBell');

  let totalMs = 60_000;
  let remainingMs = 60_000;
  let running = false;
  let endAt = 0;      // epoch ms, when running
  let tickTimer = null;
  let lastWholeSec = null;
  let bellPlayed = false;

  function configuredMs() {
    const m = Math.max(0, Math.min(180, Number(minutesInput.value) || 0));
    const s = Math.max(0, Math.min(59, Number(secondsInput.value) || 0));
    return (m * 60 + s) * 1000;
  }

  function fmt(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  // Geometry of the SVG hourglass (matches timer.html viewBox 0 0 180 280).
  const G = {
    bulbLeft: 22, bulbRight: 158,  // interior bounds of each bulb
    topY: 22,                       // top of upper bulb
    neckTopY: 136,                  // where upper bulb meets neck
    neckBotY: 144,                  // where lower bulb meets neck
    floorY: 258,                    // bottom of lower bulb
    centerX: 90,
  };

  function renderSand() {
    const frac = totalMs > 0 ? remainingMs / totalMs : 0;
    const f = Math.max(0, Math.min(1, frac));
    const t = 1 - f;                // drain progress 0..1

    // Top bulb: the sand surface is a V-shaped funnel that slopes from the
    // glass walls down to a central dimple. The whole funnel slides down
    // the bulb as sand depletes.
    //
    // wallY  = height at which the sand meets the glass wall. Grows on a
    //          curve, not linearly: the bulb is widest at the top, so
    //          linear wall descent would drain a disproportionate amount
    //          of area in the first few seconds. t^2 matches the
    //          bulb-area/time ratio much more closely.
    // funnelY = y of the funnel apex. Stays a modest, constant depth below
    //          the walls (so the V never fully reaches the neck until the
    //          walls do), with a brief ramp from flat at t=0.
    const bulbSpan = G.neckTopY - G.topY;
    const wallY = G.topY + Math.pow(t, 2) * bulbSpan;
    const funnelDepthMax = 20;
    const developFactor = Math.min(1, t / 0.05);
    const funnelY = Math.min(G.neckTopY, wallY + funnelDepthMax * developFactor);
    // Use x values well outside the bulb so the clip-path cuts the sand
    // cleanly along the actual glass walls at whatever y the surface is at.
    const PAST_LEFT = -10;
    const PAST_RIGHT = 190;
    const topPts = [
      [PAST_LEFT,   wallY],
      [G.centerX,   funnelY],
      [PAST_RIGHT,  wallY],
      [PAST_RIGHT,  G.neckTopY],
      [PAST_LEFT,   G.neckTopY],
    ].map((p) => p.join(',')).join(' ');
    topSand.setAttribute('points', topPts);

    // A thin line along the sand surface defines the funnel edge.
    if (t > 0 && t < 1) {
      topSandRim.setAttribute(
        'd',
        `M ${PAST_LEFT} ${wallY} L ${G.centerX} ${funnelY} L ${PAST_RIGHT} ${wallY}`
      );
    } else {
      topSandRim.setAttribute('d', '');
    }

    // Bottom pile: conical, apex rises from the floor toward the neck.
    const apexY = G.floorY - t * (G.floorY - G.neckBotY);
    const baseHalf = 12 + t * 68;
    const botPts = [
      [G.centerX,                  apexY],
      [G.centerX - baseHalf,       G.floorY],
      [G.centerX + baseHalf,       G.floorY],
    ].map((p) => p.join(',')).join(' ');
    bottomSand.setAttribute('points', botPts);
    if (t > 0) {
      bottomSandRim.setAttribute(
        'd',
        `M ${G.centerX - baseHalf} ${G.floorY} ` +
        `L ${G.centerX} ${apexY} ` +
        `L ${G.centerX + baseHalf} ${G.floorY}`
      );
    } else {
      bottomSandRim.setAttribute('d', '');
    }

    // Falling stream between the neck and the pile apex, only while there is
    // still sand on top.
    if (running && t > 0 && t < 1) {
      sandStream.setAttribute('y', String(G.neckBotY));
      sandStream.setAttribute('height', String(Math.max(0, apexY - G.neckBotY)));
    } else {
      sandStream.setAttribute('height', '0');
    }
  }

  function render() {
    display.textContent = fmt(remainingMs);
    renderSand();
    display.classList.toggle('warn', running && remainingMs > 0 && remainingMs <= 5000);
    display.classList.toggle('done', !running && remainingMs === 0 && totalMs > 0);
    sandWrap.classList.toggle('running', running);
  }

  function setStatus(text) { statusEl.textContent = text; }

  function tick() {
    if (!running) return;
    const now = Date.now();
    remainingMs = Math.max(0, endAt - now);
    const whole = Math.ceil(remainingMs / 1000);

    if (lastWholeSec !== null && whole < lastWholeSec && whole >= 0) {
      // We just crossed a whole-second boundary.
      if (whole > 0 && whole <= 5 && soundWarn.checked) Sound.warn();
      else if (whole > 0 && soundTick.checked) Sound.tick();
    }
    lastWholeSec = whole;

    render();

    if (remainingMs <= 0) {
      running = false;
      remainingMs = 0;
      lastWholeSec = null;
      clearInterval(tickTimer);
      tickTimer = null;
      startBtn.disabled = false;
      startBtn.textContent = 'Start';
      pauseBtn.disabled = true;
      if (!bellPlayed && soundBell.checked) { Sound.bell(); bellPlayed = true; }
      setStatus('Time up.');
      render();
    }
  }

  function start() {
    Sound.ensure();
    if (!running && remainingMs === 0) {
      // Starting fresh after finish: reload config.
      totalMs = configuredMs();
      remainingMs = totalMs;
    }
    if (remainingMs <= 0) {
      totalMs = configuredMs();
      remainingMs = totalMs;
    }
    if (remainingMs <= 0) { setStatus('Set a duration first.'); return; }
    running = true;
    bellPlayed = false;
    endAt = Date.now() + remainingMs;
    lastWholeSec = Math.ceil(remainingMs / 1000);
    tickTimer = setInterval(tick, 100);
    startBtn.disabled = true;
    pauseBtn.disabled = false;
    setStatus('Running.');
    render();
  }

  function pause() {
    if (!running) return;
    running = false;
    remainingMs = Math.max(0, endAt - Date.now());
    clearInterval(tickTimer);
    tickTimer = null;
    startBtn.disabled = false;
    startBtn.textContent = 'Resume';
    pauseBtn.disabled = true;
    setStatus('Paused.');
    render();
  }

  function reset() {
    running = false;
    clearInterval(tickTimer);
    tickTimer = null;
    totalMs = configuredMs();
    remainingMs = totalMs;
    bellPlayed = false;
    lastWholeSec = null;
    startBtn.disabled = false;
    startBtn.textContent = 'Start';
    pauseBtn.disabled = true;
    setStatus('Ready.');
    render();
  }

  function applyConfigIfIdle() {
    if (!running) {
      totalMs = configuredMs();
      remainingMs = totalMs;
      startBtn.textContent = 'Start';
      render();
    }
  }

  minutesInput.addEventListener('input', applyConfigIfIdle);
  secondsInput.addEventListener('input', applyConfigIfIdle);

  document.querySelectorAll('.preset').forEach((b) => {
    b.addEventListener('click', () => {
      const s = Number(b.dataset.seconds) || 0;
      minutesInput.value = Math.floor(s / 60);
      secondsInput.value = s % 60;
      applyConfigIfIdle();
    });
  });

  startBtn.addEventListener('click', start);
  pauseBtn.addEventListener('click', pause);
  resetBtn.addEventListener('click', reset);
  fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
    else document.exitFullscreen?.();
  });

  document.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.key === ' ') { e.preventDefault(); running ? pause() : start(); }
    if (e.key === 'r' || e.key === 'R') { e.preventDefault(); reset(); }
  });

  reset();
})();
