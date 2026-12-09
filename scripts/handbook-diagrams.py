#!/usr/bin/env python3
"""Draws the Handbook's SOP diagrams as SVG (docs/handbook/images/*.svg).

The pictures carry numbers and ticks only, no words, so one picture serves the
Chinese and the English version of an article. Render to PNG with
scripts/handbook-diagrams.sh.
"""
import os

OUT = os.path.join(os.path.dirname(__file__), '..', 'docs', 'handbook', 'images')
INK, RED, GREEN, AMBER, PALE, GREY, BLUE = '#3D2B1F', '#C0392B', '#2E7D4F', '#C4813A', '#F5F0E8', '#B8AA98', '#4A90C2'
ST = f'stroke="{INK}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"'


def svg(name, w, h, body):
    defs = f'''<defs>
<marker id="ah" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="{AMBER}"/></marker>
</defs>'''
    doc = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" '
           f'font-family="Helvetica, Arial, sans-serif">{defs}<rect width="{w}" height="{h}" fill="#fff"/>{body}</svg>')
    with open(os.path.join(OUT, name + '.svg'), 'w') as f:
        f.write(doc)


def panel(x, y, w, h, n=None):
    s = f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="24" fill="{PALE}"/>'
    if n is not None:
        s += (f'<circle cx="{x + 44}" cy="{y + 44}" r="28" fill="{INK}"/>'
              f'<text x="{x + 44}" y="{y + 56}" font-size="34" font-weight="700" fill="#fff" text-anchor="middle">{n}</text>')
    return s


def tick(cx, cy, r=34):
    return (f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{GREEN}"/>'
            f'<path d="M{cx - r * .45} {cy + r * .02}l{r * .3} {r * .32}l{r * .6} -{r * .62}" fill="none" stroke="#fff" stroke-width="{r * .2}" stroke-linecap="round" stroke-linejoin="round"/>')


def cross(cx, cy, r=34):
    d = r * .38
    return (f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{RED}"/>'
            f'<path d="M{cx - d} {cy - d}L{cx + d} {cy + d}M{cx + d} {cy - d}L{cx - d} {cy + d}" stroke="#fff" stroke-width="{r * .2}" stroke-linecap="round"/>')


def arrow(x1, y1, x2, y2, w=8, both=False):
    start = ' marker-start="url(#ah)"' if both else ''
    return f'<path d="M{x1} {y1}L{x2} {y2}" stroke="{AMBER}" stroke-width="{w}" stroke-linecap="round" fill="none" marker-end="url(#ah)"{start}/>'


def flame(cx, base, s=1.0):
    def p(scale, fill):
        k = s * scale
        return (f'<path d="M{cx} {base}c{-60 * k} 0 {-78 * k} {-52 * k} {-48 * k} {-104 * k}c{8 * k} {26 * k} {22 * k} {30 * k} {30 * k} {22 * k}'
                f'c{-14 * k} {-52 * k} {14 * k} {-92 * k} {40 * k} {-108 * k}c{-4 * k} {40 * k} {58 * k} {70 * k} {58 * k} {128 * k}'
                f'c0 {40 * k} {-34 * k} {62 * k} {-80 * k} {62 * k}z" fill="{fill}"/>')
    return p(1, '#E8732C') + p(.55, '#F6C445')


def extinguisher(x, y, pin=True, squeezed=False):
    """Body top-left at (x, y); about 110 wide, 300 tall, hose leaving to the right."""
    lever = f'M{x + 40} {y + 22}L{x + 122} {y + (30 if squeezed else 6)}'
    s = f'<rect x="{x}" y="{y + 70}" width="110" height="230" rx="30" fill="{RED}" {ST}/>'
    s += f'<rect x="{x + 22}" y="{y + 150}" width="66" height="74" rx="8" fill="#fff" opacity=".9"/>'
    s += f'<rect x="{x + 36}" y="{y + 38}" width="38" height="34" fill="{GREY}" {ST}/>'
    s += f'<path d="{lever}" fill="none" {ST}/>'
    s += f'<path d="M{x + 40} {y + 40}L{x + 118} {y + 40}" fill="none" {ST}/>'
    s += f'<circle cx="{x + 12}" cy="{y + 54}" r="15" fill="#fff" {ST}/>'
    if pin:
        s += f'<path d="M{x + 66} {y + 31}h26" stroke="{AMBER}" stroke-width="8" stroke-linecap="round"/><circle cx="{x + 106}" cy="{y + 31}" r="13" fill="none" stroke="{AMBER}" stroke-width="7"/>'
    return s


