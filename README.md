# НЕФОРМАТ · Барбершоп

Telegram Mini App для записи в сеть барбершопов и отдельная CRM по адресу `/crm`. Название, филиалы, команда, тарифы и демонстрационный клиент вымышлены.

## Локальное демо

Требуется Node.js 24. Скопируйте `.env.example` в `.env`, затем выполните:

```powershell
Copy-Item .env.example .env
npm ci
npm test
npm run dev
```

- Клиентское приложение — http://127.0.0.1:3439/
- CRM — http://127.0.0.1:3439/crm
- Проверка процесса — http://127.0.0.1:3439/api/health

Откройте CRM в том же браузере. Демо-клиент получает 480 бонусов. На ближайшие две недели у вымышленных мастеров есть смены, перерывы, отдельные занятые часы и дни без окон. В CRM можно добавить мастера, назначить недельный график или график 2/2, изменить отдельную дату, вручную записать клиента, перенести, отменить или завершить визит. Аналитика показывает данные за 30 дней и включает вымышленные визиты в демо. Для публичного серверного демо задайте HTTPS-адрес в `PUBLIC_URL` и длинный `DEMO_CRM_KEY` (от 16 символов). В демо Telegram-уведомления отключены.

## Архитектура

- `src/client.ts` — клиент и CRM, компоненты страниц и интеграция Telegram Web Apps API.
- `src/server.ts` — HTTP API и раздача интерфейса с одного origin.
- `src/store.ts` — SQLite, транзакции записи и начисления бонусов. Слоты рассчитываются с учётом длительности услуги.
- `src/telegram-auth.ts` — проверка подписи и возраста Telegram initData.
- `src/bot.ts` — команды, webhook и очередь напоминаний с повторными попытками.
- `src/catalog.ts` — филиалы, мастера, услуги и правила цен.

Календарь работает по Москве. Новые визиты и переносы в приложении и CRM начинаются в :00 или :30. Горизонт записи — 30 дней вперёд. Услуга должна целиком помещаться в смену без пересечения с перерывом или другими визитами. Разовая смена приоритетнее недельного графика и цикла 2/2. Сервер проверяет изменения графика на конфликты с подтверждёнными визитами. При записи клиент видит полную цену, скидку, списанные бонусы и итог. Оплата происходит в барбершопе.

В разделах CRM «Услуги» и «Акции» владелец меняет каталог и видимость. Скрытые позиции недоступны для новых записей. Цена, длительность и название уже оформленного визита сохраняются. Применяется наибольшая подходящая скидка и наибольшая подходящая ставка кешбэка. В таблице клиентов Telegram-ник берётся из подписанных данных Telegram, а телефон и город указываются в профиле или при ручной записи.

Владелец видит всю сеть, настраивает каталог и роли и просматривает журнал изменений. Администратор работает со своим филиалом, мастер видит своё расписание, записи и загрузку. Отчёт «Загрузка» считает часы по записям и рабочему графику за выбранный период включительно. При выборе одного дня доступна детализация по часам.

Клиент оставляет заявку ожидания для выбранных мастера, услуги, даты и интервала. Бот предлагает подходящее свободное окно. Оно остаётся общедоступным до подтверждения записи. В браузерном демо появление окна и подтверждение визита можно проверить в профиле клиента.

