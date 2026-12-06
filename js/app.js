const currentUser = JSON.parse(localStorage.getItem('fp_currentUser'));
if (!currentUser) { window.location.href = 'index.html'; }
let projectId = new URLSearchParams(window.location.search).get('id');
if (!projectId) { window.location.href = 'index.html'; }

let state = { name: 'Новый проект', walls: [], doors: [], windows: [], furniture: [], wallHeight: 250 };
let libraryData = { categories: [] };
let view = { mode: '2d', panX: 80, panY: 80, zoom: 1 };
let tool = 'select';
let selected = null;
let showDims = true;
let defaultWallThk = 15;
let wallChain = null;
let dragMode = null, dragState = null;
const history = { stack: [], index: -1, limit: 50 };
let cachedRooms = [];
const three = { scene: null, camera: null, renderer: null, controls: null, group: null, clipPlane: null, isCutaway: true };
const GRID = 20, SNAP_PX = 15, VERTEX_TOL = 10;

async function init() {
  try { const res = await fetch('data/library.json'); libraryData = await res.json(); } catch (e) {}
  const userLib = JSON.parse(localStorage.getItem('fp_lib_' + currentUser.id) || '{"categories":[]}');
  if (userLib.categories.length > 0) {
    userLib.categories.forEach(uc => {
      const existing = libraryData.categories.find(c => c.id === uc.id);
      if (existing) existing.subcategories.push(...uc.subcategories);
      else libraryData.categories.push(uc);
    });
  }
  loadProject(); renderLibrary(); setupUI(); resizeCanvas(); render(); setInterval(saveProject, 3000);
}

function loadProject() {
  const saved = localStorage.getItem('fp_proj_' + projectId);
  if (saved) state = JSON.parse(saved);
  else {
    const projects = JSON.parse(localStorage.getItem('fp_projects_' + currentUser.id) || '[]');
    const p = projects.find(x => x.id === projectId);
    if(p) state.name = p.name;
  }
  document.getElementById('project-name').value = state.name;
  document.getElementById('wall-height').value = state.wallHeight || 250;
  history.stack = [JSON.stringify(state)]; history.index = 0;
}

function saveProject() {
  state.name = document.getElementById('project-name').value;
  localStorage.setItem('fp_proj_' + projectId, JSON.stringify(state));
  let projects = JSON.parse(localStorage.getItem('fp_projects_' + currentUser.id) || '[]');
  projects = projects.map(p => p.id === projectId ? { ...p, name: state.name, lastModified: Date.now() } : p);
  localStorage.setItem('fp_projects_' + currentUser.id, JSON.stringify(projects));
}

function commit() {
  if (history.index < history.stack.length - 1) history.stack = history.stack.slice(0, history.index + 1);
  history.stack.push(JSON.stringify(state));
  history.index = history.stack.length - 1;
  saveProject(); updateHistoryUI();
  if (view.mode === '3d') update3DScene();
}
function undo() { if (history.index > 0) { history.index--; state = JSON.parse(history.stack[history.index]); saveProject(); updateHistoryUI(); render(); if(view.mode==='3d') update3DScene(); } }
function redo() { if (history.index < history.stack.length - 1) { history.index++; state = JSON.parse(history.stack[history.index]); saveProject(); updateHistoryUI(); render(); if(view.mode==='3d') update3DScene(); } }
function updateHistoryUI() {
  document.getElementById('btn-undo').disabled = history.index <= 0;
  document.getElementById('btn-redo').disabled = history.index >= history.stack.length - 1;
}

