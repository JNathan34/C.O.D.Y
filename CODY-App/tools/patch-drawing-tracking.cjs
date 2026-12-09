'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {screenMarkState}=require('./drawing-mark-state.cjs');
const {patchNativeState}=require('./drawing-layout-state.cjs');

const assets = path.resolve(__dirname, '../run/current/Assets/Engine');
function rewrite(file, anchor, replacement) {
  const filename = path.join(assets, file);
  const source = fs.readFileSync(filename, 'utf8');
  if (source.split(anchor).length !== 2) throw Error('Unexpected drawing runtime: ' + file);
  fs.writeFileSync(filename, source.replace(anchor, () => replacement));
}
function insert(file, anchor, code) { rewrite(file, anchor, code + anchor); }

// Dragging can treat touching paper as one card. Export keeps each titled
// window separate and assigns its drawn contents with the same geometry rules.
rewrite('clicky-draw-engine.js', '      cardsNow() {', '      cardsNow(separateWindows = false) {');
insert('clicky-draw-engine.js', '        const up = cardMarks.map', `        const windowMarks = separateWindows ? cardMarks.filter(c => mark(c.i).do === 'window') : [];
        const areaOf = b => (b[2] - b[0]) * (b[3] - b[1]);
        const windowOwner = c => {
          if (mark(c.i).do === 'window') return c.i;
          const x = (c.b[0] + c.b[2]) / 2, y = (c.b[1] + c.b[3]) / 2;
          return windowMarks.filter(w => x >= w.b[0] && x <= w.b[2] && y >= w.b[1] && y <= w.b[3])
            .sort((a, b) => areaOf(a.b) - areaOf(b.b) || b.i - a.i)[0]?.i;
        };
        const owners = separateWindows ? cardMarks.map(windowOwner) : [];
`);
insert('clicky-draw-engine.js', '          if (userCardOf.get(cardMarks[a].i)', '          if (separateWindows && owners[a] !== owners[b]) continue;\n');
rewrite('clicky-draw-engine.js', '          const carriedBy = userCardOf.has(i) ? cards.find(c => c.userCard === userCardOf.get(i)) : null;',
  '          const candidates = userCardOf.has(i) ? cards.filter(c => c.userCard === userCardOf.get(i)) : [];\n' +
  '          const carriedBy = (!separateWindows || candidates.length === 1) ? candidates[0] : null;');
rewrite('clicky-draw-engine.js', '          let on = cards.filter(c => c.userCard == null &&',
  '          let on = cards.filter(c => (c.userCard == null || separateWindows && candidates.includes(c)) &&');
rewrite('clicky-draw-engine.js', '          on.sort((p, q) => area(p.box) - area(q.box));',
  '          on.sort((p, q) => area(p.box) - area(q.box) || (separateWindows ? q.marks[0] - p.marks[0] : 0));');
rewrite('clicky-draw-engine.js', '      cardsNow: () => ed.cardsNow(),', '      cardsNow: separateWindows => ed.cardsNow(separateWindows),');
rewrite('clicky-draw-native.js', '    cards() {', '    cards(separateWindows = false) {');
rewrite('clicky-draw-native.js', 'session.cardsNow().map(card => {', 'session.cardsNow(separateWindows).map(card => {');

// Keep mark IDs and their native render units together. Marks attached to a
// paper, photo or model belong to that object, even if they use ring().
insert('clicky-draw-engine.js', '      keepNotesOnly() {', `      codyScreenMarks() {
        const visible = visibleMarkIndexes();
        const onCard = cardTest(visible) || (() => false);
        return visible.flatMap(i => {
          // The revealed stroke's DOM box can be only its lower/right arc.
          // Anchor geometric marks using their complete intended geometry,
          // before the pen animation has finished revealing the outline.
          const m = mark(i), bounds = m.do === 'text' ? box(i) : (markBox(m) || box(i));
          const invisible = m.do === 'dot' && m.fillAlpha === 0 && m.outline === false;
          return !invisible && pointsAtScreen(m) && !isCardMark(m) && bounds && !onCard(bounds)
            ? [{ id: i, role: m.role || '', bounds, nodes: E.NODES[i] }]
            : [];
        });
      },
      codyLooseDrawings() {
        const onCards = new Set(this.cardsNow(true).flatMap(card => card.marks));
        const separate = [], free = [];
        for (const i of visibleMarkIndexes()) {
          if (onCards.has(i) || !E.NODES[i]?.some(node => !node.__gone)) continue;
          const m = mark(i);
          if (m.do === 'stage3d' || pointsAtScreen(m) || m.role === 'tie') separate.push([i]);
          else if (m.stage == null && m.do !== 'scene3d') free.push(i);
        }
        return [...separate, ...(free.length ? clusters(free, box) : [])]
          .sort((a, b) => a[0] - b[0])
          .map(marks => marks.flatMap(i => E.NODES[i].filter(node => !node.__gone)));
      },
`);
insert('clicky-draw-engine.js', '      cardsNow: separateWindows => ed.cardsNow(separateWindows),', '      codyScreenMarks: () => ed.codyScreenMarks(),\n      codyLooseDrawings: () => ed.codyLooseDrawings(),\n');
insert('clicky-draw-native.js', '    setPieces(source)', `    codyScreenMarks() {
      return JSON.stringify((${screenMarkState.toString()})(session, unitOf));
    },
    codyLooseDrawings() {
      return JSON.stringify((session?.codyLooseDrawings() || []).map(nodes => {
        const units = new Set();
        for (const node of nodes) {
          const unit = unitOf(node);
          if (unit?.__sent && unit.parentNode && unit.parentNode.tagName !== 'defs') units.add(unit.__n);
        }
        return [...units];
      }).filter(units => units.length));
    },
`);

const nativeFile = path.join(assets, 'clicky-draw-native.js');
const nativeSource = fs.readFileSync(nativeFile, 'utf8');
fs.writeFileSync(nativeFile, patchNativeState(nativeSource));
