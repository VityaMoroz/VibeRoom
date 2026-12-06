const currentUser = JSON.parse(localStorage.getItem('fp_currentUser'));
if (!currentUser) { window.location.href = 'index.html'; }

// Получаем ID проекта из URL. Если нет — выкидываем в дашборд.
let projectId = new URLSearchParams(window.location.search).get('id');
if (!projectId) { window.location.href = 'index.html'; }

let state = { name: 'Новый проект', walls: [], doors: [], windows: [], furniture: [], wallHeight: 250 };
let libraryData = null;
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

// === ИНИЦИАЛИЗАЦИЯ ===
async function init() {
  try {
    const res = await fetch('data/library.json');
    libraryData = await res.json();
  } catch (e) {
    libraryData = { categories: [] };
  }
  
  const userLib = JSON.parse(localStorage.getItem('fp_lib_' + currentUser.id) || '{"categories":[]}');
  if (userLib.categories.length > 0) {
    userLib.categories.forEach(uc => {
      const existing = libraryData.categories.find(c => c.id === uc.id);
      if (existing) existing.subcategories.push(...uc.subcategories);
      else libraryData.categories.push(uc);
    });
  }

  loadProject();
  renderLibrary();
  setupUI();
  resizeCanvas();
  render();
  setInterval(saveProject, 3000);
}

function loadProject() {
  const saved = localStorage.getItem('fp_proj_' + projectId);
  if (saved) {
    state = JSON.parse(saved);
  } else {
    // Если проект новый, берем имя из списка проектов
    const projects = JSON.parse(localStorage.getItem('fp_projects_' + currentUser.id) || '[]');
    const p = projects.find(x => x.id === projectId);
    if(p) state.name = p.name;
  }
  document.getElementById('project-name').value = state.name;
  document.getElementById('wall-height').value = state.wallHeight || 250;
  history.stack = [JSON.stringify(state)];
  history.index = 0;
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
  saveProject();
  if (view.mode === '3d') update3DScene();
}

// === UI И БИБЛИОТЕКА ===
function setupUI() {
  document.querySelectorAll('.tool-btn').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      tool = btn.dataset.tool;
      wallChain = null;
      render();
    };
  });

  document.getElementById('btn-2d').onclick = () => switchMode('2d');
  document.getElementById('btn-3d').onclick = () => switchMode('3d');
  
  document.getElementById('btn-cutaway').onclick = (e) => {
    three.isCutaway = !three.isCutaway;
    e.target.classList.toggle('active', three.isCutaway);
    if(three.scene) update3DScene();
  };

  document.getElementById('wall-height').oninput = (e) => { state.wallHeight = parseInt(e.target.value); render(); if (view.mode==='3d') update3DScene(); };
  document.getElementById('wall-thickness').oninput = (e) => { defaultWallThk = parseInt(e.target.value); };
  document.getElementById('toggle-dims').onchange = (e) => { showDims = e.target.checked; render(); };

  document.getElementById('btn-back').onclick = () => { saveProject(); window.location.href = 'index.html'; };
  document.getElementById('btn-save').onclick = () => { saveProject(); alert('Проект сохранен!'); };

  document.getElementById('btn-export').onclick = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'project.json'; a.click();
  };
  
  document.getElementById('file-import').onchange = (e) => {
    const file = e.target.files[0]; if(!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => { 
      state = JSON.parse(ev.target.result); 
      document.getElementById('wall-height').value = state.wallHeight || 250;
      commit(); render(); if(view.mode==='3d') update3DScene(); 
    };
    reader.readAsText(file);
  };

  document.getElementById('btn-add-item').onclick = () => document.getElementById('modal-lib').classList.add('active');
  document.getElementById('btn-save-item').onclick = () => {
    const item = {
      id: 'item_' + Date.now(), name: document.getElementById('item-name').value,
      w: parseInt(document.getElementById('item-w').value) || 50, d: parseInt(document.getElementById('item-d').value) || 50,
      height: parseInt(document.getElementById('item-h').value) || 50, elevation: parseInt(document.getElementById('item-elev').value) || 0,
      mount: document.getElementById('item-mount').value, color: document.getElementById('item-color').value
    };
    let userLib = JSON.parse(localStorage.getItem('fp_lib_' + currentUser.id) || '{"categories":[]}');
    let cat = userLib.categories.find(c => c.id === 'custom');
    if (!cat) { cat = { id: 'custom', name: 'Свои предметы', subcategories: [{ id: 'my', name: 'Мои предметы', items: [] }] }; userLib.categories.push(cat); }
    cat.subcategories[0].items.push(item);
    localStorage.setItem('fp_lib_' + currentUser.id, JSON.stringify(userLib));
    libraryData.categories.push(cat);
    renderLibrary();
    document.getElementById('modal-lib').classList.remove('active');
  };

  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      if (!selected || selected.type === 'room') return;
      const id = selected.id;
      state.walls = state.walls.filter(w => w.id !== id);
      state.doors = state.doors.filter(d => d.id !== id);
      state.windows = state.windows.filter(w => w.id !== id);
      state.furniture = state.furniture.filter(f => f.id !== id);
      selected = null; commit(); refreshProperties(); render();
    }
  });
}