function setupUI() {
  document.querySelectorAll('.tool-btn').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      tool = btn.dataset.tool; wallChain = null; render();
    };
  });

  document.getElementById('btn-undo').onclick = undo;
  document.getElementById('btn-redo').onclick = redo;
  document.getElementById('btn-delete').onclick = () => {
    if (!selected || selected.type === 'room') return;
    const id = selected.id;
    state.walls = state.walls.filter(w => w.id !== id); state.doors = state.doors.filter(d => d.id !== id);
    state.windows = state.windows.filter(w => w.id !== id); state.furniture = state.furniture.filter(f => f.id !== id);
    selected = null; commit(); refreshProperties(); render();
  };

  document.getElementById('btn-2d').onclick = () => switchMode('2d');
  document.getElementById('btn-3d').onclick = () => switchMode('3d');
  document.getElementById('btn-cutaway').onclick = (e) => { three.isCutaway = !three.isCutaway; e.target.classList.toggle('active', three.isCutaway); if(three.scene) update3DScene(); };
  document.getElementById('wall-height').oninput = (e) => { state.wallHeight = parseInt(e.target.value); render(); if (view.mode==='3d') update3DScene(); };
  document.getElementById('toggle-dims').onchange = (e) => { showDims = e.target.checked; render(); };
  document.getElementById('btn-back').onclick = () => { saveProject(); window.location.href = 'index.html'; };
  document.getElementById('btn-save').onclick = () => { saveProject(); alert('Сохранено!'); };

  // Отмена инструмента правой кнопкой
  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (wallChain) { wallChain = null; render(); }
    else if (selected) { selected = null; refreshProperties(); render(); }
  });

  document.getElementById('btn-add-item').onclick = () => document.getElementById('modal-lib').classList.add('active');
  document.getElementById('btn-save-item').onclick = () => {
    const item = { id: 'i_'+Date.now(), name: document.getElementById('item-name').value, w: parseInt(document.getElementById('item-w').value), d: parseInt(document.getElementById('item-d').value), height: parseInt(document.getElementById('item-h').value), elevation: parseInt(document.getElementById('item-elev').value), color: document.getElementById('item-color').value };
    let userLib = JSON.parse(localStorage.getItem('fp_lib_' + currentUser.id) || '{"categories":[]}');
    let cat = userLib.categories.find(c => c.id === 'custom');
    if (!cat) { cat = { id: 'custom', name: 'Свои предметы', subcategories: [{ id: 'my', name: 'Мои предметы', items: [] }] }; userLib.categories.push(cat); }
    cat.subcategories[0].items.push(item);
    localStorage.setItem('fp_lib_' + currentUser.id, JSON.stringify(userLib));
    libraryData.categories.push(cat); renderLibrary(); document.getElementById('modal-lib').classList.remove('active');
  };
}

function switchMode(mode) {
  view.mode = mode;
  document.getElementById('btn-2d').classList.toggle('active', mode === '2d');
  document.getElementById('btn-3d').classList.toggle('active', mode === '3d');
  if (mode === '3d') {
    document.getElementById('canvas-2d-container').style.display = 'none';
    document.getElementById('canvas-3d-container').style.display = 'block';
    document.getElementById('btn-cutaway').style.display = 'block';
    if (!three.scene) initThreeJS();
    const container = document.getElementById('canvas-3d-container');
    three.camera.aspect = container.clientWidth / container.clientHeight;
    three.camera.updateProjectionMatrix(); three.renderer.setSize(container.clientWidth, container.clientHeight); update3DScene();
  } else {
    document.getElementById('canvas-2d-container').style.display = 'block';
    document.getElementById('canvas-3d-container').style.display = 'none';
    document.getElementById('btn-cutaway').style.display = 'none';
    resizeCanvas(); render();
  }
}

