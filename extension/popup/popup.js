// PhuSocial popup: Lấy bài (ô tick + cào tự động), Tìm bài, Tài khoản.
// Bài đã chọn nằm ở trang (content/post-picker.js); popup chỉ đọc và ra lệnh qua tin nhắn TZP_*.

const $ = (id) => document.getElementById(id);
let activeTab = null;
let site = null; // 'fb' | 'threads' | 'tiktok' | 'douyin' | 'reddit' | 'x' | 'instagram' | 'youtube' | null
const AT_SITES = ['threads', 'tiktok', 'x', 'instagram'];
let pageState = null;
let pollTimer = null;
let sentMap = {};
const aiState = {}; // url -> { open, mode, text, loading }

// ================================================================ tiện ích
function toast(msg, kind = 'ok', ms = 3200) {
  const t = $('toast');
  t.textContent = msg;
  t.className = `toast show ${kind}`;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.className = 'toast'; }, ms);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

const DEFAULT_APP_URL = 'http://localhost:3000';

/**
 * Mở trang Đăng tự động của PhuSocial (bản web) với ô "Dán link cào bài" điền sẵn các link.
 * Link đi trong phần #paste= của địa chỉ (không gửi lên server). Đang có tab PhuSocial thì dùng lại tab đó.
 */
async function openInApp(urls) {
  const list = (urls || []).filter(Boolean);
  if (!list.length) return false;
  const { appUrl } = await chrome.storage.local.get(['appUrl']);
  const base = (appUrl || DEFAULT_APP_URL).replace(/\/+$/, '');
  const target = `${base}/dashboard/playwright#paste=${encodeURIComponent(list.join('\n'))}`;
  let tabs = [];
  try { tabs = await chrome.tabs.query({ url: `${base}/*` }); } catch (_) { tabs = []; }
  const tab = tabs.find((t) => (t.url || '').includes('/dashboard/playwright')) || tabs[0];
  if (tab) {
    await chrome.tabs.update(tab.id, { url: target, active: true });
    if (tab.windowId != null) chrome.windows.update(tab.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: target, active: true });
  }
  return true;
}

function bg(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (res) => {
        if (chrome.runtime.lastError) return resolve(null);
        resolve(res);
      });
    } catch (_) {
      resolve(null);
    }
  });
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return `${s} giây trước`;
  if (s < 3600) return `${Math.round(s / 60)} phút trước`;
  if (s < 86400) return `${Math.round(s / 3600)} giờ trước`;
  return `${Math.round(s / 86400)} ngày trước`;
}

// ================================================================ tab & header
function initTabs() {
  const last = localStorage.getItem('tzpPopupTab') || 'pane-pick';
  const show = (id) => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === id));
    document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('is-active', p.id === id));
    $('actions').classList.toggle('hidden', id !== 'pane-pick' || document.body.classList.contains('no-site'));
    localStorage.setItem('tzpPopupTab', id);
    if (id === 'pane-account') loadAccounts();
    if (id === 'pane-sources') { renderSources(); pollHarvest(); }
  };
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => show(b.dataset.tab)));
  show(last);
}

async function checkHealth() {
  const res = await bg({ action: 'CHECK_HEALTH' });
  const set = (el, ok) => {
    el.classList.toggle('ok', !!ok);
    el.classList.toggle('down', !ok);
  };
  set($('health-backend'), res && res.backendOk);
  set($('health-worker'), res && res.workerOk);
}

// ================================================================ ghép nối với app cài trên máy

async function loadPairing() {
  const st = (await bg({ action: 'PAIR_STATUS' })) || { paired: false };
  const pairedApp = !!st.paired;
  document.body.classList.toggle('is-paired', pairedApp);
  $('pair-form').classList.toggle('hidden', pairedApp && st.state !== 'revoked');
  $('pair-off').classList.toggle('hidden', !pairedApp);
  const line = $('pair-status');
  line.className = pairedApp ? (st.state === 'ok' ? 'ok-text' : 'warn-text') : '';
  line.textContent = !pairedApp ? 'Chưa kết nối' : st.state === 'ok' ? `Đã kết nối${st.user ? ' · ' + st.user : ''}` : st.state === 'closed' ? 'App chưa mở' : 'Đã bị ngắt';
  $('pair-hint').textContent = st.message || (pairedApp ? '' : 'Trong PhuSocial Pro: Kết nối → Thêm khác → Đồng bộ 1-Chạm (Extension) → Tạo mã ghép nối.');
  $('health-backend').title = pairedApp ? 'PhuSocial Pro' : 'Backend';
  $('health-worker').title = pairedApp ? 'Dịch vụ tải video của PhuSocial Pro' : 'Worker';
}

