'use strict';

const net = require('net');

/** Backend nhận ra dấu này để hẹn đăng lại thay vì đánh lỗi (xem PostQueueService.isNetworkDownError). */
const NETWORK_DOWN_MARKER = 'MAY_MAT_MANG';
const PROBES = ['www.facebook.com', 'www.google.com', '1.1.1.1'];
const NETWORK_ERROR = /ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN|EHOSTUNREACH|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_NAME_NOT_RESOLVED/;

function canConnect(host, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port: 443 });
    const finish = (ok) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

async function isNetworkUp(probe = canConnect) {
  return (await Promise.all(PROBES.map((host) => probe(host)))).some(Boolean);
}

/** Lỗi do mạng/DNS (kể cả lỗi bọc trong cause của fetch). Một máy chủ ảnh chết cũng ra lỗi này nên phải hỏi thêm isNetworkUp. */
function isNetworkError(error) {
  return NETWORK_ERROR.test(`${error?.message || ''} ${error?.cause?.code || ''} ${error?.cause?.message || ''}`);
}

/** Máy vừa thức dậy thường có mạng lại sau vài giây. true = có mạng trong thời hạn. */
async function waitForNetwork({ timeoutMs = 45_000, stepMs = 3000, probe = canConnect, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let waited = 0; ; waited += stepMs) {
    if (await isNetworkUp(probe)) return true;
    if (waited >= timeoutMs) return false;
    await sleep(stepMs);
  }
}

/** Lỗi thiếu ảnh/video: nếu lúc này máy đang mất mạng thì gắn dấu để backend hẹn lại. */
async function mediaFailure(message, probe = canConnect) {
  return new Error((await isNetworkUp(probe)) ? message : `${NETWORK_DOWN_MARKER}: ${message}`);
}

module.exports = { NETWORK_DOWN_MARKER, isNetworkUp, isNetworkError, waitForNetwork, mediaFailure };
