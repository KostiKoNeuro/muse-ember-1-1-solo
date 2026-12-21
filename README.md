# Meta Muse Ember 1.1: пять тестов / five tests

**📺 YouTube-канал / YouTube channel:** [Ботанутый Костя](https://www.youtube.com/@kosti_neuro)

[Играть и скачать результаты (RU)](https://kostikoneuro.github.io/muse-ember-1-1-solo/?lang=ru) · [Play the results (EN)](https://kostikoneuro.github.io/muse-ember-1-1-solo/?lang=en)

[Смотреть ролик на YouTube](https://youtu.be/H1D-J95oL-Q) · [Watch the video (in Russian)](https://youtu.be/H1D-J95oL-Q)

Meta Muse Ember 1.1 в Claude Code через OpenRouter (провайдер Meta), максимальный уровень размышлений: пять заданий, по одному промпту, без правок. Все модели канала в одной таблице: https://rating.kostya.app

| # | Тест / Test | Время | Токены | По тарифу Meta |
|---|---|---:|---:|---:|
| 01 | [Снежный шар с пингвиньей деревней / A snow globe with a penguin village](https://kostikoneuro.github.io/muse-ember-1-1-solo/1-snow-globe/?lang=ru) | 18:18 | 9.9 млн | $0.076 |
| 02 | [Desktop Snow: снег на рабочем столе / Desktop Snow: snow on your desktop](https://kostikoneuro.github.io/muse-ember-1-1-solo/2-desktop-snow/?lang=ru) | 41:24 | 22.5 млн | $0.104 |
| 03 | [Снеговик едет искать лето / The snowman goes looking for summer](https://kostikoneuro.github.io/muse-ember-1-1-solo/3-cartoon/?lang=ru) | 31:00 | 14.8 млн | $0.087 |
| 04 | [Бот Crossfire против чемпиона / Crossfire vs the champion](https://kostikoneuro.github.io/muse-ember-1-1-solo/4-snowball-bot/?lang=ru) | 42:52 | 9.5 млн | $0.056 |
| 05 | [Neon Harbor: Milk Run / Neon Harbor: Milk Run](https://kostikoneuro.github.io/muse-ember-1-1-solo/5-gta/?lang=ru) | 27:22 | 14.3 млн | $0.091 |
| | **Итого / Total** | **2:40:56** | **70.9 млн** | **$0.41** |

<details>
<summary>Оценки (спойлер: сначала посмотрите ролик) / Scores (spoiler: watch the video first)</summary>

| # | Тест | Оценка |
|---|---|---:|
| 01 | Снежный шар | 8/10 |
| 02 | Снег на рабочем столе | 8/10 |
| 03 | Мультфильм | 8/10 |
| 04 | Бот против чемпиона | 10/10 |
| 05 | Своя GTA | 4/10 |
| | **Итого / Total** | **38/50** |

<!-- cartoon-minus-1 -->
Балл за мультфильм снижен на 1 после теста [DeepSeek V4.1 Flash 1214](https://youtu.be/xST9UXgomyA). / The cartoon score was lowered by 1 after the [DeepSeek V4.1 Flash 1214](https://youtu.be/xST9UXgomyA) test.
<!-- /cartoon-minus-1 -->

Официальный бой снежками (seed 1): Crossfire обыграл чемпиона Avalanche 3:1 и стал новым чемпионом канала.

</details>

Во время теста эндпоинт OpenRouter был бесплатным, реально потрачено $0; цены выше - по тарифу Meta после 15.12 ($0,07 вход, $0,002 из кэша, $0,35 выход за 1 млн токенов). Из 70.9 млн токенов 69.4 млн взяты из кэша. Музыку для мультфильма модель заказала через kie.ai ($0,06). Ember видит картинки и проверяла свои игры по скриншотам.

Файлы модели лежат без изменений: `*/game/`, бот `4-snowball-bot/arena/bots/my-bot.js`, программа снега в `2-desktop-snow/source` (в ней заменено только служебное имя приложения для Windows). Desktop Snow для Windows 11 и Python 3.10+: распакуйте [desktop-snow.zip](2-desktop-snow/desktop-snow.zip) и запустите `start_desktop_snow.bat`, он поставит PySide6. Three.js (тесты 01 и 05) грузится с CDN.

The model files are unchanged (except the Windows app id string in the desktop snow program). Desktop Snow needs Windows 11 and Python 3.10+: unzip `desktop-snow.zip` and run `start_desktop_snow.bat`. The endpoint was free during the test (real spend $0); costs are at Meta's list price.

[Telegram](https://t.me/kostik_neuro) · [YouTube](https://www.youtube.com/@kosti_neuro) · [Рейтинг / Rating](https://rating.kostya.app)

## License · Лицензия

© 2026 Ботанутый Костя. All rights reserved. Play and read the code freely; copying, re-uploading the games to other sites (Yandex Games, Poki, CrazyGames, itch.io…) or selling them needs written permission. Details and third-party licenses: [LICENSE](LICENSE). Original: https://rating.kostya.app

Играть и смотреть код можно; копировать, перезаливать игры на другие площадки и продавать — только с письменного разрешения. Подробно: [LICENSE](LICENSE).