const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
function resizeCanvas() { const dpr = window.devicePixelRatio || 1; canvas.width = canvas.parentElement.clientWidth * dpr; canvas.height = canvas.parentElement.clientHeight * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
window.addEventListener('resize', () => { resizeCanvas(); if (three.renderer) { const c = document.getElementById('canvas-3d-container'); three.camera.aspect = c.clientWidth / c.clientHeight; three.camera.updateProjectionMatrix(); three.renderer.setSize(c.clientWidth, c.clientHeight); } });

const snapGrid = v => Math.round(v / GRID) * GRID;
const screenToWorld = (sx, sy) => ({ x: (sx - view.panX) / view.zoom, y: (sy - view.panY) / view.zoom });
function distToSegment(px, py, x1, y1, x2, y2) { const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy; if (l2 === 0) return Math.hypot(px - x1, py - y1); let t = ((px - x1) * dx + (py - y1) * dy) / l2; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)); }
function pointInPolygon(x, y, pts) { let inside = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y; if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside; } return inside; }
function polygonArea(pts) { let a = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j].x * pts[i].y - pts[i].x * pts[j].y; return a / 2; }
function findSnapTarget(wx, wy) { const tol = SNAP_PX / view.zoom; let best = null, bestDist = tol; for (const w of state.walls) { for (const p of [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }]) { const d = Math.hypot(wx - p.x, wy - p.y); if (d < bestDist) { bestDist = d; best = { x: p.x, y: p.y, isVertex: true }; } } } if (!best) best = { x: snapGrid(wx), y: snapGrid(wy), isVertex: false }; return best; }
function computeWallEnd(start, cursor) { if (cursor.isVertex) return { x: cursor.x, y: cursor.y, isSnapped: true }; const dx = cursor.x - start.x, dy = cursor.y - start.y; const len = Math.hypot(dx, dy); if (len < 3) return { x: snapGrid(cursor.x), y: snapGrid(cursor.y), isSnapped: false }; let ang = Math.atan2(dy, dx); const snappedLen = Math.max(5, Math.round(len / 5) * 5); return { x: Math.round(start.x + Math.cos(ang) * snappedLen), y: Math.round(start.y + Math.sin(ang) * snappedLen), isSnapped: false }; }

function findRooms() {
  const verts = [], adj = [];
  function getVert(x, y) { for (let i = 0; i < verts.length; i++) if (Math.hypot(verts[i].x - x, verts[i].y - y) < VERTEX_TOL) return i; verts.push({ x, y }); adj.push([]); return verts.length - 1; }
  const edgeSet = new Set();
  for (const w of state.walls) { if (Math.hypot(w.x2 - w.x1, w.y2 - w.y1) < 1) continue; const i = getVert(w.x1, w.y1), j = getVert(w.x2, w.y2); if (i === j) continue; const key = i < j ? `${i}-${j}` : `${j}-${i}`; if (edgeSet.has(key)) continue; edgeSet.add(key); adj[i].push({ to: j, wallId: w.id }); adj[j].push({ to: i, wallId: w.id }); }
  for (let i = 0; i < adj.length; i++) { for (const e of adj[i]) e.angle = Math.atan2(verts[e.to].y - verts[i].y, verts[e.to].x - verts[i].x); adj[i].sort((a, b) => a.angle - b.angle); }
  const visited = new Set(), faces = [];
  for (let i = 0; i < adj.length; i++) {
    for (const e of adj[i]) {
      const startKey = `${i}-${e.to}`; if (visited.has(startKey)) continue;
      const face = []; let curFrom = i, curTo = e.to, ok = true, guard = 0;
      while (guard++ < 5000) {
        visited.add(`${curFrom}-${curTo}`); face.push(curFrom);
        const edgesAtTo = adj[curTo]; let backIdx = -1;
        for (let k = 0; k < edgesAtTo.length; k++) if (edgesAtTo[k].to === curFrom) { backIdx = k; break; }
        if (backIdx === -1) { ok = false; break; }
        const n = edgesAtTo.length, nextIdx = (backIdx - 1 + n) % n;
        curFrom = curTo; curTo = edgesAtTo[nextIdx].to;
        if (curFrom === i && curTo === e.to) break;
      }
      if (!ok || face.length < 3) continue;
      const pts = face.map(idx => ({ x: verts[idx].x, y: verts[idx].y }));
      if (polygonArea(pts) > 100) faces.push({ points: pts });
    }
  }
  return faces;
}

