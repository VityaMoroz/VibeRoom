let currentUser = null;
try { currentUser = JSON.parse(localStorage.getItem('fp_currentUser')); } catch(e) {}
if (!currentUser) { currentUser = { id: 'u_guest', name: 'Гость' }; }

let projectId = new URLSearchParams(window.location.search).get('id');
if (!projectId) {
    projectId = 'proj_' + Date.now();
    window.history.replaceState(null, '', `app.html?id=${projectId}`);
}

let state = { name: 'Новый проект', walls: [], doors: [], windows: [], furniture: [], wallHeight: 250 };
let libraryData = { categories: [] };
let view = { mode: '2d', panX: 80, panY: 80, zoom: 1 };
let tool = 'select';
let selected = null;
let showDims = true;
let defaultWallThk = 15;
let wallChain = null;
let dragMode = null, dragState = null;
let history = { stack: [], index: -1, limit: 50 };
const GRID = 20, SNAP_PX = 15, VERTEX_TOL = 10;

// Three.js объекты
const three = { 
    scene: null, camera: null, renderer: null, controls: null, 
    group: null, clipPlane: null, isCutaway: true,
    animatedDoors: [] // Массив для анимации
};
let raycaster, mouse3D;

document.addEventListener('DOMContentLoaded', () => {
    setupUI();
    resizeCanvas();
    initApp();
});

async function initApp() {
    try { 
        const res = await fetch('data/library.json'); 
        if (res.ok) libraryData = await res.json(); 
    } catch (e) { console.warn('Библиотека не загружена'); }
    
    try {
        const userLib = JSON.parse(localStorage.getItem('fp_lib_' + currentUser.id) || '{"categories":[]}');
        if (userLib.categories.length > 0) {
            userLib.categories.forEach(uc => {
                const existing = libraryData.categories.find(c => c.id === uc.id);
                if (existing) existing.subcategories.push(...uc.subcategories);
                else libraryData.categories.push(uc);
            });
        }
    } catch(e) {}

    loadProject();
    renderLibrary();
    render();
    setInterval(saveProject, 3000);
}

function loadProject() {
    try {
        const saved = localStorage.getItem('fp_proj_' + projectId);
        if (saved) {
            state = JSON.parse(saved);
        } else {
            const projects = JSON.parse(localStorage.getItem('fp_projects_' + currentUser.id) || '[]');
            const p = projects.find(x => x.id === projectId);
            if(p) state.name = p.name;
        }
        document.getElementById('project-name').value = state.name || 'Проект';
        document.getElementById('wall-height').value = state.wallHeight || 250;
        history.stack = [JSON.stringify(state)]; 
        history.index = 0;
        updateHistoryUI();
    } catch (e) { console.error('Ошибка загрузки проекта', e); }
}

function saveProject() {
    try {
        state.name = document.getElementById('project-name').value;
        localStorage.setItem('fp_proj_' + projectId, JSON.stringify(state));
        let projects = JSON.parse(localStorage.getItem('fp_projects_' + currentUser.id) || '[]');
        projects = projects.map(p => p.id === projectId ? { ...p, name: state.name, lastModified: Date.now() } : p);
        if (!projects.find(p => p.id === projectId)) {
            projects.push({ id: projectId, name: state.name, lastModified: Date.now() });
        }
        localStorage.setItem('fp_projects_' + currentUser.id, JSON.stringify(projects));
    } catch(e) {}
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
    const u = document.getElementById('btn-undo'), r = document.getElementById('btn-redo');
    if(u) u.disabled = history.index <= 0;
    if(r) r.disabled = history.index >= history.stack.length - 1;
}

