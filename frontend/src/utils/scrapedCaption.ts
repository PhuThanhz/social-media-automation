/**
 * Bỏ hashtag của kênh nguồn (#beatvn, mã riêng, nhãn hàng): dòng chỉ toàn hashtag và cụm hashtag ở cuối bài.
 * Giữ hashtag nằm giữa câu và kiểu "#1".
 */
export function stripSourceHashtags(text: string): string {
  if (!text || !text.includes('#')) return text || '';
  const TAG = '#(?=[\\p{N}_]*\\p{L})[\\p{L}\\p{M}\\p{N}_]+';
  const onlyTags = new RegExp(`^[\\s\\u200B|,.·•-]*${TAG}(?:[\\s\\u200B|,.·•-]*${TAG})*[\\s\\u200B|,.·•-]*$`, 'u');
  const out = text.split('\n').filter((line) => !onlyTags.test(line)).join('\n').trimEnd();
  const tail = out.match(new RegExp(`(?:[ \\t\\u200B]*${TAG})+[ \\t\\u200B]*$`, 'u'));
  if (tail) {
    const tags = tail[0].match(/#/g)!.length;
    const before = out.slice(0, tail.index);
    // Một hashtag viết hoa nối liền câu ("yêu #HaNoi") có thể là chữ của câu nên giữ lại
    if (tags > 1 || !/[\p{L}\p{N},]$/u.test(before) || /^\s*#[a-z0-9_]+\s*$/.test(tail[0])) return before.replace(/\n{3,}/g, '\n\n').trimEnd();
  }
  return out.replace(/\n{3,}/g, '\n\n');
}

/**
 * Làm sạch nội dung bài cào về (bỏ "Xem thêm", tách dòng gạch đầu dòng/nguồn).
 * Cùng quy tắc với bộ dán link hàng loạt của trang Đăng tự động.
 */
export function formatScrapedCaption(text: string): string {
  if (!text || typeof text !== 'string') return '';
  let cleaned = text.trim()
    .replace(/[\s\u200B\u00A0]*(?:…|\.{2,})?[\s\u200B\u00A0]*(?:Xem\s+thêm|See\s+more|Hiển\s+thị\s+thêm)[\s\u200B\u00A0]*(?:Ẩn\s+bớt|See\s+less|Thu\s+gọn)?[\s\u200B\u00A0]*$/gi, '')
    .replace(/[\s\u200B\u00A0]*(?:Ẩn\s+bớt|See\s+less|Thu\s+gọn)[\s\u200B\u00A0]*$/gi, '')
    .replace(/(?:^|\n)[\s\u200B\u00A0]*(?:Xem\s+thêm|See\s+more|Hiển\s+thị\s+thêm|Ẩn\s+bớt|See\s+less|Thu\s+gọn)[\s\u200B\u00A0]*$/gim, '')
    .replace(/[\s\u200B\u00A0]*(?:…|\.{2,})[\s\u200B\u00A0]*(?:Xem\s+thêm|See\s+more)\b/gi, '')
    .replace(/\n?(?:Translate|Dịch)\s*$/gi, '')
    .trim();
  cleaned = cleaned.replace(/([^\n])\s*(?:[:;])\s+([-\u2013\u2014•*+~🔹🔸▪️▫️✔️✅👉🔥⭐🌟✓]\s+[A-ZÀ-Ỹ0-9])/gu, '$1:\n\n$2');
  cleaned = cleaned.replace(/([.?!:;]\s*)\s+([-\u2013\u2014•*+~🔹🔸▪️▫️✔️✅👉🔥⭐🌟✓]\s+[A-ZÀ-Ỹ0-9])/gu, '$1\n\n$2');
  cleaned = cleaned.replace(/([^\n\d])\s+([•*+~🔹🔸▪️▫️✔️✅👉🔥⭐🌟✓]\s+[A-ZÀ-Ỹ0-9])/gu, '$1\n\n$2');
  cleaned = cleaned.replace(/([.?!:;]\s*)(\b\d{1,2}[.)]\s+[A-ZÀ-Ỹ])/gu, '$1\n\n$2');
  cleaned = cleaned.replace(/([^\n\s])\s+(?<![\p{L}\p{N}])(Cre|Credit|Nguồn|Ảnh|Photo|Video|Via|Theo)\s*[:\-\u2013\u2014]\s*/gui, '$1\n\n$2: ');
  cleaned = cleaned.replace(/([^\n\s])\s+(?<![\p{L}\p{N}])(Cre|Credit)\s+([A-ZÀ-Ỹ0-9@#])/gu, '$1\n\n$2 $3');
  return stripSourceHashtags(cleaned.replace(/\n{3,}/g, '\n\n').trim());
}

/** Backend bọc lỗi worker thành chuỗi dài — chỉ giữ lý do. */
export function cleanScrapeError(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const inner = raw.match(/"error"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (inner) return inner[1];
  return raw.replace(/^Cào bài thất bại:\s*/, '').slice(0, 200);
}

/** Facebook trả trang "nội dung không khả dụng/đăng nhập" thay cho bài thật. */
export function isFbRestrictionText(text?: string): boolean {
  if (!text) return false;
  const t = text.toLowerCase();
  return t.includes('chủ sở hữu chỉ chia sẻ nội dung')
    || t.includes('thay đổi người được xem hoặc đã xóa nội dung')
    || t.includes("this content isn't available")
    || t.includes('this content is not available')
    || t.includes('nội dung này hiện không khả dụng')
    || t.includes('đăng nhập facebook')
    || t.includes('log in to facebook');
}
