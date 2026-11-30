'use strict';

// Embedded in the native canvas: keep this function self-contained.
function drawingLayoutState(card, state) {
  if (!state) return state;
  const cards = card.cardsNow ? card.cardsNow() : [];
  const lines = [state, '', 'Manage the existing drawing before adding more:'];
  lines.push('Use erase(id) to remove obsolete parts, move(id, dx, dy) to shift them, moveTo(id, x, y) to place their centre, or scale(id, factor) to resize. Use the actual p/m IDs in this state; never invent IDs. Edits go in your drawing program before replacement content.');
  lines.push('Keep useful content and leave a gap between independent cards. Reuse or update an existing card for the same subject. When space is full, erase obsolete content or move/resize it into free space first. Keep annotations aligned with their screen targets. Use startOver() as the first statement only when replacing the entire drawing.');
  const valid = cards.filter(c => c.box?.length === 4 && c.box.every(Number.isFinite) && c.marks?.length);
  valid.forEach((c, i) => {
    lines.push(`Card ${i + 1}: marks ${JSON.stringify(c.marks.map(m => 'm' + m))}, bounds [left,top,right,bottom] ${JSON.stringify(c.box)}. Move/erase the whole card with this array of mark IDs so its contents travel with it.`);
  });
  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      const a = valid[i].box, b = valid[j].box;
      if (Math.min(a[2], b[2]) > Math.max(a[0], b[0]) && Math.min(a[3], b[3]) > Math.max(a[1], b[1]))
        lines.push(`Overlap: cards ${i + 1} and ${j + 1}. Resolve this before adding another card in that area.`);
    }
  }
  return lines.join('\n');
}

function patchNativeState(source) {
  const stateCall = "return card.stateNow({ drawnOnly: true, maxChars: 12000, status: earlierCode ? 'The drawing is finished: all of it is on screen.' : undefined });";
  if (source.includes('return (function drawingLayoutState(card, state)')) return source;
  if (source.split(stateCall).length !== 2) throw Error('Unexpected drawing state entry point');
  return source.replace(stateCall, () => `return (${drawingLayoutState.toString()})(card, ${stateCall.slice(7, -1)});`);
}

module.exports = { drawingLayoutState, patchNativeState };
