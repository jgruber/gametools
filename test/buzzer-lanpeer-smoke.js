#!/usr/bin/env node
/*
 * Smoke test for the lan-peer integration in the gametools buzzer.
 *
 * Boots the server in-process (no WebRTC — Node has no RTCPeerConnection)
 * and verifies:
 *   1. Baseline: a Socket.IO buzz still works, tagged transport='ws'.
 *   2. Signaling relay: registerBoard / listBoards / signal fanout.
 *   3. peer:buzzForward from a display socket records the buzz with the
 *      forwarded wall-clock time and transport='rtc'.
 *   4. peer:buzzForward from a non-display socket is rejected.
 */
const path = require('path');
const http = require('http');
const { io: Client } = require('socket.io-client');

process.env.PORT = process.env.PORT || '3461';
process.env.BUZZER_DEFAULT_PASSPHRASE = '';

const srv = require(path.join(__dirname, '..', 'server.js'));
srv.server.listen(Number(process.env.PORT), '127.0.0.1');

const BASE = `http://127.0.0.1:${process.env.PORT}`;
const ROOM = 'BUZZ';

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function track(sock) {
  const t = { latest: null, buzzes: [], signals: [], boardsAvailable: [] };
  sock.on('state', (s) => { t.latest = s; });
  sock.on('buzz', (b) => { t.buzzes.push(b); });
  sock.on('lanpeer:signal', (m) => { t.signals.push(m); });
  sock.on('lanpeer:boardAvailable', (m) => { t.boardsAvailable.push(m); });
  sock._t = t;
  return t;
}

function join(role, extra) {
  return new Promise((resolve, reject) => {
    const sock = Client(BASE, { transports: ['websocket'], forceNew: true });
    track(sock);
    sock.on('connect', () => {
      sock.emit('join', Object.assign({ code: ROOM, role, passphrase: '' }, extra || {}), (ack) => {
        if (!ack || !ack.ok) return reject(new Error('join_failed: ' + JSON.stringify(ack)));
        resolve(sock);
      });
    });
    sock.on('connect_error', reject);
  });
}

function request(sock, event, data, timeoutMs = 400) {
  return new Promise((resolve) => {
    let settled = false;
    sock.emit(event, data, (r) => { settled = true; resolve(r); });
    setTimeout(() => { if (!settled) resolve(null); }, timeoutMs);
  });
}

async function waitFor(fn, label, ms = 3000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { if (fn()) return true; await sleep(20); }
  throw new Error('timeout waiting for ' + label);
}