def hose(x, y, tx, ty):
    """From the valve of an extinguisher at (x, y) to a nozzle ending at (tx, ty)."""
    return (f'<path d="M{x + 74} {y + 56}C{x + 170} {y + 60} {x + 120} {ty + 60} {tx - 46} {ty}" fill="none" stroke="{INK}" stroke-width="14" stroke-linecap="round"/>'
            f'<path d="M{tx - 50} {ty}L{tx} {ty}" stroke="{INK}" stroke-width="22" stroke-linecap="round"/>')


def spray(x, y, length=110, spread=44):
    return f'<path d="M{x} {y}L{x + length} {y - spread}L{x + length} {y + spread}z" fill="#DDE7EE" stroke="{GREY}" stroke-width="3" stroke-dasharray="3 9"/>'


# 1. Using a fire extinguisher: pull, aim, squeeze, sweep -------------------------------------
def extinguisher_use():
    W, PW, PH = 1280, 290, 480
    b = ''
    for i in range(4):
        x = 30 + i * (PW + 20)
        b += panel(x, 30, PW, PH, i + 1)
    # 1 pull the pin
    x = 30
    b += extinguisher(x + 60, 130, pin=False)
    b += f'<path d="M{x + 196} {161}h26" stroke="{AMBER}" stroke-width="8" stroke-linecap="round"/><circle cx="{x + 236}" cy="161" r="13" fill="none" stroke="{AMBER}" stroke-width="7"/>'
    b += arrow(x + 150, 112, x + 232, 112)
    # 2 aim at the base of the fire
    x = 30 + 310
    b += extinguisher(x + 24, 130, pin=False) + hose(x + 24, 130, x + 170, 400)
    b += flame(x + 236, 440, .62)
    b += f'<circle cx="{x + 236}" cy="426" r="22" fill="none" stroke="{GREEN}" stroke-width="6"/><path d="M{x + 236} 394v64M{x + 204} 426h64" stroke="{GREEN}" stroke-width="5"/>'
    b += cross(x + 236, 316, 20)
    # 3 squeeze the lever
    x = 30 + 620
    b += extinguisher(x + 24, 130, pin=False, squeezed=True) + hose(x + 24, 130, x + 150, 400)
    b += arrow(x + 120, 92, x + 120, 124) + arrow(x + 120, 206, x + 120, 178)
    b += spray(x + 152, 400, 110, 40)
    # 4 sweep from side to side
    x = 30 + 930
    b += extinguisher(x + 24, 130, pin=False, squeezed=True) + hose(x + 24, 130, x + 140, 380)
    b += flame(x + 228, 440, .5)
    b += f'<path d="M{x + 142} 380L{x + 262} 360L{x + 262} 446L{x + 150} 392z" fill="#DDE7EE" stroke="{GREY}" stroke-width="3" stroke-dasharray="3 9" opacity=".85"/>'
    b += arrow(x + 176, 474, x + 270, 474, both=True)
    svg('extinguisher-use', W, 540, b)


# 2. Reading the pressure gauge -------------------------------------------------------------
def gauge(cx, cy, needle_deg):
    import math
    r = 96
    def arc(a1, a2, color):
        x1, y1 = cx + r * math.cos(math.radians(a1)), cy + r * math.sin(math.radians(a1))
        x2, y2 = cx + r * math.cos(math.radians(a2)), cy + r * math.sin(math.radians(a2))
        return f'<path d="M{x1:.1f} {y1:.1f}A{r} {r} 0 0 1 {x2:.1f} {y2:.1f}" fill="none" stroke="{color}" stroke-width="26"/>'
    s = f'<circle cx="{cx}" cy="{cy}" r="{r + 30}" fill="#fff" {ST}/>'
    s += arc(200, 250, RED) + arc(250, 290, GREEN) + arc(290, 340, RED)
    nx, ny = cx + 84 * math.cos(math.radians(needle_deg)), cy + 84 * math.sin(math.radians(needle_deg))
    s += f'<path d="M{cx} {cy}L{nx:.1f} {ny:.1f}" stroke="{INK}" stroke-width="9" stroke-linecap="round"/><circle cx="{cx}" cy="{cy}" r="13" fill="{INK}"/>'
    return s


def extinguisher_gauge():
    b = ''
    for i, (deg, ok) in enumerate([(270, True), (222, False), (318, False)]):
        x = 30 + i * 330
        b += panel(x, 30, 310, 400)
        b += gauge(x + 155, 210, deg)
        b += (tick if ok else cross)(x + 155, 372)
    svg('extinguisher-gauge', 1030, 460, b)


