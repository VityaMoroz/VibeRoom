document.addEventListener('DOMContentLoaded', () => {
  const screenAuth = document.getElementById('screen-auth');
  const screenDash = document.getElementById('screen-dashboard');
  const card = document.getElementById('authCard');
  
  let currentUser = JSON.parse(localStorage.getItem('fp_currentUser'));

  // Проверка авторизации при загрузке
  if (currentUser) {
    showDashboard();
  } else {
    screenAuth.style.display = 'block';
    screenDash.style.display = 'none';
  }

  // --- ЛОГИКА АВТОРИЗАЦИИ ---
  function setAuthMode(isRegister) {
    card.classList.toggle('active', isRegister);
    card.querySelector('.form-box.login').inert = isRegister;
    card.querySelector('.form-box.register').inert = !isRegister;
  }

  document.getElementById('toRegister').onclick = () => setAuthMode(true);
  document.getElementById('toLogin').onclick = () => setAuthMode(false);

  function loginUser(name, email) {
    currentUser = { name, email, id: 'u_' + Date.now() };
    localStorage.setItem('fp_currentUser', JSON.stringify(currentUser));
    showDashboard();
  }

  document.getElementById('loginForm').onsubmit = (e) => {
    e.preventDefault();
    const login = document.getElementById('loginUsername').value;
    if (!login) return alert('Введите Email');
    
    let users = JSON.parse(localStorage.getItem('fp_users') || '{}');
    if (users[login]) {
      loginUser(users[login].name, login);
    } else {
      loginUser('Пользователь', login); // Если нет в базе, входим как новый
    }
  };

  document.getElementById('registerForm').onsubmit = (e) => {
    e.preventDefault();
    const name = document.getElementById('regUsername').value || 'Пользователь';
    const email = document.getElementById('regEmail').value;
    if (!email) return alert('Введите Email');

    let users = JSON.parse(localStorage.getItem('fp_users') || '{}');
    users[email] = { name, email };
    localStorage.setItem('fp_users', JSON.stringify(users));
    loginUser(name, email);
  };

  // --- ЛОГИКА ДАШБОРДА ---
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
      grid.innerHTML = '<p style="color: var(--muted); font-size: 16px;">У вас пока нет проектов. Создайте первый!</p>';
      return;
    }

    projects.sort((a, b) => b.lastModified - a.lastModified).forEach(p => {
      const card = document.createElement('div');
      card.style.cssText = 'background: white; border: 1px solid var(--border-app); border-radius: 12px; padding: 24px; cursor: pointer; transition: 0.2s; position: relative; box-shadow: 0 4px 12px rgba(0,0,0,0.03);';
      card.onmouseover = () => card.style.borderColor = 'var(--primary-app)';
      card.onmouseout = () => card.style.borderColor = 'var(--border-app)';
      
      card.innerHTML = `
        <div style="font-size: 32px; margin-bottom: 10px;">🏠</div>
        <h3 style="margin-bottom: 8px; font-size: 18px; color: var(--emerald-950);">${p.name}</h3>
        <p style="color: var(--muted); font-size: 12px;">Ред: ${new Date(p.lastModified).toLocaleDateString()} ${new Date(p.lastModified).toLocaleTimeString()}</p>
        <button class="delete-btn" style="position: absolute; top: 16px; right: 16px; background: none; border: none; cursor: pointer; font-size: 16px; color: #fa5252;" title="Удалить">✕</button>
      `;
      
      card.onclick = (e) => {
        if (e.target.closest('.delete-btn')) return;
        window.location.href = `app.html?id=${p.id}`;
      };

      card.querySelector('.delete-btn').onclick = (e) => {
        e.stopPropagation();
        if (confirm('Вы уверены, что хотите удалить проект?')) {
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

  document.getElementById('btn-logout').onclick = () => {
    localStorage.removeItem('fp_currentUser');
    window.location.reload();
  };
});
