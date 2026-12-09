'use strict';
const grid = document.getElementById('drawings');
const count = document.getElementById('count');
const save = document.getElementById('save');
const selected = new Set();
const tiles = new Map();

function updateSelection() {
  for (const [id, button] of tiles) button.setAttribute('aria-pressed', selected.has(id));
  count.textContent = selected.size + ' selected';
  save.disabled = selected.size === 0;
  save.textContent = selected.size > 1 ? 'Save ' + selected.size + ' PNGs' : 'Save PNG';
}

function select(id, multi) {
  if (!multi) selected.clear();
  if (selected.has(id)) selected.delete(id);
  else selected.add(id);
  updateSelection();
}

window.drawingPicker.onItems(drawings => {
  for (const { id, title, preview } of drawings) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'drawing';
    const imageArea = document.createElement('span');
    imageArea.className = 'preview';
    const image = document.createElement('img');
    image.src = preview;
    image.alt = '';
    imageArea.append(image);
    const label = document.createElement('span');
    label.className = 'title';
    label.textContent = title;
    button.append(imageArea, label);
    button.addEventListener('click', event => select(id, event.ctrlKey));
    button.addEventListener('keydown', event => {
      if (event.key === ' ' && event.ctrlKey) {
        event.preventDefault();
        if (!event.repeat) select(id, true);
      }
    });
    tiles.set(id, button);
    grid.append(button);
  }
  updateSelection();
  tiles.values().next().value?.focus();
});

save.addEventListener('click', () => {
  if (selected.size) window.drawingPicker.finish([...selected]);
});
document.getElementById('cancel').addEventListener('click', () => window.drawingPicker.finish(null));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') window.drawingPicker.finish(null);
});
