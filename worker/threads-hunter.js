const browserPool = require('./browserPool');

/**
 * Lấy số liệu thật của từng bài từ JSON Threads (HTML ban đầu + các phản hồi graphql khi cuộn):
 * object có `code` + `like_count` → { reactions, comments, shares, publishedAt }.
 * Đếm nút "Thích" trên màn hình hay trượt (Threads đổi giao diện) nên số liệu đọc từ JSON đáng tin hơn.
 */
function collectThreadsStats(root, map) {
  const stack = [root];
  let guard = 0;
  while (stack.length && guard++ < 500000) {
    const obj = stack.pop();
    if (!obj || typeof obj !== 'object') continue;
    if (typeof obj.code === 'string' && typeof obj.like_count === 'number') {
      const info = obj.text_post_app_info || {};
      const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
      map.set(obj.code, {
        reactions: num(obj.like_count),
        comments: num(info.direct_reply_count),
        shares: num(info.repost_count) + num(info.quote_count) + num(info.reshare_count),
        publishedAt: typeof obj.taken_at === 'number' && obj.taken_at > 0 ? new Date(obj.taken_at * 1000).toISOString() : null,
      });
    }
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      if (v && typeof v === 'object') stack.push(v);
    }
  }
}

function collectStatsFromText(text, map) {
  if (!text || !text.includes('like_count')) return;
  const body = text.replace(/^for \(;;\);/, '');
  // graphql có thể trả nhiều dòng JSON nối nhau
  for (const chunk of body.split(/\r?\n/)) {
    const t = chunk.trim();
    if (!t || (t[0] !== '{' && t[0] !== '[')) continue;
    try { collectThreadsStats(JSON.parse(t), map); } catch (e) { }
  }
}

function collectStatsFromHtml(html, map) {
  const re = /<script\s+type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html || '')) !== null) {
    if (m[1].includes('like_count')) {
      try { collectThreadsStats(JSON.parse(m[1]), map); } catch (e) { }
    }
  }
}

/**
 * Săn bài viết Viral từ Threads (threads.net) theo từ khoá hoặc theo trang cá nhân (@username)
 * @param {Object} options
 * @param {string} options.keyword - Từ khoá tìm kiếm (vd: "review", "bất động sản", "@username")
 * @param {string} options.targetUrl - Đường dẫn tuỳ chọn (vd: https://www.threads.net/search?q=... hoặc https://www.threads.net/@username)
 * @param {number} options.limit - Số bài cần lấy (mặc định 20)
 * @param {number} options.minReactions - Ngưỡng tương tác tối thiểu
 * @param {boolean} options.sortViral - Có sắp xếp theo viralScore giảm dần hay không
 */
