"""Thumbnail-uri pentru clipuri: un JPG 9:16 (540 px lățime) din primele secunde, cu textul hook-ului pe ecran.

ffmpeg `thumbnail` alege cadrul cel mai reprezentativ dintr-o fereastră (evită cadrele de tranziție / negre).
Merge și direct pe un URL semnat (ffmpeg citește doar bucata de care are nevoie).
"""
import subprocess

WIDTH = 540


def make(video, out, start=0.6, window=2.4):
    """video (cale sau URL) → out .jpg. Întoarce out."""
    vf = f"thumbnail=n=48,scale={WIDTH}:-2:flags=lanczos"
    cmd = ["ffmpeg", "-y", "-v", "error", "-ss", f"{start}", "-t", f"{window}", "-i", str(video),
           "-vf", vf, "-frames:v", "1", "-q:v", "3", str(out)]
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    if p.returncode or not __import__("os").path.exists(out):
        # clip foarte scurt / seek imposibil: primul cadru
        p = subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(video), "-vf", f"scale={WIDTH}:-2",
                            "-frames:v", "1", "-q:v", "3", str(out)], capture_output=True, text=True, timeout=120)
        if p.returncode:
            raise RuntimeError(f"thumbnail: {p.stderr[-300:]}")
    return out
