# Score + sound design for the iFolio brag video, written as one piece.
# 120 BPM, A minor. Effects are pitched to the key and share the music's reverb space.
import json, wave
import numpy as np

SR = 48000
DUR = 23.5
N = int(SR * DUR) + SR * 3  # tail room for reverb, trimmed at the end
rng = np.random.default_rng(7)
BEAT = 0.5

def hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)

def t_arr(n):
    return np.arange(n) / SR

def stereo():
    return np.zeros((N, 2))

def add(buf, at, sig, pan=0.0, gain=1.0):
    i = int(round(at * SR))
    if i >= N or i + len(sig) <= 0:
        return
    j0 = max(0, -i)
    s = sig[j0:]
    i = max(0, i)
    s = s[: N - i]
    l = np.cos((pan + 1) * np.pi / 4)
    r = np.sin((pan + 1) * np.pi / 4)
    buf[i : i + len(s), 0] += s * l * gain
    buf[i : i + len(s), 1] += s * r * gain

def onepole_lp(x, fc):
    # fc may be scalar or per-sample array
    fc = np.broadcast_to(np.asarray(fc, dtype=float), x.shape)
    a = np.exp(-2 * np.pi * fc / SR)
    y = np.empty_like(x)
    acc = 0.0
    for k in range(len(x)):
        acc = (1 - a[k]) * x[k] + a[k] * acc
        y[k] = acc
    return y

def hp(x):
    return np.diff(x, prepend=0.0)

# ── events from the recording log ──
log = json.load(open('timeline-log.json'))
types = [e['t'] for e in log if e.get('event') == 'type']
clicks = [e['t'] for e in log if e.get('event') == 'click']
arrivals = {}
prev = None
for e in log:
    if 'event' in e:
        continue
    if e.get('name') != prev:
        arrivals.setdefault(e.get('name'), e['t'])
        prev = e.get('name')
REVEAL = 4.0
LOCK = 17.5
END = 19.88
print('clicks', clicks, 'arrivals', arrivals)

# ── stems ──
pad = stereo(); bass = stereo(); drums = stereo(); arp = stereo(); fx = stereo(); send = stereo()

# Chord plan (start, end, notes, bass root, brightness)
Am9 = [57, 60, 64, 71]
Fmaj7 = [53, 57, 60, 64]
Cadd9 = [55, 60, 62, 64]
G6 = [55, 59, 62, 64]
C69 = [48, 55, 62, 64, 69]
plan = [
    (0.0, 2.0, Am9, 33, 700),
    (2.0, 4.0, Fmaj7, 29, 900),
    (4.0, 6.0, Am9, 33, 2600),
    (6.0, 8.0, Fmaj7, 29, 2600),
    (8.0, 10.0, Cadd9, 36, 2800),
    (10.0, 12.0, G6, 31, 2800),
    (12.0, 14.0, Am9, 33, 3000),
    (14.0, 16.0, Fmaj7, 29, 3000),
    (16.0, LOCK, Cadd9, 36, 3000),
    (LOCK, END, Fmaj7, 29, 650),
    (END, DUR + 2.5, C69, 36, 1500),
]

def pad_voice(freq, n, bright, seed):
    t = t_arr(n)
    out = np.zeros(n)
    r = np.random.default_rng(seed)
    for det in (-0.0018, 0.0018):
        f = freq * (1 + det)
        ph = r.uniform(0, 2 * np.pi)
        lfo = 1 + 0.12 * np.sin(2 * np.pi * r.uniform(0.15, 0.35) * t + ph)
        for k in range(1, 9):
            fk = f * k
            if fk > 9000:
                break
            amp = (1 / k ** 1.5) / (1 + (fk / bright) ** 2)
            out += amp * np.sin(2 * np.pi * fk * t + r.uniform(0, 6.28)) * lfo
    return out

