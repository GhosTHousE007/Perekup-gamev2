# -*- coding: utf-8 -*-
"""Лица марок. Общие формы (решётка, фары, воздухозаборники) — без эмблем и надписей: значок — простой кружок или щиток."""
from face import *
LED = [(.44, .92), (.78, 1.0), (.94, 1.03), (.91, .84), (.70, .79), (.48, .79)]
BIG = [(.46, .98), (.80, 1.02), (.95, 1.0), (.93, .76), (.70, .68), (.50, .72)]
MID = [(.45, .95), (.92, 1.0), (.94, .76), (.58, .70), (.45, .76)]
RECT = box(.50, .66, .93, .92)


def head(L, g=None, l=None, i=None, c=None, fog=None, pl=.46, lip=1, badge=None, bump=None, line=None):
    L.clean()
    if lip: L.lip(.05 if lip is True or lip == 1 else lip)
    if bump: L.bumper(*bump)
    if bump and not lip and not L.f.flat: L.lip(.03, 'plastic', .93)
    if i: L.intake(i[0], **(i[1] if len(i) > 1 else {}))
    if c: L.intake(c[0], **{**dict(n=0, mirror_=True), **(c[1] if len(c) > 1 else {})})
    if g: L.grille(g[0], **(g[1] if len(g) > 1 else {}))
    if l and L.C.get('name') == 'huracan' and 'cap' not in L.C: pass
    elif l and L.C.get('name') == 'huracan': L.top_lamp([(.82, .46), (.74, .47), (.54, .72), (.56, .85), (.68, .82), (.84, .58)], n=3)
    elif l: L.lamp(l[0], *l[1:2], **(l[2] if len(l) > 2 else {}))
    if fog: L.fog(*fog)
    if line: L.line(*line)
    if badge: L.badge(*badge)
    if pl is not None: L.plate(pl, out=.030 if bump and bump[0] - .06 < pl < bump[1] + .06 else 0.)


D = dict
LOW = (trap(.56, .10, .60, .32), D(n=3)); WIDE = (trap(.76, .10, .60, .40), D(n=4)); FOG = (.76, .24, .042, 'plastic', (.11, .062)); FOGC = (.76, .24, .042, 'chrome', (.10, .058))
F = {}


def face(name):
    def d(f): F[name] = f; return f
    return d


