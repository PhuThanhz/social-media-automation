'use strict';

function isVideoCoverFrameUrl(rawUrl) {
  try {
    const efg = new URL(rawUrl).searchParams.get('efg');
    if (!efg) return false;
    const normalized = efg.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = Buffer.from(normalized, 'base64').toString('utf8');
    return /video.*cover[_-]?frame|cover[_-]?frame.*video|best_image_urlgen/i.test(decoded);
  } catch (_) {
    return false;
  }
}

function looksLikeVideoUrl(rawUrl) {
  return /\.(mp4|mov|webm)(?:[?#]|$)|\/video\/|\/v\/t16\/|\/m84\/|\/m86\/|\/o1\/v\//i.test(String(rawUrl || ''));
}

function isDefinitelyPartialByteRangeUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    const start = url.searchParams.get('bytestart');
    return start !== null && Number(start) > 0;
  } catch (_) {
    return /[?&]bytestart=(?!0(?:&|$))\d+/i.test(String(rawUrl || ''));
  }
}

function cleanMediaUrls(urls) {
  return [...new Set((urls || [])
    .map((url) => String(url || '').replace(/^["'\[\]]+|["'\[\]]+$/g, '').trim())
    .filter((url) => url.startsWith('http'))
    .filter((url) => !isVideoCoverFrameUrl(url))
    .filter((url) => !isDefinitelyPartialByteRangeUrl(url)))];
}

/**
 * Chọn media tươi để thử lại khi CDN cũ hết hạn.
 *
 * Nếu queue ban đầu chỉ chứa video, kết quả cào lại cũng chỉ được phép trả video. Threads thường
 * trả thêm poster WebP/JPG cạnh MP4; gửi poster đó chung với video khiến Facebook Group báo định
 * dạng không hỗ trợ và giữ modal Tạo bài viết mở mãi.
 */
function selectFreshGroupMediaUrls(freshExtract, originalMediaUrls) {
  const extract = freshExtract || {};
  const rawFresh = Array.isArray(extract.mediaUrls) && extract.mediaUrls.length > 0
    ? extract.mediaUrls
    : (extract.videoUrl ? [extract.videoUrl] : []);
  const cleanedFresh = cleanMediaUrls(rawFresh);
  const cleanedOriginal = cleanMediaUrls(originalMediaUrls || []);
  const originalWasVideoOnly = cleanedOriginal.length > 0 && cleanedOriginal.every(looksLikeVideoUrl);

  if (!originalWasVideoOnly) return cleanedFresh;

  // `videoUrl` là tín hiệu mạnh nhất từ extractor, kể cả CDN URL không có đuôi .mp4.
  const explicitVideo = cleanMediaUrls(extract.videoUrl ? [extract.videoUrl] : []);
  return [...new Set([
    ...explicitVideo,
    ...cleanedFresh.filter(looksLikeVideoUrl),
  ])];
}

module.exports = {
  isVideoCoverFrameUrl,
  looksLikeVideoUrl,
  isDefinitelyPartialByteRangeUrl,
  selectFreshGroupMediaUrls,
};
