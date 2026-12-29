"""Makes the starter sounds from scratch, so there is nobody else's recording in here."""
import math, random, struct, wave
R = 24000
def save(name, s):
    top = max(map(abs, s)) or 1
    with wave.open(f"sounds/{name}.wav", "wb") as w:
        w.setparams((1, 2, R, 0, "NONE", "")); w.writeframes(b"".join(struct.pack("<h", int(x / top * 24000)) for x in s))
saw = lambda p: 2 * (p % 1) - 1
def tone(sec, freq, shape, vol):
    out, ph = [], 0
    for i in range(int(sec * R)):
        t = i / R; ph += freq(t) / R; out.append(shape(ph) * vol(t))
    return out
def mix(*parts):
    n = max(int(a * R) + len(p) for a, p in parts); out = [0] * n
    for a, p in parts:
        for i, x in enumerate(p): out[int(a * R) + i] += x
    return out
def soft(s, k):
    y, out = 0, []
    for x in s: y += (x - y) * k; out.append(y)
    return out
random.seed(4)
noise = lambda _: random.uniform(-1, 1)
hit = lambda t, d: math.exp(-t / d)
def horn(sec): return mix(*[(0, tone(sec, lambda t, f=f: f * (1 + .02 * math.exp(-t * 20)), saw, lambda t: min(1, t * 60) * min(1, (sec - t) * 25))) for f in (466, 470, 554, 698, 703)])
save("Airhorn", soft(mix((0, horn(.16)), (.2, horn(.16)), (.4, horn(.9))), .45))
def bone(sec, f, drop=0): return soft(tone(sec, lambda t: f * (1 - drop * t / sec) * (1 + .012 * math.sin(t * 38)), saw, lambda t: min(1, t * 18) * min(1, (sec - t) * 12)), .16)
save("Sad trombone", mix((0, bone(.34, 294)), (.38, bone(.34, 277)), (.76, bone(.34, 262)), (1.14, bone(1.2, 247, .09))))
tom = lambda f: tone(.3, lambda t: f * (1 + 1.2 * math.exp(-t * 30)), lambda p: math.sin(p * 6.283), lambda t: hit(t, .08))
save("Ba dum tss", mix((0, tom(150)), (.2, tom(105)), (.48, [x * .5 for x in tone(1.1, lambda t: 1, noise, lambda t: hit(t, .28))]), (.48, tom(70))))
def squeak(a, b, sec): return tone(sec, lambda t: a + (b - a) * math.sin(math.pi * min(1, t / sec * 1.1)) + 25 * math.sin(t * 260), lambda p: math.sin(p * 6.283) + .4 * math.sin(p * 12.566), lambda t: min(1, t * 90) * min(1, (sec - t) * 45))
save("Squeaky toy", mix((0, squeak(900, 1700, .13)), (.18, squeak(800, 1500, .1)), (.36, squeak(950, 1900, .2))))
def fart(sec):
    """A low buzz whose flapping speeds up, slows down and splutters."""
    out, ph, gate = [], 0, 1
    for i in range(int(sec * R)):
        t = i / R; f = 74 + 26 * math.sin(t * 5.5) + 9 * math.sin(t * 31) - 28 * t / sec
        ph += f / R
        if i % 900 == 0: gate = random.uniform(.55, 1) if t < sec * .7 else random.choice((.1, 1, .8))
        flap = max(0, math.sin(ph * 6.283)) ** 3 * 2 - .5
        out.append((flap + random.uniform(-.22, .22) * max(0, flap)) * gate * min(1, t * 50) * min(1, (sec - t) * 9))
    return soft(soft(out, .22), .4)
save("Fart", fart(.95))
