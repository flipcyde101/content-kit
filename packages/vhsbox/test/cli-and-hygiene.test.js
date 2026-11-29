import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCli, VERSION } from '../src/index.js';
import { makeTempDir, writeSyntheticMp4Boxes, createMockMediaRunner } from './helpers.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN_PATH = path.join(REPO_ROOT, 'bin', 'vhsbox.js');

function captureCli(argv, runner) {
  let out = '';
  let err = '';
  const code = runCli(argv, {
    stdout: { write: (s) => { out += s; } },
    stderr: { write: (s) => { err += s; } },
    runner,
  });
  return { code, out, err };
}

test('CLI --help and --version exit 0 with expected output', () => {
  const helpRes = spawnSync(process.execPath, [BIN_PATH, '--help'], { encoding: 'utf8' });
  assert.equal(helpRes.status, 0);
  assert.match(helpRes.stdout, /vhsbox init/);
  assert.match(helpRes.stdout, /vhsbox build/);
  assert.match(helpRes.stdout, /vhsbox verify/);

  const verRes = spawnSync(process.execPath, [BIN_PATH, '--version'], { encoding: 'utf8' });
  assert.equal(verRes.status, 0);
  assert.equal(verRes.stdout.trim(), VERSION);
});

test('CLI --json works for init, build --dry-run, and verify pass/fail', () => {
  const dir = makeTempDir('vhsbox-cli-json-');
  try {
    const initOut = captureCli(['init', dir, '--name', 'supercli', '--json']);
    assert.equal(initOut.code, 0);
    const initJson = JSON.parse(initOut.out);
    assert.equal(initJson.ok, true);
    assert.equal(initJson.spec.durationSec, 15);

    const dryOut = captureCli(['build', dir, '--dry-run', '--json']);
    assert.equal(dryOut.code, 0);
    const dryJson = JSON.parse(dryOut.out);
    assert.equal(dryJson.ok, true);
    assert.equal(dryJson.dryRun, true);
    assert.equal(dryJson.plan.frameSteps.length, 4);

    const mp4 = writeSyntheticMp4Boxes(path.join(dir, 'clip.mp4'), { faststart: true });
    const passVerify = captureCli(['verify', mp4, '--json'], createMockMediaRunner());
    assert.equal(passVerify.code, 0);
    assert.equal(JSON.parse(passVerify.out).ok, true);

    const failVerify = captureCli(
      ['verify', mp4, '--json'],
      createMockMediaRunner({ codec_name: 'vp9' })
    );
    assert.equal(failVerify.code, 2);
    const failJson = JSON.parse(failVerify.out);
    assert.equal(failJson.ok, false);
    assert.equal(failJson.exitCode, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('repository contains zero U+2014 em dashes across all files', () => {
  const walk = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...walk(full));
      } else {
        files.push(full);
      }
    }
    return files;
  };

  const allFiles = walk(REPO_ROOT);
  assert.ok(allFiles.length >= 10);
  for (const filePath of allFiles) {
    const content = fs.readFileSync(filePath, 'utf8');
    assert.equal(
      content.includes('\u2014'),
      false,
      `Found forbidden U+2014 em dash in ${path.relative(REPO_ROOT, filePath)}`
    );
  }
});
