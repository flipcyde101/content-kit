import { VERSION } from './constants.js';
import { initSpec } from './spec.js';
import { buildFromSpec } from './build.js';
import { verifyVideo } from './verify.js';
import { defaultRunner } from './runner.js';

export const HELP_TEXT = `vhsbox v${VERSION} - Deterministic 15s launch video builder and MP4 verifier

Usage:
  vhsbox init [dir] [--name <tool>] [--force] [--json]
  vhsbox build [specPath] [--dry-run] [--json]
  vhsbox verify <mp4Path> [--duration <sec>] [--fps <n>] [--width <px>] [--height <px>] [--tolerance <sec>] [--json]
  vhsbox --help
  vhsbox --version

Commands:
  init     Scaffold a 15.000s (1280x720 @ 30fps) launch-video.json spec
  build    Normalize input clip or multi-beat timeline to H.264 MP4, poster, QA frames, and verify
  verify   Inspect MP4 with ffprobe + ISO-BMFF atom check + full ffmpeg decode (exit 0 pass, 2 violation)

Options:
  --name <tool>       Tool name used by "init" when scaffolding launch-video.json
  --force             Overwrite an existing launch-video.json during "init"
  --dry-run           Validate spec and print synthesized FFmpeg commands without executing
  --duration <sec>    Expected duration in seconds for "verify" (default: 15)
  --tolerance <sec>   Duration tolerance in seconds for "verify" (default: 0.1)
  --fps <n>           Expected framerate for "verify" (default: 30)
  --width <px>        Expected width for "verify" (default: 1280)
  --height <px>       Expected height for "verify" (default: 720)
  --json              Emit machine-readable JSON output
  -h, --help          Show this help text
  -v, --version       Show package version
`;

const VALUE_FLAGS = new Set(['--name', '--duration', '--tolerance', '--fps', '--width', '--height']);
const BOOL_FLAGS = new Set(['--json', '--dry-run', '--force', '--help', '-h', '--version', '-v']);

function parseCliArgs(argv) {
  const flags = {
    json: false,
    dryRun: false,
    force: false,
    help: false,
    version: false,
  };
  const positionals = [];

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--') && token.includes('=')) {
      const eqIdx = token.indexOf('=');
      const key = token.slice(0, eqIdx);
      const val = token.slice(eqIdx + 1);
      if (VALUE_FLAGS.has(key)) {
        flags[key.slice(2)] = val;
        continue;
      }
      if (BOOL_FLAGS.has(key)) {
        const boolVal = val !== 'false' && val !== '0';
        if (key === '--dry-run') flags.dryRun = boolVal;
        else if (key === '--json') flags.json = boolVal;
        else if (key === '--force') flags.force = boolVal;
        else if (key === '--help') flags.help = boolVal;
        else if (key === '--version') flags.version = boolVal;
        continue;
      }
      throw new Error(`Unknown option: ${key}`);
    }

    if (VALUE_FLAGS.has(token)) {
      if (i + 1 >= argv.length) {
        throw new Error(`Option ${token} requires a value`);
      }
      flags[token.slice(2)] = argv[i + 1];
      i += 1;
      continue;
    }

    if (BOOL_FLAGS.has(token)) {
      if (token === '--json') flags.json = true;
      else if (token === '--dry-run') flags.dryRun = true;
      else if (token === '--force') flags.force = true;
      else if (token === '--help' || token === '-h') flags.help = true;
      else if (token === '--version' || token === '-v') flags.version = true;
      continue;
    }

    if (token.startsWith('-')) {
      throw new Error(`Unknown option: ${token}`);
    }

    positionals.push(token);
  }

  return { flags, positionals };
}

function parseNumericFlag(raw, flagName) {
  if (raw === undefined) return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`Option --${flagName} must be a positive number`);
  }
  return num;
}

/**
 * Executes the vhsbox CLI and returns an integer exit code.
 */
