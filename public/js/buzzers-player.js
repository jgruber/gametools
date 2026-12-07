(function () {
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(window.location.search);
  const code = (params.get('code') || 'BUZZ').toUpperCase();
  const PASS_KEY = `buzzers:pass:${code}`;

  let pp = '';
  try { pp = localStorage.getItem(PASS_KEY) || ''; } catch (_) {}
  // A pasted/shared URL may carry ?pp= — adopt it, save it, then strip
  // it from the bar so the secret doesn't sit in history or referrers.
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
  // One-shot QR join-token: a new QR carries ?join=TOKEN instead of the
  // plaintext passphrase. Redeem it, store the passphrase, strip the
  // token and reload clean — the normal join flow takes over.
  if (params.has('join')) {
    const token = params.get('join') || '';
    fetch(`/api/buzzer-rooms/${encodeURIComponent(code)}/redeemJoinToken`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    }).then((r) => r.json()).then((j) => {
      const u = new URL(window.location.href);
      u.searchParams.delete('join');
      if (j && j.ok) {
        try { localStorage.setItem(PASS_KEY, j.passphrase || ''); } catch (_) {}
        window.location.replace(u.toString());
      } else {
        history.replaceState(null, '', u.toString());
      }
    }).catch(() => {
      const u = new URL(window.location.href);
      u.searchParams.delete('join');
      history.replaceState(null, '', u.toString());
    });
    return; // wait for the reload / failed redeem before continuing
  }

  const STORAGE_KEY = `buzzers:${code}`;
  const stored = loadStored();

  $('roomCode').textContent = code;

  const socket = io({ transports: ['websocket', 'polling'] });
  let state = null;
  let me = null;

  // Try to establish a direct WebRTC data channel to the display (board)
  // for latency-fair buzzing. Falls back silently to Socket.IO if the
  // display isn't present or ICE can't complete. The current room mode
  // (off/prefer/require) overrides the default once state arrives.
  const peer = (typeof LanPeer === 'object' && LanPeer.player) ? LanPeer.player(socket, {
    mode: 'prefer',
    timeoutMs: 2500,
    fallbackEmit: () => socket.emit('player:buzz', {}, () => {}),
    onTransportChange: (t) => {
      socket.emit('player:setTransport', { transport: t });
      render();
    },
  }) : null;

  socket.on('connect', () => {
    socket.emit('join', { code, role: 'player', passphrase: pp, playerId: stored.playerId }, (ack) => {
      if (!ack || !ack.ok) {
        const err = ack && ack.error;
        if (err === 'passphrase_required') {
          BuzzerLock.show(code, pp ? 'Wrong passphrase. Try again.' : null);
          return;
        }
        document.body.innerHTML = `<main class="page"><h1>Could not join</h1><p>${err || 'unknown'}</p><p><a href="/buzzers/">Back</a></p></main>`;
        return;
      }
      state = ack.state;
      // Silently re-register ONLY if the user previously tapped Join in this
      // browser (stored.autoJoin). That flag is cleared on host:clearRoster so
      // that "start over" actually forces an explicit rejoin.
      if (stored.autoJoin && stored.name && stored.color) {
        socket.emit('player:join', { name: stored.name, color: stored.color, playerId: stored.playerId }, (ack2) => {
          if (ack2 && ack2.ok) {
            stored.playerId = ack2.playerId;
            saveStored();
          }
        });
      } else {
        render();
      }
    });
  });

  socket.on('state', (s) => {
    state = s;
    // Keep lan-peer's mode in sync with what the host picked for this room.
    if (peer && s.lanPeerMode && peer.mode !== s.lanPeerMode) {
      peer.setMode(s.lanPeerMode);
    }
    render();
  });
  socket.on('buzz', () => { try { Sound.ensure(); Sound.buzz(); } catch (_) {} });
  socket.on('rosterCleared', () => {
    // Host wiped the roster; make this client explicitly rejoin.
    stored.autoJoin = false;
    stored.playerId = null;
    saveStored();
    render();
  });
  socket.on('room_deleted', () => {
    document.body.innerHTML = `<main class="page"><h1>Room closed</h1><p><a href="/buzzers/">Back</a></p></main>`;
  });

  // ---- UI ----
  function render() {
    if (!state) return;
    $('phase').textContent = state.phase;
    me = stored.playerId ? state.players.find((p) => p.id === stored.playerId) : null;
    const joined = !!me && me.joined;
    $('joinPanel').hidden = joined;
    $('buzzPanel').hidden = !joined;
    $('menuBtn').hidden = !joined;
    // If we flipped away from joined, snap the sheet closed.
    if (!joined) $('menuSheet').hidden = true;

    if (joined) {
      const color = (state.colors.find((c) => c.id === me.color) || {}).hex || '#888';
      const btn = $('buzzBtn');
      btn.style.setProperty('--my-color', color);
      const already = state.buzzOrder.some((b) => b.playerId === me.id);
      const out = me.lockedOut;
      const transport = peer ? peer.transport : 'ws';
      const lanRequired = state.lanPeerMode === 'require' && transport !== 'rtc';
      btn.classList.toggle('armed', state.phase === 'armed' && !already && !out && !lanRequired);
      btn.classList.toggle('locked', state.phase === 'locked');
      btn.classList.toggle('mine', !!(state.lastBuzz && state.lastBuzz.playerId === me.id));
      btn.classList.toggle('lan-blocked', lanRequired);
      btn.disabled = state.phase === 'idle' || already || out || lanRequired;

      let status;
      if (lanRequired) status = 'LAN required — join the game WiFi to buzz.';
      else if (out) status = 'You’re out until the host arms again.';
      else if (state.phase === 'armed' && !already) status = 'ARMED — buzz!';
      else if (already) {
        const idx = state.buzzOrder.findIndex((b) => b.playerId === me.id);
        status = idx === 0 ? 'You were FIRST!' : `#${idx + 1}`;
      } else if (state.phase === 'locked') {
        status = state.lastBuzz ? `${state.lastBuzz.name} got it.` : 'Locked.';
      } else {
        status = 'Waiting for host.';
      }
      const tPill = `<span class="transport-pill t-${transport}" title="${transport === 'rtc' ? 'Direct LAN peer' : 'Server (WAN)'}">`
        + (transport === 'rtc' ? '⚡ LAN' : '☁ WAN') + '</span>';
      $('meTag').innerHTML = `<span class="chip" style="background:${color}"></span>`
        + `<span class="me-name">${escapeHtml(me.name)}</span>`
        + ' <button type="button" class="link small" id="renameBtn" title="Change your display name">rename</button>'
        + tPill
        + `<span class="me-status">${escapeHtml(status)}</span>`;
      const $ren = $('renameBtn');
      if ($ren) $ren.addEventListener('click', async () => {
        const newName = await modalPrompt('New name:', { title: 'Rename', defaultValue: me.name || '', okText: 'Rename' });
        const n = (newName || '').trim().slice(0, 24);
        if (!n || n === me.name) return;
        socket.emit('player:join', { name: n, color: me.color, playerId: stored.playerId }, (ack) => {
          if (ack && ack.ok) {
            stored.name = n;
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(stored)); } catch (_) {}
          }
        });
      });
    } else {
      renderColorGrid();
      if (stored.name) $('nameInput').value = stored.name;
    }
  }

  function renderColorGrid() {
    const grid = $('colorGrid');
    grid.innerHTML = '';
    const taken = new Set(state.takenColors || []);
    state.colors.forEach((c) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'color-chip';
      if (taken.has(c.id) && c.id !== stored.color) btn.classList.add('taken');
      if (c.id === stored.color) btn.classList.add('selected');
      btn.style.background = c.hex;
      btn.dataset.color = c.id;
      btn.setAttribute('aria-label', c.id);
      btn.addEventListener('click', () => {
        if (taken.has(c.id) && c.id !== stored.color) return;
        stored.color = c.id;
        saveStored();
        renderColorGrid();
      });
      grid.appendChild(btn);
    });
  }

  $('joinPlayerBtn').addEventListener('click', () => {
    const name = $('nameInput').value.trim() || 'Player';
    const color = stored.color || (state && state.colors[0].id);
    stored.name = name;
    stored.color = color;
    saveStored();
    socket.emit('player:join', { name, color, playerId: stored.playerId }, (ack) => {
      if (!ack || !ack.ok) {
        $('joinErr').textContent = 'Join failed: ' + ((ack && ack.error) || 'unknown');
        $('joinErr').hidden = false;
        return;
      }
      stored.playerId = ack.playerId;
      stored.autoJoin = true; // explicit opt-in; rosterCleared will clear this.
      saveStored();
    });
  });

  $('buzzBtn').addEventListener('click', () => {
    if (state && state.lanPeerMode === 'require' && (!peer || peer.transport !== 'rtc')) {
      // UI already blocks this, but belt-and-braces.
      return;
    }
    if (peer) peer.send({ type: 'buzz' });
    else socket.emit('player:buzz', {}, () => {});
  });

  $('menuBtn').addEventListener('click', () => {
    $('menuSheet').hidden = false;
  });
  $('closeMenuBtn').addEventListener('click', () => {
    $('menuSheet').hidden = true;
  });
  $('changeMeBtn').addEventListener('click', () => {
    $('menuSheet').hidden = true;
    if (me) { me.joined = false; render(); }
  });
  $('leaveBtn').addEventListener('click', () => {
    socket.emit('player:leave');
    stored.autoJoin = false;
    stored.playerId = null;
    saveStored();
    window.location.replace('/buzzers/');
  });

  // Space / Enter also buzzes (helpful on a laptop acting as a player).
  document.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!$('buzzBtn').disabled) $('buzzBtn').click();
    }
  });

  function loadStored() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  }
  function saveStored() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(stored)); } catch {}
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }
})();
