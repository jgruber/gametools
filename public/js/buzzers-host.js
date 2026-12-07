(function () {
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(window.location.search);
  const code = (params.get('code') || 'BUZZ').toUpperCase();
  const PASS_KEY = `buzzers:pass:${code}`;

  // Passphrase comes from localStorage. If the URL still carries ?pp=
  // (legacy links, pasted shares), fold it into storage and strip it
  // from the address bar so it doesn't linger in history or referrers.
  let pp = '';
  try { pp = localStorage.getItem(PASS_KEY) || ''; } catch (_) {}
  if (params.has('pp')) {
    const fromUrl = params.get('pp') || '';
    if (fromUrl && fromUrl !== pp) {
      try { localStorage.setItem(PASS_KEY, fromUrl); } catch (_) {}
      pp = fromUrl;
    }
    const clean = new URL(window.location.href);
    clean.searchParams.delete('pp');
    history.replaceState(null, '', clean.toString());
  }

  $('roomCode').textContent = code;
  // One-shot join-token cache. When we have one, we embed it in the QR
  // URL instead of the plaintext passphrase. The mint endpoint requires
  // the passphrase; invitees redeem via /api/buzzer-rooms/:code/redeemJoinToken.
  let hostJoinToken = null;
  let hostJoinTokenExpiresAt = 0;
  let hostJoinTokenInFlight = null;
  async function ensureJoinTokenForHost() {
    if (!pp) return '';
    const now = Date.now();
    if (hostJoinToken && now < hostJoinTokenExpiresAt - 60000) return hostJoinToken;
    if (hostJoinTokenInFlight) return hostJoinTokenInFlight;
    hostJoinTokenInFlight = fetch(`/api/buzzer-rooms/${encodeURIComponent(code)}/joinToken`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passphrase: pp }),
    }).then((r) => r.json()).then((j) => {
      hostJoinTokenInFlight = null;
      if (!j || !j.ok) return '';
      hostJoinToken = j.token;
      hostJoinTokenExpiresAt = j.expiresAt;
      return hostJoinToken;
    }).catch(() => { hostJoinTokenInFlight = null; return ''; });
    return hostJoinTokenInFlight;
  }
  const buildShareUrl = (secretOrToken, isToken) => {
    const q = new URLSearchParams({ code });
    if (secretOrToken) {
      if (isToken) q.set('join', secretOrToken);
      else q.set('pp', secretOrToken);
    }
    return `${window.location.origin}/buzzers/player.html?${q}`;
  };
  function refreshJoinUrl() {
    const url = hostJoinToken ? buildShareUrl(hostJoinToken, true) : buildShareUrl(pp);
    $('joinUrl').textContent = url;
    $('qrImg').src = `/qr?data=${encodeURIComponent(url)}`;
  }
  refreshJoinUrl();
  if (pp) ensureJoinTokenForHost().then((tk) => { if (tk) refreshJoinUrl(); });
  $('roomPass').textContent = pp ? '•••' : '—';

  const LAN_MODE_KEY = `buzzers:lanMode:${code}`;
  const MODE_HINTS = {
    off:     'Everyone over Socket.IO. Simple, no WebRTC.',
    prefer:  'Phones try WebRTC to the display; fall back to server if it fails.',
    require: 'Only LAN-routed buzzes count. WAN phones are blocked.',
  };

  const socket = io({ transports: ['websocket', 'polling'] });
  socket.emit('join', { code, role: 'host', passphrase: pp }, (ack) => {
    if (!ack || !ack.ok) {
      const err = ack && ack.error;
      if (err === 'passphrase_required') {
        BuzzerLock.show(code, pp ? 'Wrong passphrase. Try again.' : null);
        return;
      }
      if (err === 'room_not_found') {
        modalAlert('Room "' + code + '" does not exist. Create it from the picker.', { title: 'Room missing' })
          .then(() => window.location.replace('/buzzers/'));
        return;
      }
      modalAlert('Could not join: ' + (err || 'unknown'), { title: 'Join failed' })
        .then(() => window.location.replace('/buzzers/'));
      return;
    }
    renderState(ack.state);
  });

  socket.on('state', renderState);
  socket.on('buzz', () => { try { Sound.ensure(); Sound.buzz(); } catch (_) {} });
  socket.on('room_deleted', async () => {
    await modalAlert('Room was deleted.', { title: 'Room deleted' });
    window.location.replace('/buzzers/');
  });

  function transportBadge(t) {
    if (t === 'rtc') return '<span class="transport-pill t-rtc" title="Direct LAN peer">⚡ LAN</span>';
    if (t === 'ws')  return '<span class="transport-pill t-ws"  title="Server (WAN)">☁ WAN</span>';
    return '<span class="transport-pill t-unknown" title="Transport unknown">·</span>';
  }

  function renderLanMode(mode) {
    document.querySelectorAll('.segmented .seg').forEach((btn) => {
      const is = btn.dataset.mode === mode;
      btn.classList.toggle('active', is);
      btn.setAttribute('aria-checked', is ? 'true' : 'false');
    });
    const hint = $('lanModeHint');
    if (hint) hint.textContent = MODE_HINTS[mode] || '';
  }

  function renderState(s) {
    window.__lastState = s;
    $('phase').textContent = s.phase;
    $('phase').className = 'phase-tag phase-' + s.phase;
    $('message').textContent = s.message || '';
    $('playerCount').textContent = s.players.length;
    renderLanMode(s.lanPeerMode || 'prefer');

    // Current buzzer
    const cur = $('currentBuzz');
    if (s.lastBuzz) {
      const color = (s.colors.find((c) => c.id === s.lastBuzz.color) || {}).hex || '#888';
      cur.className = 'current-buzz';
      cur.innerHTML = `<span class="chip" style="background:${color}"></span><strong>${escapeHtml(s.lastBuzz.name)}</strong>`
        + ' ' + transportBadge(s.lastBuzz.transport)
        + (typeof s.lastBuzz.dt === 'number' ? `<span class="dim"> · ${s.lastBuzz.dt} ms</span>` : '');
    } else {
      cur.className = 'current-buzz empty';
      cur.textContent = s.phase === 'armed' ? 'Armed — waiting for a buzz…' : 'Nobody has buzzed.';
    }

    // Buzz order
    const bo = $('buzzOrder');
    bo.innerHTML = '';
    if (!s.buzzOrder.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'None yet.';
      bo.appendChild(li);
    } else {
      s.buzzOrder.forEach((b, i) => {
        const color = (s.colors.find((c) => c.id === b.color) || {}).hex || '#888';
        const li = document.createElement('li');
        li.innerHTML = `<span class="rank">${i + 1}</span><span class="chip" style="background:${color}"></span>`
          + `<span class="who">${escapeHtml(b.name)}</span>`
          + ' ' + transportBadge(b.transport)
          + (typeof b.dt === 'number' ? `<span class="dim">${b.dt} ms</span>` : '');
        bo.appendChild(li);
      });
    }

    // Players
    const pl = $('players');
    pl.innerHTML = '';
    if (!s.players.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'Nobody has joined.';
      pl.appendChild(li);
    } else {
      s.players.forEach((p) => {
        const color = (s.colors.find((c) => c.id === p.color) || {}).hex || '#888';
        const li = document.createElement('li');
        const scoreLabel = s.scoringEnabled
          ? ` <span class="score-pill">${s.scores[p.id] || 0}</span>`
            + ` <button class="ghost small" data-score-plus="${p.id}" title="Correct (+1)">+</button>`
            + ` <button class="ghost small" data-score-minus="${p.id}" title="Minus 1">−</button>`
          : '';
        li.innerHTML = `<span class="chip" style="background:${color}"></span>`
          + `<span class="who">${escapeHtml(p.name)}</span>`
          + ' ' + transportBadge(p.transport)
          + scoreLabel
          + (p.lockedOut ? '<span class="tag out">OUT</span>' : '')
          + ` <button class="ghost small" data-kick="${p.id}">Kick</button>`;
        pl.appendChild(li);
      });
      pl.querySelectorAll('[data-kick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          socket.emit('host:kick', { playerId: btn.dataset.kick });
        });
      });
      pl.querySelectorAll('[data-score-plus]').forEach((btn) => {
        btn.addEventListener('click', () =>
          socket.emit('host:adjustScore', { playerId: btn.dataset.scorePlus, delta: 1 }));
      });
      pl.querySelectorAll('[data-score-minus]').forEach((btn) => {
        btn.addEventListener('click', () =>
          socket.emit('host:adjustScore', { playerId: btn.dataset.scoreMinus, delta: -1 }));
      });
    }
    const $toggle = document.getElementById('scoringToggle');
    if ($toggle && document.activeElement !== $toggle) $toggle.checked = !!s.scoringEnabled;
    const $exp = document.getElementById('exportScoresBtn');
    if ($exp) $exp.hidden = !s.scoringEnabled || !s.players.length;
  }

  // Scoring toggle + CSV export — feature is off by default so a host who
  // isn't keeping score doesn't see the controls at all.
  const scoringToggle = document.getElementById('scoringToggle');
  if (scoringToggle) scoringToggle.addEventListener('change', () =>
    socket.emit('host:setScoring', { enabled: scoringToggle.checked }));
  const exportBtn = document.getElementById('exportScoresBtn');
  if (exportBtn) exportBtn.addEventListener('click', () => {
    const s = window.__lastState;
    if (!s) return;
    const rows = [['player', 'color', 'score']];
    s.players.forEach((p) => {
      const col = (s.colors.find((c) => c.id === p.color) || {}).hex || '';
      rows.push([p.name, col, String(s.scores[p.id] || 0)]);
    });
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `buzzers-${code}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  $('armBtn').addEventListener('click', () => socket.emit('host:arm'));
  $('resetBtn').addEventListener('click', () => socket.emit('host:reset'));
  $('wrongBtn').addEventListener('click', () => socket.emit('host:markWrong'));
  const $stumpedArmBtn = $('stumpedArmBtn');
  if ($stumpedArmBtn) $stumpedArmBtn.addEventListener('click', () => socket.emit('host:stumpedArm'));

  // LAN-mode selector. On click, emit the new mode; the server broadcasts
  // and renderLanMode reconciles the UI from the authoritative state.
  document.querySelectorAll('.segmented .seg').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode;
      try { localStorage.setItem(LAN_MODE_KEY, mode); } catch (_) {}
      socket.emit('host:setLanPeerMode', { mode }, (_ack) => {});
    });
  });
  // On load, if we have a saved preference, send it so this host's choice
  // persists across room restarts. The server broadcasts back either way.
  try {
    const saved = localStorage.getItem(LAN_MODE_KEY);
    if (saved) socket.emit('host:setLanPeerMode', { mode: saved });
  } catch (_) {}
  $('clearRosterBtn').addEventListener('click', async () => {
    const ok = await modalConfirm('Remove all players from the roster?',
      { title: 'Clear roster', okText: 'Clear', danger: true });
    if (ok) socket.emit('host:clearRoster');
  });
  $('setPassBtn').addEventListener('click', () => {
    const v = $('newPass').value.trim();
    if (!v) return;
    socket.emit('host:setPassphrase', { passphrase: v }, (ack) => {
      const m = $('passMsg');
      if (!ack || !ack.ok) {
        m.textContent = 'Failed: ' + ((ack && ack.error) || 'unknown');
      } else {
        m.textContent = 'Updated. New join URL below refreshes.';
        $('newPass').value = '';
        try { localStorage.setItem(PASS_KEY, v); } catch (_) {}
        pp = v;
        hostJoinToken = null; hostJoinTokenExpiresAt = 0;
        refreshJoinUrl();
        ensureJoinTokenForHost().then((tk) => { if (tk) refreshJoinUrl(); });
        $('roomPass').textContent = v ? '•••' : '—';
      }
    });
  });

  // Room-scoped host actions. Delete tears the room down via the HTTP
  // endpoint (requires the passphrase, which we have in localStorage); Exit
  // just navigates away for this host and leaves the room running.
  const deleteBtn = $('deleteRoomBtn');
  const exitBtn = $('exitBtn');
  if (deleteBtn) deleteBtn.addEventListener('click', async () => {
    const ok = await modalConfirm(`Delete room "${code}"? Everyone will be disconnected.`,
      { title: 'Delete room', okText: 'Delete', danger: true });
    if (!ok) return;
    let pass = '';
    try { pass = localStorage.getItem(PASS_KEY) || ''; } catch (_) {}
    try {
      const res = await fetch(`/api/buzzer-rooms/${encodeURIComponent(code)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passphrase: pass }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) {
        $('deleteMsg').textContent = 'Failed: ' + (j.error || res.statusText);
        return;
      }
      try { localStorage.removeItem(PASS_KEY); } catch (_) {}
      window.location.replace('/buzzers/');
    } catch (e) {
      $('deleteMsg').textContent = 'Failed: ' + e.message;
    }
  });
  if (exitBtn) exitBtn.addEventListener('click', () => window.location.replace('/buzzers/'));

  document.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); socket.emit('host:arm'); }
    if (e.key === 'r' || e.key === 'R') socket.emit('host:reset');
    if (e.key === 'w' || e.key === 'W') socket.emit('host:markWrong');
  });

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }
})();
