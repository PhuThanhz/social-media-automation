// PhuSocial License Guard — trang quản trị
const API_BASE = window.location.origin;
const ROLE_RANK = { VIEWER: 1, STAFF: 2, OWNER: 3 };
const ROLE_LABEL = { OWNER: 'Chủ', STAFF: 'Nhân viên', VIEWER: 'Chỉ xem' };
const DAY_MS = 86400000;
const AUTH_KEY = 'zutter_admin_auth';

// Phiên đăng nhập chỉ giữ trong tab (đóng trình duyệt là đăng xuất)
let auth = JSON.parse(sessionStorage.getItem(AUTH_KEY) || 'null'); // { type: 'bearer' | 'secret', value, admin }
let licenses = [];
let customers = [];
let templates = [];
let licenseFilter = 'ALL';
let activeTab = 'licenses';
localStorage.removeItem('zutter_admin_secret'); // bản cũ lưu secret vĩnh viễn

const $ = (id) => document.getElementById(id);
const DOTS_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';

// Dữ liệu từ server có thể chứa chuỗi do người ngoài gửi lên (key nhập sai, thông tin máy) → luôn escape
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const money = (n) => `${Number(n || 0).toLocaleString('vi-VN')}đ`;
const dateVi = (iso) => (iso ? new Date(iso).toLocaleDateString('vi-VN') : '');
const osLabel = (os) => ({ macos: 'macOS', windows: 'Windows', linux: 'Linux' }[os] || os || '');
const can = (role) => auth && ROLE_RANK[auth.admin.role] >= ROLE_RANK[role];

function ago(iso) {
  if (!iso) return '';
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'vừa xong';
  if (mins < 60) return `${mins} phút trước`;
  if (mins < 1440) return `${Math.floor(mins / 60)} giờ trước`;
  return `${Math.floor(mins / 1440)} ngày trước`;
}
const isOnline = (iso) => iso && Date.now() - new Date(iso).getTime() < 5 * 60000;

function showToast(message, duration = 3500) {
  const el = $('toast');
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => el.classList.add('hidden'), duration);
}

