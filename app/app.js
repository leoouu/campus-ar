// =====================================================================
//  Campus AR — Realidade Aumentada Markerless (GPS + bússola)
//  three.js + FBXLoader | Câmera via getUserMedia | Sensores do navegador
// =====================================================================
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

// ---------------------------------------------------------------------
// 1. Configuração
// ---------------------------------------------------------------------
const CFG = {
  pinModel: 'models/map_pin.fbx',
  pointsUrl: 'points.json',
  eyeHeight: 1.6,          // altura do celular em relação ao solo (m)
  angularSize: 0.06,       // tamanho do marcador ∝ distância (mantém tamanho aparente constante)
  minScale: 1.2,          // tamanho mínimo do marcador (m)
  arriveRadius: 15,        // distância (m) para considerar "você chegou"
  hideRadius: 6,           // abaixo disso o marcador fica "em cima" do usuário e é ocultado
  gpsSmoothing: 5,         // nº de leituras de GPS usadas na média
  storageKey: 'campusar.v1',
  // Ponto inicial do modo simulação (entrada do campus)
  simStart: { lat: -23.21680, lon: -46.89300 },
};

const R_EARTH = 6378137;
const DEG = Math.PI / 180;

// ---------------------------------------------------------------------
// 2. Estado
// ---------------------------------------------------------------------
const state = {
  points: [],            // [{id,name,lat,lon,color, group, label, dist, bearing}]
  defaults: [],
  origin: null,          // {lat, lon} — origem do plano local (1ª leitura de GPS)
  user: null,            // {lat, lon, acc}
  gpsBuffer: [],
  headingOffset: 0,
  maxDist: 1000,
  sim: false,
  hasOrientation: false,
  absolute: false,
  simYaw: 0, simPitch: 0,
};

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------
// 3. Geodésia: lat/lon -> plano local (metros). x = Leste, z = -Norte
// ---------------------------------------------------------------------
function toLocal(lat, lon) {
  const o = state.origin;
  const x = (lon - o.lon) * DEG * R_EARTH * Math.cos(o.lat * DEG);
  const north = (lat - o.lat) * DEG * R_EARTH;
  return new THREE.Vector3(x, 0, -north);
}

function haversine(a, b) {
  const dLat = (b.lat - a.lat) * DEG, dLon = (b.lon - a.lon) * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.sqrt(h));
}

function bearing(a, b) {
  const y = Math.sin((b.lon - a.lon) * DEG) * Math.cos(b.lat * DEG);
  const x = Math.cos(a.lat * DEG) * Math.sin(b.lat * DEG) -
            Math.sin(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.cos((b.lon - a.lon) * DEG);
  return (Math.atan2(y, x) / DEG + 360) % 360;
}

const fmtDist = (m) => (m >= 1000 ? (m / 1000).toFixed(2) + ' km' : Math.round(m) + ' m');
const cardinal = (h) => ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(h / 45) % 8];

// ---------------------------------------------------------------------
// 4. Cena 3D
// ---------------------------------------------------------------------
const canvas = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 20000);
camera.position.set(0, 0, 0);

scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.8);
sun.position.set(30, 60, 20);
scene.add(sun);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------------------------------------------------------------------
// 5. Marcador (map_pin.fbx) — normalizado para 1 m de altura, ponta no y=0
// ---------------------------------------------------------------------
async function loadPinTemplate() {
  try {
    const fbx = await new FBXLoader().loadAsync(CFG.pinModel);
    const mat = new THREE.MeshStandardMaterial({ color: 0xe53935, roughness: 0.35, metalness: 0.1 });
    fbx.traverse((o) => { if (o.isMesh) { o.material = mat; o.castShadow = false; } });
    return normalize(fbx);
  } catch (err) {
    console.warn('Falha ao carregar FBX, usando marcador procedural', err);
    return normalize(proceduralPin());
  }
}