XF = 0.18
for i, (a, b, notes, root, bright) in enumerate(plan):
    s0 = max(0.0, a - XF)
    n = int((b - s0 + XF) * SR)
    env = np.ones(n)
    att = int((XF * 2 if i else 0.6) * SR)
    rel = int(XF * 2 * SR)
    env[:att] = np.linspace(0, 1, att) ** 1.5
    env[-rel:] *= np.linspace(1, 0, rel) ** 1.5
    if a == END:
        env *= np.clip(1 - (t_arr(n) + s0 - 21.6) / 1.9, 0, 1) ** 1.2
    sig = sum(pad_voice(hz(m), n, bright, seed=m * 7 + i) for m in notes) / len(notes)
    add(pad, s0, sig * env, pan=-0.15, gain=0.5)
    add(pad, s0, np.roll(sig, 900) * env, pan=0.15, gain=0.5)

# Kick + sidechain envelope (groove 4.0 → LOCK)
groove_beats = np.arange(REVEAL, LOCK - 1e-6, BEAT)
duck = np.ones(N)
def kick(gain=1.0):
    n = int(0.42 * SR)
    t = t_arr(n)
    f = 44 + 80 * np.exp(-t / 0.032)
    ph = 2 * np.pi * np.cumsum(f) / SR
    s = np.sin(ph) * np.exp(-t / 0.26)
    s[: int(0.003 * SR)] += rng.normal(0, 0.4, int(0.003 * SR)) * np.linspace(1, 0, int(0.003 * SR))
    return s * gain
for b in groove_beats:
    add(drums, b, kick(0.9 if (b - REVEAL) % 2 < 1e-6 else 0.75))
    i = int(b * SR)
    n = int(0.3 * SR)
    duck[i : i + n] = np.minimum(duck[i : i + n], 1 - 0.38 * np.exp(-t_arr(min(n, N - i)) / 0.11))

# Hats: soft 8th ticks from 0.5s (tension), full offbeats in the groove
def hat(dec=0.028, g=1.0):
    n = int(0.12 * SR)
    s = hp(hp(rng.normal(0, 1, n))) * np.exp(-t_arr(n) / dec)
    return s * g * 0.25
for k, b in enumerate(np.arange(0.5, REVEAL - 0.6, 0.25)):
    add(drums, b, hat(0.018, 0.35 if k % 2 else 0.5), pan=0.25)
for b in groove_beats:
    add(drums, b + 0.25, hat(0.04, 1.0), pan=0.2)
    add(drums, b + 0.125, hat(0.015, 0.35), pan=-0.25)
    add(drums, b + 0.375, hat(0.015, 0.45), pan=-0.25)

# Clap on 2 and 4 from bar 4 (6.0s)
def clap():
    n = int(0.25 * SR)
    t = t_arr(n)
    e = np.zeros(n)
    for o in (0, 0.009, 0.018):
        i = int(o * SR)
        e[i:] += np.exp(-(t[: n - i]) / (0.012 if o < 0.018 else 0.09))
    s = hp(rng.normal(0, 1, n))
    s = onepole_lp(s, 3200) * e
    return s * 0.9
for b in groove_beats:
    if b >= 6.0 and int(round((b - REVEAL) / BEAT)) % 2 == 1:
        add(drums, b, clap(), pan=0.05, gain=0.55)
        add(send, b, clap(), gain=0.25)

# Bass: root pulse on 8ths, sidechained, groove only
def bass_note(m, n):
    t = t_arr(n)
    f = hz(m)
    s = np.sin(2 * np.pi * f * t) + 0.35 * np.sin(2 * np.pi * 2 * f * t) + 0.12 * np.sin(2 * np.pi * 3 * f * t)
    env = np.minimum(1, t / 0.006) * np.exp(-t / 0.2)
    return s * env
for a, b, notes, root, bright in plan:
    if a < REVEAL or a >= LOCK:
        continue
    for st in np.arange(a, b - 1e-6, 0.25):
        idx = int(round((st - a) / 0.25))
        m = root + (12 if idx % 4 == 3 else 0)
        add(bass, st, bass_note(m, int(0.24 * SR)), gain=0.9 if idx % 2 == 0 else 0.65)

# Arp plucks (16ths) in the groove; sparse 8ths in the intro
def pluck(m, dec=0.16, g=1.0):
    n = int((dec * 5) * SR)
    t = t_arr(n)
    f = hz(m)
    s = np.sin(2 * np.pi * f * t + 1.1 * np.exp(-t / 0.04) * np.sin(2 * np.pi * 2 * f * t))
    return s * np.minimum(1, t / 0.002) * np.exp(-t / dec) * g