S = lambda name, **k: F.__setitem__(name, lambda L: head(L, **k))
# --- Япония
S('toyota_new', g=(trap(.46, .80, .50, .92), D(n=2, h=.012, frame=None)), l=(LED, 'led'), i=(trap(.78, .12, .62, .62), D(n=6, h=.010)), c=([(.82, .55), (.94, .60), (.93, .20), (.85, .16)],), badge=(.86, .042, 'oval'), pl=.47)
S('toyota_14', g=(trap(.42, .78, .46, .94), D(n=2, h=.016, frame='chrome', fw=.012)), l=(MID, 'xenon'), i=(trap(.66, .10, .52, .56), D(n=5, frame='chrome')), fog=FOG, badge=(.86, .045, 'oval'), pl=.44)
S('toyota_08', g=(trap(.34, .68, .46, .96), D(n=3, h=.014)), l=(BIG, 'halo'), i=LOW, fog=FOG, badge=(.86, .045, 'oval'))
S('toyota_03', g=(trap(.36, .72, .42, .95), D(n=3, h=.012)), l=(BIG, 'halo', D(amber=.16)), i=LOW, fog=(.78, .24, .045), badge=(.88, .042, 'oval'))
S('cruiser', g=(trap(.42, .56, .44, .98), D(n=3, h=.045, fw=.022)), l=([(.50, .97), (.93, .99), (.94, .72), (.52, .66)], 'xenon', D(drl='top')), i=(trap(.50, .08, .56, .30), D(n=2)), fog=(.78, .26, .05, 'chrome', (.10, .07)), badge=(.78, .06, 'oval'), pl=.42)
S('cruiser_old', g=(trap(.40, .58, .42, .95), D(n=3, h=.035, fw=.020)), l=([(.46, .95), (.93, .97), (.94, .66), (.48, .60)], 'halo', D(amber=.2)), i=(trap(.50, .08, .54, .28), D(n=2)), fog=(.76, .22, .055), badge=(.77, .055, 'oval'), pl=.40)
S('rav', g=([(-.44, .92), (.44, .92), (.50, .70), (.34, .52), (-.34, .52), (-.50, .70)], D(fill='mesh', bar='gloss', frame=None)), l=(LED, 'led'), i=(trap(.60, .10, .50, .34), D(n=2)), c=([(.72, .46), (.94, .54), (.93, .18), (.78, .16)], D(n=2)), badge=(.80, .05, 'oval'), pl=.44)
S('lexus', g=([(-.44, 1.0), (.44, 1.0), (.30, .60), (.52, .10), (-.52, .10), (-.30, .60)], D(fill='mesh', bar='gloss', fw=.020, r=.03)), l=(LED, 'led', D(drl='low', n=3)), c=([(.66, .44), (.93, .56), (.92, .16), (.74, .16)],), badge=(.80, .055, 'oval'), pl=.36)
S('lexus_old', g=(trap(.30, .58, .42, .96), D(n=5, h=.012, fw=.022)), l=(BIG, 'xenon'), i=LOW, fog=FOGC, badge=(.82, .05, 'oval'))
S('nissan_v', g=([(-.34, .96), (.34, .96), (.20, .54), (-.20, .54)], D(n=4, h=.010, bar='gloss', frame=None)), l=(LED, 'led'), i=(trap(.60, .10, .50, .34), D(n=3)), fog=FOG, badge=(.78, .05, 'ring'), pl=.44)
S('nissan_08', g=(trap(.36, .70, .44, .96), D(fill='mesh', bar='chrome', fw=.020)), l=(BIG, 'halo'), i=LOW, fog=FOG, badge=(.84, .05, 'ring'))
S('nissan_00', g=(trap(.34, .76, .38, .94), D(n=2, h=.012)), l=(MID, 'halo', D(amber=.2)), i=LOW, fog=(.78, .24, .045), badge=(.86, .045, 'ring'))
S('honda_new', g=([(-.46, .90), (.46, .90), (.44, .66), (-.44, .66)], D(fill='mesh', bar='gloss', frame=None)), l=(LED, 'led', D(n=4)), i=(trap(.64, .10, .54, .36), D(n=3)), c=([(.74, .46), (.93, .52), (.92, .18), (.80, .16)],), line=(.93, .045, 'chrome', .50, .012), badge=(.84, .05, 'shield'))
S('honda_08', g=(trap(.36, .74, .44, .95), D(n=2, h=.022, bar='chrome', frame=None)), l=(MID, 'xenon'), i=LOW, fog=FOG, badge=(.85, .045, 'shield'))
S('honda_90', g=(trap(.36, .80, .40, .92), D(n=1, h=.014, frame='gloss')), l=(MID, 'halo', D(amber=.22)), i=(trap(.56, .12, .58, .30), D(n=1)), badge=(.86, .036, 'shield'))
S('mazda_new', g=([(-.46, .92), (.46, .92), (.40, .54), (.22, .44), (-.22, .44), (-.40, .54)], D(n=6, h=.008, bar='gloss', frame=None)), l=(LED, 'led', D(drl='low')), i=(trap(.62, .10, .56, .30), D(n=2)), badge=(.76, .055, 'oval'), pl=.36)
S('mazda_08', g=([(-.34, .92), (.34, .92), (.26, .70), (0, .64), (-.26, .70)], D(n=2, h=.012)), l=(BIG, 'halo'), i=(trap(.60, .10, .50, .36), D(n=2)), fog=FOG, badge=(.84, .05, 'oval'))
S('mazda_90', g=(trap(.24, .78, .30, .92), D(n=1, h=.012)), l=(MID, 'halo', D(amber=.2)), i=LOW, badge=(.86, .04, 'oval'))
S('mitsu_new', g=(trap(.40, .72, .46, .92), D(n=2, h=.018, frame=None)), l=(LED, 'led'), i=(trap(.40, .08, .46, .66), D(n=5, bar='gloss')), c=([(.52, .70), (.93, .60), (.92, .12), (.60, .12)], D(n=0)), badge=(.84, .05, 'shield'), pl=.42)
S('mitsu_x', g=([(-.40, .96), (.40, .96), (.52, .30), (-.52, .30)], D(n=7, h=.008, bar='gloss', fw=.014)), l=([(.46, .96), (.80, 1.0), (.95, .98), (.92, .80), (.52, .72)], 'xenon'), i=(trap(.50, .08, .52, .24), D(n=1)), fog=(.76, .24, .045), badge=(.86, .045, 'shield'), pl=.52)
S('mitsu_90', g=(trap(.34, .76, .36, .92), D(n=2, h=.012)), l=(MID, 'halo', D(amber=.2)), i=(trap(.58, .10, .58, .34), D(n=1)), fog=(.78, .22, .05), badge=(.84, .04, 'shield'))
S('pajero', g=(trap(.36, .62, .40, .94), D(fill='grid', n=2)), l=([(.46, .95), (.93, .97), (.94, .68), (.48, .62)], 'halo', D(amber=.16)), i=(trap(.50, .08, .54, .30), D(n=2)), fog=(.76, .24, .055), badge=(.79, .055, 'shield'), pl=.42)
S('subaru', g=([(-.34, .94), (.34, .94), (.44, .80), (.36, .62), (-.36, .62), (-.44, .80)], D(fill='mesh', bar='gloss', fw=.016)), l=(MID, 'led', D(drl='out')), i=LOW, fog=(.76, .26, .05, 'plastic', (.13, .09)), line=(.80, .014, 'chrome', .38, .012), badge=(.80, .048, 'oval'), pl=.44)
S('suzuki', g=(trap(.40, .66, .44, .94), D(fill='vert', n=6, h=.020)), l=(BIG, 'halo'), i=LOW, fog=FOG, badge=(.82, .05, 'shield'))
S('infiniti', g=([(-.40, .98), (.40, .98), (.48, .82), (.32, .56), (-.32, .56), (-.48, .82)], D(fill='mesh', bar='chrome', fw=.026)), l=(MID, 'xenon'), i=LOW, fog=FOGC, badge=(.84, .05, 'oval'), pl=.42)
# --- Корея
S('hyundai_new', g=([(-.40, .96), (.40, .96), (.46, .84), (.30, .46), (-.30, .46), (-.46, .84)], D(n=5, h=.014)), l=(LED, 'led', D(drl='low')), i=(trap(.56, .08, .50, .28), D(n=2)), c=([(.74, .44), (.93, .50), (.92, .20), (.80, .18)],), badge=(.88, .042, 'oval'), pl=.52)
S('hyundai_12', g=([(-.34, .92), (.34, .92), (.44, .78), (.32, .60), (-.32, .60), (-.44, .78)], D(n=3, h=.016)), l=([(.44, .94), (.75, 1.02), (.95, 1.03), (.92, .84), (.70, .74), (.50, .74)], 'halo'), i=(trap(.50, .08, .52, .30), D(n=2)), fog=FOGC, badge=(1.0, .036, 'oval'))
S('hyundai_00', g=(trap(.26, .72, .34, .92), D(n=2, h=.014)), l=(BIG, 'halo', D(amber=.16)), i=LOW, fog=(.78, .24, .042), badge=(.86, .042, 'oval'))
S('palisade', g=([(-.52, .96), (.52, .96), (.48, .42), (-.48, .42)], D(fill='dots', bar='chrome', step=.06, fw=.022)), l=([(.62, .92), (.92, .94), (.91, .40), (.70, .40)], 'led', D(drl='all')), i=(trap(.56, .08, .54, .24), D(n=1)), badge=(1.02, .045, 'oval'), pl=.34)
S('staria', g=([(-.60, .44), (.60, .44), (.56, .10), (-.56, .10)], D(fill='dots', bar='chrome', step=.05, frame=None)), l=(box(.66, .14, .92, .46), 'led', D(drl='none')), line=(.92, .030, 'drl', .92, .006), pl=.30)
S('kia_new', g=([(-.46, .92), (0, .88), (.46, .92), (.46, .70), (.10, .74), (-.10, .74), (-.46, .70)], D(fill='mesh', bar='gloss', fw=.016)), l=(LED, 'led', D(n=3)), i=(trap(.60, .10, .52, .40), D(n=3)), c=([(.72, .48), (.93, .54), (.92, .16), (.80, .16)],), badge=(1.02, .036, 'oval'), pl=.50)
S('kia_12', g=([(-.40, .90), (0, .85), (.40, .90), (.38, .72), (.08, .76), (-.08, .76), (-.38, .72)], D(n=1, h=.010, bar='gloss', fw=.018)), l=([(.44, .92), (.78, 1.02), (.95, 1.04), (.92, .84), (.72, .72), (.48, .72)], 'halo'), i=(trap(.50, .08, .54, .40), D(n=3)), fog=FOGC, badge=(1.0, .036, 'oval'), pl=.52)
S('kia_00', g=(trap(.26, .74, .32, .92), D(n=2, h=.012)), l=(BIG, 'halo', D(amber=.16)), i=LOW, fog=(.78, .24, .042), badge=(.86, .04, 'oval'))
S('genesis', g=([(-.42, .98), (.42, .98), (.46, .80), (.28, .34), (0, .22), (-.28, .34), (-.46, .80)], D(fill='mesh', bar='chrome', fw=.024)), l=(box(.56, .80, .95, .94), 'led', D(drl='all')), i=(trap(.66, .06, .60, .18), D(n=1)), c=([(.62, .42), (.93, .52), (.92, .18), (.70, .16)],), badge=(1.05, .06, 'wing'), pl=.16)
# --- Германия
S('vw_08', g=(trap(.42, .76, .44, .92), D(n=1, h=.012, fw=.012)), l=(MID, 'xenon'), i=(trap(.60, .10, .58, .40), D(n=3)), fog=FOG, badge=(.84, .052, 'disc'), pl=.50)
S('vw_12', g=(trap(.44, .78, .45, .92), D(n=2, h=.012, frame=None)), l=([(.45, .93), (.92, .98), (.95, .84), (.88, .74), (.46, .77)], 'xenon', D(drl='low')), i=(trap(.64, .10, .58, .44), D(n=4)), fog=FOGC, badge=(.85, .052, 'disc'), pl=.50)
S('vw_90', g=(trap(.40, .74, .40, .90), D(n=3, h=.008, bar='gloss', frame='gloss')), l=(box(.46, .70, .92, .92), 'halo', D(amber=.22)), i=(trap(.60, .12, .62, .34), D(n=2)), badge=(.82, .045, 'disc'))
S('vw_suv', g=(trap(.44, .70, .45, .94), D(n=3, h=.020, fw=.016)), l=(LED, 'led', D(drl='low')), i=(trap(.66, .10, .58, .42), D(n=3)), c=([(.76, .46), (.93, .52), (.92, .20), (.82, .18)],), badge=(.82, .06, 'disc'), pl=.48)
S('skoda', g=([(-.40, .98), (.40, .98), (.36, .68), (-.36, .68)], D(fill='vert', n=22, h=.009, bar='gloss', fw=.020)), l=([(.44, .96), (.92, .99), (.94, .82), (.62, .74), (.45, .76)], 'xenon', D(drl='low')), i=(trap(.60, .10, .52, .40), D(n=3)), fog=FOG, badge=(1.06, .036, 'disc'), pl=.48)
S('audi_08', g=([(-.32, .98), (.32, .98), (.36, .86), (.28, .30), (-.28, .30), (-.36, .86)], D(n=7, h=.010, bar='chrome', fw=.018)), l=([(.42, .94), (.92, .99), (.94, .82), (.62, .74), (.44, .76)], 'xenon', D(drl='low')), c=([(.44, .44), (.93, .50), (.92, .16), (.50, .14)], D(n=2)), badge=(.84, .05, 'wing'), pl=.52)
S('audi_90', g=(trap(.27, .70, .30, .93), D(n=5, h=.008, bar='gloss', fw=.014)), l=(box(.36, .70, .93, .92), 'halo', D(amber=.2)), i=(trap(.60, .12, .62, .32), D(n=1)), badge=(.82, .042, 'wing'))
S('merc_new', g=([(-.44, .92), (.44, .92), (.50, .76), (.40, .52), (-.40, .52), (-.50, .76)], D(fill='dots', bar='chrome', step=.05, fw=.018)), l=([(.52, .94), (.80, 1.02), (.95, 1.03), (.93, .82), (.70, .74), (.54, .78)], 'led', D(drl='top')), i=(trap(.66, .10, .56, .34), D(n=2)), c=([(.74, .44), (.94, .50), (.93, .18), (.80, .16)],), line=(.72, .016, 'chrome', .42, .010), badge=(.72, .078, 'disc'), pl=.38)
S('merc_12', g=([(-.38, .98), (.38, .98), (.34, .60), (-.34, .60)], D(n=3, h=.020, fw=.022)), l=([(.46, .98), (.80, 1.03), (.95, 1.02), (.93, .80), (.68, .70), (.48, .70)], 'xenon', D(drl='low')), i=(trap(.60, .10, .54, .36), D(n=2)), c=([(.72, .44), (.94, .48), (.93, .18), (.78, .16)], D(n=1)), badge=(.80, .068, 'disc'), pl=.46)
S('merc_03', g=([(-.32, 1.0), (.32, 1.0), (.28, .62), (-.28, .62)], D(n=5, h=.012, fw=.024)), i=(trap(.60, .10, .56, .30), D(n=2)), fog=(.76, .24, .04), badge=(1.08, .030, 'disc'))
S('merc_90', g=(box(-.26, .58, .26, .98), D(n=6, h=.010, fw=.028, r=.012)), l=(box(.34, .62, .92, .90), 'halo', D(amber=.20, r=.02)), bump=(.10, .46, 'plastic'), badge=(1.10, .028, 'disc'), pl=.30, lip=0)
S('merc_70', g=(box(-.24, .52, .24, .98), D(n=9, h=.008, fw=.034, r=.010)), bump=(.14, .36, 'chrome'), badge=(1.12, .030, 'disc'), pl=.14, lip=0)
S('gwagen', g=(trap(.46, .56, .46, .88), D(fill='vert', n=13, h=.022, fw=.018)), i=(trap(.46, .06, .50, .30), D(n=2)), c=([(.60, .36), (.94, .36), (.93, .10), (.64, .10)], D(n=1)), badge=(.72, .10, 'disc'), pl=.40)
S('opel', g=([(-.36, .92), (.36, .92), (.30, .74), (-.30, .74)], D(n=1, h=.026, fw=.014)), l=(BIG, 'halo'), i=(trap(.60, .10, .50, .42), D(n=3)), fog=FOG, badge=(.83, .05, 'ring'), pl=.50)
S('opel_90', g=(trap(.24, .78, .30, .92), D(n=1, h=.016, frame='gloss')), l=(MID, 'halo', D(amber=.2)), i=LOW, badge=(.86, .042, 'ring'))
S('mini', g=([(-.40, .72), (.40, .72), (.46, .50), (.34, .28), (-.34, .28), (-.46, .50)], D(n=3, h=.014, fw=.020)), badge=(.92, .042, 'wing'), pl=.20)
S('porsche', i=(trap(.40, .10, .34, .34), D(n=2)), c=([(.48, .40), (.93, .46), (.92, .14), (.54, .12)], D(n=2)), badge=(1.05, .038, 'shield'), pl=.42)
S('cayenne', i=(trap(.42, .12, .40, .64), D(n=4)), c=([(.52, .62), (.94, .60), (.93, .16), (.58, .12)], D(n=3)), l=([(.52, .92), (.80, .99), (.94, .97), (.92, .74), (.64, .68)], 'led', D(n=2, drl='none')), badge=(.90, .040, 'shield'), pl=.40)
# --- Франция, Италия, Швеция, Британия
S('renault_logan', g=(trap(.34, .74, .40, .96), D(n=2, h=.016, frame=None)), l=([(.46, .98), (.92, 1.0), (.95, .74), (.55, .68), (.44, .76)], 'halo', D(amber=.22)), i=(trap(.54, .08, .60, .30), D(n=2)), fog=(.80, .22, .045), badge=(.87, .05, 'shield'), pl=.44)
S('renault_new', g=([(-.44, .92), (.44, .92), (.38, .72), (-.38, .72)], D(n=3, h=.014, fw=.012)), l=(LED, 'led', D(drl='out')), i=(trap(.60, .10, .52, .44), D(n=3)), fog=FOGC, badge=(.85, .068, 'shield'), pl=.48)
S('duster', g=(trap(.40, .66, .44, .94), D(fill='vert', n=5, h=.030, fw=.016)), l=(BIG, 'halo', D(amber=.12)), i=(trap(.50, .06, .56, .34), D(n=2)), fog=(.78, .26, .05, 'plastic', (.12, .08)), badge=(.82, .055, 'shield'), pl=.46)
S('peugeot', g=([(-.40, .72), (.40, .72), (.62, .20), (-.62, .20)], D(n=5, h=.012, fw=.014)), l=([(.42, .92), (.78, 1.08), (.93, 1.04), (.88, .82), (.60, .74)], 'halo'), fog=(.80, .24, .045), badge=(.90, .05, 'shield'), pl=.34)
S('peugeot_new', g=([(-.40, .92), (.40, .92), (.46, .56), (-.46, .56)], D(fill='vert', n=16, h=.012, fw=.012)), l=(LED, 'led', D(drl='out')), i=(trap(.60, .10, .52, .38), D(n=3)), badge=(.78, .055, 'shield'), pl=.46)
S('citroen', g=([(-.42, .92), (.42, .92), (.40, .82), (-.40, .82)], D(n=1, h=.016, fw=.012)), l=(BIG, 'halo'), i=(trap(.56, .10, .52, .58), D(n=5)), fog=FOG, badge=(.90, .055, 'shield'), pl=.44)
S('volvo', g=(trap(.36, .60, .38, .94), D(fill='vert', n=14, h=.010, fw=.020)), l=([(.48, .94), (.93, .98), (.94, .80), (.50, .74)], 'led', D(drl='top')), i=(trap(.62, .10, .56, .34), D(n=2)), fog=FOG, badge=(.77, .058, 'ring'), pl=.44)
S('volvo_80', g=(box(-.30, .62, .30, .94), D(fill='vert', n=18, h=.007, fw=.018, r=.01)), l=(box(.36, .64, .92, .92), 'halo', D(amber=.22, r=.015)), bump=(.10, .46, 'plastic'), badge=(.78, .05, 'ring'), pl=.28, lip=0)
S('rover', g=(box(-.42, .66, .42, .92), D(fill='mesh', bar='chrome', fw=.016)), l=([(.48, .96), (.92, .98), (.94, .68), (.50, .66)], 'led', D(drl='all')), i=(trap(.52, .06, .56, .36), D(n=2)), c=([(.66, .42), (.94, .46), (.93, .16), (.70, .14)], D(n=1)), pl=.48)
S('rover_new', g=(box(-.46, .72, .46, .88), D(n=1, h=.010, bar='gloss', frame='gloss')), l=(box(.50, .72, .95, .88), 'led', D(drl='all')), i=(trap(.60, .06, .62, .30), D(n=2)), pl=.46)
S('defender', g=(box(-.40, .58, .40, .90), D(n=5, h=.014, bar='plastic', frame='plastic', mat='dark', r=.02)), bump=(.06, .30, 'plastic'), pl=.18, lip=0)
S('jaguar', g=([(-.34, .94), (.34, .94), (.36, .62), (-.36, .62)], D(fill='mesh', bar='chrome', fw=.022)), l=([(.44, .92), (.92, 1.0), (.94, .86), (.60, .78), (.45, .80)], 'xenon', D(drl='low')), i=(trap(.52, .10, .48, .36), D(n=2)), c=([(.60, .44), (.94, .50), (.93, .16), (.68, .14)], D(n=1)), badge=(.80, .045, 'disc'), pl=.46)
S('jaguar_old', g=(ell(0, .76, .26, .17), D(fill='mesh', bar='chrome', fw=.020)), i=(trap(.52, .12, .52, .32), D(n=1)), pl=.34)
S('bentley', g=([(-.36, .98), (.36, .98), (.40, .84), (.38, .50), (-.38, .50), (-.40, .84)], D(fill='mesh', bar='chrome', step=.045, fw=.026)), i=(trap(.40, .10, .40, .34), D(fill='mesh', bar='chrome')), c=([(.52, .40), (.93, .44), (.92, .14), (.56, .12)], D(fill='mesh', bar='chrome')), badge=(1.06, .040, 'wing'), pl=.28)
S('rolls', g=(box(-.34, .38, .34, 1.0), D(fill='vert', n=20, h=.018, fw=.040, r=.012)), l=(box(.48, .74, .92, .90), 'led', D(drl='all', r=.015)), i=(trap(.62, .06, .60, .22), D(n=1, frame='chrome')), badge=(1.10, .030, 'disc'), pl=.20)
S('maserati', g=([(-.38, .80), (0, .90), (.38, .80), (.46, .58), (.34, .30), (-.34, .30), (-.46, .58)], D(fill='vert', n=11, h=.014, fw=.018)), l=([(.50, .94), (.80, 1.06), (.94, 1.04), (.90, .86), (.66, .78)], 'led', D(drl='low')), c=([(.60, .40), (.93, .46), (.92, .14), (.66, .12)], D(n=1)), badge=(.60, .055, 'shield'), pl=.22)
S('aston', g=([(-.40, .86), (.40, .86), (.52, .58), (.44, .36), (-.44, .36), (-.52, .58)], D(n=6, h=.014, fw=.012)), l=([(.52, .92), (.80, 1.08), (.93, 1.06), (.88, .88), (.64, .80)], 'led', D(drl='low')), c=([(.62, .34), (.93, .40), (.92, .12), (.66, .10)],), badge=(1.02, .042, 'wing'), pl=.24)
S('alfa', g=([(-.17, 1.0), (.17, 1.0), (.13, .62), (0, .42), (-.13, .62)], D(n=6, h=.008, bar='gloss', fw=.018)), l=([(.40, .92), (.92, .98), (.94, .84), (.60, .76), (.42, .78)], 'led', D(drl='low')), c=([(.26, .46), (.93, .50), (.92, .14), (.36, .12)], D(n=2)), badge=(.92, .036, 'disc'), pl=None)
# --- Америка
S('chevy', g=([(-.40, .92), (.40, .92), (.44, .74), (.34, .54), (-.34, .54), (-.44, .74)], D(fill='mesh', bar='gloss', fw=.016)), l=(BIG, 'halo'), i=(trap(.56, .08, .56, .32), D(n=2)), fog=FOGC, line=(.76, .036, 'chrome', .41, .012), badge=(.76, .042, 'wing'), pl=.44)
S('tahoe', g=(trap(.44, .52, .46, .98), D(fill='grid', n=3, h=.018, fw=.022)), l=([(.52, .96), (.94, .98), (.94, .60), (.54, .58)], 'xenon', D(drl='all')), i=(trap(.58, .06, .60, .28), D(n=1)), fog=(.78, .24, .05), line=(.76, .040, 'chrome', .44, .016), pl=.40)
S('escalade', g=([(-.46, .98), (.46, .98), (.50, .62), (.40, .40), (-.40, .40), (-.50, .62)], D(fill='grid', n=5, h=.012, fw=.026)), l=([(.62, 1.0), (.92, 1.0), (.90, .36), (.74, .36)], 'led', D(drl='out')), i=(trap(.56, .06, .56, .24), D(n=1)), badge=(.74, .085, 'shield'), pl=.30)
S('cadillac', g=([(-.38, .94), (.38, .94), (.44, .76), (.24, .46), (-.24, .46), (-.44, .76)], D(n=5, h=.014, fw=.020)), l=([(.56, .92), (.92, .99), (.93, .50), (.86, .50), (.82, .76), (.60, .78)], 'led', D(drl='out')), i=(trap(.60, .08, .54, .30), D(n=1)), badge=(.78, .055, 'shield'), pl=.34)
S('ford', g=([(-.40, .90), (.40, .90), (.46, .76), (.32, .44), (-.32, .44), (-.46, .76)], D(n=6, h=.014, fw=.014)), l=([(.48, .92), (.92, 1.02), (.94, .86), (.64, .76), (.50, .78)], 'xenon', D(drl='low')), i=(trap(.54, .08, .52, .26), D(n=1)), fog=FOGC, badge=(.98, .042, 'oval'), pl=.50)
S('ford_08', g=(trap(.36, .80, .42, .92), D(n=1, h=.014)), l=([(.44, .92), (.80, 1.02), (.95, 1.0), (.93, .78), (.62, .70)], 'halo'), i=([(-.44, .54), (.44, .54), (.58, .10), (-.58, .10)], D(n=4, frame='gloss')), fog=FOG, badge=(.98, .042, 'oval'), pl=.60)
S('ford_90', g=(ell(0, .82, .30, .09), D(fill='mesh', bar='gloss', fw=.012)), l=(MID, 'halo', D(amber=.2)), i=LOW, badge=(.83, .042, 'oval'))
S('mustang', g=([(-.52, .88), (.52, .88), (.46, .50), (-.46, .50)], D(fill='mesh', bar='gloss', frame='gloss')), l=([(.56, .92), (.92, .98), (.93, .78), (.60, .70)], 'led', D(n=3, drl='none')), i=(trap(.60, .08, .56, .32), D(n=1)), badge=(.70, .055, 'shield'), pl=.40)
S('camaro', g=([(-.60, .92), (.60, .92), (.52, .72), (-.52, .72)], D(fill='mesh', bar='gloss', frame=None)), l=([(.64, .92), (.93, .98), (.92, .78), (.66, .72)], 'xenon', D(n=1)), i=(trap(.62, .10, .56, .48), D(n=3)), badge=(.82, .045, 'wing'), pl=.56)
S('challenger', g=(box(-.92, .64, .92, .90), D(n=0, frame='gloss')), i=(trap(.58, .10, .56, .38), D(n=2)), pl=.48)
S('dodge', g=([(-.44, .94), (.44, .94), (.48, .76), (.38, .50), (-.38, .50), (-.48, .76)], D(fill='mesh', bar='gloss', fw=.018)), l=(MID, 'xenon'), i=(trap(.56, .08, .54, .32), D(n=2)), line=(.73, .034, 'chrome', .44, .014), fog=FOG, pl=.42)
S('c300', g=(box(-.40, .52, .40, .96), D(fill='mesh', bar='chrome', step=.05, fw=.030, r=.03)), l=([(.48, .96), (.92, .97), (.94, .70), (.50, .66)], 'xenon', D(n=1)), i=(trap(.56, .08, .56, .30), D(n=1)), fog=FOGC, badge=(1.04, .034, 'wing'), pl=.38)
S('jeep', g=(trap(.46, .60, .48, .90), D(fill='vert', n=6, h=.050, bar='paint', frame='chrome', fw=.014, mat='dark')), l=([(.54, .92), (.93, .96), (.94, .74), (.56, .70)], 'xenon'), i=(trap(.60, .08, .56, .36), D(n=2)), fog=FOG, pl=.46)
S('wrangler', g=(trap(.46, .54, .50, .92), D(fill='vert', n=6, h=.055, bar='paint', frame=None, mat='dark')), bump=(.06, .34, 'plastic'), pl=.20, lip=0)
S('hummer', g=(box(-.66, .60, .66, .84), D(fill='vert', n=6, h=.060, bar='paint', frame=None, mat='dark')), bump=(.06, .34, 'plastic'), pl=.20, lip=0)
S('lincoln', g=(trap(.40, .58, .44, .96), D(fill='vert', n=16, h=.014, fw=.022)), l=(MID, 'xenon'), i=(trap(.58, .08, .56, .30), D(n=1)), fog=FOGC, badge=(.98, .04, 'shield'), pl=.42)
S('tesla', l=([(.52, .86), (.80, .98), (.94, 1.0), (.90, .86), (.64, .78)], 'led', D(drl='low')), i=(trap(.62, .10, .56, .26), D(n=1, bar='plastic')), c=([(.74, .42), (.93, .48), (.92, .20), (.82, .18)],), badge=(.90, .036, 'shield'), pl=.40)
S('ev', l=(box(.60, .84, .95, .93), 'slim'), line=(.89, .018, 'drl', .60, .005), i=(trap(.64, .10, .58, .28), D(n=1)), c=([(.72, .56), (.93, .60), (.92, .30), (.78, .28)], D(n=0)), badge=(.72, .040, 'disc'), pl=.42)
S('polestar', l=(box(.52, .80, .94, .94), 'led', D(drl='all')), g=(trap(.40, .60, .44, .84), D(fill='mesh', bar='gloss', frame='gloss')), i=(trap(.60, .10, .54, .30), D(n=1)), badge=(.94, .036, 'shield'), pl=.42)
# --- Китай
S('china', g=([(-.50, .90), (.50, .90), (.56, .72), (.44, .34), (-.44, .34), (-.56, .72)], D(fill='dots', bar='chrome', step=.055, fw=.014)), l=(box(.56, .90, .94, .99), 'slim'), c=([(.62, .72), (.94, .76), (.93, .36), (.70, .32)], D(n=0)), badge=(.72, .060, 'wing'), pl=.42)
S('china2', g=([(-.44, .92), (.44, .92), (.50, .74), (.38, .42), (-.38, .42), (-.50, .74)], D(fill='vert', n=18, h=.014, fw=.018)), l=(LED, 'led', D(drl='low', n=3)), i=(trap(.60, .06, .54, .26), D(n=1)), badge=(.72, .060, 'shield'), pl=.40)
S('china_old', g=(trap(.32, .70, .38, .93), D(n=3, h=.014)), l=(BIG, 'halo', D(amber=.14)), i=LOW, fog=FOG, badge=(.82, .05, 'oval'))
S('tank', g=(trap(.46, .58, .46, .88), D(n=4, h=.028, fw=.018)), i=(trap(.54, .06, .56, .32), D(n=2)), fog=(.78, .26, .05), badge=(.73, .07, 'shield'), pl=.42)
S('u8', g=([(-.54, .90), (.54, .90), (.54, .44), (-.54, .44)], D(fill='vert', n=24, h=.012, bar='chrome', frame='gloss')), l=(box(.60, .44, .92, .92), 'led', D(drl='all', n=2)), i=(trap(.56, .06, .56, .28), D(n=1)), pl=.36)
# --- Россия
S('lada_x', g=([(-.46, .92), (.46, .92), (.40, .60), (-.40, .60)], D(n=4, h=.010, bar='gloss', frame=None)), l=(MID, 'halo', D(drl='low') if 0 else {}), i=(trap(.60, .08, .50, .36), D(n=3)), fog=FOG, badge=(.80, .05, 'oval'), pl=.46)
S('vaz_2107', g=(box(-.38, .44, .38, .93), D(fill='vert', n=24, h=.010, fw=.022, r=.008, mat='plastic')), l=(box(.44, .46, .90, .92), 'rect', D(amber=.22, bezel='chrome', r=.010)), bump=(.14, .34, 'plastic'), line=(.34, .012, 'chrome', .96, .026), pl=.10, lip=0)
S('vaz_2105', g=(box(-.38, .48, .38, .90), D(n=7, h=.010, bar='plastic', frame='plastic', r=.008, mat='dark')), l=(box(.44, .46, .90, .92), 'rect', D(amber=.22, r=.010)), bump=(.14, .34, 'plastic'), pl=.10, lip=0, badge=(.70, .035, 'shield'))
S('vaz_2106', g=(box(-.42, .46, .42, .92), D(n=12, h=.006, bar='chrome', fw=.016, r=.012, mat='plastic')), bump=(.14, .32, 'chrome'), pl=.10, lip=0, badge=(.70, .034, 'shield'))
S('vaz_2109', g=(box(-.40, .70, .40, .92), D(n=3, h=.012, bar='plastic', frame='plastic', r=.01, mat='dark')), l=(box(.44, .68, .92, .93), 'halo', D(amber=.22, r=.015)), bump=(.08, .56, 'plastic'), pl=.32, lip=0, badge=(.82, .036, 'oval'))
S('vaz_2114', g=(trap(.36, .72, .38, .90), D(n=2, h=.012, bar='plastic', frame=None, mat='dark')), l=([(.42, .92), (.92, .95), (.94, .72), (.46, .66)], 'halo', D(amber=.18, r=.02)), i=(trap(.56, .10, .60, .30), D(n=1)), fog=(.78, .22, .045), badge=(.82, .038, 'oval'))
S('vaz_2110', g=(trap(.30, .80, .36, .92), D(n=1, h=.012, bar='gloss', frame='chrome', fw=.008)), l=(MID, 'halo', D(amber=.2)), i=LOW, fog=(.78, .22, .042), badge=(.86, .038, 'oval'))
S('kalina', g=(trap(.30, .74, .38, .92), D(n=2, h=.012, fw=.012)), l=(BIG, 'halo', D(amber=.14)), i=LOW, fog=(.78, .24, .045), badge=(.84, .042, 'oval'))
S('niva', g=(trap(.52, .62, .52, .90), D(fill='grid', n=5, h=.012, bar='plastic', frame='plastic', mat='dark')), bump=(.10, .34, 'plastic'), pl=.20, lip=0, badge=(.76, .042, 'oval'))
S('gaz_24', g=(box(-.46, .56, .46, .90), D(fill='vert', n=34, h=.008, fw=.018, r=.01)), bump=(.16, .34, 'chrome'), pl=.12, lip=0)
S('gaz_3110', g=(trap(.36, .66, .42, .94), D(n=5, h=.012, fw=.018)), l=(box(.46, .66, .93, .92), 'halo', D(amber=.2)), i=(trap(.60, .10, .62, .30), D(n=1)), badge=(.82, .045, 'shield'), pl=.42)
S('gaz_31105', g=(trap(.32, .62, .42, .95), D(fill='vert', n=14, h=.010, fw=.020)), l=(BIG, 'halo', D(amber=.14)), i=LOW, fog=FOG, badge=(.80, .048, 'shield'), pl=.44)
S('gazel', g=(trap(.50, .54, .46, .80), D(n=3, h=.030, bar='gloss', frame='chrome', fw=.012)), l=([(.56, .92), (.92, 1.0), (.94, .62), (.60, .56)], 'halo', D(amber=.12)), bump=(.04, .40, 'plastic'), badge=(.68, .055, 'shield'), pl=.24, lip=0)
S('uaz', g=(box(-.44, .50, .44, .84), D(n=5, h=.020, bar='paint', frame=None, mat='dark', r=.01)), bump=(.08, .26, 'plastic'), pl=.16, lip=0)
S('patriot', g=(trap(.42, .60, .46, .92), D(n=3, h=.022, bar='chrome', fw=.014)), l=(BIG, 'halo', D(amber=.14)), i=(trap(.54, .06, .58, .32), D(n=1)), fog=(.78, .26, .05), badge=(.76, .055, 'oval'), pl=.42)
S('moskvich', g=(box(-.50, .56, .50, .86), D(n=5, h=.008, bar='chrome', fw=.014, r=.01, mat='plastic')), l=(box(.56, .56, .90, .86), 'rect', D(amber=.24, bezel='chrome', r=.012)), bump=(.16, .34, 'chrome'), pl=.12, lip=0)
S('zaz', i=None, g=None, bump=(.16, .32, 'chrome'), line=(.62, .014, 'chrome', .5, .006), badge=(.66, .036, 'shield'), pl=.14, lip=0)
S('aurus', g=(box(-.38, .36, .38, .98), D(fill='vert', n=26, h=.012, fw=.034, r=.02)), l=(box(.50, .72, .94, .90), 'led', D(drl='all', n=3)), i=(trap(.62, .06, .60, .20), D(n=1, frame='chrome')), badge=(1.08, .034, 'shield'), pl=.18)
# --- простые
S('gen_80', g=(box(-.40, .66, .40, .90), D(n=5, h=.007, bar='gloss', frame='chrome', fw=.010, r=.01)), l=(box(.46, .66, .92, .90), 'halo', D(amber=.22, r=.015)), bump=(.10, .46, 'plastic'), pl=.28, lip=0)
S('gen_90', g=(trap(.32, .74, .36, .92), D(n=3, h=.008)), l=(MID, 'halo', D(amber=.2)), i=LOW, badge=(.84, .042, 'oval'))
S('gen_00', g=(trap(.32, .72, .38, .93), D(n=2, h=.014)), l=(BIG, 'halo', D(amber=.14)), i=LOW, fog=(.78, .24, .045), badge=(.84, .045, 'oval'))
S('gen_10', g=(trap(.36, .72, .42, .93), D(n=3, h=.014)), l=(MID, 'xenon'), i=(trap(.60, .10, .54, .36), D(n=3)), fog=FOG, badge=(.84, .048, 'oval'))


