// Nén ../extension thành public/phusocial-extension.zip để người dùng tải ngay trong app (chạy trước dev/build).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const front = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(front, '..', 'extension');
const out = path.join(front, 'public');

if (!fs.existsSync(path.join(src, 'manifest.json'))) {
  // Build Docker chỉ có thư mục frontend: vẫn build được, app báo chưa có file khi bấm tải
  console.warn('[pack-extension] Không thấy ../extension, bỏ qua');
  process.exit(0);
}

const files = {};
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.') || e.name === 'README.md') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else files[`PhuSocial-extension/${path.relative(src, p).split(path.sep).join('/')}`] = new Uint8Array(fs.readFileSync(p));
  }
})(src);

const { version } = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8'));
fs.writeFileSync(path.join(out, 'phusocial-extension.zip'), zipSync(files, { level: 9, mtime: new Date(2020, 0, 1) }));
fs.writeFileSync(path.join(out, 'phusocial-extension.json'), JSON.stringify({ version }));
console.log(`[pack-extension] v${version}, ${Object.keys(files).length} file`);
