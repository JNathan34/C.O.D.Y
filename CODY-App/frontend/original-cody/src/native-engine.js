'use strict';

const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { nativeLayout } = require('./native-layout');

const REQUEST_LIMIT = 1048576;
const REPLY_LIMIT = 4000000;
const STARTUP_TIMEOUT = 120000;
const SHUTDOWN_TIMEOUT = 2500;
const SHUTDOWN_MESSAGE = 'C.O.D.Y. is shutting down.';

class NativeEngine extends EventEmitter {
  constructor({ runtimeDirectory } = {}) {
    super();
    this.runtimeDirectory = runtimeDirectory;
    this.pending = new Map();
    this.lifecycle = new AbortController();
    this.status = { signedIn: false, state: 'Starting' };
  }

  get connected() { return Boolean(this.socket && !this.socket.destroyed); }
  get closed() { return this.lifecycle.signal.aborted; }

  async start() {
    if (this.closed) throw Error(SHUTDOWN_MESSAGE);
    if (this.connected) return this;
    if (this.starting) return this.starting;
    const startup = this.startEngine();
    this.starting = startup;
    try { return await startup; }
    finally { if (this.starting === startup) this.starting = null; }
  }

  async startEngine() {
    if (this.child) {
      this.child.process.kill();
      if (!await this.waitForExit(this.child)) throw Error('The previous C.O.D.Y. engine is still stopping.');
      if (this.closed) throw Error(SHUTDOWN_MESSAGE);
    }
    const { app } = require('electron');
    const layout = nativeLayout({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, userData: app.getPath('userData') });
    if (this.runtimeDirectory) {
      layout.directory = path.resolve(this.runtimeDirectory);
      layout.executable = path.join(layout.directory, 'CODYEngine.exe');
    }
    if (!fs.existsSync(layout.executable)) {
      throw Error('C.O.D.Y.’s bundled engine files are missing. Reinstall the complete C.O.D.Y. package.');
    }
    // Keep persistent state scoped to the profile, but accept connections only
    // on this launch's pipe. A previous engine cannot claim the new session.
    this.pipeName = layout.pipeName + '.' + randomUUID().replaceAll('-', '');
    const childProcess = spawn(layout.executable, ['--cody-engine', '--background', '--allow-capture'], {
      cwd: layout.directory,
      env: { ...layout.environment, CODY_ENGINE_PIPE_NAME: this.pipeName },
      windowsHide: true,
      stdio: 'ignore',
    });
    let failure;
    const child = { process: childProcess, done: new Promise(resolve => childProcess.once('close', resolve)) };
    this.child = child;
    void child.done.then(() => {
      if (this.child !== child) return;
      this.child = null;
      this.socket?.destroy();
    });
    childProcess.once('error', error => { failure = error; });
    childProcess.once('exit', code => {
      failure = Error('C.O.D.Y.’s bundled engine exited (code ' + code + ').');
    });
    const deadline = Date.now() + STARTUP_TIMEOUT;
    try {
      while (Date.now() < deadline) {
        if (this.closed) throw Error(SHUTDOWN_MESSAGE);
        if (failure) throw failure;
        try { return await this.connect(); }
        catch {
          if (failure) throw failure;
          await delay(500, undefined, { signal: this.lifecycle.signal });
        }
      }
      throw Error('C.O.D.Y.’s bundled engine did not start. Restart C.O.D.Y. and check its engine log.');
    } catch (error) {
      childProcess.kill();
      if (this.closed) throw Error(SHUTDOWN_MESSAGE);
      throw error;
    }
  }