function renderLibrary() {
  const container = document.getElementById('library-container');
  container.innerHTML = '';
  libraryData.categories.forEach(cat => {
    const catDiv = document.createElement('div');
    catDiv.className = 'lib-cat';
    const title = document.createElement('div');
    title.className = 'lib-cat-title';
    title.innerHTML = `<span>${cat.name}</span><span>▶</span>`;
    const content = document.createElement('div');
    content.className = 'lib-cat-content collapsed';
    title.onclick = () => {
      const isCol = content.classList.contains('collapsed');
      content.classList.toggle('collapsed', !isCol);
      title.querySelector('span:last-child').textContent = isCol ? '▼' : '▶';
    };
    cat.subcategories.forEach(sub => {
      const subDiv = document.createElement('div');
      subDiv.className = 'lib-sub';
      const subTitle = document.createElement('div');
      subTitle.className = 'lib-sub-title';
      subTitle.innerHTML = `<span>${sub.name}</span><span>▶</span>`;
      const subContent = document.createElement('div');
      subContent.className = 'lib-sub-content collapsed';
      subTitle.onclick = (e) => {
        e.stopPropagation();
        const isCol = subContent.classList.contains('collapsed');
        subContent.classList.toggle('collapsed', !isCol);
        subTitle.querySelector('span:last-child').textContent = isCol ? '▼' : '▶';
      };
      sub.items.forEach(item => {
        const btn = document.createElement('button');
        btn.className = 'lib-item';
        btn.innerHTML = `<span class="dot" style="background:${item.color}"></span>${item.name}`;
        btn.onclick = () => {
          document.querySelectorAll('.lib-item').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          tool = { type: 'furniture', data: item };
        };
        subContent.appendChild(btn);
      });
      subDiv.appendChild(subTitle); subDiv.appendChild(subContent);
      content.appendChild(subDiv);
    });
    catDiv.appendChild(title); catDiv.appendChild(content);
    container.appendChild(catDiv);
  });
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
    three.camera.updateProjectionMatrix();
    three.renderer.setSize(container.clientWidth, container.clientHeight);
    update3DScene();
  } else {
    document.getElementById('canvas-2d-container').style.display = 'block';
    document.getElementById('canvas-3d-container').style.display = 'none';
    document.getElementById('btn-cutaway').style.display = 'none';
    resizeCanvas();
    render();
  }
}

// === 2D CANVAS ЛОГИКА ===
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = canvas.parentElement.clientWidth * dpr;
  canvas.height = canvas.parentElement.clientHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', () => {
  resizeCanvas();
  if (three.renderer) {
    const container = document.getElementById('canvas-3d-container');
    three.camera.aspect = container.clientWidth / container.clientHeight;
    three.camera.updateProjectionMatrix();
    three.renderer.setSize(container.clientWidth, container.clientHeight);
  }
});

const snapGrid = v => Math.round(v / GRID) * GRID;
const screenToWorld = (sx, sy) => ({ x: (sx - view.panX) / view.zoom, y: (sy - view.panY) / view.zoom });

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function pointInPolygon(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

function polygonArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  return a / 2;
}

