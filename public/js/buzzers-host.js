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
  // Share URL / QR deliberately include pp so invitees can actually join.
  const buildShareUrl = (secret) => {
    const q = new URLSearchParams({ code });
    if (secret) q.set('pp', secret);
    return `${window.location.origin}/buzzers/player.html?${q}`;
  };
  const joinUrl = buildShareUrl(pp);
  $('joinUrl').textContent = joinUrl;
  $('qrImg').src = `/qr?data=${encodeURIComponent(joinUrl)}`;
  $('roomPass').textContent = pp || '—';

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
        alert('Room "' + code + '" does not exist. Create it from the picker.');
        window.location.href = '/buzzers/';
        return;
      }
      alert('Could not join: ' + (err || 'unknown'));
      window.location.href = '/buzzers/';
      return;
    }
    renderState(ack.state);
  });

  socket.on('state', renderState);
  socket.on('buzz', () => { try { Sound.ensure(); Sound.buzz(); } catch (_) {} });
  socket.on('room_deleted', () => {
    alert('Room was deleted.');
    window.location.href = '/buzzers/';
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
        li.innerHTML = `<span class="chip" style="background:${color}"></span>`
          + `<span class="who">${escapeHtml(p.name)}</span>`
          + ' ' + transportBadge(p.transport)
          + (p.lockedOut ? '<span class="tag out">OUT</span>' : '')
          + ` <button class="ghost small" data-kick="${p.id}">Kick</button>`;
        pl.appendChild(li);
      });
      pl.querySelectorAll('[data-kick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          socket.emit('host:kick', { playerId: btn.dataset.kick });
        });
      });
    }
  }

  $('armBtn').addEventListener('click', () => socket.emit('host:arm'));
  $('resetBtn').addEventListener('click', () => socket.emit('host:reset'));
  $('wrongBtn').addEventListener('click', () => socket.emit('host:markWrong'));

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
  $('clearRosterBtn').addEventListener('click', () => {
    if (confirm('Remove all players from the roster?')) socket.emit('host:clearRoster');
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
        const newUrl = buildShareUrl(v);
        $('joinUrl').textContent = newUrl;
        $('qrImg').src = `/qr?data=${encodeURIComponent(newUrl)}`;
        $('roomPass').textContent = v;
      }
    });
  });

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