function normalize(obj) {
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  // Se o modelo veio "deitado" (eixo maior não é Y), coloca em pé
  if (size.z > size.y * 1.2) { obj.rotation.x = -Math.PI / 2; }
  else if (size.x > size.y * 1.2) { obj.rotation.z = Math.PI / 2; }
  obj.updateMatrixWorld(true);
  const b2 = new THREE.Box3().setFromObject(obj);
  const s2 = b2.getSize(new THREE.Vector3());
  const c2 = b2.getCenter(new THREE.Vector3());
  const scale = 1 / s2.y;
  const wrap = new THREE.Group();
  obj.position.sub(new THREE.Vector3(c2.x, b2.min.y, c2.z));
  wrap.add(obj);
  wrap.scale.setScalar(scale);
  const holder = new THREE.Group();
  holder.add(wrap);
  return holder;
}

function proceduralPin() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xe53935, roughness: 0.35 });
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 16), mat);
  head.position.y = 1.2;
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.0, 32), mat);
  cone.rotation.x = Math.PI; cone.position.y = 0.6;
  const hole = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.08, 12, 32), new THREE.MeshStandardMaterial({ color: 0xffffff }));
  hole.position.set(0, 1.2, 0.45);
  g.add(head, cone, hole);
  return g;
}

// ---------------------------------------------------------------------
// 6. Rótulo com o nome do prédio (sprite com textura de canvas)
// ---------------------------------------------------------------------
function makeLabel(name) {
  const c = document.createElement('canvas');
  c.width = 640; c.height = 200;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sprite.renderOrder = 10;
  sprite.scale.set(2.8, 0.875, 1);
  sprite.userData = { c, tex, name, last: '' };
  drawLabel(sprite, '');
  return sprite;
}