async function api(method, path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth?.type === 'bearer') headers.Authorization = `Bearer ${auth.value}`;
  if (auth?.type === 'secret') headers['x-admin-secret'] = auth.value;
  const res = await fetch(`${API_BASE}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/admin/login') {
    logout(false);
    throw new Error(data.message || 'Phiên đăng nhập đã hết hạn');
  }
  if (!res.ok || data.success === false) throw new Error(data.message || `Lỗi ${res.status}`);
  return data;
}

// Gọi API rồi báo kết quả + tải lại dữ liệu
async function act(method, path, body) {
  try {
    const data = await api(method, path, body);
    if (data.message) showToast(data.message);
    await reloadAll();
    return data;
  } catch (err) {
    showToast(err.message, 5000);
    throw err;
  }
}

// ===== Đăng nhập =====
let secretMode = false;
$('login-toggle-mode').addEventListener('click', () => {
  secretMode = !secretMode;
  $('login-account-fields').classList.toggle('hidden', secretMode);
  $('login-secret-fields').classList.toggle('hidden', !secretMode);
  $('login-toggle-mode').textContent = secretMode ? 'Đăng nhập bằng tài khoản' : 'Đăng nhập bằng Admin Secret';
});

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    if (secretMode) {
      auth = { type: 'secret', value: $('login-secret').value.trim() };
      const { admin } = await api('GET', '/api/admin/me');
      auth.admin = admin;
    } else {
      const data = await api('POST', '/api/admin/login', { username: $('login-username').value, password: $('login-password').value });
      auth = { type: 'bearer', value: data.token, admin: data.admin };
    }
    sessionStorage.setItem(AUTH_KEY, JSON.stringify(auth));
    $('login-password').value = '';
    $('login-secret').value = '';
    enterDashboard();
  } catch (err) {
    auth = null;
    showToast(err.message || 'Đăng nhập thất bại');
  }
});

function logout(callServer = true) {
  if (callServer && auth?.type === 'bearer') fetch(`${API_BASE}/api/admin/logout`, { method: 'POST', headers: { Authorization: `Bearer ${auth.value}` } });
  auth = null;
  sessionStorage.removeItem(AUTH_KEY);
  $('dashboard').classList.add('hidden');
  $('login-modal').classList.remove('hidden');
}
$('btn-logout').addEventListener('click', () => logout());

function enterDashboard() {
  $('login-modal').classList.add('hidden');
  $('dashboard').classList.remove('hidden');
  $('current-admin').innerHTML = `${esc(auth.admin.displayName)} <span class="role-badge role-${esc(auth.admin.role)}">${esc(ROLE_LABEL[auth.admin.role])}</span>`;
  document.querySelectorAll('[data-min-role]').forEach((el) => el.classList.toggle('hidden', !can(el.dataset.minRole)));
  switchTab('licenses');
  reloadAll();
}

// ===== Tab =====
function switchTab(tab) {
  activeTab = tab;
  document.querySelectorAll('.main-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${tab}`));
  reloadAll();
}
document.querySelectorAll('.main-tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
$('btn-refresh').addEventListener('click', () => reloadAll());

async function reloadAll() {
  if (!auth) return;
  try {
    const [lic, cus, tpl] = await Promise.all([
      api('GET', '/api/admin/licenses'),
      api('GET', '/api/admin/customers'),
      api('GET', '/api/admin/templates').catch(() => ({ templates: [] })), // server cũ chưa có API template
    ]);
    licenses = lic.licenses;
    customers = cus.customers;
    templates = tpl.templates;
    const s = lic.stats;
    $('stat-total').textContent = s.total;
    $('stat-active').textContent = s.active;
    $('stat-online').textContent = s.onlineNow;
    $('stat-expiring').textContent = s.expiringSoon;
    $('stat-locked').textContent = s.locked;
    renderLicenses();
    renderCustomers();
    renderTemplates();
    if (activeTab === 'logs') renderLogs((await api('GET', '/api/admin/logs')).logs);
    if (activeTab === 'health') {
      healthMachines = (await api('GET', '/api/admin/health').catch(() => ({ machines: [] }))).machines;
      renderHealth();
    }
    if (activeTab === 'admins' && can('OWNER')) renderAdmins((await api('GET', '/api/admin/admins')).admins);
  } catch (err) {
    showToast(err.message);
  }
}

// ===== Lỗi khách =====
let healthMachines = [];
const HEALTH_STALE_MS = 30 * 60 * 1000;

function healthFailed(m) { return Number(m.posts24h?.FAILED || 0); }
function healthPublished(m) { return Number(m.posts24h?.PUBLISHED || 0); }

function renderHealth() {
  const tbody = $('health-tbody');
  if (!tbody) return;
  if (!healthMachines.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="muted" style="text-align:center;padding:24px">Chưa có máy nào gửi tình trạng (cần app bản mới + máy chủ bản quyền bản mới).</td></tr>';
    return;
  }
  const sorted = [...healthMachines].sort((a, b) => healthFailed(b) - healthFailed(a));
  tbody.innerHTML = sorted.map((m, i) => {
    const failed = healthFailed(m);
    const pub = healthPublished(m);
    const rate = failed + pub ? Math.round((failed * 100) / (failed + pub)) : 0;
    const stale = Date.now() - new Date(m.reportedAt) > HEALTH_STALE_MS;
    const warn = [];
    if (m.workerOk === false) warn.push('<span class="text-danger">worker tắt</span>');
    if (m.expiredAccounts > 0) warn.push(`<span class="text-warning">${esc(m.expiredAccounts)} kết nối hết hạn</span>`);
    if (m.pendingDue > 0) warn.push(`<span class="text-warning">${esc(m.pendingDue)} bài trễ &gt;30'</span>`);
    const top = (m.topErrors || [])[0];
    return `<tr>
      <td><div>${esc(m.customer || '')}</div><div class="small muted mono">${esc(m.licenseKey || '')}</div>${warn.length ? `<div class="small">${warn.join(' · ')}</div>` : ''}</td>
      <td><div class="mono">${esc(m.appVersion || '?')}</div><div class="small muted">${esc(m.os || '')}</div></td>
      <td>${pub}</td>
      <td class="${rate >= 30 ? 'text-danger' : rate >= 10 ? 'text-warning' : ''}">${failed}${failed ? ` <span class="small">(${rate}%)</span>` : ''}</td>
      <td class="small">${top ? `${esc(top.message)} <span class="muted">×${esc(top.count)}</span>` : '<span class="muted">—</span>'}</td>
      <td class="small ${stale ? 'text-warning' : 'muted'}">${esc(new Date(m.reportedAt).toLocaleString('vi-VN'))}${stale ? '<div>máy đang tắt?</div>' : ''}</td>
      <td style="text-align:right"><button class="btn btn-sm btn-secondary" data-health="${i}">Xem</button></td>
    </tr>`;
  }).join('');
  tbody.querySelectorAll('[data-health]').forEach((b) => b.addEventListener('click', () => openHealth(sorted[Number(b.dataset.health)])));
}

function openHealth(m) {
  const list = (items) => (items && items.length ? `<pre class="logs-container" style="white-space:pre-wrap;max-height:220px;overflow:auto">${esc(items.join('\n'))}</pre>` : '<div class="muted small">Không có</div>');
  const posts = Object.entries(m.posts24h || {}).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join(' · ') || '—';
  const errs = (m.topErrors || []).map((e) => `<tr><td class="small">${esc(e.message)}</td><td style="text-align:right">${esc(e.count)}</td></tr>`).join('');
  const body = `
    <div class="small muted">${esc(m.licenseKey || '')} · v${esc(m.appVersion || '?')} · ${esc(m.os || '')} · báo lúc ${esc(new Date(m.reportedAt).toLocaleString('vi-VN'))}</div>
    <p>Bài 24h: ${posts} · Worker: ${m.workerOk === false ? '<span class="text-danger">tắt</span>' : 'chạy'} · Kết nối hết hạn: ${esc(m.expiredAccounts ?? 0)} · Bài trễ: ${esc(m.pendingDue ?? 0)}</p>
    <h4>Lỗi hay gặp (24h)</h4>
    ${errs ? `<table class="licenses-table"><tbody>${errs}</tbody></table>` : '<div class="muted small">Không có</div>'}
    <h4>Log lỗi backend</h4>${list(m.logErrors?.backend)}
    <h4>Log lỗi worker</h4>${list(m.logErrors?.worker)}
    ${m.error ? `<p class="text-danger small">App không lập được báo cáo: ${esc(m.error)}</p>` : ''}`;
  openDialog({ title: `Tình trạng máy · ${m.customer || ''}`, html: body, wide: true });
}

// ===== Key =====
function statusBadge(l) {
  if (l.status === 'LOCKED') return '<span class="badge badge-locked"><span class="badge-dot"></span>Đã khóa</span>';
  if (l.status === 'EXPIRED' || (l.expires_at && new Date(l.expires_at) < Date.now())) return '<span class="badge badge-expired"><span class="badge-dot"></span>Hết hạn</span>';
  return '<span class="badge badge-active"><span class="badge-dot"></span>Hoạt động</span>';
}

function expiryCell(l) {
  if (!l.expires_at) return '<span class="muted">Vĩnh viễn</span>';
  const days = Math.ceil((new Date(l.expires_at) - Date.now()) / DAY_MS);
  const cls = days <= 0 ? 'text-danger' : days <= 7 ? 'text-warning' : 'muted';
  return `<div class="expiry-cell"><span class="expiry-date">${dateVi(l.expires_at)}</span><div class="small ${cls}">${days > 0 ? `còn ${days} ngày` : 'đã hết hạn'}</div></div>`;
}

function licenseMatches(l, q) {
  if (q && ![l.license_key, l.customer_name, l.customer_phone, l.customer_zalo, l.hwid, l.last_ip, l.notes]
    .some((v) => String(v || '').toLowerCase().includes(q))) return false;
  const exp = l.expires_at ? new Date(l.expires_at).getTime() : null;
  if (licenseFilter === 'ACTIVE') return l.status === 'ACTIVE';
  if (licenseFilter === 'ONLINE') return isOnline(l.last_ping_at);
  if (licenseFilter === 'EXPIRING') return l.status === 'ACTIVE' && exp && exp > Date.now() && exp < Date.now() + 7 * DAY_MS;
  if (licenseFilter === 'LOCKED') return l.status !== 'ACTIVE';
  return true;
}

function renderLicenses() {
  const q = $('license-search').value.trim().toLowerCase();
  const rows = licenses.filter((l) => licenseMatches(l, q));
  if (!rows.length) {
    $('licenses-tbody').innerHTML = '<tr><td colspan="8" class="loading-state">Không có key nào phù hợp</td></tr>';
    return;
  }
  $('licenses-tbody').innerHTML = rows.map((l) => `
    <tr>
      <td>
        <div class="license-key-cell" data-action="copy" data-value="${esc(l.license_key)}">${esc(l.license_key)}</div>
        ${l.notes ? `<div class="small muted">${esc(l.notes)}</div>` : ''}
      </td>
      <td>
        <a class="link" data-action="customer" data-id="${l.customer_id}">${esc(l.customer_name || l.client_name)}</a>
        ${l.customer_phone ? `<div class="small muted">${esc(l.customer_phone)}</div>` : ''}
      </td>
      <td>
        ${l.hwid ? `<span class="hwid-tag" title="${esc(l.hwid)}">${esc(l.hwid)}</span>` : '<span class="muted">Chưa gắn máy</span>'}
        ${l.client_os || l.app_version ? `<div class="small muted hwid-meta">${esc(osLabel(l.client_os))}${l.app_version ? ` · app v${esc(l.app_version)}` : ''}</div>` : ''}
      </td>
      <td>
        <div class="pkg-pill">
          <span class="pkg-val">${esc(l.max_accounts)}</span><span class="pkg-lbl">TK</span><span class="pkg-dot">·</span><span class="pkg-val">${esc(l.max_users || 1)}</span><span class="pkg-lbl">User</span>
        </div>
      </td>
      <td>${statusBadge(l)}</td>
      <td>${expiryCell(l)}</td>
      <td>
        ${l.last_ping_at ? (isOnline(l.last_ping_at) ? '<div class="online-tag"><span class="live-pulse"></span>Online</div>' : `<div class="ago-text">${esc(ago(l.last_ping_at))}</div>`) : '<span class="muted">Chưa kết nối</span>'}
        ${l.last_ip ? `<div class="small muted ip-meta">IP: ${esc(l.last_ip)}</div>` : ''}
      </td>
      <td style="text-align:right">
        <div class="row-actions">
          ${l.hwid ? `<button class="btn btn-sm btn-secondary" data-action="accounts" data-id="${l.id}">Tài khoản</button>` : ''}
          ${can('STAFF') ? `<button class="btn btn-sm btn-secondary" data-action="extend" data-id="${l.id}">Gia hạn</button>` : ''}
          ${can('STAFF') ? `<button class="btn btn-sm btn-icon" data-action="menu" data-kind="license" data-id="${l.id}" aria-label="Thao tác khác" title="Thao tác khác">${DOTS_ICON}</button>` : ''}
        </div>
      </td>
    </tr>`).join('');
}

$('license-search').addEventListener('input', renderLicenses);
document.querySelectorAll('#license-filters .filter-btn').forEach((b) => b.addEventListener('click', () => {
  licenseFilter = b.dataset.filter;
  document.querySelectorAll('#license-filters .filter-btn').forEach((x) => x.classList.toggle('active', x === b));
  renderLicenses();
}));

// ===== Khách hàng =====
function renderCustomers() {
  const q = $('customer-search').value.trim().toLowerCase();
  const rows = customers.filter((c) => !q || [c.name, c.phone, c.zalo, c.email, c.notes].some((v) => String(v || '').toLowerCase().includes(q)));
  if (!rows.length) {
    $('customers-tbody').innerHTML = '<tr><td colspan="7" class="loading-state">Chưa có khách hàng</td></tr>';
    return;
  }
  $('customers-tbody').innerHTML = rows.map((c) => `
    <tr>
      <td><a class="link" data-action="customer" data-id="${c.id}">${esc(c.name)}</a>
        ${c.template_name ? `<div class="small muted">Template: ${esc(c.template_name)}</div>` : ''}
        ${c.notes ? `<div class="small muted">${esc(c.notes)}</div>` : ''}</td>
      <td class="small">${[c.phone && `SĐT: ${esc(c.phone)}`, c.zalo && `Zalo: ${esc(c.zalo)}`, c.email && esc(c.email)].filter(Boolean).join('<br>') || '<span class="muted">—</span>'}</td>
      <td>${esc(c.active_count)} / ${esc(c.license_count)}</td>
      <td>${c.next_expiry ? expiryCell({ expires_at: c.next_expiry }) : '<span class="muted">—</span>'}</td>
      <td>${c.last_seen ? (isOnline(c.last_seen) ? '<div class="online-tag"><span class="live-pulse"></span>Online</div>' : `<div class="ago-text">${esc(ago(c.last_seen))}</div>`) : '<span class="muted">—</span>'}</td>
      <td>${money(c.total_paid)}</td>
      <td style="text-align:right"><div class="row-actions">
        <button class="btn btn-sm btn-secondary" data-action="customer" data-id="${c.id}">Xem</button>
        ${can('STAFF') ? `<button class="btn btn-sm btn-icon" data-action="menu" data-kind="customer" data-id="${c.id}" aria-label="Thao tác khác" title="Thao tác khác">${DOTS_ICON}</button>` : ''}
      </div></td>
    </tr>`).join('');
}
$('customer-search').addEventListener('input', renderCustomers);

function templateSummary(st) {
  return [`${st.lanes} tuyến`, `${st.sources} nguồn`, st.topics ? `${st.topics} chủ đề` : '', st.groups ? `${st.groups} nhóm FB` : '']
    .filter(Boolean).join(' · ');
}

function renderTemplates() {
  if (!templates.length) {
    $('templates-tbody').innerHTML = '<tr><td colspan="6" class="loading-state">Chưa có template. Xuất từ app rồi bấm "+ Thêm Template".</td></tr>';
    return;
  }
  $('templates-tbody').innerHTML = templates.map((t) => `
    <tr>
      <td><strong>${esc(t.name)}</strong>${t.description ? `<div class="small muted">${esc(t.description)}</div>` : ''}</td>
      <td class="small">${esc(templateSummary(t.stats))}</td>
      <td>${esc(t.customer_count)}</td>
      <td>v${esc(t.version)}</td>
      <td><div class="ago-text">${esc(ago(t.updated_at))}</div></td>
      <td style="text-align:right"><div class="row-actions">
        ${can('STAFF') ? `<button class="btn btn-sm btn-icon" data-action="menu" data-kind="template" data-id="${t.id}" aria-label="Thao tác khác" title="Thao tác khác">${DOTS_ICON}</button>` : ''}
      </div></td>
    </tr>`).join('');
}

// Đọc file .json xuất từ app (Săn bài Viral → Xuất template)
async function readTemplateFile() {
  const file = $('f-file')?.files?.[0];
  if (!file) return undefined;
  try {
    const data = JSON.parse(await file.text());
    if (data?.format !== 'phusocial-source-template') throw new Error();
    return data;
  } catch {
    showToast('File không phải template nguồn PhuSocial (.json xuất từ app)', 5000);
    throw new Error('bad file');
  }
}

function openTemplateForm(t = null) {
  openDialog({
    title: t ? `Sửa template: ${t.name}` : 'Thêm Template Nguồn',
    subtitle: t ? 'Chọn file mới để thay nội dung: máy khách sẽ tự bổ sung phần mới (không xoá gì của khách).' : '',
    fields: [
      { name: 'name', label: 'Tên template (VD: Công ty Y tế ABC)', value: t?.name, required: true },
      { name: 'description', label: 'Mô tả', type: 'textarea', value: t?.description },
      { name: 'file', label: t ? 'File template mới (bỏ trống nếu chỉ đổi tên)' : 'File template (.json)', type: 'file', required: !t },
    ],
    onSubmit: async (v) => {
      const data = await readTemplateFile();
      const body = { name: v.name, description: v.description };
      if (data) body.data = data;
      return t ? act('PATCH', `/api/admin/templates/${t.id}`, body) : act('POST', '/api/admin/templates', body);
    },
  });
  $('f-file')?.setAttribute('accept', '.json,application/json');
}
$('btn-add-template').addEventListener('click', () => openTemplateForm());

async function downloadTemplate(id) {
  const { template: t } = await api('GET', `/api/admin/templates/${id}`);
  const blob = new Blob([JSON.stringify(t.data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `template-${t.name.replace(/[^\p{L}\p{N}]+/gu, '-')}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ===== Admin =====
function renderAdmins(admins) {
  $('admins-tbody').innerHTML = admins.length ? admins.map((a) => `
    <tr>
      <td class="mono">${esc(a.username)}</td>
      <td>${esc(a.display_name)}</td>
      <td><span class="role-badge role-${esc(a.role)}">${esc(ROLE_LABEL[a.role])}</span></td>
      <td>${a.active ? '<span class="badge badge-active">Hoạt động</span>' : '<span class="badge badge-locked">Đã khóa</span>'}</td>
      <td>${a.last_login_at ? esc(ago(a.last_login_at)) : '<span class="muted">Chưa đăng nhập</span>'}</td>
      <td style="text-align:right"><div class="row-actions">
        <button class="btn btn-sm btn-secondary" data-action="edit-admin" data-id="${a.id}">Sửa</button>
        <button class="btn btn-sm btn-icon" data-action="menu" data-kind="admin" data-id="${a.id}" data-active="${a.active ? 1 : 0}" data-name="${esc(a.username)}" aria-label="Thao tác khác" title="Thao tác khác">${DOTS_ICON}</button>
      </div></td>
    </tr>`).join('')
    : '<tr><td colspan="6" class="loading-state">Chưa có tài khoản nào. Đang đăng nhập bằng Admin Secret — hãy tạo tài khoản cho bạn và nhân viên.</td></tr>';
}

// ===== Nhật ký =====
const LOG_LABEL = {
  ACTIVATE_BIND_HWID: 'Kích hoạt máy mới', ACTIVATE_REBIND_OK: 'Kích hoạt lại', ACTIVATE_HWID_MISMATCH: 'Thử dùng trên máy khác',
  ACTIVATE_FAIL_NOT_FOUND: 'Nhập key không tồn tại', ACTIVATE_BLOCKED_LOCKED: 'Key bị khóa cố kích hoạt', ACTIVATE_EXPIRED: 'Key hết hạn cố kích hoạt',
  HEARTBEAT_KILL_SWITCH_HIT: 'App bị đóng do khóa', ADMIN_CREATE_KEY: 'Tạo key', KILL_SWITCH_ACTIVATED: 'Khóa key', UNLOCKED: 'Mở khóa key',
  EXTEND: 'Gia hạn', UPDATE_PLAN: 'Đổi gói', RESET_HWID: 'Đổi máy', DELETE_KEY: 'Xóa key',
  CUSTOMER_CREATE: 'Thêm khách', CUSTOMER_UPDATE: 'Sửa khách', CUSTOMER_DELETE: 'Xóa khách',
  ADMIN_LOGIN: 'Đăng nhập', ADMIN_LOGIN_FAIL: 'Đăng nhập sai', ADMIN_CREATE: 'Tạo admin', ADMIN_UPDATE: 'Sửa admin', ADMIN_DELETE: 'Xóa admin',
};

function logLines(logs) {
  if (!logs.length) return '<div class="log-item muted">Chưa có hoạt động nào</div>';
  return logs.map((l) => {
    const cls = /KILL|LOCKED|MISMATCH|FAIL|DELETE/.test(l.action) ? 'kill' : /EXTEND|BIND|REBIND|CREATE/.test(l.action) ? 'active' : '';
    return `
      <div class="log-item ${cls}">
        <div>
          <strong>${esc(LOG_LABEL[l.action] || l.action)}</strong>
          ${l.license_key ? `<span class="mono" style="color:#60a5fa; margin-left:8px;">${esc(l.license_key)}</span>` : ''}
          ${l.details ? `<span class="muted" style="margin-left:6px;">${esc(l.details)}</span>` : ''}
        </div>
        <div class="small muted">${l.actor ? `${esc(l.actor)} • ` : ''}${l.ip ? `${esc(l.ip)} • ` : ''}${new Date(l.timestamp).toLocaleString('vi-VN')}</div>
      </div>`;
  }).join('');
}
const renderLogs = (logs) => { $('logs-container').innerHTML = logLines(logs); };

// ===== Hộp thoại dùng chung =====
let dialogSubmit = null;

function field(f) {
  const id = `f-${f.name}`;
  const common = `id="${id}" name="${esc(f.name)}" ${f.required ? 'required' : ''} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''}`;
  let input;
  if (f.type === 'select') {
    input = `<select ${common}>${f.options.map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(f.value ?? '') ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
  } else if (f.type === 'textarea') {
    input = `<textarea ${common} rows="2">${esc(f.value ?? '')}</textarea>`;
  } else if (f.type === 'presets') {
    input = `<div class="preset-pills" data-target="${esc(f.target)}">${f.options.map((o) => `<button type="button" class="preset-pill ${String(o.value) === String(f.value) ? 'active' : ''}" data-value="${esc(o.value)}">${esc(o.label)}</button>`).join('')}</div>`;
  } else {
    input = `<input type="${f.type || 'text'}" ${common} value="${esc(f.value ?? '')}" ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''} autocomplete="off">`;
  }
  return `<div class="form-group ${f.hidden ? 'hidden' : ''}" data-field="${esc(f.name)}"><label>${esc(f.label)}</label>${input}${f.hint ? `<div class="small muted" style="margin-top:4px">${esc(f.hint)}</div>` : ''}</div>`;
}

function openDialog({ title, subtitle = '', fields = [], html = '', submitLabel = 'Lưu', wide = false, onSubmit = null, onChange = null }) {
  $('dialog-title').textContent = title;
  $('dialog-subtitle').textContent = subtitle;
  $('dialog-body').innerHTML = fields.map(field).join('') + html;
  $('dialog-box').classList.toggle('modal-wide', wide);
  $('dialog-submit').textContent = submitLabel;
  $('dialog-submit').classList.toggle('hidden', !onSubmit);
  dialogSubmit = onSubmit;
  $('dialog').classList.remove('hidden');

  // Nút chọn nhanh ghi giá trị vào ô đích
  $('dialog-body').querySelectorAll('.preset-pills[data-target]').forEach((group) => {
    group.addEventListener('click', (e) => {
      const btn = e.target.closest('.preset-pill');
      if (!btn) return;
      group.querySelectorAll('.preset-pill').forEach((p) => p.classList.toggle('active', p === btn));
      $(`f-${group.dataset.target}`).value = btn.dataset.value;
      onChange?.();
    });
    // Gõ tay số ngày → nút chọn nhanh tương ứng sáng theo
    $(`f-${group.dataset.target}`)?.addEventListener('input', (e) => {
      group.querySelectorAll('.preset-pill').forEach((p) => p.classList.toggle('active', p.dataset.value === e.target.value.trim()));
    });
  });
  if (onChange) {
    $('dialog-body').addEventListener('input', onChange);
    $('dialog-body').addEventListener('change', onChange);
    onChange();
  }
  $('dialog-body').querySelector('input:not([type=hidden]), select')?.focus();
}

function closeDialog() {
  $('dialog').classList.add('hidden');
  const fresh = $('dialog-body').cloneNode(false); // bỏ listener cũ
  $('dialog-body').replaceWith(fresh);
  dialogSubmit = null;
}

const formValues = () => Object.fromEntries(new FormData($('dialog-form')).entries());

$('dialog-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!dialogSubmit) return;
  $('dialog-submit').disabled = true;
  try {
    await dialogSubmit(formValues());
    closeDialog();
  } catch {
    // act() đã báo lỗi
  } finally {
    $('dialog-submit').disabled = false;
  }
});
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-dialog-close]') || e.target.id === 'dialog') {
    closeDialog();
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('row-menu').classList.contains('hidden')) closeMenu();
  else if (!$('confirm').classList.contains('hidden')) settleConfirm(false);
  else closeDialog();
});