async function main() {
  // Wait for listen
  for (let i = 0; i < 40; i++) { try { await new Promise((r, j) => http.get(BASE + '/healthz', (res) => { res.resume(); r(); }).on('error', j)); break; } catch { await sleep(50); } }

  const host = await join('host');
  const display = await join('display');
  const alice = await join('player');
  const bob = await join('player');

  // Players register themselves
  const aliceAck = await request(alice, 'player:join', { name: 'Alice', color: 'red' });
  if (!aliceAck || !aliceAck.ok) throw new Error('alice join failed: ' + JSON.stringify(aliceAck));
  const bobAck = await request(bob, 'player:join', { name: 'Bob', color: 'blue' });
  if (!bobAck || !bobAck.ok) throw new Error('bob join failed: ' + JSON.stringify(bobAck));

  // --- 1. Baseline Socket.IO path still works, tagged transport='ws' ---
  host.emit('host:arm');
  await waitFor(() => host._t.latest && host._t.latest.phase === 'armed', 'phase=armed (#1)');
  const b1 = await request(alice, 'player:buzz', {});
  if (!b1 || !b1.ok) throw new Error('alice ws buzz failed: ' + JSON.stringify(b1));
  await waitFor(() => host._t.latest && host._t.latest.buzzOrder.length === 1, 'alice in buzzOrder');
  const bz1 = host._t.latest.buzzOrder[0];
  if (bz1.name !== 'Alice') throw new Error('expected Alice first, got ' + bz1.name);
  if (bz1.transport !== 'ws') throw new Error('expected transport=ws, got ' + bz1.transport);
  console.log('OK: Socket.IO buzz path works, tagged transport=ws');

  // --- 2. Signaling relay: register, list, signal ---
  const regAck = await request(display, 'lanpeer:registerBoard', null);
  if (!regAck || !regAck.ok) throw new Error('registerBoard failed: ' + JSON.stringify(regAck));
  // The register event should have fanned out a boardAvailable to everyone in the room,
  // including alice and bob.
  await waitFor(() => alice._t.boardsAvailable.length >= 1 && bob._t.boardsAvailable.length >= 1, 'boardAvailable fanout');
  if (alice._t.boardsAvailable[0].boardId !== display.id) throw new Error('boardAvailable id mismatch');

  const list = await request(alice, 'lanpeer:listBoards', null);
  if (!list || !list.ok) throw new Error('listBoards failed');
  if (!list.boards.includes(display.id)) throw new Error('display not in boards list');

  // A signal from alice to display should arrive verbatim.
  alice.emit('lanpeer:signal', { to: display.id, kind: 'offer', data: { sdpType: 'fake' } });
  await waitFor(() => display._t.signals.length >= 1, 'signal fanout');
  const sig = display._t.signals[0];
  if (sig.from !== alice.id || sig.kind !== 'offer' || !sig.data || sig.data.sdpType !== 'fake') {
    throw new Error('relayed signal malformed: ' + JSON.stringify(sig));
  }
  // A signal to a stranger (host's socket id) with mismatched room should be dropped — here
  // host is in the same room, so it will go through. Instead test: signal to a bogus id is a no-op.
  const before = host._t.signals.length;
  alice.emit('lanpeer:signal', { to: 'does-not-exist', kind: 'offer', data: {} });
  await sleep(100);
  if (host._t.signals.length !== before) throw new Error('signal to bogus id must not leak');
  console.log('OK: lan-peer signaling relay works (register, list, fanout, drop-unknown)');

  // --- 3. peer:buzzForward from the display records a buzz with the forwarded wall-time ---
  host.emit('host:reset');
  await waitFor(() => host._t.latest && host._t.latest.phase === 'idle', 'phase=idle after reset');
  host.emit('host:arm');
  await waitFor(() => host._t.latest.phase === 'armed', 'phase=armed (#2)');
  const armedAt = host._t.latest.armedAt;
  const forwardedTime = armedAt + 42; // 42ms into the race

  const fAck = await request(display, 'peer:buzzForward', { fromSocketId: bob.id, receivedAt: forwardedTime });
  if (!fAck || !fAck.ok) throw new Error('peer:buzzForward failed: ' + JSON.stringify(fAck));
  await waitFor(() => host._t.latest.buzzOrder.length === 1 && host._t.latest.buzzOrder[0].playerId === bobAck.playerId, 'bob in buzzOrder after forward');
  const bz2 = host._t.latest.buzzOrder[0];
  if (bz2.transport !== 'rtc') throw new Error('expected transport=rtc, got ' + bz2.transport);
  if (bz2.time !== forwardedTime) throw new Error('expected time=' + forwardedTime + ', got ' + bz2.time);
  if (bz2.dt !== 42) throw new Error('expected dt=42, got ' + bz2.dt);
  console.log('OK: peer:buzzForward records transport=rtc with forwarded wall-time');

  // --- 4. peer:buzzForward from a non-display socket is rejected ---
  const badAck = await request(alice, 'peer:buzzForward', { fromSocketId: bob.id, receivedAt: Date.now() });
  if (!badAck || badAck.ok) throw new Error('peer:buzzForward from non-display should fail');
  if (badAck.error !== 'not_authorized') throw new Error('expected not_authorized, got ' + badAck.error);
  console.log('OK: peer:buzzForward rejects non-display sockets');

  // --- 5. unregisterBoard fans out boardGone ---
  bob._t.boardsAvailable.length = 0;
  const alicePrev = alice._t.boardsAvailable.length;
  display.disconnect();
  await sleep(100);
  // The server fires boardGone on disconnect; alice/bob should have seen it as a
  // socket event. (track() only watches boardAvailable, not boardGone, so we assert
  // via a fresh listBoards from alice.)
  const list2 = await request(alice, 'lanpeer:listBoards', null);
  if (!list2 || !list2.ok) throw new Error('listBoards after disconnect failed');
  if (list2.boards.includes(display.id)) throw new Error('display still listed after disconnect');
  console.log('OK: board de-registers on disconnect');

  // --- 6. Mode + transport plumbing ---
  // Default mode is 'prefer'.
  if (host._t.latest.lanPeerMode !== 'prefer') throw new Error('default mode should be prefer, got ' + host._t.latest.lanPeerMode);

  // Host switches to 'require'.
  const mAck = await request(host, 'host:setLanPeerMode', { mode: 'require' });
  if (!mAck || !mAck.ok || mAck.mode !== 'require') throw new Error('setLanPeerMode(require) failed: ' + JSON.stringify(mAck));
  await waitFor(() => host._t.latest.lanPeerMode === 'require', 'mode propagated');

  // Reset the game for a fresh round.
  host.emit('host:reset');
  await waitFor(() => host._t.latest.phase === 'idle', 'phase=idle after reset');
  host.emit('host:arm');
  await waitFor(() => host._t.latest.phase === 'armed', 'phase=armed under require');

  // Alice has not reported rtc; she's assumed ws. Her buzz must be refused.
  const blocked = await request(alice, 'player:buzz', {});
  if (!blocked || blocked.ok) throw new Error('require+ws buzz should fail, got ' + JSON.stringify(blocked));
  if (blocked.error !== 'lan_required') throw new Error('expected lan_required, got ' + blocked.error);

  // Alice reports her transport as rtc — now her ws buzz would be allowed too,
  // but the test is specifically that `require` keys on the stored transport.
  alice.emit('player:setTransport', { transport: 'rtc' });
  await waitFor(() => {
    const me = host._t.latest.players.find((p) => p.id === aliceAck.playerId);
    return me && me.transport === 'rtc';
  }, 'alice transport=rtc in state');

  const allowed = await request(alice, 'player:buzz', {});
  if (!allowed || !allowed.ok) throw new Error('require+rtc buzz should succeed, got ' + JSON.stringify(allowed));
  await waitFor(() => host._t.latest.buzzOrder.length === 1 && host._t.latest.buzzOrder[0].playerId === aliceAck.playerId, 'alice in buzzOrder after rtc-marked');
  console.log('OK: require mode blocks ws, allows rtc-marked players; transport state propagates');

  // Switch back to 'prefer' so Bob (still ws) can buzz too.
  host.emit('host:reset');
  await waitFor(() => host._t.latest.phase === 'idle', 'phase=idle after reset#2');
  await request(host, 'host:setLanPeerMode', { mode: 'prefer' });
  await waitFor(() => host._t.latest.lanPeerMode === 'prefer', 'mode back to prefer');
  host.emit('host:arm');
  await waitFor(() => host._t.latest.phase === 'armed', 'phase=armed under prefer');
  const bobBuzz = await request(bob, 'player:buzz', {});
  if (!bobBuzz || !bobBuzz.ok) throw new Error('prefer+ws bob buzz should succeed, got ' + JSON.stringify(bobBuzz));
  console.log('OK: prefer mode allows ws buzzes');

  // Invalid mode is refused.
  const bad = await request(host, 'host:setLanPeerMode', { mode: 'bogus' });
  if (!bad || bad.ok) throw new Error('setLanPeerMode(bogus) should fail');
  if (bad.error !== 'invalid_mode') throw new Error('expected invalid_mode, got ' + bad.error);
  console.log('OK: invalid lanPeerMode values are refused');

  [host, alice, bob].forEach((s) => s.close());
  setTimeout(() => process.exit(0), 50);
}

main().catch((e) => {
  console.error('FAIL:', e && e.stack || e);
  process.exit(1);
});
