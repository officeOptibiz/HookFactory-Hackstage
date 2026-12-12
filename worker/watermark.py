"""Watermark audio inaudibil per destinatar (16 biți) + detectare „oarbă” (doar din fișierul găsit).

Metoda (spread-spectrum în timp și frecvență, fără ML):
- banda 1.5–7 kHz e împărțită pseudo-aleator (cheie secretă WATERMARK_KEY) în 17 grupuri de benzi înguste:
  1 grup de „prezență” + câte unul pentru fiecare din cei 16 biți;
- fiecare bandă primește un câștig foarte mic (±1 dB), cu semnul dat de cheie, de bit și de o secvență
  pseudo-aleatoare în timp (un „cip” la ~0.19 s, cu tranziții netede) → inaudibil;
- detectarea: spectrul (log) al fișierului, din care scădem partea fixă a piesei; semnalul fiecărui grup e corelat
  cu secvența de cipuri, la toate decalajele (fișierul poate fi tăiat oriunde): vârful grupului de prezență dă
  decalajul, semnul fiecărui grup de bit la acel decalaj dă bitul; restul decalajelor dau zgomotul → scoruri z.
Rezistă la tăieri, re-encodare MP3 / AAC, mono, schimbări de volum și EQ.

Utilizare:
    python watermark.py embed piesa.mp3 out.mp3 1011001110001101
    python watermark.py detect out.mp3
"""
import hashlib
import os
import subprocess
import sys

import numpy as np

SR = 44100
N_FFT = 2048
HOP = 512
BAND = (1000.0, 9000.0)
N_BITS = 16
GAIN_DB = float(os.getenv("WATERMARK_GAIN_DB", "1.5"))
CHIP = 16           # cadre STFT pe „cip” (~0.19 s): semnul semnăturii se schimbă la fiecare cip
PERIOD = 128        # cipuri în secvența pseudo-aleatoare (~24 s), apoi se repetă
Z_PRESENT = 8.0     # scor z minim al sincronizării (fără candidați) ca să spunem „detectat”
Z_MATCH = 7.0       # scor z minim al celui mai bun candidat


def _key():
    return os.getenv("WATERMARK_KEY", "hookfactory-demo-key")


def _layout():
    """(bin-urile din bandă, grupul fiecărui bin, semnul ±1 al fiecărui bin, secvența de cipuri ±1)."""
    freqs = np.fft.rfftfreq(N_FFT, 1 / SR)
    bins = np.where((freqs >= BAND[0]) & (freqs <= BAND[1]))[0]
    seed = int.from_bytes(hashlib.sha256(_key().encode()).digest()[:8], "big")
    rng = np.random.default_rng(seed)
    groups = rng.permutation(len(bins)) % (N_BITS + 1)       # 0 = prezență, 1..16 = biți
    signs = rng.choice([-1.0, 1.0], size=len(bins))
    chips = rng.choice([-1.0, 1.0], size=PERIOD)
    return bins, groups, signs, chips


def _decode(path, channels):
    p = subprocess.run(["ffmpeg", "-hide_banner", "-v", "error", "-i", str(path), "-vn", "-ac", str(channels),
                        "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True)
    return np.frombuffer(p.stdout, np.float32).reshape(-1, channels)


def _channels(path):
    p = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=channels",
                        "-of", "csv=p=0", str(path)], capture_output=True, text=True)
    try:
        return max(1, min(2, int(p.stdout.strip())))
    except ValueError:
        return 2


def random_bits():
    return "".join(str(b) for b in np.random.default_rng().integers(0, 2, N_BITS))