function setupUI() {
    document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
        btn.onclick = () => {
            document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            tool = btn.dataset.tool; wallChain = null; render();
        };
    });

    const bind = (id, event, fn) => { const el = document.getElementById(id); if (el) el[event] = fn; };

    bind('btn-undo', 'onclick', undo);
    bind('btn-redo', 'onclick', redo);
    bind('btn-delete', 'onclick', () => {
        if (!selected) return;
        const id = selected.id;
        state.walls = state.walls.filter(w => w.id !== id); state.doors = state.doors.filter(d => d.id !== id);
        state.windows = state.windows.filter(w => w.id !== id); state.furniture = state.furniture.filter(f => f.id !== id);
        selected = null; commit(); refreshProperties(); render();
    });

    bind('btn-2d', 'onclick', () => switchMode('2d'));
    bind('btn-3d', 'onclick', () => switchMode('3d'));
    bind('btn-cutaway', 'onclick', (e) => { three.isCutaway = !three.isCutaway; e.target.classList.toggle('active', three.isCutaway); if(three.scene) update3DScene(); });
    bind('wall-height', 'oninput', (e) => { state.wallHeight = parseInt(e.target.value) || 250; render(); if (view.mode==='3d') update3DScene(); });
    bind('wall-thickness', 'oninput', (e) => { defaultWallThk = parseInt(e.target.value) || 15; });
    bind('toggle-dims', 'onchange', (e) => { showDims = e.target.checked; render(); });
    bind('btn-back', 'onclick', () => { saveProject(); window.location.href = 'index.html'; });
    bind('btn-save', 'onclick', () => { saveProject(); alert('Проект сохранен!'); });

    bind('btn-add-item', 'onclick', () => { const m = document.getElementById('modal-lib'); if(m) m.classList.add('active'); });
    bind('btn-save-item', 'onclick', () => {
        const item = { id: 'i_'+Date.now(), name: document.getElementById('item-name').value, w: parseInt(document.getElementById('item-w').value) || 50, d: parseInt(document.getElementById('item-d').value) || 50, height: parseInt(document.getElementById('item-h').value) || 50, elevation: parseInt(document.getElementById('item-elev').value) || 0, color: document.getElementById('item-color').value };
        let userLib = JSON.parse(localStorage.getItem('fp_lib_' + currentUser.id) || '{"categories":[]}');
        let cat = userLib.categories.find(c => c.id === 'custom');
        if (!cat) { cat = { id: 'custom', name: 'Свои предметы', subcategories: [{ id: 'my', name: 'Мои предметы', items: [] }] }; userLib.categories.push(cat); }
        cat.subcategories[0].items.push(item);
        localStorage.setItem('fp_lib_' + currentUser.id, JSON.stringify(userLib));
        if(!libraryData.categories.find(c => c.id === 'custom')) libraryData.categories.push(cat);
        else libraryData.categories.find(c => c.id === 'custom').subcategories[0].items.push(item);
        renderLibrary(); document.getElementById('modal-lib').classList.remove('active');
    });

    bind('file-import', 'onchange', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
            try {
                state = JSON.parse(ev.target.result);
                document.getElementById('project-name').value = state.name || 'Загруженный проект';
                document.getElementById('wall-height').value = state.wallHeight || 250;
                commit(); render(); refreshProperties();
                alert('Проект успешно загружен!');
            } catch (err) { alert('Ошибка чтения файла'); }
            e.target.value = '';
        };
        reader.readAsText(file);
    });

    bind('btn-export', 'onclick', () => {
        const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = (state.name || 'project') + '.json';
        a.click();
        URL.revokeObjectURL(a.href);
    });

    window.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (wallChain) { wallChain = null; render(); }
        else if (selected) { selected = null; refreshProperties(); render(); }
    });
}

function switchMode(mode) {
    view.mode = mode;
    const b2d = document.getElementById('btn-2d'), b3d = document.getElementById('btn-3d');
    if(b2d) b2d.classList.toggle('active', mode === '2d');
    if(b3d) b3d.classList.toggle('active', mode === '3d');
    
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

function renderLibrary() {
    const container = document.getElementById('library-container');
    if(!container) return; container.innerHTML = '';
    if (!libraryData || !libraryData.categories) return;

    libraryData.categories.forEach(cat => {
        const catDiv = document.createElement('div'); catDiv.className = 'lib-cat';
        const title = document.createElement('div'); title.className = 'lib-cat-title';
        title.innerHTML = `<span>${cat.name}</span><span>▶</span>`;
        const content = document.createElement('div'); content.className = 'lib-cat-content collapsed';
        
        title.onclick = () => {
            const isCol = content.classList.contains('collapsed');
            content.classList.toggle('collapsed', !isCol);
            title.querySelector('span:last-child').textContent = isCol ? '▼' : '▶';
        };
        
        cat.subcategories.forEach(sub => {
            const subDiv = document.createElement('div'); subDiv.className = 'lib-sub';
            const subTitle = document.createElement('div'); subTitle.className = 'lib-sub-title';
            subTitle.innerHTML = `<span>${sub.name}</span><span>▶</span>`;
            const subContent = document.createElement('div'); subContent.className = 'lib-sub-content collapsed';
            
            subTitle.onclick = (e) => {
                e.stopPropagation();
                const isCol = subContent.classList.contains('collapsed');
                subContent.classList.toggle('collapsed', !isCol);
                subTitle.querySelector('span:last-child').textContent = isCol ? '▼' : '▶';
            };
            
            sub.items.forEach(item => {
                const btn = document.createElement('button'); btn.className = 'lib-item';
                btn.innerHTML = `<span class="dot" style="background:${item.color}"></span>${item.name}`;
                btn.onclick = () => {
                    document.querySelectorAll('.lib-item').forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                    tool = { type: 'furniture', data: item };
                };
                subContent.appendChild(btn);
            });
            subDiv.appendChild(subTitle); subDiv.appendChild(subContent); content.appendChild(subDiv);
        });
        catDiv.appendChild(title); catDiv.appendChild(content); container.appendChild(catDiv);
    });
}

const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
function resizeCanvas() { const dpr = window.devicePixelRatio || 1; canvas.width = canvas.parentElement.clientWidth * dpr; canvas.height = canvas.parentElement.clientHeight * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
window.addEventListener('resize', () => { resizeCanvas(); if (three.renderer) { const c = document.getElementById('canvas-3d-container'); three.camera.aspect = c.clientWidth / c.clientHeight; three.camera.updateProjectionMatrix(); three.renderer.setSize(c.clientWidth, c.clientHeight); } });

const snapGrid = v => Math.round(v / GRID) * GRID;
const screenToWorld = (sx, sy) => ({ x: (sx - view.panX) / view.zoom, y: (sy - view.panY) / view.zoom });
function distToSegment(px, py, x1, y1, x2, y2) { const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy; if (l2 === 0) return Math.hypot(px - x1, py - y1); let t = ((px - x1) * dx + (py - y1) * dy) / l2; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)); }
function findSnapTarget(wx, wy) { const tol = SNAP_PX / view.zoom; let best = null, bestDist = tol; for (const w of state.walls) { for (const p of [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }]) { const d = Math.hypot(wx - p.x, wy - p.y); if (d < bestDist) { bestDist = d; best = { x: p.x, y: p.y, isVertex: true }; } } } if (!best) best = { x: snapGrid(wx), y: snapGrid(wy), isVertex: false }; return best; }
function computeWallEnd(start, cursor) { if (cursor.isVertex) return { x: cursor.x, y: cursor.y, isSnapped: true }; const dx = cursor.x - start.x, dy = cursor.y - start.y; const len = Math.hypot(dx, dy); if (len < 3) return { x: snapGrid(cursor.x), y: snapGrid(cursor.y), isSnapped: false }; let ang = Math.atan2(dy, dx); const snappedLen = Math.max(5, Math.round(len / 5) * 5); return { x: Math.round(start.x + Math.cos(ang) * snappedLen), y: Math.round(start.y + Math.sin(ang) * snappedLen), isSnapped: false }; }

