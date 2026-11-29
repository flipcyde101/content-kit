#!/usr/bin/env node
// Single entry point: `content-kit <tool> [args...]` runs the matching package's own CLI.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// entry: path inside packages/<tool>; sub: the tool's CLI expects its own name as the first argument;
// python: run with Python 3 instead of Node; build: run "npm run build" first.
const tools = {
  "vhsbox": {"entry":"bin/vhsbox.js","about":"Deterministic 15-second launch video builder and MP4 spec verifier using FFmpeg and Node 24"},
  "clip-prep": {"entry":"clip_prep.py","python":true,"about":"Private source backup for clip-prep"},
  "launchops": {"entry":"bin/launchops.js","about":"Zero-dependency SQLite CRM, comment inbox, and launch scheduler for open-source tool releases across Hacker News, X, Reddit, and Bluesky"},
  "pixgrep": {"entry":"dist/cli.js","build":true,"about":"Offline ripgrep for screenshots and images with SQLite FTS5 incremental indexing, OS-native OCR backends, and inline terminal previews with neon-green match bounding boxes"},
  "proof-card": {"entry":"cli.mjs","sub":true,"about":"Summarize pass, fail and unverified checks tied to one artifact"},
  "quote-pack": {"entry":"cli.mjs","sub":true,"about":"Validate exact quotations against named source revisions and sections and emit short traceable citations"},
  "portfolio-proof-export": {"entry":"cli.mjs","sub":true,"about":"Draft Markdown from supplied, independently verified public PR and test facts"},
  "document-reading-order": {"entry":"cli.mjs","sub":true,"about":"Locate the first captured reading-order divergence across document processing stages"},
  "table-grid-check": {"entry":"cli.mjs","sub":true,"about":"Check captured table coordinates, spans, coverage conflicts, and cell provenance"},
  "serializer-golden": {"entry":"cli.mjs","sub":true,"about":"Compare synthetic document text and Markdown against separate declared goldens"},
};

function usage() {
  const width = Math.max(...Object.keys(tools).map((name) => name.length));
  console.log('Usage: content-kit <tool> [args...]\n       content-kit <tool> --help\n\nTools:');
  for (const [name, tool] of Object.entries(tools)) console.log(`  ${name.padEnd(width)}  ${tool.about}`);
}

const [name, ...args] = process.argv.slice(2);
if (!name || name === '--help' || name === '-h' || name === '--list') {
  usage();
  process.exit(name ? 0 : 1);
}

const tool = tools[name];
if (!tool) {
  console.error(`Unknown tool: ${name}\n`);
  usage();
  process.exit(1);
}

const packageDir = join(root, 'packages', name);
const entry = join(packageDir, tool.entry);
if (!existsSync(entry)) {
  console.error(tool.build
    ? `${name} is not built yet. Run "npm run build" in ${root} first.`
    : `Missing entry point: ${entry}`);
  process.exit(1);
}

const command = tool.python ? (process.platform === 'win32' ? 'python' : 'python3') : process.execPath;
// A bare --help goes to the CLI without the tool name, because those CLIs print usage only at the top level.
const helpOnly = args.length === 1 && (args[0] === '--help' || args[0] === '-h');
const result = spawnSync(command, [entry, ...(tool.sub && !helpOnly ? [name] : []), ...args], {
  cwd: process.cwd(),
  stdio: 'inherit',
});
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
