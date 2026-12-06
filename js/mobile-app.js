const currentUser = JSON.parse(localStorage.getItem('fp_currentUser'));
if (!currentUser) { window.location.href = 'index.html'; }
let projectId = new URLSearchParams(window.location.search).get('id');
if (!projectId) { window.location.href = 'index.html'; }

let state = { name: 'Проект', walls: [], doors: [], windows: [], furniture: [], wallHeight: 250 };
let libraryData = { categories: [] };
let view = { mode: '2d', panX: 0, panY: 0, zoom: 1 };
let tool = 'select', selected = null, wallChain = null, dragMode = null, dragState = null;
const history = { stack: [], index: -1, limit: 50 };
const GRID = 20, SNAP_PX = 15, VERTEX_TOL = 10;
const three = { scene: null, camera: null, renderer: null, controls: null, group: null, clipPlane: null, isCutaway: true };
let isARMode = false, arStream = null, arPoints = [];

async function init() {
  try { const res = await fetch('data/library.json'); libraryData = await res.json(); } catch (e) {}
  loadProject(); setupUI(); resizeCanvas(); render(); setInterval(saveProject, 3000);
}

function loadProject() {
  const saved = localStorage.getItem('fp_proj_' + projectId);
  if (saved) state = JSON.parse(saved);
  else { const p = JSON.parse(localStorage.getItem('fp_projects_' + currentUser.id) || '[]').find(x => x.id === projectId); if(p) state.name = p.name; }
  document.getElementById('project-name-mobile').value = state.name;
  history.stack = [JSON.stringify(state)]; history.index = 0;
}
function saveProject() {
  state.name = document.getElementById('project-name-mobile').value;
  localStorage.setItem('fp_proj_' + projectId, JSON.stringify(state));
  let projects = JSON.parse(localStorage.getItem('fp_projects_' + currentUser.id) || '[]');
  projects = projects.map(p => p.id === projectId ? { ...p, name: state.name, lastModified: Date.now() } : p);
  localStorage.setItem('fp_projects_' + currentUser.id, JSON.stringify(projects));
}
function commit() { if (history.index < history.stack.length - 1) history.stack = history.stack.slice(0, history.index + 1); history.stack.push(JSON.stringify(state)); history.index = history.stack.length - 1; saveProject(); if (view.mode === '3d') update3DScene(); }