# --- суперкары
def _sup(L, lamp=None, kind='led', drl='low', mid=None, side=None, n=2, badge=None, pl=None, lip=1, hood=None, sideopt=None, kw=None, top=None):
    L.clean(); L.lip(.035, 'gloss', .92)
    low = L.C.get('name') == 'huracan'
    if low:                                                             # нос низкий и покатый: фары лежат на капоте
        sideopt = {**(sideopt or {}), 'mat': 'dark'}
        if 'cap' not in L.C: lamp = None                               # вид сзади: капота не видно
        elif top: L.top_lamp(*top[:1], **(top[1] if len(top) > 1 else {})); lamp = None
        elif not lamp: L.seam([(.66, .40), (.66, .68), (.42, .74), (.42, .42)]); L.lamp(box(.62, .58, .94, .74), 'halo', amber=.34, r=.012)
    if side: L.intake(side, **{**D(n=2, mirror_=True, mat='gloss', bar='plastic', r=.03), **(sideopt or {})})
    if mid: L.intake(mid, n=n, mat='gloss', bar='plastic')
    if hood: L.intake(hood, n=0, mirror_=True, mat='gloss')
    if lamp: L.lamp(lamp, kind, **{**D(drl=drl), **(kw or {})})
    if badge: L.badge(*badge)
    if pl is not None: L.plate(pl)