function drawDimSegment(p1, p2, meters, color, perpDir) {
    const s1 = { x: p1.x * view.zoom + view.panX, y: p1.y * view.zoom + view.panY };
    const s2 = { x: p2.x * view.zoom + view.panX, y: p2.y * view.zoom + view.panY };
    ctx.strokeStyle = color; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(s1.x, s1.y); ctx.lineTo(s2.x, s2.y); ctx.stroke();
    const dx = s2.x - s1.x, dy = s2.y - s1.y, dlen = Math.hypot(dx, dy);
    if (dlen > 1) {
        const nx = -dy / dlen * 3, ny = dx / dlen * 3;
        ctx.beginPath(); ctx.moveTo(s1.x - nx, s1.y - ny); ctx.lineTo(s1.x + nx, s1.y + ny);
        ctx.moveTo(s2.x - nx, s2.y - ny); ctx.lineTo(s2.x + nx, s2.y + ny); ctx.stroke();
    }
    if (meters < 0.05) return;
    const mx = (s1.x + s2.x) / 2, my = (s1.y + s2.y) / 2;
    let angle = Math.atan2(dy, dx);
    if (angle > Math.PI / 2) angle -= Math.PI; if (angle < -Math.PI / 2) angle += Math.PI;
    ctx.save(); ctx.translate(mx, my); ctx.rotate(angle);
    const text = meters.toFixed(2) + ' м';
    ctx.font = '600 10px system-ui, sans-serif';
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = '#fff'; ctx.beginPath(); if(ctx.roundRect) ctx.roundRect(-tw / 2 - 5, -8, tw + 10, 16, 3); else ctx.rect(-tw / 2 - 5, -8, tw + 10, 16); ctx.fill();
    ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, 0, 0); ctx.restore();
}

