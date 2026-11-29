# vhsbox

Deterministic 15-second launch video builder and MP4 verifier for Node 24+ with zero runtime dependencies.

`vhsbox` turns a declarative `launch-video.json` spec (either a raw screen recording or a timed multi-beat sequence of text, image, and video segments) into a normalized `1280x720`, `30fps`, `15.000s`, H.264 `yuv420p` MP4 with `+faststart`, extracts a `poster.png` and per-beat visual QA frames (`frames/beat-01.png`...), and verifies stream and container compliance.

## Requirements

- Node.js `>= 24.0.0`
- `ffmpeg` and `ffprobe` on `PATH` (for live encoding and verification; `--dry-run` works without `ffmpeg`)

## Quick Start

```bash
# 1. Scaffold a 15.000s launch-video.json spec
npx vhsbox init . --name my-cli

# 2. Preview deterministic FFmpeg filtergraph and QA frame extraction plan
npx vhsbox build ./launch-video.json --dry-run

# 3. Render launch.mp4, poster.png, frames/beat-*.png, and run verification
npx vhsbox build ./launch-video.json

# 4. Verify any standalone MP4 against launch specs (exit 0 pass, 2 violation)
npx vhsbox verify ./launch.mp4 --json
```

## Spec Format (`launch-video.json`)

Provide either `"beats"` (or `"slides"`) for a multi-segment timeline, or `"inputVideo"` to normalize an existing recording:

```json
{
  "title": "my-cli: 15-Second Launch Video",
  "durationSec": 15,
  "fps": 30,
  "width": 1280,
  "height": 720,
  "posterTimeSec": 4.5,
  "outputMp4": "launch.mp4",
  "outputPoster": "poster.png",
  "framesDir": "frames",
  "beats": [
    {
      "id": "hook",
      "type": "text",
      "durationSec": 3.0,
      "headline": "my-cli",
      "subheadline": "Fast, zero-dependency CLI workflow"
    },
    {
      "id": "demo",
      "type": "video",
      "src": "raw-demo.mp4",
      "trimStartSec": 1.0,
      "durationSec": 9.0,
      "caption": "Live terminal walkthrough"
    },
    {
      "id": "cta",
      "type": "image",
      "src": "card.png",
      "durationSec": 3.0
    }
  ]
}
```

## Verification Checks (`vhsbox verify`)

`vhsbox verify <mp4Path>` enforces:

- Video codec `h264`
- Pixel format `yuv420p`
- Dimensions `1280x720`
- Frame rate `30 fps`
- Duration `15.000s` (`+/- 0.1s` default tolerance)
- ISO-BMFF `+faststart` (`moov` atom precedes `mdat` atom)
- Clean full bitstream decode via `ffmpeg -v error -i <mp4> -f null -`

Exits `0` when all checks pass, or `2` on any spec violation.

## License

MIT
