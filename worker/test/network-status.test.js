'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isNetworkUp, isNetworkError, waitForNetwork, mediaFailure } = require('../network-status');

test('chỉ cần một địa chỉ kết nối được là có mạng', async () => {
  assert.equal(await isNetworkUp(async (h) => h === '1.1.1.1'), true);
  assert.equal(await isNetworkUp(async () => false), false);
});

test('nhận lỗi mạng cả khi nằm trong cause của fetch', () => {
  assert.equal(isNetworkError(Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } })), true);
  assert.equal(isNetworkError(new Error('page.goto: net::ERR_INTERNET_DISCONNECTED at U')), true);
  assert.equal(isNetworkError(new Error('native fetch HTTP 403')), false);
});

test('chờ tới khi có mạng lại, hết hạn thì thôi', async () => {
  let n = 0;
  assert.equal(await waitForNetwork({ probe: async () => ++n > 6, sleep: async () => {} }), true);
  let slept = 0;
  assert.equal(await waitForNetwork({ timeoutMs: 9000, probe: async () => false, sleep: async (ms) => { slept += ms; } }), false);
  assert.equal(slept, 9000);
});

test('chỉ gắn dấu mất mạng khi thật sự mất mạng', async () => {
  assert.match((await mediaFailure('Chỉ tải được 0/1 media.', async () => false)).message, /^MAY_MAT_MANG: Chỉ tải/);
  assert.equal((await mediaFailure('Chỉ tải được 0/1 media.', async () => true)).message, 'Chỉ tải được 0/1 media.');
});