function render() {
    if (view.mode === '3d') return;
    const W = canvas.clientWidth, H = canvas.clientHeight;
    ctx.clearRect(0, 0, W, H); ctx.fillStyle = '#f8f9fa'; ctx.fillRect(0, 0, W, H);
    const minor = GRID * view.zoom;
    if (minor >= 4) { const sx = ((view.panX % minor) + minor) % minor, sy = ((view.panY % minor) + minor) % minor; ctx.strokeStyle = '#e9ecef'; ctx.lineWidth = 1; ctx.beginPath(); for (let x = sx; x < W; x += minor) { ctx.moveTo(Math.round(x) + .5, 0); ctx.lineTo(Math.round(x) + .5, H); } for (let y = sy; y < H; y += minor) { ctx.moveTo(0, Math.round(y) + .5); ctx.lineTo(W, Math.round(y) + .5); } ctx.stroke(); }

    // Стены
    state.walls.forEach(w => {
        const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1); if (len < 1) return;
        const isSel = selected && selected.type === 'wall' && selected.id === w.id;
        const openings = []; state.doors.forEach(d => { if(d.wallId === w.id) openings.push(d); }); state.windows.forEach(v => { if(v.wallId === w.id) openings.push(v); }); openings.sort((a, b) => a.distFromStart - b.distFromStart);
        const ux = (w.x2 - w.x1) / len, uy = (w.y2 - w.y1) / len;
        const segs = []; let cursor = 0; openings.forEach(op => { const a = op.distFromStart - op.width / 2, b = op.distFromStart + op.width / 2; if (a > cursor) segs.push([cursor, Math.max(cursor, a)]); cursor = Math.max(cursor, b); }); if (cursor < len) segs.push([cursor, len]);
        ctx.strokeStyle = isSel ? '#4dabf7' : '#495057'; ctx.lineWidth = w.thickness * view.zoom;
        segs.forEach(seg => { ctx.beginPath(); ctx.moveTo((w.x1 + ux * seg[0]) * view.zoom + view.panX, (w.y1 + uy * seg[0]) * view.zoom + view.panY); ctx.lineTo((w.x1 + ux * seg[1]) * view.zoom + view.panX, (w.y1 + uy * seg[1]) * view.zoom + view.panY); ctx.stroke(); });
    });

    // Двери (Исправленная 2D логика)
    state.doors.forEach(d => {
        const w = state.walls.find(x => x.id === d.wallId); if(!w) return;
        const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
        const ux = (w.x2 - w.x1) / len, uy = (w.y2 - w.y1) / len;
        
        // 1. Находим координату петли (H) и закрытого косяка (C)
        const hSign = d.hingeAtStart ? -1 : 1;
        const hingeDist = d.distFromStart + hSign * (d.width / 2);
        const hx = w.x1 + ux * hingeDist;
        const hy = w.y1 + uy * hingeDist;
        
        const closedDist = d.distFromStart - hSign * (d.width / 2);
        const cx = w.x1 + ux * closedDist;
        const cy = w.y1 + uy * closedDist;

        // 2. Вектор от петли к закрытому положению
        const vx = cx - hx;
        const vy = cy - hy;
        
        // 3. Угол этого вектора
        const baseAngle = Math.atan2(vy, vx);
        
        // 4. Угол открытия (в зависимости от swingLeft)
        const openAngle = baseAngle + (d.swingLeft ? -Math.PI/2 : Math.PI/2);

        ctx.save();
        ctx.translate(hx * view.zoom + view.panX, hy * view.zoom + view.panY);
        
        // Полотно двери
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(openAngle) * d.width * view.zoom, Math.sin(openAngle) * d.width * view.zoom);
        ctx.strokeStyle = '#495057'; ctx.lineWidth = 2.5; ctx.stroke();

        // Дуга (от закрытого к открытому)
        ctx.beginPath();
        ctx.arc(0, 0, d.width * view.zoom, baseAngle, openAngle, d.swingLeft);
        ctx.strokeStyle = 'rgba(73,80,87,0.4)'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]); ctx.stroke();
        ctx.restore();
    });

    // Окна
    state.windows.forEach(v => {
        const w = state.walls.find(x => x.id === v.wallId); if(!w) return;
        const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
        const ux = (w.x2 - w.x1) / len, uy = (w.y2 - w.y1) / len;
        const px = w.x1 + ux * v.distFromStart, py = w.y1 + uy * v.distFromStart;
        ctx.save(); ctx.translate(px * view.zoom + view.panX, py * view.zoom + view.panY); ctx.rotate(Math.atan2(uy, ux));
        ctx.strokeStyle = '#4dabf7'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-v.width * view.zoom / 2, 0); ctx.lineTo(v.width * view.zoom / 2, 0); ctx.stroke(); ctx.restore();
    });

    // Мебель
    state.furniture.forEach(f => {
        ctx.save(); ctx.translate(f.x * view.zoom + view.panX, f.y * view.zoom + view.panY); ctx.rotate(f.rotation); ctx.scale(view.zoom, view.zoom);
        ctx.fillStyle = f.color || '#adb5bd'; ctx.strokeStyle = '#343a40'; ctx.lineWidth = 1 / view.zoom;
        ctx.fillRect(-f.w / 2, -f.d / 2, f.w, f.d); ctx.strokeRect(-f.w / 2, -f.d / 2, f.w, f.d);
        ctx.restore();
    });

    // Размеры
    if (showDims) {
        state.walls.forEach(w => {
            const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
            if (len < 20) return;
            const ang = Math.atan2(w.y2 - w.y1, w.x2 - w.x1);
            const perp = { x: Math.sin(ang), y: -Math.cos(ang) };
            const offset = w.thickness / 2 + 10;
            const p1 = { x: w.x1 + perp.x * offset, y: w.y1 + perp.y * offset };
            const p2 = { x: w.x2 + perp.x * offset, y: w.y2 + perp.y * offset };
            drawDimSegment(p1, p2, len / 100, selected && selected.type === 'wall' && selected.id === w.id ? '#4dabf7' : '#adb5bd');
        });
        if (selected && selected.type === 'furniture') {
            const f = state.furniture.find(x => x.id === selected.id);
            if (f) {
                const cx = f.x * view.zoom + view.panX, cy = f.y * view.zoom + view.panY;
                const hw = (f.w / 2) * view.zoom, hd = (f.d / 2) * view.zoom;
                ctx.save(); ctx.translate(cx, cy); ctx.rotate(f.rotation);
                ctx.fillStyle = '#4dabf7'; ctx.font = '10px sans-serif'; ctx.textAlign = 'center';
                ctx.fillText(f.w + ' см', 0, -hd - 15);
                ctx.fillText(f.d + ' см', hw + 15, 0); 
                ctx.restore();
            }
        }
    }

    if (wallChain) {
        const s = wallChain.lastPoint;
        const e = wallChain.draftEnd;
        if (e) {
            ctx.strokeStyle = 'rgba(77,171,247,0.8)'; ctx.lineWidth = 15 * view.zoom; ctx.setLineDash([8, 6]);
            ctx.beginPath(); ctx.moveTo(s.x * view.zoom + view.panX, s.y * view.zoom + view.panY); ctx.lineTo(e.x * view.zoom + view.panX, e.y * view.zoom + view.panY); ctx.stroke(); ctx.setLineDash([]);
            if (e.isSnapped) { ctx.beginPath(); ctx.arc(e.x * view.zoom + view.panX, e.y * view.zoom + view.panY, 6, 0, Math.PI * 2); ctx.fillStyle = '#40c057'; ctx.fill(); }
        }
    }
    const sb = document.getElementById('status-bar'); if(sb) sb.innerHTML = `<b>${typeof tool === 'object' ? 'Мебель' : tool}</b>`;
}