  connect() {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection('\\\\.\\pipe\\' + this.pipeName);
      this.connectingSocket = socket;
      socket.setEncoding('utf8');
      let buffer = '';
      const timeout = setTimeout(() => socket.destroy(Error('Engine pipe timed out')), 1500);
      socket.once('connect', () => {
        clearTimeout(timeout);
        if (this.closed) { socket.destroy(); return; }
        this.connectingSocket = null;
        this.socket = socket;
        resolve(this);
      });
      socket.on('data', chunk => {
        if (this.socket !== socket || this.closed) return;
        let start = 0;
        for (let end; (end = chunk.indexOf('\n', start)) !== -1; start = end + 1) {
          if (buffer.length + end - start > REPLY_LIMIT) {
            socket.destroy(Error('Native engine reply exceeded the size limit.'));
            return;
          }
          const line = buffer + chunk.slice(start, end);
          buffer = '';
          let message;
          try { message = JSON.parse(line); } catch {}
          if (!this.receive(message)) {
            socket.destroy(Error('Received an invalid native engine message.'));
            return;
          }
        }
        if (buffer.length + chunk.length - start > REPLY_LIMIT) {
          socket.destroy(Error('Native engine reply exceeded the size limit.'));
          return;
        }
        buffer += chunk.slice(start);
      });
      socket.on('error', error => {
        clearTimeout(timeout);
        if (this.socket === socket) this.emit('diagnostic', error.message);
        else reject(error);
      });
      socket.on('close', () => {
        clearTimeout(timeout);
        if (this.connectingSocket === socket) this.connectingSocket = null;
        if (this.socket !== socket) {
          reject(Error(this.closed ? SHUTDOWN_MESSAGE : 'Native engine pipe closed before connecting.'));
          return;
        }
        this.socket = null;
        this.status = { signedIn: false, state: 'Offline' };
        this.rejectPending('C.O.D.Y. engine disconnected.');
        if (!this.closed) {
          this.child?.process.kill();
          this.emit('offline');
        }
      });
    });
  }

  receive(message) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return false;
    if (Object.hasOwn(message, 'event')) {
      const { event, data } = message;
      if (typeof event !== 'string' || !/^[a-z]+(?:-[a-z]+)*$/.test(event) ||
          ['error', 'offline', 'diagnostic'].includes(event) || !Object.hasOwn(message, 'data')) return false;
      if (event === 'phase') {
        if (typeof data?.state !== 'string') return false;
        this.status.state = data.state;
      }
      this.emit(event, data);
      return true;
    }
    const { id, result, error } = message;
    if (typeof id !== 'string' || (typeof error !== 'string' && !Object.hasOwn(message, 'result'))) return false;
    const request = this.takePending(id);
    if (request) {
      if (typeof error === 'string') request.reject(Error(error));
      else request.resolve(result);
    }
    return true;
  }

  takePending(id) {
    const request = this.pending.get(id);
    if (request) {
      this.pending.delete(id);
      clearTimeout(request.timer);
    }
    return request;
  }

  rejectPending(message) {
    for (const id of this.pending.keys()) this.takePending(id).reject(Error(message));
  }

  async request(command, args = {}) {
    const id = randomUUID();
    const payload = JSON.stringify({ ...args, id, command });
    if (payload.length > REQUEST_LIMIT) throw Error('Native engine request exceeded the size limit.');
    await this.start();
    if (this.closed) throw Error(SHUTDOWN_MESSAGE);
    if (!this.connected) throw Error('C.O.D.Y. engine disconnected.');
    const socket = this.socket;
    return new Promise((resolve, reject) => {
      const fail = error => this.takePending(id)?.reject(error);
      const timer = setTimeout(() => fail(Error('Native engine request timed out.')), 180000);
      this.pending.set(id, { resolve, reject, timer });
      socket.write(payload + '\n', error => { if (error) fail(error); });
    });
  }

  async refresh() {
    this.status = await this.request('status');
    return this.status;
  }

  async waitForExit(child) {
    // The unreferenced timeout cannot keep a standalone verification tool alive.
    return Promise.race([child.done.then(() => true), delay(SHUTDOWN_TIMEOUT, false, { ref: false })]);
  }

  close() {
    return this.closing ??= this.shutdown();
  }

  async shutdown() {
    this.lifecycle.abort();
    this.connectingSocket?.destroy();
    this.rejectPending(SHUTDOWN_MESSAGE);
    const child = this.child;
    if (this.connected) {
      const socket = this.socket;
      const flushed = new Promise(resolve => socket.end(JSON.stringify({ id: randomUUID(), command: 'quit' }) + '\n', resolve));
      if (!child) await Promise.race([flushed, delay(SHUTDOWN_TIMEOUT, undefined, { ref: false })]);
    } else {
      child?.process.kill();
    }
    if (child && !await this.waitForExit(child)) {
      child.process.kill();
      if (!await this.waitForExit(child)) this.emit('diagnostic', 'The C.O.D.Y. engine did not exit.');
    }
    // Shutdown owns this session even when there was no child (transport tests).
    this.socket?.destroy();
  }
}

module.exports = { NativeEngine };