function initPairing() {
  const connect = async () => {
    const code = $('pair-code').value.trim();
    if (!code) return toast('Nhập mã ghép nối hiện trong app.', 'warn');
    $('pair-on').disabled = true;
    const res = await bg({ action: 'PAIR_APP', code });
    $('pair-on').disabled = false;
    if (!res || !res.success) return toast((res && res.message) || 'Không ghép nối được.', 'err', 5000);
    $('pair-code').value = '';
    toast(`Đã kết nối với PhuSocial Pro${res.user ? ' của ' + res.user : ''}.`);
    await loadPairing();
    loadLanes();
    checkHealth();
  };
  $('pair-on').addEventListener('click', connect);
  $('pair-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(); });
  $('pair-off').addEventListener('click', async () => {
    await bg({ action: 'UNPAIR_APP' });
    toast('Đã ngắt kết nối với app.');
    await loadPairing();
    loadLanes();
    checkHealth();
  });
}

// ================================================================ nhận diện trang
function detectSite(url) {
  let u;
  try { u = new URL(url); } catch (_) { return { site: null }; }
  const h = u.hostname;
  const p = u.pathname;
  if (/(^|\.)threads\.(com|net)$/.test(h)) {
    let sub = 'Bảng tin';
    if (p.startsWith('/search')) sub = `Tìm kiếm "${u.searchParams.get('q') || ''}"`;
    else if (/^\/@[^/]+\/post\//.test(p)) sub = 'Bài viết';
    else if (/^\/@/.test(p)) sub = `Trang cá nhân ${p.split('/')[1]}`;
    else if (p.startsWith('/following')) sub = 'Đang theo dõi';
    return { site: 'threads', name: 'Threads', sub };
  }
  if (/(^|\.)facebook\.com$/.test(h)) {
    let sub = 'Bảng tin';
    if (p.startsWith('/search')) sub = `Tìm kiếm "${u.searchParams.get('q') || ''}"`;
    else if (p.startsWith('/groups/')) sub = 'Nhóm';
    else if (p.startsWith('/reel') || p.startsWith('/watch')) sub = 'Video';
    else if (p !== '/' && p !== '') sub = 'Trang / trang cá nhân';
    return { site: 'fb', name: 'Facebook', sub };
  }
  const others = [
    [/(^|\.)tiktok\.com$/, 'tiktok', 'TikTok'],
    [/(^|\.)douyin\.com$/, 'douyin', 'Douyin'],
    [/(^|\.)reddit\.com$/, 'reddit', 'Reddit'],
    [/(^|\.)(x|twitter)\.com$/, 'x', 'X'],
    [/(^|\.)instagram\.com$/, 'instagram', 'Instagram'],
    [/(^|\.)youtube\.com$/, 'youtube', 'YouTube'],
  ];
  for (const [re, id, name] of others) {
    if (!re.test(h)) continue;
    let sub = 'Bảng tin';
    if (/search|results|explore/.test(p)) sub = 'Tìm kiếm';
    else if (/^\/@|^\/user\/|^\/u\/|^\/channel\/|^\/c\//.test(p)) sub = 'Trang cá nhân';
    else if (/^\/r\//.test(p)) sub = 'Cộng đồng ' + p.split('/')[2];
    else if (p.length > 1) sub = p.split('/')[1];
    return { site: id, name, sub };
  }
  return { site: null };
}

// Gửi lệnh cho bộ chọn bài; tab mở trước khi cài/cập nhật extension thì tự nạp script
async function toPage(message) {
  if (!activeTab) return null;
  const send = () => new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(activeTab.id, message, (res) => {
        if (chrome.runtime.lastError) return resolve(null);
        resolve(res || null);
      });
    } catch (_) {
      resolve(null);
    }
  });
  let res = await send();
  if (res) return res;
  try {
    await chrome.scripting.insertCSS({ target: { tabId: activeTab.id }, files: ['content/post-picker.css'] });
    await chrome.scripting.executeScript({ target: { tabId: activeTab.id }, files: ['content/post-picker.js'] });
    await new Promise((r) => setTimeout(r, 250));
    res = await send();
  } catch (_) {}
  return res;
}

// ================================================================ LẤY BÀI
function renderState(state) {
  pageState = state;
  if (!state) return;
  $('mode-toggle').checked = !!state.modeOn;
  $('loaded-line').textContent = state.modeOn
    ? `Đang hiện ô tick, ${state.loaded} bài đã tải trên trang`
    : 'Bật để tick chọn từng bài khi lướt';

  // tiến độ cào
  const j = state.job || {};
  $('scrape-start').classList.toggle('hidden', !!j.running);
  $('scrape-stop').classList.toggle('hidden', !j.running);
  $('scrape-progress').classList.toggle('hidden', !j.running);
  if (j.running) {
    $('scrape-bar').style.width = `${Math.round(((j.added || 0) / Math.max(1, j.total || 1)) * 100)}%`;
    $('scrape-line').textContent = `Đã lấy ${j.added}/${j.total} bài${j.skipped ? ` · ${j.skipped} bài bị lọc` : ''}`;
  } else if (renderState._wasRunning) {
    $('scrape-line').textContent = `Cào xong: thêm ${j.added}/${j.total} bài${j.ended ? ', trang không còn bài' : ''}${j.skipped ? `, ${j.skipped} bài bị lọc` : ''}${j.failed ? `, ${j.failed} bài không lấy được link` : ''}.`;
  }
  renderState._wasRunning = !!j.running;

  // danh sách
  const items = state.items || [];
  $('sel-count').textContent = items.length;
  const sig = sortMode + items.map((i) => i.url).join('|');
  if (sig !== renderState._sig) {
    renderState._sig = sig;
    const list = $('sel-list');
    if (!items.length) {
      list.innerHTML = '<div class="empty">Chưa chọn bài nào. Tick ô ở góc mỗi bài, hoặc bấm Bắt đầu cào.</div>';
    } else {
      list.innerHTML = sortItems(items).map((it, i) => itemHtml(it, i)).join('');
      bindItemEvents(list);
    }
  }
  const has = items.length > 0;
  ['act-copy', 'act-open', 'act-csv', 'act-inbox', 'act-queue', 'act-copy-full'].forEach((id) => { $(id).disabled = !has; });
}

async function refreshState() {
  if (!site) return;
  const res = await toPage({ action: 'TZP_STATE' });
  if (res && res.state) renderState(res.state);
}

function fmtNum(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.0', '') + 'Tr';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace('.0', '') + 'K';
  return String(n);
}

function platformOf(url) {
  const h = (() => { try { return new URL(url).hostname; } catch (_) { return ''; } })();
  if (/facebook\.com$/.test(h)) return 'fb';
  if (/threads\.(com|net)$/.test(h)) return 'threads';
  if (/tiktok\.com$/.test(h)) return 'tiktok';
  if (/douyin\.com$/.test(h)) return 'douyin';
  if (/reddit\.com$/.test(h)) return 'reddit';
  if (/(^|\.)(x|twitter)\.com$/.test(h)) return 'x';
  if (/instagram\.com$/.test(h)) return 'instagram';
  if (/youtube\.com$/.test(h)) return 'youtube';
  return '';
}

const PLATFORM_NAME = { fb: 'Facebook', threads: 'Threads', tiktok: 'TikTok', douyin: 'Douyin', reddit: 'Reddit', x: 'X', instagram: 'Instagram', youtube: 'YouTube' };

// Sắp xếp danh sách bài đã chọn (hiển thị, copy, gửi đều theo thứ tự này)
let sortMode = localStorage.getItem('tzpSort') || 'picked';
function pCount(s) {
  if (!s) return 0;
  const m = String(s).replace(/\s/g, '').match(/^([\d.,]+)(K|k|M|m|Tr|tr|N|n|B|b|万|w|亿)?$/);
  if (!m) return 0;
  const u = (m[2] || '').toLowerCase();
  let v = parseFloat(u ? m[1].replace(',', '.') : m[1].replace(/[.,]/g, '')) || 0;
  v *= { k: 1e3, n: 1e3, m: 1e6, tr: 1e6, b: 1e9, '万': 1e4, w: 1e4, '亿': 1e8 }[u] || 1;
  return v;
}
function sortItems(items) {
  const list = items.slice();
  if (sortMode === 'hot') list.sort((a, b) => (b.perHour || 0) - (a.perHour || 0));
  else if (sortMode === 'likes') list.sort((a, b) => (pCount(b.likes) || pCount(b.views) / 50) - (pCount(a.likes) || pCount(a.views) / 50));
  else if (sortMode === 'new') list.sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0));
  return list;
}

