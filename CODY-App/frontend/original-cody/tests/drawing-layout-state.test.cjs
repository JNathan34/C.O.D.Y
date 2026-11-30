'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {drawingLayoutState, patchNativeState} = require('../../../tools/drawing-layout-state.cjs');
const runtimeDirectory = path.resolve(__dirname, '../../../run/current/Assets/Engine');

test('empty drawings stay empty and older state formats still receive editing guidance', () => {
  assert.equal(drawingLayoutState({}, null), null);
  assert.equal(drawingLayoutState({}, ''), '');
  assert.match(drawingLayoutState({}, 'p3: roof note'), /erase\(id\)/);
});

test('state reports overlapping cards with complete mark groups and current bounds', () => {
  const state = drawingLayoutState({cardsNow: () => [
    {box: [100, 200, 600, 700], marks: [4, 5, 6]},
    {box: [110, 210, 620, 720], marks: [12, 13]},
    {box: [800, 200, 1000, 400], marks: [20]},
  ]}, 'p1: old note\np2: new note');
  assert.ok(state.startsWith('p1: old note\np2: new note'));
  assert.match(state, /marks \["m4","m5","m6"\]/);
  assert.match(state, /\[100,200,600,700\]/);
  assert.match(state, /Overlap: cards 1 and 2/);
  assert.doesNotMatch(state, /Overlap: cards [12] and 3/);
});

test('moving or removing a card removes its overlap warning on the next state', () => {
  let cards = [{box: [0, 0, 100, 100], marks: [1]}, {box: [50, 50, 150, 150], marks: [2]}];
  const card = {cardsNow: () => cards};
  assert.match(drawingLayoutState(card, 'state'), /Overlap:/);
  cards[1].box = [100, 0, 200, 100];
  assert.doesNotMatch(drawingLayoutState(card, 'state'), /Overlap:/);
  cards = cards.slice(1);
  assert.doesNotMatch(drawingLayoutState(card, 'state'), /m1"/);
});

test('editing examples compile against the shipping drawing engine', {skip: !fs.existsSync(path.join(runtimeDirectory, 'clicky-draw-engine.js'))}, () => {
  const root = path.resolve(__dirname, '../../..');
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(root, 'run/current/Assets/Engine/clicky-draw-engine.js'), 'utf8'), context);
  const marks = context.ClickyDraw.runCode('erase(["m4","m5","m6"]); move("p2",200,-100); moveTo("p3",400,300); scale("p4",0.75);', 1920, 1080);
  assert.equal(marks.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(Array.from(marks, m => m.op))), [
    {op: 'erase', id: ['m4','m5','m6']},
    {op: 'move', id: 'p2', dx: 200, dy: -100},
    {op: 'moveTo', id: 'p3', x: 400, y: 300},
    {op: 'scale', id: 'p4', k: 0.75},
  ]);
});

test('patched native state passes real card IDs and does not show controls for an empty canvas', {skip: !fs.existsSync(path.join(runtimeDirectory, 'clicky-draw-native.js'))}, () => {
  const root = path.resolve(__dirname, '../../..');
  const source = patchNativeState(fs.readFileSync(path.join(root, 'run/current/Assets/Engine/clicky-draw-native.js'), 'utf8'));
  assert.equal(patchNativeState(source), source);
  const begin = source.indexOf('    state() {');
  const end = source.indexOf('    feed({ code, done })', begin);
  let count = 1;
  const context = vm.createContext({session: {
    visibleCount: () => count, stateNow: () => 'p2: roof',
    cardsNow: () => [{box: [10, 20, 100, 200], marks: [7, 8]}],
  }, wholeCard: null, earlierCode: 'old drawing'});
  const canvas = vm.runInContext('({' + source.slice(begin, end) + '})', context);
  assert.match(canvas.state(), /marks \["m7","m8"\]/);
  count = 0;
  assert.equal(canvas.state(), null);
});
