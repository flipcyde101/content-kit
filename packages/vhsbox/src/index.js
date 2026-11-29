export { VERSION, DEFAULT_SPEC_FILENAME, CANONICAL_VIDEO } from './constants.js';
export { defaultRunner, isFfmpegAvailable, formatCommand } from './runner.js';
export {
  createDefaultSpec,
  initSpec,
  resolveSpecPath,
  loadSpecFile,
  validateAndNormalizeSpec,
} from './spec.js';
export { toFfmpegColor, escapeDrawtext, synthesizeBuildPlan, buildFromSpec } from './build.js';
export { parseFrameRate, inspectMp4Faststart, verifyVideo } from './verify.js';
export { runCli, HELP_TEXT } from './cli.js';