U = lambda name, **k: F.__setitem__(name, lambda L: _sup(L, **k))
U('ferrari_mid', top=([(.80, .58), (.66, .55), (.42, .66), (.33, .77), (.44, .82), (.66, .78), (.81, .70)], D(n=2, drl='front')), lamp=[(.60, .92), (.78, 1.22), (.88, 1.20), (.90, .96), (.78, .74)], side=[(.30, .56), (.92, .66), (.92, .14), (.44, .12)], badge=(1.02, .030, 'shield'))
U('ferrari_new', top=([(.82, .50), (.74, .48), (.56, .72), (.60, .84), (.70, .81), (.84, .60)], D(n=3, drl='front')), lamp=box(.52, .92, .93, 1.06), side=[(.36, .52), (.92, .58), (.92, .14), (.46, .12)], mid=trap(.34, .12, .30, .34), badge=(.92, .028, 'shield'))
U('ferrari_80', side=None, mid=trap(.66, .18, .66, .52), n=5, badge=(.84, .030, 'shield'), pl=.12)
U('lambo', top=([(.82, .48), (.72, .50), (.42, .78), (.48, .86), (.66, .81), (.84, .58)], D(n=2, drl='front')), lamp=[(.50, .80), (.88, 1.16), (.94, 1.10), (.88, .80), (.62, .70)], kind='led', drl='out', side=[(.20, .52), (.92, .62), (.94, .12), (.34, .10)], sideopt=D(r=.012), kw=D(r=.010), badge=(.94, .034, 'shield'))
U('lambo_old', mid=trap(.62, .16, .62, .44), n=3, badge=(.86, .032, 'shield'), pl=.12)
U('urus', lamp=[(.50, .92), (.92, 1.0), (.94, .84), (.60, .76)], drl='out', mid=[(-.40, .84), (.40, .84), (.50, .10), (-.50, .10)], n=6, side=[(.56, .70), (.94, .70), (.93, .14), (.60, .12)], badge=(.96, .045, 'shield'), pl=.34)
U('mclaren', top=([(.82, .55), (.66, .53), (.48, .66), (.44, .80), (.58, .85), (.74, .78), (.84, .67)], D(n=2, drl='out')), lamp=[(.56, .80), (.78, 1.12), (.92, 1.10), (.90, .84), (.72, .66)], drl='out', side=[(.40, .58), (.92, .62), (.92, .10), (.50, .10)], mid=trap(.36, .08, .30, .28), badge=(.92, .034, 'wing'))
U('bugatti', top=([(.80, .48), (.70, .48), (.55, .78), (.61, .86), (.72, .81), (.82, .56)], D(n=4, drl='none')), lamp=box(.50, .72, .94, .86), kind='led', kw=D(n=4), drl='none', side=[(.32, .58), (.92, .62), (.92, .10), (.40, .10)], badge=(1.04, .030, 'oval'))
U('hyper', top=([(.80, .50), (.70, .51), (.45, .70), (.43, .82), (.56, .85), (.74, .73), (.83, .60)], D(n=3, drl='out')), lamp=[(.54, .84), (.84, 1.12), (.93, 1.06), (.88, .84), (.66, .72)], drl='top', side=[(.44, .60), (.92, .66), (.92, .10), (.52, .10)], mid=trap(.44, .10, .36, .44), badge=(.96, .032, 'shield'))
U('hyper2', top=([(.80, .57), (.70, .55), (.48, .71), (.52, .85), (.70, .81), (.81, .69)], D(n=2, drl='all')), lamp=[(.60, .74), (.80, 1.10), (.92, 1.06), (.88, .72)], drl='all', side=[(.30, .62), (.92, .64), (.92, .10), (.36, .10)], n=1, badge=(.92, .030, 'oval'))
U('corvette', top=([(.78, .52), (.70, .51), (.44, .71), (.45, .82), (.60, .83), (.77, .67)], D(n=2, drl='out')), lamp=[(.60, .84), (.86, 1.10), (.94, 1.04), (.90, .84)], drl='low', side=[(.42, .62), (.92, .60), (.92, .12), (.54, .12)], mid=trap(.44, .12, .38, .50), badge=(.88, .038, 'wing'))
U('nsx', top=([(.83, .44), (.75, .45), (.54, .71), (.56, .85), (.68, .83), (.84, .58)], D(n=5, drl='front')), lamp=[(.50, .86), (.92, 1.0), (.94, .84), (.60, .76)], kw=D(n=4), side=[(.44, .56), (.92, .60), (.92, .14), (.54, .12)], mid=trap(.46, .12, .42, .60), badge=(.86, .034, 'shield'))
U('lotus', top=([(.80, .60), (.64, .56), (.40, .68), (.39, .80), (.58, .85), (.77, .75)], D(n=2, drl='out')), lamp=[(.60, .86), (.82, 1.16), (.92, 1.10), (.88, .84)], kind='halo', side=[(.50, .46), (.92, .52), (.92, .12), (.58, .12)], mid=trap(.46, .12, .42, .46), badge=(.96, .030, 'disc'))
U('exotic_80', mid=trap(.58, .16, .58, .40), n=4, badge=(.86, .028, 'disc'), pl=None)
U('gtr', lamp=[(.56, .86), (.86, 1.10), (.95, 1.04), (.90, .78), (.64, .74)], kind='xenon', mid=[(-.46, .84), (.46, .84), (.60, .12), (-.60, .12)], n=3, side=[(.70, .50), (.93, .54), (.92, .14), (.76, .14)], badge=(.92, .038, 'oval'), pl=.62)
U('jap_90', lamp=[(.56, .92), (.90, 1.02), (.94, .84), (.62, .76)], kind='halo', drl='none', mid=trap(.52, .14, .50, .50), n=1, side=[(.64, .44), (.92, .48), (.92, .18), (.70, .16)], badge=(.90, .034, 'oval'), pl=.62)
U('jap_00', lamp=[(.54, .92), (.88, 1.06), (.95, 1.0), (.90, .78), (.62, .74)], kind='xenon', drl='none', mid=trap(.54, .10, .46, .62), n=3, side=[(.68, .44), (.93, .50), (.92, .16), (.74, .14)], badge=(.90, .036, 'oval'), pl=.46)
U('gt86', lamp=[(.52, .86), (.88, 1.04), (.95, .98), (.90, .78), (.60, .72)], kind='led', mid=[(-.40, .60), (.40, .60), (.60, .12), (-.60, .12)], n=4, side=[(.70, .50), (.93, .54), (.92, .16), (.76, .14)], badge=(.90, .036, 'oval'), pl=.40)


