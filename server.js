/*
 * gametools — static server for the solo tools (dice, timer, coin, picker,
 * teams), plus Socket.IO-based rooms for the multi-player buzzer tool.
 *
 * Buzzer room pattern is lifted from /data/project/wheeloffortune:
 *   - 4-letter room code + mandatory passphrase
 *   - Joins NEVER auto-create (except the default BUZZ room on boot)
 *   - Rooms are created explicitly via POST /api/buzzer-rooms
 *   - Every client joins with { code, role, passphrase } and receives the
 *     full public room state on every change.
 */
const path = require('path');
const http = require('http');
const express = require('express');
const QRCode = require('qrcode');
const { Server } = require('socket.io');

const buzzer = require('./lib/buzzer');

const PORT = Number(process.env.PORT) || 3000;
const app = express();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public'), {
  extensions: ['html'],
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));

// ----- QR codes for join-by-scan on the host/display pages -----
app.get('/qr', async (req, res) => {
  const data = String(req.query.data || '');
  if (!data) return res.status(400).end('missing data');
  try {
    res.type('png');
    const buf = await QRCode.toBuffer(data, { width: 280, margin: 1, errorCorrectionLevel: 'M' });
    res.send(buf);
  } catch (e) {
    res.status(500).end(String(e));
  }
});

// ----- REST surface for rooms (mirror of wheeloffortune's /api/rooms) -----

function sanitizeCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
}

app.get('/api/buzzer-rooms', (_req, res) => {
  const list = [...buzzer.rooms.values()].map((r) => ({
    code: r.code,
    phase: r.phase,
    players: r.players.filter((p) => p.joined).length,
    hasPassphrase: !!r.passphrase,
  }));
  list.sort((a, b) => a.code.localeCompare(b.code));
  res.json({ rooms: list, defaultRoom: buzzer.DEFAULT_ROOM });
});

app.post('/api/buzzer-rooms', (req, res) => {
  const code = sanitizeCode(req.body && req.body.code);
  const passphrase = String((req.body && req.body.passphrase) || '').trim().slice(0, 64);
  if (!code) return res.status(400).json({ ok: false, error: 'code_required' });
  if (!passphrase) return res.status(400).json({ ok: false, error: 'passphrase_required' });
  if (buzzer.rooms.has(code)) return res.status(409).json({ ok: false, error: 'already_exists' });
  const room = buzzer.newRoom(code);
  room.passphrase = passphrase;
  res.json({ ok: true, code });
});

// Non-destructive passphrase check so the landing page can gate access
// to the role buttons without opening a Socket.IO session.
app.post('/api/buzzer-rooms/:code/verify', (req, res) => {
  const code = sanitizeCode(req.params.code);
  const supplied = String((req.body && req.body.passphrase) || '');
  const room = buzzer.rooms.get(code);
  if (!room) return res.status(404).json({ ok: false, error: 'room_not_found' });
  if (room.passphrase && room.passphrase !== supplied) {
    return res.status(401).json({ ok: false, error: 'passphrase_required' });
  }
  res.json({ ok: true, hasPassphrase: !!room.passphrase });
});

app.delete('/api/buzzer-rooms/:code', (req, res) => {
  const code = sanitizeCode(req.params.code);
  const passphrase = String((req.body && req.body.passphrase) || req.headers['x-passphrase'] || '');
  if (!code) return res.status(400).json({ ok: false, error: 'code_required' });
  if (code === buzzer.DEFAULT_ROOM) return res.status(400).json({ ok: false, error: 'cannot_delete_default_room' });
  const room = buzzer.rooms.get(code);
  if (!room) return res.status(404).json({ ok: false, error: 'not_found' });
  if (room.passphrase !== passphrase) return res.status(403).json({ ok: false, error: 'passphrase_required' });
  io.to(code).emit('room_deleted', { code });
  io.in(code).disconnectSockets(true);
  buzzer.rooms.delete(code);
  res.json({ ok: true });
});

app.get('/healthz', (_req, res) => res.type('text').send('ok'));

// ----- HTTP + Socket.IO -----

const server = http.createServer(app);
const io = new Server(server);
buzzer.wireSockets(io);

server.listen(PORT, () => {
  buzzer.getOrCreateDefault();
  console.log(`gametools listening on http://localhost:${PORT}`);
  console.log(`buzzers default room: ${buzzer.DEFAULT_ROOM}`);
});

module.exports = { app, server, io };
