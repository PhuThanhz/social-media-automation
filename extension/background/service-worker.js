// Service Worker for ToolZutter Chrome Extension

const DEFAULT_BACKEND_URL = 'http://localhost:8081';
const DEFAULT_WORKER_URL = 'http://localhost:3001';

// App PhuSocial Pro cài trên máy (cổng cố định trong sidecar.rs). Sau khi ghép nối bằng mã, mọi lệnh đi tới đây
// kèm token riêng của Chrome này. Chưa ghép nối thì giữ địa chỉ trong "Kết nối PhuSocial" như trước.
const DESKTOP_BACKEND_URL = 'http://127.0.0.1:47081';
const DESKTOP_WORKER_URL = 'http://127.0.0.1:47001';
const NEED_PAIR_MESSAGE = 'Kết nối với app đã bị ngắt. Vào Tài khoản, nhập mã ghép nối mới.';
const APP_CLOSED_MESSAGE = 'Hãy mở PhuSocial Pro trên máy này rồi thử lại.';

// Lấy cài đặt cấu hình từ storage
async function getConfig() {
  const data = await chrome.storage.local.get(['backendUrl', 'workerUrl', 'authToken', 'psPairing']);
  if (data.psPairing && data.psPairing.token) {
    return { backendUrl: DESKTOP_BACKEND_URL, workerUrl: DESKTOP_WORKER_URL, pairToken: data.psPairing.token, paired: true };
  }
  let bUrl = data.backendUrl;
  if (!bUrl || bUrl.includes(':8080')) {
    bUrl = DEFAULT_BACKEND_URL;
    chrome.storage.local.set({ backendUrl: DEFAULT_BACKEND_URL });
  }
  let wUrl = data.workerUrl;
  if (!wUrl) {
    wUrl = DEFAULT_WORKER_URL;
    chrome.storage.local.set({ workerUrl: DEFAULT_WORKER_URL });
  }
  return {
    backendUrl: bUrl,
    workerUrl: wUrl,
    authToken: data.authToken || ''
  };
}

function authHeaders(config) {
  if (config.paired) return { 'X-Extension-Token': config.pairToken };
  return config.authToken ? { Authorization: `Bearer ${config.authToken}` } : {};
}

function jsonHeaders(config) {
  return { 'Content-Type': 'application/json', ...authHeaders(config) };
}

/** Lỗi mạng / 401 khi dùng với app cài đặt → câu báo người dùng làm được ngay */
function connectError(config, err) {
  return config.paired ? APP_CLOSED_MESSAGE : `Không kết nối được Backend (${config.backendUrl}): ${err.message}`;
}

function httpError(config, res, data) {
  if (config.paired && res.status === 401) return NEED_PAIR_MESSAGE;
  return (data && (data.error || data.message)) || `Lỗi HTTP ${res.status}`;
}

/** Nhãn hiện trong danh sách Chrome đã ghép của app */
async function browserLabel() {
  const names = { mac: 'macOS', win: 'Windows', linux: 'Linux', cros: 'ChromeOS' };
  const { os } = await chrome.runtime.getPlatformInfo().catch(() => ({}));
  const browser = /Edg\//.test(navigator.userAgent) ? 'Edge' : 'Chrome';
  return names[os] ? `${browser} trên ${names[os]}` : browser;
}

