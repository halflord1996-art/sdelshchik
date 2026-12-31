# 31.12.2026 — P3 независимой приёмки: устаревший тест JSON-экспорта при миграции

**Приложение:** `release/v31-hardening-2026-12-31` SHA `6ab6683c48ca8803a35af6c73539c12cb5e3cc21`.
**Старый клиент:** фактическая папка `preview` из Pages commit `eb3bbd9e49ce696ea4175daa36ff0dfc99fe1cd0`, извлечена git archive исключительно локально.
**Браузер:** Chromium 158.0.8127.0, Playwright, localhost, синтетический личный журнал; все внешние запросы блокируются, никаких записей в Supabase и воздействия на рабочий сайт.

## До исправления

Без изменений запущен `v2/tests/browser-suite/production-v31-migration.py` из указанного SHA. Exit=1 после успешного открытия и миграции 3.1, на первом новом JSON:

```
line 58: button(p,'История').click();after=archive(p,root/'after.json')
line 16: with p.expect_download() as dl:button(p,'Экспорт данных JSON').click()
playwright._impl._errors.TimeoutError: Locator.click: Timeout 30000ms exceeded.
- waiting for get_by_role("button", name="Экспорт данных JSON", exact=True)
```

Причина: settings.js в 3.1 **перемещает** существующий экспорт из истории в единый диалог настроек, сохраняя обработчик `backup()`. Сам сценарий предполагал, что кнопка по-прежнему находится в истории (как в 3.0). Это ошибка селектора автоматизированного теста, а не установленная потеря данных.

## Исправление и дополнительная проверка цен

Commit тестового изменения `087acf672446d1675cd4dbe74857a4d9422e8176` на ветке `fix/v31-export-regression-2026-12-31`.

Тест теперь проверяет release marker:
- production-v3: реальная кнопка «Экспорт данных JSON» в истории;
- production-v31 и recovery-v31: переход «Экспорт и резервные копии → Настройки», проверка видимого диалога и единственной кнопки, реальное скачивание JSON, закрытие диалога;
- неизвестный release: явный FAIL, не fallback.

Дополнительное первоначальное строгое сравнение массивов rates выявило изменение формата, но не содержимого. Диагностика показала: все 12 исходных строк 3.0 совпали по имени, цене (включая три null), ключу. 3.1 добавила к старым трехэлементным строкам фактические legacy default значения: единица `шт.`, избранное `true`. Например, `["Обычная дверь",800,"двер"]` → `["Обычная дверь",800,"двер","шт.",true]`. Новый тест нормализует **только отсутствующие** поля, не цены и не имеющиеся значения.

Для усиления доказательства на 3.0 через UI реально изменена цена «Полуторка» 1777 ₽ и добавлен новый вид работ с собственной ценой 1234 ₽ и единицей м². Проверены полные снимки records/payments/rates до/после (rates с нормализованными старыми defaults лишь на границе 3.0→3.1). После записи нового отчёта 3.1, rollback и повторного обновления сравнение уже без нормализации. Не обнаружено перезаписи или утраты старых пользовательских цен.

## После исправления

Фактический повтор **exit=0; 3/3 PASS**:

```
PASS same-origin automatic consent migration: saved record/payment/rates, draft, old auth storage key/theme, no test-key collision, encrypted storage, custom rate and legacy default metadata, goal 48.5% and 42.5%
Rollback caches immediately: ['sdel-pwa:http://127.0.0.1:44825/preview/:f5152d8851875f24fde5']
PASS offline restart + company safe fallback + sibling isolation + rollback worker retirement and encrypted recovery including post-release saved work
PASS repeated update after rollback preserves both records/payments/rates and no duplicate
```

| Проверка | Итог |
|---|---|
| Экспорт 3.0 и 3.1 обычным пользовательским путём | PASS |
| Старый отчёт, выплата, черновик, права на локальный профиль, тема, namespace | PASS |
| Изменённый пользовательский тариф 1777 ₽, новый 1234 ₽/м², остальные цены/null и метаданные | PASS |
| Повторное открытие офлайн, закрытие корпоративного режима без сети | PASS |
| Запись нового 3.1 отчёта, локальный rollback с прекращением регистрации старого worker | PASS |
| Экспорт из recovery, затем повторный upgrade | PASS: 2 отчёта, 1 исходная выплата, точные JSON arrays records/payments/rates, нет дубля |

Доказательство конкретных локальных артефактов SHA256:
- 3.0 index.html: `d2775f32215a5265c3f8ce7842afaa9acb322e1f83fa1a9816a20c8f0c0df5c9`
- isolated 3.1 index.html: `1d3f745f49eb2852449a422a7a3d58250368fba942e3ef85185382b38b51618a`
- isolated 3.1 sw.js: `e607194597c153079188d6101c5f47d43a8bcb0d06398325e04b862c73c1c8e8`
- rollback sw.js: `a4411e23a391094807bfa8987b072f45678baa7f122d1ff3a14ec3941f7398d1`

Это production-shaped сборка с **вымышленным** public key, не реальный рабочий артефакт. Повторимый сценарий использует SDEL_V30_DIST, SDEL_V31_DIST, SDEL_ROLLBACK_DIST, CHROMIUM_BIN. Новый release build выполнен через npm run build, pwa-prototype/build.mjs, rollback — ops/prepare-v31-rollback.mjs. Ни прикладной код, ни конфигурация Auth, ни test DB, ни main / Pages не изменялись; повторный общий npm suite не нужен для изменения только теста и документации. Результат не подтверждает живую авторизацию или физические устройства.