function setupUI() {
  document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => { btn.onclick = () => { document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active')); btn.classList.add('active'); tool = btn.dataset.tool; wallChain = null; render(); }; });
  document.getElementById('btn-back-mobile').onclick = () => { saveProject(); window.location.href = 'index.html'; };
  document.getElementById('btn-save-mobile').onclick = () => { saveProject(); alert('Сохранено!'); };
  document.getElementById('nav-2d').onclick = () => switchMode('2d');
  document.getElementById('nav-3d').onclick = () => switchMode('3d');
  document.getElementById('nav-menu').onclick = () => toggleSheet(true);
  document.getElementById('sheet-close').onclick = () => toggleSheet(false);
  document.getElementById('btn-open-library').onclick = () => { renderLibrarySheet(); toggleSheet(true); };
  document.getElementById('btn-open-ar').onclick = startAR;
  document.getElementById('btn-ar-finish').onclick = stopAR;
}

function toggleSheet(show) { document.getElementById('mobile-bottom-sheet').classList.toggle('active', show); if (show && !document.getElementById('mobile-bottom-sheet').dataset.mode) refreshPropertiesMobile(); }
function switchMode(mode) {
  view.mode = mode; document.getElementById('nav-2d').classList.toggle('active', mode === '2d'); document.getElementById('nav-3d').classList.toggle('active', mode === '3d');
  if (mode === '3d') {
    document.getElementById('mobile-canvas-2d').style.display = 'none'; document.getElementById('mobile-canvas-3d').style.display = 'block'; document.getElementById('mobile-toolbar').style.display = 'none';
    if (!three.scene) initThreeJS(); const c = document.getElementById('mobile-canvas-3d'); three.camera.aspect = c.clientWidth / c.clientHeight; three.camera.updateProjectionMatrix(); three.renderer.setSize(c.clientWidth, c.clientHeight); update3DScene();
  } else {
    document.getElementById('mobile-canvas-2d').style.display = 'block'; document.getElementById('mobile-canvas-3d').style.display = 'none'; document.getElementById('mobile-toolbar').style.display = 'flex'; resizeCanvas(); render();
  }
}

const canvas = document.getElementById('canvas-mobile');
const ctx = canvas.getContext('2d');
function resizeCanvas() { const dpr = window.devicePixelRatio || 1; canvas.width = canvas.parentElement.clientWidth * dpr; canvas.height = canvas.parentElement.clientHeight * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
const snapGrid = v => Math.round(v / GRID) * GRID;
const screenToWorld = (sx, sy) => ({ x: (sx - view.panX) / view.zoom, y: (sy - view.panY) / view.zoom });
function distToSegment(px, py, x1, y1, x2, y2) { const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy; if (l2 === 0) return Math.hypot(px - x1, py - y1); let t = ((px - x1) * dx + (py - y1) * dy) / l2; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)); }
function findSnapTarget(wx, wy) { const tol = SNAP_PX / view.zoom; let best = null, bestDist = tol; for (const w of state.walls) { for (const p of [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }]) { const d = Math.hypot(wx - p.x, wy - p.y); if (d < bestDist) { bestDist = d; best = { x: p.x, y: p.y, isVertex: true }; } } } if (!best) best = { x: snapGrid(wx), y: snapGrid(wy), isVertex: false }; return best; }
function computeWallEnd(start, cursor) { if (cursor.isVertex) return { x: cursor.x, y: cursor.y, isSnapped: true }; const dx = cursor.x - start.x, dy = cursor.y - start.y; const len = Math.hypot(dx, dy); if (len < 3) return { x: snapGrid(cursor.x), y: snapGrid(cursor.y), isSnapped: false }; let ang = Math.atan2(dy, dx); const snappedLen = Math.max(5, Math.round(len / 5) * 5); return { x: Math.round(start.x + Math.cos(ang) * snappedLen), y: Math.round(start.y + Math.sin(ang) * snappedLen), isSnapped: false }; }

function render() {
  if (view.mode === '3d' || isARMode) return;
  const W = canvas.clientWidth, H = canvas.clientHeight; ctx.clearRect(0, 0, W, H); ctx.fillStyle = '#f8f9fa'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#e9ecef'; ctx.lineWidth = 1; ctx.beginPath(); for (let x = (view.panX % (GRID*view.zoom)); x < W; x += GRID*view.zoom) { ctx.moveTo(x, 0); ctx.lineTo(x, H); } for (let y = (view.panY % (GRID*view.zoom)); y < H; y += GRID*view.zoom) { ctx.moveTo(0, y); ctx.lineTo(W, y); } ctx.stroke();
  state.walls.forEach(w => { ctx.strokeStyle = '#495057'; ctx.lineWidth = w.thickness * view.zoom; ctx.beginPath(); ctx.moveTo(w.x1 * view.zoom + view.panX, w.y1 * view.zoom + view.panY); ctx.lineTo(w.x2 * view.zoom + view.panX, w.y2 * view.zoom + view.panY); ctx.stroke(); });
  state.furniture.forEach(f => { ctx.save(); ctx.translate(f.x * view.zoom + view.panX, f.y * view.zoom + view.panY); ctx.rotate(f.rotation); ctx.scale(view.zoom, view.zoom); ctx.fillStyle = f.color || '#adb5bd'; ctx.strokeStyle = '#343a40'; ctx.fillRect(-f.w / 2, -f.d / 2, f.w, f.d); ctx.strokeRect(-f.w / 2, -f.d / 2, f.w, f.d); ctx.restore(); });
  if (wallChain) { const s = wallChain.lastPoint, e = wallChain.draftEnd || { x: 0, y: 0 }; ctx.strokeStyle = 'rgba(77,171,247,0.8)'; ctx.lineWidth = 15 * view.zoom; ctx.setLineDash([8, 6]); ctx.beginPath(); ctx.moveTo(s.x * view.zoom + view.panX, s.y * view.zoom + view.panY); ctx.lineTo(e.x * view.zoom + view.panX, e.y * view.zoom + view.panY); ctx.stroke(); ctx.setLineDash([]); if (e.isSnapped) { ctx.beginPath(); ctx.arc(e.x * view.zoom + view.panX, e.y * view.zoom + view.panY, 6, 0, Math.PI * 2); ctx.fillStyle = '#40c057'; ctx.fill(); } }
}