function drawLabel(sprite, sub) {
  const { c, tex, name } = sprite.userData;
  if (sprite.userData.last === sub) return;
  sprite.userData.last = sub;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  const W = c.width, H = c.height - 36, x = 12, y = 10, w = W - 24, r = 36;
  // sombra suave
  ctx.shadowColor = 'rgba(6,20,40,.45)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6;
  ctx.fillStyle = 'rgba(11,74,139,0.95)';         // --color-brand
  roundRect(ctx, x, y, w, H - y, r); ctx.fill();
  ctx.beginPath();                                  // "bico" apontando para o marcador
  ctx.moveTo(W / 2 - 20, H - 1); ctx.lineTo(W / 2 + 20, H - 1); ctx.lineTo(W / 2, c.height - 6); ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = '#f9c21a';                        // faixa de destaque --color-accent
  roundRect(ctx, x, y, 14, H - y, 7); ctx.fill();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 62px Inter, system-ui, Segoe UI, Roboto, sans-serif';
  ctx.fillText(name, W / 2 + 6, 84, w - 48);
  ctx.fillStyle = '#f9c21a';
  ctx.font = '700 46px Inter, system-ui, Segoe UI, Roboto, sans-serif';
  ctx.fillText(sub, W / 2 + 6, 138);
  tex.needsUpdate = true;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// ---------------------------------------------------------------------
// 7. Pontos de interesse
// ---------------------------------------------------------------------
async function loadPoints() {
  const data = await fetch(CFG.pointsUrl, { cache: 'no-store' }).then((r) => r.json());
  state.defaults = data.points.map((p) => ({ ...p }));
  const saved = readStore();
  const overrides = saved.points || {};
  state.headingOffset = saved.headingOffset || 0;
  state.maxDist = saved.maxDist || 1000;
  state.points = data.points.map((p) => ({ ...p, ...(overrides[p.id] || {}) }));
}

function buildMarkers(template) {
  for (const p of state.points) {
    const group = new THREE.Group();
    const pin = template.clone(true);
    const label = makeLabel(p.name);
    label.position.y = 1.5; // logo acima do marcador
    group.add(pin, label);
    group.userData.pin = pin;
    group.visible = false;
    scene.add(group);
    p.group = group; p.label = label;
  }
}

function updateMarkers(t) {
  if (!state.user || !state.origin) return;
  const camPos = toLocal(state.user.lat, state.user.lon);
  camera.position.lerp(new THREE.Vector3(camPos.x, 0, camPos.z), 0.15);

  for (const p of state.points) {
    p.dist = haversine(state.user, p);
    p.bearing = bearing(state.user, p);
    const pos = toLocal(p.lat, p.lon);
    const g = p.group;
    g.position.set(pos.x, -CFG.eyeHeight, pos.z);
    const s = Math.max(CFG.minScale, p.dist * CFG.angularSize);
    g.scale.setScalar(s);
    g.visible = p.dist <= state.maxDist && p.dist >= CFG.hideRadius;
    g.userData.pin.rotation.y = t * 0.0012;           // marcador girando
    g.userData.pin.position.y = Math.sin(t * 0.003) * 0.05; // leve flutuação
    p.label.renderOrder = 100000 - Math.round(p.dist); // rótulo mais próximo desenhado por cima
    drawLabel(p.label, fmtDist(p.dist));
  }
}

// ---------------------------------------------------------------------
// 8. Orientação do dispositivo -> rotação da câmera
// ---------------------------------------------------------------------
const zee = new THREE.Vector3(0, 0, 1);
const euler = new THREE.Euler();
const q0 = new THREE.Quaternion();
const q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -90° em X
const targetQ = new THREE.Quaternion();

function screenAngle() {
  return ((screen.orientation && screen.orientation.angle) ?? window.orientation ?? 0) * DEG;
}

function onOrientation(e) {
  if (e.alpha == null && e.webkitCompassHeading == null) return;
  let alpha = e.alpha ?? 0;
  if (typeof e.webkitCompassHeading === 'number') {      // iOS: rumo absoluto
    alpha = 360 - e.webkitCompassHeading;
    state.absolute = true;
  } else if (e.absolute || e.type === 'deviceorientationabsolute') {
    state.absolute = true;
  }
  alpha -= state.headingOffset;
  euler.set((e.beta || 0) * DEG, alpha * DEG, -(e.gamma || 0) * DEG, 'YXZ');
  targetQ.setFromEuler(euler);
  targetQ.multiply(q1);
  targetQ.multiply(q0.setFromAxisAngle(zee, -screenAngle()));
  state.hasOrientation = true;
}

function startOrientation() {
  if ('ondeviceorientationabsolute' in window) {
    addEventListener('deviceorientationabsolute', onOrientation);
  } else {
    addEventListener('deviceorientation', onOrientation);
  }
}

function currentHeading() {
  const f = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  return (Math.atan2(f.x, -f.z) / DEG + 360) % 360;
}

// ---------------------------------------------------------------------
// 9. GPS
// ---------------------------------------------------------------------
function setUser(lat, lon, acc) {
  state.gpsBuffer.push({ lat, lon });
  if (state.gpsBuffer.length > CFG.gpsSmoothing) state.gpsBuffer.shift();
  const n = state.gpsBuffer.length;
  const avg = state.gpsBuffer.reduce((a, b) => ({ lat: a.lat + b.lat / n, lon: a.lon + b.lon / n }), { lat: 0, lon: 0 });
  state.user = { ...avg, acc };
  if (!state.origin) {
    state.origin = { lat, lon };
    const p = toLocal(lat, lon);
    camera.position.set(p.x, 0, p.z);
  }
  $('gps').textContent = `GPS ±${Math.round(acc)} m`;
  $('gpsDot').classList.toggle('ok', acc <= 20);
}

function startGPS() {
  if (!('geolocation' in navigator)) return toast('Este navegador não suporta geolocalização.');
  navigator.geolocation.watchPosition(
    (pos) => setUser(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy),
    (err) => toast('Erro de GPS: ' + err.message),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 27000 }
  );
}

// ---------------------------------------------------------------------
// 10. Câmera traseira
// ---------------------------------------------------------------------
async function startCamera() {
  const video = $('camera');
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    audio: false,
  });
  video.srcObject = stream;
  await video.play();
}