function hitTest(wx, wy) {
  for (let i = state.furniture.length - 1; i >= 0; i--) { const f = state.furniture[i]; const dx = wx - f.x, dy = wy - f.y; const c = Math.cos(-f.rotation), s = Math.sin(-f.rotation); const lx = dx * c - dy * s, ly = dx * s + dy * c; if (Math.abs(lx) <= f.w / 2 && Math.abs(ly) <= f.d / 2) return { type: 'furniture', id: f.id }; }
  for (const d of state.doors) { const w = state.walls.find(x => x.id === d.wallId); if (!w) continue; const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1); const ux = (w.x2 - w.x1) / len, uy = (w.y2 - w.y1) / len; const px = w.x1 + ux * d.distFromStart, py = w.y1 + uy * d.distFromStart; if (Math.hypot(wx - px, wy - py) < d.width / 2 + 4) return { type: 'door', id: d.id }; }
  for (const v of state.windows) { const w = state.walls.find(x => x.id === v.wallId); if (!w) continue; const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1); const ux = (w.x2 - w.x1) / len, uy = (w.y2 - w.y1) / len; const px = w.x1 + ux * v.distFromStart, py = w.y1 + uy * v.distFromStart; if (Math.hypot(wx - px, wy - py) < v.width / 2 + 4) return { type: 'window', id: v.id }; }
  for (let i = state.walls.length - 1; i >= 0; i--) { const w = state.walls[i]; if (distToSegment(wx, wy, w.x1, w.y1, w.x2, w.y2) < w.thickness / 2 + 3) return { type: 'wall', id: w.id }; }
  return null;
}

function render() {
  if (view.mode === '3d') return;
  const W = canvas.clientWidth, H = canvas.clientHeight;
  ctx.clearRect(0, 0, W, H); ctx.fillStyle = '#f8f9fa'; ctx.fillRect(0, 0, W, H);
  const minor = GRID * view.zoom;
  if (minor >= 4) { const sx = ((view.panX % minor) + minor) % minor, sy = ((view.panY % minor) + minor) % minor; ctx.strokeStyle = '#e9ecef'; ctx.lineWidth = 1; ctx.beginPath(); for (let x = sx; x < W; x += minor) { ctx.moveTo(Math.round(x) + .5, 0); ctx.lineTo(Math.round(x) + .5, H); } for (let y = sy; y < H; y += minor) { ctx.moveTo(0, Math.round(y) + .5); ctx.lineTo(W, Math.round(y) + .5); } ctx.stroke(); }

  state.walls.forEach(w => {
    const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1); if (len < 1) return;
    const isSel = selected && selected.type === 'wall' && selected.id === w.id;
    const openings = []; state.doors.forEach(d => { if(d.wallId === w.id) openings.push(d); }); state.windows.forEach(v => { if(v.wallId === w.id) openings.push(v); }); openings.sort((a, b) => a.distFromStart - b.distFromStart);
    const ux = (w.x2 - w.x1) / len, uy = (w.y2 - w.y1) / len;
    const segs = []; let cursor = 0; openings.forEach(op => { const a = op.distFromStart - op.width / 2, b = op.distFromStart + op.width / 2; if (a > cursor) segs.push([cursor, Math.max(cursor, a)]); cursor = Math.max(cursor, b); }); if (cursor < len) segs.push([cursor, len]);
    ctx.strokeStyle = isSel ? '#4dabf7' : '#495057'; ctx.lineWidth = w.thickness * view.zoom;
    segs.forEach(seg => { ctx.beginPath(); ctx.moveTo((w.x1 + ux * seg[0]) * view.zoom + view.panX, (w.y1 + uy * seg[0]) * view.zoom + view.panY); ctx.lineTo((w.x1 + ux * seg[1]) * view.zoom + view.panX, (w.y1 + uy * seg[1]) * view.zoom + view.panY); ctx.stroke(); });
  });

  state.furniture.forEach(f => { ctx.save(); ctx.translate(f.x * view.zoom + view.panX, f.y * view.zoom + view.panY); ctx.rotate(f.rotation); ctx.scale(view.zoom, view.zoom); ctx.fillStyle = f.color || '#adb5bd'; ctx.strokeStyle = '#343a40'; ctx.fillRect(-f.w / 2, -f.d / 2, f.w, f.d); ctx.strokeRect(-f.w / 2, -f.d / 2, f.w, f.d); ctx.restore(); });

  if (wallChain) { const s = wallChain.lastPoint, e = wallChain.draftEnd || { x: 0, y: 0 }; ctx.strokeStyle = 'rgba(77,171,247,0.8)'; ctx.lineWidth = 15 * view.zoom; ctx.setLineDash([8, 6]); ctx.beginPath(); ctx.moveTo(s.x * view.zoom + view.panX, s.y * view.zoom + view.panY); ctx.lineTo(e.x * view.zoom + view.panX, e.y * view.zoom + view.panY); ctx.stroke(); ctx.setLineDash([]); if (e.isSnapped) { ctx.beginPath(); ctx.arc(e.x * view.zoom + view.panX, e.y * view.zoom + view.panY, 6, 0, Math.PI * 2); ctx.fillStyle = '#40c057'; ctx.fill(); } }
  document.getElementById('status-bar').innerHTML = `<b>${typeof tool === 'object' ? 'Мебель' : tool}</b>`;
}