function tagsHtml(it) {
  const tags = [];
  if (sentMap[it.url]) tags.push('<span class="tag tag-seen">Đã lấy</span>');
  if (it.perHour != null && it.perHour > 0) {
    const v = it.perHourUnit === 'view';
    tags.push(`<span class="tag${it.perHour >= (v ? 4000 : 200) ? ' tag-hot' : ''}">+${fmtNum(it.perHour)}${v ? ' view' : ''}/giờ</span>`);
  }
  if (it.video) tags.push('<span class="tag">Video</span>');
  if (it.images && it.images.length) tags.push(`<span class="tag">${it.images.length} ảnh</span>`);
  return tags.length ? `<div class="tags">${tags.join('')}</div>` : '';
}

function aiBoxHtml(url) {
  const st = aiState[url];
  if (!st || !st.open) return '';
  const modes = [['REWRITE', 'Viết lại'], ['SHORTEN', 'Rút gọn'], ['HOOK', 'Hook'], ['HASHTAG', 'Hashtag']];
  return `<div class="ai-box" data-url="${esc(url)}">
    <div class="seg">${modes.map(([v, l]) => `<button class="seg-item${st.mode === v ? ' is-active' : ''}" data-mode="${v}">${l}</button>`).join('')}</div>
    <textarea placeholder="${st.loading ? 'AI đang viết…' : 'Bấm một kiểu ở trên để AI viết lại nội dung bài'}">${esc(st.text || '')}</textarea>
    <div class="row">
      <button class="btn" data-ai="copy">Copy nội dung</button>
      <button class="btn btn-primary" data-ai="queue" data-web-only>Đưa vào hàng đợi</button>
    </div>
  </div>`;
}

function itemHtml(it, i) {
  const meta = [];
  if (it.likes) meta.push(`${esc(it.likes)} ${site === 'fb' ? 'cảm xúc' : 'like'}`);
  if (it.replies) meta.push(`${esc(it.replies)} bình luận`);
  if (it.shares) meta.push(`${esc(it.shares)} chia sẻ`);
  if (it.views) meta.push(`${esc(it.views)} lượt xem`);
  const platform = platformOf(it.url);
  const who = it.username ? (AT_SITES.includes(platform) && !it.username.startsWith('@') ? '@' + it.username : it.username) : 'Bài viết';
  return `<div class="item" data-url="${esc(it.url)}">
    <div class="item-idx">${i + 1}</div>
    <div class="item-body">
      <div class="item-who">${esc(who)}${it.source ? ` <span class="muted small">· ${esc(it.source)}</span>` : ''}</div>
      ${it.text ? `<div class="item-text">${esc(it.text)}</div>` : ''}
      ${meta.length ? `<div class="item-meta">${meta.join(' · ')}</div>` : ''}
      ${tagsHtml(it)}
      <a class="item-url" href="${esc(it.url)}" target="_blank" title="${esc(it.url)}">${esc(it.url.replace(/^https:\/\/www\./, ''))}</a>
      <div class="item-actions"><button class="link" data-act="ai">${aiState[it.url] && aiState[it.url].open ? 'Đóng viết lại' : 'Viết lại bằng AI'}</button></div>
      ${aiBoxHtml(it.url)}
    </div>
    ${it.source ? '' : `<button class="item-x" data-url="${esc(it.url)}" title="Bỏ chọn bài này">×</button>`}
  </div>`;
}

function itemByUrl(url) {
  const fromPage = ((pageState && pageState.items) || []).find((i) => i.url === url);
  return fromPage || (harvestResults || []).find((i) => i.url === url) || { url };
}

async function runAi(url, mode, itemEl) {
  const it = itemByUrl(url);
  if (!it.text) return toast('Bài này chưa đọc được nội dung để viết lại.', 'warn');
  aiState[url] = { ...(aiState[url] || {}), open: true, mode, loading: true };
  rerenderItem(itemEl, it);
  const res = await bg({ action: 'AI_REWRITE', content: it.text, mode });
  aiState[url].loading = false;
  if (res && res.success) aiState[url].text = res.content;
  else toast(`AI lỗi: ${(res && res.message) || 'mất kết nối'}`, 'err', 5000);
  rerenderItem(itemEl, it);
}

function rerenderItem(itemEl, it) {
  // ô có thể đã được vẽ lại (AI trả lời chậm): tìm lại theo link
  if (!itemEl || !itemEl.isConnected) {
    itemEl = Array.from(document.querySelectorAll('.item[data-url]')).find((el) => el.dataset.url === it.url);
  }
  if (!itemEl) return;
  const idx = Array.from(itemEl.parentElement.children).indexOf(itemEl);
  const tmp = document.createElement('div');
  tmp.innerHTML = itemHtml(it, idx);
  const fresh = tmp.firstElementChild;
  itemEl.replaceWith(fresh);
  bindItemEvents(fresh.parentElement, fresh);
}