function getInnerPolygon(pts, thickness) {
  if (pts.length < 3) return pts;
  const N = pts.length, inner = [], half = thickness / 2;
  let area = 0;
  for (let i = 0, j = N - 1; i < N; j = i++) area += (pts[j].x * pts[i].y - pts[i].x * pts[j].y);
  const isClockwise = area > 0;
  for (let i = 0; i < N; i++) {
    const p0 = pts[(i - 1 + N) % N], p1 = pts[i], p2 = pts[(i + 1) % N];
    let v1x = p0.x - p1.x, v1y = p0.y - p1.y, v2x = p2.x - p1.x, v2y = p2.y - p1.y;
    const len1 = Math.hypot(v1x, v1y), len2 = Math.hypot(v2x, v2y);
    if (len1 < 0.001 || len2 < 0.001) { inner.push({ x: p1.x, y: p1.y }); continue; }
    v1x /= len1; v1y /= len1; v2x /= len2; v2y /= len2;
    let n1x, n1y, n2x, n2y;
    if (isClockwise) { n1x = -v1y; n1y = v1x; n2x = -v2y; n2y = v2x; }
    else { n1x = v1y; n1y = -v1x; n2x = v2y; n2y = -v2x; }
    let bx = n1x + n2x, by = n1y + n2y, blen = Math.hypot(bx, by);
    if (blen < 0.001) { inner.push({ x: p1.x + n1x * half, y: p1.y + n1y * half }); }
    else {
      bx /= blen; by /= blen;
      const cos = bx * n1x + by * n1y;
      const dist = cos > 0.15 ? half / cos : half * 6;
      inner.push({ x: p1.x + bx * dist, y: p1.y + by * dist });
    }
  }
  return inner;
}

function findSnapTarget(wx, wy) {
  const tol = SNAP_PX / view.zoom;
  let best = null, bestDist = tol;
  for (const w of state.walls) {
    for (const p of [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }]) {
      const d = Math.hypot(wx - p.x, wy - p.y);
      if (d < bestDist) { bestDist = d; best = { x: p.x, y: p.y, isVertex: true }; }
    }
  }
  if (!best) best = { x: snapGrid(wx), y: snapGrid(wy), isVertex: false };
  return best;
}

function computeWallEnd(start, cursor) {
  if (cursor.isVertex) return { x: cursor.x, y: cursor.y, isSnapped: true };
  const dx = cursor.x - start.x, dy = cursor.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 3) return { x: snapGrid(cursor.x), y: snapGrid(cursor.y), isSnapped: false };
  let ang = Math.atan2(dy, dx);
  const snappedLen = Math.max(5, Math.round(len / 5) * 5);
  return { x: Math.round(start.x + Math.cos(ang) * snappedLen), y: Math.round(start.y + Math.sin(ang) * snappedLen), isSnapped: false };
}

function findRooms() {
  const verts = [], adj = [];
  function getVert(x, y) {
    for (let i = 0; i < verts.length; i++) if (Math.hypot(verts[i].x - x, verts[i].y - y) < VERTEX_TOL) return i;
    verts.push({ x, y }); adj.push([]);
    return verts.length - 1;
  }
  const edgeSet = new Set();
  for (const w of state.walls) {
    if (Math.hypot(w.x2 - w.x1, w.y2 - w.y1) < 1) continue;
    const i = getVert(w.x1, w.y1), j = getVert(w.x2, w.y2);
    if (i === j) continue;
    const key = i < j ? `${i}-${j}` : `${j}-${i}`;
    if (edgeSet.has(key)) continue;
    edgeSet.add(key);
    adj[i].push({ to: j, wallId: w.id }); adj[j].push({ to: i, wallId: w.id });
  }
  for (let i = 0; i < adj.length; i++) {
    for (const e of adj[i]) e.angle = Math.atan2(verts[e.to].y - verts[i].y, verts[e.to].x - verts[i].x);
    adj[i].sort((a, b) => a.angle - b.angle);
  }
  const visited = new Set(), faces = [];
  for (let i = 0; i < adj.length; i++) {
    for (const e of adj[i]) {
      const startKey = `${i}-${e.to}`;
      if (visited.has(startKey)) continue;
      const face = [], faceWalls = [];
      let curFrom = i, curTo = e.to, ok = true, guard = 0;
      while (guard++ < 5000) {
        visited.add(`${curFrom}-${curTo}`); face.push(curFrom);
        const edgesAtTo = adj[curTo];
        let backIdx = -1;
        for (let k = 0; k < edgesAtTo.length; k++) if (edgesAtTo[k].to === curFrom) { backIdx = k; break; }
        if (backIdx === -1) { ok = false; break; }
        const n = edgesAtTo.length, nextIdx = (backIdx - 1 + n) % n;
        faceWalls.push(edgesAtTo[nextIdx].wallId);
        curFrom = curTo; curTo = edgesAtTo[nextIdx].to;
        if (curFrom === i && curTo === e.to) break;
      }
      if (!ok || face.length < 3) continue;
      const pts = face.map(idx => ({ x: verts[idx].x, y: verts[idx].y }));
      const signedArea = polygonArea(pts);
      if (signedArea > 100) {
        let totalThk = 0;
        for (const wid of faceWalls) { const w = state.walls.find(x => x.id === wid); if (w) totalThk += w.thickness; }
        const avgThk = faceWalls.length > 0 ? totalThk / faceWalls.length : 15;
        const innerPoints = getInnerPolygon(pts, avgThk);
        faces.push({ points: pts, innerPoints, areaM2: Math.abs(polygonArea(innerPoints)) / 10000 });
      }
    }
  }
  return faces;
}

