'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const net = require('node:net');
const { test } = require('node:test');
const { NativeEngine } = require('../src/native-engine');

async function fixture(t) {
  const engine = new NativeEngine();
  engine.pipeName = 'CODY.Engine.test.' + randomUUID().replaceAll('-', '');
  const pipe = '\\\\.\\pipe\\' + engine.pipeName;
  const server = net.createServer();
  const peers = new Set();
  server.on('connection', peer => {
    peers.add(peer);
    peer.on('error', () => {});
    peer.on('close', () => peers.delete(peer));
  });
  server.listen(pipe);
  await once(server, 'listening');
  let starts = 0;
  engine.startEngine = () => { starts++; return engine.connect(); };
  t.after(() => {
    for (const peer of peers) peer.destroy();
    server.close();
  });
  const connected = once(server, 'connection');
  await Promise.all([engine.start(), engine.start()]);
  const [peer] = await connected;
  assert.equal(starts, 1);
  return { engine, server, peer };
}

async function nextRequest(peer) {
  const [bytes] = await once(peer, 'data');
  return JSON.parse(bytes.toString());
}

test('oversized or unserializable requests fail without sending or leaving pending work', async t => {
  const { engine, peer } = await fixture(t);
  let sent = false;
  peer.on('data', () => { sent = true; });
  const cycle = {};
  cycle.self = cycle;
  await assert.rejects(engine.request('status', cycle), /circular/i);
  await assert.rejects(engine.request('status', { text: 'x'.repeat(1048576) }), /size limit/i);
  assert.equal(sent, false);
  assert.equal(engine.pending.size, 0);
});

test('disconnect rejects in-flight work and a later connection does not replay it', async t => {
  const { engine, server, peer } = await fixture(t);
  const observed = nextRequest(peer);
  const pending = assert.rejects(engine.request('action'), /disconnected/i);
  const first = await observed;
  const offline = once(engine, 'offline');
  peer.destroy();
  await pending;
  await offline;
  assert.equal(engine.pending.size, 0);

  const connecting = once(server, 'connection');
  await engine.start();
  const [newPeer] = await connecting;
  const requested = nextRequest(newPeer);
  const result = engine.request('status');
  const second = await requested;
  assert.equal(second.command, 'status');
  assert.notEqual(first.id, second.id);
  // The stale reply and a split current reply arrive in the same byte stream.
  newPeer.write(JSON.stringify({ id: first.id, result: 'stale' }) + '\n');
  newPeer.write('{"id":');
  newPeer.write(JSON.stringify(second.id) + ',"result":"ready"}\n');
  assert.equal(await result, 'ready');
});

test('malformed messages disconnect the session and fail pending requests', async t => {
  const { engine, peer } = await fixture(t);
  const observed = nextRequest(peer);
  const pending = assert.rejects(engine.request('status'), /disconnected/i);
  const offline = once(engine, 'offline');
  await observed;
  peer.write('invalid JSON\n');
  await pending;
  await offline;
  assert.equal(engine.pending.size, 0);
});

test('closing rejects pending requests and prevents reconnection', async t => {
  const { engine, peer } = await fixture(t);
  const observed = nextRequest(peer);
  const pending = assert.rejects(engine.request('status'), /shutting down/i);
  await observed;
  const quit = nextRequest(peer);
  await engine.close();
  assert.equal((await quit).command, 'quit');
  await pending;
  await assert.rejects(engine.start(), /shutting down/i);
});