// ===== Hộp xác nhận =====
let confirmResolve = null;
function confirmBox({ title, message, okLabel = 'Đồng ý', danger = false }) {
  $('confirm-title').textContent = title;
  $('confirm-message').textContent = message;
  $('confirm-ok').textContent = okLabel;
  $('confirm-ok').className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
  $('confirm').classList.remove('hidden');
  $('confirm-cancel').focus();
  return new Promise((resolve) => { confirmResolve = resolve; });
}
function settleConfirm(ok) {
  $('confirm').classList.add('hidden');
  confirmResolve?.(ok);
  confirmResolve = null;
}
$('confirm-ok').addEventListener('click', () => settleConfirm(true));
$('confirm-cancel').addEventListener('click', () => settleConfirm(false));
$('confirm').addEventListener('click', (e) => { if (e.target.id === 'confirm') settleConfirm(false); });

// ===== Menu "⋯" của từng dòng =====
function menuItems(kind, el) {
  const id = el.dataset.id;
  const item = (action, label, extra = '') => `<button type="button" class="row-menu-item ${extra}" role="menuitem" data-action="${action}" data-id="${id}">${label}</button>`;
  const sep = '<div class="row-menu-sep"></div>';
  if (kind === 'license') {
    const l = licenses.find((x) => x.id === Number(id));
    if (!l) return '';
    return [
      l.hwid ? item('accounts', 'Tài khoản trong app') : '',
      item('plan', 'Đổi gói / ghi chú'),
      item('copy-key', 'Copy mã key'),
      l.hwid ? item('reset', 'Đổi máy (xóa HWID)') : '',
      sep,
      item('toggle', l.status === 'ACTIVE' ? 'Khóa key' : 'Mở khóa key', l.status === 'ACTIVE' ? 'danger' : ''),
      can('OWNER') ? item('delete-license', 'Xóa key', 'danger') : '',
    ].join('');
  }
  if (kind === 'customer') {
    return [
      item('edit-customer', 'Sửa thông tin'),
      item('create-for', 'Tạo key cho khách'),
      can('OWNER') ? sep + item('delete-customer', 'Xóa khách', 'danger') : '',
    ].join('');
  }
  if (kind === 'template') {
    return [
      item('edit-template', 'Sửa / thay file'),
      item('download-template', 'Tải file template'),
      can('OWNER') ? sep + item('delete-template', 'Xóa template', 'danger') : '',
    ].join('');
  }
  if (kind === 'admin') {
    const active = el.dataset.active === '1';
    return `<button type="button" class="row-menu-item ${active ? 'danger' : ''}" data-action="toggle-admin" data-id="${id}" data-active="${el.dataset.active}">${active ? 'Khóa tài khoản' : 'Mở khóa tài khoản'}</button>
      ${sep}<button type="button" class="row-menu-item danger" data-action="delete-admin" data-id="${id}" data-name="${esc(el.dataset.name)}">Xóa tài khoản</button>`;
  }
  return '';
}
function openMenu(el) {
  const menu = $('row-menu');
  if (menu.dataset.owner === `${el.dataset.kind}-${el.dataset.id}` && !menu.classList.contains('hidden')) { closeMenu(); return; }
  menu.innerHTML = menuItems(el.dataset.kind, el);
  menu.dataset.owner = `${el.dataset.kind}-${el.dataset.id}`;
  menu.classList.remove('hidden');
  const r = el.getBoundingClientRect();
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  const top = r.bottom + 6 + h > window.innerHeight ? r.top - h - 6 : r.bottom + 6;
  menu.style.top = `${Math.max(8, top)}px`;
  menu.style.left = `${Math.max(8, r.right - w)}px`;
}
function closeMenu() {
  $('row-menu').classList.add('hidden');
  $('row-menu').dataset.owner = '';
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('#row-menu, [data-action="menu"]')) closeMenu();
});
window.addEventListener('scroll', closeMenu, true);
window.addEventListener('resize', closeMenu);

