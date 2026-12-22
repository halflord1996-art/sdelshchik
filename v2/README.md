# Сдельщик 2.0 — тестовый контур

Отдельная версия «Сдельщика» в ветке `test-v2`. Основной сайт и его данные не используются. Публичная тестовая ссылка: [Сдельщик 2.0](https://sdelshchik-v2-test.lushnook64.chatgpt.site/).

- **Личный режим:** выбор направления, пакет работ, история с исправлениями, итоги дня и месяца, редактируемый прайс, 1–4 работника, работы без известной стоимости, объекты, комментарий, даты, локальный черновик, импорт и экспорт JSON.
- **Бригадный режим:** отдельная учётная запись руководителя, мастера без почты по одноразовому коду, объекты и необязательные планы, комментарии, серверные пакеты, индивидуальные подтверждения, уведомления и исправления с проверкой версии. Расценки автора недоступны другим; участник получает только свою рассчитанную долю.
- [Инструкция для тестировщика](TEST-LOGIN.md) · [Отчёт и ограничения](TEST-REPORT.md) · [Воспроизводимые браузерные сценарии](tests/browser-suite/ACCEPTANCE.md).

## Запуск с отдельной тестовой базой

1. Создать локальный тестовый Supabase (Supabase CLI и Docker) или использовать отдельный тестовый проект. Применить **все** SQL-миграции из `supabase/migrations/` в порядке имён. Для нового локального окружения: в `v2/` выполнить `supabase init`, затем `supabase start` и `supabase db reset`. Не выполнять reset для существующего удалённого проекта или реальных данных.
2. В Auth оставить подтверждение почты для руководителя, минимальную длину пароля 12 и включить анонимные сессии для мастера по коду. Указать точный URL теста среди разрешённых возвратов после письма. Локальная почта в Mailpit; для облака отдельно проверяется доставка. После запроса сброса пароля открывать письмо в том же браузере, который его запросил (PKCE).
3. Скопировать `web/.env.example` в `web/.env.local`; заполнить URL отдельной базы и её **публичный** publishable key (или legacy anon key). Не добавлять service-role ключ, токены или пароли в Vite, Git или артефакты. Пользоваться только вымышленными профилями.
4. В `v2/` выполнить `npm ci`, `npm test`, `npm run build`. Для интерактивного запуска: `npm run dev`. Для проверки ролей открыть отдельные профили браузера, не вкладки одного профиля.
5. Не сливать изменения в рабочую ветку и не настраивать DNS без явного одобрения владельца. Отчёт и код тестовой версии обновлять в тестовой ветке.

Вход мастера привязан к браузеру. Код используется один раз, действует 24 часа и не служит паролем существующего аккаунта. Прежде чем передавать тестовую ссылку, убедитесь, что она открывается без ChatGPT, а тестовые записи идут в отдельную базу.

## Separate test build 3.0 (2026-12-22)
From v2:
- npm ci
- npm test
- Set VITE_SDELSHCHIK_PROFILE=test-v3, VITE_SUPABASE_URL to the isolated project and its VITE_SUPABASE_PUBLISHABLE_KEY. Keep credentials out of Git. The production ref is rejected in V3.
- npm run build and serve web/dist as an HTTPS static site in a separate folder or host.
- Apply migrations in order to the TEST project; V3 company and finance migrations are additive and preserve 2.0 history. Configure Supabase Auth's allowed redirect URLs for the test origin.
- Lead signs up with email/password, creates company. Master makes a fresh device session using a single-use invitation. The worker alone keeps a recoverable one-time secret. See V3-COMPANY.md and V3-FINANCE.md.
- Re-run the independent browser/DB suite and the leader/dashboard UI test suites. Test fixtures never enter the working database.