pattern = [0, 2, 1, 3, 2, 1, 3, 2]
for a, b, notes, root, bright in plan:
    if a >= LOCK:
        continue
    tones = sorted(set([n + 12 for n in notes] + [notes[0] + 24]))
    step = 0.125 if a >= REVEAL else 0.25
    for k, st in enumerate(np.arange(a, b - 1e-6, step)):
        if a < REVEAL and st < 0.9:
            continue
        m = tones[pattern[k % 8] % len(tones)]
        vel = [1.0, 0.45, 0.7, 0.5][k % 4]
        g = 0.9 if a >= REVEAL else 0.55
        sig = pluck(m, 0.13, vel * g)
        pan = -0.45 if k % 2 == 0 else 0.45
        add(arp, st, sig, pan=pan)
        add(send, st, sig, gain=0.35)

# Riser + reverse cymbal into the reveal (from the Unlock click)
rs = clicks[1] if len(clicks) > 1 else 2.9
n = int((REVEAL - rs) * SR)
t = t_arr(n)
u = t / t[-1]
noise = rng.normal(0, 1, n)
riser = onepole_lp(noise, 250 * (6000 / 250) ** u) * (u ** 2.2)
gl = 2 * np.pi * np.cumsum(hz(57) * 2 ** (2 * u)) / SR
riser += 0.35 * np.sin(gl) * (u ** 2) * (1 + 0.3 * np.sin(2 * np.pi * (4 + 10 * u) * t))
riser[-int(0.004 * SR) :] *= np.linspace(1, 0, int(0.004 * SR))
add(fx, rs, riser, gain=0.3)
add(send, rs, riser, gain=0.2)

# Impact on the reveal: sub drop + Am(add9) stab
n = int(1.8 * SR)
t = t_arr(n)
f = 40 + 34 * np.exp(-t / 0.25)
boom = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.75) * np.minimum(1, t / 0.004)
add(fx, REVEAL, boom, gain=0.62)
for m in [57, 64, 69, 71, 76]:
    st = pluck(m, 0.5, 0.5)
    add(fx, REVEAL, st, pan=(m - 66) / 14, gain=0.55)
    add(send, REVEAL, st, gain=0.6)

# UI sounds: typing ticks, mouse clicks (pitched to A/E), page whooshes
def tick(m, g):
    n = int(0.05 * SR)
    t = t_arr(n)
    s = hp(rng.normal(0, 1, n)) * np.exp(-t / 0.0035) * 0.6 + np.sin(2 * np.pi * hz(m) * t) * np.exp(-t / 0.012)
    return s * g
for k, tt in enumerate(types):
    s = tick([93, 88, 91, 88][k % 4], 0.5 + 0.2 * rng.random())
    add(fx, tt, s, pan=0.3, gain=0.07)
    add(send, tt, s, gain=0.05)
def click_snd():
    n = int(0.08 * SR)
    t = t_arr(n)
    s = np.sin(2 * np.pi * hz(81) * t) * np.exp(-t / 0.012) + 0.6 * np.sin(2 * np.pi * hz(69) * t) * np.exp(-t / 0.03)
    s[: int(0.002 * SR)] += rng.normal(0, 0.5, int(0.002 * SR))
    return s
for c in clicks:
    if abs(c - LOCK) < 0.01:
        continue
    add(fx, c, click_snd(), pan=0.1, gain=0.12)
    add(send, c, click_snd(), gain=0.1)
def whoosh():
    n = int(0.45 * SR)
    t = t_arr(n)
    u = t / t[-1]
    shape = np.sin(np.pi * u) ** 2
    s = onepole_lp(rng.normal(0, 1, n), 400 + 2600 * np.sin(np.pi * u))
    return s * shape
for name in ('Positions', 'Transactions', 'Income'):
    if name in arrivals:
        add(fx, arrivals[name] - 0.2, whoosh(), pan=-0.2, gain=0.09)
        add(send, arrivals[name] - 0.2, whoosh(), gain=0.06)