const num = (v) => (v === '' || v === undefined ? undefined : Number(v));

// ===== Các thao tác =====
const DURATION_PRESETS = [
  { value: 30, label: '1 tháng' }, { value: 90, label: '3 tháng' }, { value: 180, label: '6 tháng' },
  { value: 365, label: '1 năm' }, { value: 9999, label: 'Vĩnh viễn' },
];

function openCreateLicense(customerId = '') {
  openDialog({
    title: 'Tạo License Key Mới',
    subtitle: 'Chọn khách có sẵn hoặc nhập khách mới',
    fields: [
      { name: 'customerId', label: 'Khách hàng', type: 'select', value: customerId,
        options: [{ value: '', label: '+ Khách mới' }, ...customers.map((c) => ({ value: c.id, label: `${c.name}${c.phone ? ` · ${c.phone}` : ''}` }))] },
      { name: 'clientName', label: 'Tên khách mới', placeholder: 'VD: Anh Minh - Agency Media' },
      { name: 'phone', label: 'SĐT', placeholder: 'Không bắt buộc' },
      { name: 'zalo', label: 'Zalo', placeholder: 'Không bắt buộc' },
      { name: 'durationPreset', label: 'Thời hạn', type: 'presets', target: 'durationDays', value: 90, options: DURATION_PRESETS },
      { name: 'durationDays', label: 'Số ngày', type: 'number', value: 90, min: 1, max: 9999, required: true, hint: '9999 = vĩnh viễn' },
      { name: 'maxAccounts', label: 'Số tài khoản tối đa', type: 'number', value: 20, min: 1, max: 1000, required: true, hint: 'Tính chung Via + Fanpage + TikTok + Threads' },
      { name: 'maxUsers', label: 'Số người dùng trong app', type: 'number', value: 1, min: 1, max: 100, required: true },
      { name: 'amount', label: 'Số tiền đã thu (đ)', type: 'number', value: 0, min: 0 },
      { name: 'notes', label: 'Ghi chú', placeholder: 'VD: CK Vietcombank' },
    ],
    submitLabel: 'Tạo Key',
    onChange: () => {
      const isNew = !$('f-customerId').value;
      ['clientName', 'phone', 'zalo'].forEach((n) => document.querySelector(`[data-field="${n}"]`).classList.toggle('hidden', !isNew));
    },
    onSubmit: async (v) => {
      const data = await act('POST', '/api/admin/licenses/create', {
        customerId: v.customerId ? Number(v.customerId) : undefined,
        clientName: v.clientName, phone: v.phone, zalo: v.zalo,
        durationDays: num(v.durationDays), maxAccounts: num(v.maxAccounts), maxUsers: num(v.maxUsers),
        amount: num(v.amount) || 0, notes: v.notes,
      });
      navigator.clipboard?.writeText(data.licenseKey).catch(() => {});
      showToast(`Đã tạo key ${data.licenseKey} (đã copy)`, 6000);
    },
  });
}
$('btn-open-create').addEventListener('click', () => openCreateLicense());

