import fs from 'node:fs';
import path from 'node:path';
import { CANONICAL_VIDEO, DEFAULT_SPEC_FILENAME } from './constants.js';

const VALID_BEAT_TYPES = new Set(['text', 'image', 'video']);

function sanitizeToolName(raw) {
  const trimmed = String(raw ?? '').trim();
  return trimmed.length > 0 ? trimmed : 'my-tool';
}

/**
 * Builds a default 15.000s, 1280x720, 30fps launch-video.json specification.
 */
export function createDefaultSpec(toolName = 'my-tool') {
  const name = sanitizeToolName(toolName);
  return {
    title: `${name}: 15-Second Launch Video`,
    durationSec: CANONICAL_VIDEO.durationSec,
    fps: CANONICAL_VIDEO.fps,
    width: CANONICAL_VIDEO.width,
    height: CANONICAL_VIDEO.height,
    posterTimeSec: CANONICAL_VIDEO.posterTimeSec,
    outputMp4: CANONICAL_VIDEO.outputMp4,
    outputPoster: CANONICAL_VIDEO.outputPoster,
    framesDir: CANONICAL_VIDEO.framesDir,
    beats: [
      {
        id: 'hook',
        type: 'text',
        durationSec: 3.0,
        headline: name,
        subheadline: 'Fast, zero-dependency CLI workflow',
        bgColor: '#0b0f19',
        textColor: '#f8fafc',
      },
      {
        id: 'problem',
        type: 'text',
        durationSec: 3.5,
        headline: 'Stop shipping blurry or broken demo clips',
        subheadline: 'Normalized 1280x720 30fps H.264 output every time',
        bgColor: '#111827',
        textColor: '#f8fafc',
      },
      {
        id: 'demo',
        type: 'text',
        durationSec: 5.5,
        headline: `npx ${name} --help`,
        subheadline: 'Swap this beat to type "video" or "image" with src',
        bgColor: '#0f172a',
        textColor: '#38bdf8',
      },
      {
        id: 'cta',
        type: 'text',
        durationSec: 3.0,
        headline: `Install ${name} today`,
        subheadline: 'MIT Licensed | Ready for X, HN, Reddit, and GitHub',
        bgColor: '#0b0f19',
        textColor: '#f8fafc',
      },
    ],
  };
}

/**
 * Scaffolds a ready-to-edit launch-video.json in targetDir.
 */
export function initSpec(targetDir = '.', options = {}) {
  const resolvedDir = path.resolve(targetDir);
  const inferredName = options.name || path.basename(resolvedDir) || 'my-tool';
  const specPath = path.join(resolvedDir, DEFAULT_SPEC_FILENAME);

  if (fs.existsSync(specPath) && !options.force) {
    const err = new Error(`Spec already exists at ${specPath} (pass --force to overwrite)`);
    err.code = 'SPEC_EXISTS';
    throw err;
  }

  fs.mkdirSync(resolvedDir, { recursive: true });
  const spec = createDefaultSpec(inferredName);
  fs.writeFileSync(specPath, `${JSON.stringify(spec, null, 2)}\n`, 'utf8');

  return {
    ok: true,
    specPath,
    spec,
  };
}

/**
 * Resolves a spec path (accepts either a JSON file path or a directory containing launch-video.json).
 */
export function resolveSpecPath(specPathOrDir = '.') {
  const candidate = path.resolve(specPathOrDir);
  if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
    return path.join(candidate, DEFAULT_SPEC_FILENAME);
  }
  return candidate;
}

/**
 * Loads and parses a JSON spec file from disk.
 */
export function loadSpecFile(specPathOrDir = '.') {
  const specPath = resolveSpecPath(specPathOrDir);
  if (!fs.existsSync(specPath)) {
    const err = new Error(`Spec file not found: ${specPath}`);
    err.code = 'SPEC_NOT_FOUND';
    throw err;
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(specPath, 'utf8'));
  } catch (parseErr) {
    const err = new Error(`Invalid JSON in ${specPath}: ${parseErr.message}`);
    err.code = 'SPEC_INVALID_JSON';
    throw err;
  }
  return { specPath, raw };
}

function isNonEmptyString(val) {
  return typeof val === 'string' && val.trim().length > 0;
}

/**
 * Validates a raw spec object and normalizes paths, beats, and QA frame sample timestamps.
 */