async function pairWithApp(code) {
  let res;
  try {
    res = await fetch(`${DESKTOP_BACKEND_URL}/api/desktop/extension/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: String(code || ''), label: await browserLabel() }),
    });
  } catch (_) {
    return { success: false, message: APP_CLOSED_MESSAGE };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) {
    // Bản app cũ chưa có chức năng ghép nối trả 401 vì thiếu mã phiên
    return { success: false, message: data.message || (res.status === 401 ? 'App đang dùng bản cũ. Hãy cập nhật PhuSocial Pro.' : `Lỗi HTTP ${res.status}`) };
  }
  await chrome.storage.local.set({ psPairing: { token: data.token, user: data.user || '', at: Date.now() }, fbLastHash: '', threadsLastHash: '' });
  await chrome.storage.local.remove('tzpLaneId'); // tuyến của app cũ không có trong app này
  inboxSyncAt = 0;
  autoSyncFacebookCookie().catch(() => {});
  syncThreadsCookie().catch(() => {});
  return { success: true, user: data.user || '' };
}

async function unpairFromApp() {
  const config = await getConfig();
  if (config.paired) {
    await fetch(`${config.backendUrl}/api/desktop/extension/me`, { method: 'DELETE', headers: authHeaders(config) }).catch(() => null);
  }
  await chrome.storage.local.remove(['psPairing', 'tzpLaneId']);
  await chrome.storage.local.set({ fbLastHash: '', threadsLastHash: '' });
  return { success: true };
}

async function pairingStatus() {
  const { psPairing } = await chrome.storage.local.get('psPairing');
  if (!psPairing || !psPairing.token) return { paired: false };
  const config = await getConfig();
  try {
    const res = await fetch(`${config.backendUrl}/api/desktop/extension/me`, { headers: authHeaders(config) });
    if (res.ok) return { paired: true, state: 'ok', user: psPairing.user };
    return { paired: true, state: 'revoked', user: psPairing.user, message: res.status === 401 ? NEED_PAIR_MESSAGE : `Lỗi HTTP ${res.status}` };
  } catch (_) {
    return { paired: true, state: 'closed', user: psPairing.user, message: APP_CLOSED_MESSAGE };
  }
}

// Lấy toàn bộ Cookie Facebook hiện tại
async function getFacebookCookies() {
  try {
    const cookies = await chrome.cookies.getAll({ domain: '.facebook.com' });
    if (!cookies || cookies.length === 0) {
      return { success: false, message: 'Không tìm thấy cookie Facebook. Vui lòng đăng nhập Facebook trên trình duyệt.' };
    }

    const cookieMap = {};
    cookies.forEach(c => {
      cookieMap[c.name] = c.value;
    });

    const cookieString = cookies.map(c => `${c.name}=${c.value}`).join('; ');
    const userId = cookieMap['c_user'] || null;

    return {
      success: true,
      cookieString,
      userId,
      cookieCount: cookies.length,
      hasAuth: Boolean(cookieMap['c_user'] && cookieMap['xs'])
    };
  } catch (err) {
    return { success: false, message: err.message };
  }
}

// Gửi danh sách URL vào hàng đợi ToolZutter Backend
async function sendUrlsToBackend(urls, options = {}) {
  const config = await getConfig();
  if (config.paired) {
    // App cài đặt: hàng đợi cần chọn Trang trong app, nên link vào Hộp bài thay vì tự chọn Trang mặc định
    const { tzpLaneId } = await chrome.storage.local.get('tzpLaneId');
    const r = await sendUrlsToInbox(urls, tzpLaneId || null);
    return r.success ? { ...r, inbox: true } : r;
  }
  const cookieData = await getFacebookCookies().catch(() => ({}));
  const payload = {
    urls: Array.isArray(urls) ? urls : [urls],
    publishNow: Boolean(options.publishNow),
    targetFanpageId: options.targetFanpageId || null,
    groupNames: options.groupNames || [],
    affiliateLink: options.affiliateLink || null,
    cookieString: cookieData.success ? cookieData.cookieString : null
  };

  const headers = jsonHeaders(config);

  // 1. Thử gửi qua Worker Proxy (Port 3001) trước để tránh mọi rào cản CORS trên trình duyệt
  try {
    const workerRes = await fetch(`${config.workerUrl}/api/enqueue-urls`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });
    if (workerRes.ok) {
      const data = await workerRes.json();
      return { success: true, data, status: workerRes.status };
    }
  } catch (_) {
    // Nếu worker bận, thử fallback gọi trực tiếp Backend
  }

  // 2. Fallback gọi trực tiếp Backend
  try {
    const res = await fetch(`${config.backendUrl}/api/queue/add-from-urls`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });
    
    let data = null;
    const text = await res.text();
    try {
      data = JSON.parse(text);
    } catch (_) {
      data = { message: text };
    }

    if (res.ok) {
      return { success: true, data, status: res.status };
    } else {
      return { success: false, message: (data && data.message) ? data.message : `Lỗi HTTP ${res.status}`, status: res.status };
    }
  } catch (err) {
    return { success: false, message: `Không thể kết nối đến Backend: ${err.message}` };
  }
}

// ======================================================================= Lấy bài (post picker)

async function backendFetch(path, options = {}) {
  const config = await getConfig();
  const headers = jsonHeaders(config);
  try {
    const res = await fetch(`${config.backendUrl}${path}`, { ...options, headers: { ...headers, ...(options.headers || {}) } });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (_) { data = { message: text }; }
    if (res.ok && !(data && data.success === false)) return { success: true, data };
    return { success: false, message: httpError(config, res, data) };
  } catch (err) {
    return { success: false, message: connectError(config, err) };
  }
}

// Link đã lấy (gửi Hộp bài / hàng đợi) — để đánh dấu "Đã lấy" trên trang, tránh chọn trùng
const SENT_KEY = 'tzpSentUrls';
const SENT_MAX = 6000;

async function getSentMap() {
  const st = await chrome.storage.local.get(SENT_KEY);
  return st[SENT_KEY] && typeof st[SENT_KEY] === 'object' ? st[SENT_KEY] : {};
}

function fpOf(text) {
  const t = String(text || '').toLowerCase().normalize('NFC')
    .replace(/xem thêm|see more|xem bản dịch|see translation/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
  return t.length >= 20 ? t.slice(0, 50) : '';
}

// fps: { url: dấu vân tay nội dung } — nếu thiếu thì lấy từ kết quả cào nguồn (có nội dung)
async function rememberSent(urls, where, fps) {
  const map = await getSentMap();
  const now = Date.now();
  let textOf = {};
  if (!fps || Object.keys(fps).length < (urls || []).length) {
    const { tzpHarvest = [] } = await chrome.storage.local.get('tzpHarvest');
    (tzpHarvest || []).forEach((h) => { if (h && h.url) textOf[h.url] = h.text; });
  }
  (urls || []).forEach((u) => {
    if (!u) return;
    const fp = (fps && fps[u]) || fpOf(textOf[u]) || (map[u] && map[u].fp) || '';
    map[u] = { at: now, where, fp };
  });
  const keys = Object.keys(map);
  if (keys.length > SENT_MAX) {
    keys.sort((a, b) => (map[a].at || 0) - (map[b].at || 0));
    keys.slice(0, keys.length - SENT_MAX).forEach((k) => delete map[k]);
  }
  await chrome.storage.local.set({ [SENT_KEY]: map });
}

// Gộp thêm link đang có trong kho "Từ Telegram" của Hộp bài (đọc, không ghi gì lên backend)
let inboxSyncAt = 0;
async function syncSentFromInbox() {
  if (Date.now() - inboxSyncAt < 5 * 60 * 1000) return;
  inboxSyncAt = Date.now();
  const r = await backendFetch('/api/viral-sources/telegram-items', { method: 'GET' });
  if (!r.success || !Array.isArray(r.data)) return;
  const map = await getSentMap();
  let changed = false;
  r.data.forEach((it) => {
    if (!it || !it.url) return;
    const fp = fpOf(it.caption);
    const cur = map[it.url];
    if (!cur) { map[it.url] = { at: Date.now(), where: 'inbox', fp }; changed = true; }
    else if (!cur.fp && fp) { cur.fp = fp; changed = true; }
  });
  if (changed) await chrome.storage.local.set({ [SENT_KEY]: map });
}

// Gửi loạt link vào Hộp bài (mục "Từ Telegram") — cùng endpoint với ô "Dán nhiều link" trong ToolZutter
async function sendUrlsToInbox(urls, laneId) {
  const list = Array.isArray(urls) ? urls : [urls];
  const body = { urls: list, fetchNow: true };
  if (laneId) body.laneId = Number(laneId);
  const r = await backendFetch('/api/viral-sources/telegram-import', { method: 'POST', body: JSON.stringify(body) });
  if (r.success) await rememberSent(list, 'inbox');
  return r;
}

// Đưa 1 bài vào hàng đợi đăng với nội dung đã viết lại (customCaptions)
async function queueWithCaption(url, caption, publishNow) {
  const cookieData = await getFacebookCookies().catch(() => ({}));
  const r = await backendFetch('/api/queue/add-from-urls', {
    method: 'POST',
    body: JSON.stringify({
      urls: [url],
      customCaptions: [caption || ''],
      publishNow: Boolean(publishNow),
      cookieString: cookieData && cookieData.success ? cookieData.cookieString : null
    })
  });
  if (r.success) await rememberSent([url], 'queue');
  return r;
}

// ---------------------------------------------------------------- cào lần lượt nguồn yêu thích
let harvest = { running: false, index: 0, total: 0, current: '', added: 0, stop: false, windowId: null, errors: [] };

function waitTabComplete(tabId, timeoutMs = 30000) {
  return new Promise((resolve) => {
    const done = () => { chrome.tabs.onUpdated.removeListener(onUpd); clearTimeout(t); resolve(); };
    const onUpd = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
    const t = setTimeout(done, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpd);
  });
}

function tabMessage(tabId, msg) {
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, msg, (res) => {
        if (chrome.runtime.lastError) return resolve(null);
        resolve(res || null);
      });
    } catch (_) { resolve(null); }
  });
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

async function runHarvest(opts) {
  if (harvest.running) return;
  const { tzpSources = [] } = await chrome.storage.local.get('tzpSources');
  const sources = tzpSources.filter((s) => s && s.url && s.on !== false);
  if (!sources.length) return;
  harvest = { running: true, index: 0, total: sources.length, current: '', added: 0, stop: false, windowId: null, errors: [] };
  const { tzpHarvest = [] } = await chrome.storage.local.get('tzpHarvest');
  const results = Array.isArray(tzpHarvest) ? tzpHarvest : [];
  const known = new Set(results.map((r) => r.url));
  let tabId = null;
  try {
    const win = await chrome.windows.create({ url: 'about:blank', focused: false, width: 1100, height: 900 });
    harvest.windowId = win.id;
    tabId = win.tabs[0].id;
    for (let i = 0; i < sources.length && !harvest.stop; i++) {
      const src = sources[i];
      harvest.index = i + 1;
      harvest.current = src.name || src.url;
      await chrome.storage.local.set({ tzpForceOnUntil: Date.now() + 120000 });
      await chrome.tabs.update(tabId, { url: src.url });
      await waitTabComplete(tabId);
      await sleepMs(3000);
      let res = await tabMessage(tabId, { action: 'TZP_CLEAR' });
      if (!res) {
        try {
          await chrome.scripting.insertCSS({ target: { tabId }, files: ['content/post-picker.css'] });
          await chrome.scripting.executeScript({ target: { tabId }, files: ['content/post-picker.js'] });
          await sleepMs(400);
          res = await tabMessage(tabId, { action: 'TZP_CLEAR' });
        } catch (_) {}
      }
      if (!res) { harvest.errors.push(`${harvest.current}: không nạp được trang`); continue; }
      await tabMessage(tabId, { action: 'TZP_SCRAPE', ...opts });
      const started = Date.now();
      let state = null;
      while (!harvest.stop && Date.now() - started < 15 * 60 * 1000) {
        await sleepMs(1500);
        const r = await tabMessage(tabId, { action: 'TZP_STATE' });
        state = r && r.state;
        if (state && state.job && !state.job.running) break;
      }
      if (harvest.stop) await tabMessage(tabId, { action: 'TZP_STOP' });
      const items = (state && state.items) || [];
      items.forEach((it) => {
        if (known.has(it.url)) return;
        known.add(it.url);
        results.unshift({ ...it, source: src.name || src.url, at: Date.now() });
        harvest.added++;
      });
      await chrome.storage.local.set({ tzpHarvest: results.slice(0, 1000) });
    }
  } catch (err) {
    harvest.errors.push(err.message);
  } finally {
    harvest.running = false;
    harvest.current = '';
    if (harvest.windowId) chrome.windows.remove(harvest.windowId).catch(() => {});
    harvest.windowId = null;
  }
}

// Kiểm tra tình trạng kết nối Backend & Worker
async function checkHealth() {
  const config = await getConfig();
  let backendOk = false;
  let workerOk = false;

  try {
    const bRes = await fetch(`${config.backendUrl}/api/queue/counts`, { method: 'GET', headers: authHeaders(config) }).catch(() => null);
    // Bản web: 200/401/403 đều là backend đang chạy. App cài đặt: phải 200 (401 = đã bị ngắt ghép nối)
    if (bRes && (bRes.status === 200 || (!config.paired && (bRes.status === 401 || bRes.status === 403)))) {
      backendOk = true;
    }
  } catch (_) {}

  try {
    const wRes = await fetch(`${config.workerUrl}/api/health`, { method: 'GET' }).catch(() => null);
    if (wRes && wRes.ok) {
      const data = await wRes.json();
      if (data && data.status === 'ok') workerOk = true;
    }
  } catch (_) {}

  return { backendOk, workerOk, paired: !!config.paired };
}

// Chuyển danh tính Facebook sang một Page do tài khoản hiện tại quản lý, sau đó mở
// bài viết trong tab mới. Không tìm hoặc bấm nút Like/Cảm xúc.
async function openPageEngagement(payload = {}) {
  const pageId = String(payload.pageId || '').trim();
  const targetUrl = String(payload.targetUrl || '').trim();

  if (!/^\d{5,30}$/.test(pageId)) {
    return { success: false, message: 'ID Page không hợp lệ.' };
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(targetUrl);
  } catch (_) {
    return { success: false, message: 'Link bài viết không hợp lệ.' };
  }

  const isFacebook = parsedUrl.protocol === 'https:' && (
    parsedUrl.hostname === 'facebook.com' ||
    parsedUrl.hostname.endsWith('.facebook.com') ||
    parsedUrl.hostname === 'fb.com' ||
    parsedUrl.hostname.endsWith('.fb.com')
  );
  if (!isFacebook) {
    return { success: false, message: 'Chỉ hỗ trợ link Facebook HTTPS.' };
  }

  const cookieData = await getFacebookCookies();
  if (!cookieData.success || !cookieData.hasAuth) {
    return { success: false, message: 'Hãy đăng nhập Facebook trong Chrome trước.' };
  }

  try {
    await chrome.cookies.set({
      url: 'https://www.facebook.com/',
      name: 'i_user',
      value: pageId,
      domain: '.facebook.com',
      path: '/',
      secure: true,
      sameSite: 'lax',
    });
    const tab = await chrome.tabs.create({ url: parsedUrl.href, active: true });
    return { success: true, tabId: tab.id, pageId };
  } catch (err) {
    return { success: false, message: `Không thể mở bài bằng Page: ${err.message}` };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Đồng bộ cookie Threads: tab threads.com người dùng để sẵn luôn đăng nhập → gửi cookie mới nhất vào
// ToolZutter mỗi khi Threads xoay vòng cookie (chrome.cookies.onChanged) + định kỳ 30 phút, để nick trong
// hệ thống không bị "hết hạn cookie".
// ─────────────────────────────────────────────────────────────────────────────
const THREADS_SYNC_ALARM = 'threads-cookie-sync';

async function getThreadsCookies() {
  const all = [
    ...(await chrome.cookies.getAll({ domain: 'threads.com' }).catch(() => [])),
    ...(await chrome.cookies.getAll({ domain: 'threads.net' }).catch(() => [])),
  ];
  const byName = new Map();
  for (const c of all) {
    if (!byName.has(c.name) || c.domain.includes('threads.com')) byName.set(c.name, c.value);
  }
  const sessionid = byName.get('sessionid');
  const dsUserId = byName.get('ds_user_id');
  return {
    loggedIn: Boolean(sessionid && dsUserId),
    dsUserId: dsUserId || null,
    cookieString: [...byName.entries()].map(([k, v]) => `${k}=${v}`).join('; '),
  };
}

async function syncThreadsCookie({ force = false } = {}) {
  const { threadsAutoSync = true, threadsLastHash = '' } = await chrome.storage.local.get(['threadsAutoSync', 'threadsLastHash']);
  if (!threadsAutoSync && !force) return { success: false, skipped: true, message: 'Tự động đồng bộ đang tắt' };

  const data = await getThreadsCookies();
  if (!data.loggedIn) {
    await chrome.storage.local.set({ threadsLastSync: { at: Date.now(), ok: false, message: 'Chrome chưa đăng nhập Threads' } });
    return { success: false, message: 'Chrome chưa đăng nhập Threads' };
  }
  // Chỉ gửi khi cookie thực sự đổi (trừ khi bấm "Đồng bộ ngay").
  const hash = `${data.dsUserId}|${data.cookieString.length}|${data.cookieString.slice(-40)}`;
  if (!force && hash === threadsLastHash) return { success: true, skipped: true, message: 'Cookie chưa đổi' };

  const config = await getConfig();
  try {
    const res = await fetch(`${config.backendUrl}/api/threads/accounts/sync-cookie`, {
      method: 'POST',
      headers: jsonHeaders(config),
      body: JSON.stringify({ cookieString: data.cookieString }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success) throw new Error(httpError(config, res, json));
    const username = json.account?.username || null;
    await chrome.storage.local.set({
      threadsLastHash: hash,
      threadsLastSync: { at: Date.now(), ok: true, username, message: json.changed === false ? 'Cookie đã khớp' : 'Đã gửi cookie mới' },
    });
    return { success: true, username, changed: json.changed !== false };
  } catch (err) {
    await chrome.storage.local.set({ threadsLastSync: { at: Date.now(), ok: false, message: err.message } });
    return { success: false, message: `Không gửi được cookie: ${err.message}` };
  }
}

let threadsSyncTimer = null;
chrome.cookies.onChanged.addListener(({ cookie, removed }) => {
  if (removed || !/threads\.(com|net)$/.test(cookie.domain.replace(/^\./, ''))) return;
  if (!['sessionid', 'csrftoken', 'rur', 'ds_user_id'].includes(cookie.name)) return;
  clearTimeout(threadsSyncTimer);
  threadsSyncTimer = setTimeout(() => syncThreadsCookie().catch(() => {}), 5000);
});

chrome.alarms.create(THREADS_SYNC_ALARM, { periodInMinutes: 30 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === THREADS_SYNC_ALARM) syncThreadsCookie().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => { syncThreadsCookie().catch(() => {}); });

// ─────────────────────────────────────────────────────────────────────────────
// Tự đồng bộ cookie Facebook (giống Threads): Facebook xoay vòng xs/fr/datr → gửi cookie mới nhất cho mọi
// kết nối cùng c_user trong ToolZutter, mỗi khi cookie đổi + định kỳ 30 phút + khi mở Chrome.
// Chỉ cập nhật nick ĐÃ có trong hệ thống (onlyExisting) — không tự tạo Via mới.
// ─────────────────────────────────────────────────────────────────────────────
const FB_SYNC_ALARM = 'fb-cookie-sync';

async function autoSyncFacebookCookie() {
  const { fbAutoSync = true, fbLastHash = '' } = await chrome.storage.local.get(['fbAutoSync', 'fbLastHash']);
  if (!fbAutoSync) return { success: false, skipped: true, message: 'Tự động đồng bộ đang tắt' };

  const cookieData = await getFacebookCookies();
  if (!cookieData.success || !cookieData.hasAuth) {
    await chrome.storage.local.set({ fbLastSync: { at: Date.now(), ok: false, message: 'Chrome chưa đăng nhập Facebook' } });
    return { success: false, message: 'Chrome chưa đăng nhập Facebook' };
  }
  // Bỏ i_user (danh tính Page đang chọn trên Chrome) — worker tự gắn i_user theo Page đích khi đăng.
  const cookieString = cookieData.cookieString.split('; ').filter((p) => !p.startsWith('i_user=')).join('; ');
  const hash = `${cookieData.userId}|${cookieString.length}|${cookieString.slice(-40)}`;
  if (hash === fbLastHash) return { success: true, skipped: true, message: 'Cookie chưa đổi' };

  const config = await getConfig();
  try {
    const res = await fetch(`${config.backendUrl}/api/connections/sync-fb-cookie`, {
      method: 'POST',
      headers: jsonHeaders(config),
      body: JSON.stringify({ cookieString, cUser: cookieData.userId, onlyExisting: true }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success) throw new Error(httpError(config, res, json));
    const count = json.updatedCount || 0;
    await chrome.storage.local.set({
      fbLastHash: hash,
      fbLastSync: {
        at: Date.now(), ok: true, cUser: cookieData.userId,
        message: count > 0 ? `Đã cập nhật ${count} kết nối` : 'Nick này chưa có trong PhuSocial',
      },
    });
    return { success: true, cUser: cookieData.userId, updatedCount: count };
  } catch (err) {
    await chrome.storage.local.set({ fbLastSync: { at: Date.now(), ok: false, cUser: cookieData.userId, message: err.message } });
    return { success: false, message: `Không gửi được cookie: ${err.message}` };
  }
}

let fbSyncTimer = null;
chrome.cookies.onChanged.addListener(({ cookie, removed }) => {
  if (removed || !/(^|\.)facebook\.com$/.test(cookie.domain.replace(/^\./, ''))) return;
  if (!['c_user', 'xs', 'fr', 'datr'].includes(cookie.name)) return;
  clearTimeout(fbSyncTimer);
  fbSyncTimer = setTimeout(() => autoSyncFacebookCookie().catch(() => {}), 5000);
});

chrome.alarms.create(FB_SYNC_ALARM, { periodInMinutes: 30 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === FB_SYNC_ALARM) autoSyncFacebookCookie().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => { autoSyncFacebookCookie().catch(() => {}); });

// Đồng bộ Cookie Facebook của profile Chrome hiện tại vào ToolZutter (nút bấm tay — được phép tạo Via mới)
/**
 * Tên thật của nick đang đăng nhập, đọc từ 1 tab Facebook đang mở: mục đầu cột trái / link trang cá nhân
 * có chứa UID. Không có tab hoặc không đọc được → null (backend tự hỏi worker như trước).
 */
async function readFacebookProfileName(uid) {
  let tabs = [];
  try { tabs = await chrome.tabs.query({ url: ['*://*.facebook.com/*'] }); } catch (_) { return null; }
  for (const tab of tabs.slice(0, 5)) {
    try {
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [String(uid)],
        func: (id) => {
          const SYS = /^(facebook|meta ai|bạn bè|friends|trang chủ|home|thông báo|notifications|tin nhắn|messages|menu|xem thêm|see more)$/i;
          const clean = (t) => (t || '').trim().split('\n')[0].trim();
          const ok = (t) => t && t.length >= 2 && t.length <= 60 && !SYS.test(t) && !/người theo dõi|followers|bạn chung|mutual/i.test(t);
          const links = Array.from(document.querySelectorAll('a[href]'));
          // 1) Link trang cá nhân có đúng UID (profile.php?id=UID hoặc /UID)
          for (const a of links) {
            const h = a.getAttribute('href') || '';
            if (!(h.includes('id=' + id) || new RegExp('/' + id + '(/|\\?|$)').test(h))) continue;
            const t = clean(a.innerText) || clean(a.getAttribute('aria-label'));
            if (ok(t)) return t;
          }
          // 2) Mục đầu cột trái (bảng tin): luôn là trang cá nhân của nick đang đăng nhập (kể cả link dạng /username)
          const first = Array.from(document.querySelectorAll('[role="navigation"] a[href]')).find((a) => clean(a.innerText));
          if (first) {
            const h = first.getAttribute('href') || '';
            const t = clean(first.innerText);
            if (ok(t) && !/l\.facebook\.com|\/friends|\/groups|\/watch|\/marketplace|bookmark/i.test(h)) return t;
          }
          return null;
        },
      });
      if (res && res.result) return res.result;
    } catch (_) { /* tab chưa tải xong / không chèn được script */ }
  }
  return null;
}

/**
 * Quét các Trang mà nick Facebook đang đăng nhập quản lý rồi thêm/cập nhật thành kết nối trong PhuSocial.
 * Backend nhờ worker mở Facebook bằng cookie của nick (chỉ đọc, không đăng gì) — mất ~1 phút.
 * Kết quả lưu storage fbPageScan để popup đóng/mở lại vẫn thấy.
 */
async function scanFacebookPages() {
  const cookieData = await getFacebookCookies();
  if (!cookieData.success || !cookieData.hasAuth) return { success: false, message: 'Chrome này chưa đăng nhập Facebook.' };
  const uid = String(cookieData.userId);
  const config = await getConfig();
  const headers = jsonHeaders(config);
  const save = (st) => chrome.storage.local.set({ fbPageScan: { uid, at: Date.now(), ...st } });
  await save({ running: true });
  try {
    // 1. Tìm Via của nick này trong app (chưa có thì đồng bộ để tạo trước)
    const loadConnections = async () => {
      if (config.paired) {
        // App không cho extension đọc danh sách kết nối (có cookie); chỉ lấy ID + tên Trang
        const pages = await fetch(`${config.backendUrl}/api/desktop/extension/pages`, { headers });
        if (!pages.ok) throw new Error(httpError(config, pages, null));
        return (await pages.json()).map((p) => ({ platform: 'FACEBOOK_PAGE', platformAccountId: p.pageId, pageName: p.pageName }));
      }
      const list = await fetch(`${config.backendUrl}/api/connections`, { headers }).then((r) => r.json()).catch(() => []);
      return Array.isArray(list) ? list : [];
    };
    const findVia = (list) => list.find((a) => String(a.platformAccountId) === uid
      && (a.platform === 'FACEBOOK_PROFILE' || a.accountType === 'PERSONAL_PROFILE_COOKIE'));
    let via = findVia(await loadConnections());
    if (!via) {
      const sync = await syncFacebookCookie();
      if (!sync.success) throw new Error(sync.message || 'Không thêm được nick vào PhuSocial');
      via = (sync.account && sync.account.id) ? sync.account : findVia(await loadConnections());
    }
    if (!via || !via.id) throw new Error('Không tìm thấy nick trong PhuSocial');
    // 2. Quét Trang (worker mở Facebook)
    const scanRes = await fetch(`${config.backendUrl}/api/connections/${via.id}/scan-managed-pages`, {
      method: 'POST', headers, body: JSON.stringify({ verifyEachPage: true }),
    });
    const scan = await scanRes.json().catch(() => ({}));
    if (!scanRes.ok || scan.success === false) throw new Error(scan.message || `Quét lỗi (HTTP ${scanRes.status})`);
    const pages = (Array.isArray(scan.pages) ? scan.pages : [])
      .filter((p) => p && p.pageId && ['VERIFIED', 'DISCOVERED'].includes(p.verificationStatus));
    // 3. CHỈ thêm Trang chưa có kết nối nào trong app. Trang đã có (dù của Via này hay Via khác) để nguyên:
    // API import sẽ chuyển kết nối có sẵn sang nick vừa quét và đổi tên theo tên worker đọc (hay sai) —
    // sự cố 19/12: Làm Phước Bảy của Huỳnh Thạnh Phú bị chuyển sang Hồng Thu, đổi tên "Quản lý trang".
    const conns = await loadConnections();
    const existingPageIds = new Set(conns.filter((a) => a.platform === 'FACEBOOK_PAGE').map((a) => String(a.platformAccountId)));
    const fresh = pages.filter((p) => !existingPageIds.has(String(p.pageId)));
    const already = pages.filter((p) => existingPageIds.has(String(p.pageId)));
    const nameOf = (p) => {
      const c = conns.find((a) => a.platform === 'FACEBOOK_PAGE' && String(a.platformAccountId) === String(p.pageId));
      return (c && c.pageName) || p.pageName || String(p.pageId);
    };
    let added = 0;
    if (fresh.length) {
      const imp = await fetch(`${config.backendUrl}/api/connections/${via.id}/import-managed-pages`, {
        method: 'POST', headers, body: JSON.stringify({ pageIds: fresh.map((p) => String(p.pageId)) }),
      }).then((r) => r.json()).catch(() => ({}));
      added = imp.addedCount || 0;
    }
    const updated = 0;
    const result = { success: true, running: false, viaName: via.pageName || '', found: pages.length, added, updated,
      pages: fresh.map((p) => ({ id: String(p.pageId), name: p.pageName || '', isNew: true }))
        .concat(already.map((p) => ({ id: String(p.pageId), name: nameOf(p), isNew: false }))),
      alreadyCount: already.length };
    await save(result);
    return result;
  } catch (err) {
    const result = { success: false, running: false, message: err.message || String(err) };
    await save(result);
    return result;
  }
}

async function syncFacebookCookie() {
  const cookieData = await getFacebookCookies();
  if (!cookieData.success || !cookieData.hasAuth) {
    return { success: false, message: 'Chrome profile này chưa đăng nhập Facebook (thiếu c_user/xs).' };
  }

  const config = await getConfig();
  const headers = jsonHeaders(config);

  const profileName = await readFacebookProfileName(cookieData.userId);
  const bodyData = JSON.stringify({
    cookieString: cookieData.cookieString,
    cUser: cookieData.userId,
    ...(profileName ? { name: profileName } : {}),
  });

  // 1. Thử gửi trực tiếp qua Backend endpoint /api/connections/sync-fb-cookie
  try {
    const res = await fetch(`${config.backendUrl}/api/connections/sync-fb-cookie`, {
      method: 'POST',
      headers,
      body: bodyData,
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.success) {
      return { success: true, cUser: cookieData.userId, profileName, ...json };
    }
    if (config.paired) return { success: false, message: httpError(config, res, json) };
  } catch (err) {
    if (config.paired) return { success: false, message: connectError(config, err) };
  }

  // 2. Fallback qua Worker Proxy
  try {
    const wRes = await fetch(`${config.workerUrl}/api/fb-login/sync-cookie`, {
      method: 'POST',
      headers,
      body: bodyData,
    });
    const wJson = await wRes.json().catch(() => ({}));
    if (wRes.ok && wJson.success) {
      return { success: true, cUser: cookieData.userId, ...wJson };
    }
  } catch (_) {}

  // 3. Fallback trực tiếp qua endpoint /api/connections chuẩn
  try {
    const fallbackRes = await fetch(`${config.backendUrl}/api/connections`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        platform: 'FACEBOOK_PROFILE',
        platformAccountId: cookieData.userId,
        pageName: profileName || `Via Facebook #${cookieData.userId}`,
        accountType: 'PERSONAL_PROFILE_COOKIE',
        accessToken: cookieData.cookieString,
        tokenStatus: 'OK'
      }),
    });
    const saved = await fallbackRes.json().catch(() => ({}));
    if (fallbackRes.ok && saved && saved.id) {
      fetch(`${config.backendUrl}/api/connections/${saved.id}/scan-managed-pages`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ verifyEachPage: true })
      }).catch(() => {});
      return { success: true, cUser: cookieData.userId, created: true, account: saved };
    }
    return { success: false, message: (saved && saved.message) ? saved.message : 'Không lưu được kết nối' };
  } catch (err) {
    return { success: false, message: `Không thể kết nối đến PhuSocial: ${err.message}` };
  }
}