function bindItemEvents(root, only) {
  const scope = only || root;
  scope.querySelectorAll('.item-x').forEach((b) => b.addEventListener('click', async () => {
    renderState(((await toPage({ action: 'TZP_REMOVE', url: b.dataset.url })) || {}).state);
  }));
  scope.querySelectorAll('[data-act="ai"]').forEach((b) => b.addEventListener('click', () => {
    const itemEl = b.closest('.item');
    const url = itemEl.dataset.url;
    const st = aiState[url] || { mode: 'REWRITE' };
    st.open = !st.open;
    aiState[url] = st;
    if (st.open && !st.text && !st.loading) runAi(url, st.mode || 'REWRITE', itemEl);
    else rerenderItem(itemEl, itemByUrl(url));
  }));
  scope.querySelectorAll('.ai-box').forEach((box) => {
    const url = box.dataset.url;
    const ta = box.querySelector('textarea');
    ta.addEventListener('input', () => { aiState[url].text = ta.value; });
    box.querySelectorAll('[data-mode]').forEach((m) => m.addEventListener('click', () => runAi(url, m.dataset.mode, box.closest('.item'))));
    box.querySelector('[data-ai="copy"]').addEventListener('click', async () => {
      if (!ta.value.trim()) return;
      await copyText(ta.value);
      toast('Đã copy nội dung viết lại.');
    });
    box.querySelector('[data-ai="queue"]').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (!ta.value.trim()) return toast('Chưa có nội dung.', 'warn');
      btn.disabled = true;
      const res = await bg({ action: 'QUEUE_WITH_CAPTION', url, caption: ta.value, publishNow: $('act-now').checked });
      btn.disabled = false;
      if (res && res.success) toast('Đã đưa bài vào hàng đợi với nội dung mới.');
      else toast(`Lỗi: ${(res && res.message) || 'mất kết nối'}`, 'err', 5000);
    });
  });
}

function selectedUrls() {
  return sortItems((pageState && pageState.items) || []).map((i) => i.url);
}

function initPick() {
  $('open-threads').addEventListener('click', () => chrome.tabs.create({ url: 'https://www.threads.com/' }));
  chrome.storage.local.get('psShowOldButtons').then((d) => { $('old-buttons').checked = !!d.psShowOldButtons; });
  $('old-buttons').addEventListener('change', (e) => chrome.storage.local.set({ psShowOldButtons: e.target.checked }));
  $('open-dl-settings').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://settings/downloads' }));
  chrome.storage.local.get('tzpLikeOnTick').then((d) => { $('like-toggle').checked = !!d.tzpLikeOnTick; });
  $('like-toggle').addEventListener('change', (e) => {
    chrome.storage.local.set({ tzpLikeOnTick: e.target.checked });
    toast(e.target.checked ? 'Bật: tick bài nào sẽ bấm Thích bài đó.' : 'Tắt: tick chỉ chọn bài, không bấm Thích.');
  });
  $('sel-sort').value = sortMode;
  $('sel-sort').addEventListener('change', (e) => {
    sortMode = e.target.value;
    localStorage.setItem('tzpSort', sortMode);
    renderState._sig = null;
    if (pageState) renderState(pageState);
  });
  $('open-facebook').addEventListener('click', () => chrome.tabs.create({ url: 'https://www.facebook.com/' }));

  $('mode-toggle').addEventListener('change', async (e) => {
    renderState(((await toPage({ action: 'TZP_SET_MODE', on: e.target.checked })) || {}).state);
  });

  // nhớ thông số cào + bộ lọc
  ['scrape-limit', 'scrape-likes', 'scrape-replies', 'f-age', 'f-perhour', 'f-words'].forEach((id) => {
    const v = localStorage.getItem('tzp_' + id);
    if (v !== null) $(id).value = v;
    $(id).addEventListener('change', () => { localStorage.setItem('tzp_' + id, $(id).value); updateFilterSummary(); });
  });
  ['f-skip-seen', 'f-media'].forEach((id) => {
    const v = localStorage.getItem('tzp_' + id);
    if (v !== null) $(id).checked = v === '1';
    $(id).addEventListener('change', () => { localStorage.setItem('tzp_' + id, $(id).checked ? '1' : '0'); updateFilterSummary(); });
  });
  updateFilterSummary();

  $('scrape-start').addEventListener('click', async () => {
    const res = await toPage({ action: 'TZP_SCRAPE', ...scrapeOpts() });
    if (!res) return toast('Không kết nối được trang. Tải lại trang rồi thử lại.', 'err');
    $('scrape-line').textContent = 'Đang cào… có thể đóng popup, trang vẫn tiếp tục.';
    renderState(res.state);
  });
  $('scrape-stop').addEventListener('click', async () => {
    renderState(((await toPage({ action: 'TZP_STOP' })) || {}).state);
  });

  $('sel-all').addEventListener('click', async () => {
    $('sel-all').disabled = true;
    toast(site === 'fb' ? 'Đang lấy link các bài trên trang…' : 'Đang chọn…', 'ok', 1500);
    const res = await toPage({ action: 'TZP_SELECT_ALL' });
    $('sel-all').disabled = false;
    if (res) renderState(res.state);
  });
  $('sel-clear').addEventListener('click', async () => {
    renderState(((await toPage({ action: 'TZP_CLEAR' })) || {}).state);
  });

  $('act-copy').addEventListener('click', async () => {
    const urls = selectedUrls();
    if (!urls.length) return;
    await copyText(urls.join('\n'));
    toPage({ action: 'TZP_SENT', urls, where: 'copy' });
    toast(`Đã copy ${urls.length} link.`);
  });
  $('act-open').addEventListener('click', async () => {
    const urls = selectedUrls();
    if (!urls.length) return;
    await openInApp(urls);
    toPage({ action: 'TZP_SENT', urls, where: 'app' });
  });
  $('act-csv').addEventListener('click', async () => {
    await toPage({ action: 'TZP_CSV' });
    toast('Đã tải file CSV (xem thư mục Tải về).');
  });
  $('act-inbox').addEventListener('click', () => sendInbox(selectedUrls(), $('act-inbox')));
  $('act-queue').addEventListener('click', async () => {
    const urls = selectedUrls();
    if (!urls.length) return;
    const publishNow = $('act-now').checked;
    $('act-queue').disabled = true;
    const res = await bg({ action: 'SEND_URLS_TO_QUEUE', urls, options: { publishNow } });
    $('act-queue').disabled = false;
    if (res && res.success) toast(`Đã thêm ${urls.length} bài vào hàng đợi đăng${publishNow ? ' (đăng ngay)' : ''}.`);
    else toast(`Gửi hàng đợi lỗi: ${(res && res.message) || 'mất kết nối'}`, 'err', 5000);
  });
}

function scrapeOpts() {
  return {
    limit: Math.max(1, Math.min(300, parseInt($('scrape-limit').value, 10) || 20)),
    minLikes: parseInt($('scrape-likes').value, 10) || 0,
    minReplies: parseInt($('scrape-replies').value, 10) || 0,
    skipSeen: $('f-skip-seen').checked,
    mediaOnly: $('f-media').checked,
    maxAgeHours: parseFloat($('f-age').value) || 0,
    minPerHour: parseInt($('f-perhour').value, 10) || 0,
    excludeWords: $('f-words').value,
  };
}