function hitTest(wx, wy) {
  for (let i = state.furniture.length - 1; i >= 0; i--) {
    const f = state.furniture[i];
    const dx = wx - f.x, dy = wy - f.y;
    const c = Math.cos(-f.rotation), s = Math.sin(-f.rotation);
    const lx = dx * c - dy * s, ly = dx * s + dy * c;
    if (Math.abs(lx) <= f.w / 2 && Math.abs(ly) <= f.d / 2) return { type: 'furniture', id: f.id };
  }
  for (const d of state.doors) {
    const w = state.walls.find(x => x.id === d.wallId);
    if (!w) continue;
    const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    const ux = (w.x2 - w.x1) / len, uy = (w.y2 - w.y1) / len;
    const px = w.x1 + ux * d.distFromStart, py = w.y1 + uy * d.distFromStart;
    if (Math.hypot(wx - px, wy - py) < d.width / 2 + 4) return { type: 'door', id: d.id };
  }
  for (const v of state.windows) {
    const w = state.walls.find(x => x.id === v.wallId);
    if (!w) continue;
    const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    const ux = (w.x2 - w.x1) / len, uy = (w.y2 - w.y1) / len;
    const px = w.x1 + ux * v.distFromStart, py = w.y1 + uy * v.distFromStart;
    if (Math.hypot(wx - px, wy - py) < v.width / 2 + 4) return { type: 'window', id: v.id };
  }
  for (let i = state.walls.length - 1; i >= 0; i--) {
    const w = state.walls[i];
    if (distToSegment(wx, wy, w.x1, w.y1, w.x2, w.y2) < w.thickness / 2 + 3) return { type: 'wall', id: w.id };
  }
  const rooms = findRooms();
  for (const r of rooms) if (pointInPolygon(wx, wy, r.points)) return { type: 'room', room: r };
  return null;
}