// Lắng nghe messages từ Popup hoặc Content Script
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'GET_FB_COOKIE') {
    getFacebookCookies().then(sendResponse);
    return true; // Keep message channel open for async response
  }

  if (request.action === 'SCAN_FB_PAGES') {
    scanFacebookPages().then(sendResponse);
    return true;
  }

  if (request.action === 'SYNC_FB_COOKIE') {
    syncFacebookCookie().then(sendResponse);
    return true;
  }

  if (request.action === 'GET_FB_AUTOSYNC_STATUS') {
    chrome.storage.local.get(['fbAutoSync', 'fbLastSync'])
      .then((st) => sendResponse({ autoSync: st.fbAutoSync !== false, lastSync: st.fbLastSync || null }));
    return true;
  }

  if (request.action === 'SET_FB_AUTOSYNC') {
    chrome.storage.local.set({ fbAutoSync: Boolean(request.enabled), fbLastHash: '' }).then(() => sendResponse({ success: true }));
    return true;
  }

  if (request.action === 'GET_THREADS_STATUS') {
    Promise.all([getThreadsCookies(), chrome.storage.local.get(['threadsAutoSync', 'threadsLastSync'])])
      .then(([c, st]) => sendResponse({ loggedIn: c.loggedIn, dsUserId: c.dsUserId, autoSync: st.threadsAutoSync !== false, lastSync: st.threadsLastSync || null }));
    return true;
  }

  if (request.action === 'SYNC_THREADS_COOKIE') {
    syncThreadsCookie({ force: true }).then(sendResponse);
    return true;
  }

  if (request.action === 'SET_THREADS_AUTOSYNC') {
    chrome.storage.local.set({ threadsAutoSync: Boolean(request.enabled) }).then(() => sendResponse({ success: true }));
    return true;
  }

  if (request.action === 'SEND_URLS_TO_QUEUE') {
    sendUrlsToBackend(request.urls, request.options).then((r) => {
      if (r && r.success) rememberSent(Array.isArray(request.urls) ? request.urls : [request.urls], r.inbox ? 'inbox' : 'queue');
      sendResponse(r);
    });
    return true;
  }

  if (request.action === 'SEND_URLS_TO_INBOX') {
    sendUrlsToInbox(request.urls, request.laneId).then(sendResponse);
    return true;
  }

  if (request.action === 'GET_LANES') {
    backendFetch('/api/content-lanes', { method: 'GET' }).then((r) => {
      const list = r.success && Array.isArray(r.data) ? r.data : [];
      sendResponse({ success: r.success, message: r.message, lanes: list.map((l) => ({ id: l.id, name: l.name })) });
    });
    return true;
  }

  if (request.action === 'GET_SENT_URLS') {
    syncSentFromInbox().catch(() => {}).finally(() => getSentMap().then((map) => sendResponse({ success: true, map })));
    return true;
  }

  if (request.action === 'REMEMBER_SENT') {
    rememberSent(request.urls, request.where || 'copy', request.fps).then(() => sendResponse({ success: true }));
    return true;
  }

  if (request.action === 'AI_REWRITE') {
    backendFetch('/api/threads/ai-rewrite', { method: 'POST', body: JSON.stringify({ content: request.content || '', mode: request.mode || 'REWRITE' }) })
      .then((r) => sendResponse(r.success ? { success: true, content: (r.data && r.data.content) || '' } : r));
    return true;
  }

  if (request.action === 'QUEUE_WITH_CAPTION') {
    queueWithCaption(request.url, request.caption, request.publishNow).then(sendResponse);
    return true;
  }

  if (request.action === 'HARVEST_START') {
    runHarvest(request.opts || {});
    sendResponse({ success: true });
    return true;
  }

  if (request.action === 'HARVEST_STOP') {
    harvest.stop = true;
    sendResponse({ success: true });
    return true;
  }

  if (request.action === 'HARVEST_STATE') {
    chrome.storage.local.get('tzpHarvest').then((st) => sendResponse({
      success: true,
      state: { running: harvest.running, index: harvest.index, total: harvest.total, current: harvest.current, added: harvest.added, errors: harvest.errors },
      results: st.tzpHarvest || []
    }));
    return true;
  }

  if (request.action === 'HARVEST_CLEAR') {
    chrome.storage.local.set({ tzpHarvest: [] }).then(() => sendResponse({ success: true }));
    return true;
  }

  if (request.action === 'PAIR_APP') {
    pairWithApp(request.code).then(sendResponse).catch((e) => sendResponse({ success: false, message: e.message }));
    return true;
  }

  if (request.action === 'UNPAIR_APP') {
    unpairFromApp().then(sendResponse).catch((e) => sendResponse({ success: false, message: e.message }));
    return true;
  }

  if (request.action === 'PAIR_STATUS') {
    pairingStatus().then(sendResponse).catch(() => sendResponse({ paired: false }));
    return true;
  }

  if (request.action === 'CHECK_HEALTH') {
    checkHealth().then(sendResponse);
    return true;
  }

  if (request.action === 'SAVE_CONFIG') {
    chrome.storage.local.set(request.config).then(() => {
      sendResponse({ success: true });
    });
    return true;
  }

  if (request.action === 'PING_ASSISTED_ENGAGEMENT') {
    sendResponse({ success: true });
    return false;
  }

  if (request.action === 'ADD_COLLECTED_LINK') {
    chrome.storage.local.get(['collectedLinks']).then((st) => {
      let list = Array.isArray(st.collectedLinks) ? st.collectedLinks : [];
      if (request.item && request.item.url) {
        list = list.filter(item => item.url !== request.item.url);
        list.unshift(request.item);
        if (list.length > 50) list = list.slice(0, 50);
        chrome.storage.local.set({ collectedLinks: list }).then(() => {
          sendResponse({ success: true, count: list.length, list });
        });
      } else {
        sendResponse({ success: false, count: list.length, list });
      }
    });
    return true;
  }

  if (request.action === 'GET_COLLECTED_LINKS') {
    chrome.storage.local.get(['collectedLinks']).then((st) => {
      const list = Array.isArray(st.collectedLinks) ? st.collectedLinks : [];
      sendResponse({ success: true, count: list.length, list });
    });
    return true;
  }

  if (request.action === 'CLEAR_COLLECTED_LINKS') {
    chrome.storage.local.set({ collectedLinks: [] }).then(() => {
      sendResponse({ success: true, count: 0, list: [] });
    });
    return true;
  }

  if (request.action === 'OPEN_PAGE_ENGAGEMENT') {
    openPageEngagement(request.payload).then(sendResponse);
    return true;
  }
});