let touchStartDist = 0, touchStartZoom = 1, lastX = 0, lastY = 0;
canvas.addEventListener('touchstart', e => {
  if (e.touches.length === 2) { touchStartDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); touchStartZoom = view.zoom; }
  else if (e.touches.length === 1) {
    lastX = e.touches[0].clientX; lastY = e.touches[0].clientY;
    const rect = canvas.getBoundingClientRect(); const w = screenToWorld(e.touches[0].clientX - rect.left, e.touches[0].clientY - rect.top);
    if (tool === 'wall') {
      const snapped = findSnapTarget(w.x, w.y);
      if (!wallChain) wallChain = { lastPoint: { x: snapped.x, y: snapped.y }, draftEnd: null };
      else { const end = computeWallEnd(wallChain.lastPoint, snapped); if (Math.hypot(end.x - wallChain.lastPoint.x, end.y - wallChain.lastPoint.y) > 5) { state.walls.push({ id: Date.now(), x1: wallChain.lastPoint.x, y1: wallChain.lastPoint.y, x2: end.x, y2: end.y, thickness: 15 }); commit(); } wallChain = null; }
    } else if (tool === 'door' || tool === 'window') {
      let bestWall = null, minDist = 30 / view.zoom;
      state.walls.forEach(wl => { const d = distToSegment(w.x, w.y, wl.x1, wl.y1, wl.x2, wl.y2); if (d < minDist) { minDist = d; const len = Math.hypot(wl.x2 - wl.x1, wl.y2 - wl.y1); const ux = (wl.x2 - wl.x1) / len, uy = (wl.y2 - wl.y1) / len; const proj = (w.x - wl.x1) * ux + (w.y - wl.y1) * uy; bestWall = { wall: wl, dist: proj, len }; } });
      if (bestWall) { const wl = bestWall.wall; const width = tool === 'door' ? 80 : 100; if (bestWall.len >= width + 20) { let distFromStart = Math.max(width / 2 + 10, Math.min(bestWall.len - width / 2 - 10, bestWall.dist)); if (tool === 'door') state.doors.push({ id: Date.now(), wallId: wl.id, distFromStart, width, height: 210, hingeAtStart: true, swingLeft: true }); else state.windows.push({ id: Date.now(), wallId: wl.id, distFromStart, width, height: 140, sillHeight: 80 }); tool = 'select'; document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active')); document.querySelector('[data-tool="select"]').classList.add('active'); commit(); } }
    }
    render();
  }
}, {passive: false});
canvas.addEventListener('touchmove', e => {
  e.preventDefault();
  if (e.touches.length === 2) { const dist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); view.zoom = Math.max(0.1, Math.min(5, touchStartZoom * (dist / touchStartDist))); render(); }
  else if (e.touches.length === 1) { view.panX += e.touches[0].clientX - lastX; view.panY += e.touches[0].clientY - lastY; lastX = e.touches[0].clientX; lastY = e.touches[0].clientY; render(); }
}, {passive: false});

