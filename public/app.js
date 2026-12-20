'use strict';

// Small demo UI for the ERP API. No framework, no build step.
const $ = (id) => document.getElementById(id);
const state = { token: sessionStorage.getItem('token'), user: JSON.parse(sessionStorage.getItem('user') || 'null') };

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && state.token) logout();
  return { status: res.status, data };
}

/* ---------- health ---------- */
async function checkHealth() {
  const badge = $('health');
  try {
    const { status, data } = await api('GET', '/health');
    badge.textContent = status === 200 ? `API + MySQL up · ${data.db_latency_ms} ms` : 'database down';
    badge.className = `badge ${status === 200 ? 'ok' : 'bad'}`;
  } catch {
    badge.textContent = 'API offline';
    badge.className = 'badge bad';
  }
}

/* ---------- auth ---------- */
async function login(email, password) {
  $('login-error').textContent = '';
  const { status, data } = await api('POST', '/api/auth/login', { email, password });
  if (status !== 200) {
    $('login-error').textContent = data.error || 'Login failed';
    return;
  }
  state.token = data.token;
  state.user = data.user;
  sessionStorage.setItem('token', data.token);
  sessionStorage.setItem('user', JSON.stringify(data.user));
  render();
}

function logout() {
  state.token = null;
  state.user = null;
  sessionStorage.clear();
  render();
}

/* ---------- employee ---------- */
function renderResult(r) {
  const box = $('result');
  box.classList.remove('hidden');
  $('manual').classList.add('hidden');

  if (r.status === 'fallback') {
    box.innerHTML = `
      <div class="fallback">
        <h3>AI fallback</h3>
        <p>${esc(r.fallback.message)}</p>
        <p class="meta">reason: <code>${esc(r.fallback.reason)}</code></p>
      </div>`;
    $('manual').classList.remove('hidden');
    return;
  }

  const d = r.draft;
  const checks = r.eligibility.reasons
    .map((line) => {
      const m = line.match(/^\[(PASS|FAIL|WARN)\]\s*(.*)$/);
      const tag = m ? m[1] : 'PASS';
      return `<li class="${tag}"><span class="tag">${tag}</span>${esc(m ? m[2] : line)}</li>`;
    })
    .join('');

  const canSubmit = r.next_action?.type === 'confirm_and_submit';
  box.innerHTML = `
    <h3>Draft from your message</h3>
    <div class="draft">
      <div><b>Start</b>${esc(d.start_date)}</div>
      <div><b>End</b>${esc(d.end_date)}</div>
      <div><b>Type</b>${esc(d.leave_type)}</div>
      <div><b>Urgency</b>${esc(d.urgency)}</div>
      <div><b>Working days</b>${esc(r.eligibility.working_days)}</div>
    </div>
    <p class="muted small">Reason: ${esc(d.reason)}</p>
    <h3>Rule checks (no AI)</h3>
    <ul class="checks">${checks}</ul>
    <div class="rec"><b>Note for manager:</b> ${esc(r.recommendation)}</div>
    <div class="row">
      ${canSubmit ? '<button id="confirm-btn" class="primary">Confirm &amp; submit</button>' : '<span class="error">Not eligible as requested. Change the dates or type and ask again.</span>'}
      <span class="meta">model ${esc(r.ai?.model)} · ${esc(r.ai?.latency_ms)} ms · request ${esc(r.request_id.slice(0, 8))}</span>
    </div>
    <p id="confirm-msg"></p>`;

  if (canSubmit) {
    $('confirm-btn').onclick = async () => {
      $('confirm-btn').disabled = true;
      const { status, data } = await api('POST', r.next_action.endpoint, r.next_action.body);
      $('confirm-msg').innerHTML =
        status === 201
          ? `<span class="status pending">Submitted as leave #${data.leave.id} (pending manager approval).</span>`
          : `<span class="error">${esc(data.error)}${data.details?.reasons ? ': ' + esc(data.details.reasons.filter((x) => !x.startsWith('[PASS]')).join(' ')) : ''}</span>`;
      loadMyLeaves();
    };
  }
}