// Tự động nạp Content Script vào tất cả các tab Facebook/Threads đang mở khi cài đặt / nạp lại extension
chrome.runtime.onInstalled.addListener(async () => {
  syncThreadsCookie({ force: true }).catch(() => {});
  chrome.storage.local.set({ fbLastHash: '' }).then(() => autoSyncFacebookCookie()).catch(() => {});
  try {
    const tabs = await chrome.tabs.query({ url: ['*://*.facebook.com/*', '*://*.threads.net/*', '*://*.threads.com/*'] });
    for (const tab of tabs) {
      if (tab.id) {
        chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['content/content-script.js']
        }).catch(() => {});
        chrome.scripting.insertCSS({
          target: { tabId: tab.id },
          files: ['content/content-style.css']
        }).catch(() => {});
      }
    }
  } catch (_) {}
});


// ======================================================================= Menu chuột phải
// Trên mọi trang: chuột phải vào 1 link (hoặc trang đang xem) → gửi vào Hộp bài / copy.
function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'ps-inbox-link', title: 'Gửi link này vào Hộp bài PhuSocial', contexts: ['link'] });
    chrome.contextMenus.create({ id: 'ps-inbox-page', title: 'Gửi trang này vào Hộp bài PhuSocial', contexts: ['page', 'video', 'image'] });
  });
}
chrome.runtime.onInstalled.addListener(setupContextMenus);
chrome.runtime.onStartup.addListener(setupContextMenus);