// AR Logic
async function startAR() {
  isARMode = true; document.getElementById('mobile-ar-container').classList.remove('hidden'); document.getElementById('mobile-toolbar').style.display = 'none'; document.getElementById('mobile-bottom-nav').style.display = 'none';
  try {
    arStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); document.getElementById('ar-video').srcObject = arStream;
    const overlay = document.getElementById('ar-overlay'); overlay.width = window.innerWidth; overlay.height = window.innerHeight; arPoints = []; drawAR();
  } catch (err) { alert('Камера недоступна.'); isARMode = false; document.getElementById('mobile-ar-container').classList.add('hidden'); document.getElementById('mobile-toolbar').style.display = 'flex'; document.getElementById('mobile-bottom-nav').style.display = 'flex'; }
}
document.getElementById('ar-overlay').addEventListener('touchstart', (e) => {
  if (!isARMode) return; e.preventDefault(); const touch = e.touches[0];
  const cx = window.innerWidth / 2, cy = window.innerHeight / 2;
  arPoints.push({ x: (touch.clientX - cx) / 2, y: (touch.clientY - cy) / 2 }); drawAR();
});
function drawAR() {
  const arCtx = document.getElementById('ar-overlay').getContext('2d'); arCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  const cx = window.innerWidth / 2, cy = window.innerHeight / 2;
  arCtx.fillStyle = '#4dabf7'; arCtx.strokeStyle = '#fff'; arCtx.lineWidth = 2;
  arPoints.forEach((p, i) => {
    const sx = cx + p.x * 2, sy = cy + p.y * 2;
    arCtx.beginPath(); arCtx.arc(sx, sy, 6, 0, Math.PI * 2); arCtx.fill(); arCtx.stroke();
    if (i > 0) { const prev = arPoints[i-1]; arCtx.beginPath(); arCtx.moveTo(cx + prev.x * 2, cy + prev.y * 2); arCtx.lineTo(sx, sy); arCtx.stroke(); }
  });
  const miniCtx = document.getElementById('ar-minimap').getContext('2d'); miniCtx.clearRect(0, 0, 100, 100); miniCtx.fillStyle = '#fff'; miniCtx.fillRect(0, 0, 100, 100);
  if (arPoints.length > 0) {
    const minX = Math.min(...arPoints.map(p => p.x)) - 10, maxX = Math.max(...arPoints.map(p => p.x)) + 10, minY = Math.min(...arPoints.map(p => p.y)) - 10, maxY = Math.max(...arPoints.map(p => p.y)) + 10;
    const scale = Math.min(80 / (maxX - minX), 80 / (maxY - minY));
    arPoints.forEach((p, i) => {
      const mx = 10 + (p.x - minX) * scale, my = 10 + (p.y - minY) * scale;
      miniCtx.beginPath(); miniCtx.arc(mx, my, 3, 0, Math.PI * 2); miniCtx.fillStyle = '#4dabf7'; miniCtx.fill();
      if (i > 0) { const prev = arPoints[i-1]; miniCtx.beginPath(); miniCtx.moveTo(10 + (prev.x - minX) * scale, 10 + (prev.y - minY) * scale); miniCtx.lineTo(mx, my); miniCtx.strokeStyle = '#495057'; miniCtx.lineWidth = 1; miniCtx.stroke(); }
    });
  }
}
function stopAR() {
  isARMode = false; document.getElementById('mobile-ar-container').classList.add('hidden'); document.getElementById('mobile-toolbar').style.display = 'flex'; document.getElementById('mobile-bottom-nav').style.display = 'flex';
  if (arStream) arStream.getTracks().forEach(t => t.stop());
  if (arPoints.length > 2) {
    for (let i = 0; i < arPoints.length; i++) { const p1 = arPoints[i], p2 = arPoints[(i + 1) % arPoints.length]; if (Math.hypot(p2.x - p1.x, p2.y - p1.y) > 5) state.walls.push({ id: Date.now() + i, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, thickness: 15 }); } commit(); render();
  }
}

