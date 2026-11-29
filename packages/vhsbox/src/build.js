import fs from 'node:fs';
import path from 'node:path';
import { defaultRunner, formatCommand } from './runner.js';
import { loadSpecFile, validateAndNormalizeSpec } from './spec.js';
import { verifyVideo } from './verify.js';

/**
 * Converts CSS hex colors (#0b0f19) to FFmpeg 0x0b0f19 literals so '#' is never treated as a comment.
 */
export function toFfmpegColor(color) {
  const trimmed = String(color ?? '#000000').trim();
  if (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(trimmed)) {
    return `0x${trimmed.slice(1).toLowerCase()}`;
  }
  return trimmed;
}

/**
 * Escapes text for FFmpeg libavfilter drawtext with expansion=none.
 */
export function escapeDrawtext(text) {
  return String(text ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

function buildScalePadChain(width, height, fps, durationStr, withClonePad = false) {
  const parts = [
    `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=0x000000`,
    'setsar=1',
    `fps=${fps}`,
  ];
  if (withClonePad) {
    parts.push(`tpad=stop_mode=clone:stop_duration=${durationStr}`);
  }
  parts.push(`trim=duration=${durationStr}`, 'setpts=PTS-STARTPTS');
  return parts.join(',');
}

/**
 * Synthesizes the deterministic FFmpeg encode, poster extraction, and QA beat-frame commands.
 */
export function synthesizeBuildPlan(normalizedSpec) {
  const {
    mode,
    durationSec,
    fps,
    width,
    height,
    posterTimeSec,
    resolvedInputVideo,
    beats,
    resolvedOutputMp4,
    resolvedOutputPoster,
    qaFrames,
  } = normalizedSpec;

  const durationStr = durationSec.toFixed(3);
  const fpsStr = String(fps);
  let encodeArgs;

  if (mode === 'inputVideo') {
    const vf = `${buildScalePadChain(width, height, fps, durationStr, true)},format=yuv420p`;
    encodeArgs = [
      '-y',
      '-i',
      resolvedInputVideo,
      '-vf',
      vf,
      '-t',
      durationStr,
      '-r',
      fpsStr,
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-an',
      resolvedOutputMp4,
    ];
  } else {
    const inputArgs = [];
    const filterChains = [];
    const concatInputs = [];

    beats.forEach((beat, idx) => {
      const segDur = beat.durationSec.toFixed(3);
      const outLabel = `[v${idx}]`;
      concatInputs.push(outLabel);

      if (beat.type === 'text') {
        const bg = toFfmpegColor(beat.bgColor);
        inputArgs.push('-f', 'lavfi', '-i', `color=c=${bg}:s=${width}x${height}:r=${fps}:d=${segDur}`);
        const filters = [`setsar=1`, `fps=${fps}`, `trim=duration=${segDur}`, 'setpts=PTS-STARTPTS'];

        if (beat.drawText !== false) {
          const fg = toFfmpegColor(beat.textColor);
          const yHeadline = beat.subheadline ? '(h/2)-text_h-10' : '(h-text_h)/2';
          filters.push(
            `drawtext=expansion=none:text=${escapeDrawtext(beat.headline)}:fontcolor=${fg}:fontsize=${beat.fontSize}:x=(w-text_w)/2:y=${yHeadline}`
          );
          if (beat.subheadline) {
            const subFg = toFfmpegColor(beat.subColor);
            filters.push(
              `drawtext=expansion=none:text=${escapeDrawtext(beat.subheadline)}:fontcolor=${subFg}:fontsize=${beat.subFontSize}:x=(w-text_w)/2:y=(h/2)+12`
            );
          }
        }
        filterChains.push(`[${idx}:v]${filters.join(',')}${outLabel}`);
      } else if (beat.type === 'image') {
        inputArgs.push('-loop', '1', '-t', segDur, '-i', beat.resolvedSrc);
        const filters = [buildScalePadChain(width, height, fps, segDur, false)];
        if (beat.caption && beat.drawText !== false) {
          const fg = toFfmpegColor(beat.textColor);
          filters.push(
            `drawtext=expansion=none:text=${escapeDrawtext(beat.caption)}:fontcolor=${fg}:fontsize=${beat.fontSize}:x=(w-text_w)/2:y=h-text_h-48`
          );
        }
        filterChains.push(`[${idx}:v]${filters.join(',')}${outLabel}`);
      } else if (beat.type === 'video') {
        if (beat.trimStartSec > 0) {
          inputArgs.push('-ss', beat.trimStartSec.toFixed(3));
        }
        inputArgs.push('-i', beat.resolvedSrc);
        const filters = [buildScalePadChain(width, height, fps, segDur, true)];
        if (beat.caption && beat.drawText !== false) {
          const fg = toFfmpegColor(beat.textColor);
          filters.push(
            `drawtext=expansion=none:text=${escapeDrawtext(beat.caption)}:fontcolor=${fg}:fontsize=${beat.fontSize}:x=(w-text_w)/2:y=h-text_h-48`
          );
        }
        filterChains.push(`[${idx}:v]${filters.join(',')}${outLabel}`);
      }
    });

    filterChains.push(`${concatInputs.join('')}concat=n=${beats.length}:v=1:a=0,format=yuv420p[vout]`);
    const filterComplex = filterChains.join(';');

    encodeArgs = [
      '-y',
      ...inputArgs,
      '-filter_complex',
      filterComplex,
      '-map',
      '[vout]',
      '-t',
      durationStr,
      '-r',
      fpsStr,
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-an',
      resolvedOutputMp4,
    ];
  }

  const posterArgs = [
    '-y',
    '-ss',
    posterTimeSec.toFixed(3),
    '-i',
    resolvedOutputMp4,
    '-frames:v',
    '1',
    '-update',
    '1',
    resolvedOutputPoster,
  ];

  const encodeStep = {
    step: 'encode',
    cmd: 'ffmpeg',
    args: encodeArgs,
    commandLine: formatCommand('ffmpeg', encodeArgs),
    output: resolvedOutputMp4,
  };

  const posterStep = {
    step: 'poster',
    cmd: 'ffmpeg',
    args: posterArgs,
    commandLine: formatCommand('ffmpeg', posterArgs),
    output: resolvedOutputPoster,
  };

  const frameSteps = qaFrames.map((frame) => {
    const args = [
      '-y',
      '-ss',
      frame.sampleTimeSec.toFixed(3),
      '-i',
      resolvedOutputMp4,
      '-frames:v',
      '1',
      '-update',
      '1',
      frame.outputPath,
    ];
    return {
      step: `beat-${frame.indexPadded}`,
      beatId: frame.id,
      sampleTimeSec: frame.sampleTimeSec,
      cmd: 'ffmpeg',
      args,
      commandLine: formatCommand('ffmpeg', args),
      output: frame.outputPath,
    };
  });

  return {
    encodeStep,
    posterStep,
    frameSteps,
    allSteps: [encodeStep, posterStep, ...frameSteps],
  };
}

/**
 * Validates specPath, synthesizes FFmpeg commands, and (unless --dry-run) builds artifacts + runs verify.
 */
export function buildFromSpec(specPathOrDir = '.', options = {}) {
  const dryRun = Boolean(options.dryRun);
  const runner = options.runner ?? defaultRunner;

  const { specPath, raw } = loadSpecFile(specPathOrDir);
  const baseDir = path.dirname(specPath);
  const validation = validateAndNormalizeSpec(raw, {
    baseDir,
    checkFiles: !dryRun,
  });

  if (!validation.valid) {
    return {
      ok: false,
      exitCode: 2,
      dryRun,
      specPath,
      errors: validation.errors,
      plan: null,
      verification: null,
    };
  }

  const normalized = validation.normalized;
  const plan = synthesizeBuildPlan(normalized);

  if (dryRun) {
    return {
      ok: true,
      exitCode: 0,
      dryRun: true,
      specPath,
      spec: normalized,
      plan,
      verification: null,
    };
  }

  fs.mkdirSync(path.dirname(normalized.resolvedOutputMp4), { recursive: true });
  fs.mkdirSync(path.dirname(normalized.resolvedOutputPoster), { recursive: true });
  fs.mkdirSync(normalized.resolvedFramesDir, { recursive: true });

  for (const step of plan.allSteps) {
    const res = runner(step.cmd, step.args, { cwd: baseDir });
    if (res.status !== 0) {
      const detail = res.error
        ? res.error.message
        : (res.stderr || `exit status ${res.status}`).trim();
      return {
        ok: false,
        exitCode: 2,
        dryRun: false,
        specPath,
        stage: step.step,
        errors: [`FFmpeg step "${step.step}" failed: ${detail}`],
        plan,
        verification: null,
      };
    }
  }

  const verification = verifyVideo(normalized.resolvedOutputMp4, {
    durationSec: normalized.durationSec,
    fps: normalized.fps,
    width: normalized.width,
    height: normalized.height,
    runner,
  });

  return {
    ok: verification.ok,
    exitCode: verification.ok ? 0 : 2,
    dryRun: false,
    specPath,
    outputMp4: normalized.resolvedOutputMp4,
    outputPoster: normalized.resolvedOutputPoster,
    frames: plan.frameSteps.map((f) => f.output),
    plan,
    verification,
    errors: verification.ok ? [] : verification.violations,
  };
}
