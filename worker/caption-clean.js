'use strict';

/**
 * Bỏ hashtag của kênh nguồn (#beatvn, mã riêng, nhãn hàng): dòng chỉ toàn hashtag và cụm hashtag ở cuối bài.
 * Giữ hashtag nằm giữa câu và kiểu "#1".
 */
function stripSourceHashtags(text) {
  if (typeof text !== 'string' || !text.includes('#')) return text;
  const TAG = '#(?=[\\p{N}_]*\\p{L})[\\p{L}\\p{M}\\p{N}_]+';
  const onlyTags = new RegExp(`^[\\s\\u200B|,.·•-]*${TAG}(?:[\\s\\u200B|,.·•-]*${TAG})*[\\s\\u200B|,.·•-]*$`, 'u');
  const out = text.split('\n').filter((line) => !onlyTags.test(line)).join('\n').trimEnd();
  const tail = out.match(new RegExp(`(?:[ \\t\\u200B]*${TAG})+[ \\t\\u200B]*$`, 'u'));
  if (tail) {
    const tags = tail[0].match(/#/g).length;
    const before = out.slice(0, tail.index);
    // Một hashtag viết hoa nối liền câu ("yêu #HaNoi") có thể là chữ của câu nên giữ lại
    if (tags > 1 || !/[\p{L}\p{N},]$/u.test(before) || /^\s*#[a-z0-9_]+\s*$/.test(tail[0])) return before.replace(/\n{3,}/g, '\n\n').trimEnd();
  }
  return out.replace(/\n{3,}/g, '\n\n');
}

/** Dọn chữ của các bài trong kết quả cào. Bài chỉ có hashtag thì để nguyên, tránh bị hiểu là cào hỏng. */
function cleanScrapeResult(body) {
  if (!body || !Array.isArray(body.items)) return body;
  return {
    ...body,
    items: body.items.map((it) => {
      if (!it || typeof it !== 'object') return it;
      const next = { ...it };
      for (const k of ['content', 'caption', 'title']) if (typeof it[k] === 'string') next[k] = stripSourceHashtags(it[k]) || it[k];
      return next;
    }),
  };
}

module.exports = { stripSourceHashtags, cleanScrapeResult };
