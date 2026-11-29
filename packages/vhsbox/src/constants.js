export const VERSION = '0.1.0';

export const DEFAULT_SPEC_FILENAME = 'launch-video.json';

export const CANONICAL_VIDEO = Object.freeze({
  durationSec: 15,
  fps: 30,
  width: 1280,
  height: 720,
  codecName: 'h264',
  pixFmt: 'yuv420p',
  posterTimeSec: 4.5,
  outputMp4: 'launch.mp4',
  outputPoster: 'poster.png',
  framesDir: 'frames',
  durationToleranceSec: 0.1,
  fpsTolerance: 0.05,
  beatSumToleranceSec: 0.01,
});