function updateFilterSummary() {
  const o = scrapeOpts();
  const n = [o.skipSeen, o.mediaOnly, site !== 'fb' && o.maxAgeHours > 0, site !== 'fb' && o.minPerHour > 0, !!o.excludeWords.trim()].filter(Boolean).length;
  $('filter-summary').textContent = n ? `· đang bật ${n}` : '';
}

async function sendInbox(urls, btn) {
  if (!urls.length) return;
  if (urls.length > 300) return toast('Tối đa 300 link mỗi lần gửi.', 'warn');
  btn.disabled = true;
  const laneId = $('lane-select').value || null;
  const res = await bg({ action: 'SEND_URLS_TO_INBOX', urls, laneId });
  btn.disabled = false;
  if (res && res.success) {
    const d = res.data || {};
    toast(`Đã gửi vào Hộp bài${d.laneName ? ', tuyến ' + d.laneName : ''}: thêm ${d.added || 0}, cập nhật ${d.moved || 0}.`, 'ok', 4500);
    toPage({ action: 'TZP_SENT', urls, where: 'inbox' });
  } else {
    toast(`Gửi Hộp bài lỗi: ${(res && res.message) || 'mất kết nối'}`, 'err', 5000);
  }
}

async function loadLanes() {
  const sel = $('lane-select');
  const { tzpLaneId } = await chrome.storage.local.get('tzpLaneId');
  const res = await bg({ action: 'GET_LANES' });
  sel.length = 1; // giữ "Không chọn tuyến"
  (res && res.lanes || []).forEach((l) => {
    const o = document.createElement('option');
    o.value = l.id;
    o.textContent = l.name;
    sel.appendChild(o);
  });
  if (tzpLaneId) sel.value = String(tzpLaneId);
}

function initLanes() {
  const sel = $('lane-select');
  loadLanes();
  sel.addEventListener('change', () => chrome.storage.local.set({ tzpLaneId: sel.value ? Number(sel.value) : null }));

  $('act-copy-full').addEventListener('click', async () => {
    const items = (pageState && pageState.items) || [];
    if (!items.length) return;
    const text = items.map((it) => {
      const st = aiState[it.url];
      const body = (st && st.text) || it.text || '';
      return `${it.url}\n${body}`.trim();
    }).join('\n\n');
    await copyText(text);
    toast(`Đã copy ${items.length} bài kèm nội dung.`);
  });
}

async function loadSentMap() {
  const st = await chrome.storage.local.get('tzpSentUrls');
  sentMap = st.tzpSentUrls || {};
  bg({ action: 'GET_SENT_URLS' }).then((r) => { if (r && r.map) { sentMap = r.map; renderState._sig = null; if (pageState) renderState(pageState); } });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch.tzpSentUrls) {
      sentMap = ch.tzpSentUrls.newValue || {};
      renderState._sig = null;
      if (pageState) renderState(pageState);
    }
  });
}

// ================================================================ NGUỒN YÊU THÍCH
let harvestResults = [];
let harvestTimer = null;

function sourceName(url, title) {
  if (title) return title.replace(/\s*[•|-]\s*(Threads|Facebook).*$/i, '').replace(/^\(\d+\)\s*/, '').trim().slice(0, 60);
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    return (parts[0] === 'groups' ? 'Nhóm ' + (parts[1] || '') : parts[0] || u.hostname).slice(0, 60);
  } catch (_) { return url; }
}

function validSourceUrl(url) {
  try {
    const u = new URL(url);
    return /(^|\.)(threads\.(com|net)|facebook\.com|tiktok\.com|douyin\.com|reddit\.com|x\.com|twitter\.com|instagram\.com|youtube\.com)$/.test(u.hostname)
      && u.pathname.length > 1 && !/\/post\/|\/posts\/|permalink|\/reel\/|\/status\/|\/video\/|\/comments\/|\/p\/|watch|\/shorts\//.test(u.pathname);
  } catch (_) { return false; }
}

async function getSources() {
  const { tzpSources = [] } = await chrome.storage.local.get('tzpSources');
  return tzpSources;
}

async function addSource(url, title) {
  if (!validSourceUrl(url)) return toast('Link phải là trang cá nhân Threads, Page hoặc nhóm Facebook (không phải link 1 bài).', 'warn', 4500);
  const list = await getSources();
  const clean = url.split('#')[0];
  if (list.some((s) => s.url === clean)) return toast('Nguồn này đã có.', 'warn');
  list.push({ url: clean, name: sourceName(clean, title), on: true, at: Date.now() });
  await chrome.storage.local.set({ tzpSources: list });
  renderSources();
  toast('Đã thêm nguồn.');
}

async function renderSources() {
  const list = await getSources();
  $('src-count').textContent = list.length;
  const box = $('src-list');
  if (!list.length) { box.innerHTML = '<div class="empty">Chưa có nguồn nào. Mở trang Threads/Page/nhóm rồi bấm Thêm trang đang mở.</div>'; return; }
  box.innerHTML = list.map((s, i) => `<div class="item" data-i="${i}">
      <input type="checkbox" class="src-on" ${s.on !== false ? 'checked' : ''} title="Bật để cào nguồn này">
      <div class="item-body"><div class="item-who">${esc(s.name)}</div><a class="item-url" href="${esc(s.url)}" target="_blank">${esc(s.url.replace(/^https:\/\/(www\.)?/, ''))}</a></div>
      <button class="item-x" title="Xoá nguồn">×</button>
    </div>`).join('');
  box.querySelectorAll('.item').forEach((el) => {
    const i = +el.dataset.i;
    el.querySelector('.src-on').addEventListener('change', async (e) => {
      const l = await getSources();
      l[i].on = e.target.checked;
      await chrome.storage.local.set({ tzpSources: l });
    });
    el.querySelector('.item-x').addEventListener('click', async () => {
      const l = await getSources();
      l.splice(i, 1);
      await chrome.storage.local.set({ tzpSources: l });
      renderSources();
    });
  });
}

