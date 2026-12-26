const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

test('token extension chỉ mở lấy/tải video và được backend xác minh', async (t) => {
  let asked = 0;
  const backend = http.createServer((req, res) => {
    asked++;
    res.statusCode = req.url === '/api/desktop/extension/me' && req.headers['x-extension-token'] === 'dung' ? 200 : 401;
    res.end('{}');
  });
  await new Promise((r) => backend.listen(0, '127.0.0.1', r));
  t.after(() => backend.close());
  process.env.DESKTOP_SESSION_TOKEN = 'phien';
  process.env.BACKEND_URL = `http://127.0.0.1:${backend.address().port}`;
  delete require.cache[require.resolve('../desktop-mode')];
  const { sessionTokenMiddleware } = require('../desktop-mode');

  const call = (method, path, headers) => new Promise((resolve) => {
    const res = { status(code) { this.code = code; return this; }, json() { resolve(this.code); } };
    sessionTokenMiddleware({ method, path, headers, query: {} }, res, () => resolve('next'));
  });

  assert.equal(await call('POST', '/api/extract-video', { 'x-extension-token': 'dung' }), 'next');
  assert.equal(await call('GET', '/api/download-video', { 'x-extension-token': 'dung' }), 'next');
  assert.equal(asked, 1); // lần hai dùng kết quả đã nhớ
  assert.equal(await call('POST', '/api/extract-video', { 'x-extension-token': 'sai' }), 401);
  assert.equal(await call('POST', '/api/post-video', { 'x-extension-token': 'dung' }), 403);
  assert.equal(await call('POST', '/api/extract-video', {}), 401);
  assert.equal(await call('POST', '/api/post-video', { 'x-session-token': 'phien' }), 'next');
});
