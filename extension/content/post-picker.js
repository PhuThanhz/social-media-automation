// PhuSocial - Chọn nhiều bài trên Threads, Facebook, TikTok, Douyin, Reddit, X, Instagram, YouTube
// Mỗi bài có 1 ô tick; thanh công cụ nổi: Copy link, Tải CSV, Gửi vào Hộp bài.
// Không dựa vào class name ngẫu nhiên:
//  - Threads: thẻ <a href="/@user/post/CODE"> có chứa <time> là permalink của bài.
//  - Facebook: mỗi bài có nút "Hành động đối với bài viết này" / "Actions for this post";
//    link bài nằm ở thẻ mốc thời gian, Facebook chỉ điền href thật khi rê chuột vào,
//    nên lúc tick extension giả lập rê chuột rồi đọc href.

(function () {
  if (window.__tzPostPicker) return;
  window.__tzPostPicker = true;

  const HOST = location.hostname;
  const IS_FB = /(^|\.)facebook\.com$|(^|\.)fb\.com$/.test(HOST);
  const IS_THREADS = /(^|\.)threads\.(com|net)$/.test(HOST);
  const OTHER_SITE = /(^|\.)tiktok\.com$/.test(HOST) ? 'tiktok'
    : /(^|\.)douyin\.com$/.test(HOST) ? 'douyin'
    : /(^|\.)reddit\.com$/.test(HOST) ? 'reddit'
    : /(^|\.)(x|twitter)\.com$/.test(HOST) ? 'x'
    : /(^|\.)instagram\.com$/.test(HOST) ? 'instagram'
    : /(^|\.)youtube\.com$/.test(HOST) ? 'youtube'
    : null;
  if (!IS_FB && !IS_THREADS && !OTHER_SITE) return;

  const SITE = IS_FB ? 'fb' : IS_THREADS ? 'threads' : OTHER_SITE;
  const MODE_KEY = `tzp_mode_on_${SITE}`;
  const SEL_KEY = `tzp_selected_v2_${SITE}`;
  const NUM_ONLY = /^[\d.,\s]+[KkMmBbNnTr]*$/;
  const TIME_ONLY = /^(\d+\s*(s|m|h|d|w|y|giây|phút|giờ|ngày|tuần|tháng|năm)|\d{1,2}\/\d{1,2}(\/\d{2,4})?|vừa xong|just now)$/i;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // key (link chuẩn) -> { url, username, text, likes, replies, reposts, shares, time }
  const selected = new Map();
  let modeOn = localStorage.getItem(MODE_KEY) === '1';
  if (localStorage.getItem(MODE_KEY) === null && IS_THREADS) modeOn = true;
  let lastClickedBox = null;
  let toolbar, countEl, statusEl, launcher, stopBtn;
  let sentMap = {}; // link đã lấy (Hộp bài / hàng đợi / copy) -> { at, where, fp }
  let sentFp = {};  // dấu vân tay nội dung -> mục đã lấy (FB giấu link tới khi rê chuột, nên nhận bài theo nội dung)

  // Dấu vân tay = 50 chữ/số đầu của nội dung (bỏ dấu câu, khoảng trắng, "Xem thêm")
  function fpOf(text) {
    const t = String(text || '').toLowerCase().normalize('NFC')
      .replace(/xem thêm|see more|xem bản dịch|see translation/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, '');
    return t.length >= 20 ? t.slice(0, 50) : '';
  }

  function rebuildFp() {
    sentFp = {};
    Object.keys(sentMap).forEach((u) => { const e = sentMap[u]; if (e && e.fp) sentFp[e.fp] = { ...e, url: u }; });
  }

  function cardFp(box) {
    if (box.__tzpFp) return box.__tzpFp;
    const card = box.__tzpCard;
    if (!card) return '';
    const fp = fpOf(IS_FB ? fbText(card) : IS_THREADS ? threadsText(card) : linkSiteText(card));
    if (fp) box.__tzpFp = fp;
    return fp;
  }

  // Mục đã lấy của ô này (theo link nếu đã biết, không thì theo nội dung)
  function seenEntry(box) {
    if (box.dataset.key && sentMap[box.dataset.key]) return sentMap[box.dataset.key];
    const fp = cardFp(box);
    return (fp && sentFp[fp]) || null;
  }

  const WHERE_LABEL = { inbox: 'gửi Hộp bài', queue: 'đưa vào hàng đợi', copy: 'copy link', app: 'mở trong PhuSocial' };
  function seenText(e) {
    const d = new Date(e.at || Date.now());
    const day = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    return { day, where: WHERE_LABEL[e.where] || 'lấy' };
  }

  // ================================================================ THREADS
  const THREADS_POST_RE = /^\/@([^/?#]+)\/post\/([A-Za-z0-9_-]+)/;

  function threadsParse(href) {
    if (!href) return null;
    let path;
    try {
      path = new URL(href, location.origin).pathname;
    } catch (_) {
      return null;
    }
    const m = path.match(THREADS_POST_RE);
    if (!m) return null;
    const username = decodeURIComponent(m[1]);
    return { username, code: m[2], url: `https://www.threads.com/@${username}/post/${m[2]}` };
  }

  function threadsCodesIn(el) {
    const set = new Set();
    el.querySelectorAll('a[href*="/post/"]').forEach((a) => {
      const p = threadsParse(a.getAttribute('href'));
      if (p) set.add(p.code);
    });
    return set;
  }

  function threadsCard(anchor, code) {
    const pc = anchor.closest('[data-pressable-container]');
    if (pc) {
      const set = threadsCodesIn(pc);
      if (set.size === 1 && set.has(code)) return pc;
    }
    let el = anchor.parentElement;
    let best = null;
    for (let i = 0; el && el !== document.body && i < 16; i++, el = el.parentElement) {
      const set = threadsCodesIn(el);
      if (set.size === 1 && set.has(code)) best = el;
      else if (set.size > 1) break;
    }
    return best || pc;
  }

  const THREADS_ACTIONS = {
    likes: ['like', 'thích', 'unlike', 'bỏ thích'],
    replies: ['reply', 'trả lời', 'comment', 'bình luận'],
    reposts: ['repost', 'đăng lại'],
    shares: ['share', 'chia sẻ'],
  };

  function threadsCounts(card) {
    const out = { likes: '', replies: '', reposts: '', shares: '' };
    card.querySelectorAll('[role="button"], button').forEach((b) => {
      const t = b.querySelector('svg title');
      const label = ((t && t.textContent) || b.getAttribute('aria-label') || '').trim().toLowerCase();
      if (!label) return;
      const num = (b.innerText || '').trim();
      for (const key of Object.keys(THREADS_ACTIONS)) {
        if (!out[key] && THREADS_ACTIONS[key].includes(label)) out[key] = num || '0';
      }
    });
    return out;
  }

  function threadsText(card) {
    const parts = [];
    card.querySelectorAll('[dir="auto"]').forEach((d) => {
      if (d.closest('a') || d.closest('[role="button"]') || d.closest('.tzp-check')) return;
      if (d.querySelector('[dir="auto"]')) return;
      const s = (d.innerText || '').trim();
      if (!s || NUM_ONLY.test(s) || TIME_ONLY.test(s)) return;
      if (/^(translate|dịch|see translation|xem bản dịch)$/i.test(s)) return;
      parts.push(s);
    });
    return parts.join(' ').replace(/\s+(translate|dịch|see translation|xem bản dịch)\s*$/i, '');
  }

  const threadsAdapter = {
    // Trả về [{ anchor, card, key? }]
    findPosts() {
      const out = [];
      document.querySelectorAll('a[href*="/post/"]').forEach((a) => {
        if (!a.querySelector('time')) return;
        const info = threadsParse(a.getAttribute('href'));
        if (!info) return;
        const card = threadsCard(a, info.code);
        if (card) out.push({ card, key: info.url, info, anchor: a });
      });
      return out;
    },
    // Khung đã gắn giờ chứa nhiều bài (do trang tải thêm vào cùng khung) → gắn lại
    isStale(box) {
      return threadsCodesIn(box.__tzpCard).size > 1;
    },
    async resolve(box) {
      const info = box.__tzpInfo;
      const time = box.__tzpAnchor.querySelector('time');
      return enrich({
        url: info.url,
        username: info.username,
        text: shorten(threadsText(box.__tzpCard)),
        time: time ? time.getAttribute('datetime') || '' : '',
        ...threadsCounts(box.__tzpCard),
      }, box.__tzpCard);
    },
  };

  // ================================================================ FACEBOOK
  // Nút "..." của bài. Facebook hay đổi câu chữ ("Hành động đối với/cho/với bài viết…",
  // "Actions for this post…") nên khớp rộng: bắt đầu bằng "Hành động" và có "bài viết".
  const FB_MENU_SEL = [
    '[aria-label^="Hành động"][aria-label*="bài viết"]',
    '[aria-label^="Actions for this post"]',
  ].join(',');

  // Bài chia sẻ lại / reel lồng bên trong có nút "Hành động với bài viết này" (không tên tác giả)
  // — không tính là bài riêng. Mọi nút khác là nút của bài chính.
  const FB_NESTED_RE = /bài viết này\s*$/i;
  const fbIsPrimary = (m) => !FB_NESTED_RE.test(m.getAttribute('aria-label') || '');

  function fbCountMenus(el, primaryOnly) {
    let n = 0;
    for (const m of el.querySelectorAll(FB_MENU_SEL)) if (!primaryOnly || fbIsPrimary(m)) n++;
    return n;
  }

  // Trang không có nút bài chính nào (chỉ toàn nhãn "…bài viết này") thì đếm mọi nút,
  // nếu không khung bài sẽ leo lên tận cả cột bài và lấy nhầm link.
  let fbHasPrimary = true;
  function fbTooBig(el) {
    return fbCountMenus(el, fbHasPrimary) > 1;
  }

  function fbCard(menu) {
    // Bảng tin / nhóm: mỗi con trực tiếp của [role=feed] là đúng 1 bài
    const feed = menu.closest('[role="feed"]');
    if (feed) {
      let el = menu;
      while (el && el.parentElement !== feed) el = el.parentElement;
      if (el && !fbTooBig(el)) return el;
    }
    // Trang Fanpage/trang cá nhân (12/2026): không có [role=feed]. Bài nằm trong danh sách "ảo hoá" — mỗi bài
    // có 1 khối [data-virtualized], bài xa màn hình bị làm rỗng nên thường chỉ 1–2 bài có nút "…". Leo theo
    // số nút như cũ sẽ lên tới khung cả trang (gồm cột Giới thiệu) → ô tick nằm cột trái, link sai.
    // Khung bài = tổ tiên của khối ảo hoá ngay dưới danh sách (cha có ≥3 con).
    const virt = menu.closest('[data-virtualized]');
    if (virt) {
      let el = virt;
      while (el.parentElement && el.parentElement !== document.body && el.parentElement.children.length < 3) el = el.parentElement;
      if (el.parentElement && el.parentElement !== document.body && !fbTooBig(el)) return el;
    }
    let el = menu;
    let card = null;
    for (let i = 0; el && el !== document.body && i < 40; i++, el = el.parentElement) {
      if (fbTooBig(el)) break;
      card = el;
    }
    return card;
  }

  // Chuẩn hoá link bài Facebook về dạng gọn, bỏ mã theo dõi
  function fbNormalize(href) {
    let u;
    try {
      u = new URL(href, location.origin);
    } catch (_) {
      return null;
    }
    if (!/(^|\.)facebook\.com$/.test(u.hostname)) return null;
    const p = u.pathname;
    const q = u.searchParams;
    const base = 'https://www.facebook.com';
    let m;
    if ((m = p.match(/^\/groups\/([^/]+)\/?$/)) && q.get('multi_permalinks')) {
      return `${base}/groups/${m[1]}/posts/${q.get('multi_permalinks').split(',')[0]}/`;
    }
    if ((m = p.match(/^\/groups\/([^/]+)\/(posts|permalink)\/([^/]+)/))) return `${base}/groups/${m[1]}/posts/${m[3]}/`;
    if (/^\/(permalink|story)\.php$/.test(p) && q.get('story_fbid')) {
      return `${base}/permalink.php?story_fbid=${q.get('story_fbid')}${q.get('id') ? '&id=' + q.get('id') : ''}`;
    }
    if ((m = p.match(/^\/([^/]+)\/posts\/([^/]+)/))) return `${base}/${m[1]}/posts/${m[2]}`;
    if ((m = p.match(/^\/reel\/(\d+)/))) return `${base}/reel/${m[1]}`;
    if ((m = p.match(/^\/([^/]+)\/videos\/(?:[^/]+\/)?(\d+)/))) return `${base}/${m[1]}/videos/${m[2]}`;
    if (p.startsWith('/watch') && q.get('v')) return `${base}/watch/?v=${q.get('v')}`;
    if ((p === '/photo/' || p === '/photo' || p === '/photo.php') && q.get('fbid')) return `${base}/photo/?fbid=${q.get('fbid')}`;
    if ((m = p.match(/^\/([^/]+)\/photos\/[^/]+\/(\d+)/))) return `${base}/photo/?fbid=${m[2]}`;
    if ((m = p.match(/^\/share\/[prv]\/([^/]+)/))) return `${base}${p.replace(/\/?$/, '/')}`;
    return null;
  }

  function fbFindStaticLink(card) {
    for (const a of card.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href');
      if (!href || href.includes('comment_id')) continue;
      const n = fbNormalize(href);
      if (n && !/\/photo\/\?fbid=/.test(n)) return n;
    }
    return null;
  }

  function hover(a) {
    const opts = { bubbles: true, cancelable: true, view: window };
    a.dispatchEvent(new PointerEvent('pointerover', opts));
    a.dispatchEvent(new PointerEvent('pointerenter', { ...opts, bubbles: false }));
    a.dispatchEvent(new MouseEvent('mouseover', opts));
    a.dispatchEvent(new MouseEvent('mouseenter', { ...opts, bubbles: false }));
    a.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  }
  function unhover(a) {
    const opts = { bubbles: true, cancelable: true, view: window };
    a.dispatchEvent(new PointerEvent('pointerout', opts));
    a.dispatchEvent(new PointerEvent('pointerleave', { ...opts, bubbles: false }));
    a.dispatchEvent(new MouseEvent('mouseout', opts));
    a.dispatchEvent(new MouseEvent('mouseleave', { ...opts, bubbles: false }));
    a.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  }

  // Thẻ có href chưa giải mã ("?__cft__…" hoặc "#") nằm ở đầu bài = ứng viên mốc thời gian
  function fbHiddenAnchors(card) {
    return Array.from(card.querySelectorAll('a[href]'))
      .filter((a) => {
        const h = a.getAttribute('href') || '';
        if (a.closest('.tzp-check')) return false;
        if (/^(ẩn|hide)/i.test(a.getAttribute('aria-label') || '')) return false;
        return h === '#' || h.startsWith('?') || h.startsWith('/?');
      })
      .slice(0, 4);
  }

  // attempt > 1 khi cào tự động thử lại bài chưa tải xong: chờ lâu hơn để Facebook kịp gắn link mốc thời gian
  async function fbResolveUrl(card, attempt = 1) {
    const cands = fbHiddenAnchors(card);
    cands.forEach(hover);
    for (let i = 0; i < 6 + (attempt - 1) * 6; i++) {
      await sleep(150);
      for (const a of cands) {
        const n = fbNormalize(a.getAttribute('href') || '');
        if (n) {
          cands.forEach(unhover);
          return n;
        }
      }
    }
    cands.forEach(unhover);
    // Không rê ra link: chỉ lấy link tĩnh khi khung KHÔNG chứa bài lồng (bài chia sẻ lại) — nếu không,
    // link đầu tiên thường là của bài gốc bên trong → lấy nhầm bài. Trả null để vòng cào thử lại sau.
    if (fbCountMenus(card, false) > 1) return null;
    return fbFindStaticLink(card);
  }

  function fbAuthor(card) {
    const h = card.querySelector('h2 a, h3 a, h4 a, strong a, h2 span, h3 span, h4 span, strong span');
    return h ? (h.innerText || '').trim().split('\n')[0] : '';
  }

  function fbText(card) {
    const msg = card.querySelector('[data-ad-preview="message"], [data-ad-comet-preview="message"]');
    if (msg && msg.innerText.trim()) return msg.innerText;
    let best = '';
    card.querySelectorAll('div[dir="auto"]').forEach((d) => {
      if (d.closest('[role="button"]') || d.closest('a') || d.closest('.tzp-check')) return;
      const s = (d.innerText || '').trim();
      if (s.length > best.length) best = s;
    });
    return best;
  }

  function fbCounts(card) {
    const out = { likes: '', replies: '', reposts: '', shares: '' };
    const all = card.innerText || '';
    // "12 bình luận", "1,2K lượt chia sẻ" — số và chữ cùng dòng, chữ thường (tránh "Bình luận dưới tên…")
    const re = (words) => new RegExp('(?:^|[^\\d])([\\d.,]+[ \\u00a0]?[KkMmTr]*)[ \\u00a0]+(' + words + ')(?![\\p{L}])', 'mu');
    const c = all.match(re('bình luận|comments?'));
    if (c) out.replies = c[1].trim();
    const s = all.match(re('lượt chia sẻ|shares?'));
    if (s) out.shares = s[1].trim();
    const rx = all.match(/(?:Tất cả cảm xúc|All reactions):?[ \u00a0]*\n?[ \u00a0]*([\d.,]+[ \u00a0]?[KkMmTr]*)/);
    if (rx) out.likes = rx[1].trim();
    if (!out.likes) for (const el of card.querySelectorAll('[aria-label]')) {
      const l = el.getAttribute('aria-label') || '';
      if (/^(tất cả cảm xúc|all reactions)/i.test(l)) {
        const t = (el.parentElement && el.parentElement.innerText) || el.innerText || '';
        const m = t.match(/[\d.,]+\s*[KkMmTr]*/);
        if (m) out.likes = m[0].trim();
        break;
      }
    }
    return out;
  }

  const fbAdapter = {
    findPosts() {
      const out = [];
      const seenCards = new Set();
      const all = Array.from(document.querySelectorAll(FB_MENU_SEL));
      const primaries = all.filter(fbIsPrimary);
      fbHasPrimary = primaries.length > 0;
      const primaryCards = fbHasPrimary ? primaries.map(fbCard).filter(Boolean) : [];
      all.forEach((menu) => {
        // Nút "..." không tên nằm trong 1 bài chính (bài chia sẻ lồng nhau) → bỏ qua
        if (!fbIsPrimary(menu) && primaryCards.some((c) => c.contains(menu))) return;
        const card = fbCard(menu);
        if (!card || seenCards.has(card)) return;
        seenCards.add(card);
        if (card && card.clientHeight > 80) out.push({ card, key: null, anchor: menu });
      });
      return out;
    },
    isStale(box) {
      return fbTooBig(box.__tzpCard);
    },
    async resolve(box) {
      const card = box.__tzpCard;
      const url = await fbResolveUrl(card, box.__tzpTry || 1);
      if (!url) return null;
      return enrich({ url, username: fbAuthor(card), text: shorten(fbText(card)), time: '', ...fbCounts(card) }, card);
    },
  };


  // ================================================================ TikTok / Douyin / Reddit / X / Instagram / YouTube
  // Mỗi bài có 1 thẻ <a> trỏ thẳng tới bài (link cố định), nên đọc được link ngay không cần rê chuột.
  // Chữ của khung bài, bỏ phần nhãn/ô tick do extension chèn vào
  function ownText(c) {
    let t = c.innerText || '';
    c.querySelectorAll('.tzp-badge, .tzp-check').forEach((el) => { const x = el.innerText; if (x) t = t.split(x).join(''); });
    return t;
  }
  const q1 = (root, sel) => { const el = root.querySelector(sel); return el ? (el.innerText || el.textContent || '').trim() : ''; };
  const bigId = (id) => { try { return Number(BigInt(id) >> 32n) * 1000; } catch (_) { return 0; } };
  const idTime = (id) => { const t = bigId(id); return t > 1.4e12 && t < Date.now() + 864e5 ? new Date(t).toISOString() : ''; };
  // "5y ago", "3 hours ago", "2 ngày trước", "1 năm trước" -> ISO (ước lượng)
  function relTime(txt) {
    const m = String(txt).match(/(\d+)\s*(seconds?|minutes?|hours?|days?|weeks?|months?|years?|y|mo|w|d|h|m|giây|phút|giờ|ngày|tuần|tháng|năm)\s*(ago|trước)/i);
    if (!m) return '';
    const n = +m[1];
    const u = m[2].toLowerCase();
    const H = 3600e3;
    const ms = /^(s|giây)/.test(u) ? 1e3 : /^(minute|phút)/.test(u) || u === 'm' ? 60e3 : /^(h|giờ)/.test(u) ? H
      : /^(d|ngày)/.test(u) ? 24 * H : /^(w|tuần)/.test(u) ? 168 * H : /^(mo|tháng)/.test(u) ? 720 * H : 8760 * H;
    return new Date(Date.now() - n * ms).toISOString();
  }

  // Văn bản dài nhất trong khung (bỏ số đếm, giờ)
  function longestText(card) {
    let best = '';
    card.querySelectorAll('[dir="auto"], span, p, h1, h2, h3, div').forEach((d) => {
      if (d.children.length > 3 || d.closest('.tzp-check, .tzp-badge, button, [role="button"]')) return;
      const s = (d.innerText || '').trim();
      if (s.length > best.length && s.length < 3000 && !NUM_ONLY.test(s) && !TIME_ONLY.test(s)) best = s;
    });
    if (!best) {
      const img = card.querySelector('img[alt]');
      if (img && img.alt.length > 15) best = img.alt;
    }
    return best;
  }

  const LINK_SITES = {
    x: {
      links: 'a[href*="/status/"]',
      parse(href) {
        const m = href.match(/^(?:https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com)?\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/);
        if (!m || /^(i|home|search|explore|settings)$/.test(m[1])) return null;
        return { code: m[2], username: m[1], url: `https://x.com/${m[1]}/status/${m[2]}` };
      },
      needTime: true,
      card: (a) => a.closest('article'),
      text: (c) => q1(c, '[data-testid="tweetText"]'),
      counts(c) {
        const n = (ids) => { for (const id of ids) { const b = c.querySelector(`[data-testid="${id}"]`); if (b) return (b.innerText || '').trim() || '0'; } return ''; };
        const views = c.querySelector('a[href$="/analytics"]');
        return { likes: n(['like', 'unlike']), replies: n(['reply']), reposts: n(['retweet', 'unretweet']), shares: '', views: views ? (views.innerText || '').trim() : '' };
      },
      time: (c, a) => { const t = a.querySelector('time') || c.querySelector('time'); return t ? t.getAttribute('datetime') || '' : ''; },
    },
    reddit: {
      links: 'a[href*="/comments/"], shreddit-post[permalink]',
      parse(href) {
        const m = href.match(/^(?:https?:\/\/(?:www\.|old\.|new\.)?reddit\.com)?\/(r|u|user)\/([^/]+)\/comments\/([a-z0-9]+)(?:\/([^/?#]*))?/i);
        if (!m) return null;
        return { code: m[3], username: (m[1] === 'r' ? 'r/' : 'u/') + m[2], url: `https://www.reddit.com/${m[1]}/${m[2]}/comments/${m[3]}/${m[4] ? m[4] + '/' : ''}` };
      },
      hrefOf: (a) => a.getAttribute('permalink') || a.getAttribute('href'),
      card(a) {
        const sp = a.matches('shreddit-post') ? a : a.closest('shreddit-post');
        if (sp) return sp.closest('article') || sp.parentElement;
        return a.closest('.thing.link') || null;
      },
      text(c) {
        const sp = c.matches('shreddit-post') ? c : c.querySelector('shreddit-post');
        if (sp) return [sp.getAttribute('post-title') || '', q1(sp, '[slot="text-body"]')].filter(Boolean).join(' — ');
        return q1(c, 'a.title, [data-testid="post-title"], h3') || longestText(c);
      },
      counts(c) {
        const sp = c.matches('shreddit-post') ? c : c.querySelector('shreddit-post');
        if (sp) return { likes: sp.getAttribute('score') || '', replies: sp.getAttribute('comment-count') || '', reposts: '', shares: '' };
        const th = c.closest('.thing') || c;
        return { likes: th.getAttribute('data-score') || '', replies: th.getAttribute('data-comments-count') || '', reposts: '', shares: '' };
      },
      time(c) {
        const sp = c.matches('shreddit-post') ? c : c.querySelector('shreddit-post');
        if (sp && sp.getAttribute('created-timestamp')) return new Date(sp.getAttribute('created-timestamp')).toISOString();
        const th = c.closest('.thing');
        if (th && th.getAttribute('data-timestamp')) return new Date(+th.getAttribute('data-timestamp')).toISOString();
        const t = c.querySelector('time, faceplate-timeago');
        return t ? t.getAttribute('datetime') || t.getAttribute('ts') || '' : '';
      },
    },
    tiktok: {
      links: 'a[href*="/video/"], a[href*="/photo/"]',
      parse(href) {
        const m = href.match(/\/@([\w.-]+)\/(video|photo)\/(\d{8,})/);
        return m ? { code: m[3], username: m[1], url: `https://www.tiktok.com/@${m[1]}/${m[2]}/${m[3]}` } : null;
      },
      card: (a) => a.closest('[data-e2e="user-post-item"], [data-e2e="search_top-item"], [data-e2e="search_video-item"], [data-e2e="challenge-item"], [data-e2e="music-item"], [data-e2e="user-liked-item"], [data-e2e="favorites-item"]'),
      // Bỏ đuôi "created by <tên nhạc>" TikTok gắn vào mô tả
      text: (c) => (q1(c, '[data-e2e="video-desc"], [data-e2e="search-card-desc"], [data-e2e="search-card-video-caption"], [data-e2e="user-post-item-desc"]') || ((c.querySelector('img[alt]') || {}).alt || ''))
        .replace(/\s+created by\s.*$/i, '').trim(),
      counts: (c) => ({
        likes: q1(c, '[data-e2e="like-count"], [data-e2e="browse-like-count"], [data-e2e="search-card-like-container"]'),
        replies: q1(c, '[data-e2e="comment-count"]'), reposts: '', shares: q1(c, '[data-e2e="share-count"]'),
        views: q1(c, '[data-e2e="video-views"]'),
      }),
      time: (c, a, info) => idTime(info.code),
      inside: true,
    },
    douyin: {
      links: 'a[href*="/video/"], a[href*="/note/"]',
      parse(href) {
        const m = href.match(/(?:douyin\.com)?\/(video|note)\/(\d{8,})/);
        return m ? { code: m[2], username: '', url: `https://www.douyin.com/${m[1]}/${m[2]}` } : null;
      },
      text: (c) => longestText(c),
      counts(c) {
        const t = ownText(c).split('\n').map((x) => x.trim());
        const like = t.find((x) => /^[\d.,]+\s*(万|w|亿)?$/i.test(x));
        return { likes: like || '', replies: '', reposts: '', shares: '' };
      },
      author(c) { const m = ownText(c).match(/@\s?([^\s\n·]{1,30})/); return m ? m[1] : ''; },
      time: (c, a, info) => idTime(info.code),
      inside: true,
    },
    instagram: {
      links: 'a[href*="/p/"], a[href*="/reel/"]',
      parse(href) {
        const m = href.match(/^(?:https?:\/\/(?:www\.)?instagram\.com)?\/(?:([\w.]+)\/)?(p|reel|reels)\/([\w-]{5,})/);
        if (!m) return null;
        const kind = m[2] === 'p' ? 'p' : 'reel';
        return { code: m[3], username: m[1] && !/^(explore|accounts)$/.test(m[1]) ? m[1] : '', url: `https://www.instagram.com/${kind}/${m[3]}/` };
      },
      card: (a) => a.closest('article'),
      text: (c) => longestText(c),
      counts(c) {
        const l = c.querySelector('a[href$="/liked_by/"], section a[href*="liked_by"]');
        return { likes: l ? (l.innerText.match(/[\d.,]+\s*[KkMmN]?/) || [''])[0] : '', replies: '', reposts: '', shares: '' };
      },
      author(c) { const a = c.querySelector('header a[href^="/"]'); return a ? a.getAttribute('href').replace(/\//g, '') : ''; },
      time: (c) => { const t = c.querySelector('time[datetime]'); return t ? t.getAttribute('datetime') : ''; },
      inside: true,
    },
    youtube: {
      links: 'a[href*="watch?v="], a[href*="/shorts/"]',
      parse(href) {
        let m = href.match(/[?&]v=([\w-]{11})/);
        if (m) return { code: m[1], username: '', url: `https://www.youtube.com/watch?v=${m[1]}` };
        m = href.match(/\/shorts\/([\w-]{11})/);
        return m ? { code: m[1], username: '', url: `https://www.youtube.com/shorts/${m[1]}` } : null;
      },
      card: (a) => a.closest('ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-compact-video-renderer, ytd-reel-item-renderer, ytd-playlist-video-renderer, ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2'),
      text: (c) => {
        const t = c.querySelector('#video-title') || c.querySelector('h3') || c.querySelector('[title]:not(.tzp-tag):not(.tzp-check)');
        return t ? (t.getAttribute('title') || t.innerText || '').trim() : longestText(c);
      },
      counts(c) {
        const txt = ownText(c);
        let m = txt.match(/([\d.,]+\s*(?:K|M|B|N|Tr|tr)?)\s*(?:views?|lượt xem)/i);
        if (!m) { const first = c.querySelector('#metadata-line span'); if (first && /^[\d.,]+\s*[KMBN]?$/i.test(first.innerText.trim())) m = [0, first.innerText.trim()]; }
        return { likes: '', replies: '', reposts: '', shares: '', views: m ? m[1].replace(/\s+/g, '') : '' };
      },
      author(c) { return q1(c, '#channel-name a, ytd-channel-name a, #channel-name'); },
      time: (c) => relTime(ownText(c)),
      inside: true,
    },
  };

  const LS = LINK_SITES[SITE] || null;

  function linkSiteText(card) {
    return LS ? (LS.text(card) || '') : '';
  }

  function lsCodesIn(el) {
    const set = new Set();
    el.querySelectorAll(LS.links).forEach((a) => {
      const info = LS.parse((LS.hrefOf ? LS.hrefOf(a) : a.getAttribute('href')) || '');
      if (info) set.add(info.code);
    });
    return set;
  }

  // Không có khung riêng: leo lên tới phần tử cao nhất chỉ chứa đúng 1 bài
  function lsClimb(a, code) {
    let el = a.parentElement;
    let best = null;
    for (let i = 0; el && el !== document.body && i < 10; i++, el = el.parentElement) {
      const set = lsCodesIn(el);
      if (set.size === 1 && set.has(code)) best = el;
      else if (set.size > 1) break;
      if (el.getBoundingClientRect().height > window.innerHeight * 1.6) break;
    }
    return best;
  }

  const linkAdapter = {
    findPosts() {
      const out = [];
      const seenCards = new Set();
      document.querySelectorAll(LS.links).forEach((a) => {
        if (a.closest('.tzp-bar')) return;
        if (LS.needTime && !a.querySelector('time')) return;
        const info = LS.parse((LS.hrefOf ? LS.hrefOf(a) : a.getAttribute('href')) || '');
        if (!info) return;
        let card = LS.card ? LS.card(a) : null;
        let climbed = false;
        if (!card) { card = lsClimb(a, info.code); climbed = true; }
        if (!card || seenCards.has(card)) return;
        const r = card.getBoundingClientRect();
        if (r.width < 60 || r.height < 40) return;
        seenCards.add(card);
        out.push({ card, key: info.url, info, anchor: a, climbed });
      });
      return out;
    },
    isStale(box) {
      return !!box.__tzpClimbed && lsCodesIn(box.__tzpCard).size > 1;
    },
    async resolve(box) {
      const info = box.__tzpInfo;
      const card = box.__tzpCard;
      if (!info) return null;
      const counts = LS.counts(card);
      return enrich({
        url: info.url,
        username: info.username || (LS.author ? LS.author(card) : ''),
        text: shorten(LS.text(card)),
        time: LS.time(card, box.__tzpAnchor, info) || '',
        likes: counts.likes || '', replies: counts.replies || '', reposts: counts.reposts || '', shares: counts.shares || '',
        views: counts.views || '',
      }, card);
    },
  };

  const adapter = IS_FB ? fbAdapter : IS_THREADS ? threadsAdapter : linkAdapter;

  // ================================================================ chung
  function shorten(s) {
    const t = (s || '').replace(/\s+/g, ' ').trim();
    return t.length > 200 ? t.slice(0, 200) + '…' : t;
  }

  // Ảnh trong bài (bỏ ảnh đại diện, biểu tượng nhỏ) + có video không
  function readMedia(card) {
    const images = [];
    card.querySelectorAll('img').forEach((img) => {
      if (img.closest('.tzp-check, .tzp-badge')) return;
      const alt = (img.getAttribute('alt') || '').toLowerCase();
      if (/profile picture|ảnh đại diện|avatar/.test(alt)) return;
      const w = img.getBoundingClientRect().width || img.width || 0;
      if (w < 120) return;
      const src = img.currentSrc || img.src;
      if (src && /^https?:/.test(src) && !images.includes(src)) images.push(src);
    });
    const video = !!card.querySelector('video');
    return { images: images.slice(0, 10), video };
  }

  // Tương tác mỗi giờ = (like + bình luận + đăng lại) / số giờ từ lúc đăng (chỉ khi biết giờ đăng)
  function velocityOf(item) {
    if (!item.time) return { ageHours: null, perHour: null };
    const t = Date.parse(item.time);
    if (!t) return { ageHours: null, perHour: null };
    const ageHours = Math.max(0.25, (Date.now() - t) / 3600000);
    let total = parseCount(item.likes) + parseCount(item.replies) + parseCount(item.reposts);
    let unit = '';
    if (!total && item.views) { total = parseCount(item.views); unit = 'view'; }
    return { ageHours: Math.round(ageHours * 10) / 10, perHour: Math.round(total / ageHours), perHourUnit: unit };
  }

  function fmtNum(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.0', '') + 'Tr';
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace('.0', '') + 'K';
    return String(n);
  }

  function enrich(item, card) {
    if (!item) return item;
    const media = readMedia(card);
    const v = velocityOf(item);
    return { ...item, ...media, ...v };
  }

  function loadSelection() {
    try {
      const raw = sessionStorage.getItem(SEL_KEY);
      if (!raw) return;
      for (const item of JSON.parse(raw)) if (item && item.url) selected.set(item.url, item);
    } catch (_) {}
  }
  function saveSelection() {
    try {
      sessionStorage.setItem(SEL_KEY, JSON.stringify(Array.from(selected.values())));
    } catch (_) {}
  }

  function allBoxes() {
    return Array.from(document.querySelectorAll('.tzp-check'));
  }

  function paintBox(box) {
    const on = !!box.dataset.key && selected.has(box.dataset.key);
    box.classList.toggle('on', on);
    box.setAttribute('aria-checked', on ? 'true' : 'false');
    if (box.__tzpCard) box.__tzpCard.classList.toggle('tzp-card-on', on);
    paintBadge(box);
  }

  // Nhãn cạnh ô tick: "Đã lấy" và/hoặc "+850/giờ" (Threads)
  function paintBadge(box) {
    const card = box.__tzpCard;
    if (!card) return;
    const seen = seenEntry(box);
    box.classList.toggle('seen', !!seen);
    let perHour = box.__tzpPerHour;
    if (perHour === undefined && LS && box.__tzpInfo) {
      try {
        const c = LS.counts(card);
        const v = velocityOf({ time: LS.time(card, box.__tzpAnchor, box.__tzpInfo), ...c });
        perHour = box.__tzpPerHour = v.perHour;
        box.__tzpUnit = v.perHourUnit;
      } catch (_) { perHour = box.__tzpPerHour = null; }
    }
    if (perHour === undefined && IS_THREADS && box.__tzpAnchor) {
      const time = box.__tzpAnchor.querySelector('time');
      const v = velocityOf({ time: time ? time.getAttribute('datetime') : '', ...threadsCounts(card) });
      perHour = box.__tzpPerHour = v.perHour;
    }
    const hot = perHour != null && perHour >= hotThreshold;
    let badge = card.querySelector(':scope > .tzp-badge');
    const parts = [];
    if (seen) {
      const st = seenText(seen);
      parts.push(`<span class="tzp-tag tzp-tag-seen" title="Đã ${st.where} ngày ${st.day}">Đã lấy ${st.day}</span>`);
    }
    if (box.__tzpLike === 'ok') parts.push('<span class="tzp-tag tzp-tag-liked" title="Đã bấm Thích bài này">Đã thích</span>');
    else if (box.__tzpLike === 'fail') parts.push('<span class="tzp-tag tzp-tag-likefail" title="Chưa thích được — bỏ tick rồi tick lại để thử lần nữa">Chưa thích được</span>');
    if (perHour != null && perHour > 0) {
      const isView = box.__tzpUnit === 'view';
      const hotV = isView ? perHour >= hotThreshold * 20 : hot;
      parts.push(`<span class="tzp-tag${hotV ? ' tzp-tag-hot' : ''}" title="${isView ? 'Lượt xem mỗi giờ' : 'Tương tác mỗi giờ (like + bình luận + đăng lại)'}">+${fmtNum(perHour)}${isView ? ' view' : ''}/giờ</span>`);
    }
    if (!parts.length) { if (badge) badge.remove(); return; }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'tzp-badge' + (IS_FB ? ' tzp-badge-fb' : LS && LS.inside ? ' tzp-badge-in' : '') + ` tzp-badge-${SITE}`;
      card.prepend(badge);
    }
    const html = parts.join('');
    if (badge.innerHTML !== html) badge.innerHTML = html;
  }

  let hotThreshold = 200;

  function paintAll() {
    allBoxes().forEach(paintBox);
    updateCount();
    saveSelection();
  }

  // Lấy dữ liệu bài + gắn key cho ô tick. Trả về item hoặc null.
  async function resolveBox(box) {
    if (box.dataset.key && selected.has(box.dataset.key)) return selected.get(box.dataset.key);
    box.classList.add('busy');
    try {
      const item = await adapter.resolve(box);
      if (!item) {
        box.classList.add('fail');
        box.title = 'Không lấy được link bài này (bài quảng cáo hoặc chưa tải xong)';
        return null;
      }
      box.classList.remove('fail');
      box.dataset.key = item.url;
      return item;
    } catch (_) {
      box.classList.add('fail');
      return null;
    } finally {
      box.classList.remove('busy');
    }
  }

  async function toggleBox(box, forceOn) {
    const isOn = !!box.dataset.key && selected.has(box.dataset.key);
    const turnOn = forceOn === undefined ? !isOn : forceOn;
    if (!turnOn) {
      if (box.dataset.key) selected.delete(box.dataset.key);
      return true;
    }
    const item = await resolveBox(box);
    if (!item) return false;
    selected.set(item.url, item);
    const seen = sentMap[item.url] || seenEntry(box);
    if (seen) {
      const st = seenText(seen);
      setStatus(`Bài này đã ${st.where} ngày ${st.day} rồi. Vẫn chọn, bấm lại ô tick nếu muốn bỏ.`, 'warn');
    }
    return true;
  }

  function stop(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  async function onBoxClick(e) {
    stop(e);
    const box = e.currentTarget;
    const isOn = !!box.dataset.key && selected.has(box.dataset.key);
    const turnOn = !isOn;
    if (e.shiftKey && lastClickedBox && lastClickedBox !== box && lastClickedBox.isConnected) {
      // Shift+click: chọn/bỏ cả dải giữa 2 bài
      const boxes = allBoxes();
      const a = boxes.indexOf(lastClickedBox);
      const b = boxes.indexOf(box);
      if (a >= 0 && b >= 0) {
        const [from, to] = a < b ? [a, b] : [b, a];
        lastClickedBox = box;
        await runMany(boxes.slice(from, to + 1), turnOn);
        return;
      }
    }
    lastClickedBox = box;
    const ok = await toggleBox(box, turnOn);
    if (!ok) setStatus('Không lấy được link bài này (bài quảng cáo hoặc chưa tải xong).', 'warn');
    else if (turnOn) await maybeLike(box);
    paintAll();
  }

  // ---------------------------------------------------------------- tick là bấm Thích (tuỳ chọn)
  // Chỉ áp dụng khi tick TỪNG bài bằng tay (chuột / phím X); không áp dụng cho chọn hết, Shift+click
  // hay cào tự động, để không bấm thích hàng loạt.
  let likeOnTick = false;
  const likedKeys = new Set();
  // Facebook chặn thao tác vì nghi spam ("Giờ bạn chưa dùng được tính năng này" / "You can't use this
  // feature right now"): ngừng bấm Thích LIKE_BLOCK_MS để không làm nick bị phạt nặng hơn.
  const LIKE_BLOCK_MS = 6 * 3600e3;
  let likeBlockedUntil = 0;
  const FB_BLOCK_RE = /chưa dùng được tính năng này|giới hạn tần suất|can'?t use this feature|limit how often|bị chặn tạm thời|temporarily blocked/i;
  function fbBlockDialog() {
    if (!IS_FB) return null;
    return Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]'))
      .find((d) => FB_BLOCK_RE.test((d.innerText || '').slice(0, 600))) || null;
  }
  function blockedText() {
    const t = new Date(likeBlockedUntil);
    return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
  }

  const FB_MENU_RE = /^(Hành động|Actions for this post)/i;
  function likeState(card) {
    const notComment = (b) => !b.closest('[role="article"]') && !b.closest('.tzp-check, .tzp-bar');
    if (IS_FB) {
      const btns = Array.from(card.querySelectorAll('[role="button"][aria-label]')).filter(notComment);
      const label = (b) => (b.getAttribute('aria-label') || '').trim();
      // Đã thích: "Remove Like from…", "Change Like reaction on…", "Gỡ Thích…", "Thay đổi cảm xúc…"
      if (btns.some((b) => /^(Gỡ|Xoá|Xóa|Bỏ thích|Remove|Unlike|Thay đổi cảm xúc|Change .*reaction)/i.test(label(b)))) return { liked: true };
      // Chưa thích: "React with Like to…" (EN mới), "Bày tỏ cảm xúc Thích…", "Thích", "Like".
      // Không lấy "React to…"/"Bày tỏ cảm xúc với…" (mở bảng cảm xúc) và "Like: 102 people" (số đếm).
      let btn = btns.find((b) => /^(React with Like|React Like|Bày tỏ cảm xúc Thích|Thích( bài viết|$)|Like( this|$))/i.test(label(b)));
      // Không khớp chữ (Facebook tiếng Việt đổi nhãn): nút Thích luôn đứng ngay trước nút mở bảng cảm xúc
      // ("React to…" / "Bày tỏ cảm xúc với…") trên thanh hành động của bài. Bỏ qua nút đếm ("Like: 65 people").
      if (!btn) {
        const picker = btns.findIndex((b) => /^(React to|Bày tỏ cảm xúc (với|về))/i.test(label(b)));
        const prev = picker > 0 ? btns[picker - 1] : null;
        if (prev && !/[:：]\s*\d/.test(label(prev)) && !FB_MENU_RE.test(label(prev))) btn = prev;
      }
      return { liked: false, btn };
    }
    if (IS_THREADS) {
      const btns = Array.from(card.querySelectorAll('[role="button"], button')).filter(notComment);
      const titleOf = (b) => { const t = b.querySelector('svg title, svg[aria-label]'); return ((t && (t.textContent || t.getAttribute('aria-label'))) || b.getAttribute('aria-label') || '').trim().toLowerCase(); };
      if (btns.some((b) => /^(unlike|bỏ thích)$/.test(titleOf(b)))) return { liked: true };
      return { liked: false, btn: btns.find((b) => /^(like|thích)$/.test(titleOf(b))) };
    }
    if (SITE === 'x') {
      if (card.querySelector('[data-testid="unlike"]')) return { liked: true };
      return { liked: false, btn: card.querySelector('[data-testid="like"]') };
    }
    return { liked: false, btn: null };
  }

  async function maybeLike(box) {
    if (!likeOnTick || !box.__tzpCard) return;
    // Mỗi bài chỉ bấm 1 lần (bấm lần 2 sẽ thành bỏ thích)
    const likedKey = box.dataset.key || '';
    if (likedKey && likedKeys.has(likedKey)) return;
    const mark = (s) => { box.__tzpLike = s; paintBadge(box); };
    if (likeBlockedUntil > Date.now()) {
      mark('fail');
      setStatus(`Đã chọn, KHÔNG bấm Thích: Facebook đang chặn thao tác của nick này (nghi spam). Tự thử lại sau ${blockedText()}.`, 'warn');
      return;
    }
    const st = likeState(box.__tzpCard);
    if (st.liked) { mark('ok'); setStatus('Đã chọn. Bài này bạn đã thích từ trước.', 'ok'); return; }
    if (!st.btn) { mark('fail'); setStatus('Đã chọn, nhưng KHÔNG tìm thấy nút Thích của bài này — chưa thích.', 'warn'); return; }
    if (likedKey) likedKeys.add(likedKey);
    st.btn.click();
    // Chờ Facebook đổi nút sang "Gỡ Thích" (tối đa ~3 giây). Không bấm lại tự động vì
    // nếu Facebook đã nhận mà chậm hiện, bấm lần 2 sẽ thành bỏ thích.
    for (let i = 0; i < 12; i++) {
      await sleep(250);
      if (fbBlockDialog()) {
        likeBlockedUntil = Date.now() + LIKE_BLOCK_MS;
        try { chrome.storage.local.set({ tzpLikeBlockedUntil: likeBlockedUntil }); } catch (_) {}
        mark('fail');
        setStatus(`Facebook CHẶN lượt Thích (giới hạn tần suất, nghi spam). Tạm ngừng bấm Thích tới ${blockedText()} — đừng bấm tay liên tục.`, 'warn');
        return;
      }
      if (likeState(box.__tzpCard).liked) {
        // Facebook hay hiện "đã thích" trước rồi mới bật hộp chặn và gỡ lượt thích → chờ thêm rồi mới xác nhận
        await sleep(1500);
        if (!fbBlockDialog() && likeState(box.__tzpCard).liked) { mark('ok'); setStatus('Đã chọn và bấm Thích bài này.', 'ok'); return; }
        continue;
      }
    }
    // Chưa xác nhận: cho phép tick lại để thử lần nữa
    if (likedKey) likedKeys.delete(likedKey);
    mark('fail');
    setStatus('Đã chọn nhưng Facebook CHƯA ghi nhận lượt Thích. Bỏ tick rồi tick lại để thử lần nữa.', 'warn');
  }

  async function runMany(boxes, turnOn) {
    let added = 0;
    let failed = 0;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      const before = selected.size;
      if (boxes.length > 3 && IS_FB && turnOn) setStatus(`Đang lấy link ${i + 1}/${boxes.length}…`);
      const ok = await toggleBox(box, turnOn);
      if (turnOn && ok && selected.size > before) added++;
      if (!ok) failed++;
      paintBox(box);
      updateCount();
    }
    paintAll();
    if (turnOn) setStatus(`Thêm ${added} bài${failed ? `, ${failed} bài không lấy được link` : ''}.`, failed ? 'warn' : 'ok');
    return added;
  }

  function attachBox(post) {
    const { card } = post;
    const existing = card.querySelector(':scope > .tzp-check');
    if (existing) {
      if (!post.key || existing.dataset.key === post.key) return;
      if (existing.__tzpDl) existing.__tzpDl.remove();
      existing.remove();
    }
    if (getComputedStyle(card).position === 'static') card.style.position = 'relative';
    card.classList.add('tzp-card');

    const box = document.createElement('span');
    box.className = 'tzp-check' + (IS_FB ? ' tzp-check-fb' : LS && LS.inside ? ' tzp-check-in' : '') + ` tzp-check-${SITE}`;
    box.setAttribute('role', 'checkbox');
    box.setAttribute('tabindex', '0');
    box.setAttribute('title', 'Chọn bài này (Shift+click để chọn cả dải)');
    if (post.key) box.dataset.key = post.key;
    box.__tzpCard = card;
    box.__tzpInfo = post.info;
    box.__tzpAnchor = post.anchor;
    box.__tzpClimbed = !!post.climbed;
    ['pointerdown', 'mousedown', 'mouseup', 'pointerup', 'touchstart'].forEach((ev) =>
      box.addEventListener(ev, (e) => e.stopPropagation(), true)
    );
    box.addEventListener('click', onBoxClick, true);
    box.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        stop(e);
        lastClickedBox = box;
        toggleBox(box).then(paintAll);
      }
    });
    card.prepend(box);

    const dlb = document.createElement('span');
    dlb.className = box.className.replace('tzp-check', 'tzp-dl').replace(/\bon\b/, '');
    dlb.setAttribute('role', 'button');
    dlb.setAttribute('tabindex', '0');
    dlb.title = 'Tải toàn bộ ảnh/video của bài này và copy nội dung';
    ['pointerdown', 'mousedown', 'mouseup', 'pointerup', 'touchstart'].forEach((ev) =>
      dlb.addEventListener(ev, (e) => e.stopPropagation(), true)
    );
    dlb.addEventListener('click', (e) => { stop(e); downloadOne(box, dlb); }, true);
    dlb.__tzpBox = box;
    box.__tzpDl = dlb;
    card.prepend(dlb);
    paintBox(box);
  }

  // ---------------------------------------------------------------- tải ảnh/video + copy nội dung
  // Facebook rút gọn bài dài ("... Xem thêm"): bấm Xem thêm để lấy đủ nội dung
  async function expandText(card) {
    if (!IS_FB) return;
    const more = Array.from(card.querySelectorAll('[role="button"], div[tabindex]'))
      .find((b) => !b.closest('[role="article"]') && /^(xem thêm|see more)$/i.test((b.innerText || '').trim()));
    if (more) { more.click(); await sleep(450); }
  }

  function fullText(card) {
    const t = IS_FB ? fbText(card) : IS_THREADS ? threadsText(card) : linkSiteText(card);
    return String(t || '').replace(/\s*(…|\.\.\.)?\s*(xem thêm|see more)\s*$/i, '').trim();
  }

  function postForDownload(box) {
    const card = box.__tzpCard;
    const item = (box.dataset.key && selected.get(box.dataset.key)) || box.__tzpItem || {};
    const media = card ? readMedia(card) : { images: item.images || [], video: !!item.video };
    return {
      url: item.url || box.dataset.key || '',
      author: item.username || (card ? (IS_FB ? fbAuthor(card) : (box.__tzpInfo && box.__tzpInfo.username) || '') : ''),
      text: card ? fullText(card) : item.fullText || item.text || '',
      images: media.images && media.images.length ? media.images : item.images || [],
      video: media.video || !!item.video,
      videoPage: card ? videoPageOf(card) : '',
      site: SITE,
    };
  }

  // Link riêng của video/reel trong bài (Worker lấy video từ link này nhanh hơn link bài nhóm)
  function videoPageOf(card) {
    if (!IS_FB) return '';
    const a = Array.from(card.querySelectorAll('a[href*="/reel/"], a[href*="/videos/"], a[href*="/watch/?v="], a[href*="/watch?v="]'))
      .find((x) => !x.closest('[role="article"]'));
    if (!a) {
      // Video đăng thẳng vào nhóm/Page không có link riêng, nhưng thẻ video mang data-video-id
      const vid = Array.from(card.querySelectorAll('[data-video-id]')).find((x) => !x.closest('[role="article"]'));
      const id = vid && vid.getAttribute('data-video-id');
      return id && /^\d+$/.test(id) ? `https://www.facebook.com/watch/?v=${id}` : '';
    }
    try {
      const u = new URL(a.getAttribute('href'), location.origin);
      u.host = 'www.facebook.com';
      const v = u.searchParams.get('v');
      return v ? `https://www.facebook.com/watch/?v=${v}` : `https://www.facebook.com${u.pathname}`;
    } catch (_) { return ''; }
  }

  function dlSummary(r) {
    const parts = [];
    if (r.images) parts.push(`${r.images} ảnh`);
    if (r.videos) parts.push(`${r.videos} video`);
    return parts.length ? parts.join(', ') : 'không có ảnh/video';
  }

  async function downloadOne(box, dlb) {
    if (dlb.classList.contains('busy')) return;
    dlb.classList.add('busy');
    try {
      // Cần link bài (để lấy video gốc) → lấy link như khi tick
      if (!box.dataset.key || !selected.has(box.dataset.key)) {
        const item = await resolveBox(box);
        if (item) box.__tzpItem = item;
      }
      if (box.__tzpCard) await expandText(box.__tzpCard);
      const post = postForDownload(box);
      if (!post.url && box.__tzpItem) post.url = box.__tzpItem.url;
      // Copy ngay (trình duyệt chỉ cho copy ngay sau cú bấm)
      const copied = post.text ? await copyText(post.text) : false;
      setStatus(`${copied ? 'Đã copy nội dung. ' : ''}${post.video ? 'Đang lấy video gốc (khoảng 5–10 giây)…' : 'Đang tải ảnh…'}`);
      const r = await new Promise((resolve) => {
        try { chrome.runtime.sendMessage({ action: 'DOWNLOAD_POST_MEDIA', post }, (res) => resolve(chrome.runtime.lastError ? null : res)); }
        catch (_) { resolve(null); }
      });
      if (!r || !r.success) { setStatus(`Tải lỗi: ${(r && r.message) || 'mất kết nối với tiện ích, tải lại trang'}`, 'err'); return; }
      dlb.classList.add('done');
      setStatus(`Đã tải ${dlSummary(r)} vào Downloads/${r.folder}${copied ? ', nội dung đã copy' : ''}.${r.videoError ? ` Video: ${r.videoError}.` : ''}`, r.videoError ? 'warn' : 'ok');
    } finally {
      dlb.classList.remove('busy');
    }
  }

  async function doDownloadSelected() {
    const list = Array.from(selected.values());
    if (!list.length) return setStatus('Chưa chọn bài nào.', 'warn');
    const boxes = allBoxes();
    const posts = [];
    for (const it of list) {
      const box = boxes.find((b) => b.dataset.key === it.url);
      if (box && box.__tzpCard) await expandText(box.__tzpCard);
      posts.push(box ? postForDownload(box) : { url: it.url, author: it.username, text: it.fullText || it.text, images: it.images || [], video: !!it.video, site: SITE });
    }
    const allText = posts.map((p, i) => `${i + 1}. ${p.text || ''}\n${p.url}`).join('\n\n');
    const copied = await copyText(allText);
    let img = 0, vid = 0, errs = 0, done = 0, next = 0;
    const worker = async () => {
      while (next < posts.length) {
        const post = posts[next++];
        const r = await new Promise((resolve) => {
          try { chrome.runtime.sendMessage({ action: 'DOWNLOAD_POST_MEDIA', post }, (res) => resolve(chrome.runtime.lastError ? null : res)); }
          catch (_) { resolve(null); }
        });
        if (r && r.success) { img += r.images; vid += r.videos; if (r.videoError) errs++; } else errs++;
        done++;
        setStatus(`${copied ? 'Đã copy nội dung. ' : ''}Đã tải ${done}/${posts.length} bài…`);
      }
    };
    setStatus(`${copied ? 'Đã copy nội dung. ' : ''}Đang tải ${posts.length} bài (2 bài cùng lúc)…`);
    await Promise.all([worker(), worker()]);
    setStatus(`Đã tải ${posts.length} bài: ${img} ảnh, ${vid} video vào Downloads/PhuSocial${copied ? '; nội dung đã copy' : ''}.${errs ? ` ${errs} bài lỗi video.` : ''}`, errs ? 'warn' : 'ok');
  }

  function scan() {
    if (!modeOn) return;
    allBoxes().forEach((box) => {
      if (!box.__tzpCard || !adapter.isStale(box)) return;
      box.__tzpCard.classList.remove('tzp-card', 'tzp-card-on');
      const badge = box.__tzpCard.querySelector(':scope > .tzp-badge');
      if (badge) badge.remove();
      if (box.__tzpDl) box.__tzpDl.remove();
      box.remove();
    });
    adapter.findPosts().forEach(attachBox);
  }

  function removeAllBoxes() {
    allBoxes().forEach((b) => b.remove());
    document.querySelectorAll('.tzp-badge, .tzp-dl').forEach((b) => b.remove());
    document.querySelectorAll('.tzp-card').forEach((c) => c.classList.remove('tzp-card', 'tzp-card-on'));
  }

  // ---------------------------------------------------------------- thanh công cụ
  function setStatus(msg, kind) {
    if (!statusEl) return;
    statusEl.textContent = msg || '';
    statusEl.className = 'tzp-status' + (kind ? ' ' + kind : '');
    clearTimeout(setStatus._t);
    if (msg && kind) setStatus._t = setTimeout(() => { statusEl.textContent = ''; }, 6000);
  }

  function updateCount() {
    if (countEl) countEl.textContent = `${selected.size} bài đã chọn`;
  }

  const selectedList = () => Array.from(selected.values());

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    }
  }

  async function doCopy() {
    const list = selectedList();
    if (!list.length) return setStatus('Chưa chọn bài nào.', 'warn');
    const ok = await copyText(list.map((p) => p.url).join('\n'));
    setStatus(ok ? `Đã copy ${list.length} link.` : 'Không copy được, thử lại.', ok ? 'ok' : 'err');
    if (ok) remember(list.map((p) => p.url), 'copy');
  }

  function csvCell(v) {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function doCsv() {
    const list = selectedList();
    if (!list.length) return setStatus('Chưa chọn bài nào.', 'warn');
    const head = IS_FB
      ? ['link', 'nguoi_dang', 'noi_dung', 'cam_xuc', 'binh_luan', 'chia_se', 'video', 'anh']
      : ['link', 'username', 'noi_dung', 'like', 'binh_luan', 'dang_lai', 'chia_se', 'luot_xem', 'thoi_gian', 'tuong_tac_moi_gio', 'video', 'anh'];
    const media = (p) => [p.video ? 'co' : '', (p.images || []).join(' ')];
    const rows = list.map((p) =>
      IS_FB
        ? [p.url, p.username, p.text, p.likes, p.replies, p.shares, ...media(p)]
        : [p.url, p.username, p.text, p.likes, p.replies, p.reposts, p.shares, p.views || '', p.time, p.perHour == null ? '' : p.perHour, ...media(p)]
    );
    const csv = '﻿' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    a.href = URL.createObjectURL(blob);
    a.download = `${SITE === 'fb' ? 'facebook' : SITE}-${list.length}-bai-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    setStatus(`Đã tải CSV ${list.length} bài.`, 'ok');
  }

  let busy = false;
  async function doSelectAll(btn) {
    if (busy) return;
    busy = true;
    btn.disabled = true;
    try {
      scan();
      const boxes = allBoxes().filter((b) => !(b.dataset.key && selected.has(b.dataset.key)));
      if (!boxes.length) return setStatus('Đã chọn hết bài đang tải trên trang.', 'ok');
      await runMany(boxes, true);
    } finally {
      busy = false;
      btn.disabled = false;
    }
  }

  function doClear() {
    selected.clear();
    lastClickedBox = null;
    paintAll();
    setStatus('Đã bỏ chọn tất cả.', 'ok');
  }

  function doSendInbox(btn) {
    const list = selectedList();
    if (!list.length) return setStatus('Chưa chọn bài nào.', 'warn');
    if (list.length > 300) return setStatus('Tối đa 300 link mỗi lần gửi.', 'warn');
    btn.disabled = true;
    setStatus(`Đang gửi ${list.length} link vào Hộp bài…`);
    try {
      chrome.runtime.sendMessage({ action: 'SEND_URLS_TO_INBOX', urls: list.map((p) => p.url), laneId: laneId || null }, (res) => {
        btn.disabled = false;
        if (chrome.runtime.lastError) return setStatus('Extension vừa cập nhật, tải lại trang rồi thử lại.', 'err');
        if (res && res.success) {
          const d = res.data || {};
          setStatus(`Đã gửi vào Hộp bài${d.laneName ? ', tuyến ' + d.laneName : ''}: thêm ${d.added || 0}, cập nhật ${d.moved || 0}.`, 'ok');
          remember(list.map((p) => p.url), 'inbox');
        } else {
          setStatus('Gửi lỗi: ' + ((res && res.message) || 'không có phản hồi từ backend'), 'err');
        }
      });
    } catch (_) {
      btn.disabled = false;
      setStatus('Extension vừa cập nhật, tải lại trang rồi thử lại.', 'err');
    }
  }

  function button(label, onClick, extraClass) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tzp-btn' + (extraClass ? ' ' + extraClass : '');
    b.textContent = label;
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick(b);
    });
    return b;
  }

  function buildUi() {
    toolbar = document.createElement('div');
    toolbar.className = 'tzp-bar';
    toolbar.setAttribute('role', 'toolbar');

    const top = document.createElement('div');
    top.className = 'tzp-row';
    countEl = document.createElement('span');
    countEl.className = 'tzp-count';
    top.appendChild(countEl);
    top.appendChild(button('Ẩn', () => setMode(false), 'tzp-ghost'));

    const row1 = document.createElement('div');
    row1.className = 'tzp-row';
    row1.appendChild(button('Chọn hết bài đã tải', doSelectAll));
    row1.appendChild(button('Bỏ chọn', doClear));

    const row2 = document.createElement('div');
    row2.className = 'tzp-row';
    row2.appendChild(button('Copy link', doCopy, 'tzp-primary'));
    row2.appendChild(button('Tải CSV', doCsv));
    row2.appendChild(button('Gửi vào Hộp bài', doSendInbox));

    const row3 = document.createElement('div');
    row3.className = 'tzp-row';
    row3.appendChild(button('Tải ảnh/video + copy nội dung', doDownloadSelected));

    statusEl = document.createElement('div');
    statusEl.className = 'tzp-status';

    stopBtn = button('Dừng cào', () => { job.stop = true; }, 'tzp-stop');
    stopBtn.style.display = 'none';

    toolbar.append(top, row1, row2, row3, stopBtn, statusEl);
    document.body.appendChild(toolbar);

    launcher = button('Chọn bài', () => setMode(true), 'tzp-launcher');
    launcher.title = 'PhuSocial: bật ô tick chọn nhiều bài';
    document.body.appendChild(launcher);
    updateCount();
  }

  function setMode(on) {
    modeOn = on;
    localStorage.setItem(MODE_KEY, on ? '1' : '0');
    toolbar.style.display = on ? '' : 'none';
    launcher.style.display = on ? 'none' : '';
    if (on) scan();
    else removeAllBoxes();
  }

  // ---------------------------------------------------------------- tự cuộn & cào bài
  // "1,2K" -> 1200, "3.6K" -> 3600, "1,2 Tr" -> 1200000, "231" -> 231
  function parseCount(s) {
    if (!s) return 0;
    const m = String(s).replace(/\s/g, '').match(/^([\d.,]+)(K|k|M|m|Tr|tr|N|n|B|b|万|w|W|亿)?$/);
    if (!m) return 0;
    let num = m[1];
    const unit = (m[2] || '').toLowerCase();
    if (unit) num = num.replace(',', '.');
    else num = num.replace(/[.,]/g, '');
    let v = parseFloat(num) || 0;
    if (unit === 'k' || unit === 'n') v *= 1e3;
    else if (unit === 'm' || unit === 'tr') v *= 1e6;
    else if (unit === 'b') v *= 1e9;
    else if (unit === '万' || unit === 'w') v *= 1e4;
    else if (unit === '亿') v *= 1e8;
    return Math.round(v);
  }

  // job: { running, total: số bài cần lấy, added, skipped, failed, stop, ended: trang hết bài trước khi đủ }
  let job = { running: false, total: 0, added: 0, skipped: 0, failed: 0, stop: false, ended: false };
  const MAX_POSTS = 300;
  /** Ở cuối trang ngần này lượt mà không có bài mới thì coi như hết bài. */
  const END_ROUNDS = 5;

  function passFilters(item, f) {
    const lowLikes = f.minLikes > 0 && item.likes !== '' && parseCount(item.likes) < f.minLikes;
    if (lowLikes || parseCount(item.replies) < f.minReplies) return 'low';
    if (f.skipSeen && (sentMap[item.url] || (fpOf(item.text) && sentFp[fpOf(item.text)]))) return 'seen';
    if (f.mediaOnly && !item.video && !(item.images && item.images.length)) return 'nomedia';
    if (f.maxAgeHours > 0 && item.ageHours != null && item.ageHours > f.maxAgeHours) return 'old';
    if (f.minPerHour > 0 && item.perHour != null && item.perHour < f.minPerHour) return 'slow';
    if (f.excludeWords.length) {
      const t = (item.text || '').toLowerCase();
      if (f.excludeWords.some((w) => t.includes(w))) return 'word';
    }
    return null;
  }

  /** Cuộn từ đầu trang tới khi lấy đủ `limit` bài mới (bài bị lọc và bài đã chọn sẵn không tính). */
  async function scrape({ limit = 20, minLikes = 0, minReplies = 0, skipSeen = true, mediaOnly = false, maxAgeHours = 0, minPerHour = 0, excludeWords = '' } = {}) {
    const f = {
      minLikes, minReplies, skipSeen, mediaOnly, maxAgeHours, minPerHour,
      excludeWords: String(excludeWords || '').split(/[,\n]/).map((w) => w.trim().toLowerCase()).filter(Boolean),
    };
    if (job.running) return job;
    if (!modeOn) setMode(true);
    job = { running: true, total: limit, added: 0, skipped: 0, failed: 0, stop: false, ended: false };
    const enough = () => job.stop || job.added >= limit;
    if (stopBtn) stopBtn.style.display = '';
    // Bài chưa lấy được link (Facebook chưa tải xong khung bài) được thử lại tối đa MAX_TRY lần ở các lượt
    // sau, chờ lâu hơn — chỉ khi bài còn gần màn hình. KHÔNG cuộn ngược về bài lỗi: khung không phải bài
    // (vd. ô Giới thiệu cột trái) sẽ kéo trang lên mãi và cào không đi tiếp được ("thêm 0 bài").
    const MAX_TRY = 3;
    const pick = async () => {
      scan();
      const vh = window.innerHeight;
      const boxes = allBoxes().filter((b) => {
        if (b.dataset.tzpSeen || (b.dataset.key && selected.has(b.dataset.key))) return false;
        const c = b.__tzpCard;
        if (!c || !c.isConnected) return false;
        // Chỉ xử lý bài gần màn hình: ở xa phía dưới thì chờ lượt cuộn sau (khi đó mới tải đủ); đã trôi lên
        // trên thì lần thử trước là lần cuối.
        const r = c.getBoundingClientRect();
        if (r.top >= vh * 1.5) return false;
        if (r.bottom < -vh * 0.5) {
          if (b.__tzpTry) { b.dataset.tzpSeen = '1'; job.failed++; }
          return !b.__tzpTry;
        }
        return true;
      });
      for (const box of boxes) {
        if (enough()) return;
        const attempt = (box.__tzpTry || 0) + 1;
        box.__tzpTry = attempt;
        const item = await resolveBox(box);
        if (!item) {
          // Khung không có dấu hiệu bài viết (không mốc thời gian chờ rê, không link bài) → không thử lại
          const notPost = IS_FB && box.__tzpCard && !fbHiddenAnchors(box.__tzpCard).length && !fbFindStaticLink(box.__tzpCard);
          if (attempt >= MAX_TRY || notPost) { box.dataset.tzpSeen = '1'; job.failed++; }
          continue;
        }
        box.dataset.tzpSeen = '1';
        // Không đọc được số (ô trống) thì không loại bài vì lý do đó
        if (passFilters(item, f)) {
          job.skipped++;
          box.classList.add('skip');
          continue;
        }
        if (!selected.has(item.url)) { selected.set(item.url, item); job.added++; }
        paintBox(box);
        updateCount();
      }
    };
    try {
      // Luôn cào từ đầu trang (bài mới nhất) thay vì từ chỗ đang đứng
      if (window.scrollY > 0) {
        setStatus('Đang kéo về đầu trang…');
        window.scrollTo(0, 0);
        await sleep(1200);
      }
      // Lọc quá chặt thì có thể không bao giờ đủ bài → chặn số lượt cuộn
      const maxRounds = Math.max(60, limit * 4);
      let idle = 0;
      let height = 0;
      for (let i = 0; i < maxRounds && !enough(); i++) {
        setStatus(`Đang cào: ${job.added}/${limit} bài${job.skipped ? `, bỏ ${job.skipped} bài bị lọc` : ''}…`);
        await pick();
        if (enough()) break;
        const h = document.documentElement.scrollHeight;
        const atEnd = window.scrollY + window.innerHeight >= h - 80;
        idle = atEnd && h <= height ? idle + 1 : 0;
        height = h;
        if (idle >= END_ROUNDS) { job.ended = true; break; }
        window.scrollBy(0, Math.round(window.innerHeight * 0.9));
        await sleep(1400);
      }
      // Vét lại bài còn đang chờ thử lại (lỗi ở lượt cuối)
      for (let k = 0; k < MAX_TRY - 1 && !enough(); k++) {
        const pending = allBoxes().some((b) => !b.dataset.tzpSeen && b.__tzpTry && !(b.dataset.key && selected.has(b.dataset.key)));
        if (!pending) break;
        setStatus(`Đang thử lại bài chưa lấy được link, thêm ${job.added} bài…`);
        await pick();
      }
      if (job.added < limit) job.failed += allBoxes().filter((b) => !b.dataset.tzpSeen && b.__tzpTry && !(b.dataset.key && selected.has(b.dataset.key))).length;
    } finally {
      job.running = false;
      if (stopBtn) stopBtn.style.display = 'none';
      allBoxes().forEach((b) => { delete b.dataset.tzpSeen; delete b.__tzpTry; b.classList.remove('skip'); });
      paintAll();
      const extra = [job.skipped && `${job.skipped} bài bị lọc`, job.failed && `${job.failed} bài không lấy được link`].filter(Boolean).join(', ');
      setStatus(`${job.stop ? 'Đã dừng' : 'Cào xong'}: thêm ${job.added}/${limit} bài${job.ended ? ', trang không còn bài' : ''}${extra ? ' (' + extra + ')' : ''}.`, 'ok');
    }
    return job;
  }

  function stateForPopup() {
    return {
      site: SITE,
      modeOn,
      loaded: allBoxes().length || adapter.findPosts().length,
      items: selectedList(),
      job: { running: job.running, total: job.total, added: job.added, skipped: job.skipped, failed: job.failed, ended: job.ended },
    };
  }

  // Lệnh từ popup của extension
  try {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg.action !== 'string' || !msg.action.startsWith('TZP_')) return false;
      (async () => {
        switch (msg.action) {
          case 'TZP_SET_MODE': setMode(!!msg.on); break;
          case 'TZP_SELECT_ALL': {
            if (!modeOn) setMode(true);
            scan();
            const boxes = allBoxes().filter((b) => !(b.dataset.key && selected.has(b.dataset.key)));
            if (boxes.length) await runMany(boxes, true);
            break;
          }
          case 'TZP_CLEAR': doClear(); break;
          case 'TZP_REMOVE':
            selected.delete(msg.url);
            paintAll();
            break;
          case 'TZP_CSV': doCsv(); break;
          case 'TZP_SCRAPE':
            scrape({
              limit: Math.max(1, Math.min(MAX_POSTS, (msg.limit | 0) || 20)),
              minLikes: msg.minLikes | 0,
              minReplies: msg.minReplies | 0,
              skipSeen: msg.skipSeen !== false,
              mediaOnly: !!msg.mediaOnly,
              maxAgeHours: Number(msg.maxAgeHours) || 0,
              minPerHour: msg.minPerHour | 0,
              excludeWords: msg.excludeWords || '',
            });
            break;
          case 'TZP_STOP': job.stop = true; break;
          case 'TZP_SENT': remember(msg.urls || [], msg.where || 'inbox'); break;
          default: break;
        }
        sendResponse({ ok: true, state: stateForPopup() });
      })();
      return true;
    });
  } catch (_) {}

  let laneId = null;

  function loadSent() {
    try {
      chrome.runtime.sendMessage({ action: 'GET_SENT_URLS' }, (res) => {
        if (chrome.runtime.lastError || !res) return;
        sentMap = res.map || {};
        rebuildFp();
        allBoxes().forEach(paintBadge);
      });
    } catch (_) {}
  }

  function remember(urls, where) {
    const fps = {};
    urls.forEach((u) => {
      const it = selected.get(u);
      const fp = it ? fpOf(it.text) : '';
      if (fp) fps[u] = fp;
      sentMap[u] = { at: Date.now(), where, fp: fp || (sentMap[u] && sentMap[u].fp) || '' };
    });
    rebuildFp();
    allBoxes().forEach(paintBadge);
    try { chrome.runtime.sendMessage({ action: 'REMEMBER_SENT', urls, where, fps }); } catch (_) {}
  }

  // Phím tắt: X = tick bài ở giữa màn hình, Shift+C = copy hết link đã chọn
  function onShortcut(e) {
    if (!modeOn || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName))) return;
    const k = e.key.toLowerCase();
    if (k === 'x' && !e.shiftKey) {
      const mid = window.innerHeight / 2;
      let best = null;
      let bestDist = Infinity;
      allBoxes().forEach((b) => {
        const r = b.__tzpCard ? b.__tzpCard.getBoundingClientRect() : null;
        if (!r || r.bottom < 0 || r.top > window.innerHeight) return;
        const d = r.top <= mid && r.bottom >= mid ? 0 : Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid));
        if (d < bestDist) { bestDist = d; best = b; }
      });
      if (!best) return;
      e.preventDefault();
      e.stopPropagation();
      lastClickedBox = best;
      const wasOn = !!best.dataset.key && selected.has(best.dataset.key);
      toggleBox(best).then(async (ok) => {
        if (!ok) setStatus('Không lấy được link bài này.', 'warn');
        else if (!wasOn) await maybeLike(best);
        paintAll();
      });
    } else if (k === 'c' && e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      doCopy();
    }
  }

  function init() {
    if (!document.body) return setTimeout(init, 200);
    loadSelection();
    buildUi();
    setMode(modeOn);
    loadSent();
    try {
      chrome.storage.local.get(['tzpLaneId', 'tzpHotPerHour', 'tzpLikeOnTick', 'tzpLikeBlockedUntil'], (d) => {
        likeOnTick = !!(d && d.tzpLikeOnTick);
        likeBlockedUntil = (d && d.tzpLikeBlockedUntil) || 0;
        laneId = (d && d.tzpLaneId) || null;
        if (d && d.tzpHotPerHour) hotThreshold = d.tzpHotPerHour;
      });
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes.tzpSentUrls) { sentMap = changes.tzpSentUrls.newValue || {}; rebuildFp(); allBoxes().forEach(paintBadge); }
        if (changes.tzpLaneId) laneId = changes.tzpLaneId.newValue || null;
        if (changes.tzpLikeOnTick) likeOnTick = !!changes.tzpLikeOnTick.newValue;
        if (changes.tzpLikeBlockedUntil) likeBlockedUntil = changes.tzpLikeBlockedUntil.newValue || 0;
        if (changes.tzpHotPerHour) { hotThreshold = changes.tzpHotPerHour.newValue || 200; allBoxes().forEach(paintBadge); }
      });
    } catch (_) {}
    document.addEventListener('keydown', onShortcut, true);
    // Popup "Tìm bài" mở trang tìm kiếm → bật sẵn ô tick
    try {
      chrome.storage.local.get('tzpForceOnUntil', (d) => {
        if (d && d.tzpForceOnUntil && d.tzpForceOnUntil > Date.now() && !modeOn) setMode(true);
      });
    } catch (_) {}

    let timer = null;
    const schedule = () => {
      if (!modeOn) return;
      clearTimeout(timer);
      timer = setTimeout(scan, 300);
    };
    new MutationObserver((mutations) => {
      const onlyOurs = mutations.every((m) =>
        Array.from(m.addedNodes).every((n) => n.nodeType === 1 && n.classList && (n.classList.contains('tzp-check') || n.classList.contains('tzp-dl') || n.classList.contains('tzp-badge') || n.classList.contains('tzp-tag')))
      );
      if (!onlyOurs) schedule();
    }).observe(document.body, { childList: true, subtree: true });
    window.addEventListener('scroll', schedule, { passive: true });
  }

  init();
})();
