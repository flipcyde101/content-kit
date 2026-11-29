#!/usr/bin/env python3
"""clip-prep: 4 GB VRAM-safe local media & showcase pipeline runner."""

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from presets import PRESETS

VERSION = "0.1.0"
ONEDRIVE_PATTERN = re.compile(r"(?:^|[\\/])onedrive(?:\s*-\s*[^\\/]+)?(?:[\\/]|$)", re.IGNORECASE)


def check_onedrive_path(path_str: str) -> bool:
    return bool(ONEDRIVE_PATTERN.search(str(path_str)))


def check_free_space_gb(target_dir: Path) -> float:
    probe = target_dir if target_dir.exists() else target_dir.parent
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    usage = shutil.disk_usage(probe)
    return usage.free / (1024 ** 3)


def build_pipeline_commands(
    input_path: Path,
    output_path: Path,
    preset_name: str,
    temp_dir: Path,
    trim_start: str | None = None,
    trim_duration: str | None = None,
    silence_cut: bool = False,
    captions: bool = False,
    whisper_device: str = "cuda",
) -> list[list[str]]:
    if preset_name not in PRESETS:
        raise ValueError(f"Unknown preset: {preset_name}")

    preset = PRESETS[preset_name]
    commands: list[list[str]] = []
    working_input = input_path

    if silence_cut and preset_name == "tiktok-9x16":
        edited_clip = temp_dir / "silence_cut.mp4"
        commands.append([
            "auto-editor",
            str(working_input),
            "--margin", "0.15sec",
            "--output", str(edited_clip),
        ])
        working_input = edited_clip

    if preset_name == "readme-gif":
        palette_path = temp_dir / "palette.png"
        vf_base = f"fps={preset['fps']},scale={preset['width']}:{preset['height']}:flags=lanczos"
        trim_args = []
        if trim_start:
            trim_args.extend(["-ss", trim_start])
        if trim_duration:
            trim_args.extend(["-t", trim_duration])

        commands.append([
            "ffmpeg", "-n", *trim_args, "-i", str(working_input),
            "-vf", f"{vf_base},palettegen",
            str(palette_path),
        ])
        commands.append([
            "ffmpeg", "-n", *trim_args, "-i", str(working_input), "-i", str(palette_path),
            "-lavfi", f"{vf_base}[x];[x][1:v]paletteuse",
            str(output_path),
        ])
        return commands

    trim_args = []
    if trim_start:
        trim_args.extend(["-ss", trim_start])
    if trim_duration:
        trim_args.extend(["-t", trim_duration])

    scale_filter = (
        f"scale={preset['width']}:{preset['height']}:force_original_aspect_ratio=decrease,"
        f"pad={preset['width']}:{preset['height']}:(ow-iw)/2:(oh-ih)/2,fps={preset['fps']}"
    )

    commands.append([
        "ffmpeg", "-n", *trim_args, "-i", str(working_input),
        "-vf", scale_filter,
        "-c:v", preset["video_codec"],
        "-crf", str(preset["crf"]),
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        "-c:a", "aac",
        "-b:a", preset["audio_bitrate"],
        str(output_path),
    ])

    if captions and preset_name == "tiktok-9x16":
        srt_dir = output_path.parent
        commands.append([
            "faster-whisper",
            str(output_path),
            "--model", preset["whisper_model"],
            "--compute_type", preset["whisper_compute_type"],
            "--device", whisper_device,
            "--output_format", "srt",
            "--output_dir", str(srt_dir),
        ])

    return commands


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="clip-prep",
        description="4 GB VRAM-safe local media & showcase pipeline runner (Dell G15 / D: drive tuned).",
    )
    parser.add_argument("input", nargs="?", help="Input video file path")
    parser.add_argument("--preset", choices=sorted(PRESETS.keys()), default="showcase-16x9")
    parser.add_argument("--out", help="New output file path")
    parser.add_argument("--ffmpeg", help="Path to a trusted FFmpeg executable (default: search PATH)")
    parser.add_argument("--start", dest="trim_start", help="Optional trim start (e.g. 00:00:02)")
    parser.add_argument("--duration", dest="trim_duration", help="Optional trim duration (e.g. 00:00:15)")
    parser.add_argument("--silence-cut", action="store_true", help="Run auto-editor silence cut (tiktok-9x16)")
    parser.add_argument("--captions", action="store_true", help="Generate SRT via faster-whisper int8 (tiktok-9x16)")
    parser.add_argument("--whisper-device", choices=["cuda", "cpu"], default="cuda")
    parser.add_argument("--min-free-gb", type=float, default=5.0, help="Minimum free disk space in GiB (default: 5.0)")
    parser.add_argument("--keep-temp", action="store_true", help="Keep temporary files after completion")
    parser.add_argument("--dry-run", action="store_true", help="Print planned pipeline JSON without running tools")
    parser.add_argument("--list-presets", action="store_true", help="List available presets and exit")
    parser.add_argument("--version", action="version", version=f"clip-prep {VERSION}")
    return parser.parse_args(argv)


