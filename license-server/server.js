const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { openDb } = require('./db');

require('dotenv').config({ path: path.join(__dirname, '.env') });

const app = express();

// Express 4 không tự bắt lỗi của handler async → bọc để lỗi DB trả 500 thay vì treo request
for (const method of ['get', 'post', 'patch', 'put', 'delete']) {
  const original = app[method].bind(app);
  app[method] = (route, ...handlers) => (handlers.length === 0 ? original(route) : original(route, ...handlers.map((h) =>
    typeof h === 'function' && h.length < 4
      ? (req, res, next) => { try { Promise.resolve(h(req, res, next)).catch(next); } catch (e) { next(e); } }
      : h)));
}
const PORT = process.env.PORT || 5050;
const ADMIN_SECRET = process.env.ADMIN_SECRET || '';
if (ADMIN_SECRET.length < 12) {
  console.error('[License Server] Thiếu ADMIN_SECRET (>= 12 ký tự). Đặt trong license-server/.env hoặc biến môi trường.');
  process.exit(1);
}

// Token offline hợp lệ bao lâu kể từ lần ping thành công cuối (mặc định 72h)
const TOKEN_TTL_SECONDS = Number(process.env.TOKEN_TTL_HOURS || 72) * 3600;

// Khóa ký Ed25519: ưu tiên env LICENSE_PRIVATE_KEY (PEM), không có thì đọc/tạo keys/private.pem
const keysDir = path.join(__dirname, 'keys');
function loadSigningKey() {
  if (process.env.LICENSE_PRIVATE_KEY) {
    return crypto.createPrivateKey(process.env.LICENSE_PRIVATE_KEY.replace(/\\n/g, '\n'));
  }
  const privPath = path.join(keysDir, 'private.pem');
  if (!fs.existsSync(privPath)) {
    fs.mkdirSync(keysDir, { recursive: true });
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    fs.writeFileSync(privPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    console.log('[License Server] Đã tạo khóa ký mới: keys/private.pem (GIỮ BÍ MẬT, sao lưu cẩn thận)');
  }
  return crypto.createPrivateKey(fs.readFileSync(privPath));
}
const signingKey = loadSigningKey();
const PUBLIC_KEY_B64URL = crypto.createPublicKey(signingKey).export({ format: 'jwk' }).x;
fs.mkdirSync(keysDir, { recursive: true });
fs.writeFileSync(path.join(keysDir, 'public.b64'), PUBLIC_KEY_B64URL);

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

// Token = base64url(payload JSON) + "." + base64url(chữ ký Ed25519 trên bytes payload)
function issueToken(license, hwid) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({
    v: 1,
    key: license.license_key,
    hwid,
    client: license.client_name,
    maxAccounts: license.max_accounts,
    maxUsers: license.max_users || 1,
    licenseExp: license.expires_at ? Math.floor(new Date(license.expires_at).getTime() / 1000) : null,
    iat: now,
    exp: now + TOKEN_TTL_SECONDS,
  }));
  return `${b64url(payload)}.${b64url(crypto.sign(null, payload, signingKey))}`;
}

// Chỉ tin X-Forwarded-For khi chạy sau reverse proxy. TRUST_PROXY = số lớp proxy.
// Render: client → Cloudflare → load balancer 10.x → proxy cục bộ ::1 = 3 lớp
// (đo bằng /api/client-ip). Tin đúng 3 lớp → lấy IP thật, khách không giả được qua X-Forwarded-For.
const trustProxy = process.env.TRUST_PROXY || (process.env.RENDER ? '3' : '');
if (trustProxy) app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);

// Client API được gọi từ Rust (không qua trình duyệt) nên không cần CORS; chỉ mở cho trang admin
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173')
  .split(',').map(s => s.trim()).filter(Boolean);
app.use(cors({ origin: allowedOrigins }));
// Template nguồn (tuyến + hàng trăm URL) lớn hơn nhiều so với request key thông thường
const smallJson = express.json({ limit: '16kb' });
const largeJson = express.json({ limit: '5mb' });
app.use((req, res, next) => (req.path.startsWith('/api/admin/templates') ? largeJson : smallJson)(req, res, next));