function renderHarvest(res) {
  const st = (res && res.state) || {};
  harvestResults = (res && res.results) || [];
  $('harvest-start').classList.toggle('hidden', !!st.running);
  $('harvest-stop').classList.toggle('hidden', !st.running);
  $('harvest-progress').classList.toggle('hidden', !st.running);
  if (st.running) {
    $('harvest-bar').style.width = `${Math.round(((st.index - 1) / Math.max(1, st.total)) * 100)}%`;
    $('harvest-line').textContent = `Nguồn ${st.index}/${st.total}: ${st.current} · thêm ${st.added} bài`;
  } else if (renderHarvest._was) {
    $('harvest-line').textContent = `Cào xong: thêm ${st.added} bài mới${st.errors && st.errors.length ? ` · lỗi: ${st.errors.join('; ')}` : ''}.`;
  }
  renderHarvest._was = !!st.running;
  $('hv-count').textContent = harvestResults.length;
  const sig = harvestResults.map((r) => r.url).join('|');
  if (sig !== renderHarvest._sig) {
    renderHarvest._sig = sig;
    const box = $('hv-list');
    box.innerHTML = harvestResults.length
      ? harvestResults.slice(0, 200).map((it, i) => itemHtml(it, i)).join('')
      : '<div class="empty">Chưa có kết quả.</div>';
    bindItemEvents(box);
  }
}

async function pollHarvest() {
  renderHarvest(await bg({ action: 'HARVEST_STATE' }));
  clearInterval(harvestTimer);
  harvestTimer = setInterval(async () => {
    if (!$('pane-sources').classList.contains('is-active')) return;
    renderHarvest(await bg({ action: 'HARVEST_STATE' }));
  }, 1500);
}

function initSources() {
  $('src-add-current').addEventListener('click', () => {
    if (!activeTab) return;
    addSource(activeTab.url, activeTab.title);
  });
  $('src-add').addEventListener('click', () => { addSource($('src-url').value.trim()); $('src-url').value = ''; });
  $('src-url').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('src-add').click(); });
  $('harvest-start').addEventListener('click', async () => {
    const list = (await getSources()).filter((s) => s.on !== false);
    if (!list.length) return toast('Chưa có nguồn nào đang bật.', 'warn');
    await bg({ action: 'HARVEST_START', opts: scrapeOpts() });
    $('harvest-line').textContent = 'Đang mở cửa sổ cào… có thể đóng popup, extension vẫn chạy.';
    setTimeout(pollHarvest, 800);
  });
  $('harvest-stop').addEventListener('click', () => bg({ action: 'HARVEST_STOP' }));
  $('hv-copy').addEventListener('click', async () => {
    if (!harvestResults.length) return;
    await copyText(harvestResults.map((r) => r.url).join('\n'));
    bg({ action: 'REMEMBER_SENT', urls: harvestResults.map((r) => r.url), where: 'copy' });
    toast(`Đã copy ${harvestResults.length} link.`);
  });
  $('hv-open').addEventListener('click', async () => {
    if (!harvestResults.length) return;
    await openInApp(harvestResults.map((r) => r.url));
    bg({ action: 'REMEMBER_SENT', urls: harvestResults.map((r) => r.url), where: 'app' });
  });
  $('hv-inbox').addEventListener('click', () => sendInbox(harvestResults.map((r) => r.url), $('hv-inbox')));
  $('hv-clear').addEventListener('click', async () => {
    await bg({ action: 'HARVEST_CLEAR' });
    pollHarvest();
  });
}

// Bài lưu từ nút "Lưu bài này" / Copy trên Facebook (tính năng cũ)
async function loadCollected() {
  const res = await bg({ action: 'GET_COLLECTED_LINKS' });
  const list = (res && res.list) || [];
  $('col-count').textContent = list.length;
  $('collected-box').classList.toggle('hidden', list.length === 0);
  $('col-list').innerHTML = list.map((it, i) => `<div class="item">
      <div class="item-idx">${i + 1}</div>
      <div class="item-body">
        <div class="item-who">${esc(it.title || 'Bài viết Facebook')}</div>
        <div class="item-meta"><a class="item-url" href="${esc(it.url)}" target="_blank">${esc(it.url)}</a></div>
      </div></div>`).join('');
  return list;
}

function initCollected() {
  $('col-copy').addEventListener('click', async () => {
    const list = await loadCollected();
    if (!list.length) return;
    await copyText(list.map((i) => i.url).join('\n'));
    toast(`Đã copy ${list.length} link.`);
  });
  $('col-open').addEventListener('click', async () => {
    const list = await loadCollected();
    if (!list.length) return;
    await openInApp(list.map((i) => i.url));
  });
  $('col-inbox').addEventListener('click', async () => {
    const list = await loadCollected();
    sendInbox(list.map((i) => i.url), $('col-inbox'));
  });
  $('col-clear').addEventListener('click', async () => {
    await bg({ action: 'CLEAR_COLLECTED_LINKS' });
    loadCollected();
    toast('Đã xoá danh sách.');
  });
}

// ================================================================ TÌM BÀI
let searchWhere = localStorage.getItem('tzpSearchWhere') || 'threads';

function buildSearchUrl(kw, where, recent) {
  const q = encodeURIComponent(kw);
  if (where === 'threads') return `https://www.threads.com/search?q=${q}&serp_type=default${recent ? '&filter=recent' : ''}`;
  if (where === 'fb-videos') return `https://www.facebook.com/search/videos?q=${q}`;
  if (where === 'tiktok') return `https://www.tiktok.com/search/video?q=${q}`;
  if (where === 'douyin') return `https://www.douyin.com/search/${q}?type=video`;
  if (where === 'reddit') return `https://www.reddit.com/search/?q=${q}&type=posts${recent ? '&sort=new' : ''}`;
  if (where === 'x') return `https://x.com/search?q=${q}&src=typed_query${recent ? '&f=live' : ''}`;
  if (where === 'instagram') return `https://www.instagram.com/explore/search/keyword/?q=${q}`;
  if (where === 'youtube') return `https://www.youtube.com/results?search_query=${q}${recent ? '&sp=CAI%253D' : ''}`;
  let url = `https://www.facebook.com/search/posts?q=${q}`;
  if (recent) {
    const filters = btoa(JSON.stringify({ 'recent_posts:0': JSON.stringify({ name: 'recent_posts', args: '' }) }));
    url += `&filters=${encodeURIComponent(filters)}`;
  }
  return url;
}

