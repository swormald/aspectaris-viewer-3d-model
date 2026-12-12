import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export async function mountModel({ container, modelUrl, parts, onSelect }) {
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
  for (const { id, node } of parts) {
    const object = model.getObjectByName(node);
    if (!object || partForNode.has(object)) throw new Error(`Invalid or duplicate model node: ${node}`);
    partForNode.set(object, id);
    const meshes = [];
    object.traverse(child => {
      if (!child.isMesh) return;
      child.material = Array.isArray(child.material)
        ? child.material.map(material => material.clone())
        : child.material.clone();
      meshes.push(child);
    });
    if (!meshes.length) throw new Error(`Model node has no meshes: ${node}`);
    nodes.set(id, meshes);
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

  const materials = meshes => meshes.flatMap(mesh => mesh.material);
  let active;
  function select(id) {
    if (active) for (const [material, color] of active) material.emissive.set(color);
    active = materials(nodes.get(id) || []).filter(material => material.emissive)
      .map(material => [material, material.emissive.getHex()]);
    for (const [material] of active) material.emissive.set('#C47C39');
    render();
  }

  const ray = new THREE.Raycaster();
  let start;
  renderer.domElement.addEventListener('pointerdown', event => { start = [event.clientX, event.clientY]; });
  renderer.domElement.addEventListener('pointerup', event => {
    if (!start || Math.hypot(start[0] - event.clientX, start[1] - event.clientY) > 5) return;
    const box = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(
      2 * (event.clientX - box.left) / box.width - 1,
      1 - 2 * (event.clientY - box.top) / box.height,
    ), camera);
    for (const hit of ray.intersectObject(model, true)) {
      for (let object = hit.object; object; object = object.parent) {
        if (partForNode.has(object)) {
          onSelect(partForNode.get(object));
          return;
        }
      }
    }
  });

  return { select };
}