# --- круглые фары: ставятся поверх (u, v, радиус)
def rounds(L, *spots, bezel='chrome'):
    f = L.f; k = float(np.clip(L.C['t']['half'] / .84, .55, 1)); spots = [(u, v, r * k) for u, v, r in spots]                  # у узкой машины и фары меньше
    if L.C.get('name') in ('huracan', 'coupe') and ('cap' in L.C or L.C['name'] == 'huracan'):                     # низкий нос: круглая фара лежит на крыле, спереди она вытянулась бы каплей
        x = .62 if L.C['name'] == 'huracan' else .66
        for k, (u, v, r) in enumerate(spots if 'cap' in L.C else []): L.top_round(x - .15 * k, u * (.92 if len(spots) < 2 else .86), r * (1.02 if len(spots) < 2 else 1.1), bezel)
        return
    for u, v, r in spots:
        for s in (1, -1):
            z, y = f.mm([[u * s, v]])[0]; q = f.at([[z, y]], 0)[0]; k = f.X; f.disc(z, y, r, 'dark', .004, .002); f.ring(z, y, r, .016, bezel, .004, .022); f.disc(z, y, r * .90, 'lamp', .008, -.018); f.disc(z, y, r * .94, 'lens', .020, .014)


def with_round(name, src, *spots, bezel='chrome', extra=None):
    base = F[src]                                                       # запомнить сразу: имя могут перезаписать

    def g(L):
        base(L); rounds(L, *spots, bezel=bezel)
        if extra: extra(L)
    F[name] = g


