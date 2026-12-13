import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export async function mountModel({ container, modelUrl, parts, onSelect, toolbar }) {
  const response = await fetch(modelUrl, { credentials: 'omit' });
  if (!response.ok) throw new Error(`Model download failed (HTTP ${response.status}).`);
  const bytes = await response.arrayBuffer();
  // Keep model loads self-contained. Reject external file references in the GLB JSON chunk.
  const header = new DataView(bytes);
  if (bytes.byteLength < 20 || header.getUint32(0, true) !== 0x46546c67
      || header.getUint32(4, true) !== 2 || header.getUint32(16, true) !== 0x4e4f534a) {
    throw new Error('Expected a GLB 2 model.');
  }
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, header.getUint32(12, true))));
  if ([...(json.buffers || []), ...(json.images || [])].some(entry => entry.uri)) {
    throw new Error('Models must embed their buffers and images.');
  }
  const { scene: model } = await new GLTFLoader().parseAsync(bytes, '');
  const nodes = new Map();
  const partForNode = new Map();
  const passThroughParts = new Set();
  const originalMaterials = new Map();
  for (const { id, node, pickThrough } of parts) {
    const object = model.getObjectByName(node);
    if (!object || partForNode.has(object)) throw new Error(`Invalid or duplicate model node: ${node}`);
    partForNode.set(object, id);
    if (pickThrough) passThroughParts.add(id);
    const meshes = [];
    object.traverse(child => {
      if (!child.isMesh) return;
      if (!originalMaterials.has(child)) {
        child.material = Array.isArray(child.material)
          ? child.material.map(material => material.clone())
          : child.material.clone();
        originalMaterials.set(child, [child.material].flat().map(material => ({
          material, transparent: material.transparent, opacity: material.opacity,
          depthWrite: material.depthWrite, emissive: material.emissive?.getHex(),
        })));
      }
      meshes.push(child);
    });
    if (!meshes.length) throw new Error(`Model node has no meshes: ${node}`);
    nodes.set(id, { object, meshes });
  }

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#F6F5F0');
  scene.add(model, new THREE.HemisphereLight('#ffffff', '#405447', 2));
  const light = new THREE.DirectionalLight('#ffffff', 2);
  light.position.set(2, 4, 5);
  scene.add(light);

  const bounds = new THREE.Box3().setFromObject(model);
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3()).length();
  if (!Number.isFinite(size) || size <= 0) throw new Error('The model has no visible geometry.');
  const camera = new THREE.PerspectiveCamera(34, 1, size / 200, size * 25);
  camera.position.copy(center).add(new THREE.Vector3(size * 0.13, size * 0.05, size * 1.65));
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  container.append(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(center);
  const initialDistance = camera.position.distanceTo(controls.target);
  controls.minDistance = size * 0.25;
  controls.maxDistance = size * 8;
  controls.update();

  const render = () => renderer.render(scene, camera);
  controls.addEventListener('change', render);
  const resize = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    render();
  });
  resize.observe(container);

  const fadedParts = new Set();
  let fadedMeshes = new Set();
  let selected;
  let rotateButton, panButton, fadeButton, restoreButton;

  function setMode(panning) {
    controls.mouseButtons.LEFT = panning ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    controls.mouseButtons.RIGHT = panning ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
    controls.touches.ONE = panning ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
    rotateButton.setAttribute('aria-pressed', String(!panning));
    panButton.setAttribute('aria-pressed', String(panning));
  }

  function updateParts() {
    fadedMeshes = new Set([...fadedParts].flatMap(id => nodes.get(id).meshes));
    const selectedMeshes = new Set(nodes.get(selected)?.meshes);
    for (const [mesh, originals] of originalMaterials) {
      const faded = fadedMeshes.has(mesh);
      for (const { material, transparent, opacity, depthWrite, emissive } of originals) {
        if (material.transparent !== (faded || transparent)) {
          material.transparent = faded || transparent;
          material.needsUpdate = true;
        }
        material.opacity = faded ? Math.min(opacity, 0.08) : opacity;
        material.depthWrite = !faded && depthWrite;
        if (emissive !== undefined) {
          material.emissive.set(!faded && selectedMeshes.has(mesh) ? '#C47C39' : emissive);
        }
      }
    }
    if (toolbar) {
      fadeButton.disabled = !selected;
      fadeButton.textContent = fadedParts.has(selected) ? 'Restore selected' : 'Fade selected';
      restoreButton.disabled = !fadedParts.size;
    }
    render();
  }

  const partBounds = new THREE.Box3();
  const partCenter = new THREE.Vector3();
  const cameraOffset = new THREE.Vector3();

  function select(id, { center = true } = {}) {
    const part = nodes.get(id);
    if (!part) return;
    selected = id;
    if (center) {
      partBounds.setFromObject(part.object);
      if (!partBounds.isEmpty()) {
        partBounds.getCenter(partCenter);
        cameraOffset.subVectors(camera.position, controls.target);
        controls.target.copy(partCenter);
        camera.position.copy(partCenter).add(cameraOffset);
        controls.update();
      }
    }
    updateParts();
  }

  if (toolbar) {
    function button(label, onClick) {
      const control = document.createElement('button');
      control.type = 'button';
      control.textContent = label;
      control.addEventListener('click', onClick);
      toolbar.append(control);
      return control;
    }
    rotateButton = button('Rotate', () => setMode(false));
    panButton = button('Pan', () => setMode(true));
    fadeButton = button('Fade selected', () => {
      if (!fadedParts.delete(selected)) fadedParts.add(selected);
      updateParts();
    });
    fadeButton.title = 'Make the selected part transparent and click through it';
    restoreButton = button('Restore all', () => {
      fadedParts.clear();
      updateParts();
    });
    setMode(false);
    fadeButton.disabled = true;
    restoreButton.disabled = true;
  }

  const ray = new THREE.Raycaster();
  let start;
  renderer.domElement.addEventListener('pointerdown', event => {
    start = event.isPrimary && event.button === 0 ? [event.clientX, event.clientY] : undefined;
  });
  renderer.domElement.addEventListener('pointercancel', () => { start = undefined; });
  renderer.domElement.addEventListener('pointerup', event => {
    if (!start || Math.hypot(start[0] - event.clientX, start[1] - event.clientY) > 5) return;
    start = undefined;
    const box = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(
      2 * (event.clientX - box.left) / box.width - 1,
      1 - 2 * (event.clientY - box.top) / box.height,
    ), camera);
    let fallback;
    for (const hit of ray.intersectObject(model, true)) {
      if (fadedMeshes.has(hit.object)) continue;
      for (let object = hit.object; object; object = object.parent) {
        const partId = partForNode.get(object);
        if (!partId) continue;
        if (passThroughParts.has(partId)) {
          fallback ??= partId;
          break;
        }
        onSelect(partId);
        return;
      }
    }
    if (fallback) onSelect(fallback);
  });

  return { select, zoomRatio: () => camera.position.distanceTo(controls.target) / initialDistance };
}