function openExtend(l) {
  const preview = () => {
    const days = Number($('f-days').value);
    const target = $('extend-preview');
    if ($('f-days').value === 'lifetime') { target.textContent = `${dateVi(l.expires_at) || 'Vĩnh viễn'} → Vĩnh viễn`; return; }
    if (!Number.isInteger(days) || days < 1) { target.textContent = ''; return; }
    const base = Math.max(Date.now(), l.expires_at ? new Date(l.expires_at).getTime() : Date.now());
    target.textContent = `Hạn hiện tại: ${dateVi(l.expires_at) || '—'}  →  Hạn mới: ${new Date(base + days * DAY_MS).toLocaleDateString('vi-VN')}`;
  };
  openDialog({
    title: `Gia hạn: ${l.customer_name || l.client_name}`,
    subtitle: 'Cộng từ hạn hiện tại (đã hết hạn thì tính từ hôm nay). App khách đang mở tự nhận hạn mới trong 3 phút.',
    fields: [
      { name: 'preset', label: 'Thêm thời hạn', type: 'presets', target: 'days', value: 30,
        options: [{ value: 30, label: '+1 tháng' }, { value: 90, label: '+3 tháng' }, { value: 365, label: '+1 năm' }, { value: 'lifetime', label: 'Vĩnh viễn' }] },
      { name: 'days', label: 'Hoặc nhập số ngày', type: 'text', value: 30, required: true },
      { name: 'amount', label: 'Số tiền đã thu (đ)', type: 'number', value: 0, min: 0 },
      { name: 'note', label: 'Ghi chú thanh toán', placeholder: 'VD: CK Vietcombank 25/10' },
    ],
    html: '<p id="extend-preview" class="extend-preview"></p>',
    submitLabel: 'Xác Nhận Gia Hạn',
    onChange: preview,
    onSubmit: (v) => act('POST', `/api/admin/licenses/${l.id}/extend`,
      v.days === 'lifetime' ? { lifetime: true, amount: num(v.amount) || 0, note: v.note } : { days: Number(v.days), amount: num(v.amount) || 0, note: v.note }),
  });
}

