import json, re, sys, importlib.util
import os
ROOT=os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
P=os.path.join(ROOT, 'app', 'static', 'i18n_en.js')
s=open(P,encoding='utf-8').read()
s=re.sub(r'\n/\*TR2-BEGIN\*/.*?/\*TR2-END\*/\n', '\n', s, flags=re.S)
EXACT, PAT = {}, {}
for f in sys.argv[1:]:
    spec=importlib.util.spec_from_file_location("m", f); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    EXACT.update(getattr(m,'EXACT',{})); PAT.update(getattr(m,'PAT',{}))
cars=json.load(open(os.path.join(os.path.dirname(__file__), 'cars_en.json')))
sys.path.insert(0, os.path.join(ROOT, 'app'))
import empire as E
leg_en={"kopeika":"2101 «The Billion-Ruble Kopeika»","oom500":"M5 E34 «OOM 500»","supra":"Supra A80 «10 seconds»","detochkin":"21 Volga of Detochkin",
        "vladivostok":"Mark II JZX100 «Vladivostok»","stalin":"115S «Stalin's armoured car»","smotra":"M5 E60 «Smotra»",
        "w140":"S600 W140 «The Six-Hundred»","e38":"750iL E38 «Boomer»"}
BR={"ВАЗ":"VAZ","ГАЗ":"GAZ","ЗИС":"ZIS"}
for lg in E.LEGENDS:
    en_model = leg_en[lg["key"]]
    cars[lg["model"]] = en_model
    cars[f'{lg["brand"]} {lg["model"]}'] = f'{BR.get(lg["brand"], lg["brand"])} {en_model}'
allx = {**cars, **EXACT}
block = "\n/*TR2-BEGIN*/\nObject.assign(window.I18N_EN, " + json.dumps(allx, ensure_ascii=False) + ");\n" \
        "window.I18N_EN_P = Object.assign(window.I18N_EN_P || {}, " + json.dumps(PAT, ensure_ascii=False) + ");\n/*TR2-END*/\n"
s = s.rstrip() + "\n" + block
open(P,'w',encoding='utf-8').write(s)
print("exact", len(allx), "pat", len(PAT))