const mouse = { sx: 0, sy: 0, wx: 0, wy: 0 };
let panning = false, panStart = null;

canvas.addEventListener('mousedown', e => {
  const rect = canvas.getBoundingClientRect(); const sx = e.clientX - rect.left, sy = e.clientY - rect.top; const w = screenToWorld(sx, sy);
  if (e.button === 2 || e.button === 1) { panning = true; panStart = { sx: e.clientX, sy: e.clientY, panX: view.panX, panY: view.panY }; return; }
  if (e.button !== 0) return;

  if (tool === 'select') {
    const hit = hitTest(w.x, w.y);
    if (hit) {
      selected = { type: hit.type, id: hit.id };
      if (hit.type === 'furniture') { const f = state.furniture.find(x => x.id === hit.id); dragMode = 'furniture'; dragState = { furniture: f, startW: { x: w.x, y: w.y }, startPos: { x: f.x, y: f.y } }; }
      else if (hit.type === 'wall') { const wall = state.walls.find(x => x.id === hit.id); dragMode = 'wall'; dragState = { wall, startWall: { x1: wall.x1, y1: wall.y1, x2: wall.x2, y2: wall.y2 }, startW: { x: w.x, y: w.y } }; }
    } else { selected = null; }
    refreshProperties(); render(); return;
  }

  if (tool === 'wall') {
    const snapped = findSnapTarget(w.x, w.y);
    if (!wallChain) { wallChain = { lastPoint: { x: snapped.x, y: snapped.y }, draftEnd: null }; }
    else {
      const end = computeWallEnd(wallChain.lastPoint, snapped);
      if (Math.hypot(end.x - wallChain.lastPoint.x, end.y - wallChain.lastPoint.y) > 5) {
        state.walls.push({ id: Date.now(), x1: wallChain.lastPoint.x, y1: wallChain.lastPoint.y, x2: end.x, y2: end.y, thickness: defaultWallThk }); commit();
      }
      wallChain = null;
    }
    render(); return;
  }

  if (tool === 'door' || tool === 'window') {
    let bestWall = null, minDist = 30 / view.zoom;
    state.walls.forEach(wl => { const d = distToSegment(w.x, w.y, wl.x1, wl.y1, wl.x2, wl.y2); if (d < minDist) { minDist = d; const len = Math.hypot(wl.x2 - wl.x1, wl.y2 - wl.y1); const ux = (wl.x2 - wl.x1) / len, uy = (wl.y2 - wl.y1) / len; const proj = (w.x - wl.x1) * ux + (w.y - wl.y1) * uy; bestWall = { wall: wl, dist: proj, len }; } });
    if (bestWall) {
      const wl = bestWall.wall; const width = tool === 'door' ? 80 : 100;
      if (bestWall.len >= width + 20) {
        let distFromStart = Math.max(width / 2 + 10, Math.min(bestWall.len - width / 2 - 10, bestWall.dist));
        if (tool === 'door') state.doors.push({ id: Date.now(), wallId: wl.id, distFromStart, width, height: 210, hingeAtStart: true, swingLeft: true });
        else state.windows.push({ id: Date.now(), wallId: wl.id, distFromStart, width, height: 140, sillHeight: 80 });
        tool = 'select'; document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active')); document.querySelector('[data-tool="select"]').classList.add('active');
        commit(); render();
      }
    }
    return;
  }

  if (typeof tool === 'object') { state.furniture.push({ id: Date.now(), type: tool.data.id, x: snapGrid(w.x), y: snapGrid(w.y), rotation: 0, w: tool.data.w, d: tool.data.d, height: tool.data.height, elevation: tool.data.elevation, color: tool.data.color }); tool = 'select'; document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active')); document.querySelector('[data-tool="select"]').classList.add('active'); commit(); render(); }
});

canvas.addEventListener('mousemove', e => {
  const rect = canvas.getBoundingClientRect(); const sx = e.clientX - rect.left, sy = e.clientY - rect.top; const w = screenToWorld(sx, sy);
  mouse.wx = w.x; mouse.wy = w.y;
  if (panning) { view.panX = panStart.panX + (e.clientX - panStart.sx); view.panY = panStart.panY + (e.clientY - panStart.sy); render(); return; }
  if (dragMode === 'wall' && dragState) { const sdx = Math.round((w.x - dragState.startW.x) / GRID) * GRID; const sdy = Math.round((w.y - dragState.startW.y) / GRID) * GRID; dragState.wall.x1 = dragState.startWall.x1 + sdx; dragState.wall.y1 = dragState.startWall.y1 + sdy; dragState.wall.x2 = dragState.startWall.x2 + sdx; dragState.wall.y2 = dragState.startWall.y2 + sdy; render(); return; }
  if (dragMode === 'furniture' && dragState) { dragState.furniture.x = snapGrid(dragState.startPos.x + (w.x - dragState.startW.x)); dragState.furniture.y = snapGrid(dragState.startPos.y + (w.y - dragState.startW.y)); render(); return; }
  if (wallChain) { const snapped = findSnapTarget(w.x, w.y); wallChain.draftEnd = computeWallEnd(wallChain.lastPoint, snapped); }
  render();
});

window.addEventListener('mouseup', () => { if (panning) panning = false; if (dragMode) { commit(); dragMode = null; dragState = null; } });
canvas.addEventListener('wheel', e => { e.preventDefault(); const rect = canvas.getBoundingClientRect(); const sx = e.clientX - rect.left, sy = e.clientY - rect.top; const before = screenToWorld(sx, sy); view.zoom = Math.max(0.1, Math.min(5, view.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1))); const after = screenToWorld(sx, sy); view.panX += (after.x - before.x) * view.zoom; view.panY += (after.y - before.y) * view.zoom; render(); }, { passive: false });