with_round('vaz_2106r', 'vaz_2106', (.56, .70, .078), (.785, .70, .076))
with_round('niva_r', 'niva', (.70, .76, .090), bezel='plastic')
with_round('uaz_r', 'uaz', (.68, .66, .095))
with_round('defender_r', 'defender', (.60, .74, .090), bezel='gloss')
with_round('wrangler_r', 'wrangler', (.68, .74, .100), bezel='gloss')
with_round('hummer_r', 'hummer', (.52, .72, .080), bezel='gloss')
with_round('gwagen_r', 'gwagen', (.72, .72, .105))
with_round('tank_r', 'tank', (.70, .73, .100))
with_round('mini_r', 'mini', (.68, .80, .105))
with_round('gaz_24r', 'gaz_24', (.72, .73, .085))
with_round('gaz_3102r', 'gaz_24', (.58, .73, .072), (.79, .73, .072))
with_round('merc_03r', 'merc_03', (.54, .82, .078), (.78, .84, .092))
with_round('merc_70r', 'merc_70', (.52, .74, .075), (.76, .74, .085))
with_round('jaguar_r', 'jaguar_old', (.46, .78, .062), (.70, .82, .082))
with_round('bentley_r', 'bentley', (.56, .84, .098), (.82, .80, .074))
with_round('challenger_r', 'challenger', (.56, .77, .072), (.79, .77, .072), bezel='gloss')
with_round('zaz_r', 'zaz', (.70, .78, .085))
with_round('uaz_b', 'uaz', (.66, .60, .095))
with_round('porsche_r', 'porsche', (.72, .98, .110), bezel='gloss')
def beetle(L): L.clean(lambda u, v: (np.abs(u) < .62) & (v > .22))


F['beetle'] = beetle
S('classic', g=([(-.52, .66), (.52, .66), (.60, .50), (.50, .36), (-.50, .36), (-.60, .50)], D(fill='vert', n=20, h=.014, fw=.022)), bump=(.10, .28, 'chrome'), pl=.08, lip=0)
with_round('classic_r', 'classic', (.74, .82, .095))
S('classic_lux', g=(box(-.27, .40, .27, .98), D(fill='vert', n=16, h=.014, fw=.034, r=.012)), bump=(.10, .28, 'chrome'), pl=.08, lip=0)
with_round('lux_r', 'classic_lux', (.52, .74, .090), (.76, .70, .070))
S('muscle', g=(box(-.92, .58, .92, .84), D(n=6, h=.006, bar='gloss', frame='chrome', fw=.014, r=.02)), bump=(.26, .44, 'chrome'), pl=.18, lip=0)
with_round('muscle_r', 'muscle', (.55, .71, .070), (.79, .71, .070))
S('muscle2', g=(box(-.60, .56, .60, .82), D(fill='mesh', bar='gloss', frame='chrome', fw=.012)), bump=(.26, .42, 'chrome'), pl=.18, lip=0)
with_round('mustang_r', 'muscle2', (.76, .70, .090))
S('sport60', g=(ell(0, .44, .42, .16), D(fill='mesh', bar='chrome', fw=.014)), pl=None, lip=0)
with_round('sport60_r', 'sport60', (.70, .86, .085))
with_round('ferrari_r', 'ferrari_80', (.70, .86, .080))
with_round('e30_r', 'gen_80', (.48, .78, .066), (.76, .78, .074))


# ------------------------------------------------------------------ BMW: две «ноздри»
def kidneys(L, u0, u1, v0, v1, r=.03, bar='gloss', frame='chrome', n=7, fw=.012, slant=0.):
    f = L.f
    for s in (1, -1):
        b = f.fit(round_poly(f.mm([(u0, v0), (u1 - slant, v0), (u1, v1), (u0, v1)]), r)) * [s, 1]; f.patch(b, 'gloss', .003, metric=True); f.bars(b, n, .008, bar, vert=True, metric=True); f.frame(b, fw, frame, .003, .012, metric=True)


def bmw(name, kid, l=None, i=None, c=None, fog=None, pl=.44, badge=1.04, **k):
    def g(L):
        head(L, l=l, i=i, c=c, fog=fog, pl=pl, badge=(badge, .036, 'disc'), **k); kidneys(L, *kid[:4], **(kid[4] if len(kid) > 4 else {}))
    F[name] = g


