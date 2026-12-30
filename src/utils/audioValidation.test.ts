import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_AUDIO_DURATION_SECONDS,
  MAX_AUDIO_SIZE_BYTES,
  detectSupportedFormat,
  formatAudioDuration,
  formatFileSize,
  hasKnownAudioHeader,
  validateAudioDuration,
  validateAudioFileCount,
  validateAudioFileMeta,
} from './audioValidation';

test('detectSupportedFormat accepts all 6 supported audio formats by extension', () => {
  assert.equal(detectSupportedFormat('track.mp3', '')?.id, 'mp3');
  assert.equal(detectSupportedFormat('TRACK.WAV', 'audio/wav')?.id, 'wav');
  assert.equal(detectSupportedFormat('loop.ogg', 'application/ogg')?.id, 'ogg');
  assert.equal(detectSupportedFormat('master.aiff', '')?.id, 'aiff');
  assert.equal(detectSupportedFormat('master.aif', 'audio/x-aiff')?.id, 'aiff');
  assert.equal(detectSupportedFormat('voice.m4a', 'audio/mp4')?.id, 'm4a');
  assert.equal(detectSupportedFormat('clip.aac', 'audio/aac')?.id, 'aac');
});

test('detectSupportedFormat accepts extensionless files with supported MIME types', () => {
  assert.equal(detectSupportedFormat('recording', 'audio/mpeg')?.id, 'mp3');
  assert.equal(detectSupportedFormat('recording', 'audio/x-wav; charset=binary')?.id, 'wav');
  assert.equal(detectSupportedFormat('recording', 'audio/ogg')?.id, 'ogg');
  assert.equal(detectSupportedFormat('recording', 'audio/aiff')?.id, 'aiff');
  assert.equal(detectSupportedFormat('recording', 'audio/m4a')?.id, 'm4a');
  assert.equal(detectSupportedFormat('recording', 'audio/aacp')?.id, 'aac');
});

test('detectSupportedFormat rejects unsupported extensions even with audio/* MIME type', () => {
  assert.equal(detectSupportedFormat('lossless.flac', 'audio/flac'), null);
  assert.equal(detectSupportedFormat('capture.webm', 'audio/webm'), null);
  assert.equal(detectSupportedFormat('notes.txt', 'text/plain'), null);
  assert.equal(detectSupportedFormat('song.wma', 'audio/x-ms-wma'), null);
  assert.equal(detectSupportedFormat('score.mid', 'audio/midi'), null);
  assert.equal(detectSupportedFormat('noext', 'audio/flac'), null);
});

test('validateAudioFileCount enforces single file upload', () => {
  assert.equal(validateAudioFileCount(0), null);
  assert.equal(validateAudioFileCount(1), null);
  const err = validateAudioFileCount(3);
  assert.ok(err);
  assert.equal(err.code, 'multiple-files');
  assert.match(err.message, /3 files/);
});

test('validateAudioFileMeta rejects unsupported formats, empty files, and >40 MB files', () => {
  const valid = validateAudioFileMeta({
    name: 'demo.mp3',
    size: MAX_AUDIO_SIZE_BYTES,
    type: 'audio/mpeg',
  });
  assert.equal(valid.ok, true);

  const badExt = validateAudioFileMeta({
    name: 'album.flac',
    size: 1024 * 1024,
    type: 'audio/flac',
  });
  assert.equal(badExt.ok, false);
  if (!badExt.ok) {
    assert.equal(badExt.error.code, 'unsupported-format');
    assert.match(badExt.error.hint, /MP3, WAV, OGG, AIFF/);
  }

  const empty = validateAudioFileMeta({
    name: 'empty.wav',
    size: 0,
    type: 'audio/wav',
  });
  assert.equal(empty.ok, false);
  if (!empty.ok) {
    assert.equal(empty.error.code, 'empty-file');
  }

  const tooBig = validateAudioFileMeta({
    name: 'huge.wav',
    size: MAX_AUDIO_SIZE_BYTES + 1,
    type: 'audio/wav',
  });
  assert.equal(tooBig.ok, false);
  if (!tooBig.ok) {
    assert.equal(tooBig.error.code, 'file-too-large');
    assert.match(tooBig.error.title, /40 MB/);
    assert.match(tooBig.error.message, /40\.0 MB/);
  }
});

test('validateAudioDuration enforces 4-minute (240s) maximum limit', () => {
  assert.equal(validateAudioDuration('ok.wav', 120).ok, true);
  assert.equal(validateAudioDuration('exact-four.wav', MAX_AUDIO_DURATION_SECONDS).ok, true);

  const slightlyOver = validateAudioDuration('over.wav', MAX_AUDIO_DURATION_SECONDS + 0.5);
  assert.equal(slightlyOver.ok, false);
  if (!slightlyOver.ok) {
    assert.equal(slightlyOver.error.code, 'duration-too-long');
    assert.match(slightlyOver.error.title, /4-minute/i);
    assert.match(slightlyOver.error.message, /4:00/);
  }

  const tooLong = validateAudioDuration('long.mp3', 255);
  assert.equal(tooLong.ok, false);
  if (!tooLong.ok) {
    assert.equal(tooLong.error.code, 'duration-too-long');
    assert.match(tooLong.error.message, /4:15/);
    assert.match(tooLong.error.message, /255s/);
  }

  const badDuration = validateAudioDuration('bad.mp3', Number.NaN);
  assert.equal(badDuration.ok, false);
  if (!badDuration.ok) {
    assert.equal(badDuration.error.code, 'unreadable-audio');
  }
});

test('hasKnownAudioHeader recognizes valid audio container signatures and rejects plain text', () => {
  const enc = (str: string) => Uint8Array.from(str.split('').map((c) => c.charCodeAt(0)));

  assert.equal(hasKnownAudioHeader(enc('ID3\x04\x00\x00\x00\x00\x00\x00\x00\x00')), true);
  assert.equal(hasKnownAudioHeader(new Uint8Array([0xff, 0xfb, 0x90, 0x00])), true);
  assert.equal(hasKnownAudioHeader(enc('RIFF\x24\x00\x00\x00WAVE')), true);
  assert.equal(hasKnownAudioHeader(enc('OggS\x00\x02\x00\x00')), true);
  assert.equal(hasKnownAudioHeader(enc('FORM\x00\x00\x00\x10AIFF')), true);
  assert.equal(hasKnownAudioHeader(enc('\x00\x00\x00\x20ftypM4A ')), true);
  assert.equal(hasKnownAudioHeader(new Uint8Array([0xff, 0xf1, 0x50, 0x80])), true);
  assert.equal(hasKnownAudioHeader(enc('not an audio file')), false);
  assert.equal(hasKnownAudioHeader(enc('%PDF-1.7')), false);
});

test('formatting helpers display clean human-readable values', () => {
  assert.equal(formatFileSize(0), '0 B');
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2 KB');
  assert.equal(formatFileSize(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatAudioDuration(0), '0:00');
  assert.equal(formatAudioDuration(65.4), '1:05');
  assert.equal(formatAudioDuration(240), '4:00');
});
