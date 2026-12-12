"""Transcriere cu timestamp pe cuvânt. Provider ales din TRANSCRIBE_PROVIDER=local|openai|none."""
import os

MLX_MODEL = os.getenv("MLX_WHISPER_MODEL", "mlx-community/whisper-large-v3-turbo")


def _local(path):
    import mlx_whisper
    out = mlx_whisper.transcribe(path, path_or_hf_repo=MLX_MODEL, word_timestamps=True)
    return [
        {"w": w["word"].strip(), "start_s": float(w["start"]), "end_s": float(w["end"])}
        for seg in out.get("segments", []) for w in seg.get("words", []) if w["word"].strip()
    ]


def _openai(path):
    from openai import OpenAI
    with open(path, "rb") as f:
        out = OpenAI().audio.transcriptions.create(
            model="whisper-1", file=f, response_format="verbose_json",
            timestamp_granularities=["word"],
        )
    return [
        {"w": w.word.strip(), "start_s": float(w.start), "end_s": float(w.end)}
        for w in (out.words or []) if w.word.strip()
    ]


PROVIDERS = {"local": _local, "openai": _openai, "none": lambda path: []}


def transcribe(path, provider=None):
    provider = provider or os.getenv("TRANSCRIBE_PROVIDER", "local")
    if provider not in PROVIDERS:
        raise ValueError(f"TRANSCRIBE_PROVIDER necunoscut: {provider}")
    words = PROVIDERS[provider](path)
    # garantăm end >= start (whisper mai scoate uneori end < start)
    for w in words:
        w["end_s"] = max(w["end_s"], w["start_s"])
    return provider, words
