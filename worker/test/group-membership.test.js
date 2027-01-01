'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { membershipFrom, waitForMembership } = require('../group-membership');

test('đã vào nhóm nhưng không thấy ô viết bài vẫn là thành viên', () => {
  assert.equal(membershipFrom({ joinedY: 300 }), 'JOINED');
});

test('nút tham gia của nhóm gợi ý bên dưới không đè nút Đã tham gia', () => {
  assert.equal(membershipFrom({ joinedY: 300, joinY: 900 }), 'JOINED');
  assert.equal(membershipFrom({ joinedY: 900, joinY: 300 }), 'NOT_JOINED');
});

test('chờ duyệt và chưa vào', () => {
  assert.equal(membershipFrom({ requestedY: 300 }), 'PENDING_APPROVAL');
  assert.equal(membershipFrom({ joinY: 300 }), 'NOT_JOINED');
});

test('nhóm công khai: chưa vào vẫn thấy ô viết bài thì không phải thành viên', () => {
  assert.equal(membershipFrom({ composerY: 360, joinY: 212 }), 'NOT_JOINED');
  assert.equal(membershipFrom({ composerY: 360, requestedY: 212 }), 'PENDING_APPROVAL');
  assert.equal(membershipFrom({ composerY: 360, joinedY: 212, joinY: 900 }), 'JOINED');
});

test('chỉ thấy ô viết bài thì chờ nút của nhóm, nút nhóm gợi ý bên dưới không tính', async () => {
  let n = 0;
  const late = await waitForMembership(async () => (++n < 3 ? { composerY: 360 } : { composerY: 360, joinY: 212 }), { sleep: async () => {} });
  assert.deepEqual(late, { status: 'NOT_JOINED', canPost: false });
  const member = await waitForMembership(async () => ({ composerY: 360, joinY: 900 }), { sleep: async () => {} });
  assert.deepEqual(member, { status: 'JOINED', canPost: true });
});

test('trang tải chậm thì chờ, không báo bị kick', async () => {
  let n = 0;
  const slow = await waitForMembership(async () => (++n < 4 ? {} : { composerY: 360 }), { sleep: async () => {} });
  assert.deepEqual(slow, { status: 'JOINED', canPost: true });
  const blank = await waitForMembership(async () => ({}), { sleep: async () => {} });
  assert.equal(blank.status, 'UNKNOWN');
});