// ---------------------------------------------------------------------
// 11. Modo simulação (computador): arrastar = girar, WASD/setas = andar
// ---------------------------------------------------------------------
function startSimulation() {
  state.sim = true;
  document.body.classList.add('sim');
  const qs = new URLSearchParams(location.search);
  const lat = parseFloat(qs.get('lat')) || CFG.simStart.lat;
  const lon = parseFloat(qs.get('lon')) || CFG.simStart.lon;
  setUser(lat, lon, 5);
  // olhar inicialmente para o centro do campus
  const c = state.points.reduce((a, p) => ({ lat: a.lat + p.lat / state.points.length, lon: a.lon + p.lon / state.points.length }), { lat: 0, lon: 0 });
  state.simYaw = -bearing(state.user, c) * DEG;

  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointerup', () => (drag = null));
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    state.simYaw += (e.clientX - drag.x) * 0.004;
    state.simPitch = THREE.MathUtils.clamp(state.simPitch + (e.clientY - drag.y) * 0.004, -1.2, 1.2);
    drag = { x: e.clientX, y: e.clientY };
  });
  addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 20 : 5; // metros
    const h = -state.simYaw;
    let dn = 0, de = 0;
    if (['w', 'W', 'ArrowUp'].includes(e.key)) { dn = Math.cos(h) * step; de = Math.sin(h) * step; }
    if (['s', 'S', 'ArrowDown'].includes(e.key)) { dn = -Math.cos(h) * step; de = -Math.sin(h) * step; }
    if (['a', 'A', 'ArrowLeft'].includes(e.key)) state.simYaw += 0.08;
    if (['d', 'D', 'ArrowRight'].includes(e.key)) state.simYaw -= 0.08;
    if (dn || de) {
      state.gpsBuffer = [];
      setUser(state.user.lat + (dn / R_EARTH) / DEG, state.user.lon + (de / (R_EARTH * Math.cos(state.user.lat * DEG))) / DEG, 5);
    }
  });
  state.hasOrientation = true;
  state.absolute = true;
  toast('Simulação: arraste para girar · W/S andar · A/D virar');
}

// ---------------------------------------------------------------------
// 12. Interface
// ---------------------------------------------------------------------
let toastTimer;
function toast(msg, ms = 3500) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

function relativeDir(b, h) {
  let d = ((b - h + 540) % 360) - 180;
  if (Math.abs(d) < 20) return 'à sua frente';
  if (Math.abs(d) > 150) return 'atrás de você';
  return d > 0 ? `à direita (${Math.round(d)}°)` : `à esquerda (${Math.round(-d)}°)`;
}

function updateHud() {
  if (!state.user) return;
  const h = currentHeading();
  $('heading').textContent = `${Math.round(h)}° ${cardinal(h)}${state.absolute ? '' : ' · relativo'}`;
  const sorted = [...state.points].sort((a, b) => a.dist - b.dist);
  const n = sorted[0];
  if (!n || n.dist == null) return;
  const pin = '<span class="near-ico"><svg class="icon"><use href="#i-pin"/></svg></span>';
  $('nearest').innerHTML = n.dist <= CFG.arriveRadius
    ? `${pin}<div class="near-txt"><small>Você chegou</small><b>${n.name}</b></div>`
    : `${pin}<div class="near-txt"><small>Mais próximo</small><b>${n.name}</b><span>${relativeDir(n.bearing, h)}</span></div>
       <div class="near-dist">${fmtDist(n.dist)}</div>`;
}

// "Prédio 3" -> "3" · "Cantina 2" -> "C2" · "Prédio Administrativo" -> "PA"
const initials = (name) => {
  const num = name.match(/\d+/)?.[0];
  if (num) return name.startsWith('Prédio') ? num : name[0].toUpperCase() + num;
  return name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
};

function renderList() {
  const h = currentHeading();
  const items = [...state.points].sort((a, b) => (a.dist ?? 0) - (b.dist ?? 0));
  $('pointList').innerHTML = items.map((p) => `
    <li><span class="badge">${initials(p.name)}</span>
      <div class="item-main"><b>${p.name}</b><small>${p.dist != null ? `${Math.round(p.bearing)}° ${cardinal(p.bearing)} · ${relativeDir(p.bearing, h)}` : 'Aguardando GPS'}</small></div>
      ${p.dist != null ? `<span class="pill">${fmtDist(p.dist)}</span>` : ''}</li>`).join('');
}

function renderCalib() {
  $('calibList').innerHTML = state.points.map((p) => `
    <li><span class="badge">${initials(p.name)}</span>
      <div class="item-main"><b>${p.name}</b><small>${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}</small></div>
      <button class="btn-sm" data-save="${p.id}">Salvar aqui</button></li>`).join('');
  $('headingOffset').value = state.headingOffset;
  $('offVal').textContent = state.headingOffset + '°';
  $('maxDist').value = state.maxDist;
  $('maxVal').textContent = state.maxDist + ' m';
}