# Lock: low thunk on A + metallic latch, music drops out
n = int(1.2 * SR)
t = t_arr(n)
thunk = np.sin(2 * np.pi * np.cumsum(hz(45) * (1 + 0.5 * np.exp(-t / 0.03))) / SR) * np.exp(-t / 0.22)
thunk += 0.6 * np.sin(2 * np.pi * hz(33) * t) * np.exp(-t / 0.5)
add(fx, LOCK, thunk * np.minimum(1, t / 0.002), gain=0.42)
for o, g in ((0.0, 1.0), (0.055, 0.6)):
    n = int(0.2 * SR)
    t = t_arr(n)
    latch = sum(np.sin(2 * np.pi * f * t) * np.exp(-t / d) for f, d in ((2093, 0.05), (3322, 0.03), (4699, 0.02)))
    latch += hp(rng.normal(0, 1, n)) * np.exp(-t / 0.004) * 1.5
    add(fx, LOCK + o, latch * g, pan=0.15, gain=0.06)
    add(send, LOCK + o, latch * g, gain=0.1)

# End card: bell motif over the final chord
for tt, m, g in ((END, 76, 1.0), (END + 0.25, 79, 0.8), (END + 0.5, 81, 0.9), (END + 1.0, 88, 0.55)):
    n = int(3.0 * SR)
    t = t_arr(n)
    f = hz(m)
    bell = np.sin(2 * np.pi * f * t + 2.2 * np.exp(-t / 0.35) * np.sin(2 * np.pi * 3.5 * f * t)) * np.exp(-t / 1.1)
    bell *= np.minimum(1, t / 0.003) * g
    add(fx, tt, bell, pan=(m - 80) / 16, gain=0.09)
    add(send, tt, bell, gain=0.18)
n = int(3.4 * SR)
t = t_arr(n)
sub = np.sin(2 * np.pi * hz(36) * t) * np.exp(-t / 1.4) * np.minimum(1, t / 0.08)
add(fx, END, sub, gain=0.3)

# ── reverb: one shared space (synthetic stereo IR, convolved by FFT) ──
ir_n = int(2.4 * SR)
irt = t_arr(ir_n)
ir = rng.normal(0, 1, (ir_n, 2)) * np.exp(-irt / 0.42)[:, None]
ir[: int(0.018 * SR)] = 0
for c in range(2):
    ir[:, c] = onepole_lp(ir[:, c], 5200)
ir /= np.sqrt((ir ** 2).sum(axis=0))
L = 1 << int(np.ceil(np.log2(N + ir_n)))
send_in = send + 0.12 * pad + 0.06 * arp
wet = np.zeros_like(send)
for c in range(2):
    y = np.fft.irfft(np.fft.rfft(send_in[:, c], L) * np.fft.rfft(ir[:, c], L), L)[:N]
    wet[:, c] = y

# ── mix ──
pad *= duck[:, None]
bass *= duck[:, None]
bass_lp = np.stack([onepole_lp(bass[:, c], 900) for c in range(2)], axis=1)
mix = 0.30 * pad + 0.42 * bass_lp + 0.55 * drums + 0.16 * arp + 1.0 * fx + 0.55 * wet
# gentle bus glue + soft clip
mix /= np.max(np.abs(mix)) + 1e-9
mix = np.tanh(mix * 1.35) / np.tanh(1.35)
end_n = int(DUR * SR)
mix = mix[:end_n]
fade = int(0.25 * SR)
mix[-fade:] *= np.linspace(1, 0, fade)[:, None] ** 2
mix[: int(0.01 * SR)] *= np.linspace(0, 1, int(0.01 * SR))[:, None]
mix *= 10 ** (-1.0 / 20) / np.max(np.abs(mix))
rms = np.sqrt(np.mean(mix ** 2))
print('peak -1 dBFS, rms dBFS %.1f' % (20 * np.log10(rms)))
pcm = (mix * 32767).astype('<i2')
with wave.open('music.wav', 'wb') as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm.tobytes())
print('wrote music.wav', len(mix) / SR, 's')