// Rate limit đơn giản theo IP (in-memory)
function rateLimit(max, windowMs) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const entry = hits.get(req.ip) || { count: 0, reset: now + windowMs };
    if (now > entry.reset) { entry.count = 0; entry.reset = now + windowMs; }
    entry.count++;
    hits.set(req.ip, entry);
    if (hits.size > 10000) hits.clear();
    if (entry.count > max) {
      return res.status(429).json({ success: false, valid: false, message: 'Quá nhiều yêu cầu, thử lại sau ít phút.' });
    }
    next();
  };
}

// Hàm lấy IP thật của client (hỗ trợ cả qua Cloudflare, reverse proxy, gateway và kết nối trực tiếp)
function getClientIp(req) {
  const forwarded = req.get('cf-connecting-ip') || req.get('x-real-ip') || req.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0].trim();
    if (first && first !== 'unknown') return first;
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

// Chế độ Proxy Gateway: Nếu chạy trên Render (hoặc có FORWARD_TARGET), chuyển tiếp toàn bộ /api sang VPS cố định
const FORWARD_TARGET = process.env.FORWARD_TARGET || (process.env.RENDER ? 'http://42.96.18.219:5050' : '');
if (FORWARD_TARGET) {
  const target = FORWARD_TARGET.replace(/\/+$/, '');
  console.log(`[License Server] Chế độ Gateway: Chuyển tiếp /api tới VPS cố định: ${target}`);
  app.use('/api', async (req, res) => {
    try {
      const url = `${target}${req.originalUrl}`;
      const headers = { ...req.headers };
      delete headers.host;
      const clientIp = getClientIp(req);
      headers['x-forwarded-for'] = clientIp;
      headers['x-real-ip'] = clientIp;
      const opts = {
        method: req.method,
        headers,
      };
      if (['POST', 'PUT', 'PATCH'].includes(req.method) && req.body && Object.keys(req.body).length > 0) {
        opts.body = JSON.stringify(req.body);
        headers['content-type'] = 'application/json';
      }
      const upstream = await fetch(url, opts);
      res.status(upstream.status);
      upstream.headers.forEach((val, key) => {
        if (!['transfer-encoding', 'content-encoding'].includes(key.toLowerCase())) {
          res.setHeader(key, val);
        }
      });
      const data = await upstream.arrayBuffer();
      res.send(Buffer.from(data));
    } catch (err) {
      console.error('[Forward Error]', err);
      res.status(502).json({ success: false, message: 'Lỗi kết nối tới VPS License Server' });
    }
  });
}

app.use('/admin', express.static(path.join(__dirname, 'public')));

// Chẩn đoán: người gọi xem IP server nhận được của chính mình (kiểm tra cấu hình proxy)
app.get('/api/client-ip', (req, res) => {
  res.json({
    ip: req.ip,
    ips: req.ips,
    socket: req.socket.remoteAddress,
    xff: req.get('x-forwarded-for') || null,
    cfConnectingIp: req.get('cf-connecting-ip') || null,
    trueClientIp: req.get('true-client-ip') || null,
    xRealIp: req.get('x-real-ip') || null,
  });
});

// Database: Turso khi có TURSO_DATABASE_URL, không thì file SQLite cục bộ (xem db.js)
const db = openDb();