// Рендер 2D
function render() {
  if (view.mode === '3d') return;
  
  cachedRooms = findRooms();
  const W = canvas.clientWidth, H = canvas.clientHeight;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#f8f9fa'; ctx.fillRect(0, 0, W, H);
  
  const minor = GRID * view.zoom;
  if (minor >= 4) {
    const sx = ((view.panX % minor) + minor) % minor, sy = ((view.panY % minor) + minor) % minor;
    ctx.strokeStyle = '#e9ecef'; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = sx; x < W; x += minor) { ctx.moveTo(Math.round(x) + .5, 0); ctx.lineTo(Math.round(x) + .5, H); }
    for (let y = sy; y < H; y += minor) { ctx.moveTo(0, Math.round(y) + .5); ctx.lineTo(W, Math.round(y) + .5); }
    ctx.stroke();
    const major = minor * 5;
    if (major > 6) {
      const mx = ((view.panX % major) + major) % major, my = ((view.panY % major) + major) % major;
      ctx.strokeStyle = '#dee2e6'; ctx.beginPath();
      for (let x = mx; x < W; x += major) { ctx.moveTo(Math.round(x) + .5, 0); ctx.lineTo(Math.round(x) + .5, H); }
      for (let y = my; y < H; y += major) { ctx.moveTo(0, Math.round(y) + .5); ctx.lineTo(W, Math.round(y) + .5); }
      ctx.stroke();
    }
  }

  const heightM = state.wallHeight / 100;
  cachedRooms.forEach(r => {
    if (r.points.length < 3) return;
    ctx.beginPath();
    ctx.moveTo(r.innerPoints[0].x * view.zoom + view.panX, r.innerPoints[0].y * view.zoom + view.panY);
    for (let i = 1; i < r.innerPoints.length; i++) ctx.lineTo(r.innerPoints[i].x * view.zoom + view.panX, r.innerPoints[i].y * view.zoom + view.panY);
    ctx.closePath();
    ctx.fillStyle = 'rgba(138,180,248,.14)'; ctx.fill();
    
    const c = r.innerPoints.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
    c.x /= r.innerPoints.length; c.y /= r.innerPoints.length;
    const cs = { x: c.x * view.zoom + view.panX, y: c.y * view.zoom + view.panY };
    if (showDims) {
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#1c7ed6'; ctx.font = '600 14px Inter, sans-serif';
      ctx.fillText(r.areaM2.toFixed(2) + ' м²', cs.x, cs.y - 9);
      ctx.fillStyle = '#495057'; ctx.font = '500 12px Inter, sans-serif';
      ctx.fillText((r.areaM2 * heightM).toFixed(2) + ' м³', cs.x, cs.y + 8);
    }
  });

  state.furniture.forEach(f => {
    ctx.save();
    ctx.translate(f.x * view.zoom + view.panX, f.y * view.zoom + view.panY);
    ctx.rotate(f.rotation); ctx.scale(view.zoom, view.zoom);
    ctx.fillStyle = f.color || '#adb5bd'; ctx.strokeStyle = '#343a40'; ctx.lineWidth = 1 / view.zoom;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(-f.w / 2, -f.d / 2, f.w, f.d, 4); else ctx.rect(-f.w / 2, -f.d / 2, f.w, f.d);
    ctx.fill(); ctx.stroke();
    ctx.restore();
  });

  // СТЕНЫ
  ctx.lineCap = 'butt';
  state.walls.forEach(w => {
    const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    if (len < 1) return;
    const isSel = selected && selected.type === 'wall' && selected.id === w.id;

    // Ищем проемы на этой стене, чтобы разорвать линию
    const openings = [];
    state.doors.forEach(d => { if(d.wallId === w.id) openings.push({...d, type: 'door'}); });
    state.windows.forEach(v => { if(v.wallId === w.id) openings.push({...v, type: 'window'}); });
    openings.sort((a, b) => a.distFromStart - b.distFromStart);

    const ux = (w.x2 - w.x1) / len, uy = (w.y2 - w.y1) / len;
    const segs = [];
    let cursor = 0;
    openings.forEach(op => {
      const a = op.distFromStart - op.width / 2;
      const b = op.distFromStart + op.width / 2;
      if (a > cursor) segs.push([cursor, Math.max(cursor, a)]);
      cursor = Math.max(cursor, b);
    });
    if (cursor < len) segs.push([cursor, len]);

    ctx.strokeStyle = isSel ? '#4dabf7' : '#495057';
    ctx.lineWidth = w.thickness * view.zoom;

    segs.forEach(seg => {
      ctx.beginPath();
      ctx.moveTo((w.x1 + ux * seg[0]) * view.zoom + view.panX, (w.y1 + uy * seg[0]) * view.zoom + view.panY);
      ctx.lineTo((w.x1 + ux * seg[1]) * view.zoom + view.panX, (w.y1 + uy * seg[1]) * view.zoom + view.panY);
      ctx.stroke();
    });
  });

  // ДВЕРИ И ОКНА
  state.doors.forEach(d => {
    const w = state.walls.find(x => x.id === d.wallId);
    if(!w) return;
    const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    const ux = (w.x2 - w.x1) / len, uy = (w.y2 - w.y1) / len;
    const px = w.x1 + ux * d.distFromStart, py = w.y1 + uy * d.distFromStart;
    
    // Просто отрисуем дугу для двери
    ctx.save();
    ctx.translate(px * view.zoom + view.panX, py * view.zoom + view.panY);
    ctx.rotate(Math.atan2(uy, ux));
    ctx.beginPath();
    ctx.moveTo(-d.width * view.zoom / 2, 0);
    ctx.lineTo(-d.width * view.zoom / 2, d.width * view.zoom); // Полотно
    ctx.strokeStyle = '#868e96'; ctx.lineWidth = 2; ctx.stroke();
    
    ctx.beginPath();
    ctx.arc(-d.width * view.zoom / 2, 0, d.width * view.zoom, 0, Math.PI/2); // Дуга
    ctx.strokeStyle = 'rgba(0,0,0,0.2)'; ctx.setLineDash([4,4]); ctx.stroke();
    ctx.restore();
  });

  state.windows.forEach(v => {
    const w = state.walls.find(x => x.id === v.wallId);
    if(!w) return;
    const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    const ux = (w.x2 - w.x1) / len, uy = (w.y2 - w.y1) / len;
    const px = w.x1 + ux * v.distFromStart, py = w.y1 + uy * v.distFromStart;
    
    ctx.save();
    ctx.translate(px * view.zoom + view.panX, py * view.zoom + view.panY);
    ctx.rotate(Math.atan2(uy, ux));
    ctx.strokeStyle = '#4dabf7'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-v.width * view.zoom / 2, 0); ctx.lineTo(v.width * view.zoom / 2, 0);
    ctx.stroke();
    ctx.restore();
  });

  // ЧЕРНОВИК СТЕНЫ
  if (wallChain) {
    const s = wallChain.lastPoint;
    const e = wallChain.draftEnd || { x: mouse.wx, y: mouse.wy };
    ctx.strokeStyle = 'rgba(77,171,247,0.8)'; ctx.lineWidth = 15 * view.zoom; ctx.setLineDash([8, 6]);
    ctx.beginPath(); ctx.moveTo(s.x * view.zoom + view.panX, s.y * view.zoom + view.panY); ctx.lineTo(e.x * view.zoom + view.panX, e.y * view.zoom + view.panY); ctx.stroke(); 
    ctx.setLineDash([]);
    if (e.isSnapped) {
      ctx.beginPath(); ctx.arc(e.x * view.zoom + view.panX, e.y * view.zoom + view.panY, 6, 0, Math.PI * 2); ctx.fillStyle = '#40c057'; ctx.fill();
    }
  }

  document.getElementById('status-bar').innerHTML = `<b>${typeof tool === 'object' ? 'Мебель' : tool}</b> · ${view.mode.toUpperCase()}`;
}