async function huntThreads({
  keyword,
  targetUrl,
  limit = 20,
  minReactions = 0,
  sortViral = true,
}) {
  const targetLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 60);
  let searchUrl = '';

  const cleanTarget = (targetUrl || '').trim();
  const cleanKeyword = (keyword || '').trim();

  if (cleanTarget) {
    searchUrl = cleanTarget.replace(/threads\.com/gi, 'threads.net');
    if (!/^https?:\/\//i.test(searchUrl)) {
      searchUrl = `https://www.threads.net/${searchUrl.replace(/^\/+/, '')}`;
    }
  } else if (cleanKeyword) {
    if (cleanKeyword.startsWith('@')) {
      searchUrl = `https://www.threads.net/@${encodeURIComponent(cleanKeyword.replace('@', ''))}`;
    } else {
      searchUrl = `https://www.threads.net/search?q=${encodeURIComponent(cleanKeyword)}&serp_type=default`;
    }
  } else {
    searchUrl = 'https://www.threads.net/search?q=review&serp_type=default';
  }

  console.log(`[ThreadsHunter] 🧵 Bắt đầu quét Threads: ${searchUrl} | Limit: ${targetLimit}`);

  // Dùng context từ browserPool (chung process Chromium) thay vì chromium.launch() riêng mỗi lần quét.
  let releaseContext = null;
  try {
    const acquired = await browserPool.acquireContext({
      viewport: { width: 1280, height: 900 },
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    });
    releaseContext = acquired.release;
    const context = acquired.context;

    const page = await context.newPage();

    const statsByCode = new Map();
    page.on('response', async (response) => {
      try {
        if (!/graphql/i.test(response.url())) return;
        const ct = response.headers()['content-type'] || '';
        if (!/json|text|javascript/i.test(ct)) return;
        collectStatsFromText(await response.text(), statsByCode);
      } catch (e) { }
    });

    // Chặn bớt font, analytics nặng
    await page.route('**/*', (route) => {
      const type = route.request().resourceType();
      if (type === 'font') return route.abort();
      return route.continue();
    });

    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForTimeout(3500);

    // Cuộn trang để tải thêm bài
    const scrollsNeeded = Math.ceil(targetLimit / 6);
    for (let i = 0; i < scrollsNeeded; i++) {
      await page.evaluate(() => window.scrollBy(0, 1200));
      await page.waitForTimeout(1800);
    }

    const rawPosts = await page.evaluate(({ minReactionsArg }) => {
      const parseCount = (text) => {
        if (!text) return 0;
        const clean = text.replace(/,/g, '').trim();
        const m = clean.match(/^([\d.]+)\s*([kKmMbB]?)$/);
        if (!m) return 0;
        let num = parseFloat(m[1]);
        const s = m[2].toUpperCase();
        if (s === 'K') num *= 1000;
        else if (s === 'M') num *= 1000000;
        return Math.round(num);
      };

      const results = [];
      const seenUrls = new Set();
      const containers = Array.from(
        document.querySelectorAll('div[data-pressable-container="true"], article, div[role="article"]')
      );

      containers.forEach((el) => {
        const link = el.querySelector('a[href*="/post/"], a[href*="/t/"]');
        if (!link) return;

        let postUrl = link.href.replace(/threads\.com/gi, 'threads.net').split('?')[0];
        if (seenUrls.has(postUrl)) return;
        seenUrls.add(postUrl);

        // Author
        let author = '';
        const authorLink = el.querySelector('a[href*="/@"]');
        if (authorLink) {
          const match = authorLink.getAttribute('href')?.match(/@([^/?#]+)/);
          if (match) author = match[1];
        }

        // Caption - Threads places post text in span/div with dir="auto"
        const textNodes = Array.from(el.querySelectorAll('span[dir="auto"], div[dir="auto"]'))
          .map((n) => n.innerText?.trim())
          .filter(
            (t) =>
              t &&
              t.length > 0 &&
              t !== author &&
              !t.toLowerCase().includes('follow') &&
              !t.toLowerCase().includes('theo dõi')
          );

        textNodes.sort((a, b) => b.length - a.length);
        const caption = textNodes[0] || '';

        // Media
        const images = Array.from(
          el.querySelectorAll('img[src*="cdninstagram"], img[src*="threads"], img[src*="fbcdn"]')
        )
          .map((img) => img.src)
          .filter((src) => !src.includes('profile') && !src.includes('s150x150') && !src.includes('external.'));

        const video = el.querySelector('video');
        const hasVideo = !!video;
        const mediaUrls = [...new Set(images)];

        // Metrics: Like, Comment, Repost
        let reactions = 0;
        let comments = 0;
        let shares = 0;

        const likeEl = el
          .querySelector('svg[aria-label*="Like"], svg[aria-label*="Thích"]')
          ?.closest('button, div[role="button"]');
        if (likeEl) {
          reactions = parseCount(likeEl.innerText);
        }

        const commentEl = el
          .querySelector('svg[aria-label*="Reply"], svg[aria-label*="Bình luận"], svg[aria-label*="Trả lời"]')
          ?.closest('button, div[role="button"]');
        if (commentEl) {
          comments = parseCount(commentEl.innerText);
        }

        const repostEl = el
          .querySelector('svg[aria-label*="Repost"], svg[aria-label*="Đăng lại"]')
          ?.closest('button, div[role="button"]');
        if (repostEl) {
          shares = parseCount(repostEl.innerText);
        }

        // Thời gian đăng (time tag hoặc text)
        const timeEl = el.querySelector('time');
        const dateText = timeEl ? timeEl.innerText || timeEl.getAttribute('datetime') : 'Gần đây';

        const viralScore = reactions + comments * 2 + shares * 3;

        if (minReactionsArg > 0 && reactions < minReactionsArg) {
          return;
        }

        let mediaType = 'TEXT';
        if (hasVideo) mediaType = 'VIDEO';
        else if (mediaUrls.length > 0) mediaType = 'IMAGE';

        results.push({
          id: postUrl,
          url: postUrl,
          author: author ? `@${author}` : 'Tác giả Threads',
          caption,
          mediaUrls,
          hasVideo,
          mediaType,
          mediaCount: mediaUrls.length,
          reactions,
          comments,
          shares,
          viralScore,
          isViral: viralScore >= 30,
          dateText,
          // Không biết giờ đăng thì để null — trước đây lấy giờ hiện tại làm bài cũ trông như vừa đăng (sai điểm "đang lên")
          publishedAt: timeEl?.getAttribute('datetime') || null,
          statsAt: new Date().toISOString(),
          platform: 'THREADS',
        });
      });

      return results;
    }, { minReactionsArg: 0 });

    // Ghép số liệu thật theo mã bài; lọc ngưỡng tương tác SAU khi đã có số liệu đúng
    collectStatsFromHtml(await page.content().catch(() => ''), statsByCode);
    const statsAt = new Date().toISOString();
    let matched = 0;
    for (const item of rawPosts) {
      const code = (item.url.match(/\/(?:post|t)\/([^/?#]+)/) || [])[1];
      const st = code ? statsByCode.get(code) : null;
      if (st) {
        matched++;
        item.reactions = st.reactions;
        item.comments = st.comments;
        item.shares = st.shares;
        if (st.publishedAt) item.publishedAt = st.publishedAt;
        item.viralScore = item.reactions + item.comments * 2 + item.shares * 3;
        item.isViral = item.viralScore >= 30;
      }
      item.statsAt = statsAt;
    }
    console.log(`[ThreadsHunter] 📊 Số liệu JSON khớp ${matched}/${rawPosts.length} bài`);

    let finalItems = minReactions > 0 ? rawPosts.filter((it) => it.reactions >= minReactions) : rawPosts;
    if (sortViral) {
      finalItems.sort((a, b) => b.viralScore - a.viralScore);
    }
    finalItems = finalItems.slice(0, targetLimit);

    console.log(`[ThreadsHunter] ✅ Thu thập thành công ${finalItems.length} bài viết từ Threads!`);

    return {
      success: true,
      platform: 'THREADS',
      keyword: cleanKeyword || undefined,
      targetUrl: searchUrl,
      items: finalItems,
    };
  } catch (err) {
    console.error('[ThreadsHunter] ❌ Lỗi quét Threads:', err.message);
    return {
      success: false,
      error: `Lỗi quét bài Threads: ${err.message}`,
      items: [],
    };
  } finally {
    await releaseContext?.();
  }
}

module.exports = {
  huntThreads,
};