def pipeline_for(args, input_path: Path, output_path: Path, workspace: Path) -> list[list[str]]:
    return build_pipeline_commands(
        input_path=input_path,
        output_path=workspace / "results" / output_path.name,
        preset_name=args.preset,
        temp_dir=workspace,
        trim_start=args.trim_start,
        trim_duration=args.trim_duration,
        silence_cut=args.silence_cut,
        captions=args.captions,
        whisper_device=args.whisper_device,
    )


def publish_outputs(staged_outputs: list[tuple[Path, Path]]) -> None:
    for source, _ in staged_outputs:
        if source.is_symlink() or not source.is_file():
            raise OSError("Missing staged output")
    if not staged_outputs[0][0].stat().st_size:
        raise OSError("Empty staged video")

    published = []
    try:
        for source, dest in staged_outputs:
            os.link(source, dest)
            published.append((source, dest))
    except OSError:
        for source, dest in reversed(published):
            try:
                if not dest.is_symlink() and source.samefile(dest):
                    dest.unlink()
            except OSError:
                pass
        raise


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    if args.list_presets:
        print(json.dumps(PRESETS, indent=2, sort_keys=True))
        return 0

    def fail(message: str, code: int = 2) -> int:
        print("clip-prep error: " + message, file=sys.stderr)
        return code

    if not args.input:
        return fail("input video path is required.")
    if not math.isfinite(args.min_free_gb) or args.min_free_gb < 0:
        return fail("minimum free disk space must be a finite, non-negative number.")
    if (args.silence_cut or args.captions) and args.preset != "tiktok-9x16":
        return fail("silence cutting and captions require the tiktok-9x16 preset.")

    preset = PRESETS[args.preset]
    try:
        input_path = Path(args.input).resolve()
        # Resolve the directory separately so an existing output symlink is treated as an occupied name.
        requested = Path(args.out) if args.out else input_path.with_name(f"{input_path.stem}_{args.preset}{preset['extension']}")
        output_path = requested.parent.resolve() / requested.name
        caption_path = output_path.with_suffix(".srt") if args.captions else None
        if check_onedrive_path(str(requested.absolute())) or check_onedrive_path(str(output_path)):
            return fail("output path is inside OneDrive. Choose a local drive.")
        if input_path == output_path or os.path.lexists(output_path):
            return fail("output already exists or is the input file. Choose a new output path.")
        if caption_path is not None and (caption_path == output_path or os.path.lexists(caption_path)):
            return fail("captions would overwrite an existing output. Choose a new output path.")
        free_gb = check_free_space_gb(output_path.parent)
        if free_gb < args.min_free_gb:
            return fail(f"insufficient free disk space ({free_gb:.2f} GiB free, minimum {args.min_free_gb} GiB).")

        preview_workspace = output_path.parent / "_clip-prep-workspace_"
        commands = pipeline_for(args, input_path, output_path, preview_workspace)
        if args.dry_run:
            if args.ffmpeg:
                for cmd in commands:
                    if cmd[0] == "ffmpeg":
                        cmd[0] = str(Path(args.ffmpeg).resolve())
            print(json.dumps({
                "preset": args.preset,
                "input": str(input_path),
                "output": str(output_path),
                "freeDiskGb": round(free_gb, 2),
                "workspacePlaceholder": str(preview_workspace),
                "commands": commands,
            }, indent=2))
            return 0

        if not input_path.is_file():
            return fail("input must be an existing regular file.")

        executables = {}
        for name in dict.fromkeys(cmd[0] for cmd in commands):
            executable = args.ffmpeg if name == "ffmpeg" and args.ffmpeg else name
            found = shutil.which(executable)
            if found is None:
                return fail("required executable unavailable: " + name + ".")
            executables[name] = found
        output_path.parent.mkdir(parents=True, exist_ok=True)
        workspace = Path(tempfile.mkdtemp(prefix=".clip-prep-", dir=output_path.parent))
    except (OSError, ValueError):
        return fail("could not prepare paths or check available disk space.")

    try:
        (workspace / "results").mkdir()
        commands = pipeline_for(args, input_path, output_path, workspace)
        for index, cmd in enumerate(commands, start=1):
            try:
                subprocess.run([executables[cmd[0]], *cmd[1:]], check=True)
            except subprocess.CalledProcessError as err:
                return fail(f"stage {index}/{len(commands)} ({cmd[0]}) failed with exit code {err.returncode}.", 1)
        video = workspace / "results" / output_path.name
        artifacts = [(video, output_path)]
        if caption_path is not None:
            artifacts.append((video.with_suffix(".srt"), caption_path))
        publish_outputs(artifacts)
        print(f"clip-prep: wrote {output_path}")
        return 0
    except OSError:
        return fail("could not run a stage or publish outputs without overwriting. A local drive with hard link support is required.", 1)
    finally:
        if args.keep_temp:
            print(f"clip-prep: retained temporary files in {workspace}", file=sys.stderr)
        else:
            try:
                shutil.rmtree(workspace)
            except OSError:
                print("clip-prep warning: workspace cleanup failed. Check the output directory for a .clip-prep folder.", file=sys.stderr)

if __name__ == "__main__":
    raise SystemExit(main())