function flashBadge(text, color) {
  chrome.action.setBadgeBackgroundColor({ color });
  chrome.action.setBadgeText({ text });
  setTimeout(() => chrome.action.setBadgeText({ text: '' }), 4000);
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const url = info.menuItemId === 'ps-inbox-link' ? info.linkUrl : (tab && tab.url) || info.pageUrl;
  if (!url || !/^https?:/.test(url)) return;
  const { tzpLaneId } = await chrome.storage.local.get('tzpLaneId');
  const r = await sendUrlsToInbox([url], tzpLaneId || null);
  flashBadge(r.success ? 'OK' : 'LỖI', r.success ? '#30d158' : '#ff453a');
});


// ======================================================================= Tải ảnh / video của bài
// Ảnh: tải thẳng link ảnh trên trang. Video: trên trang là luồng (blob) nên nhờ Worker lấy file gốc
// theo link bài (/api/extract-video, chỉ đọc trang) rồi tải qua /api/download-video.
const EXTRACT_SITES = /(^|\.)(facebook\.com|threads\.(com|net)|tiktok\.com|douyin\.com|instagram\.com)$/;

function safeName(s, max = 40) {
  return String(s || '').normalize('NFC').replace(/[\\/:*?"<>|#%{}~&\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || 'bai';
}

function extOf(url, fallback) {
  const m = String(url).split('?')[0].match(/\.(jpe?g|png|webp|gif|heic|mp4|mov|webm)$/i);
  return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : fallback;
}

function isVideoUrl(u) {
  return /\.mp4|\.mov|\.webm|\.m3u8|video|mime_type=video|\/v\/t\d+\.\d+-2\//i.test(String(u));
}

function dl(url, filename, headers) {
  return new Promise((resolve) => {
    chrome.downloads.download({ url, filename, saveAs: false, conflictAction: 'uniquify', ...(headers ? { headers } : {}) }, (id) => {
      resolve(chrome.runtime.lastError ? null : id);
    });
  });
}

async function extractMedia(postUrl) {
  const config = await getConfig();
  let cookieString = null;
  if (/facebook\.com/.test(postUrl)) {
    const c = await getFacebookCookies().catch(() => null);
    if (c && c.success) cookieString = c.cookieString;
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 120000);
  try {
    const res = await fetch(`${config.workerUrl}/api/extract-video`, {
      method: 'POST',
      headers: jsonHeaders(config),
      body: JSON.stringify({ url: postUrl, cookieString }),
      signal: ctrl.signal
    });
    const data = await res.json();
    return data && data.success ? data : { success: false, error: (data && data.error) || `HTTP ${res.status}` };
  } catch (err) {
    return { success: false, error: err.name === 'AbortError' ? 'Worker lấy video quá lâu' : config.paired ? APP_CLOSED_MESSAGE : `Không kết nối được Worker (${config.workerUrl})` };
  } finally {
    clearTimeout(t);
  }
}

// post: { url, author, text, images[], video(bool), site }
async function downloadPostMedia(post) {
  const config = await getConfig();
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let id = '';
  try {
    const u = new URL(post.url);
    id = u.searchParams.get('v') || u.searchParams.get('story_fbid') || u.pathname.split('/').filter(Boolean).pop() || '';
  } catch (_) {}
  id = safeName(id || String(Date.now()), 40);
  const folder = `PhuSocial/${day}/${safeName(post.author, 30)} - ${id.slice(-12)}`;

  let images = Array.isArray(post.images) ? post.images.slice() : [];
  let videos = [];
  let videoError = '';
  let host = '';
  try { host = new URL(post.url || post.videoPage).hostname; } catch (_) {}
  const fixTw = (u) => (/pbs\.twimg\.com\/media\//.test(u) ? u.replace(/([?&]name=)\w+/, '$1orig') : u);
  let okImages = 0;
  let okVideos = 0;
  const saved = new Set();
  const saveImages = async (list) => {
    for (const u of list.map(fixTw)) {
      if (saved.has(u)) continue;
      saved.add(u);
      if (await dl(u, `${folder}/anh-${String(saved.size).padStart(2, '0')}.${extOf(u, 'jpg')}`)) okImages++;
    }
  };

  // Ảnh trên trang: tải ngay, không chờ video
  const albumMaybeMore = /facebook\.com/.test(host) && images.length >= 4;
  if (!albumMaybeMore) await saveImages(images);

  // Cần Worker khi có video, album Facebook (trang chỉ hiện 4-5 ảnh đầu) hoặc chưa thấy ảnh nào
  const wantExtract = EXTRACT_SITES.test(host) && (post.video || albumMaybeMore || !images.length);
  if (wantExtract && (post.videoPage || post.url)) {
    // Có link reel/video riêng thì dùng (nhanh hơn link bài trong nhóm), lỗi thì thử link bài
    let ex = await extractMedia(post.video && post.videoPage ? post.videoPage : post.url);
    if (!ex.success && post.video && post.videoPage && post.url && post.url !== post.videoPage) ex = await extractMedia(post.url);
    if (ex.success) {
      const media = Array.isArray(ex.mediaUrls) && ex.mediaUrls.length ? ex.mediaUrls : (ex.videoUrl ? [ex.videoUrl] : []);
      const exVideos = media.filter(isVideoUrl);
      const exImages = media.filter((u) => !isVideoUrl(u));
      if (exVideos.length) videos = exVideos;
      else if (ex.videoUrl) videos = [ex.videoUrl];
      if (exImages.length > images.length) images = exImages;
      if (!post.text && ex.content) post.text = ex.content;
    } else if (post.video) {
      videoError = ex.error || 'không lấy được video';
    }
  } else if (post.video && !EXTRACT_SITES.test(host)) {
    videoError = 'chưa hỗ trợ tải video trên trang này';
  }
  await saveImages(images);

  for (let i = 0; i < videos.length; i++) {
    const v = videos[i];
    const src = /^https?:\/\/(localhost|127\.0\.0\.1)/.test(v) ? v
      : `${config.workerUrl}/api/download-video?url=${encodeURIComponent(v)}&filename=video-${i + 1}`;
    // Token chỉ gửi cho worker của app đã ghép, đi trong header chứ không nằm trên URL
    const headers = config.paired && src.startsWith(`${config.workerUrl}/`)
      ? Object.entries(authHeaders(config)).map(([name, value]) => ({ name, value })) : null;
    if (await dl(src, `${folder}/video-${i + 1}.mp4`, headers)) okVideos++;
  }
  if (post.text) {
    const body = `${post.text}\n\nNguồn: ${post.url || ''}\n`;
    await dl('data:text/plain;charset=utf-8,' + encodeURIComponent('﻿' + body), `${folder}/noi-dung.txt`);
  }
  return { success: true, folder, images: okImages, videos: okVideos, videoError };
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'DOWNLOAD_POST_MEDIA') {
    downloadPostMedia(request.post || {}).then(sendResponse).catch((e) => sendResponse({ success: false, message: e.message }));
    return true;
  }
  return false;
});
