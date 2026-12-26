# -*- coding: utf-8 -*-
"""Каталог игры → форма, лицо и диски для каждой модели."""
import re, conf
RIM = dict(a='hatch', b='wagon', c='suv', d='coupe', e='minivan', f='kopeika_md', g='detochkin_md', h='vladivostok_md', i='w140_md', j='smotra_md', k='e38_md', l='oom500_md', m='pickup',
           n='camry', o='priora', p='samara', q='niva', r='gwagen', t='lc200', u='p911', v='huracan', w='alphard')
COL = dict(s=(.66, .67, .69), g=(.17, .175, .185), b=(.035, .035, .037), z=(.42, .29, .14), w=(.85, .85, .84))
BOX = dict(cowl=.24, wt=.33, rt=1.29, rb=1.335)
KIND = {
    's1': ('camry', dict(rt=.93, rb=1.18)), 's1f': ('camry', dict(rt=1.04, rb=1.30)), 's2': ('camry', dict(rt=.91, rb=1.16)), 's2f': ('camry', dict(rt=1.02, rb=1.29)), 's3': ('camry', {}), 'sa': ('wagon', dict(rt=.78, rb=1.08)), 'saf': ('wagon', dict(rt=.92, rb=1.24)), 'sp': ('priora', {}), 'hp': ('priora', dict(rt=1.08, rb=1.34)), 'wp': ('priora', dict(rt=1.30, rb=1.385)), 'sm': ('samara', {}), 'hm': ('samara', dict(rt=1.06, rb=1.33)),
    's5': ('suv', dict(lift=-.07, rt=.78, rb=1.10, wt=.40)), 's5f': ('suv', dict(lift=-.07, rt=.90, rb=1.24, wt=.40)),
    's0': ('smotra_md', {}), 's9': ('vladivostok_md', {}), 's8': ('oom500_md', {}), 's7': ('w140_md', {}), 's6': ('e38_md', {}), 'sk': ('kopeika_md', {}), 'skw': ('kopeika_md', dict(rt=1.33, rb=1.46)), 'sv': ('detochkin_md', {}),
    'h1': ('hatch', {}), 'h2': ('hatch', dict(cowl=.13, wt=.40, rt=1.14, rb=1.26, tumble=.05)), 'h9': ('vladivostok_md', dict(rt=1.02, rb=1.34)), 'w1': ('wagon', {}), 'w3': ('hatch', dict(rt=1.24, rb=1.32)), 'w4': ('hatch', dict(rt=1.26, rb=1.33, tumble=.06)), 'w9': ('vladivostok_md', dict(rt=1.18, rb=1.36)),
    'u1': ('suv', {}), 'ux': ('lc200', {}), 'un': ('gwagen', {}), 'uv': ('niva', {}), 'uc': ('suv', dict(rt=.98, rb=1.30)), 'uh': ('hatch', dict(lift=.05)),
    'c1': ('coupe', {}), 'cs': ('supra_md', {}), 'c80': ('supra80_md', {}), 'c9': ('supra_md', {}), 'c8': ('oom500_md', {}), 'c0': ('smotra_md', dict(rt=.84, rb=1.12)), 'c5': ('suv', dict(lift=-.07, rt=.76, rb=1.12, wt=.42)), 'c6': ('e38_md', {}), 'c7': ('w140_md', dict(rt=.98, rb=1.22)),
    'cm': ('huracan', {}), 'cmo': ('huracan', {}), 'cr': ('p911', {}), 'crs': ('p911rs', {}), 'co': ('coupe', {}),
    'p1': ('pickup', {}), 'v1': ('van', {}), 'v2': ('minivan', {}), 'v3': ('hatch', dict(cowl=.02, wt=.34, rt=1.22, rb=1.32)), 'v4': ('minivan', dict(rt=1.30, rb=1.33)), 'v5': ('van', {}), 'va': ('alphard', {}), 'v6': ('minivan', dict(cowl=-.16, wt=-.02, rt=1.30, rb=1.33)),
    'kb': ('kopeika_md', dict(rt=1.33, rb=1.46)), 'pw': ('detochkin_md', {}), 'bt': ('detochkin_md', dict(rt=.80, rb=1.16)), 'ct': ('pickup', {}),
}
MIDF = {'hyper', 'hyper2', 'ferrari_mid', 'mclaren', 'pagani', 'lotus', 'bugatti'}
LOWR = {'camry': .30, 'priora': .30, 'samara': .30, 'niva': .35, 'gwagen': .40, 'lc200': .40, 'p911': .40, 'p911rs': .40, 'huracan': .70, 'alphard': .35, 'suv': .40, 'wagon': .34, 'hatch': .40, 'coupe': .62, 'supra_md': .80, 'smotra_md': .30, 'vladivostok_md': .56}
LOWZ = {'camry': .50, 'priora': .42, 'samara': .42, 'niva': .50, 'gwagen': .50, 'lc200': .50, 'p911': .55, 'p911rs': .55, 'huracan': .62, 'alphard': .45, 'suv': .52, 'wagon': .50, 'hatch': .50, 'supra_md': .90, 'smotra_md': .45, 'coupe': .60, 'e38_md': .45, 'oom500_md': .93, 'vladivostok_md': .42}


