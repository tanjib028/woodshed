"""Builds public/samples from openly licensed recordings (see README). macOS only (uses afconvert); needs numpy.
Usage: python build-samples.py <download-cache-dir>
Only mixing, trimming, levelling and fades are applied: no synthesis."""
import json, subprocess, sys, urllib.parse, urllib.request, wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np

CACHE = Path(sys.argv[1]); CACHE.mkdir(parents=True, exist_ok=True)
OUT = Path(__file__).resolve().parent.parent / "public" / "samples"
RATE = 44100

def fetch(repo, path):
    dst = CACHE / (repo.split("/")[1] + "__" + path.replace("/", "_"))
    if not dst.exists():
        url = f"https://raw.githubusercontent.com/{repo}/HEAD/{urllib.parse.quote(path)}"
        data = urllib.request.urlopen(url, timeout=60).read()
        part = dst.with_suffix(".part"); part.write_bytes(data); part.rename(dst)
    return dst

def load(path):
    wav = path.with_suffix(".tmp.wav")
    subprocess.run(["afconvert", "-f", "WAVE", "-d", f"LEI16@{RATE}", str(path), str(wav)], check=True)
    with wave.open(str(wav)) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), "<i2").reshape(-1, w.getnchannels()) / 32768
    wav.unlink()
    return x

def trim(x, seconds):
    env = np.abs(x).max(axis=1)
    start = max(0, int(np.argmax(env > env.max() * 0.02)) - int(0.002 * RATE))
    x = x[start:start + int(seconds * RATE)].copy()
    fade_in, fade_out = int(0.001 * RATE), min(len(x) // 3, int(0.5 * RATE))
    x[:fade_in] *= np.linspace(0, 1, fade_in)[:, None]
    x[-fade_out:] *= (np.linspace(1, 0, fade_out) ** 2)[:, None]
    return x

def save(x, name):
    wav, dst = CACHE / "out.wav", OUT / f"{name}.flac"
    dst.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(wav), "wb") as w:
        w.setnchannels(x.shape[1]); w.setsampwidth(2); w.setframerate(RATE)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
    subprocess.run(["afconvert", "-f", "flac", "-d", "flac", str(wav), str(dst)], check=True)
    return f"{name}.flac"

def pitch(x, key):
    """Measured offset from the expected key, in cents (search +-1.5 octaves)."""
    y = x.mean(axis=1)[int(.15 * RATE):int(.15 * RATE) + 32768]
    spec = np.abs(np.fft.rfft(y * np.hanning(len(y)), 1 << 18))
    freqs = np.fft.rfftfreq(1 << 18, 1 / RATE)
    cents = np.arange(-1800, 1801, 5)
    score = [sum(np.log(1e-6 + np.interp(440 * 2 ** ((key - 69 + c / 100) / 12) * h, freqs, spec)) for h in range(1, 6)) for c in cents]
    return int(cents[int(np.argmax(score))])

KIT = "sfzinstruments/DrumGizmo.MuldjordKit"
OH, ROOM = ("OHL", "OHR"), ("AmbL", "AmbR")
# piece: recorded piece, close mics, overhead level, room level, peak level, seconds
DRUMS = {
    "kick":  ("KdrumR", {"KdrumR": 1}, .25, .2, .95, .9),
    "snare": ("Snare", {"Snare_top": 1, "Snare_bottom": .45}, .45, .25, .9, 1.2),
    "htom":  ("Tom1", {"Tom1": 1}, .4, .25, .85, 1.8),
    "ltom":  ("Tom4", {"Tom4": 1}, .4, .25, .9, 2),
    "hat":   ("HihatClosed", {"Hihat": .8}, .6, .1, .4, .6),
    "open":  ("HihatOpen", {"Hihat": .7}, .7, .15, .45, 2),
    "ride":  ("RideR", {"RideR": .6}, .8, .15, .4, 3),
    "bell":  ("RideRBell", {"RideR": .8}, .6, .15, .45, 2.5),
    "crash": ("CrashL", {}, 1, .3, .6, 4),
    "china": ("China", {}, 1, .3, .55, 3),
}
tree = json.load(urllib.request.urlopen(f"https://api.github.com/repos/{KIT}/git/trees/HEAD?recursive=1", timeout=60))["tree"]
kit_files = {x["path"] for x in tree}
source = lambda piece, n, mic: f"DrumGizmo/MuldjordKit/Samples/{piece}/{n}-{piece}-{mic}.flac"
chosen = {}
for name_, (piece, close, *_rest) in DRUMS.items():
    mics = [*close, *OH, *ROOM]
    takes = [n for n in range(1, 99) if all(source(piece, n, m) in kit_files for m in mics)]
    mid = int(len(takes) * .4)
    chosen[name_] = (mics, takes[-4:], takes[max(0, mid - 1):mid + 1])      # numbered from soft to loud
with ThreadPoolExecutor(12) as pool:
    list(pool.map(lambda f: fetch(KIT, f), [source(DRUMS[k][0], n, m) for k, (mics, l, q) in chosen.items() for n in l + q for m in mics]))