const WHERE_LABEL = { threads: 'Threads', 'fb-posts': 'Facebook bài viết', 'fb-videos': 'Facebook video', tiktok: 'TikTok', douyin: 'Douyin', reddit: 'Reddit', x: 'X', instagram: 'Instagram', youtube: 'YouTube' };

async function renderHistory() {
  const { tzpSearchHistory = [] } = await chrome.storage.local.get('tzpSearchHistory');
  const box = $('kw-history');
  if (!tzpSearchHistory.length) {
    box.innerHTML = '<div class="empty">Chưa có.</div>';
    return;
  }
  box.innerHTML = tzpSearchHistory.map((h, i) => `<div class="item item-click" data-i="${i}">
      <div class="item-body"><div class="item-who">${esc(h.kw)}</div><div class="item-meta">${esc(WHERE_LABEL[h.where] || h.where)}${h.recent ? ' · mới nhất' : ''} · ${ago(h.at)}</div></div>
    </div>`).join('');
  box.querySelectorAll('.item-click').forEach((el) => el.addEventListener('click', () => {
    const h = tzpSearchHistory[+el.dataset.i];
    $('kw').value = h.kw;
    setWhere(h.where);
    $('kw-recent').checked = !!h.recent;
    $('kw').focus();
  }));
}

function setWhere(v) {
  searchWhere = v;
  localStorage.setItem('tzpSearchWhere', v);
  document.querySelectorAll('#kw-where .seg-item').forEach((b) => b.classList.toggle('is-active', b.dataset.v === v));
}

function initSearch() {
  setWhere(searchWhere);
  $('kw-newtab').checked = localStorage.getItem('tzpSearchNewTab') === '1';
  $('kw-newtab').addEventListener('change', (e) => localStorage.setItem('tzpSearchNewTab', e.target.checked ? '1' : '0'));
  document.querySelectorAll('#kw-where .seg-item').forEach((b) => b.addEventListener('click', () => setWhere(b.dataset.v)));

  const go = async () => {
    const kw = $('kw').value.trim();
    if (!kw) { $('kw').focus(); return toast('Nhập từ khoá trước đã.', 'warn'); }
    const recent = $('kw-recent').checked;
    const url = buildSearchUrl(kw, searchWhere, recent);
    const { tzpSearchHistory = [] } = await chrome.storage.local.get('tzpSearchHistory');
    const hist = [{ kw, where: searchWhere, recent, at: Date.now() }, ...tzpSearchHistory.filter((h) => !(h.kw === kw && h.where === searchWhere))].slice(0, 12);
    await chrome.storage.local.set({ tzpSearchHistory: hist, tzpForceOnUntil: Date.now() + 90 * 1000 });
    if ($('kw-newtab').checked || !activeTab) chrome.tabs.create({ url });
    else {
      await chrome.tabs.update(activeTab.id, { url });
      window.close();
    }
  };
  $('kw-go').addEventListener('click', go);
  // Mở cùng lúc nhiều nền tảng (tab mới, chạy nền)
  $('kw-all').addEventListener('click', async () => {
    const kw = $('kw').value.trim();
    if (!kw) { $('kw').focus(); return toast('Nhập từ khoá trước đã.', 'warn'); }
    const recent = $('kw-recent').checked;
    const wheres = ['threads', 'fb-posts', 'tiktok', 'reddit', 'x', 'youtube'];
    await chrome.storage.local.set({ tzpForceOnUntil: Date.now() + 120 * 1000 });
    wheres.forEach((w, i) => chrome.tabs.create({ url: buildSearchUrl(kw, w, recent), active: i === 0 }));
  });
  $('kw').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  $('kw-clear-history').addEventListener('click', async () => {
    await chrome.storage.local.set({ tzpSearchHistory: [] });
    renderHistory();
  });
  renderHistory();
}

// ================================================================ TÀI KHOẢN
function setText(id, text, cls) {
  const el = $(id);
  el.textContent = text;
  el.className = cls || '';
}

async function loadAccounts() {
  const fb = await bg({ action: 'GET_FB_COOKIE' });
  if (!fb || !fb.success) {
    setText('fb-status', 'Chưa đăng nhập Facebook trên Chrome', 'bad-text');
    setText('fb-uid', '-');
  } else if (fb.hasAuth) {
    setText('fb-status', 'Đã đăng nhập', 'ok-text');
    setText('fb-uid', fb.userId || '-');
  } else {
    setText('fb-status', 'Thiếu cookie đăng nhập (c_user / xs)', 'warn-text');
    setText('fb-uid', fb.userId || '-');
  }
  const fa = await bg({ action: 'GET_FB_AUTOSYNC_STATUS' });
  if (fa) {
    $('fb-auto').checked = !!fa.autoSync;
    if (fa.lastSync) setText('fb-last', `${fa.lastSync.ok ? 'Thành công' : 'Lỗi'} · ${ago(fa.lastSync.at)}`, fa.lastSync.ok ? 'ok-text' : 'warn-text');
    else setText('fb-last', 'Chưa đồng bộ lần nào');
  }

  const th = await bg({ action: 'GET_THREADS_STATUS' });
  if (th) {
    setText('th-status', th.loggedIn ? `Đã đăng nhập (ID ${th.dsUserId})` : 'Chưa đăng nhập threads.com', th.loggedIn ? 'ok-text' : 'bad-text');
    $('th-auto').checked = !!th.autoSync;
    if (th.lastSync) {
      const who = th.lastSync.username ? ` · @${th.lastSync.username}` : '';
      setText('th-last', `${th.lastSync.ok ? 'Thành công' : 'Lỗi'} · ${ago(th.lastSync.at)}${who}`, th.lastSync.ok ? 'ok-text' : 'warn-text');
    } else {
      setText('th-last', 'Chưa đồng bộ lần nào');
    }
  }

  const cfg = await chrome.storage.local.get(['backendUrl', 'workerUrl']);
  $('cfg-backend').value = cfg.backendUrl || 'http://localhost:8081';
  $('cfg-worker').value = cfg.workerUrl || 'http://localhost:3001';
}

