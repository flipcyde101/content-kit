# clip-prep

Zero-dependency Python 3 CLI media pipeline tuned for a 4 GB VRAM laptop GPU and a local projects disk budget.

## Presets

- `showcase-16x9`: 1080p H.264 (`yuv420p`, `+faststart`) for CydeWorks AI Veo 3.1 showcase clips.
- `readme-gif`: Crisp 2-pass palette GIF (`960px`, 15 fps) for GitHub READMEs.
- `tiktok-9x16`: Vertical 1080x1920 pipeline with optional `auto-editor` silence cutting and `faster-whisper` `large-v3-turbo` (`int8`) captions for a lower-memory configuration. CUDA and actual VRAM use depend on the backend and input.

## Safety Guards

- Refuses output paths inside OneDrive.
- Verifies minimum free disk space before encoding (default `5.0` GB).
- Cleans temporary working directories automatically unless `--keep-temp` is passed.

Dry runs print the plan and create no files. The plan shows `_clip-prep-workspace_` as a placeholder. Live runs preflight every required executable, stage intermediates on the output volume, and publish complete files only if the destination names are available. Use a drive with hard link support such as NTFS.

Pass `--ffmpeg <path>` to use an existing trusted FFmpeg executable outside PATH. Silence cutting and captions require compatible external CLIs. Verify the caption backend, local model availability, and hardware compatibility before running it. The Python CLI and its tests need no package installs.

## Quick Start (`<projects>\clip-prep`)

```powershell
cd <projects>\clip-prep
python -m unittest discover -s tests -v

# Preview exact FFmpeg commands without running
python .\clip_prep.py <workspace>\Media\veo-clip.mp4 --preset showcase-16x9 --dry-run

# Build a GitHub README GIF from seconds 2 to 10
python .\clip_prep.py <workspace>\Media\veo-clip.mp4 --preset readme-gif --start 00:00:02 --duration 00:00:08

# Run vertical TikTok pipeline with silence cutting and int8 captions
python .\clip_prep.py <workspace>\Media\raw.mp4 --preset tiktok-9x16 --silence-cut --captions
```