manifest = {"drums": {}}
for name_, (piece, close, oh, room, level, secs) in DRUMS.items():
    mics, loud, soft = chosen[name_]
    wave_of = lambda n, m: load(fetch(KIT, source(piece, n, m))).mean(axis=1)
    peak = {m: max(np.abs(wave_of(n, m)).max() for n in loud) for m in mics}
    # left and right of a pair share one gain, so the stereo picture is kept
    for l, r in (OH, ROOM): peak[l] = peak[r] = max(peak[l], peak[r])
    takes = {}
    for layer, numbers in (("loud", loud), ("soft", soft)):
        for n in numbers:
            x = {m: wave_of(n, m) / peak[m] for m in mics}
            size = min(map(len, x.values())); mix = np.zeros((size, 2)); first = None
            for m, g in close.items():
                y = x[m][:size]
                if first is None: first = y
                elif np.dot(first[:RATE // 5], y[:RATE // 5]) < 0: y = -y     # under-snare mic faces the other way
                mix += (g * y)[:, None]
            for side in (0, 1): mix[:, side] += oh * x[OH[side]][:size] + room * x[ROOM[side]][:size]
            takes.setdefault(layer, []).append(trim(mix, secs))
    gain = level / max(np.abs(t).max() for t in takes["loud"])   # one gain keeps real dynamics
    print(name_, loud, soft, {l: [round(float(np.abs(t * gain).max()), 2) for t in ts] for l, ts in takes.items()})
    manifest["drums"][name_] = {l: [save(t * gain, f"drums/{name_}-{l}-{i+1}") for i, t in enumerate(ts)] for l, ts in takes.items()}

NAMES = "C C# D D# E F F# G G# A A# B".split()
name = lambda k: f"{NAMES[k % 12]}{k // 12 - 1}"
import re
def sfz(repo, path):
    text, zones, key = fetch(repo, path).read_text().replace("\r", ""), {}, None
    for line in text.splitlines():
        if m := re.search(r"(?:pitch_keycenter|(?<!\w)key)=(\d+)", line): key = int(m[1])
        if m := re.search(r"sample=(.+\.flac)", line): zones[key] = m[1].strip()
    return zones
PITCHED = {
    "bass": ("freepats/electric-bass-YR", "PickedBassYR 20190930.sfz", 3.5, 0, 127),
    "acoustic": ("freepats/spanish-classical-guitar", "SpanishClassicalGuitar-20190618.sfz", 4, 40, 79),
    "electric": ("freepats/electric-guitar-FSBS-clean", "EGuitarFSBS-clean bridge small 20260807.sfz", 5, 36, 80),
}
for inst, (repo, path, secs, lo, hi) in PITCHED.items():
    manifest[inst] = {}
    for key, src in sorted(sfz(repo, path).items()):
        if not lo <= key <= hi: continue
        x = trim(load(fetch(repo, src)).mean(axis=1, keepdims=True), secs)
        rms = np.sqrt((x[:RATE] ** 2).mean())
        x *= min(.11 / rms, .95 / np.abs(x).max())
        print(inst, key, name(key), f"{pitch(x, key):+d} cents", f"{len(x)/RATE:.1f}s")
        manifest[inst][key] = save(x, f"{inst}/{key}")

midi = lambda n: NAMES.index(n[:-1]) + 12 * (int(n[-1]) + 1)
def level(x, target):
    return x * min(target / np.sqrt((x[:RATE] ** 2).mean()), .95 / np.abs(x).max())

HEAVY = "freepats/electric-guitar-FSBS-dist2"
paths = [x["path"] for x in json.load(urllib.request.urlopen(f"https://api.github.com/repos/{HEAVY}/git/trees/HEAD?recursive=1", timeout=60))["tree"]]
notes = sorted((midi(m[1]), p) for p in paths if (m := re.match(r"samples/bridge/([A-G]#?\d)_s\d_0\d\.flac$", p)))
notes = [(k, p) for k, p in notes if 36 <= k <= 77]
PIANO = "sfzinstruments/SalamanderGrandPiano"
keys = [(k, f"Samples/{name(k)}v12.flac") for k in range(33, 88, 3)]
with ThreadPoolExecutor(12) as pool:
    list(pool.map(lambda a: fetch(*a), [(HEAVY, p) for _, p in notes] + [(PIANO, p) for _, p in keys]))
manifest["heavy"], manifest["piano"] = {}, {}
for key, src in notes:
    takes = manifest["heavy"].setdefault(key, [])
    x = level(trim(load(fetch(HEAVY, src)).mean(axis=1, keepdims=True), 4), .13)
    if not takes: print("heavy", key, name(key), f"{pitch(x, key):+d} cents")
    takes.append(save(x, f"heavy/{key}-{len(takes) + 1}"))
for key, src in keys:
    x = level(trim(load(fetch(PIANO, src)), 5), .09)
    print("piano", key, name(key), f"{pitch(x, key):+d} cents")
    manifest["piano"][key] = save(x, f"piano/{key}")
(OUT / "manifest.json").write_text(json.dumps(manifest, indent=1))