// === МЫШЬ ===
const mouse = { sx: 0, sy: 0, wx: 0, wy: 0 };
let panning = false, panStart = null;

canvas.addEventListener('mousedown', e => {
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  const w = screenToWorld(sx, sy);
  
  if (e.button === 2 || e.button === 1) {
    panning = true; panStart = { sx: e.clientX, sy: e.clientY, panX: view.panX, panY: view.panY }; 
    e.preventDefault(); return;
  }
  if (e.button !== 0) return;

  if (tool === 'select') {
    const hit = hitTest(w.x, w.y);
    if (hit) {
      selected = { type: hit.type, id: hit.id, room: hit.room };
      if (hit.type === 'furniture') {
        const f = state.furniture.find(x => x.id === hit.id);
        dragMode = 'furniture'; dragState = { furniture: f, startW: { x: w.x, y: w.y }, startPos: { x: f.x, y: f.y } };
      } else if (hit.type === 'wall') {
        const wall = state.walls.find(x => x.id === hit.id);
        dragMode = 'wall'; dragState = { wall, startWall: { x1: wall.x1, y1: wall.y1, x2: wall.x2, y2: wall.y2 }, startW: { x: w.x, y: w.y } };
      }
    } else { selected = null; }
    refreshProperties(); render(); return;
  }

  if (tool === 'wall') {
    const snapped = findSnapTarget(w.x, w.y);
    if (!wallChain) {
      wallChain = { lastPoint: { x: snapped.x, y: snapped.y }, draftEnd: null };
    } else {
      const end = computeWallEnd(wallChain.lastPoint, snapped);
      const d = Math.hypot(end.x - wallChain.lastPoint.x, end.y - wallChain.lastPoint.y);
      if (d < GRID / 2 && !end.isSnapped) { wallChain = null; } 
      else {
        const newWall = { id: Date.now(), x1: wallChain.lastPoint.x, y1: wallChain.lastPoint.y, x2: end.x, y2: end.y, thickness: defaultWallThk };
        state.walls.push(newWall);
        wallChain.lastPoint = { x: end.x, y: end.y }; wallChain.draftEnd = null; commit();
      }
    }
    render(); return;
  }

  // ДОБАВЛЕНИЕ ДВЕРИ/ОКНА
  if (tool === 'door' || tool === 'window') {
    let bestWall = null, minDist = 25 / view.zoom;
    state.walls.forEach(wl => {
      const d = distToSegment(w.x, w.y, wl.x1, wl.y1, wl.x2, wl.y2);
      if (d < minDist) {
        minDist = d;
        const len = Math.hypot(wl.x2 - wl.x1, wl.y2 - wl.y1);
        const ux = (wl.x2 - wl.x1) / len, uy = (wl.y2 - wl.y1) / len;
        const proj = (w.x - wl.x1) * ux + (w.y - wl.y1) * uy;
        bestWall = { wall: wl, dist: proj, len };
      }
    });

    if (bestWall) {
      const w = bestWall.wall;
      const width = tool === 'door' ? 80 : 100;
      if (bestWall.len >= width + 10) {
        let distFromStart = Math.max(width / 2 + 5, Math.min(bestWall.len - width / 2 - 5, bestWall.dist));
        if (tool === 'door') state.doors.push({ id: Date.now(), wallId: w.id, distFromStart, width, hingeAtStart: true, swingLeft: true });
        else state.windows.push({ id: Date.now(), wallId: w.id, distFromStart, width, height: 140, sillHeight: 80 });
        commit(); render();
      }
    }
    return;
  }

  if (typeof tool === 'object' && tool.type === 'furniture') {
    const itemDef = tool.data;
    const f = { id: Date.now(), type: itemDef.id, x: snapGrid(w.x), y: snapGrid(w.y), rotation: 0, w: itemDef.w, d: itemDef.d, height: itemDef.height, elevation: itemDef.elevation, color: itemDef.color };
    state.furniture.push(f);
    selected = { type: 'furniture', id: f.id };
    tool = 'select'; 
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
    document.querySelector('[data-tool="select"]').classList.add('active');
    commit(); refreshProperties(); render();
  }
});

