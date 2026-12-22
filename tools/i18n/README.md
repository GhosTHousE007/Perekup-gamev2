# Английский перевод

`app/static/i18n_en.js` — словарь RU→EN. Блок между `/*TR2-BEGIN*/` и `/*TR2-END*/` собирается отсюда:

    python3 tools/i18n/cars_en.py      # названия моделей из каталога → cars_en.json
    python3 tools/i18n/build.py tools/i18n/tr_batch1.py tools/i18n/tr_batch2.py tools/i18n/tr_batch3.py tools/i18n/tr_batch4.py tools/i18n/tr_batch5.py tools/i18n/tr_batch6.py tools/i18n/tr_batch7.py tools/i18n/tr_batch8.py tools/i18n/tr_batch9.py

В `PAT` шаблоны: `{}` — любой текст, `{#}` — число, `{t}` — время ЧЧ:ММ; в английском `{1}`, `{2}`… и `{1|car|cars}` — форма слова по числу.
