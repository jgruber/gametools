(function () {
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(window.location.search);
  const code = (params.get('code') || 'BUZZ').toUpperCase();
  const PASS_KEY = `buzzers:pass:${code}`;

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
  // The QR exists to invite phones in, so pp is deliberately included
  // when the room has one; omitted for open rooms.
  const q = new URLSearchParams({ code });
  if (pp) q.set('pp', pp);
  const joinUrl = `${window.location.origin}/buzzers/player.html?${q}`;
  $('qrImg').src = `/qr?data=${encodeURIComponent(joinUrl)}`;
  $('roomPass').textContent = pp || '—';

  const socket = io({ transports: ['websocket', 'polling'] });

  // Register as the LAN race judge for this room. Phones will offer
  // WebRTC data channels; we stamp their arrival and forward to the server
  // as the authoritative buzz time.
  const peer = (typeof LanPeer === 'object' && LanPeer.board) ? LanPeer.board(socket) : null;
  if (peer) {
    peer.on('message', (fromSocketId, msg) => {
      if (!msg || msg.type !== 'buzz') return;
      socket.emit('peer:buzzForward', { fromSocketId, receivedAt: Date.now() });
    });
  }

  socket.emit('join', { code, role: 'display', passphrase: pp }, (ack) => {
    if (!ack || !ack.ok) {
      const err = ack && ack.error;
      if (err === 'passphrase_required') {
        BuzzerLock.show(code, pp ? 'Wrong passphrase. Try again.' : null);
        return;
      }
      document.body.innerHTML = `<main class="page"><h1>Could not join</h1><p>${err || 'unknown'}</p><p><a href="/buzzers/">Back</a></p></main>`;
      return;
    }
    renderState(ack.state);
  });

  socket.on('state', renderState);
  socket.on('buzz', () => { try { Sound.ensure(); Sound.buzz(); } catch (_) {} });
  socket.on('room_deleted', () => {
    document.body.innerHTML = `<main class="page"><h1>Room closed</h1></main>`;
  });

  function renderState(s) {
    $('phase').textContent = s.phase;
    const stage = $('stage');
    stage.className = 'display-stage phase-' + s.phase;

    const idle = $('idleBlock');
    const armed = $('armedBlock');
    const locked = $('lockedBlock');
    idle.hidden = s.phase !== 'idle';
    armed.hidden = s.phase !== 'armed';
    locked.hidden = s.phase !== 'locked';

    if (s.lastBuzz) {
      const color = (s.colors.find((c) => c.id === s.lastBuzz.color) || {}).hex || '#888';
      $('buzzerName').textContent = s.lastBuzz.name;
      $('buzzerName').style.color = color;
      $('buzzerTime').textContent = typeof s.lastBuzz.dt === 'number' ? `${s.lastBuzz.dt} ms` : '';
      stage.style.setProperty('--buzz-color', color);
    }

    const bo = $('buzzOrder');
    bo.innerHTML = '';
    s.buzzOrder.slice(0, 6).forEach((b, i) => {
      const color = (s.colors.find((c) => c.id === b.color) || {}).hex || '#888';
      const li = document.createElement('li');
      const badge = b.transport === 'rtc'
        ? '<span class="transport-pill t-rtc" title="LAN">⚡</span>'
        : (b.transport === 'ws' ? '<span class="transport-pill t-ws" title="WAN">☁</span>' : '');
      li.innerHTML = `<span class="rank">${i + 1}</span><span class="chip" style="background:${color}"></span>${escapeHtml(b.name)}`
        + (badge ? ' ' + badge : '')
        + (typeof b.dt === 'number' ? `<span class="dim"> ${b.dt} ms</span>` : '');
      bo.appendChild(li);
    });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }
})();
