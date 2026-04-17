// The backend serves the frontend as static files.
// So all API calls use the same origin — just /api
const API_BASE = '/api';

// ── AUTH STORAGE ──────────────────────────────────────────────
const getToken = () => localStorage.getItem('ep_token');
const getUser  = () => { try { return JSON.parse(localStorage.getItem('ep_user')); } catch { return null; } };
const setAuth  = (token, user) => {
  localStorage.setItem('ep_token', token);
  localStorage.setItem('ep_user', JSON.stringify(user));
};
const clearAuth = () => {
  localStorage.removeItem('ep_token');
  localStorage.removeItem('ep_user');
};

// ── FETCH WRAPPER ─────────────────────────────────────────────
async function api(path, options = {}) {
  const token = getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  };
  try {
    const res = await fetch(API_BASE + path, { ...options, headers });
    const data = await res.json();
    if (!res.ok) {
      if (res.status === 401) { clearAuth(); window.location.href = '/index.html'; return; }
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  } catch (err) {
    if (err.message && err.message.includes('401')) {
      clearAuth(); window.location.href = '/index.html'; return;
    }
    throw err;
  }
}

const GET  = (path)       => api(path);
const POST = (path, body) => api(path, { method: 'POST',   body: JSON.stringify(body) });
const PUT  = (path, body) => api(path, { method: 'PUT',    body: JSON.stringify(body) });
const DEL  = (path)       => api(path, { method: 'DELETE' });

// ── AUTH GUARDS ───────────────────────────────────────────────
function requireAuth() {
  const token = getToken();
  const user  = getUser();
  if (!token || !user) { window.location.href = '/index.html'; return null; }
  return user;
}
function requireAdmin() {
  const user = requireAuth();
  if (user && user.role !== 'admin') { window.location.href = '/pages/dashboard.html'; return null; }
  return user;
}

// ── NAV ───────────────────────────────────────────────────────
function initNav(activeLink) {
  const user = getUser();
  if (!user) return;
  const isAdmin = user.role === 'admin';
  const initials = user.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();

  const nav = document.createElement('nav');
  nav.className = 'nav';
  nav.innerHTML = `
    <a href="/pages/dashboard.html" class="nav-brand">Exam<span>Pro</span></a>
    <div class="nav-links">
      <a href="/pages/dashboard.html"  class="nav-link ${activeLink==='dashboard' ?'active':''}">Dashboard</a>
      <a href="/pages/exams.html"      class="nav-link ${activeLink==='exams'     ?'active':''}">Exams</a>
      ${isAdmin ? `<a href="/pages/questions.html" class="nav-link ${activeLink==='questions'?'active':''}">Questions</a>` : ''}
      <a href="/pages/history.html"    class="nav-link ${activeLink==='history'   ?'active':''}">History</a>
      ${isAdmin ? `<a href="/pages/admin.html"  class="nav-link ${activeLink==='admin'    ?'active':''}">Admin</a>` : ''}
    </div>
    <div class="nav-right">
      <span class="nav-user" style="display:none" id="nav-email-label">${escHtml(user.email)}</span>
      <div class="nav-avatar" onclick="window.location.href='/pages/settings.html'" title="Settings">${initials}</div>
      <button class="btn btn-outline btn-sm" onclick="logout()">Sign out</button>
    </div>`;

  document.body.insertBefore(nav, document.body.firstChild);

  // Toast container
  if (!document.getElementById('toast-container')) {
    const tc = document.createElement('div');
    tc.id = 'toast-container';
    document.body.appendChild(tc);
  }
}

function logout() {
  clearAuth();
  window.location.href = '/index.html';
}

// ── TOAST ─────────────────────────────────────────────────────
function toast(msg, type = 'success') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }
  const icons = { success: '✓', error: '✕', info: 'ℹ' };
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<span class="toast-icon">${icons[type] || '•'}</span><span>${escHtml(String(msg))}</span>`;
  container.appendChild(el);
  setTimeout(() => {
    el.style.animation = 'toastOut .3s ease forwards';
    setTimeout(() => el.remove(), 300);
  }, 3500);
}

// ── MODAL ─────────────────────────────────────────────────────
function openModal(id)  { document.getElementById(id)?.classList.add('open'); }
function closeModal(id) { document.getElementById(id)?.classList.remove('open'); }

document.addEventListener('click', e => {
  if (e.target.classList.contains('modal-overlay')) e.target.classList.remove('open');
});

// ── UTILS ─────────────────────────────────────────────────────
function escHtml(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function fmtDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { year:'numeric', month:'short', day:'numeric' });
}
function fmtTime(secs) {
  if (!secs && secs !== 0) return '—';
  const m = Math.floor(secs / 60), s = secs % 60;
  return `${m}m ${s}s`;
}
function fmtDuration(mins) { return mins ? `${mins} min` : 'No limit'; }

const LETTERS  = ['A','B','C','D','E','F'];
const DIFF_TAG = { easy:'tag-green', medium:'tag-amber', hard:'tag-red' };
const TYPE_TAG = { exam:'tag-red', quiz:'tag-amber', practice:'tag-blue' };