canvas.addEventListener('mousemove', e => {
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  const w = screenToWorld(sx, sy);
  mouse.wx = w.x; mouse.wy = w.y;

  if (panning) {
    view.panX = panStart.panX + (e.clientX - panStart.sx);
    view.panY = panStart.panY + (e.clientY - panStart.sy);
    render(); return;
  }
  if (dragMode === 'wall' && dragState) {
    const sdx = Math.round((w.x - dragState.startW.x) / GRID) * GRID;
    const sdy = Math.round((w.y - dragState.startW.y) / GRID) * GRID;
    const wall = dragState.wall;
    wall.x1 = dragState.startWall.x1 + sdx; wall.y1 = dragState.startWall.y1 + sdy;
    wall.x2 = dragState.startWall.x2 + sdx; wall.y2 = dragState.startWall.y2 + sdy;
    render(); return;
  }
  if (dragMode === 'furniture' && dragState) {
    dragState.furniture.x = snapGrid(dragState.startPos.x + (w.x - dragState.startW.x));
    dragState.furniture.y = snapGrid(dragState.startPos.y + (w.y - dragState.startW.y));
    render(); return;
  }
  if (wallChain) { 
    const snapped = findSnapTarget(w.x, w.y); 
    wallChain.draftEnd = computeWallEnd(wallChain.lastPoint, snapped); 
  }
  render();
});

window.addEventListener('mouseup', () => {
  if (panning) { panning = false; }
  if (dragMode) { commit(); dragMode = null; dragState = null; }
});

canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  const before = screenToWorld(sx, sy);
  view.zoom = Math.max(0.1, Math.min(5, view.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
  const after = screenToWorld(sx, sy);
  view.panX += (after.x - before.x) * view.zoom; view.panY += (after.y - before.y) * view.zoom;
  render();
}, { passive: false });

// === THREE.JS (3D) ===
function initThreeJS() {
  if (three.scene) return;
  const container = document.getElementById('canvas-3d-container');
  three.scene = new THREE.Scene(); three.scene.background = new THREE.Color(0xe9ecef);
  three.camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 10, 10000);
  three.camera.position.set(400, 600, 800);
  three.renderer = new THREE.WebGLRenderer({ antialias: true });
  three.renderer.setSize(container.clientWidth, container.clientHeight);
  three.renderer.setPixelRatio(window.devicePixelRatio);
  three.renderer.shadowMap.enabled = true; three.renderer.localClippingEnabled = true;
  container.appendChild(three.renderer.domElement);
  three.controls = new THREE.OrbitControls(three.camera, three.renderer.domElement);
  three.controls.enableDamping = true; three.controls.maxPolarAngle = Math.PI / 2 - 0.05;
  const ambient = new THREE.AmbientLight(0xffffff, 0.6); three.scene.add(ambient);
  const dir = new THREE.DirectionalLight(0xffffff, 0.8); dir.position.set(500, 1000, 500); dir.castShadow = true;
  three.scene.add(dir);
  three.group = new THREE.Group(); three.scene.add(three.group);
  three.clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 120);
  function animate() { requestAnimationFrame(animate); three.controls.update(); three.renderer.render(three.scene, three.camera); }
  animate();
}

