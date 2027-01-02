#!/usr/bin/env python3
"""给一部剧的「旁白：」配音，写到剧集文件夹的 voice/ 里，播放器会自动用上。

安装：pip install qwen-tts soundfile numpy，另外需要 ffmpeg
运行：python tools/voice.py shows/online
      python tools/voice.py shows/online --redo "她失踪26年了。"   重念一句
      python tools/voice.py shows/online --design "四十多岁男性，嗓音沙哑疲惫"
                                          按描述造一个新声音，全部重念

只生成还没有录音的句子，剧本里删掉的句子会连录音一起清掉。
声音、语气和读法在 voice/voice.json 里改：
  ref       照着一段参考录音的声音念（--design 会自动生成），有它时下面两项不起作用。
            只用模型造出来的声音，或者本人同意使用的录音
  speaker   现成音色，如 Uncle_Fu（低沉男声）、Dylan（年轻男声）、Serena（女声）
  style     用一句话描述语气
  tempo     语速倍数，1 是原速，不变调
  speed     每秒最多念几个字，快了就放慢到这个速度，每句快慢一致；悬疑旁白用 4 左右，不写就不管
  pause     句子中间的停顿最多留几秒，默认 0.35；悬疑、抒情的可以放到 0.7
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

MODEL = "Qwen/Qwen3-TTS-12Hz-1.7B-"
REF_TEXT = "她失踪二十六年了。刚刚，她上线了。警察一直在找那个陌生网友，找了二十六年。号码，零零零，幺二三幺。是我。"
MAX_TOKENS = 320  # about 25 seconds; stops a line that fails to end
DEFAULTS = {"speaker": "Uncle_Fu", "style": "低沉克制的旁白，语速自然。", "tempo": 1, "pause": 0.35, "speed": None, "say": {}, "lines": {}}


def narration(show: Path) -> list[str]:
    manifest = show / "show.json" if (show / "show.json").exists() else show / "episodes.json"
    lines: dict[str, None] = {}
    for episode in json.loads(manifest.read_text("utf-8"))["episodes"]:
        for line in (show / episode["file"]).read_text("utf-8").splitlines():
            m = re.match(r"\s*旁白(?:\s*同时)?\s*[：:]\s*(.+?)\s*$", line)
            if m:
                lines[m[1]] = None
    return list(lines)


def trim(wave, rate: int, pause: float = 0.35):
    """Cuts the silence around a line to a breath, and pauses inside it to `pause` seconds."""
    import numpy as np

    longest = round(pause * 100)
    hop = rate // 100
    level = np.array([np.sqrt(np.mean(wave[i:i + hop] ** 2)) for i in range(0, len(wave) - hop, hop)])
    loud = np.flatnonzero(level > level.max() * 0.03)
    start, end = max(0, loud[0] - 4), min(len(level), loud[-1] + 14)
    parts = []
    for a, b in zip(loud, loud[1:]):
        if b - a > longest:
            half = longest // 2
            parts.append(wave[start * hop:(a + half) * hop])
            start = b - half
    out = np.concatenate([*parts, wave[start * hop:end * hop]])
    fade = rate // 50
    out[-fade:] *= np.linspace(1, 0, fade)
    # Same loudness for every line, measured on the spoken part only.
    spoken = np.sqrt(np.mean(level[loud] ** 2))
    gain = min(0.13 / spoken, 0.9 / np.abs(out).max())
    return out * gain


def slowdown(wave, rate: int, text: str, speed: float | None) -> float:
    """Tempo that brings a line down to `speed` characters a second, pauses not counted."""
    import numpy as np

    chars = len(re.findall(r"[\u4e00-\u9fff]", text))
    if not speed or not chars:
        return 1
    hop = rate // 100
    level = np.array([np.sqrt(np.mean(wave[i:i + hop] ** 2)) for i in range(0, len(wave) - hop, hop)])
    # Gaps under a tenth of a second belong to the words around them.
    speaking = np.convolve(level > level.max() * 0.04, np.ones(9), "same") > 0
    return min(1, max(0.8, speed * speaking.sum() / 100 / chars))


def load(kind: str, models: str | None):
    """kind: CustomVoice (ready-made voices), VoiceDesign (from a description) or Base (copies a reference)."""
    import torch
    from qwen_tts import Qwen3TTSModel

    device = "cuda:0" if torch.cuda.is_available() else "cpu"
    source = str(Path(models) / kind) if models else MODEL + kind
    return Qwen3TTSModel.from_pretrained(
        source, device_map=device, dtype=torch.float32 if device == "cpu" else torch.bfloat16
    )


def save(folder: Path, name: str, wave, rate: int, tempo: float = 1) -> float:
    import soundfile as sf

    sf.write(folder / "tmp.wav", wave, rate)
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", folder / "tmp.wav",
         "-af", f"atempo={tempo}", "-b:a", "96k", folder / name],
        check=True,
    )
    (folder / "tmp.wav").unlink()
    return round(len(wave) / rate / tempo, 2)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("show", type=Path)
    ap.add_argument("--redo", action="append", default=[], metavar="原文")
    ap.add_argument("--seed", type=int, default=7, help="换一个数，同一句会念得不一样")
    ap.add_argument("--design", metavar="描述", help="按描述造一个新声音，并用它重念全部旁白")
    ap.add_argument("--models", help="本地模型文件夹，里面分 CustomVoice、VoiceDesign、Base；不写就自动下载")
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
    if args.design:
        import torch

        torch.manual_seed(args.seed)
        waves, rate = load("VoiceDesign", args.models).generate_voice_design(
            text=REF_TEXT, language="Chinese", instruct=args.design, max_new_tokens=MAX_TOKENS
        )
        save(folder, "ref.mp3", trim(waves[0], rate), rate)
        data["ref"] = {"file": "ref.mp3", "text": REF_TEXT, "design": args.design}
        data["lines"] = {}
    todo = [line for line in wanted if line in args.redo or line not in data["lines"]]

    if todo:
        import torch

        ref = data.get("ref")
        model = load("Base" if ref else "CustomVoice", args.models)
        if ref:
            prompt = model.create_voice_clone_prompt(ref_audio=str(folder / ref["file"]), ref_text=ref["text"])
        for line in todo:
            torch.manual_seed(args.seed)
            say = {"text": data["say"].get(line, line), "language": "Chinese", "max_new_tokens": MAX_TOKENS}
            waves, rate = (
                model.generate_voice_clone(**say, voice_clone_prompt=prompt) if ref
                else model.generate_custom_voice(**say, speaker=data["speaker"], instruct=data["style"])
            )
            name = hashlib.sha1(line.encode()).hexdigest()[:10] + ".mp3"
            wave = trim(waves[0], rate, data["pause"])
            tempo = data["tempo"] * slowdown(wave, rate, say["text"], data["speed"])
            data["lines"][line] = {"file": name, "secs": save(folder, name, wave, rate, tempo)}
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