function readStore() {
  try { return JSON.parse(localStorage.getItem(CFG.storageKey)) || {}; } catch { return {}; }
}
function writeStore() {
  const points = {};
  for (const p of state.points) {
    const d = state.defaults.find((x) => x.id === p.id);
    if (!d || d.lat !== p.lat || d.lon !== p.lon) points[p.id] = { lat: p.lat, lon: p.lon };
  }
  try { localStorage.setItem(CFG.storageKey, JSON.stringify({ points, headingOffset: state.headingOffset, maxDist: state.maxDist })); } catch {}
}

function wireUi() {
  const syncTabs = () => {
    $('btnList').setAttribute('aria-pressed', String(!$('panel').hidden));
    $('btnCal').setAttribute('aria-pressed', String(!$('calib').hidden));
    $('nearest').style.visibility = $('panel').hidden && $('calib').hidden ? '' : 'hidden';
  };
  $('btnList').onclick = () => { renderList(); $('calib').hidden = true; $('panel').hidden = !$('panel').hidden; syncTabs(); };
  $('btnCal').onclick = () => { renderCalib(); $('panel').hidden = true; $('calib').hidden = !$('calib').hidden; syncTabs(); };
  document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => { $(b.dataset.close).hidden = true; syncTabs(); }));

  $('calibList').addEventListener('click', (e) => {
    const id = e.target.dataset.save;
    if (!id) return;
    if (!state.user) return toast('Aguardando sinal de GPS…');
    const p = state.points.find((x) => x.id === id);
    p.lat = +state.user.lat.toFixed(7); p.lon = +state.user.lon.toFixed(7);
    writeStore(); renderCalib();
    toast(`${p.name} salvo (±${Math.round(state.user.acc)} m)`);
  });
  $('headingOffset').oninput = (e) => { state.headingOffset = +e.target.value; $('offVal').textContent = state.headingOffset + '°'; writeStore(); };
  $('maxDist').oninput = (e) => { state.maxDist = +e.target.value; $('maxVal').textContent = state.maxDist + ' m'; writeStore(); };
  $('btnExport').onclick = () => {
    const out = { campus: 'Centro Universitário Padre Anchieta', points: state.points.map(({ id, name, lat, lon, color }) => ({ id, name, lat, lon, color })) };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }));
    a.download = 'points.json'; a.click();
  };
  $('btnReset').onclick = () => {
    state.points.forEach((p) => Object.assign(p, state.defaults.find((d) => d.id === p.id)));
    state.headingOffset = 0; state.maxDist = 1000;
    writeStore(); renderCalib(); toast('Coordenadas padrão restauradas');
  };
}

function showAR() {
  $('start').hidden = true;
  ['hud', 'toolbar', 'nearest'].forEach((id) => ($(id).hidden = false));
}

// ---------------------------------------------------------------------
// 13. Inicialização e laço de renderização
// ---------------------------------------------------------------------
let lastHud = 0;
function loop(t) {
  if (state.sim) {
    euler.set(state.simPitch, state.simYaw, 0, 'YXZ');
    camera.quaternion.setFromEuler(euler);
  } else if (state.hasOrientation) {
    camera.quaternion.slerp(targetQ, 0.25);
  }
  updateMarkers(t);
  if (t - lastHud > 250) {
    updateHud(); lastHud = t;
    if (!$('panel').hidden) renderList();
  }
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

async function init() {
  await loadPoints();
  buildMarkers(await loadPinTemplate());
  wireUi();
  requestAnimationFrame(loop);

  $('btnStart').onclick = async () => {
    try {
      // iOS 13+: a permissão dos sensores precisa ser pedida dentro de um toque
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        const r = await DeviceOrientationEvent.requestPermission();
        if (r !== 'granted') toast('Permissão de sensores negada.');
      }
      await startCamera();
    } catch (err) {
      toast('Não foi possível abrir a câmera: ' + err.message);
    }
    startOrientation();
    startGPS();
    showAR();
    setTimeout(() => { if (!state.hasOrientation) toast('Sensores de orientação não detectados. Use um celular ou o modo simulação.', 6000); }, 3000);
  };
  $('btnSim').onclick = () => { startSimulation(); showAR(); };

  if (new URLSearchParams(location.search).has('sim')) $('btnSim').click();
}

init().catch((e) => { console.error(e); toast('Erro ao iniciar: ' + e.message, 8000); });