// ======= THREE.JS FIXED =======
function initThreeJS() {
  if (three.scene) return;
  const container = document.getElementById('canvas-3d-container');
  three.scene = new THREE.Scene(); three.scene.background = new THREE.Color(0xd4d9df);
  three.camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 10, 10000);
  three.renderer = new THREE.WebGLRenderer({ antialias: true }); three.renderer.setSize(container.clientWidth, container.clientHeight); three.renderer.setPixelRatio(window.devicePixelRatio);
  three.renderer.shadowMap.enabled = true; three.renderer.localClippingEnabled = true; container.appendChild(three.renderer.domElement);
  three.controls = new THREE.OrbitControls(three.camera, three.renderer.domElement); three.controls.enableDamping = true; three.controls.maxPolarAngle = Math.PI / 2 - 0.05;
  const ambient = new THREE.AmbientLight(0xffffff, 0.6); three.scene.add(ambient);
  const dir = new THREE.DirectionalLight(0xffffff, 0.8); dir.position.set(500, 1000, 500); dir.castShadow = true; dir.shadow.camera.left = -2000; dir.shadow.camera.right = 2000; dir.shadow.camera.top = 2000; dir.shadow.camera.bottom = -2000; three.scene.add(dir);
  three.group = new THREE.Group(); three.scene.add(three.group); three.clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 120);
  function animate() { requestAnimationFrame(animate); three.controls.update(); three.renderer.render(three.scene, three.camera); } animate();
}

