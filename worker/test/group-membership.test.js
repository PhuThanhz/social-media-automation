'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { membershipFrom, waitForMembership } = require('../group-membership');

test('đã vào nhóm nhưng không thấy ô viết bài vẫn là thành viên', () => {
  assert.equal(membershipFrom({ composer: false, requested: false, joinedY: 300 }), 'JOINED');
});

test('nút tham gia của nhóm gợi ý bên dưới không đè nút Đã tham gia', () => {
  assert.equal(membershipFrom({ joinedY: 300, joinY: 900 }), 'JOINED');
  assert.equal(membershipFrom({ joinedY: 900, joinY: 300 }), 'NOT_JOINED');
});

test('chờ duyệt và chưa vào', () => {
  assert.equal(membershipFrom({ requested: true }), 'PENDING_APPROVAL');
  assert.equal(membershipFrom({ joinY: 300 }), 'NOT_JOINED');
});

test('trang tải chậm thì chờ, không báo bị kick', async () => {
  let n = 0;
  const slow = await waitForMembership(async () => (++n < 4 ? {} : { composer: true }), { sleep: async () => {} });
  assert.deepEqual(slow, { status: 'JOINED', canPost: true });
  const blank = await waitForMembership(async () => ({}), { sleep: async () => {} });
  assert.equal(blank.status, 'UNKNOWN');
});
