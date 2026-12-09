'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { app } = require('electron');
const { NativeEngine } = require('../frontend/original-cody/src/native-engine');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cody-engine-recovery-'));
app.setPath('userData', profile);
const engine = new NativeEngine({ runtimeDirectory: process.env.CODY_TEST_RUNTIME });
const report = path.resolve(__dirname, '../reports/engine-recovery-validation.json');
const checks = [];

app.whenReady().then(async () => {
  try {
    await Promise.all([engine.start(), engine.start(), engine.start()]);
    const status = await engine.refresh();
    const original = engine.child;
    const originalPipe = engine.pipeName;
    assert.equal(status.signedIn, false);
    assert.equal(path.resolve(status.stateDirectory), path.join(profile, 'native-state'));
    checks.push('concurrent startup uses the owned engine and fresh profile');

    const disconnected = once(engine, 'offline', { signal: AbortSignal.timeout(10000) });
    const crashTime = performance.now();
    assert.equal(original.process.kill(), true);
    await disconnected;
    const offlineMs = Math.round(performance.now() - crashTime);
    assert.equal(engine.pending.size, 0);
    assert.equal(engine.status.state, 'Offline');
    await original.done;
    checks.push('terminating the owned engine closes its session');

    const recoveryTime = performance.now();
    await engine.refresh();
    const reconnectMs = Math.round(performance.now() - recoveryTime);
    assert.notEqual(engine.child.process.pid, original.process.pid);
    assert.notEqual(engine.pipeName, originalPipe);
    checks.push('explicit next request starts a new process on a new pipe');

    const next = engine.child;
    const exitTime = performance.now();
    await engine.close();
    const exitMs = Math.round(performance.now() - exitTime);
    assert.equal(await next.done, 0);
    assert.equal(engine.child, null);
    assert.equal(engine.connected, false);
    checks.push('normal exit releases the owned engine');
    fs.writeFileSync(report, JSON.stringify({ passed: true, checks, offlineMs, reconnectMs, exitMs }, null, 2));
    console.log(JSON.stringify({ checks, offlineMs, reconnectMs, exitMs }));
  } catch (error) {
    fs.writeFileSync(report, JSON.stringify({ passed: false, checks, error: error.message }, null, 2));
    console.error(error);
    process.exitCode = 1;
  } finally {
    await engine.close();
    app.exit(process.exitCode || 0);
  }
});
