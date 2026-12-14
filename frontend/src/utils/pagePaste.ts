export function parsePagePaste(text: string, existing: Set<string>, uid: string) {
  const seen = new Set<string>();
  return text.split(/\r?\n/).map((line, index) => {
    const [name, raw = '', ...extra] = line.trim().replace(/\\$/, '').split(/[|\t]/).map(s => s.trim());
    const id = raw.match(/^(?:https?:\/\/(?:www\.|m\.)?facebook\.com\/(?:profile\.php\?id=)?)?([1-9]\d{4,19})\/?(?:[?&#].*)?$/i)?.[1] || '';
    const reason = !name || name.length > 150 || extra.length ? 'Kiểm tra tên và số cột'
      : !id ? 'Cần ID dạng số' : id === uid ? 'Đây là ID Via'
      : existing.has(id) ? 'Đã kết nối' : seen.has(id) ? 'Trùng ID trong danh sách' : '';
    if (!reason) seen.add(id);
    return { line: index + 1, name, id, reason, blank: !line.trim() };
  }).filter(row => !row.blank);
}
