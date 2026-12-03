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
const DEFAULT_PASSPHRASE = process.env.BUZZER_DEFAULT_PASSPHRASE || '';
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

function newRoom(code) {
  const room = {
    code,
    phase: 'idle', // idle | armed | locked
    passphrase: DEFAULT_PASSPHRASE,
    players: [],      // { id, name, color, joined }
    lastBuzz: null,   // { playerId, name, color, time }
    buzzOrder: [],    // [{ playerId, name, color, time, dt (ms after lastArm) }]
    armedAt: null,    // epoch ms when host armed; used for reaction times
    lockedOutIds: [], // players marked wrong by the host — can't re-buzz until next arm
    message: null,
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
    })),
    colors: COLORS,
    takenColors: room.players.filter((p) => p.joined).map((p) => p.color),
    lastBuzz: room.lastBuzz,
    buzzOrder: room.buzzOrder,
    armedAt: room.armedAt,
    message: room.message,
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

    socket.on('player:buzz', (_, cb) => {
      const room = rooms.get(socket.data.room);
      if (!room) return cb && cb({ ok: false, error: 'not_in_room' });
      if (room.phase !== 'armed' && room.phase !== 'locked') return cb && cb({ ok: false, error: 'not_armed' });
      const id = socket.data.playerId;
      const pl = room.players.find((p) => p.id === id);
      if (!pl || !pl.joined) return cb && cb({ ok: false, error: 'not_joined' });
      if (room.lockedOutIds.includes(id)) return cb && cb({ ok: false, error: 'locked_out' });
      // Already buzzed this round?
      if (room.buzzOrder.find((b) => b.playerId === id)) return cb && cb({ ok: false, error: 'already_buzzed' });
      const now = Date.now();
      const dt = room.armedAt ? now - room.armedAt : null;
      const entry = { playerId: id, name: pl.name, color: pl.color, time: now, dt };
      room.buzzOrder.push(entry);
      if (room.phase === 'armed') {
        room.lastBuzz = entry;
        room.phase = 'locked';
      }
      io.to(room.code).emit('buzz', entry); // one-shot event for sound
      broadcast(io, room);
      cb && cb({ ok: true });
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
  COLORS,
  rooms,
  newRoom,
  getOrCreateDefault,
  publicState,
  wireSockets,
};