function openPlan(l) {
  openDialog({
    title: `Gói của ${l.customer_name || l.client_name}`,
    subtitle: `Key ${l.license_key}. App khách nhận giới hạn mới trong 3 phút.`,
    fields: [
      { name: 'maxAccounts', label: 'Số tài khoản tối đa', type: 'number', value: l.max_accounts, min: 1, max: 1000, required: true },
      { name: 'maxUsers', label: 'Số người dùng trong app', type: 'number', value: l.max_users || 1, min: 1, max: 100, required: true },
      { name: 'customerId', label: 'Thuộc khách hàng', type: 'select', value: l.customer_id, options: customers.map((c) => ({ value: c.id, label: c.name })) },
      { name: 'notes', label: 'Ghi chú', value: l.notes || '' },
    ],
    onSubmit: (v) => act('PATCH', `/api/admin/licenses/${l.id}`, {
      maxAccounts: num(v.maxAccounts), maxUsers: num(v.maxUsers), customerId: Number(v.customerId), notes: v.notes,
    }),
  });
}

function openCustomerForm(c = null) {
  openDialog({
    title: c ? `Sửa: ${c.name}` : 'Thêm Khách Hàng',
    fields: [
      { name: 'name', label: 'Tên khách / đơn vị', value: c?.name, required: true },
      { name: 'phone', label: 'SĐT', value: c?.phone },
      { name: 'zalo', label: 'Zalo', value: c?.zalo },
      { name: 'email', label: 'Email', type: 'email', value: c?.email },
      { name: 'notes', label: 'Ghi chú', type: 'textarea', value: c?.notes },
      { name: 'template_id', label: 'Template nguồn', type: 'select', value: c?.template_id ?? '',
        options: [{ value: '', label: 'Không dùng template' }, ...templates.map((t) => ({ value: t.id, label: t.name }))],
        hint: 'App của khách tự nạp sẵn tuyến + nguồn của template này (bổ sung, không xoá dữ liệu khách).' },
    ],
    onSubmit: (v) => {
      const body = { ...v, template_id: v.template_id ? Number(v.template_id) : null };
      return c ? act('PATCH', `/api/admin/customers/${c.id}`, body) : act('POST', '/api/admin/customers', body);
    },
  });
}
$('btn-add-customer').addEventListener('click', () => openCustomerForm());

