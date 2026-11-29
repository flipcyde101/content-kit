import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  initSpec,
  validateAndNormalizeSpec,
  buildFromSpec,
} from '../src/index.js';
import { makeTempDir, createMockMediaRunner } from './helpers.js';

test('initSpec scaffolds valid 15.000s 1280x720 30fps launch-video.json and respects --force', () => {
  const dir = makeTempDir('vhsbox-init-');
  try {
    const res = initSpec(dir, { name: 'rocket-cli' });
    assert.equal(res.ok, true);
    assert.equal(fs.existsSync(res.specPath), true);
    assert.match(res.spec.title, /rocket-cli/);
    assert.equal(res.spec.durationSec, 15);
    assert.equal(res.spec.fps, 30);
    assert.equal(res.spec.width, 1280);
    assert.equal(res.spec.height, 720);
    assert.ok(res.spec.beats.length >= 3 && res.spec.beats.length <= 5);

    const beatSum = res.spec.beats.reduce((sum, b) => sum + b.durationSec, 0);
    assert.equal(beatSum, 15);

    const check = validateAndNormalizeSpec(res.spec, { baseDir: dir });
    assert.equal(check.valid, true);
    assert.equal(check.normalized.qaFrames.length, res.spec.beats.length);

    assert.throws(() => initSpec(dir, { name: 'other' }), /already exists/);
    const forced = initSpec(dir, { name: 'other-cli', force: true });
    assert.match(forced.spec.title, /other-cli/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('buildFromSpec --dry-run synthesizes deterministic FFmpeg filtergraph for mixed beats/slides', () => {
  const dir = makeTempDir('vhsbox-dry-beats-');
  try {
    const specPath = path.join(dir, 'launch-video.json');
    const spec = {
      title: 'Mixed Timeline Demo: v1',
      durationSec: 15,
      fps: 30,
      width: 1280,
      height: 720,
      posterTimeSec: 3.25,
      outputMp4: 'dist/launch.mp4',
      outputPoster: 'dist/poster.png',
      slides: [
        { id: 'intro', type: 'text', durationSec: 3.0, headline: 'Fast: 100% deterministic' },
        { id: 'shot', type: 'image', src: 'assets/screen.png', durationSec: 4.5, caption: 'Clean UI' },
        { id: 'clip', type: 'video', src: 'assets/demo.mp4', trimStartSec: 1.5, durationSec: 7.5 },
      ],
    };
    fs.writeFileSync(specPath, JSON.stringify(spec, null, 2));

    const res = buildFromSpec(specPath, { dryRun: true });
    assert.equal(res.ok, true);
    assert.equal(res.exitCode, 0);
    assert.equal(res.dryRun, true);

    const encodeArgs = res.plan.encodeStep.args;
    assert.ok(encodeArgs.includes('-filter_complex'));
    const fc = encodeArgs[encodeArgs.indexOf('-filter_complex') + 1];
    assert.match(fc, /scale=1280:720:force_original_aspect_ratio=decrease/);
    assert.match(fc, /pad=1280:720:\(ow-iw\)\/2:\(oh-ih\)\/2/);
    assert.match(fc, /concat=n=3:v=1:a=0,format=yuv420p\[vout\]/);

    assert.equal(encodeArgs[encodeArgs.lastIndexOf('-t') + 1], '15.000');
    assert.equal(encodeArgs[encodeArgs.lastIndexOf('-r') + 1], '30');
    assert.equal(encodeArgs[encodeArgs.indexOf('-c:v') + 1], 'libx264');
    assert.equal(encodeArgs[encodeArgs.indexOf('-pix_fmt') + 1], 'yuv420p');
    assert.equal(encodeArgs[encodeArgs.indexOf('-movflags') + 1], '+faststart');

    assert.equal(res.plan.posterStep.args[res.plan.posterStep.args.indexOf('-ss') + 1], '3.250');
    assert.equal(res.plan.frameSteps.length, 3);
    assert.match(res.plan.frameSteps[0].output, /beat-01\.png$/);
    assert.match(res.plan.frameSteps[1].output, /beat-02\.png$/);
    assert.match(res.plan.frameSteps[2].output, /beat-03\.png$/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('buildFromSpec --dry-run synthesizes normalization args for single inputVideo', () => {
  const dir = makeTempDir('vhsbox-dry-input-');
  try {
    const specPath = path.join(dir, 'launch-video.json');
    fs.writeFileSync(
      specPath,
      JSON.stringify({
        title: 'Raw Clip Normalize',
        durationSec: 15,
        fps: 30,
        width: 1280,
        height: 720,
        posterTimeSec: 2,
        inputVideo: 'raw-recording.mp4',
        outputMp4: 'launch.mp4',
        outputPoster: 'poster.png',
      })
    );

    const res = buildFromSpec(specPath, { dryRun: true });
    assert.equal(res.ok, true);
    const args = res.plan.encodeStep.args;
    const vf = args[args.indexOf('-vf') + 1];
    assert.match(vf, /scale=1280:720:force_original_aspect_ratio=decrease/);
    assert.match(vf, /pad=1280:720:\(ow-iw\)\/2:\(oh-ih\)\/2/);
    assert.match(vf, /tpad=stop_mode=clone:stop_duration=15\.000/);
    assert.match(vf, /trim=duration=15\.000/);
    assert.equal(res.plan.frameSteps.length, 4);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('validateAndNormalizeSpec rejects mismatched beat totals and invalid dimensions', () => {
  const bad = validateAndNormalizeSpec({
    title: 'Bad Spec',
    durationSec: 15,
    width: 1281,
    height: 720,
    posterTimeSec: 16,
    beats: [{ type: 'text', durationSec: 10, headline: 'Too short' }],
  });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.some((e) => e.includes('width')));
  assert.ok(bad.errors.some((e) => e.includes('posterTimeSec')));
  assert.ok(bad.errors.some((e) => e.includes('Sum of beat durations')));
});

test('buildFromSpec executes encode, poster, QA frames, and auto-verify via injected runner', () => {
  const dir = makeTempDir('vhsbox-live-mock-');
  try {
    initSpec(dir, { name: 'mocktool' });
    const runner = createMockMediaRunner();
    const res = buildFromSpec(dir, { dryRun: false, runner });

    assert.equal(res.ok, true);
    assert.equal(res.exitCode, 0);
    assert.equal(fs.existsSync(res.outputMp4), true);
    assert.equal(fs.existsSync(res.outputPoster), true);
    assert.equal(res.frames.length, 4);
    for (const framePath of res.frames) {
      assert.equal(fs.existsSync(framePath), true);
    }
    assert.equal(res.verification.ok, true);

    // Ensure post-build verify failure propagates exit code 2
    const badRunner = createMockMediaRunner({ pix_fmt: 'yuv444p' });
    const failedRes = buildFromSpec(dir, { dryRun: false, runner: badRunner });
    assert.equal(failedRes.ok, false);
    assert.equal(failedRes.exitCode, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