# 3. Exit sign and emergency light: press the test button ------------------------------------
def emergency_light():
    b = panel(30, 30, 470, 400, 1) + panel(520, 30, 470, 400, 2)
    for x, lit in ((30, False), (520, True)):
        # exit sign: green box, door and arrow
        b += f'<rect x="{x + 120}" y="70" width="230" height="96" rx="12" fill="{GREEN if lit else GREY}" {ST}/>'
        b += f'<rect x="{x + 270}" y="88" width="44" height="62" fill="#fff"/><path d="M{x + 160} 119h74" stroke="#fff" stroke-width="12" stroke-linecap="round"/><path d="M{x + 212} 97l26 22l-26 22" fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>'
        # twin-spot emergency light
        b += f'<rect x="{x + 150}" y="250" width="170" height="110" rx="14" fill="#fff" {ST}/>'
        for lx in (x + 150, x + 320):
            b += f'<circle cx="{lx}" cy="232" r="34" fill="{"#F6C445" if lit else "#fff"}" {ST}/>'
            if lit:
                d = -1 if lx < x + 235 else 1
                b += f'<path d="M{lx + d * 30} 262l{d * 60} 90M{lx + d * 8} 270l{d * 22} 100M{lx + d * 44} 244l{d * 76} 50" stroke="#F6C445" stroke-width="7" stroke-linecap="round"/>'
        b += f'<circle cx="{x + 286}" cy="330" r="13" fill="{RED}" stroke="{INK}" stroke-width="4"/>'
    b += arrow(30 + 400, 400, 30 + 306, 344)
    b += f'<circle cx="{30 + 286}" cy="330" r="26" fill="none" stroke="{AMBER}" stroke-width="6" stroke-dasharray="6 8"/>'
    b += tick(520 + 420, 380, 28)
    svg('emergency-light-test', 1020, 460, b)


# 4. Escape route: clear and blocked ----------------------------------------------------------
def door(x, y):
    return (f'<rect x="{x}" y="{y}" width="150" height="250" fill="#fff" {ST}/>'
            f'<circle cx="{x + 122}" cy="{y + 130}" r="9" fill="{INK}"/>'
            f'<rect x="{x + 30}" y="{y - 52}" width="90" height="38" rx="6" fill="{GREEN}"/>'
            f'<path d="M{x + 50} {y - 33}h40" stroke="#fff" stroke-width="7" stroke-linecap="round"/><path d="M{x + 80} {y - 44}l13 11l-13 11" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>')


def box(x, y, w, h):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="#D9B88A" {ST}/><path d="M{x} {y + h * .32}h{w}M{x + w / 2} {y}v{h * .32}" stroke="{INK}" stroke-width="5"/>'


def escape_route():
    b = panel(30, 30, 470, 430) + panel(520, 30, 470, 430)
    for x in (30, 520):
        b += f'<path d="M{x + 30} 390h410" stroke="{INK}" stroke-width="6" stroke-linecap="round"/>'
        b += door(x + 250, 140)
    b += arrow(90, 350, 262, 350, w=12)
    b += tick(100, 100)
    x = 520
    b += box(x + 150, 290, 110, 100) + box(x + 190, 200, 100, 90) + box(x + 268, 300, 96, 90)
    b += f'<rect x="{x + 96}" y="250" width="44" height="140" rx="10" fill="{BLUE}" {ST}/><rect x="{x + 108}" y="226" width="20" height="26" fill="{GREY}" {ST}/>'
    b += cross(x + 70, 100)
    svg('escape-route', 1020, 490, b)


# 5. Gas cylinder: check the joints with soapy water -----------------------------------------
def cylinder(x, y):
    return (f'<rect x="{x}" y="{y + 60}" width="150" height="250" rx="40" fill="#8FA3AD" {ST}/>'
            f'<path d="M{x + 30} {y + 62}v-34h90v34" fill="none" {ST}/>'
            f'<rect x="{x + 58}" y="{y + 18}" width="34" height="42" fill="{GREY}" {ST}/>'
            f'<circle cx="{x + 75}" cy="{y + 4}" r="26" fill="{AMBER}" {ST}/>'
            f'<path d="M{x + 100} {y + 4}C{x + 190} {y + 4} {x + 170} {y + 120} {x + 250} {y + 120}" fill="none" stroke="#E8732C" stroke-width="13" stroke-linecap="round"/>')