async function initDb() {
  if (!db.remote) {
    await db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
    `);
  }
  await db.exec(`
    CREATE TABLE IF NOT EXISTS licenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      license_key TEXT UNIQUE NOT NULL,
      client_name TEXT NOT NULL,
      hwid TEXT,
      status TEXT DEFAULT 'ACTIVE', -- ACTIVE, LOCKED, EXPIRED
      duration_days INTEGER DEFAULT 30,
      max_accounts INTEGER DEFAULT 10,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME,
      last_ping_at DATETIME,
      last_ip TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_licenses_key ON licenses(license_key);
    CREATE INDEX IF NOT EXISTS idx_licenses_hwid ON licenses(hwid);
    CREATE INDEX IF NOT EXISTS idx_licenses_status ON licenses(status);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      license_key TEXT,
      action TEXT,
      hwid TEXT,
      ip TEXT,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      details TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_audit_key ON audit_logs(license_key);
  `);

  // Cột thêm sau: hệ điều hành + phiên bản app của khách (DB cũ tự được bổ sung)
  const licenseColumns = (await db.prepare('PRAGMA table_info(licenses)').all()).map((c) => c.name);
  for (const [col, type] of [['client_os', 'TEXT'], ['app_version', 'TEXT']]) {
    if (!licenseColumns.includes(col)) await db.exec(`ALTER TABLE licenses ADD COLUMN ${col} ${type}`);
  }
}

// clientInfo do app khách tự gửi → chỉ nhận chuỗi ngắn, ký tự an toàn
function clientField(value) {
  return typeof value === 'string' ? value.replace(/[^\w .\-]/g, '').slice(0, 32) : null;
}

// Helper to log audit events
// actor: tài khoản admin thực hiện (null = do app khách gửi lên)
async function logAudit(licenseKey, action, hwid, ip, details = '', actor = null) {
  try {
    await db.prepare(`
      INSERT INTO audit_logs (license_key, action, hwid, ip, details, actor)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(licenseKey, action, hwid, ip, details, actor);
  } catch (err) {
    console.error('Audit log error:', err.message);
  }
}