bmw('bmw_00', (.03, .26, .70, .96), l=([(.36, .94), (.92, 1.0), (.94, .80), (.62, .72), (.38, .76)], 'xenon', D(drl='none', amber=0)), i=LOW, fog=(.78, .24, .045))
bmw('bmw_f', (.03, .30, .68, .97, D(slant=.03)), l=([(.38, .92), (.92, 1.0), (.94, .82), (.62, .74), (.40, .78)], 'xenon', D(drl='low')), i=(trap(.52, .08, .46, .38), D(n=3)), c=([(.60, .44), (.94, .48), (.93, .18), (.68, .14)], D(n=1)))
bmw('bmw_g8', (.02, .27, .22, .98, D(r=.05, n=0, frame='gloss')), l=([(.42, .92), (.92, 1.0), (.94, .84), (.64, .76), (.44, .80)], 'led', D(drl='low')), c=([(.46, .50), (.94, .54), (.93, .14), (.52, .10)], D(n=2)), pl=None)
bmw('bmw_7', (.03, .42, .54, .98, D(r=.05, n=9)), l=([(.54, .98), (.94, 1.0), (.94, .92), (.55, .90)], 'slim'), i=(trap(.62, .08, .56, .36), D(n=2)), c=([(.60, .82), (.94, .84), (.93, .66), (.62, .66)],), pl=.44)
bmw('bmw_ix', (.02, .24, .30, .96, D(r=.05, n=0, frame='chrome')), l=([(.40, .94), (.94, 1.0), (.95, .90), (.42, .84)], 'led', D(drl='low', n=3)), i=(trap(.66, .08, .60, .22), D(n=1)), pl=.42)
bmw('bmw_i8', (.05, .36, .62, .84, D(n=0, r=.03)), l=([(.46, .84), (.90, 1.02), (.94, .92), (.60, .74)], 'led', D(drl='low')), c=([(.40, .50), (.94, .56), (.93, .12), (.50, .10)], D(n=1)), pl=.46)
bmw('bmw_z', (.03, .30, .62, .86), l=([(.50, .90), (.84, 1.06), (.94, 1.0), (.88, .80), (.60, .74)], 'xenon', D(drl='none')), i=(trap(.50, .10, .46, .36), D(n=2)), fog=FOG, badge=.96)
S('e31', g=(box(-.30, .74, .30, .84), D(n=0, frame='gloss')), l=(box(.44, .76, .90, .86), 'halo', D(r=.012)), i=(trap(.60, .10, .60, .40), D(n=2)), fog=(.74, .26, .05), badge=(.98, .034, 'disc'), pl=.50)


def e21(L):
    F['gen_80'](L); rounds(L, (.50, .78, .064), (.76, .78, .074)); kidneys(L, .02, .14, .58, .96, r=.015, n=4, fw=.010)


