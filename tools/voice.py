#!/usr/bin/env python3
"""给一部剧的「旁白：」配音，写到剧集文件夹的 voice/ 里，播放器会自动用上。

安装：pip install qwen-tts soundfile numpy，另外需要 ffmpeg
运行：python tools/voice.py shows/online
      python tools/voice.py shows/online --redo "她失踪26年了。"   重念一句

只生成还没有录音的句子，剧本里删掉的句子会连录音一起清掉。
声音、语气和读法在 voice/voice.json 里改：
  speaker   音色，如 Uncle_Fu（低沉男声）、Dylan（年轻男声）、Serena（女声）
  style     用一句话描述语气
  tempo     语速倍数，1 是原速，不变调
  say       个别句子的读法，键是剧本原文，值是要念的字，比如把号码写成汉字
自己录音也可以：把 mp3 放进 voice/，在 lines 里写上文件名和秒数。
"""
import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

MODEL = "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice"
DEFAULTS = {"speaker": "Uncle_Fu", "style": "低沉克制的旁白，语速自然。", "tempo": 1, "say": {}, "lines": {}}


def narration(show: Path) -> list[str]:
    manifest = show / "show.json" if (show / "show.json").exists() else show / "episodes.json"
    lines: dict[str, None] = {}
    for episode in json.loads(manifest.read_text("utf-8"))["episodes"]:
        for line in (show / episode["file"]).read_text("utf-8").splitlines():
            m = re.match(r"\s*旁白\s*[：:]\s*(.+?)\s*$", line)
            if m:
                lines[m[1]] = None
    return list(lines)


MAX_PAUSE = 35  # hundredths of a second


def trim(wave, rate: int):
    """Cuts the silence around a line to a breath, and shortens long pauses inside it."""
    import numpy as np

    hop = rate // 100
    level = np.array([np.sqrt(np.mean(wave[i:i + hop] ** 2)) for i in range(0, len(wave) - hop, hop)])
    loud = np.flatnonzero(level > level.max() * 0.03)
    start, end = max(0, loud[0] - 4), min(len(level), loud[-1] + 14)
    parts = []
    for a, b in zip(loud, loud[1:]):
        if b - a > MAX_PAUSE:
            half = MAX_PAUSE // 2
            parts.append(wave[start * hop:(a + half) * hop])
            start = b - half
    out = np.concatenate([*parts, wave[start * hop:end * hop]])
    fade = rate // 50
    out[-fade:] *= np.linspace(1, 0, fade)
    # Same loudness for every line, measured on the spoken part only.
    spoken = np.sqrt(np.mean(level[loud] ** 2))
    gain = min(0.13 / spoken, 0.9 / np.abs(out).max())
    return out * gain


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("show", type=Path)
    ap.add_argument("--redo", action="append", default=[], metavar="原文")
    ap.add_argument("--seed", type=int, default=7, help="换一个数，同一句会念得不一样")
    ap.add_argument("--model", default=MODEL, help="模型名或本地文件夹")
    args = ap.parse_args()

    folder = args.show / "voice"
    folder.mkdir(exist_ok=True)
    index = folder / "voice.json"
    data = {**DEFAULTS, **(json.loads(index.read_text("utf-8")) if index.exists() else {})}

    wanted = narration(args.show)
    for line in args.redo:
        if line not in wanted:
            sys.exit(f"剧本里没有这句旁白：{line}")
    data["lines"] = {k: v for k, v in data["lines"].items() if k in wanted}
    todo = [line for line in wanted if line in args.redo or line not in data["lines"]]

    if todo:
        import soundfile as sf
        import torch
        from qwen_tts import Qwen3TTSModel

        device = "cuda:0" if torch.cuda.is_available() else "cpu"
        model = Qwen3TTSModel.from_pretrained(
            args.model, device_map=device, dtype=torch.float32 if device == "cpu" else torch.bfloat16
        )
        for line in todo:
            torch.manual_seed(args.seed)
            waves, rate = model.generate_custom_voice(
                text=data["say"].get(line, line), language="Chinese", speaker=data["speaker"], instruct=data["style"]
            )
            wave = trim(waves[0], rate)
            name = hashlib.sha1(line.encode()).hexdigest()[:10] + ".mp3"
            sf.write(folder / "tmp.wav", wave, rate)
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-i", folder / "tmp.wav",
                 "-af", f"atempo={data['tempo']}", "-b:a", "96k", folder / name],
                check=True,
            )
            (folder / "tmp.wav").unlink()
            data["lines"][line] = {"file": name, "secs": round(len(wave) / rate / data["tempo"], 2)}
            print(f"{data['lines'][line]['secs']:5.2f}s  {line}", flush=True)

    data["lines"] = {line: data["lines"][line] for line in wanted}
    index.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", "utf-8")
    used = {clip["file"] for clip in data["lines"].values()}
    for clip in folder.glob("*.mp3"):
        # Only files this tool named; recordings added by hand are left alone.
        if re.fullmatch(r"[0-9a-f]{10}\.mp3", clip.name) and clip.name not in used:
            clip.unlink()
    print(f"共 {len(wanted)} 句，这次生成 {len(todo)} 句。")


if __name__ == "__main__":
    main()