// Generate formatted key: ZTR-XXXX-XXXX-XXXX
function generateLicenseKey(prefix = 'ZTR') {
  const seg1 = crypto.randomBytes(2).toString('hex').toUpperCase();
  const seg2 = crypto.randomBytes(2).toString('hex').toUpperCase();
  const seg3 = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${seg1}-${seg2}-${seg3}`;
}


// ==========================================
// 1. CLIENT API (App gọi để kích hoạt & ping)
// ==========================================

/**
 * Kích hoạt bản quyền cho thiết bị
 * POST /api/license/activate
 * Body: { licenseKey, hwid, clientInfo }
 */
app.post('/api/license/activate', rateLimit(20, 10 * 60 * 1000), async (req, res) => {
  const licenseKey = req.body.licenseKey || req.body.key;
  const { hwid, clientInfo } = req.body;
  const ip = getClientIp(req);

  if (typeof licenseKey !== 'string' || typeof hwid !== 'string' || !licenseKey.trim() || !hwid.trim() || hwid.length > 64) {
    return res.status(400).json({ success: false, message: 'Thiếu mã License Key hoặc mã HWID thiết bị' });
  }

  const findStmt = db.prepare('SELECT * FROM licenses WHERE license_key = ?');
  const license = await findStmt.get(licenseKey.trim().toUpperCase());

  if (!license) {
    logAudit(licenseKey, 'ACTIVATE_FAIL_NOT_FOUND', hwid, ip);
    return res.status(404).json({ success: false, message: 'Mã License Key không tồn tại trên hệ thống' });
  }

  if (license.status === 'LOCKED') {
    logAudit(licenseKey, 'ACTIVATE_BLOCKED_LOCKED', hwid, ip);
    return res.status(403).json({ success: false, message: 'Bản quyền này đã bị khóa từ xa bởi quản trị viên!' });
  }

  // Kiểm tra hạn sử dụng
  if (license.expires_at) {
    const expireTime = new Date(license.expires_at).getTime();
    if (Date.now() > expireTime) {
      await db.prepare("UPDATE licenses SET status = 'EXPIRED' WHERE id = ?").run(license.id);
      logAudit(licenseKey, 'ACTIVATE_EXPIRED', hwid, ip);
      return res.status(403).json({ success: false, message: 'Mã License Key đã hết hạn sử dụng' });
    }
  }

  // Kiểm tra khóa cứng phần cứng (HWID Lock)
  if (!license.hwid) {
    // Kích hoạt lần đầu trên máy này -> khóa cứng HWID
    const updateStmt = db.prepare(`
      UPDATE licenses 
      SET hwid = ?, last_ping_at = CURRENT_TIMESTAMP, last_ip = ?, client_os = ?, app_version = ?
      WHERE id = ?
    `);
    await updateStmt.run(hwid.trim(), ip, clientField(clientInfo?.os), clientField(clientInfo?.app), license.id);
    logAudit(licenseKey, 'ACTIVATE_BIND_HWID', hwid, ip, `Bound to machine: ${JSON.stringify(clientInfo || {})}`);
    
    return res.json({
      success: true,
      token: issueToken(license, hwid.trim()),
      message: 'Kích hoạt bản quyền thành công!',
      clientName: license.client_name,
      status: 'ACTIVE',
      expiresAt: license.expires_at,
      maxAccounts: license.max_accounts,
    maxUsers: license.max_users || 1,
    });
  }

  // Máy đã từng kích hoạt: kiểm tra HWID có khớp không
  if (license.hwid !== hwid.trim()) {
    logAudit(licenseKey, 'ACTIVATE_HWID_MISMATCH', hwid, ip, `Key belongs to ${license.hwid}, attempted by ${hwid}`);
    return res.status(403).json({
      success: false,
      message: 'License Key này đã được gắn với máy tính khác! Không thể kích hoạt trên thiết bị này. Vui lòng liên hệ Admin để đổi máy.',
    });
  }

  // Cùng máy kích hoạt lại
  await db.prepare('UPDATE licenses SET last_ping_at = CURRENT_TIMESTAMP, last_ip = ?, client_os = ?, app_version = ? WHERE id = ?')
    .run(ip, clientField(clientInfo?.os), clientField(clientInfo?.app), license.id);
  logAudit(licenseKey, 'ACTIVATE_REBIND_OK', hwid, ip);

  return res.json({
    success: true,
    token: issueToken(license, hwid.trim()),
    message: 'Xác thực bản quyền thành công!',
    clientName: license.client_name,
    status: 'ACTIVE',
    expiresAt: license.expires_at,
    maxAccounts: license.max_accounts,
    maxUsers: license.max_users || 1,
  });
});

/**
 * Heartbeat định kỳ (Ping kiểm tra bản quyền & khóa từ xa)
 * POST /api/license/ping
 * Body: { licenseKey, hwid }
 */
app.post('/api/license/ping', rateLimit(180, 10 * 60 * 1000), async (req, res) => {
  const licenseKey = req.body.licenseKey || req.body.key;
  const { hwid, clientInfo } = req.body;
  const ip = getClientIp(req);

  if (typeof licenseKey !== 'string' || typeof hwid !== 'string' || !licenseKey.trim() || !hwid.trim()) {
    return res.status(400).json({ valid: false, message: 'Thiếu thông tin licenseKey hoặc hwid' });
  }

  const findStmt = db.prepare('SELECT * FROM licenses WHERE license_key = ?');
  const license = await findStmt.get(licenseKey.trim().toUpperCase());

  if (!license) {
    return res.status(404).json({ valid: false, status: 'NOT_FOUND', message: 'License không tồn tại' });
  }

  // NẾU ADMIN ĐÃ BẤM KHÓA TRÊN DASHBOARD
  if (license.status === 'LOCKED') {
    logAudit(licenseKey, 'HEARTBEAT_KILL_SWITCH_HIT', hwid, ip);
    return res.json({
      valid: false,
      status: 'LOCKED',
      message: 'Bản quyền đã bị khóa hoặc thu hồi từ xa bởi Quản Trị Viên! Ứng dụng sẽ tự động đóng.',
    });
  }

  // Kiểm tra hạn sử dụng
  if (license.expires_at && Date.now() > new Date(license.expires_at).getTime()) {
    await db.prepare("UPDATE licenses SET status = 'EXPIRED' WHERE id = ?").run(license.id);
    return res.json({
      valid: false,
      status: 'EXPIRED',
      message: 'Bản quyền của bạn đã hết hạn. Vui lòng gia hạn để tiếp tục sử dụng.',
    });
  }

  // Kiểm tra HWID (admin đã Reset HWID thì máy cũ cũng mất quyền cho tới khi kích hoạt lại)
  if (!license.hwid) {
    return res.json({
      valid: false,
      status: 'NOT_ACTIVATED',
      message: 'Bản quyền đã được đặt lại mã máy. Vui lòng nhập lại License Key để kích hoạt.',
    });
  }
  if (license.hwid !== hwid.trim()) {
    return res.json({
      valid: false,
      status: 'HWID_MISMATCH',
      message: 'Phát hiện thiết bị không hợp lệ (HWID giả mạo).',
    });
  }

  // Cập nhật trạng thái sống (Alive); app cũ chưa gửi clientInfo thì giữ giá trị đã có
  await db.prepare(`UPDATE licenses SET last_ping_at = CURRENT_TIMESTAMP, last_ip = ?,
    client_os = COALESCE(?, client_os), app_version = COALESCE(?, app_version) WHERE id = ?`)
    .run(ip, clientField(clientInfo?.os), clientField(clientInfo?.app), license.id);

  return res.json({
    valid: true,
    token: issueToken(license, hwid.trim()),
    status: 'ACTIVE',
    clientName: license.client_name,
    expiresAt: license.expires_at,
  });
});

/**
 * Template nguồn của công ty sở hữu key (admin gán ở mục Khách hàng / Template nguồn).
 * App desktop gọi lúc khởi động để nạp sẵn tuyến + nguồn. Body: { licenseKey, hwid }
 */
app.post('/api/license/template', rateLimit(60, 10 * 60 * 1000), async (req, res) => {
  const licenseKey = req.body.licenseKey || req.body.key;
  const { hwid } = req.body;
  if (typeof licenseKey !== 'string' || typeof hwid !== 'string' || !licenseKey.trim() || !hwid.trim()) {
    return res.status(400).json({ success: false, message: 'Thiếu thông tin licenseKey hoặc hwid' });
  }
  const license = await db.prepare('SELECT * FROM licenses WHERE license_key = ?').get(licenseKey.trim().toUpperCase());
  if (!license || license.status !== 'ACTIVE' || license.hwid !== hwid.trim()) {
    return res.status(403).json({ success: false, message: 'Bản quyền không hợp lệ cho máy này' });
  }
  const templateId = license.template_id
    || (license.customer_id ? (await db.prepare('SELECT template_id FROM customers WHERE id = ?').get(license.customer_id))?.template_id : null);
  if (!templateId) return res.json({ success: true, template: null });
  const t = await db.prepare('SELECT id, name, version, data FROM source_templates WHERE id = ?').get(templateId);
  if (!t) return res.json({ success: true, template: null });
  logAudit(licenseKey, 'TEMPLATE_FETCH', hwid, getClientIp(req), `${t.name} v${t.version}`);
  return res.json({ success: true, template: { id: t.id, name: t.name, version: t.version, data: t.data } });
});

/**
 * App desktop báo danh sách tài khoản trong app (không có mật khẩu) + kết quả lệnh đã chạy,
 * nhận lệnh admin đang chờ. Body: { licenseKey, hwid, users: [...], results: [{ id, ok, message }] }
 */
app.post('/api/license/accounts', rateLimit(240, 10 * 60 * 1000), async (req, res) => {
  const licenseKey = req.body.licenseKey || req.body.key;
  const { hwid } = req.body;
  if (typeof licenseKey !== 'string' || typeof hwid !== 'string' || !licenseKey.trim() || !hwid.trim()) {
    return res.status(400).json({ success: false, message: 'Thiếu thông tin licenseKey hoặc hwid' });
  }
  const license = await db.prepare('SELECT * FROM licenses WHERE license_key = ?').get(licenseKey.trim().toUpperCase());
  if (!license || license.status !== 'ACTIVE' || license.hwid !== hwid.trim()) {
    return res.status(403).json({ success: false, message: 'Bản quyền không hợp lệ cho máy này' });
  }
  const ip = getClientIp(req);
  const cut = (v, n) => (v == null ? null : String(v).slice(0, n));

  for (const r of Array.isArray(req.body.results) ? req.body.results.slice(0, 50) : []) {
    const id = Number(r?.id);
    if (!Number.isInteger(id)) continue;
    const cmd = await db.prepare("SELECT * FROM app_commands WHERE id = ? AND license_id = ? AND status = 'SENT'").get(id, license.id);
    if (!cmd) continue;
    const status = r.ok === true ? 'DONE' : 'FAILED';
    await db.prepare('UPDATE app_commands SET status = ?, result = ?, done_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(status, cut(r.message, 300), id);
    logAudit(license.license_key, `APP_CMD_${status}`, hwid, ip, `${cmd.summary}: ${cut(r.message, 200) || ''}`, cmd.actor);
  }

  if (Array.isArray(req.body.users)) {
    await db.prepare('DELETE FROM app_users WHERE license_id = ?').run(license.id);
    for (const u of req.body.users.slice(0, 200)) {
      const userId = Number(u?.id);
      if (!Number.isInteger(userId) || typeof u.login !== 'string') continue;
      await db.prepare(`INSERT OR REPLACE INTO app_users (license_id, user_id, login, display_name, role, disabled, created_at, last_login_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(license.id, userId, cut(u.login, 100), cut(u.displayName, 100), cut(u.role, 20), u.disabled ? 1 : 0,
          cut(u.createdAt, 40), cut(u.lastLoginAt, 40));
    }
    await db.prepare('UPDATE licenses SET accounts_reported_at = CURRENT_TIMESTAMP WHERE id = ?').run(license.id);
  }

  // Tình trạng máy (phiên bản, số bài lỗi 24h, lỗi hay gặp, log lỗi) — app đã che cookie/token trước khi gửi
  const health = req.body.health;
  if (health && typeof health === 'object' && !Array.isArray(health)) {
    const json = JSON.stringify(health);
    if (json.length <= 64 * 1024) {
      await db.prepare(`INSERT INTO app_health (license_id, data, reported_at) VALUES (?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(license_id) DO UPDATE SET data = excluded.data, reported_at = CURRENT_TIMESTAMP`).run(license.id, json);
    }
  }

  // Lệnh chờ: giao cho app rồi xoá mật khẩu khỏi máy chủ ngay
  const pending = await db.prepare("SELECT id, type, payload FROM app_commands WHERE license_id = ? AND status = 'PENDING' ORDER BY id LIMIT 20").all(license.id);
  const commands = [];
  for (const c of pending) {
    let payload = {};
    try { payload = JSON.parse(c.payload || '{}'); } catch { /* bỏ qua */ }
    commands.push({ id: c.id, type: c.type, payload });
    const { password, ...rest } = payload;
    await db.prepare("UPDATE app_commands SET status = 'SENT', payload = ? WHERE id = ?").run(JSON.stringify(rest), c.id);
  }
  return res.json({ success: true, commands });
});