function update3DScene() {
  if (!three.scene) return;
  while(three.group.children.length > 0) { const c = three.group.children.pop(); c.traverse(m => { if(m.geometry) m.geometry.dispose(); if(m.material) m.material.dispose(); }); }
  
  // Floor
  const floorCanvas = document.createElement('canvas'); floorCanvas.width = 256; floorCanvas.height = 256;
  const fctx = floorCanvas.getContext('2d'); fctx.fillStyle = '#e9ecef'; fctx.fillRect(0, 0, 256, 256); fctx.strokeStyle = '#ced4da'; fctx.lineWidth = 2;
  for(let i=0; i<=256; i+=64) { fctx.beginPath(); fctx.moveTo(i,0); fctx.lineTo(i,256); fctx.stroke(); for(let j=(i/64)%2===0?0:64; j<=256; j+=128) { fctx.beginPath(); fctx.moveTo(i,j); fctx.lineTo(i+64,j); fctx.stroke(); } }
  const tex = new THREE.CanvasTexture(floorCanvas); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(4,4);

  findRooms().forEach(f => {
    const shape = new THREE.Shape(); const pts = f.points; if(pts.length < 3) return;
    shape.moveTo(pts[0].x, pts[0].y); for(let i=1; i<pts.length; i++) shape.lineTo(pts[i].x, pts[i].y); shape.closePath();
    const geom = new THREE.ShapeGeometry(shape); geom.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.9 })); mesh.position.y = 0; mesh.receiveShadow = true; three.group.add(mesh);
  });

  state.walls.forEach(w => {
    const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1); if (len < 1) return;
    const ang = Math.atan2(w.y2 - w.y1, w.x2 - w.x1); const ux = Math.cos(ang), uy = Math.sin(ang);
    const openings = []; state.doors.forEach(d => { if(d.wallId === w.id) openings.push({ ...d, type: 'door' }); }); state.windows.forEach(v => { if(v.wallId === w.id) openings.push({ ...v, type: 'window' }); });
    let cuts = [0, len]; openings.forEach(op => { cuts.push(op.distFromStart - op.width / 2); cuts.push(op.distFromStart + op.width / 2); });
    cuts = [...new Set(cuts.map(c => Math.max(0, Math.min(len, c))))].sort((a, b) => a - b);

    for (let i = 0; i < cuts.length - 1; i++) {
      const a = cuts[i], b = cuts[i + 1]; if (b - a < 0.1) continue;
      const mid = (a + b) / 2; let activeOp = null; openings.forEach(op => { if (mid > op.distFromStart - op.width/2 && mid < op.distFromStart + op.width/2) activeOp = op; });
      const boxes = [];
      if (!activeOp) boxes.push({ z1: 0, z2: state.wallHeight });
      else if (activeOp.type === 'window') { const sill = activeOp.sillHeight || 80, winH = activeOp.height || 140; if (sill > 0) boxes.push({ z1: 0, z2: sill }); if (sill + winH < state.wallHeight) boxes.push({ z1: sill + winH, z2: state.wallHeight }); }
      else if (activeOp.type === 'door') { const doorH = 210; if (doorH < state.wallHeight) boxes.push({ z1: doorH, z2: state.wallHeight }); }
      
      boxes.forEach(box => {
        const segLen = b - a; const geom = new THREE.BoxGeometry(segLen, box.z2 - box.z1, w.thickness);
        const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: 0xf8f9fa, roughness: 0.9 })); mesh.castShadow = true; mesh.receiveShadow = true;
        mesh.position.set(w.x1 + ux * (a + segLen / 2), box.z1 + (box.z2 - box.z1) / 2, w.y1 + uy * (a + segLen / 2)); mesh.rotation.y = -ang; three.group.add(mesh);
        const edges = new THREE.EdgesGeometry(geom); const line = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0xadb5bd })); line.position.copy(mesh.position); line.rotation.copy(mesh.rotation); three.group.add(line);
      });
    }
  });

  state.furniture.forEach(f => {
    const geom = new THREE.BoxGeometry(f.w, f.height, f.d); const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: new THREE.Color(f.color || '#adb5bd'), roughness: 0.6 }));
    mesh.position.set(f.x, f.elevation + f.height / 2, f.y); mesh.rotation.y = -f.rotation; mesh.castShadow = true; mesh.receiveShadow = true; three.group.add(mesh);
    const edges = new THREE.EdgesGeometry(geom); const line = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0x495057 })); line.position.copy(mesh.position); line.rotation.copy(mesh.rotation); three.group.add(line);
  });

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity; state.walls.forEach(w => { minX = Math.min(minX, w.x1, w.x2); maxX = Math.max(maxX, w.x1, w.x2); minY = Math.min(minY, w.y1, w.y2); maxY = Math.max(maxY, w.y1, w.y2); });
  if (minX !== Infinity && three.camera.position.y === 0) { const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2; three.controls.target.set(cx, 0, cy); three.camera.position.set(cx, 800, cy + 800); three.controls.update(); }
}