async function ask(e) {
  e.preventDefault();
  const btn = $('ask-btn');
  btn.disabled = true;
  btn.textContent = 'Checking…';
  try {
    const { status, data } = await api('POST', '/api/ai/leave-assistant', { message: $('message').value });
    if (status === 200) renderResult(data);
    else {
      $('result').classList.remove('hidden');
      $('result').innerHTML = `<p class="error">${esc(data.error || 'Request failed')}</p>`;
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'Check with AI';
  }
}

async function submitManual(e) {
  e.preventDefault();
  const body = {
    start_date: $('m-start').value,
    end_date: $('m-end').value,
    leave_type: $('m-type').value,
    urgency: $('m-urgency').value,
    reason: $('m-reason').value,
  };
  const { status, data } = await api('POST', '/api/leaves', body);
  $('manual-msg').innerHTML =
    status === 201
      ? `<span class="status pending">Submitted as leave #${data.leave.id}.</span>`
      : `<span class="error">${esc(data.error)}${data.details?.reasons ? ': ' + esc(data.details.reasons.filter((x) => !x.startsWith('[PASS]')).join(' ')) : Array.isArray(data.details) ? ': ' + esc(data.details.join('; ')) : ''}</span>`;
  loadMyLeaves();
}

async function loadMyLeaves() {
  const { data } = await api('GET', '/api/leaves/me');
  const rows = (data.leaves || [])
    .map(
      (l) => `<tr><td>${l.id}</td><td>${esc(l.leave_type)}</td><td>${esc(l.start_date)} → ${esc(l.end_date)}</td>
      <td>${esc(l.working_days)}</td><td class="status ${esc(l.status)}">${esc(l.status)}</td><td>${esc(l.source)}</td></tr>`
    )
    .join('');
  $('my-leaves').querySelector('tbody').innerHTML = rows || '<tr><td colspan="6" class="muted">No leaves yet</td></tr>';
}

/* ---------- manager ---------- */
async function loadPending() {
  const { data } = await api('GET', '/api/leaves/pending');
  const rows = (data.leaves || [])
    .map(
      (l) => `<tr><td>${l.id}</td><td>${esc(l.employee_name)}</td><td>${esc(l.leave_type)}</td>
      <td>${esc(l.start_date)} → ${esc(l.end_date)}</td><td>${esc(l.working_days)}</td><td>${esc(l.urgency)}</td><td>${esc(l.source)}</td>
      <td><button data-id="${l.id}" data-d="approve" class="primary">Approve</button> <button data-id="${l.id}" data-d="reject">Reject</button></td></tr>`
    )
    .join('');
  const tbody = $('pending').querySelector('tbody');
  tbody.innerHTML = rows || '<tr><td colspan="8" class="muted">Nothing pending</td></tr>';
  tbody.querySelectorAll('button').forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      const { status, data: res } = await api('PATCH', `/api/leaves/${b.dataset.id}/decision`, { decision: b.dataset.d });
      $('pending-msg').textContent = status === 200 ? `Leave #${res.leave.id} ${res.leave.status}.` : res.error;
      loadPending();
    };
  });
}

/* ---------- view switching ---------- */
function render() {
  const loggedIn = Boolean(state.token && state.user);
  $('login-view').classList.toggle('hidden', loggedIn);
  $('logout').classList.toggle('hidden', !loggedIn);
  $('who').classList.toggle('hidden', !loggedIn);
  const isManager = loggedIn && ['manager', 'admin'].includes(state.user.role);
  $('employee-view').classList.toggle('hidden', !loggedIn || isManager);
  $('manager-view').classList.toggle('hidden', !isManager);
  $('result').classList.add('hidden');
  $('manual').classList.add('hidden');
  if (loggedIn) {
    $('who').textContent = `${state.user.name} · ${state.user.role}`;
    if (isManager) loadPending();
    else loadMyLeaves();
  }
}

document.querySelectorAll('.quick button').forEach((b) => {
  b.onclick = () => login(b.dataset.email, $('password').value);
});
$('login-form').onsubmit = (e) => {
  e.preventDefault();
  login($('email').value, $('password').value);
};
$('logout').onclick = logout;
$('ask-form').onsubmit = ask;
$('manual-form').onsubmit = submitManual;

checkHealth();
setInterval(checkHealth, 30000);
render();
