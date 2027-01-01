// Ghi các nguồn đang cài để cào liên tục trên máy này vào code, máy khác kéo về là có.
// Chạy: node scripts/xuat-nguon.mjs   (backend đang bật ở cổng 8081)
// Chỉ ghi link page/group công khai và tên tuyến. KHÔNG ghi nick, cookie, token: kho code này công khai.
import { readFileSync, writeFileSync } from 'node:fs';

const API = process.env.API || 'http://localhost:8081/api';
const RES = new URL('../backend/src/main/resources/', import.meta.url);
const get = async (p) => {
  const r = await fetch(API + p);
  if (!r.ok) throw new Error(`${p}: ${r.status}`);
  return r.json();
};

const [lanes, sources, scan] = await Promise.all([get('/content-lanes'), get('/viral-sources'), get('/viral-sources/auto-scan')]);
// Kênh TikTok đọc qua RSSHub trên máy này (localhost) nên không đi theo; hashtag TikTok thì có.
const own = sources.filter((s) => s.continuous === true && /^https:\/\/(www\.)?(facebook\.com|threads\.(com|net)|tiktok\.com\/tag)\//.test(s.url));
const pick = (s) => ({ name: s.name, url: s.url, type: s.type, category: s.category, description: s.description, autoScan: true, continuous: true });
// Luật của tuyến, chỉ ghi mục đã đặt
const rules = (l) => Object.fromEntries(['reviewMedia', 'captionLang', 'rawOnly', 'keywordMinLikes'].filter((k) => l[k] != null).map((k) => [k, l[k]]));
const byName = (a, b) => a.name.localeCompare(b.name, 'vi') || a.url.localeCompare(b.url);

// Nguồn mặc định đã tắt hoặc xoá ở máy này → máy mới cũng tắt
const here = new Map(sources.map((s) => [s.url, s]));
const base = JSON.parse(readFileSync(new URL('default-source-template.json', RES), 'utf8'));
const off = [...base.lanes.flatMap((l) => l.sources), ...base.unassignedSources]
  .filter((s) => s.autoScan && !here.get(s.url)?.autoScan).map((s) => s.url).sort();

const out = {
  targetMinutes: scan.targetMinutes || 15,
  lanes: lanes.map((l) => ({ name: l.name, autoScan: l.autoScan !== false, ...rules(l), sources: own.filter((s) => s.laneId === l.id).map(pick).sort(byName) }))
    .filter((l) => l.sources.length > 0),
  unassignedSources: own.filter((s) => !s.laneId).map(pick).sort(byName),
  off,
};
writeFileSync(new URL('team-sources.json', RES), JSON.stringify(out, null, 2) + '\n');
console.log(`Đã ghi ${own.length} nguồn, ${out.lanes.length} tuyến, ${off.length} nguồn mặc định để tắt.`);
