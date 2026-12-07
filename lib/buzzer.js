/*
 * Buzzer room state + Socket.IO handlers.
 *
 * State machine per room:
 *   idle  → nobody can buzz (default & after a round)
 *   armed → the next buzz wins
 *   locked → someone just buzzed; the winner and buzz order are shown,
 *            further buzzes are recorded in buzzOrder but don't change
 *            the "winner" until the host arms again or skips.
 *
 * Players are self-added (no fixed slots). Each player picks a display
 * color from a small palette so the display and host screens can show a
 * clear visual of who buzzed.
 */

const DEFAULT_ROOM = 'BUZZ';
// Empty by default: the padlock icon in the room list reflects
// `hasPassphrase`, so a non-empty default would make BUZZ look protected
// while every landing-page visitor sails straight in. Hosts can set a
// passphrase on an existing room via host:setPassphrase, create a new
// room with one from the landing page, or lock the default room by
// setting BUZZER_DEFAULT_PASSPHRASE on the container.
// If an operator didn't set a passphrase, auto-generate one at startup and
// log it. Prevents the "anyone who hits /buzzers can become host of the
// default room" footgun, while still letting a committed operator set
// BUZZER_DEFAULT_PASSPHRASE=  (empty) to deliberately leave it open.
function _autoDefaultPassphrase() {
  if (process.env.BUZZER_DEFAULT_PASSPHRASE != null) {
    return process.env.BUZZER_DEFAULT_PASSPHRASE;
  }
  const crypto = require('crypto');
  // Short-but-shareable: 6 base-32 chars, no vowels so random words don't form.
  const alphabet = '0123456789BCDFGHJKLMNPQRSTVWXYZ';
  let pass = '';
  for (let i = 0; i < 6; i++) pass += alphabet[crypto.randomInt(0, alphabet.length)];
  console.log(`[buzzers] auto-generated default-room passphrase: ${pass}`);
  console.log('[buzzers] set BUZZER_DEFAULT_PASSPHRASE to pin a value (empty string to run fully open).');
  return pass;
}
const DEFAULT_PASSPHRASE = _autoDefaultPassphrase();
const MAX_PLAYERS = 24;

// Keep colours distinct; players see what's taken and pick an untaken one.
// 16 slots fills the 4×4 picker grid on the player page.
const COLORS = [
  { id: 'red',     hex: '#e02424' },
  { id: 'orange',  hex: '#f08a24' },
  { id: 'amber',   hex: '#d9a21a' },
  { id: 'yellow',  hex: '#e6c013' },
  { id: 'lime',    hex: '#8bc720' },
  { id: 'green',   hex: '#22a845' },
  { id: 'mint',    hex: '#2fcf8f' },
  { id: 'teal',    hex: '#14a4b5' },
  { id: 'cyan',    hex: '#1aa7e3' },
  { id: 'blue',    hex: '#2563eb' },
  { id: 'indigo',  hex: '#5b3ac0' },
  { id: 'violet',  hex: '#8c3ad6' },
  { id: 'magenta', hex: '#c42fd0' },
  { id: 'pink',    hex: '#d33b8e' },
  { id: 'brown',   hex: '#8b5a2b' },
  { id: 'silver',  hex: '#b8bac4' },
];

const rooms = new Map();

const LAN_PEER_MODES = ['off', 'prefer', 'require'];
const DEFAULT_LAN_PEER_MODE = 'prefer';

function newRoom(code) {
  const room = {
    code,
    phase: 'idle', // idle | armed | locked
    passphrase: DEFAULT_PASSPHRASE,
    // players: { id, name, color, joined, transport? ('ws'|'rtc'|'unknown') }
    players: [],
    lastBuzz: null,   // { playerId, name, color, time, transport }
    buzzOrder: [],    // [{ playerId, name, color, time, dt, transport }]
    armedAt: null,    // epoch ms when host armed; used for reaction times
    lockedOutIds: [], // players marked wrong by the host — can't re-buzz until next arm
    message: null,
    lanPeerMode: DEFAULT_LAN_PEER_MODE,
    // Optional host-driven scoring. When scoringEnabled is true the host
    // page shows +/- controls per player and judgment of a buzz adds a
    // point. Scores keyed by player id; cleared with clearRoster.
    scoringEnabled: false,
    scores: {},
  };
  rooms.set(code, room);
  return room;
}