def _chip_track(n_frames, chips):
    """Semnul (±1) pe fiecare cadru, cu tranziții netede între cipuri (fără „clic” audibil)."""
    raw = chips[(np.arange(n_frames) // CHIP) % PERIOD]
    k = np.hanning(7)
    k /= k.sum()
    return np.convolve(raw, k, mode="same")


def embed(src, dst, bits, bitrate="192k"):
    """Scrie `dst` (mp3) = `src` cu watermark-ul pentru `bits` (șir de 16 caractere 0/1)."""
    if len(bits) != N_BITS or set(bits) - {"0", "1"}:
        raise ValueError("bits trebuie să fie 16 caractere 0/1")
    from scipy.signal import istft, stft
    bins, groups, signs, chips = _layout()
    sym = np.array([1.0] + [1.0 if b == "1" else -1.0 for b in bits])       # prezență + biți
    pattern_db = GAIN_DB * signs * sym[groups]                                # pe bin
    ch = _channels(src)
    x = _decode(src, ch)
    out = []
    for c in range(ch):
        _, _, Z = stft(x[:, c], fs=SR, window="hann", nperseg=N_FFT, noverlap=N_FFT - HOP, boundary="zeros", padded=True)
        ct = _chip_track(Z.shape[1], chips)                                   # ±1 în timp
        gain = 10 ** (np.outer(pattern_db, ct) / 20)                          # (bins, cadre)
        Z[bins, :] *= gain.astype(np.float32)
        _, y = istft(Z, fs=SR, window="hann", nperseg=N_FFT, noverlap=N_FFT - HOP, boundary=True)
        y = y[:len(x)]
        if len(y) < len(x):
            y = np.pad(y, (0, len(x) - len(y)))
        out.append(y)
    y = np.stack(out, axis=1)
    peak = float(np.max(np.abs(y))) if len(y) else 0.0
    if peak > 0.999:                                     # fără clipping
        y *= 0.999 / peak
    subprocess.run(["ffmpeg", "-hide_banner", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", str(ch),
                    "-i", "-", "-c:a", "libmp3lame", "-b:a", bitrate, str(dst)],
                   input=y.astype(np.float32).tobytes(), check=True)
    return dst


def detect(path, candidates=None):
    """{detected, confidence, message_bits, ...} din fișierul găsit (oricare format audio / video).

    `candidates`: opțional, lista message_bits cunoscute (ex. toate watermark-urile piesei) → alege cel mai
    probabil destinatar; mult mai sigur pe fragmente scurte decât citirea bit cu bit."""
    from scipy.signal import stft
    x = _decode(path, 1)[:, 0]
    bins, groups, signs, chips = _layout()
    if len(x) < N_FFT * CHIP * 8:
        return {"detected": False, "confidence": 0.0, "message_bits": None, "reason": "fișier prea scurt"}
    _, _, Z = stft(x, fs=SR, window="hann", nperseg=N_FFT, noverlap=N_FFT - HOP, boundary=None, padded=True)
    L = np.log(np.abs(Z[bins, :]) + 1e-7)                 # (bins, cadre)
    from scipy.ndimage import uniform_filter1d
    L -= uniform_filter1d(L, size=4 * CHIP + 1, axis=1, mode="nearest")   # partea lentă a piesei (note, secțiuni)
    L -= L.mean(axis=0, keepdims=True)                    # și variațiile de volum de la cadru la cadru
    L = np.clip(L, -3 * L.std(), 3 * L.std())
    # semnalul fiecărui grup în timp: media pe bin-urile lui, cu semnele cheii
    G = np.stack([(L[groups == g] * signs[groups == g, None]).mean(axis=0) for g in range(N_BITS + 1)])
    T = G.shape[1]
    ref = np.sign(_chip_track(PERIOD * CHIP, chips))     # o perioadă a secvenței de cipuri, pe cadre
    # corelație circulară cu secvența, pentru toate decalajele posibile (fișierul poate fi tăiat oriunde)
    n = PERIOD * CHIP
    folded = np.zeros((N_BITS + 1, n))
    counts = np.zeros(n)
    for i in range(0, T, n):
        seg = G[:, i:i + n]
        folded[:, :seg.shape[1]] += seg
        counts[:seg.shape[1]] += 1
    folded /= np.maximum(counts, 1)
    R = np.real(np.fft.ifft(np.fft.fft(folded, axis=1) * np.conj(np.fft.fft(ref))[None, :], axis=1))  # (grupuri, decalaj)
    lag = np.arange(n)

    def far_of(tau):                                     # decalajele departe de vârf = zgomotul de referință
        return np.abs((lag - tau + n // 2) % n - n // 2) > 2 * CHIP

    # 1) sincronizare: toate cele 17 grupuri împreună (biții necunoscuți → pătrate), apoi scorul z al vârfului
    Zg = R / (R.std(axis=1, keepdims=True) + 1e-12)
    J = Zg[0] * np.abs(Zg[0]) + (Zg[1:] ** 2).sum(axis=0)
    tau = int(np.argmax(J))
    far = far_of(tau)
    sig = R[:, far].std(axis=1) + 1e-12
    z = R[:, tau] / sig                                  # z[0] = prezență, z[1:] = biți
    bit_z = [float(v) for v in z[1:]]
    bits = "".join("1" if v > 0 else "0" for v in bit_z)
    J_far = J[far]
    z_sync = float((J[tau] - J_far.mean()) / (J_far.std() + 1e-12))
    res = {"z_presence": round(float(z[0]), 2), "z_sync": round(z_sync, 2), "bit_z": [round(v, 2) for v in bit_z]}

    if candidates:
        # 2) potrivire cu watermark-urile cunoscute: scor = prezență + Σ semn(bit) · z, la cel mai bun decalaj
        C = np.array([[1.0] + [1.0 if ch == "1" else -1.0 for ch in c] for c in candidates])   # (k, 17)
        S = C @ (R / sig[:, None])                                                              # (k, decalaje)
        k, t = np.unravel_index(int(np.argmax(S)), S.shape)
        null = S[:, far_of(int(t))].ravel()
        z_match = float((S[k, t] - null.mean()) / (null.std() + 1e-12))
        detected = z_match >= Z_MATCH
        conf = float(np.clip((z_match - 5) / 10, 0, 1)) if detected else 0.0
        return {"detected": bool(detected), "confidence": round(conf, 3),
                "message_bits": candidates[k] if detected else None, "z_match": round(z_match, 2), **res}

    weakest = min(abs(v) for v in bit_z)
    detected = z_sync >= Z_PRESENT and z[0] > 2 and weakest > 1.0
    conf = float(np.clip((z_sync - 6) / 30, 0, 1) * np.clip(weakest / 3, 0, 1)) if detected else 0.0
    return {"detected": bool(detected), "confidence": round(conf, 3), "message_bits": bits if detected else None, **res}


if __name__ == "__main__":
    if sys.argv[1] == "embed":
        embed(sys.argv[2], sys.argv[3], sys.argv[4])
        print("ok", sys.argv[3])
    else:
        print(detect(sys.argv[2], sys.argv[3].split(",") if len(sys.argv) > 3 else None))
