import { spawnSync } from 'node:child_process';

/**
 * Default synchronous process runner for ffmpeg and ffprobe commands.
 */
export function defaultRunner(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
    cwd: options.cwd,
  });

  return {
    status: res.status ?? (res.error ? 127 : 1),
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    error: res.error ?? null,
  };
}

/**
 * Checks whether both ffmpeg and ffprobe are reachable via the runner.
 */
export function isFfmpegAvailable(runner = defaultRunner) {
  const ff = runner('ffmpeg', ['-version']);
  if (ff.status !== 0) return false;
  const fp = runner('ffprobe', ['-version']);
  return fp.status === 0;
}

/**
 * Formats a command and argument array into a deterministic readable CLI string.
 */
export function formatCommand(cmd, args) {
  const quoteArg = (arg) => {
    const str = String(arg);
    if (str.length === 0) return '""';
    if (/^[A-Za-z0-9_./:\\+-]+$/.test(str)) return str;
    return `"${str.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  };
  return [cmd, ...args.map(quoteArg)].join(' ');
}