Длительности демоверсии — 60 минут на мужскую стрижку, 45 на моделирование бороды с уходом, 30 на машинку и 90 на комплекс. Комплекс включает резерв на консультацию и укладку. Ориентиры по рынку: [FIRM](https://firmbarbershop.ru/services), [Manful](https://manfulbarber.ru/) и [M2 Barber](https://m2barber.ru/).

## Лояльность и акции

Кешбэк на оплаченную сумму составляет 5% с первого визита, 7% после двух завершённых визитов и 10% после пяти. 1 бонус равен 1 ₽. До 30% стоимости можно оплатить бонусами в любом филиале. Бонусы начисляются, когда администратор завершает визит. При отмене списанная сумма возвращается.

С 15 декабря по 10 января действует кешбэк 12% вместо обычной ставки и скидка 10% на «Стрижка + борода». В расчёте участвует дата визита. Скидка и списание бонусов совместимы.

Клиент без активных или завершённых записей получает 15% на первый визит из приложения. Праздничная и приветственная скидки не суммируются. Бонусы можно применить после скидки.

## Подключение Telegram

1. В [@BotFather](https://t.me/BotFather) создайте бота командой `/newbot`. Название — **НЕФОРМАТ · Запись в барбершоп**. Вариант username — `neformat_barbershop_bot`, если он свободен.
   Для аватара используйте [avatar.png](assets/telegram/avatar.png), а для обложки — [welcome.png](assets/telegram/welcome.png). Бот отправляет обложку при `/start`.
2. На сервере задайте `DEMO_MODE=false`, `BOT_TOKEN`, `PUBLIC_URL` (HTTPS, без пути), `TELEGRAM_WEBHOOK_SECRET` (от 16 символов, буквы/цифры/дефис/подчёркивание) и `CRM_ADMIN_IDS` (числовые Telegram ID владельцев через запятую). Владельцы назначают роли сотрудников в CRM. Токен и секрет храните в менеджере переменных хостинга.
3. В BotFather настройте Main Mini App или кнопку меню с адресом `PUBLIC_URL`. Для проверки уведомлений откройте бота и нажмите «Старт», затем используйте кнопку **Записаться**. Команда `/crm` отправит кнопку CRM администратору.
4. Установите webhook из локального терминала с уже заданными секретами:

```powershell
$neformatWebhook = @{
  url = "$env:PUBLIC_URL/api/telegram"
  secret_token = $env:TELEGRAM_WEBHOOK_SECRET
  allowed_updates = @("message", "callback_query")
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "https://api.telegram.org/bot$($env:BOT_TOKEN)/setWebhook" -ContentType "application/json" -Body $neformatWebhook
Invoke-RestMethod -Uri "https://api.telegram.org/bot$($env:BOT_TOKEN)/getWebhookInfo"
```

Бот отправляет подтверждение сразу после записи, затем напоминания за сутки и за два часа. Для записи, созданной позже соответствующего порога, прошедшее напоминание пропускается. Через 21 день после завершённого визита придёт предложение освежить стрижку или бороду, если у клиента нет более поздней подтверждённой или завершённой записи. Для доставки Telegram должен разрешать боту отправлять сообщения этому клиенту. Mini App запрашивает полноэкранный режим на совместимых клиентах и расширяет область на остальных.

## GitHub и деплой

GitHub Actions запускает проверку при push и pull request. [Приложение на GitHub Pages](https://kozhevnikovaonline-beep.github.io/forma-barber/) и [CRM](https://kozhevnikovaonline-beep.github.io/forma-barber/?screen=crm) используют тестовые записи из одного браузера. Само приложение использует сервер Node.js и постоянную базу SQLite.

Для ссылок «Приведи друга» укажите `TELEGRAM_BOT_USERNAME` и включите Main Mini App в BotFather. Другу нужно принять приглашение до первой записи. После завершения его первого визита в CRM вы получите 1 000 бонусов, друг — 500. В демо на Pages кнопка «Открыть как друг» создаёт отдельный профиль в том же браузере.

### Временная проверка на одном сервере без бота

[GitHub Codespaces](https://docs.github.com/en/codespaces/developing-in-a-codespace/forwarding-ports-in-your-codespace) может запустить сервер Node.js и открыть временный HTTPS-адрес. Используйте вымышленные данные. В Codespace с Node.js 24 выполните:

```bash
npm ci
npm run build
export DEMO_MODE=true DEMO_SHARED=true PORT=3439
export PUBLIC_URL="https://${CODESPACE_NAME}-3439.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
read -rsp 'Ключ демо CRM (от 16 символов): ' DEMO_CRM_KEY; echo
export DEMO_CRM_KEY
npm start
```

На вкладке **Ports** откройте проброшенный порт 3439 с видимостью **Public**, если нужно тестировать с другого устройства. Адрес приложения — `PUBLIC_URL`, CRM — `PUBLIC_URL/crm`. Для CRM потребуется введённый ключ. У клиентов раздельные кабинеты, а расписание и доступность общие. Ключ и данные SQLite не добавляйте в репозиторий. Codespace [останавливается по таймауту](https://docs.github.com/en/codespaces/setting-your-user-preferences/setting-your-timeout-period-for-github-codespaces), поэтому такой стенд подходит для проверки синхронизации во время сеанса.

Для Render подключите GitHub-репозиторий как Blueprint с `render.yaml`. Заполните запрошенные секреты и HTTPS-адрес сервиса. В шаблоне используется платный постоянно работающий экземпляр с диском, чтобы очередь напоминаний работала без открытого приложения. При использовании другого хостинга запустите `npm ci --include=dev && npm run build` и `npm start`, подключите HTTPS и укажите `DATABASE_PATH` на постоянном диске. Разворачивайте один экземпляр сервиса. Резервируйте базу средствами SQLite или моментальными снимками диска.

## Что понадобится для рабочего запуска

- Доступ к GitHub или адрес репозитория с правом записи.
- Доступ к выбранному HTTPS-хостингу и настройка постоянного диска.
- Токен бота и секрет webhook в хранилище хостинга, а также Telegram ID администраторов. Токен в чат присылать не нужно.
- Для замены демоданных — реальные названия и адреса филиалов, графики мастеров, услуги, длительности, цены и логотип.

## Фото

- [Barney Goodman — интерьер для главной](https://unsplash.com/photos/an-empty-barbershop-interior-with-several-chairs-and-mirrors-AXurvQTtO3Y)
- [The New York Public Library, винтажный барбершоп](https://unsplash.com/photos/barber-cutting-hair-in-a-vintage-barbershop-0eqUBcAeOtc)

Фото услуг: [Langanis Studio — готовая мужская стрижка](https://unsplash.com/photos/textured-fade-haircut-on-person-nahzpyAy-hw), [Mr Shave — оформление бороды](https://unsplash.com/photos/barber-trimming-beard-in-salon-4k60yfGy7fU), [John Karlo Mendoza — стрижка в барбершопе](https://unsplash.com/photos/barber-cutting-mans-hair-idzUojjazCg), [Kristina Goncharova — стрижка машинкой](https://unsplash.com/photos/barber-cutting-hair-with-clippers-in-a-salon-pO49qpbotvA).

Стоковые портреты для демонстрационных профилей: [Volodymyr Kozhevnikov](https://unsplash.com/photos/portrait-of-man-with-short-hair-NbXjJOEfNeo), [Alexander Sutton](https://unsplash.com/photos/man-with-short-hair-beard-and-mustache-k3qHyLgkZgM), [Michael Odida](https://unsplash.com/photos/young-man-portrait-in-black-white-u3XflW1cSI8), [Dmitry Reshetnikov](https://unsplash.com/photos/man-with-beard-wearing-black-shirt-outdoors-5Xh7Q-H0x7A).

[Лицензия Unsplash](https://unsplash.com/license) · [Telegram Mini Apps API](https://core.telegram.org/bots/webapps)

Резервные аватарки мастеров: [Venti Views](https://unsplash.com/photos/a-close-up-of-a-man-with-a-beard-DPs27aBIhEw), [Bùi Hoàng Long](https://unsplash.com/photos/a-man-with-a-short-haircut-and-a-shirt-on-yHuHAnVMKJs), [Levi Meir Clancy](https://unsplash.com/photos/a-man-with-a-short-haircut-wearing-a-black-shirt-LkkujLFdv24).