def bubbles(cx, cy):
    s = ''
    for dx, dy, r in ((0, 0, 17), (26, -18, 12), (-22, -20, 10), (8, -40, 14), (-10, 26, 9), (34, 10, 8)):
        s += f'<circle cx="{cx + dx}" cy="{cy + dy}" r="{r}" fill="#EAF4FB" stroke="{BLUE}" stroke-width="4"/>'
    return s


def gas_leak_check():
    b = ''
    for i in range(3):
        b += panel(30 + i * 330, 30, 310, 440, i + 1 if i == 0 else None)
    # 1 brush soapy water on the joints
    x = 30
    b += cylinder(x + 40, 130)
    b += f'<path d="M{x + 250} 96l-74 44" {ST}/><path d="M{x + 176} 140l-26 4l12 22z" fill="{BLUE}" stroke="{INK}" stroke-width="4"/>'
    b += f'<path d="M{x + 232} 196c0 14 -20 14 -20 0c0 -10 10 -18 10 -26c0 8 10 16 10 26z" fill="{BLUE}"/>'
    b += f'<circle cx="{x + 115}" cy="134" r="46" fill="none" stroke="{AMBER}" stroke-width="6" stroke-dasharray="6 8"/>'
    # 2 bubbles = leak
    x = 360
    b += cylinder(x + 40, 130) + bubbles(x + 122, 126) + cross(x + 250, 410)
    # 3 no bubbles = sound
    x = 690
    b += cylinder(x + 40, 130) + tick(x + 250, 410)
    svg('gas-leak-check', 1030, 500, b)


# 6. Signs of pests ---------------------------------------------------------------------------
def pest_signs():
    b = ''
    for i in range(4):
        b += panel(30 + i * 250, 30, 230, 260, i + 1)
    # 1 droppings
    x = 30
    for dx, dy, rot in ((70, 150, 20), (110, 190, -30), (150, 140, 60), (95, 225, 10), (165, 205, -50), (130, 100, 35)):
        b += f'<ellipse cx="{x + dx}" cy="{dy}" rx="15" ry="6" fill="{INK}" transform="rotate({rot} {x + dx} {dy})"/>'
    # 2 gnawed packaging
    x = 280
    b += f'<path d="M{x + 60} 90h110v160h-52c0 -22 -30 -18 -28 -40c-20 2 -24 -18 -30 -30z" fill="#D9B88A" {ST}/><path d="M{x + 60} 130h110" stroke="{INK}" stroke-width="5"/>'
    for dx, dy in ((70, 232), (84, 250), (56, 248)):
        b += f'<circle cx="{x + dx}" cy="{dy}" r="5" fill="#D9B88A" stroke="{INK}" stroke-width="3"/>'
    # 3 cockroach
    x = 530
    cx, cy = x + 115, 170
    b += f'<ellipse cx="{cx}" cy="{cy}" rx="34" ry="58" fill="#7A4A26" {ST}/><ellipse cx="{cx}" cy="{cy - 56}" rx="20" ry="15" fill="{INK}"/>'
    for sy, d in ((-22, 1), (6, 1), (34, 1), (-22, -1), (6, -1), (34, -1)):
        b += f'<path d="M{cx + d * 32} {cy + sy}l{d * 34} {-14 if sy < 0 else 18}l{d * 14} {20 if sy >= 0 else -16}" fill="none" stroke="{INK}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>'
    b += f'<path d="M{cx - 8} {cy - 68}q-26 -30 -54 -22M{cx + 8} {cy - 68}q26 -30 54 -22" fill="none" stroke="{INK}" stroke-width="4" stroke-linecap="round"/>'
    # 4 flies
    x = 780
    for fx, fy, sc in ((x + 90, 130, 1.0), (x + 150, 210, .8)):
        b += f'<ellipse cx="{fx - 20 * sc}" cy="{fy - 12 * sc}" rx="{24 * sc}" ry="{12 * sc}" fill="#DDE7EE" stroke="{INK}" stroke-width="3" transform="rotate(-28 {fx - 20 * sc} {fy - 12 * sc})"/>'
        b += f'<ellipse cx="{fx + 20 * sc}" cy="{fy - 12 * sc}" rx="{24 * sc}" ry="{12 * sc}" fill="#DDE7EE" stroke="{INK}" stroke-width="3" transform="rotate(28 {fx + 20 * sc} {fy - 12 * sc})"/>'
        b += f'<ellipse cx="{fx}" cy="{fy + 6 * sc}" rx="{14 * sc}" ry="{24 * sc}" fill="{INK}"/><circle cx="{fx}" cy="{fy - 22 * sc}" r="{11 * sc}" fill="{RED}"/>'
    svg('pest-signs', 1040, 320, b)