F['e21'] = e21; F['e30_r'] = e21
# --- прочие
S('toyota_90', g=(trap(.30, .78, .34, .92), D(n=3, h=.008)), l=(MID, 'halo', D(amber=.2)), i=(trap(.56, .12, .58, .32), D(n=1)), badge=(.85, .038, 'oval'))
U('supra80', lamp=[(.54, .96), (.90, 1.12), (.95, .98), (.88, .78), (.60, .76)], kind='xenon', drl='none', kw=D(n=3), mid=trap(.50, .12, .44, .52), n=1, side=[(.60, .46), (.93, .50), (.92, .16), (.66, .14)], badge=(.90, .034, 'oval'), pl=.60)
U('celica', lamp=[(.50, .94), (.60, 1.04), (.92, 1.06), (.94, .86), (.56, .78)], kind='halo', drl='none', mid=trap(.52, .12, .50, .50), n=2, badge=(.90, .034, 'oval'), pl=.60)
S('honda_i', g=(box(-.30, .82, .30, .90), D(n=0, frame='gloss')), i=(trap(.52, .12, .50, .44), D(n=2)), badge=(.90, .034, 'shield'), pl=.56)
with_round('honda_ir', 'honda_i', (.56, .86, .058), (.80, .88, .058)); F['honda_i'] = F['honda_ir']
U('mitsu_evo', lamp=[(.48, .94), (.92, 1.0), (.94, .78), (.54, .72)], kind='xenon', drl='none', mid=[(-.46, .60), (.46, .60), (.58, .10), (-.58, .10)], n=2, side=[(.68, .48), (.93, .52), (.92, .16), (.72, .14)], badge=(.84, .042, 'shield'), pl=.62)
S('juke', g=([(-.34, .90), (.34, .90), (.22, .56), (-.22, .56)], D(n=3, h=.012)), l=([(.44, 1.0), (.90, 1.06), (.94, .92), (.50, .88)], 'led', D(drl='all')), i=(trap(.56, .08, .50, .34), D(n=2)), badge=(.78, .05, 'ring'), pl=.44)
with_round('juke_r', 'juke', (.66, .62, .095)); F['juke'] = F['juke_r']
S('vellfire', g=([(-.52, .96), (.52, .96), (.62, .60), (.50, .14), (-.50, .14), (-.62, .60)], D(n=9, h=.018, fw=.016)), l=([(.62, .94), (.94, .98), (.94, .80), (.68, .76)], 'led', D(drl='low')), badge=(.72, .06, 'oval'), pl=.36)
S('tundra', g=([(-.48, .96), (.48, .96), (.54, .72), (.44, .36), (-.44, .36), (-.54, .72)], D(fill='mesh', bar='gloss', fw=.024)), l=([(.58, .98), (.94, 1.0), (.94, .70), (.62, .66)], 'led', D(drl='out')), i=(trap(.60, .06, .58, .24), D(n=1)), fog=(.80, .26, .05), badge=(.80, .06, 'oval'), pl=.30)
S('creta2', g=([(-.50, .88), (.50, .88), (.44, .46), (-.44, .46)], D(fill='dots', bar='chrome', step=.06, frame=None)), l=(box(.52, .90, .94, .98), 'slim'), c=([(.58, .78), (.94, .80), (.93, .42), (.66, .40)], D(n=0)), i=(trap(.60, .06, .54, .28), D(n=1)), badge=(.94, .042, 'oval'), pl=.38)
S('sport5', g=([(-.46, .94), (.46, .94), (.54, .74), (.46, .52), (-.46, .52), (-.54, .74)], D(fill='mesh', bar='gloss', frame='gloss')), l=([(.58, .96), (.94, .98), (.92, .52), (.70, .54)], 'led', D(drl='low')), i=(trap(.62, .08, .56, .34), D(n=2)), badge=(1.02, .040, 'oval'), pl=.42)
S('ioniq', l=(box(.60, .78, .94, .92), 'led', D(drl='all', n=2, r=.008)), g=(box(-.54, .80, .54, .90), D(n=0, frame=None)), i=(trap(.66, .08, .60, .36), D(n=2)), badge=(1.0, .042, 'oval'), pl=.46)
S('vw_b3', l=(box(.46, .70, .93, .90), 'halo', D(amber=.22, r=.015)), i=(trap(.62, .12, .64, .36), D(n=3)), badge=(.80, .058, 'disc'), pl=.48)
S('vw_new', g=(trap(.46, .70, .47, .93), D(n=3, h=.016, frame=None)), l=([(.48, .93), (.94, 1.0), (.95, .84), (.66, .72), (.49, .72)], 'led', D(drl='low')), i=(trap(.70, .10, .60, .40), D(n=3)), badge=(.82, .056, 'disc'), pl=.48)
S('audi_q', g=([(-.32, .98), (.32, .98), (.42, .80), (.34, .30), (-.34, .30), (-.42, .80)], D(fill='vert', n=11, h=.014, bar='chrome', fw=.020)), l=([(.48, .96), (.94, 1.0), (.94, .82), (.66, .74), (.50, .80)], 'led', D(drl='low', n=3)), c=([(.52, .52), (.94, .56), (.93, .14), (.58, .12)], D(n=2)), badge=(.80, .055, 'wing'), pl=.46)
U('audi_r8', top=([(.84, .42), (.74, .45), (.56, .71), (.59, .85), (.70, .83), (.85, .60)], D(n=4, drl='front')), lamp=[(.50, .90), (.90, 1.04), (.94, .92), (.88, .78), (.58, .72)], kw=D(n=3), mid=[(-.40, .82), (.40, .82), (.46, .60), (.36, .16), (-.36, .16), (-.46, .60)], n=5, side=[(.54, .60), (.93, .62), (.92, .14), (.52, .12)], badge=(.96, .034, 'wing'), pl=.44)
S('audi_tt', g=([(-.34, .90), (.34, .90), (.38, .74), (.30, .28), (-.30, .28), (-.38, .74)], D(n=6, h=.010, fw=.014)), l=([(.46, .90), (.86, 1.04), (.94, .96), (.90, .78), (.58, .74)], 'xenon', D(drl='low')), c=([(.44, .44), (.93, .48), (.92, .16), (.50, .14)], D(n=1)), badge=(1.0, .036, 'wing'), pl=.50)
S('etron', g=([(-.36, .84), (.36, .84), (.44, .66), (.36, .42), (-.36, .42), (-.44, .66)], D(n=0, frame='gloss')), l=([(.46, .92), (.92, 1.02), (.94, .86), (.64, .76), (.48, .80)], 'led', D(n=2, drl='all')), c=([(.50, .56), (.94, .60), (.93, .12), (.56, .10)], D(n=1)), badge=(.94, .036, 'shield'), pl=.34)
S('merc_gt', g=([(-.36, .92), (.36, .92), (.48, .44), (-.48, .44)], D(fill='vert', n=13, h=.014, fw=.018)), l=([(.50, .92), (.82, 1.04), (.94, 1.0), (.90, .80), (.64, .74)], 'led', D(drl='top')), i=(trap(.60, .06, .56, .28), D(n=1)), c=([(.68, .50), (.94, .54), (.93, .16), (.72, .12)], D(n=1)), badge=(.68, .072, 'disc'), pl=.30)
S('merc_300', g=(ell(0, .58, .40, .22), D(n=1, h=.020, fw=.020)), badge=(.60, .085, 'disc'), bump=(.06, .22, 'chrome'), pl=None, lip=0)
with_round('merc_300r', 'merc_300', (.74, .84, .095)); F['merc_300'] = F['merc_300r']
S('eqs', g=([(-.60, .90), (.60, .90), (.54, .46), (-.54, .46)], D(fill='dots', bar='chrome', step=.055, frame='gloss')), l=([(.62, .92), (.94, .98), (.94, .84), (.66, .78)], 'led', D(drl='top')), line=(.93, .012, 'drl', .62, .010), i=(trap(.62, .08, .56, .30), D(n=1)), badge=(.68, .075, 'disc'), pl=.38)
S('defender_n', g=(box(-.40, .66, .40, .80), D(n=1, h=.020, bar='gloss', frame='gloss')), l=(box(.50, .62, .92, .90), 'led', D(drl='none', n=2)), i=(trap(.56, .06, .56, .36), D(n=2)), pl=.46)
with_round('defender_nr', 'defender_n', (.62, .76, .070), bezel='chrome'); F['defender_n'] = F['defender_nr']
S('bronco', g=(box(-.92, .60, .92, .90), D(n=2, h=.020, bar='gloss', frame='gloss')), bump=(.06, .36, 'plastic'), pl=.22, lip=0)
with_round('bronco_r', 'bronco', (.68, .75, .098), bezel='chrome')
S('f150', g=(trap(.52, .48, .54, .96), D(n=2, h=.050, fw=.026)), l=([(.62, .97), (.94, .98), (.94, .56), (.66, .54)], 'led', D(drl='all')), bump=(.06, .36, 'chrome'), fog=(.80, .22, .05), badge=(.74, .070, 'oval'), pl=.20, lip=0)
S('hummer_ev', g=(box(-.92, .66, .92, .88), D(n=0, frame='gloss')), l=(box(.60, .70, .90, .84), 'led', D(drl='all', n=1)), line=(.77, .030, 'drl', .56, .012), bump=(.06, .40, 'plastic'), pl=.24, lip=0)
S('wrangler_s', g=(trap(.40, .60, .44, .92), D(fill='vert', n=6, h=.044, bar='paint', frame='chrome', fw=.012, mat='dark')), i=(trap(.58, .08, .56, .34), D(n=2)), fog=FOG, pl=.44)
with_round('wrangler_sr', 'wrangler_s', (.62, .78, .080), (.84, .78, .060)); F['wrangler_s'] = F['wrangler_sr']
S('jaguar_f', g=([(-.32, .82), (.32, .82), (.36, .50), (-.36, .50)], D(fill='mesh', bar='chrome', fw=.016)), l=([(.54, .90), (.80, 1.16), (.92, 1.12), (.88, .84), (.66, .76)], 'led', D(drl='low')), c=([(.50, .42), (.93, .48), (.92, .12), (.56, .10)], D(n=1)), i=(trap(.40, .08, .38, .28), D(n=1)), badge=(.68, .045, 'disc'), pl=.38)
S('niva_x', g=(trap(.42, .60, .46, .92), D(n=2, h=.030, fw=.012)), l=([(.52, .96), (.94, .98), (.94, .70), (.56, .64)], 'halo', D(amber=.14)), i=(trap(.56, .08, .56, .34), D(n=2)), fog=FOG, badge=(.76, .055, 'oval'), pl=.44)
S('saab', g=([(-.44, .92), (.44, .92), (.30, .66), (.12, .74), (-.12, .74), (-.30, .66)], D(n=2, h=.010, fw=.016)), l=(MID, 'halo'), i=LOW, fog=FOG, badge=(.86, .042, 'disc'))
S('classic_lux2', g=(box(-.36, .56, .36, .94), D(fill='vert', n=24, h=.009, fw=.026, r=.012)), l=(box(.44, .66, .92, .90), 'xenon', D(r=.02)), i=(trap(.60, .08, .60, .26), D(n=1, frame='chrome')), badge=(.76, .05, 'oval'), pl=.36)
S('zil', g=(box(-.92, .56, .92, .86), D(n=8, h=.007, fw=.018, r=.015)), bump=(.14, .36, 'chrome'), pl=.12, lip=0)
with_round('zil_r', 'zil', (.58, .71, .070), (.80, .71, .070)); F['zil'] = F['zil_r']
S('zil2', g=(box(-.40, .44, .40, .92), D(fill='vert', n=20, h=.010, fw=.024, r=.012)), l=(box(.48, .56, .92, .86), 'halo', D(r=.02)), bump=(.12, .34, 'chrome'), pl=.12, lip=0)
S('rolls_o', g=(box(-.24, .44, .24, 1.0), D(fill='vert', n=18, h=.010, fw=.034, r=.010)), bump=(.14, .34, 'chrome'), pl=.12, lip=0)
with_round('rolls_old', 'rolls_o', (.52, .74, .072), (.76, .74, .072))
S('db', g=([(-.28, .76), (.28, .76), (.46, .50), (.40, .40), (-.40, .40), (-.46, .50)], D(n=5, h=.010, fw=.016)), bump=(.12, .28, 'chrome'), pl=.10, lip=0)
with_round('db5', 'db', (.72, .82, .092))
S('prew', g=(box(-.21, .20, .21, 1.02), D(fill='vert', n=14, h=.010, fw=.032, r=.02)), bump=(.02, .12, 'chrome'), pl=None, lip=0)
with_round('prewar', 'prew', (.46, .66, .110))
S('prew2', g=(box(-.18, .24, .18, .92), D(fill='vert', n=12, h=.010, fw=.022, r=.05)), pl=.10, lip=0)
with_round('prewar_s', 'prew2', (.42, .66, .085))
S('alfa_n', g=([(-.16, .92), (.16, .92), (0, .36)], D(n=4, h=.008, bar='gloss', fw=.014)), c=([(.24, .44), (.92, .48), (.91, .12), (.32, .10)], D(n=1)), badge=(1.0, .032, 'disc'), pl=None)
with_round('alfa_s', 'alfa_n', (.72, .92, .090), bezel='gloss')
U('lambo_s', lamp=[(.50, .92), (.92, 1.0), (.94, .88), (.60, .80)], drl='low', side=[(.56, .70), (.94, .70), (.93, .14), (.60, .12)], mid=trap(.50, .10, .44, .40), badge=(.90, .040, 'disc'), pl=.50)
S('pagani_n', g=(ell(0, .34, .34, .20), D(fill='mesh', bar='gloss', frame='gloss')), c=([(.46, .48), (.93, .52), (.92, .12), (.52, .10)], D(n=0)), badge=(.86, .028, 'oval'), pl=None, lip=.035)
with_round('pagani', 'pagani_n', (.70, .96, .062), (.84, .90, .050), bezel='gloss')


F['vaz_2101'] = lambda L: rounds(L, (.775, .70, .086))


def horseshoe(src):
    base = F[src]

    def g(L): base(L); L.grille([(-.105, .16), (.105, .16), (.135, .40), (.10, .60), (.04, .67), (-.04, .67), (-.10, .60), (-.135, .40)], fill='mesh', bar='chrome', step=.035, fw=.016)          # подкова Bugatti
    F[src] = g


horseshoe('bugatti')
# --- те же лица, но с фарами
def with_lamp(name, src, *lamp, **kw):
    base = F[src]

    def g(L): base(L); L.lamp(*lamp, **kw)
    F[name] = g


with_lamp('merc_220', 'merc_03', BIG, 'xenon')
with_lamp('bentley_b', 'bentley', [(.50, .90), (.90, 1.0), (.94, .92), (.88, .80), (.54, .78)], 'led', drl='all')
with_lamp('jeep_wk', 'wrangler_s', box(.52, .66, .92, .92), 'halo', amber=.16)
with_round('merc_300r', 'merc_300', (.74, .80, .092))
with_round('zil_r', 'zil', (.60, .71, .080), (.80, .71, .080))
S('maybach', g=(trap(.36, .56, .40, .98), D(fill='vert', n=15, h=.010, fw=.022)), l=(LED, 'led', D(drl='top')), i=(trap(.60, .10, .56, .34), D(n=3, bar='chrome', frame='chrome')), badge=(1.05, .032, 'disc'), pl=.44)
