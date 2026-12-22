'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isVideoCoverFrameUrl,
  looksLikeVideoUrl,
  selectMediaUrlsForPostType,
  selectFreshGroupMediaUrls,
} = require('../facebook-group-media');

function coverUrl() {
  const efg = Buffer.from(JSON.stringify({ role: 'video_default_cover_frame' }))
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return `https://cdn.example.test/poster.webp?efg=${efg}`;
}

test('nhận diện cover frame của video từ metadata efg', () => {
  assert.equal(isVideoCoverFrameUrl(coverUrl()), true);
  assert.equal(isVideoCoverFrameUrl('https://cdn.example.test/photo.webp'), false);
});

test('nhận diện URL video CDN Meta không cần đuôi mp4', () => {
  assert.equal(looksLikeVideoUrl('https://instagram.example/o1/v/t16/f2/m84/asset'), true);
  assert.equal(looksLikeVideoUrl('https://cdn.example.test/photo.webp'), false);
});

test('bài gốc chỉ có video thì loại toàn bộ ảnh poster khi cào lại', () => {
  const video = 'https://instagram.example/o1/v/t16/f2/m84/video.mp4?token=fresh';
  const fresh = selectFreshGroupMediaUrls({
    videoUrl: video,
    mediaUrls: [video, 'https://cdn.example.test/unmarked-poster.webp', coverUrl()],
  }, ['https://instagram.example/o1/v/t16/f2/m84/expired.mp4']);

  assert.deepEqual(fresh, [video]);
});

test('bài hỗn hợp vẫn giữ ảnh thật nhưng bỏ cover frame và byte-range hỏng', () => {
  const video = 'https://cdn.example.test/video.mp4';
  const photo = 'https://cdn.example.test/photo.jpg';
  const fresh = selectFreshGroupMediaUrls({
    videoUrl: video,
    mediaUrls: [video, photo, coverUrl(), `${video}?bytestart=123`],
  }, ['https://cdn.example.test/old-video.mp4', 'https://cdn.example.test/old-photo.jpg']);

  assert.deepEqual(fresh, [video, photo]);
});

test('videoUrl tường minh được giữ dù CDN không có dấu hiệu trong URL', () => {
  const opaqueVideo = 'https://cdn.example.test/asset?id=video-token';
  const fresh = selectFreshGroupMediaUrls({
    videoUrl: opaqueVideo,
    mediaUrls: [opaqueVideo, 'https://cdn.example.test/poster.webp'],
  }, ['https://cdn.example.test/old.mp4']);

  assert.deepEqual(fresh, [opaqueVideo]);
});

test('bài VIDEO chỉ gửi MP4 và loại poster WEBP không có metadata efg', () => {
  const video = 'http://localhost:8081/uploads/cat-1.mp4';
  const poster = 'http://localhost:8081/uploads/cat-2.webp';

  assert.deepEqual(selectMediaUrlsForPostType([video, poster], 'VIDEO'), [video]);
});

test('bài ảnh thường vẫn giữ đủ album', () => {
  const photos = [
    'https://cdn.example.test/one.webp',
    'https://cdn.example.test/two.jpg',
  ];

  assert.deepEqual(selectMediaUrlsForPostType(photos, 'PHOTO'), photos);
});
