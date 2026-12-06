document.addEventListener('DOMContentLoaded', () => {
  const card = document.getElementById('authCard');
  const loginBox = card.querySelector('.form-box.login');
  const registerBox = card.querySelector('.form-box.register');
  const loginInfo = card.querySelector('.info-content.login');
  const registerInfo = card.querySelector('.info-content.register');

  // Функция переключения
  function setAuthMode(isRegister) {
    card.classList.toggle('active', isRegister);
    loginBox.inert = isRegister;
    registerBox.inert = !isRegister;
    loginInfo.setAttribute('aria-hidden', String(isRegister));
    registerInfo.setAttribute('aria-hidden', String(!isRegister));
  }

  document.getElementById('toRegister').addEventListener('click', () => setAuthMode(true));
  document.getElementById('toLogin').addEventListener('click', () => setAuthMode(false));

  // Логика входа (симуляция)
  function loginUser(name, email) {
    const user = { name, email, id: 'u_' + Date.now() };
    localStorage.setItem('fp_currentUser', JSON.stringify(user));
    window.location.href = 'app.html'; // Переход в редактор
  }

  document.getElementById('loginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const login = document.getElementById('loginUsername').value;
    if (!login) return alert('Введите Email или Телефон');
    
    let users = JSON.parse(localStorage.getItem('fp_users') || '{}');
    if (users[login]) {
      loginUser(users[login].name, login);
    } else {
      loginUser('Пользователь', login);
    }
  });

  document.getElementById('registerForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('regUsername').value || 'Пользователь';
    const email = document.getElementById('regEmail').value;
    if (!email) return alert('Введите Email');

    let users = JSON.parse(localStorage.getItem('fp_users') || '{}');
    users[email] = { name, email };
    localStorage.setItem('fp_users', JSON.stringify(users));
    
    loginUser(name, email);
  });
});