const mouse = { sx: 0, sy: 0, wx: 0, wy: 0 };
let panning = false, panStart = null;

canvas.addEventListener('mousedown', e => {
    const rect = canvas.getBoundingClientRect(); const sx = e.clientX - rect.left, sy = e.clientY - rect.top; const w = screenToWorld(sx, sy);
    if (e.button === 2 || e.button === 1) { panning = true; panStart = { sx: e.clientX, sy: e.clientY, panX: view.panX, panY: view.panY }; return; }
    if (e.button !== 0) return;

    if (tool === 'select') {
        let hit = null;
        for (let i = state.furniture.length - 1; i >= 0; i--) {
            const f = state.furniture[i]; const dx = w.x - f.x, dy = w.y - f.y; const c = Math.cos(-f.rotation), s = Math.sin(-f.rotation); const lx = dx * c - dy * s, ly = dx * s + dy * c;
            if (Math.abs(lx) <= f.w / 2 && Math.abs(ly) <= f.d / 2) { hit = { type: 'furniture', id: f.id }; dragMode = 'furniture'; dragState = { furniture: f, startW: { x: w.x, y: w.y }, startPos: { x: f.x, y: f.y } }; break; }
        }
        if(!hit) {
            for (let i = state.walls.length - 1; i >= 0; i--) {
                const wl = state.walls[i]; if (distToSegment(w.x, w.y, wl.x1, wl.y1, wl.x2, wl.y2) < wl.thickness / 2 + 3) { hit = { type: 'wall', id: wl.id }; dragMode = 'wall'; dragState = { wall: wl, startWall: { x1: wl.x1, y1: wl.y1, x2: wl.x2, y2: wl.y2 }, startW: { x: w.x, y: w.y } }; break; }
            }
        }
        if (!hit) {
            for (const d of state.doors) {
                const wl = state.walls.find(x => x.id === d.wallId); if(!wl) continue;
                const len = Math.hypot(wl.x2 - wl.x1, wl.y2 - wl.y1);
                const ux = (wl.x2 - wl.x1) / len, uy = (wl.y2 - wl.y1) / len;
                const px = wl.x1 + ux * d.distFromStart, py = wl.y1 + uy * d.distFromStart;
                if (Math.hypot(w.x - px, w.y - py) < d.width / 2 + 4) { hit = { type: 'door', id: d.id }; break; }
            }
        }
        if (!hit) {
            for (const v of state.windows) {
                const wl = state.walls.find(x => x.id === v.wallId); if(!wl) continue;
                const len = Math.hypot(wl.x2 - wl.x1, wl.y2 - wl.y1);
                const ux = (wl.x2 - wl.x1) / len, uy = (wl.y2 - wl.y1) / len;
                const px = wl.x1 + ux * v.distFromStart, py = wl.y1 + uy * v.distFromStart;
                if (Math.hypot(w.x - px, w.y - py) < v.width / 2 + 4) { hit = { type: 'window', id: v.id }; break; }
            }
        }
        selected = hit;
        refreshProperties(); render(); return;
    }

    if (tool === 'wall') {
        const snapped = findSnapTarget(w.x, w.y);
        if (!wallChain) { wallChain = { lastPoint: { x: snapped.x, y: snapped.y }, draftEnd: null }; }
        else {
            const end = computeWallEnd(wallChain.lastPoint, snapped);
            if (Math.hypot(end.x - wallChain.lastPoint.x, end.y - wallChain.lastPoint.y) > 5) { state.walls.push({ id: Date.now(), x1: wallChain.lastPoint.x, y1: wallChain.lastPoint.y, x2: end.x, y2: end.y, thickness: defaultWallThk }); commit(); }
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
                if (tool === 'door') state.doors.push({ id: Date.now(), wallId: wl.id, distFromStart, width, height: 210, hingeAtStart: true, swingLeft: true, open3D: false });
                else state.windows.push({ id: Date.now(), wallId: wl.id, distFromStart, width, height: 140, sillHeight: 80 });
                tool = 'select'; document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active')); document.querySelector('[data-tool="select"]').classList.add('active');
                commit(); render();
            }
        }
        return;
    }

    if (typeof tool === 'object') {
        state.furniture.push({ id: Date.now(), type: tool.data.id, x: snapGrid(w.x), y: snapGrid(w.y), rotation: 0, w: tool.data.w, d: tool.data.d, height: tool.data.height, elevation: tool.data.elevation, color: tool.data.color });
        tool = 'select'; document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active')); document.querySelector('[data-tool="select"]').classList.add('active');
        commit(); render();
    }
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

// SVG-иконки для свойств
function swingSvg(d, isStart, isLeft) {
    const active = (d.hingeAtStart === isStart && d.swingLeft === isLeft);
    const cls = active ? 'swing-btn active' : 'swing-btn';
    
    let hingeX, hingeY, openX, openY, arcPath;
    if (isStart && isLeft) { hingeX = 10; hingeY = 20; openX = 10; openY = 5; arcPath = "M 25 20 A 15 15 0 0 1 10 5"; }
    else if (isStart && !isLeft) { hingeX = 10; hingeY = 20; openX = 10; openY = 35; arcPath = "M 25 20 A 15 15 0 0 0 10 35"; }
    else if (!isStart && isLeft) { hingeX = 30; hingeY = 20; openX = 30; openY = 5; arcPath = "M 15 20 A 15 15 0 0 0 30 5"; }
    else { hingeX = 30; hingeY = 20; openX = 30; openY = 35; arcPath = "M 15 20 A 15 15 0 0 1 30 35"; }

    return `<div class="${cls}" data-hinge="${isStart}" data-swing="${isLeft}">
        <svg viewBox="0 0 40 40" width="50" height="50">
            <line x1="5" y1="20" x2="35" y2="20" stroke="#e9ecef" stroke-width="4" stroke-linecap="round"/>
            <circle cx="${hingeX}" cy="${hingeY}" r="2.5" fill="#adb5bd"/>
            <line x1="${hingeX}" y1="${hingeY}" x2="${isStart ? 25 : 15}" y2="20" stroke="#dee2e6" stroke-width="2" stroke-dasharray="2 2"/>
            <line x1="${hingeX}" y1="${hingeY}" x2="${openX}" y2="${openY}" stroke="#4dabf7" stroke-width="2" stroke-linecap="round"/>
            <path d="${arcPath}" fill="none" stroke="#4dabf7" stroke-width="1.5" stroke-dasharray="3 2"/>
        </svg>
    </div>`;
}

function refreshProperties() {
    const body = document.getElementById('props-body'); body.innerHTML = ''; 
    if (!selected) { body.innerHTML = '<p class="empty-state">Выберите объект</p>'; return; }
    
    if (selected.type === 'wall') { 
        const w = state.walls.find(x => x.id === selected.id); 
        const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
        body.innerHTML = `
            <div class="prop-group"><div class="prop-label">Длина (м)</div><input type="number" id="p-w-len" class="prop-input" value="${(len / 100).toFixed(2)}"></div>
            <div class="prop-group"><div class="prop-label">Толщина (см)</div><input type="number" id="p-w-thk" class="prop-input" value="${w.thickness}"></div>
        `; 
        document.getElementById('p-w-thk').oninput = (e) => { w.thickness = parseInt(e.target.value); render(); }; 
        document.getElementById('p-w-len').oninput = (e) => {
            const newLen = parseFloat(e.target.value);
            if (isNaN(newLen) || newLen <= 0) return;
            const dx = w.x2 - w.x1, dy = w.y2 - w.y1; const cur = Math.hypot(dx, dy);
            const ux = dx / cur, uy = dy / cur;
            w.x2 = w.x1 + ux * (newLen * 100); w.y2 = w.y1 + uy * (newLen * 100);
            render();
        };
    }
    else if (selected.type === 'furniture') { 
        const f = state.furniture.find(x => x.id === selected.id); 
        body.innerHTML = `
            <div class="prop-group"><div class="prop-label">Ширина (см)</div><input type="number" id="p-f-w" class="prop-input" value="${f.w}"></div>
            <div class="prop-group"><div class="prop-label">Глубина (см)</div><input type="number" id="p-f-d" class="prop-input" value="${f.d}"></div>
        `; 
        document.getElementById('p-f-w').oninput = (e) => { f.w = parseInt(e.target.value); render(); }; 
        document.getElementById('p-f-d').oninput = (e) => { f.d = parseInt(e.target.value); render(); }; 
    }
    else if (selected.type === 'door') { 
        const d = state.doors.find(x => x.id === selected.id); 
        body.innerHTML = `
            <div class="prop-group"><div class="prop-label">Ширина (см)</div><input type="number" id="p-d-w" class="prop-input" value="${d.width}"></div>
            <div class="prop-group">
                <div class="prop-label">Направление открывания</div>
                <div class="swing-grid">
                    ${swingSvg(d, true, true)}
                    ${swingSvg(d, true, false)}
                    ${swingSvg(d, false, true)}
                    ${swingSvg(d, false, false)}
                </div>
            </div>
        `; 
        document.getElementById('p-d-w').oninput = (e) => { d.width = parseInt(e.target.value); render(); }; 
        
        body.querySelectorAll('.swing-btn').forEach(btn => {
            btn.onclick = () => {
                d.hingeAtStart = btn.dataset.hinge === 'true';
                d.swingLeft = btn.dataset.swing === 'true';
                refreshProperties(); render(); if(view.mode==='3d') update3DScene();
            };
        });
    }
    else if (selected.type === 'window') { 
        const v = state.windows.find(x => x.id === selected.id); 
        body.innerHTML = `<div class="prop-group"><div class="prop-label">Ширина (см)</div><input type="number" id="p-win-w" class="prop-input" value="${v.width}"></div>`; 
        document.getElementById('p-win-w').oninput = (e) => { v.width = parseInt(e.target.value); render(); }; 
    }
}

// ==========================================
// 3D ЛОГИКА С АНИМАЦИЕЙ
// ==========================================
function initThreeJS() {
    if (three.scene) return; 
    const container = document.getElementById('canvas-3d-container');
    three.scene = new THREE.Scene(); three.scene.background = new THREE.Color(0xd4d9df);
    three.camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 10, 10000);
    three.renderer = new THREE.WebGLRenderer({ antialias: true }); 
    three.renderer.setSize(container.clientWidth, container.clientHeight); 
    three.renderer.setPixelRatio(window.devicePixelRatio);
    three.renderer.shadowMap.enabled = true; 
    three.renderer.localClippingEnabled = true; 
    container.appendChild(three.renderer.domElement);
    
    three.controls = new THREE.OrbitControls(three.camera, three.renderer.domElement); 
    three.controls.enableDamping = true; 
    three.controls.maxPolarAngle = Math.PI / 2 - 0.05;
    
    const ambient = new THREE.AmbientLight(0xffffff, 0.6); three.scene.add(ambient);
    const dir = new THREE.DirectionalLight(0xffffff, 0.8); 
    dir.position.set(500, 1000, 500); 
    dir.castShadow = true; 
    dir.shadow.camera.left = -2000; dir.shadow.camera.right = 2000;
    dir.shadow.camera.top = 2000; dir.shadow.camera.bottom = -2000; 
    three.scene.add(dir);
    
    three.group = new THREE.Group(); 
    three.scene.add(three.group); 
    three.clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 120);
    
    raycaster = new THREE.Raycaster();
    mouse3D = new THREE.Vector2();
    
    three.renderer.domElement.addEventListener('click', (e) => {
        const rect = three.renderer.domElement.getBoundingClientRect();
        mouse3D.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        mouse3D.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

        raycaster.setFromCamera(mouse3D, three.camera);
        const intersects = raycaster.intersectObjects(three.group.children, true);

        for (let i = 0; i < intersects.length; i++) {
            let obj = intersects[i].object;
            // Поднимаемся по иерархии, чтобы найти дверь
            while (obj.parent && obj.parent !== three.group) {
                if (obj.userData && obj.userData.isDoor) break;
                obj = obj.parent;
            }
            if (obj.userData && obj.userData.isDoor) {
                const doorId = obj.userData.doorId;
                const door = state.doors.find(d => d.id === doorId);
                if (door) {
                    door.open3D = !door.open3D;
                    // Меняем цель анимации
                    const animData = three.animatedDoors.find(ad => ad.id === doorId);
                    if(animData) animData.target = door.open3D ? animData.openAngle : animData.baseAngle;
                }
                break;
            }
        }
    });

    function animate() { 
        requestAnimationFrame(animate); 
        
        // Анимация дверей
        three.animatedDoors.forEach(ad => {
            if (ad.pivot) {
                const diff = ad.target - ad.pivot.rotation.y;
                if (Math.abs(diff) > 0.001) {
                    ad.pivot.rotation.y += diff * 0.15; // Плавное замедление
                } else {
                    ad.pivot.rotation.y = ad.target;
                }
            }
        });

        three.controls.update(); 
        three.renderer.render(three.scene, three.camera); 
    } 
    animate();
}

