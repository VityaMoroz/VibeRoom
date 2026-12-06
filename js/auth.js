document.addEventListener('DOMContentLoaded', () => {
  const tabs = document.querySelectorAll('.auth-tab');
  const panes = document.querySelectorAll('.auth-pane');

  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'));
      panes.forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`tab-${tab.dataset.tab}`).classList.add('active');
    });
  });

  function loginUser(name, email) {
    const user = { name, email, id: 'u_' + Date.now() };
    localStorage.setItem('fp_currentUser', JSON.stringify(user));
    window.location.href = 'app.html';
  }

  document.getElementById('btn-login').addEventListener('click', () => {
    const email = document.getElementById('login-email').value;
    if (!email) return alert('Введите Email');
    // Симуляция: логиним как существующего или создаем нового
    let users = JSON.parse(localStorage.getItem('fp_users') || '{}');
    if (users[email]) {
      loginUser(users[email].name, email);
    } else {
      loginUser('Пользователь', email);
    }
  });

  document.getElementById('btn-register').addEventListener('click', () => {
    const name = document.getElementById('reg-name').value || 'Пользователь';
    const email = document.getElementById('reg-email').value;
    if (!email) return alert('Введите Email');
    let users = JSON.parse(localStorage.getItem('fp_users') || '{}');
    users[email] = { name, email };
    localStorage.setItem('fp_users', JSON.stringify(users));
    loginUser(name, email);
  });

  document.getElementById('btn-google').addEventListener('click', () => {
    loginUser('Google User', 'google@example.com');
  });
});
