import { mountModel } from './model-viewer.js';

const url = path => new URL(path, window.location.href);
const status = document.querySelector('#selection');
try {
  const response = await fetch(url('parts.json'));
  if (!response.ok) throw new Error('Sample parts are unavailable.');
  const parts = await response.json();
  const viewer = await mountModel({
    container: document.querySelector('#model'),
    toolbar: document.querySelector('#model-tools'),
    modelUrl: url('body.glb'),
    parts,
    onSelect: id => {
      viewer.select(id);
      status.textContent = parts.find(part => part.id === id).label;
    },
  });
} catch (error) {
  status.textContent = error.message;
}