export function runCli(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const runner = io.runner ?? defaultRunner;

  const writeOut = (msg) => stdout.write(`${msg}\n`);
  const writeErr = (msg) => stderr.write(`${msg}\n`);

  let parsed;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    writeErr(`Error: ${err.message}`);
    return 1;
  }

  const { flags, positionals } = parsed;

  if (flags.version) {
    writeOut(VERSION);
    return 0;
  }

  if (flags.help || positionals.length === 0 || positionals[0] === 'help') {
    writeOut(HELP_TEXT.trimEnd());
    return 0;
  }

  const command = positionals[0];

  if (command === 'init') {
    const targetDir = positionals[1] ?? '.';
    try {
      const result = initSpec(targetDir, {
        name: flags.name,
        force: flags.force,
      });
      if (flags.json) {
        writeOut(JSON.stringify(result, null, 2));
      } else {
        const totalDur = result.spec.beats
          .reduce((acc, b) => acc + b.durationSec, 0)
          .toFixed(3);
        writeOut(`Created ${result.specPath}`);
        writeOut(
          `Spec: "${result.spec.title}" (${result.spec.beats.length} beats, ${totalDur}s, ${result.spec.width}x${result.spec.height} @ ${result.spec.fps}fps)`
        );
      }
      return 0;
    } catch (err) {
      if (flags.json) {
        writeOut(JSON.stringify({ ok: false, error: err.message, code: err.code ?? 'INIT_ERROR' }, null, 2));
      } else {
        writeErr(`Error: ${err.message}`);
      }
      return 1;
    }
  }

  if (command === 'build') {
    const specTarget = positionals[1] ?? '.';
    let result;
    try {
      result = buildFromSpec(specTarget, {
        dryRun: flags.dryRun,
        runner,
      });
    } catch (err) {
      if (flags.json) {
        writeOut(JSON.stringify({ ok: false, exitCode: 2, errors: [err.message] }, null, 2));
      } else {
        writeErr(`Error: ${err.message}`);
      }
      return 2;
    }

    if (flags.json) {
      writeOut(JSON.stringify(result, null, 2));
      return result.exitCode;
    }

    if (!result.ok) {
      for (const errMsg of result.errors ?? []) {
        writeErr(`Build error: ${errMsg}`);
      }
      return result.exitCode;
    }

    if (result.dryRun) {
      const s = result.spec;
      writeOut(
        `[dry-run] Validated "${s.title}" (${s.mode}, ${s.durationSec.toFixed(3)}s, ${s.width}x${s.height} @ ${s.fps}fps)`
      );
      for (const step of result.plan.allSteps) {
        writeOut(`[${step.step}] ${step.commandLine}`);
      }
      return 0;
    }

    writeOut(`Built MP4: ${result.outputMp4}`);
    writeOut(`Extracted poster: ${result.outputPoster}`);
    writeOut(`Extracted QA frames: ${result.frames.length} PNG(s)`);
    writeOut('Verification: PASS (h264, yuv420p, +faststart, clean decode)');
    return 0;
  }

  if (command === 'verify') {
    const mp4Path = positionals[1];
    if (!mp4Path) {
      if (flags.json) {
        writeOut(JSON.stringify({ ok: false, exitCode: 1, violations: ['Missing <mp4Path> argument'] }, null, 2));
      } else {
        writeErr('Error: Missing <mp4Path> argument. Usage: vhsbox verify <mp4Path> [--json]');
      }
      return 1;
    }

    let verifyOptions;
    try {
      verifyOptions = {
        durationSec: parseNumericFlag(flags.duration, 'duration'),
        durationToleranceSec: parseNumericFlag(flags.tolerance, 'tolerance'),
        fps: parseNumericFlag(flags.fps, 'fps'),
        width: parseNumericFlag(flags.width, 'width'),
        height: parseNumericFlag(flags.height, 'height'),
        runner,
      };
    } catch (err) {
      if (flags.json) {
        writeOut(JSON.stringify({ ok: false, exitCode: 1, violations: [err.message] }, null, 2));
      } else {
        writeErr(`Error: ${err.message}`);
      }
      return 1;
    }

    const result = verifyVideo(mp4Path, verifyOptions);
    if (flags.json) {
      writeOut(JSON.stringify(result, null, 2));
      return result.exitCode;
    }

    if (result.ok) {
      const c = result.checks;
      writeOut(
        `PASS ${result.mp4Path} (${c.codec.actual}, ${c.pixFmt.actual}, ${c.dimensions.actual}, ${c.fps.actual}fps, ${c.duration.actualSec.toFixed(3)}s, +faststart, clean decode)`
      );
      return 0;
    }

    writeErr(`FAIL ${result.mp4Path}`);
    for (const v of result.violations) {
      writeErr(`  - ${v}`);
    }
    return result.exitCode;
  }

  if (flags.json) {
    writeOut(JSON.stringify({ ok: false, exitCode: 1, error: `Unknown command: ${command}` }, null, 2));
  } else {
    writeErr(`Error: Unknown command "${command}". Run "vhsbox --help" for usage.`);
  }
  return 1;
}
