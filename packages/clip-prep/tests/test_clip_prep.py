import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch
import subprocess

import clip_prep


class ClipPrepTests(unittest.TestCase):
    def test_onedrive_guard_detects_windows_and_posix(self):
        self.assertTrue(clip_prep.check_onedrive_path(r"C:\Users\demo\OneDrive\Videos\out.mp4"))
        self.assertTrue(clip_prep.check_onedrive_path("/home/user/OneDrive - Personal/out.mp4"))
        self.assertFalse(clip_prep.check_onedrive_path(r"D:\Codex\Projects\tiktok-factory\out.mp4"))

    def test_build_tiktok_pipeline_uses_int8_large_v3_turbo(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            cmds = clip_prep.build_pipeline_commands(
                input_path=tmp_path / "in.mp4",
                output_path=tmp_path / "out.mp4",
                preset_name="tiktok-9x16",
                temp_dir=tmp_path / "work",
                silence_cut=True,
                captions=True,
            )
            self.assertEqual(len(cmds), 3)
            self.assertEqual(cmds[0][0], "auto-editor")
            self.assertEqual(cmds[1][0], "ffmpeg")
            self.assertEqual(cmds[2][0], "faster-whisper")
            self.assertIn("large-v3-turbo", cmds[2])
            self.assertIn("int8", cmds[2])

    def test_preflight_keeps_input_and_existing_output_intact(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            input_path = root / "mock-input.mp4"
            input_path.write_bytes(b"synthetic input")
            output = root / "existing.mp4"
            output.write_bytes(b"existing output")
            errors = io.StringIO()
            with patch.object(clip_prep.subprocess, "run") as run, redirect_stderr(errors):
                self.assertEqual(clip_prep.main([str(input_path), "--out", str(input_path), "--dry-run"]), 2)
                self.assertEqual(clip_prep.main([str(input_path), "--out", str(output)]), 2)
                self.assertEqual(errors.getvalue().count("output already exists or is the input file"), 2)
                self.assertEqual(clip_prep.main([str(input_path), "--min-free-gb", "nan", "--dry-run"]), 2)
                run.assert_not_called()
            self.assertEqual(input_path.read_bytes(), b"synthetic input")
            self.assertEqual(output.read_bytes(), b"existing output")

    def test_preflight_blocks_local_onedrive_names_and_invalid_preset_options(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            input_path = root / "source.mp4"
            output = root / "OneDrive" / "result.mp4"
            with redirect_stderr(io.StringIO()), redirect_stdout(io.StringIO()):
                self.assertEqual(clip_prep.main([
                    str(input_path), "--out", str(output), "--dry-run", "--min-free-gb", "0",
                ]), 2)
                self.assertEqual(clip_prep.main([
                    str(input_path), "--preset", "showcase-16x9", "--captions", "--dry-run",
                ]), 2)
                self.assertEqual(clip_prep.main([
                    str(input_path), "--preset", "tiktok-9x16", "--captions", "--dry-run",
                    "--min-free-gb", "0",
                ]), 0)
            self.assertFalse(output.parent.exists())

    def test_missing_caption_tool_preflights_before_running_any_stage(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            input_path = root / "sample.mp4"
            input_path.touch()
            output = root / "new-dir" / "clip.mp4"
            with (
                patch.object(clip_prep.shutil, "which", side_effect=lambda name: name if name == "ffmpeg" else None),
                patch.object(clip_prep.subprocess, "run") as run,
                redirect_stderr(io.StringIO()),
            ):
                self.assertEqual(clip_prep.main([
                    str(input_path), "--preset", "tiktok-9x16", "--captions",
                    "--out", str(output), "--min-free-gb", "0",
                ]), 2)
                run.assert_not_called()
            self.assertFalse(output.parent.exists())

    def test_encode_failure_leaves_no_partial_output_and_success_publishes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()  # the tool resolves the output folder; match it on 8.3 temp paths
            input_path = root / "sample.mp4"
            input_path.touch()
            output = root / "rendered.mp4"
            args = [str(input_path), "--out", str(output), "--min-free-gb", "0"]

            def mocked_ffmpeg(command, *, check):
                self.assertTrue(check)
                dest = Path(command[-1])
                self.assertNotEqual(dest, output)
                self.assertTrue(dest.is_relative_to(root))
                dest.write_bytes(b"synthetic media")
                if fail_run:
                    raise subprocess.CalledProcessError(7, command)

            with (
                patch.object(clip_prep.shutil, "which", return_value="fake-ffmpeg"),
                patch.object(clip_prep.subprocess, "run", side_effect=mocked_ffmpeg),
                redirect_stdout(io.StringIO()),
                redirect_stderr(io.StringIO()),
            ):
                fail_run = True
                self.assertEqual(clip_prep.main(args), 1)
                self.assertFalse(output.exists())
                self.assertEqual(list(root.glob(".clip-prep-*")), [])
                fail_run = False
                self.assertEqual(clip_prep.main(args), 0)
                self.assertEqual(output.read_bytes(), b"synthetic media")

    def test_caption_collision_during_publication_preserves_existing_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            staged_video = root / "stage.mp4"
            staged_caption = root / "stage.srt"
            staged_video.write_bytes(b"synthetic video")
            staged_caption.write_bytes(b"synthetic captions")
            final_video = root / "final.mp4"
            existing_caption = root / "final.srt"
            existing_caption.write_bytes(b"existing captions")

            with self.assertRaises(FileExistsError):
                clip_prep.publish_outputs([(staged_video, final_video), (staged_caption, existing_caption)])
            self.assertFalse(final_video.exists())
            self.assertEqual(existing_caption.read_bytes(), b"existing captions")

    def test_dry_run_outputs_valid_json_plan(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_buf = io.StringIO()
            err_buf = io.StringIO()
            with redirect_stdout(out_buf), redirect_stderr(err_buf):
                code = clip_prep.main([
                    str(Path(tmp) / "sample.mp4"),
                    "--preset", "readme-gif",
                    "--start", "00:00:01",
                    "--duration", "00:00:05",
                    "--min-free-gb", "0",
                    "--dry-run", "--keep-temp",
                ])
            self.assertEqual(code, 0)
            payload = json.loads(out_buf.getvalue())
            self.assertEqual(payload["preset"], "readme-gif")
            self.assertEqual(len(payload["commands"]), 2)
            self.assertFalse(Path(payload["workspacePlaceholder"]).exists())
            self.assertEqual(list(Path(tmp).iterdir()), [])
            self.assertTrue(all("-n" in cmd for cmd in payload["commands"]))


if __name__ == "__main__":
    unittest.main()