async function openCustomerDetail(id) {
  try {
    const { customer: c, licenses: keys, payments, logs } = await api('GET', `/api/admin/customers/${id}`);
    const total = payments.reduce((s, p) => s + (p.amount || 0), 0);
    openDialog({
      title: c.name,
      subtitle: [c.phone && `SĐT ${c.phone}`, c.zalo && `Zalo ${c.zalo}`, c.email].filter(Boolean).join(' · ') || 'Chưa có thông tin liên hệ',
      wide: true,
      html: `
        ${c.notes ? `<p class="muted">${esc(c.notes)}</p>` : ''}
        <div class="section-header"><h3>Key (${keys.length})</h3>
          ${can('STAFF') ? `<button type="button" class="btn btn-sm btn-primary" data-action="create-for" data-id="${c.id}">+ Tạo key cho khách</button>` : ''}</div>
        <table class="licenses-table compact"><thead><tr><th>Key</th><th>Gói</th><th>Trạng thái</th><th>Hạn</th><th>Online</th><th>Máy</th></tr></thead><tbody>
          ${keys.map((l) => `<tr><td class="mono">${esc(l.license_key)}</td><td class="small">${esc(l.max_accounts)} TK · ${esc(l.max_users || 1)} người</td>
            <td>${statusBadge(l)}</td><td>${expiryCell(l)}</td>
            <td class="small">${l.last_ping_at ? (isOnline(l.last_ping_at) ? '<span class="text-success">● Online</span>' : esc(ago(l.last_ping_at))) : '—'}${l.last_ip ? `<br><span class="muted">${esc(l.last_ip)}</span>` : ''}</td>
            <td class="small">${esc(osLabel(l.client_os))}${l.app_version ? ` v${esc(l.app_version)}` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Chưa có key</td></tr>'}
        </tbody></table>
        <div class="section-header"><h3>Thanh toán · tổng ${money(total)}</h3></div>
        <table class="licenses-table compact"><thead><tr><th>Ngày</th><th>Key</th><th>Số tiền</th><th>Thời hạn</th><th>Ghi chú</th><th>Người thu</th></tr></thead><tbody>
          ${payments.map((p) => `<tr><td class="small">${esc(new Date(p.created_at).toLocaleString('vi-VN'))}</td><td class="mono small">${esc(p.license_key || '')}</td>
            <td>${money(p.amount)}</td><td class="small">${p.days ? `+${esc(p.days)} ngày` : 'Vĩnh viễn'}</td><td class="small">${esc(p.note || '')}</td><td class="small">${esc(p.actor || '')}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Chưa có thanh toán</td></tr>'}
        </tbody></table>
        <div class="section-header"><h3>Hoạt động</h3></div>
        <div class="logs-container short">${logLines(logs)}</div>`,
    });
  } catch (err) {
    showToast(err.message);
  }
}

function openAdminForm(a = null) {
  openDialog({
    title: a ? `Sửa: ${a.username}` : 'Thêm Tài Khoản Admin',
    subtitle: a ? 'Để trống mật khẩu nếu không đổi. Đổi mật khẩu / quyền sẽ đăng xuất các phiên đang mở của tài khoản này.' : '',
    fields: [
      ...(a ? [] : [{ name: 'username', label: 'Tên đăng nhập', placeholder: 'chữ thường, số, . _ -', required: true }]),
      { name: 'displayName', label: 'Tên hiển thị', value: a?.display_name },
      { name: 'role', label: 'Quyền', type: 'select', value: a?.role || 'STAFF',
        options: [{ value: 'STAFF', label: 'Nhân viên' }, { value: 'VIEWER', label: 'Chỉ xem' }, { value: 'OWNER', label: 'Chủ (toàn quyền)' }] },
      { name: 'password', label: a ? 'Mật khẩu mới' : 'Mật khẩu (tối thiểu 8 ký tự)', type: 'password', required: !a },
    ],
    onSubmit: (v) => {
      const body = { displayName: v.displayName, role: v.role };
      if (v.password) body.password = v.password;
      if (!a) body.username = v.username;
      return a ? act('PATCH', `/api/admin/admins/${a.id}`, body) : act('POST', '/api/admin/admins', body);
    },
  });
}
$('btn-add-admin').addEventListener('click', () => openAdminForm());

// ===== Tài khoản trong app khách =====
// App bản mới báo danh sách tài khoản mỗi phút và nhận lệnh admin gửi xuống (mật khẩu không bao giờ gửi lên).
let accountsView = null; // { l, timer }
const CMD_STATUS = {
  PENDING: ['Chờ app nhận', 'badge-subtle'],
  SENT: ['App đang chạy', 'badge-subtle'],
  DONE: ['Xong', 'badge-active'],
  FAILED: ['Lỗi', 'badge-locked'],
  CANCELLED: ['Đã huỷ', 'badge-expired'],
};

function stopAccountsPoll() {
  if (accountsView) clearInterval(accountsView.timer);
  accountsView = null;
}

function randomPassword() {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = crypto.getRandomValues(new Uint32Array(10));
  return Array.from(buf, (n) => chars[n % chars.length]).join('');
}

function openAccounts(l) {
  stopAccountsPoll();
  openDialog({
    title: `Tài khoản trong app · ${l.customer_name || l.client_name}`,
    subtitle: `Key ${l.license_key}. Lệnh tới app khách trong khoảng 1 phút.`,
    wide: true,
    html: '<div id="acc-body" class="muted">Đang tải…</div>',
  });
  accountsView = { l, timer: setInterval(refreshAccounts, 5000) };
  refreshAccounts();
}

async function refreshAccounts() {
  const box = $('acc-body');
  if (!accountsView || !box || $('dialog').classList.contains('hidden')) { stopAccountsPoll(); return; }
  const { l } = accountsView;
  let d;
  try {
    d = await api('GET', `/api/admin/licenses/${l.id}/accounts`);
  } catch (err) {
    box.textContent = err.message;
    return;
  }
  if (!$('acc-body') || !accountsView) return;
  // Chỉ vẽ lại khi dữ liệu đổi (hoặc mỗi phút để cập nhật "x phút trước"), tránh nút nhảy lúc đang bấm
  const sig = JSON.stringify(d) + Math.floor(Date.now() / 60000);
  if (accountsView.sig === sig) return;
  accountsView.sig = sig;
  const staff = can('STAFF');
  const fresh = d.reportedAt && Date.now() - new Date(d.reportedAt).getTime() < 3 * 60000;
  const status = d.reportedAt
    ? `<span class="${fresh ? 'text-success' : 'muted'}">${fresh ? '● ' : ''}App báo lên ${esc(ago(d.reportedAt))}</span>`
    : '<span class="muted">App khách chưa báo danh sách. Khách cần cập nhật app bản mới và đang mở app.</span>';
  const users = d.users.map((u) => `<tr>
      <td><div class="mono">${esc(u.login)}</div>${u.displayName && u.displayName !== u.login ? `<div class="small muted">${esc(u.displayName)}</div>` : ''}</td>
      <td class="small">${u.role === 'OWNER' ? 'Chủ' : 'Nhân viên'}</td>
      <td>${u.disabled ? '<span class="badge badge-locked"><span class="badge-dot"></span>Đã khoá</span>' : '<span class="badge badge-active"><span class="badge-dot"></span>Hoạt động</span>'}</td>
      <td class="small">${u.lastLoginAt ? esc(ago(u.lastLoginAt)) : '<span class="muted">—</span>'}</td>
      <td class="actions-cell">${staff ? `
        <button type="button" class="btn btn-sm btn-secondary" data-action="acc-reset" data-id="${l.id}" data-user="${esc(u.id)}" data-login="${esc(u.login)}">Đặt lại mật khẩu</button>
        ${u.role === 'OWNER' ? '' : `<button type="button" class="btn btn-sm btn-secondary" data-action="acc-toggle" data-id="${l.id}" data-user="${esc(u.id)}" data-login="${esc(u.login)}" data-disabled="${u.disabled ? 1 : 0}">${u.disabled ? 'Mở khoá' : 'Khoá'}</button>`}` : ''}
      </td></tr>`).join('')
    || `<tr><td colspan="5" class="muted">${d.reportedAt ? 'App chưa có tài khoản nào (khách chưa tạo tài khoản Chủ)' : 'Chưa có dữ liệu'}</td></tr>`;
  const cmds = d.commands.map((c) => {
    const [label, cls] = CMD_STATUS[c.status] || [c.status, 'badge-subtle'];
    return `<tr><td class="small">${esc(c.summary || c.type)}${c.result ? `<div class="muted">${esc(c.result)}</div>` : ''}</td>
      <td><span class="badge ${cls}">${esc(label)}</span></td>
      <td class="small">${esc(c.actor || '')}</td>
      <td class="small">${esc(ago(c.created_at))}</td>
      <td class="actions-cell">${staff && c.status === 'PENDING' ? `<button type="button" class="btn btn-sm btn-secondary" data-action="acc-cancel" data-id="${l.id}" data-cmd="${esc(c.id)}">Huỷ</button>` : ''}</td></tr>`;
  }).join('');
  box.className = '';
  box.innerHTML = `
    <div class="small" style="margin-bottom:10px">${status}</div>
    <div class="section-header"><h3>Tài khoản (${d.users.length})</h3>
      ${staff ? `<button type="button" class="btn btn-sm btn-primary" data-action="acc-add" data-id="${l.id}">+ Thêm tài khoản</button>` : ''}</div>
    <table class="licenses-table compact"><thead><tr><th>Tên đăng nhập</th><th>Vai trò</th><th>Trạng thái</th><th>Đăng nhập gần nhất</th><th></th></tr></thead>
      <tbody>${users}</tbody></table>
    <p class="small muted" style="margin:8px 0 0">Mật khẩu được mã hoá trên máy khách nên không xem được. Đặt mật khẩu mới rồi gửi cho khách.</p>
    ${cmds ? `<div class="section-header"><h3>Lệnh gần đây</h3></div>
    <table class="licenses-table compact"><thead><tr><th>Thao tác</th><th>Trạng thái</th><th>Người làm</th><th>Lúc</th><th></th></tr></thead>
      <tbody>${cmds}</tbody></table>` : ''}`;
}

function sendAccountCommand(l, body) {
  return act('POST', `/api/admin/licenses/${l.id}/accounts/commands`, body)
    .then(() => setTimeout(() => openAccounts(l), 0));
}

function openAccountPassword(l, userId, login) {
  openDialog({
    title: `Đặt lại mật khẩu ${login}`,
    subtitle: 'Mật khẩu mới được copy sẵn để bạn gửi cho khách.',
    fields: [{ name: 'password', label: 'Mật khẩu mới', value: randomPassword(), required: true, hint: 'Tối thiểu 6 ký tự.' }],
    submitLabel: 'Đặt lại',
    onSubmit: (v) => {
      navigator.clipboard?.writeText(v.password).catch(() => {});
      return sendAccountCommand(l, { type: 'RESET_PASSWORD', userId, password: v.password });
    },
  });
}

function openAccountCreate(l) {
  openDialog({
    title: 'Thêm tài khoản vào app khách',
    subtitle: 'Thông tin đăng nhập được copy sẵn để bạn gửi cho khách.',
    fields: [
      { name: 'login', label: 'Tên đăng nhập', placeholder: 'chữ thường, số, . _ -', required: true },
      { name: 'displayName', label: 'Tên hiển thị' },
      { name: 'password', label: 'Mật khẩu', value: randomPassword(), required: true, hint: 'Tối thiểu 6 ký tự. App chưa có tài khoản nào thì tài khoản này là Chủ.' },
    ],
    submitLabel: 'Thêm',
    onSubmit: (v) => {
      navigator.clipboard?.writeText(`Tên đăng nhập: ${v.login.trim().toLowerCase()}\nMật khẩu: ${v.password}`).catch(() => {});
      return sendAccountCommand(l, { type: 'CREATE_USER', login: v.login, displayName: v.displayName, password: v.password });
    },
  });
}

// Mọi nút trong bảng / hộp thoại dùng data-action (không nhét dữ liệu vào onclick)
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const id = Number(el.dataset.id);
  const l = licenses.find((x) => x.id === id);
  const c = customers.find((x) => x.id === id);
  if (el.dataset.action === 'menu') { openMenu(el); return; }
  if (el.closest('#row-menu')) closeMenu();
  const who = l ? (l.customer_name || l.client_name) : '';
  switch (el.dataset.action) {
    case 'copy':
      navigator.clipboard?.writeText(el.dataset.value).then(() => showToast(`Đã copy ${el.dataset.value}`));
      break;
    case 'copy-key':
      navigator.clipboard?.writeText(l.license_key).then(() => showToast(`Đã copy ${l.license_key}`));
      break;
    case 'extend': openExtend(l); break;
    case 'accounts': openAccounts(l); break;
    case 'acc-add': openAccountCreate(l); break;
    case 'acc-reset': openAccountPassword(l, Number(el.dataset.user), el.dataset.login); break;
    case 'acc-toggle': {
      const disable = el.dataset.disabled !== '1';
      if (disable && !(await confirmBox({
        title: `Khoá tài khoản ${el.dataset.login}?`,
        message: 'Người này sẽ không đăng nhập được vào app cho tới khi mở khoá.',
        okLabel: 'Khoá', danger: true,
      }))) return;
      sendAccountCommand(l, { type: 'SET_DISABLED', userId: Number(el.dataset.user), disabled: disable }).catch(() => {});
      break;
    }
    case 'acc-cancel':
      api('DELETE', `/api/admin/licenses/${id}/accounts/commands/${el.dataset.cmd}`)
        .then((r) => { showToast(r.message); refreshAccounts(); })
        .catch((err) => showToast(err.message, 5000));
      break;
    case 'plan': openPlan(l); break;
    case 'toggle':
      if (l.status === 'ACTIVE' && !(await confirmBox({
        title: `Khóa key của ${who}?`,
        message: 'App của khách sẽ tự đóng trong vòng 3 phút. Bạn có thể mở khóa lại bất cứ lúc nào.',
        okLabel: 'Khóa key', danger: true,
      }))) return;
      act('POST', `/api/admin/licenses/${id}/toggle`).catch(() => {});
      break;
    case 'reset':
      if (await confirmBox({
        title: `Đổi máy cho ${who}?`,
        message: 'Mã máy hiện tại sẽ bị xóa. Máy cũ mất quyền, khách nhập lại key trên máy mới để kích hoạt.',
        okLabel: 'Đổi máy',
      })) act('POST', `/api/admin/licenses/${id}/reset-hwid`).catch(() => {});
      break;
    case 'delete-license':
      if (await confirmBox({
        title: 'Xóa vĩnh viễn key này?',
        message: `Key ${l.license_key} của ${who} sẽ bị xóa và không khôi phục được. App của khách sẽ ngừng hoạt động.`,
        okLabel: 'Xóa key', danger: true,
      })) act('DELETE', `/api/admin/licenses/${id}`).catch(() => {});
      break;
    case 'customer': openCustomerDetail(id); break;
    case 'edit-customer': openCustomerForm(c); break;
    case 'delete-customer':
      if (await confirmBox({
        title: `Xóa khách ${c.name}?`,
        message: 'Thông tin khách hàng sẽ bị xóa và không khôi phục được.',
        okLabel: 'Xóa khách', danger: true,
      })) act('DELETE', `/api/admin/customers/${id}`).catch(() => {});
      break;
    case 'create-for': closeDialog(); openCreateLicense(id); break;
    case 'edit-template': openTemplateForm(templates.find((t) => t.id === id)); break;
    case 'download-template': downloadTemplate(id).catch((err) => showToast(err.message)); break;
    case 'delete-template': {
      const t = templates.find((x) => x.id === id);
      if (await confirmBox({
        title: `Xóa template ${t?.name}?`,
        message: `${t?.customer_count || 0} khách đang dùng sẽ được bỏ gán. Dữ liệu đã nạp vào máy khách vẫn giữ nguyên.`,
        okLabel: 'Xóa template', danger: true,
      })) act('DELETE', `/api/admin/templates/${id}`).catch(() => {});
      break;
    }
    case 'edit-admin': {
      const { admins } = await api('GET', '/api/admin/admins');
      openAdminForm(admins.find((a) => a.id === id));
      break;
    }
    case 'toggle-admin':
      if (el.dataset.active === '1' && !(await confirmBox({
        title: 'Khóa tài khoản admin này?',
        message: 'Tài khoản sẽ bị đăng xuất và không đăng nhập được cho tới khi mở khóa.',
        okLabel: 'Khóa tài khoản', danger: true,
      }))) return;
      act('PATCH', `/api/admin/admins/${id}`, { active: el.dataset.active !== '1' }).catch(() => {});
      break;
    case 'delete-admin':
      if (await confirmBox({
        title: `Xóa tài khoản ${el.dataset.name}?`,
        message: 'Tài khoản sẽ bị xóa vĩnh viễn và không khôi phục được.',
        okLabel: 'Xóa tài khoản', danger: true,
      })) act('DELETE', `/api/admin/admins/${id}`).catch(() => {});
      break;
    default:
  }
});

// Tự làm mới để thấy khách online
setInterval(() => {
  const idle = $('dialog').classList.contains('hidden') && $('confirm').classList.contains('hidden') && $('row-menu').classList.contains('hidden');
  if (auth && idle) reloadAll();
}, 30000);

if (auth) enterDashboard();
