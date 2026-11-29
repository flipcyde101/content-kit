import fs from 'node:fs';
import path from 'node:path';
import { CANONICAL_VIDEO } from './constants.js';
import { defaultRunner } from './runner.js';

const KNOWN_ROOT_ATOMS = new Set([
  'ftyp',
  'styp',
  'moov',
  'mdat',
  'free',
  'skip',
  'wide',
  'pdin',
  'uuid',
  'meta',
]);

/**
 * Parses ffprobe rational framerate strings like "30/1" or "30000/1001".
 */
export function parseFrameRate(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 0 ? value : null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.includes('/')) {
    const [numStr, denStr] = trimmed.split('/');
    const num = Number(numStr);
    const den = Number(denStr);
    if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0 || num <= 0) {
      return null;
    }
    return num / den;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Reads top-level ISO-BMFF (MP4) box headers to confirm +faststart (moov before mdat).
 */
export function inspectMp4Faststart(filePath) {
  let fd;
  try {
    const stat = fs.statSync(filePath);
    const fileSize = stat.size;
    if (fileSize < 16) {
      return {
        validMp4Boxes: false,
        faststart: false,
        atoms: [],
        moovOffset: null,
        mdatOffset: null,
        reason: 'File is smaller than minimum MP4 header size (16 bytes)',
      };
    }

    fd = fs.openSync(filePath, 'r');
    const headerBuf = Buffer.alloc(16);
    const atoms = [];
    let offset = 0;

    while (offset + 8 <= fileSize && atoms.length < 256) {
      const bytesRead = fs.readSync(fd, headerBuf, 0, Math.min(16, fileSize - offset), offset);
      if (bytesRead < 8) break;

      const size32 = headerBuf.readUInt32BE(0);
      const type = headerBuf.subarray(4, 8).toString('ascii');

      if (!/^[\x20-\x7E]{4}$/.test(type)) {
        if (offset === 0) {
          return {
            validMp4Boxes: false,
            faststart: false,
            atoms: [],
            moovOffset: null,
            mdatOffset: null,
            reason: 'File does not start with a valid ISO-BMFF box header',
          };
        }
        break;
      }

      if (offset === 0 && !KNOWN_ROOT_ATOMS.has(type)) {
        return {
          validMp4Boxes: false,
          faststart: false,
          atoms: [],
          moovOffset: null,
          mdatOffset: null,
          reason: `Unexpected first MP4 atom "${type}"`,
        };
      }

      let boxSize = size32;
      if (size32 === 1) {
        if (bytesRead < 16) break;
        boxSize = Number(headerBuf.readBigUInt64BE(8));
        if (!Number.isSafeInteger(boxSize) || boxSize < 16) break;
      } else if (size32 === 0) {
        boxSize = fileSize - offset;
      } else if (size32 < 8) {
        break;
      }

      atoms.push({ type, offset, size: boxSize });
      offset += boxSize;
    }

    const moovAtom = atoms.find((a) => a.type === 'moov') ?? null;
    const mdatAtom = atoms.find((a) => a.type === 'mdat') ?? null;

    if (!moovAtom) {
      return {
        validMp4Boxes: atoms.length > 0,
        faststart: false,
        atoms: atoms.map((a) => a.type),
        moovOffset: null,
        mdatOffset: mdatAtom ? mdatAtom.offset : null,
        reason: 'Missing "moov" atom in MP4 container',
      };
    }

    const isFaststart = !mdatAtom || moovAtom.offset < mdatAtom.offset;
    return {
      validMp4Boxes: true,
      faststart: isFaststart,
      atoms: atoms.map((a) => a.type),
      moovOffset: moovAtom.offset,
      mdatOffset: mdatAtom ? mdatAtom.offset : null,
      reason: isFaststart
        ? null
        : `"moov" atom (offset ${moovAtom.offset}) appears after "mdat" atom (offset ${mdatAtom.offset}); encode with -movflags +faststart`,
    };
  } catch (err) {
    return {
      validMp4Boxes: false,
      faststart: false,
      atoms: [],
      moovOffset: null,
      mdatOffset: null,
      reason: `Failed to read MP4 atoms: ${err.message}`,
    };
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
}

/**
 * Verifies an MP4 file against launch-video canonical specification using ffprobe, MP4 atom inspection, and ffmpeg full decode.
 */
export function verifyVideo(mp4Path, options = {}) {
  const runner = options.runner ?? defaultRunner;
  const expectedCodec = options.codecName ?? CANONICAL_VIDEO.codecName;
  const expectedPixFmt = options.pixFmt ?? CANONICAL_VIDEO.pixFmt;
  const expectedWidth = options.width ?? CANONICAL_VIDEO.width;
  const expectedHeight = options.height ?? CANONICAL_VIDEO.height;
  const expectedFps = options.fps ?? CANONICAL_VIDEO.fps;
  const expectedDurationSec = options.durationSec ?? CANONICAL_VIDEO.durationSec;
  const durationToleranceSec = options.durationToleranceSec ?? CANONICAL_VIDEO.durationToleranceSec;
  const fpsTolerance = options.fpsTolerance ?? CANONICAL_VIDEO.fpsTolerance;

  const resolvedPath = path.resolve(mp4Path);
  const violations = [];

  if (!fs.existsSync(resolvedPath)) {
    return {
      ok: false,
      exitCode: 2,
      mp4Path: resolvedPath,
      checks: null,
      violations: [`File not found: ${resolvedPath}`],
    };
  }

  const stat = fs.statSync(resolvedPath);
  if (!stat.isFile() || stat.size === 0) {
    return {
      ok: false,
      exitCode: 2,
      mp4Path: resolvedPath,
      checks: null,
      violations: [`File is empty or not a regular file: ${resolvedPath}`],
    };
  }

  const probeRes = runner('ffprobe', [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    resolvedPath,
  ]);

  if (probeRes.status !== 0) {
    const detail = probeRes.error
      ? probeRes.error.message
      : (probeRes.stderr || 'non-zero exit code').trim();
    return {
      ok: false,
      exitCode: 2,
      mp4Path: resolvedPath,
      checks: null,
      violations: [`ffprobe inspection failed: ${detail}`],
    };
  }

  let probeData;
  try {
    probeData = JSON.parse(probeRes.stdout);
  } catch (err) {
    return {
      ok: false,
      exitCode: 2,
      mp4Path: resolvedPath,
      checks: null,
      violations: [`ffprobe returned invalid JSON: ${err.message}`],
    };
  }

  const streams = Array.isArray(probeData?.streams) ? probeData.streams : [];
  const format = probeData?.format ?? {};
  const videoStream = streams.find((s) => s.codec_type === 'video') ?? null;

  if (!videoStream) {
    return {
      ok: false,
      exitCode: 2,
      mp4Path: resolvedPath,
      checks: null,
      violations: ['No video stream found in container'],
    };
  }

  const actualCodec = videoStream.codec_name ?? null;
  const codecOk = actualCodec === expectedCodec;
  if (!codecOk) {
    violations.push(`Expected codec_name "${expectedCodec}", got "${actualCodec}"`);
  }

  const actualPixFmt = videoStream.pix_fmt ?? null;
  const pixFmtOk = actualPixFmt === expectedPixFmt;
  if (!pixFmtOk) {
    violations.push(`Expected pix_fmt "${expectedPixFmt}", got "${actualPixFmt}"`);
  }

  const actualWidth = Number(videoStream.width);
  const actualHeight = Number(videoStream.height);
  const dimensionsOk = actualWidth === expectedWidth && actualHeight === expectedHeight;
  if (!dimensionsOk) {
    violations.push(
      `Expected resolution ${expectedWidth}x${expectedHeight}, got ${actualWidth}x${actualHeight}`
    );
  }

  const rFps = parseFrameRate(videoStream.r_frame_rate);
  const avgFps = parseFrameRate(videoStream.avg_frame_rate);
  const actualFps = avgFps ?? rFps;
  const fpsOk =
    actualFps !== null &&
    Math.abs(actualFps - expectedFps) <= fpsTolerance &&
    (rFps === null || Math.abs(rFps - expectedFps) <= fpsTolerance);
  if (!fpsOk) {
    const reported = actualFps !== null ? actualFps.toFixed(3) : 'unknown';
    violations.push(`Expected ${expectedFps} fps, got ${reported} fps`);
  }

  const rawDuration = format.duration ?? videoStream.duration;
  const actualDurationSec = rawDuration !== undefined ? Number(rawDuration) : NaN;
  const durationOk =
    Number.isFinite(actualDurationSec) &&
    Math.abs(actualDurationSec - expectedDurationSec) <= durationToleranceSec;
  if (!durationOk) {
    const reportedDur = Number.isFinite(actualDurationSec)
      ? `${actualDurationSec.toFixed(3)}s`
      : 'unknown';
    violations.push(
      `Expected duration ${expectedDurationSec.toFixed(3)}s (+/-${durationToleranceSec}s), got ${reportedDur}`
    );
  }

  const atomReport = inspectMp4Faststart(resolvedPath);
  const faststartOk = atomReport.faststart;
  if (!faststartOk) {
    violations.push(`Faststart check failed: ${atomReport.reason}`);
  }

  const decodeRes = runner('ffmpeg', ['-v', 'error', '-i', resolvedPath, '-f', 'null', '-']);
  const decodeStderr = (decodeRes.stderr ?? '').trim();
  const decodeOk = decodeRes.status === 0 && decodeStderr.length === 0;
  if (!decodeOk) {
    const errMsg = decodeRes.error
      ? decodeRes.error.message
      : decodeStderr || `ffmpeg exited with status ${decodeRes.status}`;
    violations.push(`Full decode check failed: ${errMsg}`);
  }

  const ok = violations.length === 0;
  return {
    ok,
    exitCode: ok ? 0 : 2,
    mp4Path: resolvedPath,
    checks: {
      codec: { ok: codecOk, expected: expectedCodec, actual: actualCodec },
      pixFmt: { ok: pixFmtOk, expected: expectedPixFmt, actual: actualPixFmt },
      dimensions: {
        ok: dimensionsOk,
        expected: `${expectedWidth}x${expectedHeight}`,
        actual: `${actualWidth}x${actualHeight}`,
      },
      fps: {
        ok: fpsOk,
        expected: expectedFps,
        actual: actualFps !== null ? Number(actualFps.toFixed(3)) : null,
      },
      duration: {
        ok: durationOk,
        expectedSec: expectedDurationSec,
        toleranceSec: durationToleranceSec,
        actualSec: Number.isFinite(actualDurationSec) ? Number(actualDurationSec.toFixed(3)) : null,
      },
      faststart: {
        ok: faststartOk,
        atoms: atomReport.atoms,
        moovOffset: atomReport.moovOffset,
        mdatOffset: atomReport.mdatOffset,
      },
      decode: {
        ok: decodeOk,
      },
    },
    violations,
  };
}