function refreshProperties() {
  const body = document.getElementById('props-body'); body.innerHTML = ''; if (!selected) { body.innerHTML = '<p class="empty-state">Выберите объект</p>'; return; }
  if (selected.type === 'wall') { const w = state.walls.find(x => x.id === selected.id); body.innerHTML = `<div class="prop-group"><div class="prop-label">Толщина (см)</div><input type="number" id="p-w-thk" class="prop-input" value="${w.thickness}"></div>`; document.getElementById('p-w-thk').oninput = (e) => { w.thickness = parseInt(e.target.value); render(); }; }
  else if (selected.type === 'furniture') { const f = state.furniture.find(x => x.id === selected.id); body.innerHTML = `<div class="prop-group"><div class="prop-label">Ширина (см)</div><input type="number" id="p-f-w" class="prop-input" value="${f.w}"></div><div class="prop-group"><div class="prop-label">Глубина (см)</div><input type="number" id="p-f-d" class="prop-input" value="${f.d}"></div>`; document.getElementById('p-f-w').oninput = (e) => { f.w = parseInt(e.target.value); render(); }; document.getElementById('p-f-d').oninput = (e) => { f.d = parseInt(e.target.value); render(); }; }
  else if (selected.type === 'door') { const d = state.doors.find(x => x.id === selected.id); body.innerHTML = `<div class="prop-group"><div class="prop-label">Ширина (см)</div><input type="number" id="p-d-w" class="prop-input" value="${d.width}"></div>`; document.getElementById('p-d-w').oninput = (e) => { d.width = parseInt(e.target.value); render(); }; }
  else if (selected.type === 'window') { const v = state.windows.find(x => x.id === selected.id); body.innerHTML = `<div class="prop-group"><div class="prop-label">Ширина (см)</div><input type="number" id="p-win-w" class="prop-input" value="${v.width}"></div>`; document.getElementById('p-win-w').oninput = (e) => { v.width = parseInt(e.target.value); render(); }; }
}

document.addEventListener('DOMContentLoaded', init);
