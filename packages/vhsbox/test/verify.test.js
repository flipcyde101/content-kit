import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { verifyVideo, isFfmpegAvailable, buildFromSpec, defaultRunner } from '../src/index.js';
import { makeTempDir, writeSyntheticMp4Boxes, createMockMediaRunner } from './helpers.js';

test('verifyVideo passes compliant h264 yuv420p 1280x720 30fps 15.000s +faststart MP4', () => {
  const dir = makeTempDir('vhsbox-verify-pass-');
  try {
    const mp4 = writeSyntheticMp4Boxes(path.join(dir, 'launch.mp4'), { faststart: true });
    const runner = createMockMediaRunner();
    const res = verifyVideo(mp4, { runner });

    assert.equal(res.ok, true);
    assert.equal(res.exitCode, 0);
    assert.deepEqual(res.violations, []);
    assert.equal(res.checks.codec.ok, true);
    assert.equal(res.checks.pixFmt.ok, true);
    assert.equal(res.checks.dimensions.ok, true);
    assert.equal(res.checks.fps.ok, true);
    assert.equal(res.checks.duration.ok, true);
    assert.equal(res.checks.faststart.ok, true);
    assert.equal(res.checks.decode.ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('verifyVideo returns exitCode 2 on codec, pix_fmt, resolution, fps, duration, faststart, and decode violations', () => {
  const dir = makeTempDir('vhsbox-verify-fail-');
  try {
    const mp4Fast = writeSyntheticMp4Boxes(path.join(dir, 'fast.mp4'), { faststart: true });
    const mp4Slow = writeSyntheticMp4Boxes(path.join(dir, 'slow.mp4'), { faststart: false });

    // 1. Wrong codec
    const rCodec = verifyVideo(mp4Fast, { runner: createMockMediaRunner({ codec_name: 'hevc' }) });
    assert.equal(rCodec.ok, false);
    assert.equal(rCodec.exitCode, 2);
    assert.ok(rCodec.violations.some((v) => v.includes('codec_name')));

    // 2. Wrong pix_fmt
    const rPix = verifyVideo(mp4Fast, { runner: createMockMediaRunner({ pix_fmt: 'yuv422p' }) });
    assert.equal(rPix.exitCode, 2);
    assert.ok(rPix.violations.some((v) => v.includes('pix_fmt')));

    // 3. Wrong resolution
    const rDim = verifyVideo(mp4Fast, { runner: createMockMediaRunner({ width: 1920, height: 1080 }) });
    assert.equal(rDim.exitCode, 2);
    assert.ok(rDim.violations.some((v) => v.includes('1280x720')));

    // 4. Wrong framerate (24fps and VFR mismatch)
    const rFps = verifyVideo(mp4Fast, { runner: createMockMediaRunner({ avg_frame_rate: '24/1', r_frame_rate: '24/1' }) });
    assert.equal(rFps.exitCode, 2);
    assert.ok(rFps.violations.some((v) => v.includes('fps')));

    const rVfr = verifyVideo(mp4Fast, { runner: createMockMediaRunner({ avg_frame_rate: '18/1', r_frame_rate: '30/1' }) });
    assert.equal(rVfr.exitCode, 2);
    assert.ok(rVfr.violations.some((v) => v.includes('fps')));

    // 5. Wrong duration
    const rDur = verifyVideo(mp4Fast, { runner: createMockMediaRunner({ duration: '12.400000' }) });
    assert.equal(rDur.exitCode, 2);
    assert.ok(rDur.violations.some((v) => v.includes('duration')));

    // 6. Missing +faststart (mdat before moov)
    const rFast = verifyVideo(mp4Slow, { runner: createMockMediaRunner() });
    assert.equal(rFast.exitCode, 2);
    assert.ok(rFast.violations.some((v) => v.includes('Faststart')));

    // 7. Decode error on stderr
    const rDecode = verifyVideo(mp4Fast, {
      runner: createMockMediaRunner({ decodeStderr: '[h264] corrupted macroblock' }),
    });
    assert.equal(rDecode.exitCode, 2);
    assert.ok(rDecode.violations.some((v) => v.includes('decode')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real ffmpeg synthetic 15s clip build and verify when ffmpeg is on PATH', (t) => {
  if (!isFfmpegAvailable(defaultRunner)) {
    assert.equal(
      isFfmpegAvailable(() => ({ status: 127, stdout: '', stderr: '', error: null })),
      false
    );
    t.diagnostic('ffmpeg/ffprobe not on PATH; verified offline availability guard');
    return;
  }

  const dir = makeTempDir('vhsbox-real-ffmpeg-');
  try {
    const rawClip = path.join(dir, 'raw.mp4');
    const gen = defaultRunner('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x1e293b:s=640x360:r=24:d=6',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      rawClip,
    ]);
    assert.equal(gen.status, 0, `Synthetic raw clip generation failed: ${gen.stderr}`);

    const specPath = path.join(dir, 'launch-video.json');
    fs.writeFileSync(
      specPath,
      JSON.stringify({
        title: 'Real FFmpeg Synthetic Test',
        durationSec: 15,
        fps: 30,
        width: 1280,
        height: 720,
        posterTimeSec: 2.5,
        inputVideo: 'raw.mp4',
        outputMp4: 'launch.mp4',
        outputPoster: 'poster.png',
      })
    );

    const buildRes = buildFromSpec(specPath);
    assert.equal(buildRes.ok, true, `Build failed: ${(buildRes.errors ?? []).join('; ')}`);
    assert.equal(buildRes.exitCode, 0);
    assert.equal(fs.existsSync(buildRes.outputMp4), true);
    assert.equal(fs.existsSync(buildRes.outputPoster), true);
    assert.equal(buildRes.frames.length, 4);

    const verifyRes = verifyVideo(buildRes.outputMp4);
    assert.equal(verifyRes.ok, true);
    assert.equal(verifyRes.exitCode, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
