"""Hardware-safe media presets tuned for Dell G15 5515 (RTX 3050 4 GB VRAM)."""

PRESETS = {
    "showcase-16x9": {
        "description": "CydeWorks AI 16:9 Veo 3.1 software showcase (1080p H.264, faststart)",
        "width": 1920,
        "height": 1080,
        "fps": 30,
        "crf": 20,
        "video_codec": "libx264",
        "audio_bitrate": "160k",
        "extension": ".mp4",
    },
    "readme-gif": {
        "description": "GitHub README crisp 2-pass palette GIF (960px wide, 15 fps)",
        "width": 960,
        "height": -1,
        "fps": 15,
        "extension": ".gif",
    },
    "tiktok-9x16": {
        "description": "Vertical 1080x1920 clip with optional auto-editor silence cut and faster-whisper int8 captions",
        "width": 1080,
        "height": 1920,
        "fps": 30,
        "crf": 21,
        "video_codec": "libx264",
        "audio_bitrate": "160k",
        "whisper_model": "large-v3-turbo",
        "whisper_compute_type": "int8",
        "extension": ".mp4",
    },
}
