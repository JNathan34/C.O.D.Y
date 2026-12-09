'use strict';
const fs = require('node:fs/promises');
const { COPYFILE_EXCL } = require('node:fs').constants;
const { randomUUID } = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { pickDrawings } = require('./picker');

const cancelled = { cancelled: true, reply: 'Drawing export cancelled.' };

function filename(title, isWindow, index) {
  const safe = String(title || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').slice(0, 60).trim();
  return (isWindow ? 'Canvas' : 'Drawing') + (safe ? ' - ' + safe : ' ' + (index + 1));
}

async function copyUnique(source, folder, name) {
  for (let number = 1; ; number++) {
    const suffix = number === 1 ? '' : ' (' + number + ')';
    const target = path.join(folder, name + suffix + '.png');
    try {
      await fs.copyFile(source, target, COPYFILE_EXCL);
      return target;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

class DrawingExport {
  constructor({ BrowserWindow, ipcMain, nativeImage, dialog, pictures, getWindow, neutralWindow, stageDrawings,
    stageAdditionalDrawings = async () => [], chooseDrawings = pickDrawings }) {
    Object.assign(this, { BrowserWindow, ipcMain, nativeImage, dialog, pictures, getWindow, neutralWindow, stageDrawings,
      stageAdditionalDrawings, chooseDrawings });
  }

  async run(signal) {
    if (this.pending) return { reply: 'The drawing picker is already open.' };
    const operation = this.pending = this.export(signal);
    try {
      return await operation;
    } finally {
      this.pending = null;
    }
  }

  async export(signal) {
    if (signal?.aborted) return cancelled;
    const token = randomUUID().replaceAll('-', '');
    const staging = path.join(os.tmpdir(), 'cody-drawing-export-' + token);
    await fs.mkdir(staging);
    try {
      const native = await this.stageDrawings(token);
      if (signal?.aborted) return cancelled;
      const additional = await this.stageAdditionalDrawings(staging, native.drawings.length);
      if (signal?.aborted) return cancelled;
      const drawings = [];
      for (const [id, drawing] of [...native.drawings, ...additional].entries()) {
        const file = path.join(staging, id + '.png');
        const image = this.nativeImage.createFromBuffer(await fs.readFile(file));
        if (image.isEmpty()) throw Error('A drawing returned an empty image.');
        const { width, height } = image.getSize();
        const scale = Math.min(1, 296 / width, 176 / height);
        const preview = image.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) });
        drawings.push({ id, title: filename(drawing.title, drawing.isWindow, id), preview: preview.toDataURL(), file });
      }
      if (!drawings.length) return { reply: 'There are no visible drawings to save.' };
      const selection = await this.chooseDrawings({
        BrowserWindow: this.BrowserWindow, ipcMain: this.ipcMain, neutralWindow: this.neutralWindow, signal,
        drawings: drawings.map(({ id, title, preview }) => ({ id, title, preview })),
      });
      if (!selection?.length || signal?.aborted) return cancelled;
      const selected = drawings.filter(drawing => selection.includes(drawing.id));
      if (!selected.length) return cancelled;
      await fs.mkdir(this.pictures, { recursive: true });
      const paths = await this.save(selected, signal);
      if (!paths.length) return cancelled;
      const reply = paths.length === 1 ? 'Drawing saved to ' + paths[0] : 'Saved ' + paths.length + ' separate PNGs to ' + path.dirname(paths[0]);
      return { path: paths[0], paths, reply, confirmation: paths.length === 1 ? 'Drawing saved.' : 'Drawings saved.' };
    } finally {
      await fs.rm(staging, { recursive: true, force: true, maxRetries: 2 }).catch(() => {});
    }
  }

  async save(selected, signal) {
    if (signal?.aborted) return [];
    const owner = this.getWindow?.();
    const parent = owner && !owner.isDestroyed() && owner.isVisible() ? [owner] : [];
    if (selected.length === 1) {
      const [drawing] = selected;
      const { canceled, filePath } = await this.dialog.showSaveDialog(...parent, {
        title: 'Save drawing', defaultPath: path.join(this.pictures, drawing.title + '.png'),
        filters: [{ name: 'PNG image', extensions: ['png'] }], properties: ['createDirectory', 'showOverwriteConfirmation'],
      });
      if (canceled || !filePath || signal?.aborted) return [];
      const target = /\.png$/i.test(filePath) ? filePath : filePath + '.png';
      await fs.copyFile(drawing.file, target, COPYFILE_EXCL);
      return [target];
    }
    const { canceled, filePaths } = await this.dialog.showOpenDialog(...parent, {
      title: 'Save drawings to a folder', defaultPath: this.pictures,
      properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
    });
    if (canceled || !filePaths?.[0] || signal?.aborted) return [];
    const saved = [];
    try {
      for (const item of selected) {
        signal?.throwIfAborted();
        saved.push(await copyUnique(item.file, filePaths[0], item.title));
      }
      return saved;
    } catch (error) {
      await Promise.allSettled(saved.map(file => fs.unlink(file)));
      if (signal?.aborted) return [];
      throw error;
    }
  }
}

module.exports = { DrawingExport };
