# content-kit

Local CLI tools for launches, video and docs: launch videos, clip prep, launch planning, image search, proof cards and document checks. 10 tools behind one command; everything runs locally on Node 24 (plus Python 3 for clip-prep).

```bash
git clone https://github.com/flipcyde101/content-kit.git
cd content-kit
npm install
npm run build          # builds pixgrep; the other tools need no build
node bin/content-kit.mjs --list
```

Run any tool as `node bin/content-kit.mjs <tool> [args]`, or `npm link` once to get a global `content-kit` command. Each tool also supports `--help`.

## Tools

| Tool | What it does | Try it |
|---|---|---|
| **vhsbox** | Deterministic 15-second launch video builder and MP4 spec verifier using FFmpeg and Node 24 | `content-kit vhsbox --help` |
| **clip-prep** | Private source backup for clip-prep (Python 3) | `content-kit clip-prep --help` |
| **launchops** | Zero-dependency SQLite CRM, comment inbox, and launch scheduler for open-source tool releases across Hacker News, X, Reddit, and Bluesky | `content-kit launchops --help` |
| **pixgrep** | Offline ripgrep for screenshots and images with SQLite FTS5 incremental indexing, OS-native OCR backends, and inline terminal previews with neon-green match bounding boxes | `content-kit pixgrep --help` |
| **proof-card** | Summarize pass, fail and unverified checks tied to one artifact | `content-kit proof-card --input packages/proof-card/examples/proof-card.json --json` |
| **quote-pack** | Validate exact quotations against named source revisions and sections and emit short traceable citations | `content-kit quote-pack --input packages/quote-pack/examples/quote-pack.json --json` |
| **portfolio-proof-export** | Draft Markdown from supplied, independently verified public PR and test facts | `content-kit portfolio-proof-export packages/portfolio-proof-export/examples/portfolio-proof-export.json` |
| **document-reading-order** | Locate the first captured reading-order divergence across document processing stages | `content-kit document-reading-order packages/document-reading-order/examples/document-reading-order.json` |
| **table-grid-check** | Check captured table coordinates, spans, coverage conflicts, and cell provenance | `content-kit table-grid-check packages/table-grid-check/examples/table-grid-check.json` |
| **serializer-golden** | Compare synthetic document text and Markdown against separate declared goldens | `content-kit serializer-golden packages/serializer-golden/examples/serializer-golden.json` |

Every command in the "Try it" column was run from the repository root before publishing. Fixture-based tools read a JSON file and usually exit `0` pass, `1` fail, `2` unknown or inconclusive, and `3` or higher for invalid input or internal errors, so they drop into CI.

## Layout and tests

Each tool lives in `packages/<tool>` with its own README and tests. `npm test` runs all of them (101 tests). CI runs the build and tests on Ubuntu and Windows.

The tools were developed in separate repositories, which keep their full history. `SOURCES.json` lists the exact commit each package was imported from.

## License

MIT
