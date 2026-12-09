'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('recorder time includes frames buffered before start and excludes pauses and encoder flush', async () => {
  let now = 0;
  let command;
  const replies = [];
  const track = { stop() {} };

  class MediaRecorder {
    static isTypeSupported() { return true; }
    addEventListener(name, listener) { this[name + 'Listener'] = listener; }
    start() {
      now += 3800;
      this.onstart();
    }
    pause() {
      now += 50;
      this.pauseListener();
    }
    resume() {
      now += 25;
      this.resumeListener();
    }
    stop() {
      now += 600;
      this.stopListener();
    }
  }

  const source = readFileSync(path.join(__dirname, '../src/screen-recorder/recorder.js'), 'utf8');
  vm.runInNewContext(source, {
    MediaRecorder,
    performance: { now: () => now },
    navigator: { mediaDevices: { getUserMedia: async () => ({ getVideoTracks: () => [track], getTracks: () => [track] }) } },
    window: { screenRecorder: {
      onCommand: handler => { command = handler; },
      response: reply => replies.push(reply),
    } },
  });
  async function run(action, expected) {
    await command({ action });
    assert.equal(replies.at(-1).error, undefined);
    assert.equal(replies.at(-1).result.elapsedMs, expected);
  }

  await run('start', 3800);
  now += 1200;
  await run('pause', 5000);
  now += 1500;
  await run('resume', 5025);
  now += 975;
  await run('stop', 6000);

  await run('start', 3800);
  now += 700;
  await run('pause', 4500);
  now += 2000;
  await run('stop', 4500);
});