def rows():
    out, brand = [], None
    for f in ('table1.txt', 'table2.txt', 'table3.txt'):
        for ln in open(f'{conf.HERE}/{f}', encoding='utf-8'):
            ln = ln.rstrip('\n')
            if not ln: continue
            if ln[0] == '@': brand = ln[1:]; continue
            a = ln.split('|'); m, kind, dims, fc, rim, ex = (a + [''] * 6)[:6]; out.append((brand, re.compile(m), m, kind, [float(v) / 100 for v in dims.split()], fc, rim, ex))
    return out


ROWS = rows()


def spec(brand, model):
    for b, r, m, kind, dm, fc, rim, ex in ROWS:
        if b == brand and r.search(model if m.endswith(' ') is False else model + ' '):
            if kind == 'co' and fc in MIDF: kind = 'cmo'
            base, d = KIND[kind]; d = dict(d); base = {'w140_md': 'oom500_md', 'e38_md': 'smotra_md'}.get(base, base) if fc not in ('keep', 'keep2') else base                  # у W140 и E38 капот с уступом: чужое лицо на них не садится, берём пятёрки E34 и E60
            d = dict(d); d.update(L=dm[0], W=dm[1], H=dm[2], WB=dm[3])
            for e in filter(None, ex.split(',')): k, v = e.split('='); d[k] = float(v)
            rs = rim.split(':'); d['rims'] = (RIM[rs[0]] if rim else None, COL[rs[1]] if len(rs) > 1 else None)
            return dict(base=base, kind=kind, d=d, face=fc, row=m, brand=brand)
    return None


if __name__ == '__main__':
    from app import car_catalog as C; import collections
    from looks import F
    bad = [f"{c['brand']}: {c['model']}" for c in C.CATALOG if not spec(c['brand'], c['model'])]; print('нет строки:', len(bad), bad[:40])
    used = collections.Counter(); faces = collections.Counter(); kinds = collections.Counter()
    for c in C.CATALOG:
        s = spec(c['brand'], c['model']); 
        if s: used[(s['brand'], s['row'])] += 1; faces[s['face']] += 1; kinds[(c['body'], s['kind'])] += 1
    print('строки без машин:', [(b, m) for b, _, m, *_ in ROWS if not used[(b, m)]]); print('нет лиц:', sorted({f for f in faces if f not in F and not f.startswith('keep')}))
    mism = {'sedan': 's', 'hatch': 'huv', 'suv': 'u', 'coupe': 'c', 'van': 'vk', 'pickup': 'pc', 'wagon': 'wsk'}; print('не тот кузов:', [(f"{c['brand']} {c['model']}", c['body'], spec(c['brand'], c['model'])['kind']) for c in C.CATALOG if spec(c['brand'], c['model']) and spec(c['brand'], c['model'])['kind'][0] not in mism[c['body']]][:60])
