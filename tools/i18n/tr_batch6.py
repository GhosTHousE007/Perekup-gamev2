# -*- coding: utf-8 -*-
# 3D-музей легенд (museum3d.js, empire.js), новые легенды W140 и E38, уход ЗИС-115С из коллекции
EXACT = {
    # зал и подписи
    "МУЗЕЙ ЛЕГЕНД": "MUSEUM OF LEGENDS",
    "КОЛЛЕКЦИЯ ПЕРЕКУПА": "A FLIPPER'S COLLECTION",
    "ЛЕГЕНДА": "LEGEND",
    "НОВЫЙ ЭКСПОНАТ": "NEW EXHIBIT",
    "← свайп — по залу →": "← swipe — around the hall →",
    "Крути пальцем · щипок — ближе": "Drag to spin · pinch to zoom",
    "Весь зал": "Whole hall",
    "Фары": "Headlights",
    "Дальше": "Next",
    "На реставрации · 3D-модель скоро": "Under restoration · 3D model coming soon",
    "В коллекции": "In the collection",
    "Легенда не найдена": "Legend not found",
    "СКОРО": "SOON",
    "Экспонат готовится": "Exhibit in preparation",
    "На реставрации: 3D-модель скоро привезут. История — уже здесь": "Under restoration: the 3D model is on its way. The story is already here",
    "📜 История": "📜 Story",
    "🔍 Осмотреть": "🔍 Inspect",
    "Ищи на торгах": "Look for it at auctions",
    "Где искать?": "Where to look?",
    "Где их ищут?": "Where are they found?",
    "Ждём": "Coming",
    "Год": "Year",
    "Оценка": "Value",
    "Пробег": "Mileage",
    "Номер": "Plate",
    "В музее с": "In the museum since",
    "🛠 Машина на реставрации: 3D-модель скоро привезут.": "🛠 The car is under restoration: the 3D model is on its way.",
    "Твоя коллекция легенд рынка": "Your collection of market legends",
    "🗂 Списком": "🗂 As a list",
    "🏛️ Открыть 3D-зал": "🏛️ Open the 3D hall",
    "🔍 Легенды ищут на онлайн-торгах": "🔍 Legends turn up at online auctions",
    "3D-музей не загрузился": "The 3D museum failed to load",
    "3D не загрузился": "3D failed to load",
    "WebGL недоступен": "WebGL is not available",
    # новые легенды
    "Mercedes-Benz S600 W140 «Шестисотый»": "Mercedes-Benz S600 W140 «The Six-Hundred»",
    "S600 W140 «Шестисотый»": "S600 W140 «The Six-Hundred»",
    "Главная машина девяностых: V12 на шесть литров, двойные стёкла и доводчики дверей. Про «шестисотый» сочиняли анекдоты, а на авторынке перед ним снимали шапки. Этот почти тридцать лет простоял в тёплом гараже и выглядит так, будто его только что пригнали из Штутгарта.":
        "The car of the nineties: a six-litre V12, double glazing and soft-close doors. People made up jokes about the «six-hundred», and at the car market they took their hats off to it. This one spent almost thirty years in a heated garage and looks as if it had just been driven in from Stuttgart.",
    "🏛️ Главная машина девяностых: V12 на шесть литров, двойные стёкла и доводчики дверей. Про «шестисотый» сочиняли анекдоты, а на авторынке перед ним снимали шапки. Этот почти тридцать лет простоял в тёплом гараже и выглядит так, будто его только что пригнали из Штутгарта.":
        "🏛️ The car of the nineties: a six-litre V12, double glazing and soft-close doors. People made up jokes about the «six-hundred», and at the car market they took their hats off to it. This one spent almost thirty years in a heated garage and looks as if it had just been driven in from Stuttgart.",
    "BMW 750iL E38 «Бумер»": "BMW 750iL E38 «Boomer»",
    "750iL E38 «Бумер»": "750iL E38 «Boomer»",
    "Чёрная длинная «семёрка» с V12 — та самая, после которой все BMW в стране стали «бумерами». Ксенон, телефон в подлокотнике и репутация машины, которую на трассе лучше пропустить вперёд.":
        "A long black 7 Series with a V12 — the very one that made every BMW in the country a «boomer». Xenon lights, a phone in the armrest and the reputation of a car you'd better let pass on the highway.",
    "🏛️ Чёрная длинная «семёрка» с V12 — та самая, после которой все BMW в стране стали «бумерами». Ксенон, телефон в подлокотнике и репутация машины, которую на трассе лучше пропустить вперёд.":
        "🏛️ A long black 7 Series with a V12 — the very one that made every BMW in the country a «boomer». Xenon lights, a phone in the armrest and the reputation of a car you'd better let pass on the highway.",
    "Купленная легенда сразу встаёт на постамент: продать её нельзя.": "A bought legend goes straight onto a pedestal and can't be sold.",
}
PAT = {
    "ЛЕГЕНДА №{#}": "LEGEND #{1}",
    "ЛЕГЕНДА №{#} · {#}": "LEGEND #{1} · {2}",
    "В коллекции с {}": "In the collection since {1}",
    "В коллекции с {} · {} ₽": "In the collection since {1} · {2} ₽",
    "Оценка {} ₽": "Valued at {1} ₽",
    "Легенда {#}": "Legend {1}",
    "Коллекция игрока {}": "{1}'s collection",
    "3D-модель: {}": "3D model: {1}",
    "Ещё {#} легенда — скоро.": "{1} more legend — soon.",
    "Ещё {#} легенды — скоро.": "{1} more legends — soon.",
    "Ещё {#} легенд — скоро.": "{1} more legends — soon.",
    "🏛️ {} ушёл из коллекции музея. На его постаменте теперь {}": "🏛️ {1} has left the museum collection. Its pedestal now holds {2}",
    "🏛️ {} ушёл из коллекции музея. На его постаменте теперь {} и {} ₽ компенсации":
        "🏛️ {1} has left the museum collection. Its pedestal now holds {2}, plus {3} ₽ in compensation",
    "🏛️ {} больше не экспонат музея — машина осталась в гараже, её можно продать":
        "🏛️ {1} is no longer a museum exhibit — the car stays in your garage and can be sold",
    "Музей: компенсация за {}": "Museum: compensation for {1}",
}
