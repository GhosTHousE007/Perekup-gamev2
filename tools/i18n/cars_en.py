# Перевод названий моделей (каталог) и марок
import json, re, sys
sys.path.insert(0, __import__('os').path.join(__import__('os').path.dirname(__file__), '..', '..', 'app'))
import car_catalog as c
import empire as E
M = {
"1 серии E87":"1 Series E87","1 серии F20":"1 Series F20","111 (классика)":"111 (classic)","12 ЗИМ":"12 ZIM",
"12Cilindri «Тур по Европе»":"12Cilindri «Tour of Europe»","13 «Чайка» (классика)":"13 «Chaika» (classic)","14 «Чайка»":"14 «Chaika»",
"21 «Волга»":"21 «Volga»","2101 «Копейка»":"2101 «Kopeika»","2126 «Ода»":"2126 «Oda»","24 «Волга»":"24 «Volga»","240 (классика)":"240 (classic)",
"2715 «Каблук»":"2715 «Kabluk»","3 серии E21":"3 Series E21","3 серии E30":"3 Series E30","3 серии E36":"3 Series E36","3 серии E46":"3 Series E46",
"3 серии E90":"3 Series E90","3 серии F30":"3 Series F30","3 серии G20":"3 Series G20","300 SL (классика)":"300 SL (classic)","3102 «Волга»":"3102 «Volga»",
"3110 «Волга»":"3110 «Volga»","31105 «Волга»":"31105 «Volga»","4 серии":"4 Series","41047 (классика)":"41047 (classic)",
"41047 «Членовоз» (бронированный)":"41047 «Chlenovoz» (armoured)","4x4 Урбан":"4x4 Urban","5 серии E34":"5 Series E34","5 серии E39":"5 Series E39",
"5 серии E60":"5 Series E60","5 серии F10":"5 Series F10","5 серии G30":"5 Series G30","5 серии G60":"5 Series G60","6 серии":"6 Series",
"7 серии E38":"7 Series E38","7 серии E65":"7 Series E65","7 серии F01":"7 Series F01","7 серии G11":"7 Series G11","7 серии G70":"7 Series G70",
"8 серии E31":"8 Series E31","944 (классика)":"944 (classic)","965 «Запорожец»":"965 «Zaporozhets»","968 «Запорожец»":"968 «Zaporozhets»",
"Beetle (классика)":"Beetle (classic)","C5 (1-е поколение)":"C5 (1st gen)","Century (3-е поколение)":"Century (3rd gen)","Countach (классика)":"Countach (classic)",
"Defender (классика)":"Defender (classic)","Defender (новый)":"Defender (new)","E 500 W124 «Волчок»":"E 500 W124 «Volchok»",
"E9 3.0 CSL «Бэтмобиль»":"E9 3.0 CSL «Batmobile»","Fit (1-е поколение)":"Fit (1st gen)","G-Class (новый)":"G-Class (new)","G5 (гоночный)":"G5 (racing)",
"GS (3-е поколение)":"GS (3rd gen)","Harrier (3-е поколение)":"Harrier (3rd gen)","IS (2-е поколение)":"IS (2nd gen)","Mustang (5-е поколение)":"Mustang (5th gen)",
"Mustang (6-е поколение)":"Mustang (6th gen)","NSX (1-е поколение)":"NSX (1st gen)","NSX (2-е поколение)":"NSX (2nd gen)","Polo лифтбек":"Polo liftback",
"Polo седан":"Polo sedan","Q5 (2-е поколение)":"Q5 (2nd gen)","Q7 (2-е поколение)":"Q7 (2nd gen)","RX (4-е поколение)":"RX (4th gen)","RX (5-е поколение)":"RX (5th gen)",
"RX 300 (1-е поколение)":"RX 300 (1st gen)","RX 350 (3-е поколение)":"RX 350 (3rd gen)","S40 (2-е поколение)":"S40 (2nd gen)",
"Skyline 2000GT-R «Хакосука»":"Skyline 2000GT-R «Hakosuka»","Soul (1-е поколение)":"Soul (1st gen)","Testarossa (классика)":"Testarossa (classic)",
"XC60 (2-е поколение)":"XC60 (2nd gen)","XC90 (2-е поколение)":"XC90 (2nd gen)","i30 (1-е поколение)":"i30 (1st gen)","Ё-мобиль":"Yo-mobile","Буханка":"Bukhanka",
"ВАЗ":"VAZ","Веста":"Vesta","Веста NG":"Vesta NG","Веста SW Cross":"Vesta SW Cross","Волга Сайбер":"Volga Siber","ГАЗ":"GAZ","Газель Next":"Gazelle Next",
"Гранта":"Granta","Гранта (рестайлинг)":"Granta (facelift)","Гранта Кросс":"Granta Cross","Гранта лифтбек":"Granta liftback","ЗАЗ":"ZAZ","ЗИЛ":"ZIL",
"ЗИС":"ZIS","ИЖ":"IZh","Искра":"Iskra","Калина":"Kalina","Калина 2":"Kalina 2","Калина Спорт":"Kalina Sport","Ларгус":"Largus","Ларгус (новый)":"Largus (new)",
"М-1 «Эмка»":"M-1 «Emka»","М-20 «Победа»":"M-20 «Pobeda»","Москвич":"Moskvich","Нива":"Niva","Нива 2121 (классика)":"Niva 2121 (classic)",
"Нива Bronto":"Niva Bronto","Нива Легенд":"Niva Legend","Нива Тревел":"Niva Travel","Ока (ВАЗ 1111)":"Oka (VAZ 1111)","Патриот":"Patriot",
"Патриот (рестайлинг)":"Patriot (facelift)","Приора":"Priora","Приора универсал":"Priora wagon","Прототип":"Prototype","Профи":"Profi","Соболь":"Sobol",
"Таврия":"Tavria","Тигр":"Tigr","УАЗ":"UAZ","Хантер":"Hunter",
}
B = {"ВАЗ":"VAZ","ГАЗ":"GAZ","ЗАЗ":"ZAZ","ЗИЛ":"ZIL","ЗИС":"ZIS","ИЖ":"IZh","Москвич":"Moskvich","УАЗ":"UAZ","Ё-мобиль":"Yo-mobile"}
out = dict(M)
for t in c.CATALOG:
    br, mo = t["brand"], t["model"]
    if re.search(r'[А-Яа-яЁё]', br + mo):
        en = f"{B.get(br, br)} {M.get(mo, mo)}"
        out[f"{br} {mo}"] = en
        out[f"{br} {mo}".replace("«", '"').replace("»", '"')] = en.replace("«", '"').replace("»", '"')
        out[mo.replace("«", '"').replace("»", '"')] = M.get(mo, mo).replace("«", '"').replace("»", '"')
import os
json.dump(out, open(os.path.join(os.path.dirname(__file__), 'cars_en.json'), 'w'), ensure_ascii=False)
print(len(out))