function getOrCreateDefault() {
  if (!rooms.has(DEFAULT_ROOM)) newRoom(DEFAULT_ROOM);
  return rooms.get(DEFAULT_ROOM);
}

function publicState(room) {
  return {
    code: room.code,
    phase: room.phase,
    hasPassphrase: !!room.passphrase,
    players: room.players.map((p) => ({
      id: p.id, name: p.name, color: p.color, joined: p.joined,
      lockedOut: room.lockedOutIds.includes(p.id),
      transport: p.transport || 'unknown',
    })),
    colors: COLORS,
    takenColors: room.players.filter((p) => p.joined).map((p) => p.color),
    lastBuzz: room.lastBuzz,
    buzzOrder: room.buzzOrder,
    armedAt: room.armedAt,
    message: room.message,
    lanPeerMode: room.lanPeerMode || DEFAULT_LAN_PEER_MODE,
    scoringEnabled: !!room.scoringEnabled,
    scores: room.scores || {},
  };
}

function broadcast(io, room) {
  io.to(room.code).emit('state', publicState(room));
}

function setMsg(io, room, msg, ttlMs = 2500) {
  room.message = msg;
  broadcast(io, room);
  if (!msg) return;
  setTimeout(() => {
    if (room.message === msg) {
      room.message = null;
      broadcast(io, room);
    }
  }, ttlMs);
}

