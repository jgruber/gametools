// Single form that joins an existing room or creates a new one, active-room
// chip at the top, list of existing rooms with lock icon + "Use" button, and
// a role grid for Host / Display / Player.
//
// Access gating: a locked room's role cards are disabled until the user has
// entered the passphrase here AND the server has confirmed it. That status
// is cached per-room as `buzzers:pass_ok:<CODE>` in localStorage so this
// browser doesn't need to be re-prompted on every visit.
(function () {
  const DEFAULT_ROOM = 'BUZZ';
  const LAST_ROOM_KEY = 'buzzers:lastRoom';
  const PASS_KEY = (code) => `buzzers:pass:${code}`;
  const PASS_OK_KEY = (code) => `buzzers:pass_ok:${code}`;

  const $roomInput = document.getElementById('roomInput');
  const $passphraseInput = document.getElementById('joinSecret');
  const $roomFormSubmit = document.getElementById('roomFormSubmit');
  const $activeDisplay = document.getElementById('activeRoomDisplay');
  const $roomList = document.getElementById('roomList');
  const $refresh = document.getElementById('refreshRooms');

  const ROLES = ['host', 'display', 'player'];
  const roomsByCode = new Map();

  function sanitize(code) {
    return String(code || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
  }
  function urlRoom() {
    const u = new URL(window.location.href);
    return sanitize(u.searchParams.get('code') || u.searchParams.get('room'));
  }
  function currentRoom() {
    return urlRoom() || sanitize(localStorage.getItem(LAST_ROOM_KEY)) || DEFAULT_ROOM;
  }
  function storedPass(code) {
    try { return localStorage.getItem(PASS_KEY(code)) || ''; } catch { return ''; }
  }
  function hasVerifiedPass(code) {
    try { return localStorage.getItem(PASS_OK_KEY(code)) === '1'; } catch { return false; }
  }
  function markVerified(code, pass) {
    try {
      localStorage.setItem(PASS_KEY(code), pass || '');
      localStorage.setItem(PASS_OK_KEY(code), '1');
    } catch (_) {}
  }
  function clearVerified(code) {
    try {
      localStorage.removeItem(PASS_KEY(code));
      localStorage.removeItem(PASS_OK_KEY(code));
    } catch (_) {}
  }

  async function verifyPass(code, pass) {
    try {
      const r = await fetch(`/api/buzzer-rooms/${encodeURIComponent(code)}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passphrase: pass }),
      });
      return r.ok;
    } catch { return false; }
  }

  function isActiveRoomUnlocked() {
    const room = currentRoom();
    const row = roomsByCode.get(room);
    if (!row) return true; // unknown room; the role page itself will enforce
    if (!row.hasPassphrase) return true; // open room
    return hasVerifiedPass(room);
  }

  function updateRoleGating() {
    const room = currentRoom();
    const ok = isActiveRoomUnlocked();
    for (const role of ROLES) {
      const a = document.getElementById(`link-${role}`);
      if (!a) continue;
      a.classList.toggle('disabled', !ok);
      if (ok) {
        a.href = `/buzzers/${role}.html?code=${encodeURIComponent(room)}`;
        a.removeAttribute('aria-disabled');
        a.tabIndex = 0;
      } else {
        a.removeAttribute('href');
        a.setAttribute('aria-disabled', 'true');
        a.tabIndex = -1;
      }
    }
    const gate = document.getElementById('roleGateNotice');
    if (gate) gate.hidden = ok;
  }

  // Intercept clicks on disabled role cards so they can't be followed.
  for (const role of ROLES) {
    const a = document.getElementById(`link-${role}`);
    if (!a) continue;
    a.addEventListener('click', (e) => {
      if (a.classList.contains('disabled')) {
        e.preventDefault();
        $passphraseInput.focus();
      }
    });
  }

  function setActiveRoom(code, { reflectInUrl = true } = {}) {
    const room = sanitize(code) || DEFAULT_ROOM;
    try { localStorage.setItem(LAST_ROOM_KEY, room); } catch (_) {}
    $activeDisplay.textContent = room;
    $roomInput.value = room;
    if (reflectInUrl) {
      const u = new URL(window.location.href);
      u.searchParams.set('code', room);
      history.replaceState(null, '', u.toString());
    }
    highlightActive(room);
    updateRoleGating();
  }

  async function unlockActiveRoomIfPossible() {
    const room = currentRoom();
    const row = roomsByCode.get(room);
    if (!row || !row.hasPassphrase) return; // nothing to verify
    if (hasVerifiedPass(room)) {
      // We have a confirmed passphrase — double-check it still matches the
      // server (host could have rotated it). Silent when it succeeds.
      const pass = storedPass(room);
      const ok = pass && await verifyPass(room, pass);
      if (!ok) clearVerified(room);
    }
    updateRoleGating();
  }

  function highlightActive(room) {
    [...$roomList.querySelectorAll('li')].forEach((li) => {
      li.classList.toggle('active', li.dataset.code === room);
    });
  }

  async function handleRoomFormSubmit() {
    const room = sanitize($roomInput.value);
    if (!room) return;
    const pass = $passphraseInput.value;

    const row = roomsByCode.get(room);
    const exists = !!row;

    if (!exists) {
      if (!pass) {
        alert(`Room "${room}" doesn't exist yet. Enter a passphrase to create it.`);
        $passphraseInput.focus();
        return;
      }
      try {
        const r = await fetch('/api/buzzer-rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: room, passphrase: pass }),
        });
        const j = await r.json();
        if (!j.ok) {
          alert(`Could not create room: ${j.error || 'unknown error'}`);
          return;
        }
        // The room now exists AND we just set its passphrase to `pass`.
        markVerified(room, pass);
      } catch (err) {
        alert(`Could not create room: ${err.message}`);
        return;
      }
    } else if (row.hasPassphrase) {
      // Existing locked room — confirm with the server before unlocking it
      // on this browser. Empty passphrase is treated as "clearly wrong".
      if (!pass) {
        alert(`Room "${room}" is locked. Enter the passphrase to unlock the role buttons.`);
        $passphraseInput.focus();
        return;
      }
      const ok = await verifyPass(room, pass);
      if (!ok) {
        alert('Passphrase is wrong for that room.');
        $passphraseInput.focus();
        $passphraseInput.select();
        return;
      }
      markVerified(room, pass);
    } else {
      // Existing open room — no passphrase to store.
      clearVerified(room);
    }

    setActiveRoom(room);
    $passphraseInput.value = '';
    await loadRooms();
  }

  $roomFormSubmit.addEventListener('click', handleRoomFormSubmit);
  for (const el of [$roomInput, $passphraseInput]) {
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); handleRoomFormSubmit(); }
    });
  }
  $refresh.addEventListener('click', loadRooms);

  async function promptAndVerify(code) {
    const p = prompt(`Room "${code}" is locked. Enter the passphrase:`);
    if (p == null) return false;
    const ok = await verifyPass(code, p);
    if (!ok) { alert('Passphrase is wrong for that room.'); return false; }
    markVerified(code, p);
    return true;
  }

  function renderRooms(rooms) {
    $roomList.innerHTML = '';
    if (!rooms.length) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'No active rooms yet. Type a name above to create one.';
      $roomList.appendChild(empty);
      return;
    }
    for (const r of rooms) {
      const li = document.createElement('li');
      li.dataset.code = r.code;
      li.dataset.locked = r.hasPassphrase ? '1' : '';
      const main = document.createElement('div');
      main.className = 'room-info';
      const lockIcon = r.hasPassphrase ? '<span class="lock" title="passphrase required">🔒</span> ' : '';
      main.innerHTML =
        `<span class="code">${lockIcon}${r.code}</span>` +
        `<span class="meta">${r.phase} · ${r.players} player${r.players === 1 ? '' : 's'}</span>`;
      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'primary small';
      useBtn.textContent = 'Use';
      useBtn.addEventListener('click', async () => {
        if (r.hasPassphrase && !hasVerifiedPass(r.code)) {
          const ok = await promptAndVerify(r.code);
          if (!ok) return;
        } else if (!r.hasPassphrase) {
          clearVerified(r.code);
        }
        setActiveRoom(r.code);
      });
      li.appendChild(main);
      li.appendChild(useBtn);
      $roomList.appendChild(li);
    }
    highlightActive(currentRoom());
  }

  async function loadRooms() {
    try {
      const res = await fetch('/api/buzzer-rooms');
      const j = await res.json();
      roomsByCode.clear();
      for (const r of (j.rooms || [])) roomsByCode.set(r.code, r);
      renderRooms(j.rooms || []);
      updateRoleGating();
      await unlockActiveRoomIfPossible();
    } catch (_) {
      renderRooms([]);
    }
  }

  setActiveRoom(currentRoom(), { reflectInUrl: !!urlRoom() });
  loadRooms();
})();