function update3DScene() {
    if (!three.scene) return;
    three.animatedDoors = []; // Сбрасываем анимации
    while(three.group.children.length > 0) { const c = three.group.children.pop(); c.traverse(m => { if(m.geometry) m.geometry.dispose(); if(m.material) m.material.dispose(); }); }
    
    const floorCanvas = document.createElement('canvas'); floorCanvas.width = 256; floorCanvas.height = 256;
    const fctx = floorCanvas.getContext('2d'); fctx.fillStyle = '#e9ecef'; fctx.fillRect(0, 0, 256, 256); fctx.strokeStyle = '#ced4da'; fctx.lineWidth = 2;
    for(let i=0; i<=256; i+=64) { fctx.beginPath(); fctx.moveTo(i,0); fctx.lineTo(i,256); fctx.stroke(); for(let j=(i/64)%2===0?0:64; j<=256; j+=128) { fctx.beginPath(); fctx.moveTo(i,j); fctx.lineTo(i+64,j); fctx.stroke(); } }
    const tex = new THREE.CanvasTexture(floorCanvas); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(4,4);

    // Стены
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
            if (!activeOp) boxes.push({ z1: 0, z2: state.wallHeight || 250 });
            else if (activeOp.type === 'window') { const sill = activeOp.sillHeight || 80, winH = activeOp.height || 140; if (sill > 0) boxes.push({ z1: 0, z2: sill }); if (sill + winH < (state.wallHeight || 250)) boxes.push({ z1: sill + winH, z2: state.wallHeight || 250 }); }
            else if (activeOp.type === 'door') { const doorH = 210; if (doorH < (state.wallHeight || 250)) boxes.push({ z1: doorH, z2: state.wallHeight || 250 }); }
            
            boxes.forEach(box => {
                const segLen = b - a; const geom = new THREE.BoxGeometry(segLen, box.z2 - box.z1, w.thickness);
                const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: 0xf8f9fa, roughness: 0.9 })); mesh.castShadow = true; mesh.receiveShadow = true;
                mesh.position.set(w.x1 + ux * (a + segLen / 2), box.z1 + (box.z2 - box.z1) / 2, w.y1 + uy * (a + segLen / 2)); mesh.rotation.y = -ang; three.group.add(mesh);
                const edges = new THREE.EdgesGeometry(geom); const line = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0xadb5bd })); line.position.copy(mesh.position); line.rotation.copy(mesh.rotation); three.group.add(line);
            });
        }
    });

    // 3D Двери (с анимацией)
    state.doors.forEach(d => {
        const w = state.walls.find(x => x.id === d.wallId); if (!w) return;
        const ang = Math.atan2(w.y2 - w.y1, w.x2 - w.x1);
        const ux = Math.cos(ang), uy = Math.sin(ang);
        
        const hSign = d.hingeAtStart ? -1 : 1;
        const hingeDist = d.distFromStart + hSign * (d.width / 2);
        const hingeX = w.x1 + ux * hingeDist;
        const hingeY = w.y1 + uy * hingeDist;

        const pivot = new THREE.Group();
        pivot.position.set(hingeX, 0, hingeY);
        three.group.add(pivot);

        const geom = new THREE.BoxGeometry(d.width, 210, 4);
        // Смещаем дверь так, чтобы ее край был в центре пивота
        geom.translate(hSign * -d.width / 2, 105, 0); 

        const mat = new THREE.MeshStandardMaterial({ color: 0x8b5a2b, roughness: 0.7 });
        const mesh = new THREE.Mesh(geom, mat);
        mesh.castShadow = true;
        
        // Привязываем ID
        mesh.userData.isDoor = true;
        mesh.userData.doorId = d.id;
        
        pivot.add(mesh);
        
        const edges = new THREE.EdgesGeometry(geom);
        const line = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0x495057 }));
        line.userData.isDoor = true; line.userData.doorId = d.id;
        pivot.add(line);

        // Вычисляем углы для анимации (ось Y в Three.js инвертирована относительно 2D)
        // Базовый угол (закрыто)
        const baseAngle = -ang + (d.hingeAtStart ? 0 : Math.PI);
        
        // Угол открытия (90 градусов)
        const openAngle = baseAngle + (d.swingLeft ? Math.PI/2 : -Math.PI/2);
        
        // Начальное положение
        const isOpen = d.open3D === true;
        pivot.rotation.y = isOpen ? openAngle : baseAngle;

        three.animatedDoors.push({
            id: d.id,
            pivot: pivot,
            baseAngle: baseAngle,
            openAngle: openAngle,
            target: isOpen ? openAngle : baseAngle
        });
    });

    // Мебель
    state.furniture.forEach(f => {
        const geom = new THREE.BoxGeometry(f.w, f.height || 100, f.d); const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: new THREE.Color(f.color || '#adb5bd'), roughness: 0.6 }));
        mesh.position.set(f.x, (f.elevation || 0) + (f.height || 100) / 2, f.y); mesh.rotation.y = -f.rotation; mesh.castShadow = true; mesh.receiveShadow = true; three.group.add(mesh);
        const edges = new THREE.EdgesGeometry(geom); const line = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0x495057 })); line.position.copy(mesh.position); line.rotation.copy(mesh.rotation); three.group.add(line);
    });

    // Автофокус
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity; 
    state.walls.forEach(w => { minX = Math.min(minX, w.x1, w.x2); maxX = Math.max(maxX, w.x1, w.x2); minY = Math.min(minY, w.y1, w.y2); maxY = Math.max(maxY, w.y1, w.y2); });
    if (minX !== Infinity && three.camera.position.y === 0) { 
        const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2; 
        three.controls.target.set(cx, 0, cy); 
        three.camera.position.set(cx, 800, cy + 800); 
        three.controls.update(); 
    }
}