# 7. Washing hands ----------------------------------------------------------------------------
def tap(x, y):
    """Spout from (x, y); drawn at 0.7 scale so it clears the step number. Water falls at about x + 77."""
    return (f'<g transform="translate({x} {y}) scale(.7) translate({-x} {-y})">' + _tap(x, y) + '</g>')


def _tap(x, y):
    return (f'<path d="M{x} {y}h70c26 0 40 14 40 40v14" fill="none" stroke="{GREY}" stroke-width="22" stroke-linecap="round"/>'
            f'<rect x="{x + 22}" y="{y - 34}" width="26" height="26" fill="{GREY}"/><rect x="{x + 6}" y="{y - 46}" width="58" height="14" rx="7" fill="{INK}"/>')


def drops(x, y):
    s = ''
    for dx, dy in ((0, 0), (-16, 30), (14, 44), (-4, 76)):
        s += f'<path d="M{x + dx} {y + dy}c0 10 -14 10 -14 0c0 -8 7 -13 7 -20c0 7 7 12 7 20z" fill="{BLUE}"/>'
    return s


def hand(x, y, flip=False, fill='#E9C9A8'):
    """A mitten: palm with four fingers up and a thumb. Top-left at (x, y), about 90 x 130."""
    t = f' transform="translate({2 * x + 90} 0) scale(-1 1)"' if flip else ''
    d = (f'M{x + 14} {y + 130}v-70c-12 -6 -16 -22 -12 -34c8 -4 16 6 18 16v-30c0 -14 18 -14 18 0v-6c0 -14 18 -14 18 0v6'
         f'c0 -14 18 -14 18 0v12c0 -12 16 -12 16 0v106z')
    return f'<path d="{d}" fill="{fill}" {ST}{t}/>'


def foam(cx, cy):
    s = ''
    for dx, dy, r in ((0, 0, 16), (22, -12, 11), (-20, -10, 12), (10, 18, 10), (-14, 20, 9), (30, 12, 8)):
        s += f'<circle cx="{cx + dx}" cy="{cy + dy}" r="{r}" fill="#fff" stroke="{BLUE}" stroke-width="3"/>'
    return s


def handwash():
    b = ''
    PW = 200
    for i in range(6):
        b += panel(30 + i * (PW + 16), 30, PW, 320, i + 1)
    X = lambda i: 30 + i * (PW + 16)
    # 1 wet
    x = X(0)
    b += tap(x + 84, 78) + drops(x + 168, 122) + hand(x + 96, 196)
    # 2 soap
    x = X(1)
    b += f'<rect x="{x + 40}" y="150" width="70" height="120" rx="14" fill="{AMBER}" {ST}/><rect x="{x + 66}" y="112" width="18" height="40" fill="{GREY}" {ST}/><path d="M{x + 60} 110h56v20" fill="none" {ST}/>'
    b += f'<circle cx="{x + 116}" cy="150" r="9" fill="#fff" stroke="{BLUE}" stroke-width="3"/>' + hand(x + 104, 180)
    # 3 palms together
    x = X(2)
    b += hand(x + 22, 160) + hand(x + 88, 160, flip=True) + foam(x + 100, 250) + arrow(x + 70, 132, x + 140, 132, w=6, both=True)
    # 4 backs, between fingers, thumbs
    x = X(3)
    b += hand(x + 56, 150) + foam(x + 100, 180) + foam(x + 84, 262)
    b += f'<circle cx="{x + 100}" cy="182" r="46" fill="none" stroke="{AMBER}" stroke-width="5" stroke-dasharray="6 8"/>'
    # clock: 20 seconds
    b += f'<circle cx="{x + 164}" cy="74" r="28" fill="#fff" stroke="{INK}" stroke-width="5"/><text x="{x + 164}" y="84" font-size="26" font-weight="700" fill="{INK}" text-anchor="middle">20</text>'
    # 5 rinse
    x = X(4)
    b += tap(x + 84, 78) + drops(x + 168, 122) + hand(x + 96, 196)
    # 6 dry with a paper towel
    x = X(5)
    b += f'<rect x="{x + 84}" y="60" width="100" height="56" rx="8" fill="{GREY}" {ST}/><path d="M{x + 98} 116v64l12 -10l12 10l12 -10l12 10l12 -10l12 10v-64z" fill="#fff" {ST}/>'
    b += hand(x + 90, 196)
    svg('handwash', 30 + 6 * (PW + 16) + 14, 380, b)


for draw in (extinguisher_use, extinguisher_gauge, emergency_light, escape_route, gas_leak_check, pest_signs, handwash):
    draw()
print('ok')