export function validateAndNormalizeSpec(rawSpec, options = {}) {
  const baseDir = options.baseDir ? path.resolve(options.baseDir) : process.cwd();
  const checkFiles = Boolean(options.checkFiles);
  const errors = [];

  if (!rawSpec || typeof rawSpec !== 'object' || Array.isArray(rawSpec)) {
    return { valid: false, errors: ['Spec must be a JSON object'], normalized: null };
  }

  const title = isNonEmptyString(rawSpec.title) ? rawSpec.title.trim() : '';
  if (!title) {
    errors.push('"title" must be a non-empty string');
  }

  const durationSec = rawSpec.durationSec ?? CANONICAL_VIDEO.durationSec;
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0) {
    errors.push('"durationSec" must be a positive finite number');
  }

  const fps = rawSpec.fps ?? CANONICAL_VIDEO.fps;
  if (!Number.isInteger(fps) || fps <= 0 || fps > 240) {
    errors.push('"fps" must be an integer between 1 and 240');
  }

  const width = rawSpec.width ?? CANONICAL_VIDEO.width;
  if (!Number.isInteger(width) || width < 16 || width % 2 !== 0) {
    errors.push('"width" must be a positive even integer >= 16');
  }

  const height = rawSpec.height ?? CANONICAL_VIDEO.height;
  if (!Number.isInteger(height) || height < 16 || height % 2 !== 0) {
    errors.push('"height" must be a positive even integer >= 16');
  }

  const defaultPoster = typeof durationSec === 'number' && durationSec > 0
    ? Number(Math.min(CANONICAL_VIDEO.posterTimeSec, durationSec / 2).toFixed(3))
    : 0;
  const posterTimeSec = rawSpec.posterTimeSec ?? defaultPoster;
  if (
    typeof posterTimeSec !== 'number' ||
    !Number.isFinite(posterTimeSec) ||
    posterTimeSec < 0 ||
    (typeof durationSec === 'number' && durationSec > 0 && posterTimeSec >= durationSec)
  ) {
    errors.push('"posterTimeSec" must be >= 0 and less than "durationSec"');
  }

  const outputMp4 = rawSpec.outputMp4 ?? CANONICAL_VIDEO.outputMp4;
  if (!isNonEmptyString(outputMp4)) {
    errors.push('"outputMp4" must be a non-empty string path');
  }

  const outputPoster = rawSpec.outputPoster ?? CANONICAL_VIDEO.outputPoster;
  if (!isNonEmptyString(outputPoster)) {
    errors.push('"outputPoster" must be a non-empty string path');
  }

  const framesDir = rawSpec.framesDir ?? CANONICAL_VIDEO.framesDir;
  if (!isNonEmptyString(framesDir)) {
    errors.push('"framesDir" must be a non-empty string path');
  }

  const hasInputVideo = rawSpec.inputVideo !== undefined && rawSpec.inputVideo !== null;
  const hasBeats = rawSpec.beats !== undefined && rawSpec.beats !== null;
  const hasSlides = rawSpec.slides !== undefined && rawSpec.slides !== null;

  if (hasBeats && hasSlides) {
    errors.push('Provide either "beats" or "slides", not both');
  }

  const rawSegments = hasBeats ? rawSpec.beats : hasSlides ? rawSpec.slides : null;
  if (hasInputVideo && rawSegments !== null) {
    errors.push('Provide either "inputVideo" or "beats"/"slides", not both');
  }
  if (!hasInputVideo && rawSegments === null) {
    errors.push('Spec must define either "inputVideo" or a non-empty "beats"/"slides" array');
  }

  const resolvedOutputMp4 = isNonEmptyString(outputMp4) ? path.resolve(baseDir, outputMp4) : '';
  const resolvedOutputPoster = isNonEmptyString(outputPoster) ? path.resolve(baseDir, outputPoster) : '';
  const resolvedFramesDir = isNonEmptyString(framesDir) ? path.resolve(baseDir, framesDir) : '';

  let mode = null;
  let resolvedInputVideo = null;
  const normalizedBeats = [];
  const qaFrames = [];

  if (hasInputVideo) {
    mode = 'inputVideo';
    if (!isNonEmptyString(rawSpec.inputVideo)) {
      errors.push('"inputVideo" must be a non-empty string path');
    } else {
      resolvedInputVideo = path.resolve(baseDir, rawSpec.inputVideo);
      if (checkFiles && !fs.existsSync(resolvedInputVideo)) {
        errors.push(`Input video file not found: ${resolvedInputVideo}`);
      }
    }

    const qaCount = Number.isInteger(rawSpec.qaBeatCount) && rawSpec.qaBeatCount > 0
      ? rawSpec.qaBeatCount
      : 4;
    if (typeof durationSec === 'number' && durationSec > 0 && resolvedFramesDir) {
      for (let i = 0; i < qaCount; i += 1) {
        const idx = i + 1;
        const indexPadded = String(idx).padStart(2, '0');
        const segDur = durationSec / qaCount;
        const sampleTimeSec = Number(Math.min(durationSec - 0.05, (i + 0.5) * segDur).toFixed(3));
        qaFrames.push({
          index: idx,
          indexPadded,
          id: `segment-${indexPadded}`,
          sampleTimeSec: Math.max(0, sampleTimeSec),
          outputPath: path.join(resolvedFramesDir, `beat-${indexPadded}.png`),
        });
      }
    }
  } else if (rawSegments !== null) {
    mode = 'beats';
    if (!Array.isArray(rawSegments) || rawSegments.length === 0) {
      errors.push('"beats"/"slides" must be a non-empty array');
    } else {
      let runningSec = 0;
      rawSegments.forEach((seg, idx) => {
        const label = `beats[${idx}]`;
        if (!seg || typeof seg !== 'object' || Array.isArray(seg)) {
          errors.push(`${label} must be an object`);
          return;
        }
        const type = seg.type;
        if (!VALID_BEAT_TYPES.has(type)) {
          errors.push(`${label}.type must be one of "text", "image", or "video"`);
        }
        const segDur = seg.durationSec;
        if (typeof segDur !== 'number' || !Number.isFinite(segDur) || segDur <= 0) {
          errors.push(`${label}.durationSec must be a positive finite number`);
        }

        const beatIndex = idx + 1;
        const indexPadded = String(beatIndex).padStart(2, '0');
        const beatId = isNonEmptyString(seg.id) ? seg.id.trim() : `beat-${indexPadded}`;

        if (type === 'text') {
          const headline = isNonEmptyString(seg.headline)
            ? seg.headline.trim()
            : isNonEmptyString(seg.text)
              ? seg.text.trim()
              : '';
          if (!headline) {
            errors.push(`${label} (type "text") requires "headline" or "text"`);
          }
          normalizedBeats.push({
            index: beatIndex,
            indexPadded,
            id: beatId,
            type: 'text',
            durationSec: segDur,
            headline,
            subheadline: isNonEmptyString(seg.subheadline) ? seg.subheadline.trim() : '',
            bgColor: isNonEmptyString(seg.bgColor) ? seg.bgColor.trim() : '#0b0f19',
            textColor: isNonEmptyString(seg.textColor) ? seg.textColor.trim() : '#f8fafc',
            subColor: isNonEmptyString(seg.subColor) ? seg.subColor.trim() : '#94a3b8',
            fontSize: Number.isInteger(seg.fontSize) && seg.fontSize > 0 ? seg.fontSize : 54,
            subFontSize: Number.isInteger(seg.subFontSize) && seg.subFontSize > 0 ? seg.subFontSize : 28,
            drawText: seg.drawText !== false,
          });
        } else if (type === 'image' || type === 'video') {
          if (!isNonEmptyString(seg.src)) {
            errors.push(`${label} (type "${type}") requires non-empty "src" path`);
          } else {
            const resolvedSrc = path.resolve(baseDir, seg.src);
            if (checkFiles && !fs.existsSync(resolvedSrc)) {
              errors.push(`${label}.src file not found: ${resolvedSrc}`);
            }
            const trimStartSec = seg.trimStartSec ?? 0;
            if (type === 'video' && (typeof trimStartSec !== 'number' || !Number.isFinite(trimStartSec) || trimStartSec < 0)) {
              errors.push(`${label}.trimStartSec must be a number >= 0`);
            }
            normalizedBeats.push({
              index: beatIndex,
              indexPadded,
              id: beatId,
              type,
              durationSec: segDur,
              src: seg.src,
              resolvedSrc,
              trimStartSec: type === 'video' ? trimStartSec : 0,
              caption: isNonEmptyString(seg.caption)
                ? seg.caption.trim()
                : isNonEmptyString(seg.headline)
                  ? seg.headline.trim()
                  : '',
              textColor: isNonEmptyString(seg.textColor) ? seg.textColor.trim() : '#f8fafc',
              fontSize: Number.isInteger(seg.fontSize) && seg.fontSize > 0 ? seg.fontSize : 36,
              drawText: seg.drawText !== false,
            });
          }
        }

        if (typeof segDur === 'number' && Number.isFinite(segDur) && segDur > 0) {
          const startSec = runningSec;
          const endSec = runningSec + segDur;
          const midSec = startSec + segDur / 2;
          runningSec = endSec;
          if (resolvedFramesDir) {
            qaFrames.push({
              index: beatIndex,
              indexPadded,
              id: beatId,
              sampleTimeSec: Number(Math.max(0, Math.min(endSec - 0.01, midSec)).toFixed(3)),
              outputPath: path.join(resolvedFramesDir, `beat-${indexPadded}.png`),
            });
          }
        }
      });

      if (
        typeof durationSec === 'number' &&
        Number.isFinite(durationSec) &&
        durationSec > 0 &&
        Math.abs(runningSec - durationSec) > CANONICAL_VIDEO.beatSumToleranceSec
      ) {
        errors.push(
          `Sum of beat durations (${runningSec.toFixed(3)}s) must equal durationSec (${durationSec.toFixed(3)}s)`
        );
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, normalized: null };
  }

  return {
    valid: true,
    errors: [],
    normalized: {
      title,
      mode,
      baseDir,
      durationSec,
      fps,
      width,
      height,
      posterTimeSec,
      inputVideo: hasInputVideo ? rawSpec.inputVideo : null,
      resolvedInputVideo,
      beats: normalizedBeats,
      outputMp4,
      resolvedOutputMp4,
      outputPoster,
      resolvedOutputPoster,
      framesDir,
      resolvedFramesDir,
      qaFrames,
    },
  };
}
