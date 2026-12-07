document.addEventListener('DOMContentLoaded', () => {
  const screenAuth = document.getElementById('screen-auth');
  const screenDash = document.getElementById('screen-dashboard');
  const card = document.getElementById('authCard');
  const modalDb = document.getElementById('modal-db');
  const dbList = document.getElementById('db-list');
  
  let currentUser = JSON.parse(localStorage.getItem('fp_currentUser'));

  if (currentUser) {
    showDashboard();
  } else {
    screenAuth.style.display = 'block';
    screenDash.style.display = 'none';
  }

  function setAuthMode(isRegister) {
    card.classList.toggle('active', isRegister);
    card.querySelector('.form-box.login').inert = isRegister;
    card.querySelector('.form-box.register').inert = !isRegister;
  }

  document.getElementById('toRegister').onclick = () => setAuthMode(true);
  document.getElementById('toLogin').onclick = () => setAuthMode(false);

  function loginUser(name, email) {
    let users = JSON.parse(localStorage.getItem('fp_users') || '{}');
    let hash = 0;
    for (let i = 0; i < email.length; i++) hash = ((hash << 5) - hash) + email.charCodeAt(i);
    hash = Math.abs(hash).toString(16);

    if (!users[email]) {
      users[email] = { id: 'u_' + hash, name: name || 'Пользователь', email: email };
      localStorage.setItem('fp_users', JSON.stringify(users));
    }
    currentUser = users[email];
    localStorage.setItem('fp_currentUser', JSON.stringify(currentUser));
    showDashboard();
  }

  document.getElementById('loginForm').onsubmit = (e) => {
    e.preventDefault();
    const login = document.getElementById('loginUsername').value;
    if (!login) return alert('Введите Email');
    loginUser('Пользователь', login);
  };

  document.getElementById('registerForm').onsubmit = (e) => {
    e.preventDefault();
    const name = document.getElementById('regUsername').value || 'Пользователь';
    const email = document.getElementById('regEmail').value;
    if (!email) return alert('Введите Email');
    loginUser(name, email);
  };

  function showDashboard() {
    screenAuth.style.display = 'none';
    screenDash.style.display = 'block';
    document.getElementById('user-name-display').textContent = currentUser.name;
    renderProjects();
  }

  function renderProjects() {
    const grid = document.getElementById('projects-grid');
    grid.innerHTML = '';
    let projects = JSON.parse(localStorage.getItem('fp_projects_' + currentUser.id) || '[]');
    
    if (projects.length === 0) {
      grid.innerHTML = '<p style="color: var(--muted); font-size: 16px; grid-column: 1/-1;">У вас пока нет проектов. Создайте первый!</p>';
      return;
    }

    projects.sort((a, b) => b.lastModified - a.lastModified).forEach(p => {
      const card = document.createElement('div');
      card.style.cssText = 'background: white; border: 1px solid var(--border-app); border-radius: 12px; padding: 24px; cursor: pointer; transition: 0.2s; position: relative; box-shadow: 0 4px 12px rgba(0,0,0,0.05);';
      card.onmouseover = () => card.style.borderColor = 'var(--primary-app)';
      card.onmouseout = () => card.style.borderColor = 'var(--border-app)';
      
      card.innerHTML = `
        <div style="font-size: 32px; margin-bottom: 10px;">🏠</div>
        <h3 style="margin-bottom: 8px; font-size: 18px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${p.name}</h3>
        <p style="color: var(--muted); font-size: 12px;">${new Date(p.lastModified).toLocaleDateString()}</p>
        <button class="delete-btn" style="position: absolute; top: 16px; right: 16px; background: none; border: none; cursor: pointer; font-size: 16px; color: #fa5252;">✕</button>
      `;
      
      card.onclick = (e) => {
        if (e.target.closest('.delete-btn')) return;
        window.location.href = `app.html?id=${p.id}`;
      };

      card.querySelector('.delete-btn').onclick = (e) => {
        e.stopPropagation();
        if (confirm('Удалить проект?')) {
          projects = projects.filter(x => x.id !== p.id);
          localStorage.setItem('fp_projects_' + currentUser.id, JSON.stringify(projects));
          localStorage.removeItem('fp_proj_' + p.id);
          renderProjects();
        }
      };
      grid.appendChild(card);
    });
  }

  document.getElementById('btn-create-project').onclick = () => {
    const newId = 'proj_' + Date.now();
    let projects = JSON.parse(localStorage.getItem('fp_projects_' + currentUser.id) || '[]');
    projects.push({ id: newId, name: 'Проект ' + (projects.length + 1), lastModified: Date.now() });
    localStorage.setItem('fp_projects_' + currentUser.id, JSON.stringify(projects));
    window.location.href = `app.html?id=${newId}`;
  };

  // БАЗА ПРОЕКТОВ
  document.getElementById('btn-open-db').onclick = () => {
    modalDb.classList.add('active');
    dbList.innerHTML = '';
    let publicProjects = JSON.parse(localStorage.getItem('fp_public_projects') || '[]');
    
    if (publicProjects.length === 0) {
      dbList.innerHTML = '<p style="color: var(--muted);">База проектов пока пуста.</p>';
      return;
    }

    publicProjects.forEach(p => {
      const div = document.createElement('div');
      div.style.cssText = 'display: flex; justify-content: space-between; align-items: center; padding: 12px; border: 1px solid var(--border-app); border-radius: 8px;';
      div.innerHTML = `
        <div>
          <div style="font-weight: 600;">${p.name}</div>
          <div style="font-size: 12px; color: var(--muted);">Автор: ${p.author}</div>
        </div>
        <div style="display: flex; gap: 8px;">
          <button class="btn-secondary" onclick="downloadPublicProject('${p.id}')">⬇ Скачать</button>
          <button class="btn-primary" onclick="openPublicProject('${p.id}')">Открыть</button>
        </div>
      `;
      dbList.appendChild(div);
    });
  };

  window.downloadPublicProject = (id) => {
    let publicProjects = JSON.parse(localStorage.getItem('fp_public_projects') || '[]');
    const p = publicProjects.find(x => x.id === id);
    if (!p) return;
    const blob = new Blob([JSON.stringify(p.data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = p.name + '.json';
    a.click();
  };

  window.openPublicProject = (id) => {
    let publicProjects = JSON.parse(localStorage.getItem('fp_public_projects') || '[]');
    const p = publicProjects.find(x => x.id === id);
    if (!p) return;
    
    const newId = 'proj_' + Date.now();
    localStorage.setItem('fp_proj_' + newId, JSON.stringify(p.data));
    
    let projects = JSON.parse(localStorage.getItem('fp_projects_' + currentUser.id) || '[]');
    projects.push({ id: newId, name: p.name + ' (копия)', lastModified: Date.now() });
    localStorage.setItem('fp_projects_' + currentUser.id, JSON.stringify(projects));
    
    window.location.href = `app.html?id=${newId}`;
  };

  document.getElementById('btn-logout').onclick = () => {
    localStorage.removeItem('fp_currentUser');
    window.location.reload();
  };
});