// 3D & Library (Identical to Desktop version logic)
function initThreeJS() {
  if (three.scene) return; const container = document.getElementById('mobile-canvas-3d');
  three.scene = new THREE.Scene(); three.scene.background = new THREE.Color(0xd4d9df); three.camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 10, 10000);
  three.renderer = new THREE.WebGLRenderer({ antialias: true }); three.renderer.setSize(container.clientWidth, container.clientHeight); three.renderer.setPixelRatio(window.devicePixelRatio); container.appendChild(three.renderer.domElement);
  three.controls = new THREE.OrbitControls(three.camera, three.renderer.domElement); three.controls.enableDamping = true;
  const ambient = new THREE.AmbientLight(0xffffff, 0.7); three.scene.add(ambient); const dir = new THREE.DirectionalLight(0xffffff, 0.8); dir.position.set(500, 1000, 500); three.scene.add(dir);
  three.group = new THREE.Group(); three.scene.add(three.group); three.clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 120);
  function animate() { requestAnimationFrame(animate); three.controls.update(); three.renderer.render(three.scene, three.camera); } animate();
}
function update3DScene() {
  if (!three.scene) return; while(three.group.children.length > 0) { const c = three.group.children.pop(); c.traverse(m => { if(m.geometry) m.geometry.dispose(); if(m.material) m.material.dispose(); }); }
  // Walls
  state.walls.forEach(w => { const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1); const geom = new THREE.BoxGeometry(len, state.wallHeight || 250, w.thickness); const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: 0xf8f9fa })); mesh.position.set((w.x1 + w.x2) / 2, (state.wallHeight || 250) / 2, (w.y1 + w.y2) / 2); mesh.rotation.y = -Math.atan2(w.y2 - w.y1, w.x2 - w.x1); three.group.add(mesh); const line = new THREE.LineSegments(new THREE.EdgesGeometry(geom), new THREE.LineBasicMaterial({ color: 0xadb5bd })); line.position.copy(mesh.position); line.rotation.copy(mesh.rotation); three.group.add(line); });
  // Furniture
  state.furniture.forEach(f => { const geom = new THREE.BoxGeometry(f.w, f.height, f.d); const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: new THREE.Color(f.color) })); mesh.position.set(f.x, f.elevation + f.height / 2, f.y); mesh.rotation.y = -f.rotation; three.group.add(mesh); const line = new THREE.LineSegments(new THREE.EdgesGeometry(geom), new THREE.LineBasicMaterial({ color: 0x495057 })); line.position.copy(mesh.position); line.rotation.copy(mesh.rotation); three.group.add(line); });
}
function refreshPropertiesMobile() {
  const sheet = document.getElementById('mobile-bottom-sheet'), content = document.getElementById('sheet-content'); sheet.dataset.mode = 'props'; content.innerHTML = '<h3 style="margin-bottom:12px;">Свойства</h3>';
  if (!selected) content.innerHTML += '<p style="color:#868e96; text-align:center;">Выберите объект на плане</p>'; else content.innerHTML += `<p>Выбран объект: ${selected.type}</p>`;
}
function renderLibrarySheet() {
  const sheet = document.getElementById('mobile-bottom-sheet'), content = document.getElementById('sheet-content'); sheet.dataset.mode = 'lib'; content.innerHTML = '<h3 style="margin-bottom:12px;">Библиотека предметов</h3>';
  libraryData.categories.forEach(cat => {
    const div = document.createElement('div'); div.style.marginBottom = '8px'; div.innerHTML = `<div style="font-weight:600; padding:8px 0; border-bottom:1px solid #eee;">${cat.name}</div>`;
    cat.subcategories.forEach(sub => { sub.items.forEach(item => {
      const btn = document.createElement('div'); btn.style.cssText = 'padding:8px; border:1px solid #ddd; margin-top:4px; border-radius:4px; display:flex; justify-content:space-between; align-items:center;';
      btn.innerHTML = `<span>${item.name}</span> <span style="font-size:10px; color:#888;">${item.w}x${item.d}</span>`;
      btn.onclick = () => { tool = { type: 'furniture', data: item }; alert('Нажмите на план, чтобы поставить предмет'); toggleSheet(false); };
      div.appendChild(btn);
    }); });
    content.appendChild(div);
  });
}
document.addEventListener('DOMContentLoaded', init);
