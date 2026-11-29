import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function makeTempDir(prefix = 'vhsbox-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeBox(type, payloadSize = 8) {
  const total = 8 + payloadSize;
  const buf = Buffer.alloc(total);
  buf.writeUInt32BE(total, 0);
  buf.write(type, 4, 4, 'ascii');
  return buf;
}

/**
 * Builds a minimal valid ISO-BMFF (MP4) top-level box layout for testing +faststart detection.
 */
export function writeSyntheticMp4Boxes(filePath, { faststart = true } = {}) {
  const ftyp = makeBox('ftyp', 12);
  const moov = makeBox('moov', 16);
  const mdat = makeBox('mdat', 32);
  const combined = faststart
    ? Buffer.concat([ftyp, moov, mdat])
    : Buffer.concat([ftyp, mdat, moov]);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, combined);
  return filePath;
}

/**
 * Creates a mock ffprobe/ffmpeg runner with customizable stream/format/decode responses.
 */
export function createMockMediaRunner(overrides = {}) {
  const calls = [];
  const probePayload = {
    streams: [
      {
        codec_type: 'video',
        codec_name: overrides.codec_name ?? 'h264',
        pix_fmt: overrides.pix_fmt ?? 'yuv420p',
        width: overrides.width ?? 1280,
        height: overrides.height ?? 720,
        r_frame_rate: overrides.r_frame_rate ?? '30/1',
        avg_frame_rate: overrides.avg_frame_rate ?? '30/1',
        duration: overrides.streamDuration ?? '15.000000',
      },
    ],
    format: {
      format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
      duration: overrides.duration ?? '15.000000',
    },
  };

  const runner = (cmd, args) => {
    calls.push({ cmd, args });

    if (cmd === 'ffprobe') {
      if (overrides.probeStatus && overrides.probeStatus !== 0) {
        return {
          status: overrides.probeStatus,
          stdout: '',
          stderr: overrides.probeStderr ?? 'ffprobe mock error',
          error: null,
        };
      }
      return {
        status: 0,
        stdout: overrides.rawProbeStdout ?? JSON.stringify(probePayload),
        stderr: '',
        error: null,
      };
    }

    if (cmd === 'ffmpeg') {
      const isNullDecode = args.includes('null');
      if (isNullDecode) {
        return {
          status: overrides.decodeStatus ?? 0,
          stdout: '',
          stderr: overrides.decodeStderr ?? '',
          error: null,
        };
      }

      // Encode or frame extraction step: write output file (last arg)
      const outFile = args[args.length - 1];
      if (outFile && !outFile.startsWith('-')) {
        if (outFile.endsWith('.mp4')) {
          writeSyntheticMp4Boxes(outFile, { faststart: overrides.faststart ?? true });
        } else {
          fs.mkdirSync(path.dirname(outFile), { recursive: true });
          // Minimal PNG signature header
          fs.writeFileSync(outFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        }
      }
      return {
        status: overrides.encodeStatus ?? 0,
        stdout: '',
        stderr: overrides.encodeStderr ?? '',
        error: null,
      };
    }

    return { status: 127, stdout: '', stderr: `Unknown command ${cmd}`, error: null };
  };

  runner.calls = calls;
  return runner;
}