function initAccounts() {
  $('fb-auto').addEventListener('change', (e) => bg({ action: 'SET_FB_AUTOSYNC', enabled: e.target.checked }));
  $('th-auto').addEventListener('change', (e) => bg({ action: 'SET_THREADS_AUTOSYNC', enabled: e.target.checked }));
  $('fb-refresh').addEventListener('click', () => { loadAccounts(); toast('Đã kiểm tra lại.'); });
  $('fb-copy').addEventListener('click', async () => {
    const res = await bg({ action: 'GET_FB_COOKIE' });
    if (res && res.cookieString) {
      await copyText(res.cookieString);
      toast('Đã copy chuỗi cookie Facebook.');
    } else toast('Không lấy được cookie Facebook.', 'err');
  });
  $('fb-sync').addEventListener('click', async () => {
    const btn = $('fb-sync');
    btn.disabled = true;
    btn.textContent = 'Đang đồng bộ…';
    const res = await bg({ action: 'SYNC_FB_COOKIE' });
    btn.disabled = false;
    btn.textContent = 'Đồng bộ nick này vào PhuSocial';
    if (res && res.success) {
      const name = (res.account && res.account.pageName) || res.profileName || '';
      toast(`${res.created ? 'Đã thêm Via mới' : 'Đã đồng bộ nick'}${name ? ' "' + name + '"' : ''}${res.cUser ? ' (UID ' + res.cUser + ')' : ''}.`, 'ok', 5000);
      // Via mới: quét luôn các Trang nick này quản lý
      if (res.created) $('fb-scan').click();
    }
    else toast(`Đồng bộ lỗi: ${(res && res.message) || 'mất kết nối'}`, 'err', 5000);
    loadAccounts();
  });
  const paintPageScan = (st) => {
    const line = $('fb-scan-line');
    const btn = $('fb-scan');
    if (!st) { line.textContent = ''; btn.disabled = false; btn.textContent = 'Quét Trang của nick này'; return; }
    const stale = st.running && Date.now() - (st.at || 0) > 5 * 60e3;
    btn.disabled = !!st.running && !stale;
    btn.textContent = st.running && !stale ? 'Đang quét Trang… (~1 phút)' : 'Quét Trang của nick này';
    if (st.running && !stale) { line.textContent = 'Đang mở Facebook bằng nick này để xem các Trang. Có thể đóng popup, quét vẫn chạy.'; return; }
    if (stale) { line.textContent = 'Lần quét trước không xong. Bấm quét lại.'; return; }
    const when = st.at ? new Date(st.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '';
    if (!st.success) { line.textContent = `Quét lỗi${when ? ' lúc ' + when : ''}: ${st.message || ''}`; return; }
    const newNames = (st.pages || []).filter((p) => p.isNew).map((p) => p.name || p.id).slice(0, 5).join(', ');
    const oldNames = (st.pages || []).filter((p) => !p.isNew).map((p) => p.name || p.id).slice(0, 5).join(', ');
    line.textContent = st.found
      ? `Quét lúc ${when}: thấy ${st.found} Trang. Thêm mới ${st.added}${newNames ? ' (' + newNames + ')' : ''}.`
        + `${st.alreadyCount ? ` ${st.alreadyCount} Trang đã có trong app, giữ nguyên${oldNames ? ' (' + oldNames + ')' : ''}.` : ''}`
        + (st.added ? ' Tên Trang mới có thể sai — kiểm tra ở Quản lý kết nối.' : '')
      : `Quét lúc ${when}: nick này chưa quản lý Trang nào.`;
  };
  chrome.storage.local.get('fbPageScan').then((d) => paintPageScan(d.fbPageScan));
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.fbPageScan) paintPageScan(ch.fbPageScan.newValue); });
  $('fb-scan').addEventListener('click', async () => {
    paintPageScan({ running: true, at: Date.now() });
    const res = await bg({ action: 'SCAN_FB_PAGES' });
    if (res && res.success) toast(res.found ? `Đã quét ${res.found} Trang: thêm mới ${res.added}, ${res.alreadyCount || 0} Trang đã có giữ nguyên.` : 'Nick này chưa quản lý Trang nào.', 'ok', 5000);
    else if (res) toast(`Quét Trang lỗi: ${res.message || 'mất kết nối'}`, 'err', 5000);
    loadAccounts();
  });
  $('th-sync').addEventListener('click', async () => {
    const btn = $('th-sync');
    btn.disabled = true;
    const res = await bg({ action: 'SYNC_THREADS_COOKIE' });
    btn.disabled = false;
    if (res && res.success) toast(`Đã đồng bộ cookie Threads${res.username ? ' cho @' + res.username : ''}.`);
    else toast((res && res.message) || 'Đồng bộ Threads thất bại.', 'err', 4500);
    loadAccounts();
  });
  $('cfg-save').addEventListener('click', async () => {
    const res = await bg({ action: 'SAVE_CONFIG', config: { backendUrl: $('cfg-backend').value.trim(), workerUrl: $('cfg-worker').value.trim() } });
    if (res && res.success) { toast('Đã lưu kết nối.'); checkHealth(); }
  });
}

// ================================================================ khởi động
document.addEventListener('DOMContentLoaded', async () => {
  $('version').textContent = 'v' + chrome.runtime.getManifest().version;
  initTabs();
  initPick();
  initCollected();
  initSearch();
  initAccounts();
  initPairing();
  const { psPairing } = await chrome.storage.local.get('psPairing');
  document.body.classList.toggle('is-paired', !!psPairing);
  loadPairing();
  initSources();
  initLanes();
  loadSentMap();
  checkHealth();
  loadCollected();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab || null;
  const info = detectSite((tab && tab.url) || '');
  site = info.site;
  if (!site) {
    $('site-name').textContent = 'Trang này không hỗ trợ';
    $('site-sub').textContent = '';
    $('unsupported').classList.remove('hidden');
    $('actions').classList.add('hidden');
    document.body.classList.add('no-site');
    return;
  }
  $('site-name').textContent = info.name;
  $('site-sub').textContent = info.sub;
  $('supported').classList.remove('hidden');
  $('like-row').classList.toggle('hidden', !['fb', 'threads', 'x'].includes(site));
  if (site === 'fb') {
    $('scrape-likes').closest('.field').querySelector('span').textContent = 'Cảm xúc tối thiểu';
    document.body.classList.add('site-fb');
  }
  updateFilterSummary();
  await refreshState();
  pollTimer = setInterval(refreshState, 1000);
});
