import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateUploadProgress,
  formatTransferRate,
  formatUploadEta,
} from './audioUpload';

test('calculateUploadProgress computes clamped percent, transfer rate, and ETA accurately', () => {
  const start = calculateUploadProgress(0, 100 * 1024 * 1024, 50);
  assert.equal(start.percent, 0);
  assert.equal(start.bytesPerSecond, 0);
  assert.equal(start.etaSeconds, null);

  const mid = calculateUploadProgress(50 * 1024 * 1024, 100 * 1024 * 1024, 5000);
  assert.equal(mid.percent, 50);
  assert.equal(Math.round(mid.bytesPerSecond / (1024 * 1024)), 10);
  assert.equal(mid.etaSeconds, 5);

  const over = calculateUploadProgress(120, 100, 1000);
  assert.equal(over.percent, 100);
  assert.equal(over.loadedBytes, 100);
  assert.equal(over.etaSeconds, null);
});

test('formatTransferRate and formatUploadEta format readable strings', () => {
  assert.equal(formatTransferRate(0), '');
  assert.equal(formatTransferRate(512 * 1024), '512 KB/s');
  assert.equal(formatTransferRate(12.4 * 1024 * 1024), '12.4 MB/s');

  assert.equal(formatUploadEta(null), '');
  assert.equal(formatUploadEta(0), '');
  assert.equal(formatUploadEta(8), '~8s left');
  assert.equal(formatUploadEta(75), '~1m 15s left');
});