function update3DScene() {
  if (!three.scene) return;
  while(three.group.children.length > 0) {
    const c = three.group.children.pop();
    c.traverse(m => { if(m.geometry) m.geometry.dispose(); if(m.material) m.material.dispose(); });
  }
  const floors = findRooms();
  floors.forEach(f => {
    const shape = new THREE.Shape();
    const pts = f.innerPoints;
    if(pts.length < 3) return;
    shape.moveTo(pts[0].x, -pts[0].y);
    for(let i=1; i<pts.length; i++) shape.lineTo(pts[i].x, -pts[i].y);
    shape.closePath();
    const geom = new THREE.ShapeGeometry(shape); geom.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: 0xdee2e6, side: THREE.DoubleSide }));
    mesh.position.y = 0; mesh.receiveShadow = true; three.group.add(mesh);
  });

  const wallMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, clippingPlanes: three.isCutaway ? [three.clipPlane] : [] });

  state.walls.forEach(w => {
    const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    if (len < 1) return;
    const ang = Math.atan2(w.y2 - w.y1, w.x2 - w.x1);
    const geom = new THREE.BoxGeometry(len, state.wallHeight, w.thickness);
    const mesh = new THREE.Mesh(geom, wallMat);
    mesh.position.set((w.x1 + w.x2) / 2, state.wallHeight / 2, -(w.y1 + w.y2) / 2);
    mesh.rotation.y = -ang; mesh.castShadow = true; mesh.receiveShadow = true;
    three.group.add(mesh);
  });

  state.furniture.forEach(f => {
    const geom = new THREE.BoxGeometry(f.w, f.height, f.d);
    const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: new THREE.Color(f.color || '#adb5bd'), roughness: 0.6 }));
    mesh.position.set(f.x, f.elevation + f.height / 2, -f.y);
    mesh.rotation.y = -f.rotation; mesh.castShadow = true; mesh.receiveShadow = true;
    three.group.add(mesh);
  });
}

// === СВОЙСТВА ===
function refreshProperties() {
  const body = document.getElementById('props-body');
  if (!selected) { body.innerHTML = '<p class="empty-state">Выберите объект на плане</p>'; return; }
  if (selected.type === 'wall') {
    const w = state.walls.find(x => x.id === selected.id);
    body.innerHTML = `
      <div class="prop-group"><div class="prop-label">Длина (м)</div><input type="number" id="p-w-len" class="prop-input" value="${(Math.hypot(w.x2-w.x1, w.y2-w.y1)/100).toFixed(2)}"></div>
      <div class="prop-group"><div class="prop-label">Толщина (см)</div><input type="number" id="p-w-thk" class="prop-input" value="${w.thickness}"></div>
    `;
    document.getElementById('p-w-thk').oninput = (e) => { w.thickness = parseInt(e.target.value); render(); };
  } else if (selected.type === 'furniture') {
    const f = state.furniture.find(x => x.id === selected.id);
    body.innerHTML = `
      <div class="prop-group"><div class="prop-label">Ширина (см)</div><input type="number" id="p-f-w" class="prop-input" value="${f.w}"></div>
      <div class="prop-group"><div class="prop-label">Глубина (см)</div><input type="number" id="p-f-d" class="prop-input" value="${f.d}"></div>
      <div class="prop-group"><div class="prop-label">Высота (см)</div><input type="number" id="p-f-h" class="prop-input" value="${f.height}"></div>
      <div class="prop-group"><div class="prop-label">От пола (см)</div><input type="number" id="p-f-elev" class="prop-input" value="${f.elevation || 0}"></div>
      <div class="prop-group"><div class="prop-label">Поворот (град)</div><input type="number" id="p-f-rot" class="prop-input" value="${Math.round(f.rotation * 180 / Math.PI)}"></div>
    `;
    document.getElementById('p-f-w').oninput = (e) => { f.w = parseInt(e.target.value); render(); };
    document.getElementById('p-f-d').oninput = (e) => { f.d = parseInt(e.target.value); render(); };
    document.getElementById('p-f-h').oninput = (e) => { f.height = parseInt(e.target.value); render(); };
    document.getElementById('p-f-elev').oninput = (e) => { f.elevation = parseInt(e.target.value); render(); };
    document.getElementById('p-f-rot').oninput = (e) => { f.rotation = parseFloat(e.target.value) * Math.PI / 180; render(); };
  } else if (selected.type === 'room') {
    const r = selected.room;
    body.innerHTML = `
      <div class="prop-group"><div class="prop-label">Площадь</div><input type="text" class="prop-input" value="${r.areaM2.toFixed(2)} м²" readonly></div>
    `;
  }
}

document.addEventListener('DOMContentLoaded', init);