// Public key để nhúng vào app lúc build (LICENSE_PUBLIC_KEY)
app.get('/api/license/public-key', (req, res) => {
  res.json({ alg: 'Ed25519', publicKey: PUBLIC_KEY_B64URL });
});

// ==========================================
// 2. ADMIN API (admin-api.js): key, khách hàng, thanh toán, tài khoản admin
// ==========================================
require('./admin-api')({ app, db, adminSecret: ADMIN_SECRET, logAudit, generateLicenseKey, rateLimit });

// Chuyển hướng trang chủ về /admin
app.get('/', (req, res) => {
  res.redirect('/admin');
});

// Lỗi không lường trước (vd mất kết nối DB) → 500, không lộ chi tiết
app.use((err, req, res, next) => {
  console.error('[License Server] Lỗi:', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ success: false, valid: undefined, message: 'Lỗi máy chủ, thử lại sau.' });
});

// Khởi động server: tạo bảng trước rồi mới nhận request
(async () => {
  await initDb();
  await require('./admin-api').migrate(db);
  app.listen(PORT, () => {
    console.log(`\n======================================================`);
    console.log(`🚀 [ToolZutter License Server] Đang chạy tại:`);
    console.log(`   👉 Admin Dashboard: http://localhost:${PORT}/admin`);
    console.log(`   👉 Database:        ${db.url}`);
    console.log(`   👉 Public key:      ${PUBLIC_KEY_B64URL}`);
    console.log(`   👉 Client API:      http://localhost:${PORT}/api/license/activate`);
    console.log(`======================================================\n`);
  });
})().catch((err) => {
  console.error('[License Server] Không khởi động được database:', err);
  process.exit(1);
});