function sanitizeName(s) {
  return String(s || '').replace(/[^\w .'\-]/g, '').trim().slice(0, 24) || 'Player';
}

function wireSockets(io) {
  io.on('connection', (socket) => {
    socket.data.room = null;
    socket.data.role = null;
    socket.data.playerId = null;

    socket.on('join', ({ code, role, passphrase, playerId }, cb) => {
      const wanted = String(code || DEFAULT_ROOM).toUpperCase();
      const supplied = String(passphrase || '');
      const existing = rooms.get(wanted);
      if (!existing) return cb && cb({ ok: false, error: 'room_not_found', code: wanted });
      // An unprotected room (empty passphrase) accepts anybody, regardless
      // of what the client sends. Prevents clients with a stale cached
      // passphrase from being turned away at an open door.
      if (existing.passphrase && existing.passphrase !== supplied) {
        return cb && cb({ ok: false, error: 'passphrase_required', code: wanted });
      }
      socket.join(existing.code);
      socket.data.room = existing.code;
      socket.data.role = role;
      socket.data.playerId = playerId || null;
      cb && cb({ ok: true, code: existing.code, state: publicState(existing) });
    });

    // --- Player actions ---

    socket.on('player:join', ({ name, color, playerId }, cb) => {
      const room = rooms.get(socket.data.room);
      if (!room) return cb && cb({ ok: false, error: 'not_in_room' });
      const id = playerId || socket.id;
      const n = sanitizeName(name);
      const c = COLORS.find((x) => x.id === color) ? color : COLORS[0].id;
      const existing = room.players.find((p) => p.id === id);
      if (existing) {
        existing.name = n;
        existing.color = c;
        existing.joined = true;
      } else {
        if (room.players.length >= MAX_PLAYERS) return cb && cb({ ok: false, error: 'room_full' });
        room.players.push({ id, name: n, color: c, joined: true });
      }
      socket.data.playerId = id;
      broadcast(io, room);
      cb && cb({ ok: true, playerId: id });
    });

    socket.on('player:leave', () => {
      const room = rooms.get(socket.data.room);
      if (!room) return;
      const id = socket.data.playerId;
      room.players = room.players.filter((p) => p.id !== id);
      room.lockedOutIds = room.lockedOutIds.filter((x) => x !== id);
      broadcast(io, room);
    });

    // Record a buzz for a player. `source`:
    //   'ws'  — the player's own socket emitted player:buzz; wall-clock is "now"
    //   'rtc' — the LAN display forwarded a WebRTC buzz; wall-clock is the
    //           display's arrival stamp, so the display→server WAN leg is
    //           stripped from the fairness equation.
    function recordBuzz(room, playerId, source, atWallMs) {
      if (room.phase !== 'armed' && room.phase !== 'locked') return { ok: false, error: 'not_armed' };
      const pl = room.players.find((p) => p.id === playerId);
      if (!pl || !pl.joined) return { ok: false, error: 'not_joined' };
      if (room.lockedOutIds.includes(playerId)) return { ok: false, error: 'locked_out' };
      if (room.buzzOrder.find((b) => b.playerId === playerId)) return { ok: false, error: 'already_buzzed' };
      const time = Number.isFinite(atWallMs) ? atWallMs : Date.now();
      const dt = room.armedAt ? time - room.armedAt : null;
      const entry = { playerId, name: pl.name, color: pl.color, time, dt, transport: source };
      room.buzzOrder.push(entry);
      if (room.phase === 'armed') {
        room.lastBuzz = entry;
        room.phase = 'locked';
      }
      io.to(room.code).emit('buzz', entry);
      broadcast(io, room);
      return { ok: true };
    }

    socket.on('player:buzz', (_, cb) => {
      const room = rooms.get(socket.data.room);
      if (!room) return cb && cb({ ok: false, error: 'not_in_room' });
      const id = socket.data.playerId;
      if (!id) return cb && cb({ ok: false, error: 'not_joined' });
      // In 'require' mode, only players whose transport is 'rtc' are allowed
      // to race. A ws player's buzz is refused so the host can't be beaten by
      // a laggy WAN-routed phone.
      if (room.lanPeerMode === 'require') {
        const pl = room.players.find((p) => p.id === id);
        if (!pl || pl.transport !== 'rtc') return cb && cb({ ok: false, error: 'lan_required' });
      }
      const r = recordBuzz(room, id, 'ws', Date.now());
      cb && cb(r);
    });

    socket.on('player:setTransport', ({ transport } = {}) => {
      const room = rooms.get(socket.data.room);
      if (!room) return;
      const id = socket.data.playerId;
      if (!id) return;
      const t = (transport === 'rtc' || transport === 'ws') ? transport : 'unknown';
      const pl = room.players.find((p) => p.id === id);
      if (!pl) return;
      if (pl.transport === t) return;
      pl.transport = t;
      broadcast(io, room);
    });

    socket.on('host:setLanPeerMode', ({ mode } = {}, cb) => {
      const room = rooms.get(socket.data.room);
      if (!room) return cb && cb({ ok: false, error: 'not_in_room' });
      if (!LAN_PEER_MODES.includes(mode)) return cb && cb({ ok: false, error: 'invalid_mode' });
      room.lanPeerMode = mode;
      broadcast(io, room);
      cb && cb({ ok: true, mode });
    });

    // Forwarded by a LAN-local display that received a WebRTC data-channel
    // buzz from a phone. The display stamps Date.now() at receipt and
    // passes it as `receivedAt`; the server trusts that stamp.
    socket.on('peer:buzzForward', ({ fromSocketId, receivedAt }, cb) => {
      const room = rooms.get(socket.data.room);
      if (!room) return cb && cb && cb({ ok: false, error: 'not_in_room' });
      if (socket.data.role !== 'display') return cb && cb && cb({ ok: false, error: 'not_authorized' });
      const srcSock = io.sockets.sockets.get(String(fromSocketId || ''));
      if (!srcSock || srcSock.data.room !== room.code) return cb && cb && cb({ ok: false, error: 'unknown_peer' });
      const id = srcSock.data.playerId;
      if (!id) return cb && cb && cb({ ok: false, error: 'not_joined' });
      // Sanity: cap `receivedAt` to a plausible window (not from the future,
      // not older than armedAt - 1s).
      let wall = Number(receivedAt);
      if (!Number.isFinite(wall)) wall = Date.now();
      const nowMs = Date.now();
      if (wall > nowMs + 2000) wall = nowMs;
      if (room.armedAt && wall < room.armedAt - 1000) wall = nowMs;
      const r = recordBuzz(room, id, 'rtc', wall);
      cb && cb && cb(r);
    });

    // --- Host actions ---

    socket.on('host:arm', () => {
      const room = rooms.get(socket.data.room);
      if (!room) return;
      room.phase = 'armed';
      room.lastBuzz = null;
      room.buzzOrder = [];
      room.armedAt = Date.now();
      room.lockedOutIds = [];
      broadcast(io, room);
    });

    socket.on('host:reset', () => {
      const room = rooms.get(socket.data.room);
      if (!room) return;
      room.phase = 'idle';
      room.lastBuzz = null;
      room.buzzOrder = [];
      room.armedAt = null;
      room.lockedOutIds = [];
      broadcast(io, room);
    });

    socket.on('host:setScoring', ({ enabled } = {}) => {
      const room = rooms.get(socket.data.room);
      if (!room) return;
      room.scoringEnabled = !!enabled;
      broadcast(io, room);
    });

    socket.on('host:adjustScore', ({ playerId, delta } = {}) => {
      const room = rooms.get(socket.data.room);
      if (!room || !room.scoringEnabled) return;
      const d = Math.max(-10, Math.min(10, Number(delta) || 0));
      if (!d || !playerId) return;
      room.scores[playerId] = (room.scores[playerId] || 0) + d;
      broadcast(io, room);
    });

    // "Nobody got it, arm again" — one host button covers the common
    // (mark wrong / reset / arm) sequence after a stumped question.
    socket.on('host:stumpedArm', () => {
      const room = rooms.get(socket.data.room);
      if (!room) return;
      room.phase = 'armed';
      room.lastBuzz = null;
      room.buzzOrder = [];
      room.armedAt = Date.now();
      room.lockedOutIds = [];
      broadcast(io, room);
    });

    // Host says the current buzzer was wrong; lock them out and surface the
    // next person in buzzOrder as the new "lastBuzz". If nobody's queued, the
    // room goes back to armed so others can still buzz in.
    socket.on('host:markWrong', () => {
      const room = rooms.get(socket.data.room);
      if (!room || !room.lastBuzz) return;
      const outId = room.lastBuzz.playerId;
      if (!room.lockedOutIds.includes(outId)) room.lockedOutIds.push(outId);
      const next = room.buzzOrder.find((b) => b.playerId !== outId && !room.lockedOutIds.includes(b.playerId));
      if (next) {
        room.lastBuzz = next;
        room.phase = 'locked';
      } else {
        room.lastBuzz = null;
        room.phase = 'armed'; // re-open so others can buzz
      }
      broadcast(io, room);
    });

    socket.on('host:kick', ({ playerId }) => {
      const room = rooms.get(socket.data.room);
      if (!room) return;
      room.players = room.players.filter((p) => p.id !== playerId);
      room.lockedOutIds = room.lockedOutIds.filter((x) => x !== playerId);
      if (room.lastBuzz && room.lastBuzz.playerId === playerId) room.lastBuzz = null;
      room.buzzOrder = room.buzzOrder.filter((b) => b.playerId !== playerId);
      broadcast(io, room);
    });

    socket.on('host:clearRoster', () => {
      const room = rooms.get(socket.data.room);
      if (!room) return;
      room.players = [];
      room.lockedOutIds = [];
      room.lastBuzz = null;
      room.buzzOrder = [];
      room.phase = 'idle';
      room.scores = {};
      // Players must explicitly re-tap Join; their clients listen for this
      // event and drop the autoRejoin flag so the next page load / reconnect
      // does not silently put them back in.
      io.to(room.code).emit('rosterCleared');
      broadcast(io, room);
    });

    socket.on('host:setPassphrase', ({ passphrase }, cb) => {
      const room = rooms.get(socket.data.room);
      if (!room) return cb && cb({ ok: false, error: 'not_in_room' });
      const pp = String(passphrase || '').trim().slice(0, 64);
      if (!pp) return cb && cb({ ok: false, error: 'empty_passphrase' });
      room.passphrase = pp;
      setMsg(io, room, 'Passphrase updated.');
      cb && cb({ ok: true });
    });

    socket.on('disconnect', () => {
      const room = rooms.get(socket.data.room);
      if (!room) return;
      // A player who disconnects stays in the roster (room may be on a flaky
      // phone network). Host can explicitly kick to remove.
    });
  });
}

module.exports = {
  DEFAULT_ROOM,
  DEFAULT_PASSPHRASE,
  DEFAULT_LAN_PEER_MODE,
  LAN_PEER_MODES,
  COLORS,
  rooms,
  newRoom,
  getOrCreateDefault,
  publicState,
  wireSockets,
};
