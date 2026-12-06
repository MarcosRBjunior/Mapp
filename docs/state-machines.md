# Máquinas de estado do Mapp

Mapa das máquinas de estado do `api` (10) e do `web` (13): estados, invariantes, transições e os estados inválidos alcançáveis (defeitos). Auditoria feita em 2026-12-06 sobre o commit `5d2d1aa`, com sondas descartáveis (integração no banco `mapp_test`, Playwright e Vitest) que reproduziram os defeitos marcados como confirmados. Nenhuma fonte real foi chamada.

Este documento deve ser atualizado sempre que uma máquina mudar (estado novo, transição nova, guarda alterada) e quando um defeito for corrigido ou adiado. Referências `arquivo:linha` valem para o commit auditado.

## Backend (api)

### A1. `sync_run.status`

Onde: enum `sync_status` (`api/prisma/migrations/20261019215854_init/migration.sql:14`); índice parcial `sync_run_single_running` (`migration.sql:118`). Escritores: `startRun` (`api/src/repositories/sync-run.repository.ts:6-20`), `finishRun` (`:57-68`), `closeOrphanRuns` (`:40-55`); chamadores em `api/src/jobs/sync/run-units.ts:132,249,261` e `api/src/jobs/sync/run-sync.ts:31-36`.

Estados: (ausente), `running`, `success`, `partial`, `failed`.

Invariantes:

1. A1-I1: no máximo uma linha `running` no banco, entre todas as fontes (índice parcial).
2. A1-I2: uma linha `running` só existe enquanto o processo dono segura o lock advisory.
3. A1-I3: estados terminais são finais.
4. A1-I4: `success|partial` se e somente se o run gravou linhas (define o `dataVersion`, ADR 0004).
5. A1-I5: a view é atualizada antes de o run chegar a um status que muda o `dataVersion`.
6. A1-I6: `finished_at IS NULL` se e somente se `running` (só o código garante, o banco não).

| De                                            | Evento                                                       | Guarda                                                                   | Para                                                                                    | Código                                                    |
| --------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| ausente                                       | `runUnits` com ao menos 1 unidade planejada                  | lock seguro, sem `running` (senão P2002 antes do `try`)                  | `running`                                                                               | `run-units.ts:119-136`                                    |
| ausente                                       | full com 0 unidades                                          | nenhuma                                                                  | ausente ("nothing to do", sem refresh)                                                  | `run-units.ts:119-130`                                    |
| `running`                                     | laço termina normal                                          | `wroteRows && completed==planned && notes==[]`                           | `success`                                                                               | `run-units.ts:243-252`, `decideStatus` `:99-107`          |
| `running`                                     | laço termina normal                                          | `wroteRows && (notes ou completed<planned)`                              | `partial`                                                                               | idem                                                      |
| `running`                                     | laço termina normal                                          | `!wroteRows`                                                             | `failed`                                                                                | idem                                                      |
| `running`                                     | exceção inesperada (erro não de unidade, refresh, finishRun) | gravou (`wroteRows` ou checkpoint `done` no banco) e o refresh deu certo | `partial`                                                                               | `closeAfterFailure` em `run-units.ts`                     |
| `running`                                     | exceção inesperada                                           | gravou e o refresh (ou a consulta dos checkpoints) falhou                | permanece `running`; o próximo sync recupera como órfão                                 | idem (SA-1, corrigido)                                    |
| `running`                                     | exceção inesperada                                           | nada gravado                                                             | `failed`                                                                                | idem                                                      |
| `running`                                     | processo morto                                               | nenhuma                                                                  | permanece `running` (órfão)                                                             | n/a                                                       |
| `running` (órfão)                             | próximo `runSync` com lock, refresh OK                       | ao menos 1 checkpoint `done`                                             | `partial` (muda `dataVersion`)                                                          | `run-sync.ts:31-36`, `sync-run.repository.ts:40-55`       |
| `running` (órfão)                             | idem                                                         | nenhum `done`                                                            | `failed`                                                                                | idem                                                      |
| `running` (órfão)                             | refresh lança                                                | nenhuma                                                                  | permanece `running`, `runSync` lança                                                    | `run-sync.ts:33` (teste `full-sync.test.ts:257`)          |
| `failed`/`partial` (fechado como órfão por B) | processo A, com lock perdido, chega ao `finishRun`           | `finishRun` só altera linha `running`                                    | permanece como B fechou (A registra aviso)                                              | `finishRun` em `sync-run.repository.ts` (SA-2, corrigido) |
| `running` (órfão)                             | B fecha o órfão enquanto A comita uma unidade                | `closeOrphanRuns` e `writeUnit` travam a linha do run (`FOR UPDATE`)     | serializado: A comita antes (B conta o `done`) ou A recebe `RunClosedError` e não grava | `lockRunningRun` (SA-2, corrigido)                        |

### A2. Lock advisory (`pg_try_advisory_lock(1835102320)`)

Onde: `api/src/repositories/sync-lock.repository.ts:12-57`; usado em `api/src/jobs/sync/run-sync.ts:23-41`.

Estados: Unlocked, Connecting, Held, Lost (sinal `lost` abortado), Released.

Invariantes:

1. A2-I1: no máximo um dono vivo. Exige `DATABASE_URL_SYNC` em conexão de sessão ou direta (ADR 0004/0010); `lockClientConfig` recusa host `-pooler` (SA-9a) e liga o TCP keepalive da conexão do lock (SA-7).
2. A2-I2: em Lost o run não pode gravar.

| De                     | Evento                                                   | Guarda            | Para                                                       | Código                                               |
| ---------------------- | -------------------------------------------------------- | ----------------- | ---------------------------------------------------------- | ---------------------------------------------------- |
| Unlocked               | `client.connect()` e `pg_try_advisory_lock` true         | nenhuma           | Held                                                       | `sync-lock.repository.ts:24-31`                      |
| Unlocked               | lock devolve false ou a consulta lança                   | nenhuma           | Released (client encerrado), `SyncLockedError` / erro      | `sync-lock.repository.ts:32-40`, `run-sync.ts:24-26` |
| Held                   | evento `error` ou `end` do client sem `release` em curso | nenhuma           | Lost (`lost.abort`)                                        | `sync-lock.repository.ts:16-23`                      |
| Held                   | `release()`                                              | nenhuma           | `pg_advisory_unlock`, `end`, Released                      | `sync-lock.repository.ts:50-54`                      |
| Lost                   | `release()`                                              | nenhuma           | `end` (erros engolidos), Released                          | `sync-lock.repository.ts:45-48`                      |
| Held (visão do client) | rede half-open, sem tráfego na conexão do lock           | sem TCP keepalive | segue Held no client; o servidor pode ou não ter derrubado | ver SA-7                                             |

Consumo do Lost:

- `CallGate` checa o sinal antes de cada tentativa e aborta o fetch em voo (`call-gate.ts:141-143,109,133-135`).
- `runUnits` checa no topo do laço (`run-units.ts:164-168`) e depois do `load` (`:172-174`).
- Não há checagem entre `:172` e o commit de `writeUnit`, nem antes do refresh final e do `finishRun`.

### A3. `sync_checkpoint.status` (por run e unidade) e retomada

Onde: enum `checkpoint_status` (`migration.sql:17`), único `(sync_run_id, unit)` (`:121`). Escritores: `startCheckpoint` (`sync-run.repository.ts:70-76`), `completeCheckpoint` na transação de `writeUnit` (`api/src/repositories/sync-unit.repository.ts:24-47`), `failCheckpoint` (`sync-run.repository.ts:85-95`, best-effort em `run-units.ts:202-204`). Retomada: `findDoneUnits` (`sync-run.repository.ts:98-109`) alimenta `planFullUnits` (`api/src/jobs/sync/full-plan.ts:28-51`).

Estados: ausente, `pending`, `done`, `error`.

Invariantes:

1. A3-I1: `done` significa que as linhas da unidade (e aliases `pending`) estão commitadas, na mesma transação.
2. A3-I2: linhas commitadas por uma unidade implicam `done` (premissa de `closeOrphanRuns` e da retomada).
3. A3-I3: `done` significa que a unidade terminou; pode ter 0 linhas quando a fonte devolve série vazia (Diamond Princess sem mortes na API Ninjas). Ver SA-6.
4. A3-I4: unidade full `full:{metric}:{name}` `done` em qualquer run full da fonte nunca é recarregada.

| De                   | Evento                                                      | Guarda                                    | Para                                               | Código                           |
| -------------------- | ----------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------- | -------------------------------- |
| ausente              | unidade começa                                              | nenhuma                                   | `pending` (attempts=1)                             | `run-units.ts:169`               |
| `pending`            | transação de `writeUnit` confirma                           | nenhuma                                   | `done`                                             | `sync-unit.repository.ts:45`     |
| `pending`            | qualquer exceção em load/write, `failCheckpoint` OK         | ainda `pending` (`updateMany` com guarda) | `error`                                            | `run-units.ts`, `failCheckpoint` |
| `pending`            | `failCheckpoint` falha ou crash                             | nenhuma                                   | permanece `pending` (inofensivo: só `done` é lido) | `best-effort.ts`                 |
| `done`               | commit ok mas o client recebe erro, depois `failCheckpoint` | `failCheckpoint` só muda `pending`        | permanece `done` (SA-3, corrigido)                 | `failCheckpoint`                 |
| `done` (zero linhas) | unidade devolve 0 linhas (série vazia real da fonte)        | nenhuma                                   | `done`, nunca retentada (por desenho, ver SA-6)    | `sync-unit.repository.ts`        |
| qualquer             | run full posterior, mesma unidade                           | existe `done` em algum run full da fonte  | pulada                                             | `full-plan.ts:50,84-88`          |
| `error`/`pending`    | run full posterior                                          | nenhuma                                   | nova linha de checkpoint no novo run               | `full-plan.ts:50`                |

Unidades de snapshot (`snapshot:{metric}:{date}`) nunca são puladas (`snapshot-plan.ts:22`).

### A4. `country_alias.status`

Onde: enum `alias_status` (`migration.sql:5`); CHECK `(status='mapped') = (country_code IS NOT NULL)` (`:157`); FK `ON DELETE RESTRICT`. Escritores: `insertPendingAliases` (`api/src/repositories/alias.repository.ts:20-32`, `ON CONFLICT DO NOTHING`, dentro da transação de `writeUnit`) e seed (`api/prisma/seed/seed.ts:99-108`, `ON CONFLICT DO UPDATE`, só `mapped`/`ignored`). Leitores: `loadAliases` uma vez por run (`run-units.ts:115`), `aggregateDay`/`aggregateSeries` (`aggregate.ts:23-108`).

Estados: ausente, `pending`, `mapped(code)`, `ignored`.

Invariantes:

1. A4-I1: `mapped` se e somente se há `country_code` (CHECK).
2. A4-I2: o sync nunca rebaixa um alias curado (`DO NOTHING`).
3. A4-I3: unidade com falha não deixa `pending` (a inserção está na transação).

| De                                   | Evento                                             | Guarda                            | Para                                                                                                                    | Código                                             |
| ------------------------------------ | -------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| ausente                              | snapshot vê nome desconhecido e a unidade confirma | nome fora do mapa ou não `mapped` | `pending`                                                                                                               | `sync-unit.repository.ts:26`, `aggregate.ts:37-39` |
| ausente                              | idem, mas a transação reverte                      | nenhuma                           | ausente                                                                                                                 | mesma transação                                    |
| ausente/`pending`/`mapped`/`ignored` | `db:seed` com o nome em `aliases.json`             | nenhuma                           | `mapped(code)` ou `ignored`                                                                                             | `seed.ts:99-108`                                   |
| `mapped(X)`                          | seed remapeia para Y                               | nenhuma                           | `mapped(Y)`: linhas antigas ficam em X, `full:*:{name}` segue `done`, Y nunca é carregado (correção manual na ADR 0004) | `full-plan.ts:27`                                  |
| qualquer                             | sync `insertPendingAliases`                        | linha existente                   | inalterado                                                                                                              | `alias.repository.ts:19`                           |
| `pending`                            | qualquer run                                       | nenhuma                           | permanece `pending`; todo snapshot fecha `partial` (documentado)                                                        | `run-units.ts:240-242`                             |

No modo full só existem unidades para nomes `mapped`, e as linhas são filtradas pelo nome (`full-plan.ts:59-61`): `pending` nunca é gravado e um nome ausente de `country_alias` nunca é visto (ver SA-8).

### A5. `CallGate` (por fetch lógico) e `provider_call.outcome`

Onde: `api/src/jobs/sync/call-gate.ts:90-174`, orçamento em `budget.ts`; armazenamento em `api/src/repositories/provider-call.repository.ts:17-49`. Enum de outcomes (`migration.sql:20`): `ok`, `http_error`, `timeout`, `network_error`, `invalid_payload`.

Estados por fetch: CheckLock, CheckBudget, Attempt(n), Record, Decide, Sleep, Return, Throw(Network | BudgetExhausted | LockLost).

Invariantes:

1. A5-I1: toda tentativa iniciada é registrada antes da seguinte (o orçamento conta linhas).
2. A5-I2: nenhuma tentativa começa com lock perdido ou orçamento esgotado.
3. A5-I3: no máximo 3 tentativas.

| De          | Evento                                                                   | Guarda        | Para                                                           | Código                                                     |
| ----------- | ------------------------------------------------------------------------ | ------------- | -------------------------------------------------------------- | ---------------------------------------------------------- |
| CheckLock   | sinal abortado                                                           | nenhuma       | Throw LockLost                                                 | `call-gate.ts:141-143`                                     |
| CheckBudget | `lastHour>=perHour \|\| thisMonth>=perMonth` (relógio do banco, mês UTC) | nenhuma       | Throw BudgetExhausted                                          | `call-gate.ts:95-100`, `provider-call.repository.ts:23-37` |
| Attempt     | resposta totalmente lida                                                 | nenhuma       | Record(`ok`/`http_error`)                                      | `call-gate.ts:106-120,125-131`                             |
| Attempt     | exceção (timeout, abort, reset)                                          | nenhuma       | Record(`timeout`/`network_error`)                              | `call-gate.ts:121-124`                                     |
| Record      | sinal abortado e tentativa falhou                                        | nenhuma       | Throw LockLost                                                 | `call-gate.ts:133-135`                                     |
| Decide      | não retentável (2xx, 4xx exceto 429)                                     | nenhuma       | Return response                                                | `call-gate.ts:146-155`                                     |
| Decide      | retentável, n=3                                                          | falha de rede | Throw ProviderNetworkError                                     | `call-gate.ts:148-149`                                     |
| Decide      | 429, n=3                                                                 | nenhuma       | Throw BudgetExhausted                                          | `call-gate.ts:151-153`                                     |
| Decide      | 5xx, n=3                                                                 | nenhuma       | Return do 5xx (o provider lança `ProviderHttpError`)           | `call-gate.ts:155`                                         |
| Decide      | 429 com Retry-After > 60 (inteiro)                                       | n<3           | Throw BudgetExhausted                                          | `call-gate.ts:157-160`                                     |
| Decide      | retentável, n<3                                                          | nenhuma       | Sleep (Retry-After 1..60 s, senão 1 s / 2 s), depois CheckLock | `call-gate.ts:162`                                         |
| (unidade)   | `ProviderPayloadError`                                                   | nenhuma       | `markLastInvalid`: última tentativa vira `invalid_payload`     | `run-units.ts:199-201`, `call-gate.ts:168-172`             |

Efeitos no run (`run-units.ts:197-230`):

- `ProviderAuthError` ou BudgetExhausted: quebra o laço.
- Erros de rede e HTTP 5xx: incrementam `consecutiveSourceFailures`; sucesso, erro de payload ou HTTP 4xx zera; 3 quebram o laço (4xx deixou de contar, SA-9b).
- Qualquer outro erro: relançado, cai no caminho do `catch`.

### A6. Cache de tabelas por run do JHU

Onde: `api/src/providers/jhu-csv/jhu-csv.provider.ts:52-64`.

Estados por métrica: Empty, Downloading (promise), Loaded, Invalid (rejeitada com `ProviderPayloadError`, mantida no run).

Invariante: A6-I1: no máximo um download bem-sucedido por métrica e por run.

| De          | Evento                                  | Guarda  | Para                                  | Código                      |
| ----------- | --------------------------------------- | ------- | ------------------------------------- | --------------------------- |
| Empty       | primeiro uso                            | nenhuma | Downloading                           | `jhu-csv.provider.ts:52-64` |
| Downloading | sucesso                                 | nenhuma | Loaded                                | idem                        |
| Downloading | erro de payload                         | nenhuma | Invalid (mantido no run)              | idem                        |
| Downloading | outro erro (auth, http, rede, LockLost) | nenhuma | Empty (próxima unidade tenta de novo) | idem                        |

### A7. Frescor da view materializada `global_daily_stat`

Onde: `migration.sql:162-170`; `refreshGlobalDailyStat` (`api/src/repositories/global-stat.repository.ts:3-5`). Chamado em `run-units.ts:237-239` (caminho normal, lança), `run-units.ts:258-260` (caminho do `catch`, best-effort) e `run-sync.ts:32-34` (órfão, precisa ter sucesso).

Estados: Fresh, Stale (`daily_stat` mudou desde o último refresh).

Invariante: A7-I1 (ADR 0004, `run-sync.ts:28-30`): "leitores nunca veem a versão nova sobre uma view velha", isto é, o `dataVersion` só muda depois de um refresh bem-sucedido que cobre toda linha commitada.

| De    | Evento                                                                     | Guarda  | Para                                                 | Código                          |
| ----- | -------------------------------------------------------------------------- | ------- | ---------------------------------------------------- | ------------------------------- |
| Fresh | `writeUnit` confirma linhas                                                | nenhuma | Stale                                                | `sync-unit.repository.ts:24-47` |
| Stale | refresh OK                                                                 | nenhuma | Fresh                                                | `global-stat.repository.ts:3-5` |
| Stale | refresh do caminho normal lança, o do `catch` também falha, `finishRun` OK | nenhuma | Stale, mas o run fica `partial` (`dataVersion` sobe) | `run-units.ts:237-266`, SA-1    |
| Stale | run full posterior sem unidades restantes                                  | nenhuma | Stale (sem run, sem refresh)                         | `run-units.ts:119-130`, SA-1    |
| Stale | commit confirmado de forma ambígua                                         | nenhuma | Stale, run `failed`                                  | SA-3                            |

### A8. Estado de dados da API: `dataVersion`, memo de 5 s, cobertura, prontidão

Onde: `api/src/services/data-state.service.ts:40-131`; `api/src/repositories/data-state.repository.ts:43-82`; `api/src/middlewares/cache.ts:14-29`; `api/src/controllers/meta.controller.ts:7-16`; `api/src/routes/health.routes.ts:13-29`; `api/src/repositories/meta.repository.ts:23-37`.

Estado por instância: `sourcePromise` (limpa em falha), `memo: DataState` chaveado só por `dataVersion`, `recent: {at, state}` com TTL de 5 s em `performance.now()`.

Estados visíveis:

- NoSource: a busca lança. `/ready` responde 503; rotas de dados respondem 500 porque `cacheByDataVersion` relança.
- NotReady: `dataVersion==null` ou cobertura `null`. Rotas de dados 503 `DATA_NOT_READY`; `/meta` `no-store` com `dataVersion:null`; `/ready` 503.
- Ready(v, coverage): ETag `"v{v}"`; `/meta` com `"v{v}.r{lastSync.id}"`.

Invariantes:

1. A8-I1: mesma URL e mesmo `dataVersion` dão o mesmo corpo (`cache.ts:21-22`).
2. A8-I2: `memo.coverage` é a cobertura da view na versão v.
3. A8-I3: `dataVersion` nunca anda para trás numa instância: uma leitura que começou antes de outra já respondida não substitui o resultado (SA-5).

`dataVersion` = maior `sync_run.id` com status `success` ou `partial` da fonte (`data-state.repository.ts:43-50`); depende de A1 e A7.

| De       | Evento                                   | Guarda                 | Para                              | Código                        |
| -------- | ---------------------------------------- | ---------------------- | --------------------------------- | ----------------------------- |
| qualquer | `current()`                              | `now-recent.at < 5000` | igual (cache, inclusive `null`)   | `data-state.service.ts:86-92` |
| qualquer | TTL vencido, `findDataVersion` nulo      | nenhuma                | NotReady                          | `data-state.service.ts:66-67` |
| qualquer | versão igual a `memo.dataVersion`        | nenhuma                | Ready(memo): cobertura não relida | `data-state.service.ts:68`    |
| qualquer | versão nova, cobertura sem data completa | nenhuma                | NotReady (não memoizado)          | `data-state.service.ts:70-71` |
| qualquer | versão nova, cobertura OK                | nenhuma                | Ready(novo memo)                  | `data-state.service.ts:72-80` |

### A9. Ciclo de vida do pool do banco (serverless)

Onde: `api/src/lib/prisma.ts:10-14` (PrismaPg, `idleTimeoutMillis: 5000`), `api/src/bootstrap.ts:18-29`, `api/api/index.ts:6` (um runtime por instância da Vercel, nunca desconectado), `api/src/server.ts:21-37` (`$disconnect` gracioso local), `api/src/jobs/sync/cli.ts:23-45` (`$disconnect` no `finally`).

Estados por conexão: Idle, Checked-out, Closed (timeout ocioso ou fechamento do peer; o listener `error` do pool a descarta).

Invariante: A9-I1: erro em cliente ocioso não derruba o processo (verificado: `@prisma/adapter-pg` registra `pool.on('error', onIdleClientError)` em `node_modules/@prisma/adapter-pg/dist/index.mjs:775-781`, e transações registram listener por conexão em `:707-713`).

| De          | Evento                        | Guarda                   | Para               | Código                              |
| ----------- | ----------------------------- | ------------------------ | ------------------ | ----------------------------------- |
| Idle        | 5 s sem uso                   | nenhuma                  | Closed             | `prisma.ts:10-14`                   |
| Idle        | peer fecha (Neon autosuspend) | listener `error` do pool | Closed (sem crash) | `adapter-pg/dist/index.mjs:775-781` |
| Idle        | consulta chega                | nenhuma                  | Checked-out        | pool                                |
| Checked-out | consulta termina              | nenhuma                  | Idle               | pool                                |

### A10. Transação interativa `writeUnit`

Onde: `api/src/repositories/sync-unit.repository.ts:24-47` (transação interativa padrão do Prisma: timeout 5 s, maxWait 2 s).

Estados: Begin, Statements, Commit ou Rollback.

Invariantes:

1. A10-I1: linhas, aliases `pending` e checkpoint `done` são atômicos.
2. A10-I2: a transação só grava se o run ainda está `running`; a linha do run fica travada até o fim (`lockRunningRun`).

| De         | Evento                                                             | Guarda  | Para                                                                                        | Código                       |
| ---------- | ------------------------------------------------------------------ | ------- | ------------------------------------------------------------------------------------------- | ---------------------------- |
| Begin      | início                                                             | nenhuma | Statements                                                                                  | `sync-unit.repository.ts:24` |
| Statements | run não está `running` (fechado por outro processo)                | nenhuma | Rollback com `RunClosedError`; o run para como lock perdido                                 | `lockRunningRun`             |
| Statements | erro ou timeout (P2028)                                            | nenhuma | Rollback                                                                                    | Prisma                       |
| Statements | fim dos comandos                                                   | nenhuma | Commit                                                                                      | `sync-unit.repository.ts:45` |
| Commit     | resposta perdida (COMMIT chegou ao servidor, o client recebe erro) | nenhuma | dados commitados, client vê erro; o fechamento consulta os checkpoints e trata como gravado | SA-3, corrigido              |

## Front (web)

Versões auditadas: leaflet 1.9.4, react-leaflet 5.0.0, @tanstack/react-query 5.108.4, react-router 8.5.3, react 19.3.1, recharts 3.11.1, radix-ui 1.8.1.

### W1. Estado da URL do dashboard (métrica, período, vista)

Onde: `web/src/shared/url/use-metric.ts:5-27`, `use-period.ts:5-27`, `use-map-view.ts:7-31`, `dashboard-search.ts:2-11`.

Estados: metric em {`cases`, `deaths`}, period em {`7d`, `30d`, `90d`, `all`}, view em {`markers`, `choropleth`}. A URL pode ter qualquer string; o valor interpretado é sempre válido.

Invariantes:

1. W1-I1: o valor interpretado sempre está no domínio; ausente ou inválido cai em `cases` / `30d` / `markers`.
2. W1-I2: mudar filtro nunca cria entrada de histórico (`replace: true`).
3. W1-I3: links de volta ao mapa mantêm só essas três chaves (`dashboardSearch`).

| De       | Evento                          | Guarda                                     | Para                                                                      | Código                                           |
| -------- | ------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------ |
| qualquer | carregar URL com `metric=x`     | x diferente de `deaths`                    | `cases` (a URL mantém `x`)                                                | `use-metric.ts:5-7`                              |
| qualquer | carregar `period=x`             | x fora de PERIODS                          | `30d`                                                                     | `use-period.ts:5-7`                              |
| qualquer | carregar `view=x`               | x diferente de `choropleth`                | `markers`                                                                 | `use-map-view.ts:7-9`                            |
| m        | MetricToggle seleciona m'       | m' diferente de m (Radix `''` ignorado)    | m', replace, estado do router descartado                                  | `use-metric.ts:15-22`, `choice-toggle.tsx:49-52` |
| p        | PeriodToggle seleciona p'       | nenhuma                                    | p', replace                                                               | `use-period.ts:15-22`                            |
| v        | MapViewToggle seleciona         | `markers` apaga a chave                    | v', replace                                                               | `use-map-view.ts:18-26`                          |
| qualquer | seta com foco em item do toggle | flag `arrowKey` marcada na fase de captura | seleciona o item focado                                                   | `choice-toggle.tsx:37-63`                        |
| qualquer | Voltar/Avançar                  | nenhuma                                    | valor da entrada (filtro alterado após push vive só na entrada mais nova) | router                                           |

Valores inválidos sobrevivem na URL e em `dashboardSearch` (`?metric=xyz` permanece); é inofensivo porque o parse é total. Chaves duplicadas: `get` lê a primeira e `set` troca todas.

### W2. Rota de país e seleção na página (DashboardPage)

Onde: `web/src/pages/dashboard-page.tsx:33-79`; rotas em `web/src/app/app.tsx:29-60`.

Estados: World (sem `:code`), CodeInvalid (`/paises/12`), CodeNeedsCase (`/paises/bra`), CountryLoading (padrão válido, detalhe pendente), CountryShown (detalhe com sucesso ou 5xx), NotFound (detalhe 404 ou padrão inválido).

Derivados: `validCode`, `notFound` (`dashboard-page.tsx:45-46`), `selectedCode = notFound ? null : validCode` (`:47`).

Invariantes:

1. W2-I1: NotFound mostra aviso e visão mundial: `selectedCode` é nulo.
2. W2-I2: códigos ficam em maiúsculas na URL.
3. W2-I3: só 404 do detalhe significa "desconhecido"; 5xx mantém o país.

| De                          | Evento                                      | Guarda       | Para                                                                                              | Código                                       |
| --------------------------- | ------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| qualquer                    | URL `/paises/xyz` minúscula                 | padrão ok    | `<Navigate replace>` para maiúsculas (estado do router perdido)                                   | `dashboard-page.tsx:77-79`                   |
| qualquer                    | URL `/paises/12`                            | padrão falha | NotFound (sem requisição)                                                                         | `dashboard-page.tsx:41-46`                   |
| qualquer                    | URL `/paises/ZZZ`                           | nenhuma      | CountryLoading: `selectedCode='ZZZ'`, cards e gráficos consultam ZZZ                              | `dashboard-page.tsx:44-47`                   |
| CountryLoading              | detalhe 404                                 | nenhuma      | NotFound, visão mundial                                                                           | `dashboard-page.tsx:45-46`                   |
| CountryLoading              | detalhe 5xx                                 | nenhuma      | CountryShown (CountryCard mostra o erro)                                                          | `country-card.tsx:32-40`                     |
| qualquer                    | seleção por marcador/polígono/busca/ranking | nenhuma      | push de `/paises/C` com `{selectedAt:n}`; replace quando `C` já é o país aberto (SW-4, corrigido) | `use-select-country.ts`, `ranking-table.tsx` |
| NotFound, reentrada na rota | monta com erro em cache                     | retryOnMount | CountryLoading até o 404 chegar                                                                   | TanStack                                     |

### W3. Ciclo de vida da chave de seleção (estado do router)

Onde: `web/src/shared/url/selection.ts:4-16`, `dashboard-page.tsx:64-75`; consumida em `web/src/features/map/country-markers.tsx:84-86,210-213`.

Estados: NoKey (`''`), Pending(n) (entrada com `selectedAt`, marcadores ainda não prontos), Consumed (limpa por navegação replace).

Invariantes:

1. W3-I1: uma chave nunca fica numa entrada do histórico depois que os marcadores a viram (Voltar/Avançar nunca reabre).
2. W3-I2: toda seleção recebe chave nova (contador do módulo).

| De      | Evento                                    | Guarda                           | Para                                                                                         | Código                     |
| ------- | ----------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------- |
| NoKey   | seleção                                   | nenhuma                          | Pending(n+1)                                                                                 | `selection.ts:6-9`         |
| Pending | commit com `countries.data !== undefined` | efeitos dos filhos rodaram antes | replace com `state:null`, volta a NoKey                                                      | `dashboard-page.tsx:69-75` |
| Pending | erro em countries                         | `markersReady` falso             | permanece Pending na entrada                                                                 | `dashboard-page.tsx:70`    |
| Pending | troca de métrica/período/vista            | `setSearchParams` sem estado     | NoKey (chave perdida; o popup ainda abre por `selected`)                                     | `use-metric.ts:15-22`      |
| NoKey   | recarga                                   | contador volta a 0               | chaves podem repetir entre recargas; inofensivo, pois toda chave volta a `''` entre seleções | `selection.ts:4`           |

### W4. Popup do marcador e foco (por CountryMarker)

Onde: `web/src/features/map/country-markers.tsx:107-273`.

Estados por marcador: Closed, Open (com `popupOpen=true`, que monta o minigráfico) e subflag `focusInside`.

Invariantes:

1. W4-I1: no máximo um popup aberto (`autoClose` do Leaflet).
2. W4-I2: o popup aberto pertence ao país selecionado, exceto logo após o clique, antes de a navegação confirmar.
3. W4-I3: Esc fecha só o popup; a seleção permanece.
4. W4-I4: o foco volta ao marcador só se o foco do teclado estava dentro do popup.
5. W4-I5: o minigráfico só busca enquanto o popup está aberto.

| De               | Evento                                                                    | Guarda                   | Para                                                                                                       | Código                                          |
| ---------------- | ------------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Closed           | `selected` false para true (ou monta com selected)                        | nenhuma                  | Open                                                                                                       | `country-markers.tsx:203-208`                   |
| Open             | `selected` true para false                                                | nenhuma                  | Closed                                                                                                     | `country-markers.tsx:207`                       |
| Closed           | mesmo país selecionado de novo (chave nova)                               | `selected && key !== ''` | Open                                                                                                       | `country-markers.tsx:211-213`                   |
| qualquer         | clique no marcador                                                        | nenhuma                  | Leaflet abre o popup no ponto do clique e `onSelect` faz push; o efeito de `selected` o move para o centro | `country-markers.tsx:217`, Leaflet `_openPopup` |
| qualquer         | Enter/Espaço no marcador                                                  | nenhuma                  | `onSelect` (push) e `openPopup()`                                                                          | `country-markers.tsx:137-141`                   |
| Open             | Esc no marcador ou no popup                                               | nenhuma                  | Closed                                                                                                     | `country-markers.tsx:142-144,164-166`           |
| Open             | clique no mapa ou botão fechar                                            | nenhuma                  | Closed                                                                                                     | Leaflet                                         |
| Open             | outro popup abre                                                          | `autoClose`              | Closed (dispara `popupclose`)                                                                              | Leaflet                                         |
| Open para Closed | `popupclose`                                                              | `focusInside`            | foco no marcador (abre o tooltip)                                                                          | `country-markers.tsx:187-194`                   |
| Open             | `focusin` com `:focus-visible`                                            | nenhuma                  | `focusInside=true`                                                                                         | `country-markers.tsx:167-170`                   |
| Open             | `focusout` para nó fora do popup                                          | nenhuma                  | `focusInside=false`                                                                                        | `country-markers.tsx:173-177`                   |
| qualquer         | marcador filtrado (total 0/nulo na vista de marcadores, troca de métrica) | nenhuma                  | desmontado (popup some)                                                                                    | `country-markers.tsx:18-21,56-62`               |

### W5. Voo do mapa e reajuste do popup (SelectionFocus)

Onde: `web/src/features/map/world-map.tsx:32-61`.

Estados: Idle, Flying(target), Refit (após `zoomend`).

Invariante: W5-I1: depois do voo o popup aberto cabe dentro do mapa.

| De       | Evento                                                                | Guarda  | Para                                                                           | Código                |
| -------- | --------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------ | --------------------- |
| Idle     | (lat,lng) do selecionado muda para não nulo                           | nenhuma | Flying, `once('zoomend', fit)`                                                 | `world-map.tsx:44-54` |
| Flying   | novo alvo                                                             | nenhuma | handler antigo removido (cleanup), `flyTo` para a animação antiga, novo Flying | `world-map.tsx:55-57` |
| Flying   | `zoomend`                                                             | nenhuma | Refit: `popup.update()` chama `_adjustPan`                                     | `world-map.tsx:49-53` |
| qualquer | selecionado vira nulo ou countries indefinido                         | nenhuma | Idle (sem voo de volta)                                                        | `world-map.tsx:45`    |
| Idle     | countries indefinido para definido com a mesma seleção (erro e retry) | nenhuma | Flying de novo                                                                 | `world-map.tsx:40-45` |

`relayoutPopup` (`country-markers.tsx:215`, `country-sparkline.tsx:32-34`) também reajusta a cada mudança de status do minigráfico.

### W6. Consultas ao servidor (TanStack)

Onde: `web/src/shared/api/queries.ts`, `web/src/app/query-client.ts:4-15`.

Estados por consulta: pending (com ou sem placeholder), success, error (dado pode continuar presente), fetching.

Configuração: `staleTime` 5 min, uma nova tentativa exceto 4xx, sem refetch no foco, `retryOnMount` padrão. `useCountries` usa `keepPreviousData` (`queries.ts:21-27`). `useChartSeries` mantém o anterior só para o mesmo lugar e métrica (`queries.ts:96-99`). `useGeo` tem `staleTime: Infinity` (`use-geo.ts:17-19`).

Mapeamento nos componentes: `isPending` mostra skeleton, `isError` mostra erro (dado ignorado), sucesso mostra o conteúdo (`global-card.tsx:14-24`, `country-card.tsx:28-40`, `ranking-table.tsx:38-48`, `data-banner.tsx:11-19`, `about-page.tsx`, `series-fallback.tsx:49-58`).

Invariantes:

1. W6-I1: uma requisição com falha nunca derruba outros componentes.
2. W6-I2: o dado exibido é rotulado com a métrica, o lugar e o período que o produziram.

| De                    | Evento                                              | Guarda                | Para                                                                                                                            | Código                                         |
| --------------------- | --------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| success(cases)        | métrica muda para deaths                            | `keepPreviousData`    | success com placeholder (dados de cases); o mapa recebe `metric` do próprio dado e mostra "Carregando países" até deaths chegar | `queries.ts:24`, SW-2 (corrigido)              |
| success               | refetch falha (fundo ou retry)                      | nenhuma               | error com dado retido; a UI só mostra erro em `isLoadingError` e mantém o dado em cache                                         | TanStack e componentes acima, SW-3 (corrigido) |
| error                 | "Tentar de novo" (séries)                           | nenhuma               | `meta.refetch()` e depois invalida só as séries com erro                                                                        | `use-series-retry.ts:7-18`                     |
| error                 | "Tentar de novo" (demais)                           | nenhuma               | `refetch()` da mesma consulta                                                                                                   | ex. `ranking-table.tsx:46`                     |
| gráfico P1 em success | período muda para P2                                | mesmo lugar e métrica | placeholder de P1 esmaecido (`ChartContent busy`)                                                                               | `queries.ts:96-99`, `chart-content.tsx`        |
| gráfico               | lugar ou métrica muda                               | nenhuma               | pending: skeleton                                                                                                               | idem                                           |
| acumulado             | placeholders de mundo e país de períodos diferentes | `mixed`               | skeleton                                                                                                                        | `cumulative-chart.tsx:98-105`                  |

### W7. Decisão de fallback das séries (gráficos, card Por tempo, minigráfico)

Onde: `web/src/features/charts/series-fallback.tsx:38-60`.

Decisão ordenada: meta pending, skeleton; meta error, erro; sem cobertura, "Dados ainda não carregados"; primeira série com falha: `DATA_NOT_READY`, vazio; `COUNTRY_NOT_FOUND` com detalhe pendente ou 404, skeleton (a troca de página está vindo); caso contrário, erro; qualquer série pending, skeleton; senão nulo (desenha).

Invariante: W7-I1: uma série 404 mostra o erro local quando o detalhe respondeu 5xx (F9b); vale hoje.

| De     | Evento                        | Guarda                 | Para                               | Código                      |
| ------ | ----------------------------- | ---------------------- | ---------------------------------- | --------------------------- |
| início | meta pending                  | nenhuma                | skeleton                           | `series-fallback.tsx:38-60` |
| início | meta error                    | nenhuma                | erro                               | `series-fallback.tsx:50`    |
| início | sem cobertura                 | nenhuma                | vazio "Dados ainda não carregados" | `series-fallback.tsx:38-60` |
| início | série com `DATA_NOT_READY`    | nenhuma                | vazio                              | idem                        |
| início | série com `COUNTRY_NOT_FOUND` | detalhe pending ou 404 | skeleton (a página troca)          | idem                        |
| início | série com `COUNTRY_NOT_FOUND` | detalhe 5xx            | erro local                         | idem                        |
| início | qualquer série pending        | nenhuma                | skeleton                           | idem                        |
| início | tudo pronto                   | nenhuma                | nulo (desenha)                     | idem                        |

### W8. Tema

Onde: `web/index.html:12-26`, `web/src/shared/theme/theme.ts`, `theme-provider.tsx:16-49`.

Estados: `stored` em {null, `light`, `dark`}, `system` em {`light`, `dark`}; tema = `stored ?? system`.

Invariantes:

1. W8-I1: sem escolha salva, o tema segue a preferência atual do SO.
2. W8-I2: escolhas de outras abas chegam por `storage`.

| De                         | Evento                                          | Guarda                                      | Para                                                           | Código                                 |
| -------------------------- | ----------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------- | -------------------------------------- |
| boot                       | script inline                                   | storage acessível                           | classe/colorScheme do salvo ou do SO                           | `index.html:15-25`                     |
| `stored=null`              | mudança do SO                                   | listener ligado só enquanto `stored===null` | `system` atualizado                                            | `theme-provider.tsx:25-31`             |
| `stored` diferente de null | mudança do SO                                   | sem listener                                | `system` fica velho                                            | `theme-provider.tsx:26`, SW-6          |
| qualquer                   | alternar                                        | nenhuma                                     | `stored=next`, grava em `localStorage` (erros engolidos)       | `theme-provider.tsx:41-45`             |
| qualquer                   | evento `storage` com chave `mapp-theme` ou null | nenhuma                                     | `stored=readStoredTheme()` (pode virar null) e `system` relido | `theme-provider.tsx`, SW-6 (corrigido) |

### W9. Combobox de busca de países

Onde: `web/src/features/search/country-search.tsx:16-121`.

Estados: Disabled (sem countries), Idle (fechado), Open+texto (expandido), índice ativo de -1 a n-1.

Invariantes:

1. W9-I1: Enter seleciona a opção ativa, ou a primeira, só quando expandido.
2. W9-I2: o índice ativo nunca aponta para fora da lista (`current` vira -1 quando a lista encolhe).

| De       | Evento                                          | Guarda                 | Para                     | Código                                 |
| -------- | ----------------------------------------------- | ---------------------- | ------------------------ | -------------------------------------- |
| Idle     | digitar                                         | nenhuma                | aberto, ativo=-1         | `country-search.tsx:82-86`             |
| Open     | ArrowDown                                       | nenhuma                | aberto, ativo circula    | `country-search.tsx:43-46`             |
| qualquer | ArrowUp                                         | nenhuma                | aberto, ativo circula    | `country-search.tsx`, SW-8 (corrigido) |
| Open     | Enter                                           | expandido e com opções | seleciona, navega, limpa | `country-search.tsx:52-58,35-40`       |
| Open     | Esc ou blur                                     | nenhuma                | fechado (texto mantido)  | `country-search.tsx:59-62,88`          |
| qualquer | countries indefinido (erro após trocar métrica) | nenhuma                | input desabilitado       | `country-search.tsx:80`                |

### W10. Sidebar no celular

Onde: `web/src/components/ui/sidebar.tsx:61-101,159`, `web/src/app/app-sidebar.tsx:27-71`, `web/src/hooks/use-mobile.ts`.

Estados: desktop {expandida, recolhida}; sheet no celular {fechado, aberto}; `isMobile` por media query.

| De      | Evento                                       | Guarda  | Para                                                           | Código                              |
| ------- | -------------------------------------------- | ------- | -------------------------------------------------------------- | ----------------------------------- |
| fechado | gatilho                                      | nenhuma | aberto                                                         | `sidebar.tsx:83-85`                 |
| aberto  | gatilho                                      | nenhuma | fechado                                                        | `sidebar.tsx:83-85`                 |
| aberto  | clique em link de navegação                  | nenhuma | fechado                                                        | `app-sidebar.tsx:54`                |
| aberto  | Esc ou overlay                               | nenhuma | fechado (Radix)                                                | Radix                               |
| aberto  | qualquer navegação, Voltar/Avançar incluídos | nenhuma | fechado (efeito em `location.key`)                             | `app-sidebar.tsx`, SW-9 (corrigido) |
| aberto  | mudança de viewport                          | nenhuma | aberto (`openMobile` não é tocado; a navegação seguinte fecha) | `sidebar.tsx:62`                    |

Invariante: W10-I1: o sheet nunca fica aberto sobre uma rota nova.

### W11. Escala do gráfico acumulado

Onde: `web/src/features/charts/cumulative-chart.tsx:40,117`.

Estados: `linear` | `log`, em `useState` local. Sobrevive a mudanças de país, métrica e período (o componente continua montado). O toggle fica oculto em loading ou erro e volta com o mesmo valor. No modo log, valores menores ou iguais a 0 viram lacunas (`series.ts:65-68`).

| De       | Evento                              | Guarda  | Para           | Código                     |
| -------- | ----------------------------------- | ------- | -------------- | -------------------------- |
| `linear` | seleciona Log                       | nenhuma | `log`          | `cumulative-chart.tsx:117` |
| `log`    | seleciona Linear                    | nenhuma | `linear`       | `cumulative-chart.tsx:117` |
| qualquer | mudança de país, métrica ou período | nenhuma | escala mantida | `cumulative-chart.tsx:40`  |

Invariante: W11-I1: a escala escolhida persiste entre mudanças de dados (de propósito).

### W12. Vista efetiva do mapa (fallback do GeoJSON) e preenchimentos do coroplético

Onde: `web/src/features/map/world-map.tsx:76-88,113-129`, `choropleth-fills.ts`, `country-polygons.tsx:40-51`.

Estados: vista pedida (URL) x geo {pending, success, error} x countries {undefined, data}. `shownView = geo.isError ? 'markers' : view`. `fills` é nulo salvo se `shownView` for coroplético e existirem countries. Polígonos sem entrada em `fills` recebem `noData`; sem dados (`fills===null`) os polígonos ficam neutros.

| De       | Evento                                        | Guarda  | Para                                                                                                                                   | Código                            |
| -------- | --------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| qualquer | `geo.isError`                                 | nenhuma | `shownView='markers'`; o toggle mostra `shownView` com "Cores" desabilitado e há "Tentar de novo" (`geo.refetch`); a URL mantém `view` | `world-map.tsx`, SW-5 (corrigido) |
| qualquer | `shownView` coroplético e countries presentes | nenhuma | `fills` calculado                                                                                                                      | `choropleth-fills.ts`             |
| qualquer | countries indefinido                          | nenhuma | `fills=null`, polígonos neutros                                                                                                        | `world-map.tsx:76-88`             |
| qualquer | país com total nulo ou fora da base           | nenhuma | `noData`                                                                                                                               | `country-polygons.tsx:44-47`      |

Invariante: W12-I1: sem dados os polígonos ficam neutros, nunca com cor de outra métrica.

### W13. Carregamento lazy

Onde: `web/src/app/app.tsx:8-13` (páginas), `web/src/pages/dashboard-page.tsx:18-27` (gráficos), `web/src/features/map/country-markers.tsx:10-12` (minigráfico).

Estados: loading (fallback do Suspense), loaded, failed. Cada área fica num `LazyArea` (`shared/ui/lazy-area.tsx`: ErrorBoundary mais Suspense) e usa `retryableLazy` (`shared/ui/retryable-lazy.ts`), que troca o `lazy` rejeitado por um novo no retry.

Invariante: W13-I1: uma falha de componente não desmonta o app; o erro fica na própria área (SW-1, corrigido).

| De              | Evento                                                                        | Guarda  | Para                                                  | Código                                     |
| --------------- | ----------------------------------------------------------------------------- | ------- | ----------------------------------------------------- | ------------------------------------------ |
| loading         | import resolve                                                                | nenhuma | loaded                                                | `app.tsx:8-13`, `dashboard-page.tsx:18-27` |
| loading         | import rejeita (offline, deploy novo removeu o chunk) ou erro de renderização | nenhuma | failed: `ErrorState` na área, resto da página intacto | `lazy-area.tsx`, SW-1 (corrigido)          |
| failed          | "Tentar de novo"                                                              | nenhuma | loading com um `lazy` novo (o import é refeito)       | `retryable-lazy.ts`                        |
| failed (página) | mudança de rota                                                               | nenhuma | loading                                               | `app.tsx` (`resetKey` = caminho)           |

## Defeitos encontrados

| ID    | Máquina     | Defeito                                                                                                       | Impacto                                                                                     | Evidência                                                                                     | Issue | Status        |
| ----- | ----------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ----- | ------------- |
| SA-1  | A1, A7      | Refresh da view falha depois de gravar e o run ainda fecha `partial`; full já concluído nunca refaz o refresh | Site em 503 ou números velhos sob ETag novo; participação % pode passar de 100              | `run-units.ts:237-239,256-266,119-130`                                                        | #45   | corrigido     |
| SA-2  | A1, A2      | Lock perdido entre a checagem pós-load e o commit: o processo antigo regrava um run já fechado como órfão     | Terminal para terminal, `finished_at` fora de ordem, `lastSync` apontando para run antigo   | `run-units.ts:172,249`, `sync-run.repository.ts:57-68`                                        | #45   | corrigido     |
| SA-3  | A3, A7, A10 | Commit ambíguo: linhas commitadas terminam com checkpoint `error`, run `failed` e view sem refresh            | `/countries` e rankings divergem de `/global` sob o mesmo ETag                              | `run-units.ts:184,197-214`                                                                    | #45   | corrigido     |
| SA-4  | A8          | Leituras de `daily_stat` e da view não amarradas ao `dataVersion` durante um run                              | Participação % e posição inconsistentes por até 1 h (carga multi-run da API Ninjas)         | `stats.repository.ts:141-208`, `countries.service.ts:73-87`                                   | #51   | adiado        |
| SA-5  | A8          | Atualização não atômica do memo pode andar para trás (`recent`)                                               | Até 5 s servindo ETag antigo depois do novo, cacheado por 1 h no cliente                    | `data-state.service.ts:87-90`                                                                 | #47   | corrigido     |
| SA-6  | A3          | Unidade com zero linhas vira `done` para sempre                                                               | Nenhum: série vazia é dado real da fonte (fixture real da API Ninjas para Diamond Princess) | `sync-unit.repository.ts`, `tests/fixtures/api-ninjas/series/diamond-princess-deaths.json`    | #45   | não é defeito |
| SA-7  | A2          | Conexão do lock sem keepalive                                                                                 | Sync travado em `SyncLockedError` por até cerca de 2 h após partição de rede                | `sync-lock.repository.ts:13`                                                                  | #46   | corrigido     |
| SA-8  | A4          | Modo full nunca descobre nomes novos da fonte (sem `pending`, sem `partial`)                                  | País pode faltar do global e do N sem aviso                                                 | `full-plan.ts:33-37,59-61`                                                                    | #51   | adiado        |
| SA-9a | A2          | Pooler do Neon (`-pooler`) em `DATABASE_URL_SYNC` não é detectado                                             | Sem exclusão mútua; dois runs coexistem e se fecham como órfãos                             | `sync-lock.repository.ts:13`, ADR 0004/0010                                                   | #46   | corrigido     |
| SA-9b | A5          | 4xx diferente de 401/403/429 conta no disjuntor                                                               | Três 404 seguidos param o run (ADR diz "rede/5xx")                                          | `run-units.ts:220-222`                                                                        | #46   | corrigido     |
| SA-9c | A1          | Falha do `finishRun` no caminho normal descarta o status calculado                                            | `success` previsto vira `partial`                                                           | `run-units.ts:256-266`                                                                        | #51   | adiado        |
| SA-9d | A5          | Falha de `record()` após chamada real não deixa linha em `provider_call`                                      | Orçamento subcontado em 1                                                                   | `call-gate.ts:125`                                                                            | #51   | adiado        |
| SA-9e | A5          | `Retry-After` em data HTTP cai para 1 s ou 2 s                                                                | Pode queimar 3 chamadas contra um bloqueio longo                                            | `call-gate.ts:56-60,68-74`                                                                    | #51   | adiado        |
| SW-1  | W13         | Chunk lazy que falha desmonta o app inteiro (sem ErrorBoundary)                                               | Tela branca; some também a atribuição da fonte (RN-10)                                      | `country-markers.tsx:10-12`, `dashboard-page.tsx:18-27`, `main.tsx:28-38`                     | #49   | corrigido     |
| SW-2  | W6, W12, W4 | Troca de métrica mostra números da métrica anterior sob o rótulo da nova (mapa, legenda, popup, coroplético)  | Número errado com rótulo confiante, inclusive nos nomes acessíveis                          | `queries.ts:24`, `dashboard-page.tsx:101-103`, `country-markers.tsx:126`, `world-map.tsx:130` | #48   | corrigido     |
| SW-3  | W6          | Retry ou refetch de `/meta` que falha troca dado saudável em cache por erros na página                        | Data de referência some e cards saudáveis viram erro                                        | `use-series-retry.ts:11-16`, `series-fallback.tsx:50`, `data-banner.tsx:13`                   | #48   | corrigido     |
| SW-4  | W2, W3      | Selecionar o país já selecionado empilha entradas de histórico duplicadas                                     | Voltar parece não fazer nada; N+1 cliques para sair                                         | `dashboard-page.tsx:56-59`, `dashboard-controls.tsx:20-23`, `ranking-table.tsx:70-72`         | #50   | corrigido     |
| SW-5  | W12         | Contornos falham: o toggle diz "Cores" e o mapa mostra marcadores; sem retry do GeoJSON                       | Controle enganoso, contornos só voltam ao remontar                                          | `world-map.tsx:82,127,140-144`                                                                | #50   | corrigido     |
| SW-6  | W8          | Tema do sistema fica velho depois que outra aba limpa a escolha salva                                         | Tema errado até a próxima mudança do SO                                                     | `theme-provider.tsx:18,26,35`                                                                 | #50   | corrigido     |
| SW-7  | W4, W5      | Popup reabre e o mapa revoa quando marcadores remontam (erro e retry; marcador filtrado e de volta)           | Conflita com "Esc fecha só o popup"                                                         | `country-markers.tsx:203-208`, `world-map.tsx:40-58`, `queries.ts:24`                         | #51   | adiado        |
| SW-8  | W9          | ArrowUp não abre a lista; `aria-activedescendant` pode apontar para opção inexistente                         | UX de teclado e nit de ARIA                                                                 | `country-search.tsx:47-51,54,77`                                                              | #50   | corrigido     |
| SW-9  | W10         | Sheet do celular continua aberto em Voltar/Avançar                                                            | Rota muda sob o modal                                                                       | `app-sidebar.tsx:54`, `sidebar.tsx:62`                                                        | #50   | corrigido     |
| SW-10 | W4          | Foco volta a um marcador antigo quando o popup fecha por Voltar/Avançar                                       | Muito baixo; sem isso o foco iria ao body                                                   | `country-markers.tsx:187-194`                                                                 | #51   | adiado        |

## Detalhe dos defeitos

### SA-1. Refresh da view falha e o run ainda fecha `partial`

Status: corrigido (#45). Teste de regressão em `api/tests/integration/run-lifecycle.test.ts`.

Cenário (confirmado por teste):

1. Um run full grava unidades. O `refreshGlobalDailyStat` final lança (`run-units.ts:237-239`), por conexão caída, statement timeout ou reinício do Neon.
2. O caminho do `catch` tenta `bestEffort(refresh)` (`run-units.ts:258-260`); se também falhar, só registra no log.
3. `finishRun(... status: wroteRows ? 'partial' : 'failed')` (`run-units.ts:261-266`) tem sucesso e o `dataVersion` sobe sobre uma view velha.
4. O operador roda `--mode=full` de novo: `planFullUnits` devolve 0 unidades, `runUnits` retorna "nothing to do" sem refresh (`run-units.ts:119-130`) e não há órfão a recuperar. A view fica velha até um snapshot ou um REFRESH manual.
5. Na API, o memo é chaveado só por `dataVersion` (`data-state.service.ts:68`); um REFRESH manual posterior não atualiza a cobertura memoizada até um novo run, enquanto `/global` e as séries já leem a view nova.

Evidência: `run-sync.ts:28-30` declara o invariante ("o refresh deve ter sucesso antes de fechar o run") e só o aplica no caminho do órfão. Sonda: primeiro run `threw: 'Error: refresh failed'`, `runs: [{id:1,status:'partial'}]`, `daily_stat n=804`, `global_daily_stat n=0`; `findDataVersion = 1`, `current() = null` (`/ready` 503 com dados presentes); segundo full `{runId:null,status:'success',unitsRemaining:0}` com a view ainda em `n=0`.

Impacto: na primeira carga o site fica em 503 ou "sem dados" indefinidamente; em recarga, global, cobertura e séries ficam velhos sob ETag novo cacheado por 1 h; a participação % mistura valores de países ao vivo com o global velho (`countries.service.ts:73-87`) e pode passar de 100 %.

Correção prevista (qualquer uma):

- No `catch`, fechar `partial` só se o refresh teve sucesso; senão deixar `running` para o órfão refazer o refresh antes de fechar (igual a `run-sync.ts`).
- No caminho normal, com `wroteRows` e refresh falho, não chamar `finishRun`; relançar e deixar `running`.
- Fazer o "nothing to do" executar o refresh quando a view está velha (por exemplo, sempre que `units.length===0`; é barato e não precisa de linha de run).

Teste de regressão previsto: integração em `full-sync.test.ts` com Proxy sobre `prisma.$executeRaw` que rejeita só SQL com `REFRESH`; esperar run `running` (ou re-refresh e fechamento pelo run seguinte) e view não vazia depois de um segundo `runSync`.

### SA-2. Lock perdido entre a checagem e o commit

Status: corrigido (#45). Teste de regressão em `api/tests/integration/run-lifecycle.test.ts`.

Cenário (confirmado por teste):

1. O processo A passa por `if (deps.signal?.aborted)` (`run-units.ts:172`) e entra em `writeUnit`.
2. A sessão do lock de A morre e o servidor libera o lock.
3. O processo B (Actions ou CLI local) adquire o lock. `findOrphanRunIds` vê o run de A como `running`, faz o refresh e `closeOrphanRuns` o marca `failed` (sem `done` ainda). O `findDoneUnits` de B não vê a unidade em voo de A, então B a carrega de novo (idempotente).
4. A confirma a unidade (checkpoint `done` num run fechado), vê `aborted` no topo do laço, sai, faz refresh e chama `finishRun(A, 'partial', 'lock perdido…')` (`run-units.ts:249`), sobrescrevendo o fechamento de B.

Evidência: sonda. Depois de B: run 2 `failed` "interrompido…", run 3 `success`. Final: run 2 `partial` "lock perdido…", com `finished_at` 21:11:03.544, depois do 03.530 do run 3; o run 2 tem 1 checkpoint `done` gravado depois do fechamento.

Impacto: baixo com JHU (dados idênticos na regravação). Possíveis efeitos: `dataVersion` pula ou anda para trás (A8-I3) se B falhar ou houver unidades `done` com zero linhas (SA-6); `/meta.lastSync` aponta o run antigo (`meta.repository.ts:25-26` ordena por `finished_at`); com API Ninjas as chamadas dos dois processos contam no mesmo orçamento ao mesmo tempo.

Correção prevista: tornar `finishRun` e `completeCheckpoint` condicionais a `status='running'` (`updateMany where {id, status:'running'}`) tratando 0 linhas como "fechado por outro processo"; em `writeUnit`, rechecar dentro da transação que o run segue `running` (`SELECT … FOR UPDATE` na linha de `sync_run`) e abortar se não.

Teste de regressão previsto: integração em que o primeiro `$transaction` do Proxy faz `pg_terminate_backend` no dono do lock, roda um `runSync` completo como B e só então comita; esperar o run de A como B o fechou e nenhum checkpoint em run não `running`.

### SA-3. Commit ambíguo

Status: corrigido (#45). Teste de regressão: `api/tests/integration/run-lifecycle.test.ts` (commit ambíguo mantém o checkpoint `done`, run `partial` e view atualizada).

Status: corrigido (#45). Teste de regressão em `api/tests/integration/run-lifecycle.test.ts`.

Cenário (confirmado por teste simulado):

1. O COMMIT de `writeUnit` tem sucesso no servidor, mas a conexão cai antes da resposta. Prisma ou pg lança, por exemplo "Connection terminated unexpectedly", ou P2028 se o timeout de 5 s cair no commit.
2. O `catch` de `run-units.ts:197-204` roda `failCheckpoint`, que sobrescreve `done` com `error`.
3. O erro não é de unidade e é relançado (`:212-214`).
4. O `catch` externo vê `wroteRows` ainda falso para essa unidade (só vira verdadeiro depois do retorno de `writeUnit`, `:184`): sem refresh e run `failed`.

Evidência: sonda `runs:[{status:'failed',error:'Connection terminated unexpectedly'}]`, `cps:[{unit:'full:cases:Afghanistan',status:'error'}]`, `daily_stat n=2`, `global_daily_stat n=0`.

Impacto: cura no próximo full (a unidade é retentada) ou snapshot. Até lá, `/countries` e rankings (que leem `daily_stat`) divergem de `/global` (view) sob o mesmo ETag (viola A8-I1). Se o processo cair depois, a recuperação de órfão fecha `failed` apesar das linhas commitadas.

Correção prevista: em erro de banco de `writeUnit`, não sobrescrever: `failCheckpoint` com `where status='pending'` (`updateMany`); marcar um flag "talvez gravou" antes de chamar `writeUnit`, para o `catch` refazer o refresh e fechar `partial`, ou deixar `running` para a recuperação reler a verdade dos checkpoints.

Teste de regressão previsto: integração com Proxy cujo primeiro `$transaction` aguarda a transação real e depois lança; afirmar checkpoint `done` mantido e view atualizada (ou run deixado para recuperação).

### SA-4. Leituras não amarradas ao `dataVersion` durante um run

Cenário (plausível, por leitura):

1. Uma carga full da API Ninjas para no orçamento e continua em outro run.
2. O run N+1 comita unidade por unidade (`sync-unit.repository.ts:24-47`), mas `dataVersion` e a view só mudam no fim (`run-units.ts:237-252`).
3. Enquanto isso, o ETag antigo `"vN"` (`max-age=3600`) serve rankings e marcadores que já incluem os países novos, enquanto total global e cobertura os excluem.

Evidência: `listCountryValues`, `listRanking` e `findCountryRanks` leem `daily_stat` ao vivo (`stats.repository.ts:156-198`); `findGlobalDay` e a série global leem a view (`:141-153`, `:200-208`); o detalhe do país combina os dois (`countries.service.ts:73-87`).

Impacto: números errados por até 1 h por janela de run. Com JHU (uma carga, dados idênticos) quase invisível.

Correção prevista: ler valores e posições de um snapshot materializado de `daily_stat` amarrado à view (nova MV `country_daily_stat` atualizada junto da global) ou staging com troca; correção menor: usar a mesma origem para participação e posição.

Teste de regressão previsto: integração que semeia o run 1 com refresh, grava linhas extras de um país novo sem refresh, chama `GET /countries/:code` e afirma participação calculada sobre a mesma população de países.

### SA-5. Memo não atômico anda para trás

Status: corrigido (#47). Teste de regressão: `api/tests/unit/services/data-state.service.test.ts` (leituras que terminam fora de ordem).

Cenário (confirmado por leitura):

1. `current()` captura `at` antes de aguardar `load()` (`data-state.service.ts:87-90`).
2. Um `load()` antigo (versão v) lento termina depois de um mais novo (v+1) e sobrescreve `recent` e `memo` com v.
3. Por até 5 s a instância serve ETag `"v"` depois de já ter servido `"v+1"`; um cliente com `"v+1"` recebe 200 com corpo antigo e o guarda por 1 h. O mesmo desvio existe entre instâncias da Vercel (TTL de 5 s cada).

Impacto: baixo.

Correção prevista: manter `recent` só se `state.dataVersion >= recent.state?.dataVersion`, ou single-flight no `load()`.

Teste de regressão previsto: unitário com repositórios falsos (`tests/helpers/fake-repositories.ts`) em que `findDataVersion` resolve fora de ordem por promises controláveis.

### SA-6. Unidade com zero linhas vira `done` para sempre (não é defeito)

O levantamento apontou que uma série vazia (`{}`) comita a unidade como `done` e ela nunca é retentada. Ao implementar a correção (tratar como `ProviderPayloadError`), o teste existente `full-sync.test.ts` falhou: a fixture recortada da chamada real da API Ninjas devolve `{"deaths": {}}` para Diamond Princess, ou seja, série vazia é um dado legítimo da fonte. Tratar como erro deixaria todo full `partial` e repetiria a chamada a cada run. A correção foi revertida e o comportamento fica como está.

Resta uma diferença menor: `closeOrphanRuns` conta qualquer `done` como "gravou" e `decideStatus` usa `written > 0`. Num órfão cujas unidades só tiveram séries vazias, o fechamento seria `partial` em vez de `failed` e subiria o `dataVersion` sem mudança de dados. O efeito é só uma troca de ETag.

### SA-7. Conexão do lock sem keepalive

Status: corrigido (#46). Teste de regressão: `api/tests/unit/repositories/sync-lock.test.ts` (keepalive e pooler) e `api/tests/integration/run-units.test.ts` (4xx fora do disjuntor).

Cenário (plausível, baixo):

1. A VM do runner some ou a rede particiona (não é morte normal: processo morto fecha o socket).
2. O servidor mantém o backend, e o lock, até o próprio TCP keepalive disparar (padrão do SO cerca de 2 h, salvo se o Neon configurar menos).
3. Todo sync nesse intervalo falha com `SyncLockedError` e o run órfão não é recuperado: o job fica travado.
4. Caso 2: perda silenciosa de caminho, `lost` nunca dispara, A segue gravando enquanto o servidor pode ter derrubado a sessão; com SA-2, B pode obter o lock.

Evidência: `new pg.Client({ connectionString })` (`sync-lock.repository.ts:13`) deixa `keepAlive` no padrão (falso) e a conexão fica ociosa durante o run inteiro.

Impacto: baixo.

Correção prevista: `keepAlive: true, keepAliveInitialDelayMillis: 10_000` no client; opcionalmente `SELECT 1` na conexão do lock entre unidades abortando em falha; opcionalmente `idle_session_timeout`/`tcp_keepalives_*` no papel do sync.

Teste de regressão previsto: unitário afirmando as opções do client; integração que mata o backend e afirma que `lost` aborta (já coberto para término limpo).

### SA-8. Modo full nunca descobre nomes novos

Cenário (confirmado por leitura, lacuna de especificação):

1. Um nome presente no CSV da JHU não existe em `country_alias`.
2. `planFullUnits` itera só aliases `mapped` (`full-plan.ts:33-37`) e `loadFullUnit` filtra linhas pelo nome exato (`:59-61`).
3. O nome é descartado em silêncio no full; o CLAUDE.md pede `pending` e run `partial`, o que só o snapshot faz.

Impacto: baixo; país pode faltar do global e do N (RN-06) sem aviso se o `aliases.json` perder um nome do CSV.

Correção prevista: para providers cujo download traz a tabela inteira (JHU), uma passada de descoberta por métrica que agrega todas as linhas, insere `pending` para nomes desconhecidos e marca o run `partial`.

Teste de regressão previsto: integração com fixture da JHU com um país extra; esperar alias `pending` e `partial`.

### SA-9a. Pooler não detectado

Status: corrigido (#46). Teste de regressão: `api/tests/unit/repositories/sync-lock.test.ts` (keepalive e pooler) e `api/tests/integration/run-units.test.ts` (4xx fora do disjuntor).

Cenário: `DATABASE_URL_SYNC` aponta para o host `-pooler` do Neon (modo transação); o lock de sessão não dá exclusão mútua, dois runs coexistem e cada um fecha o run do outro como órfão (SA-2 em escala). Só está documentado (ADR 0004/0010).

Evidência: `sync-lock.repository.ts:13`; ADR 0004/0010.

Impacto: perda da garantia de lock único.

Correção prevista: após adquirir, verificar de uma segunda conexão que `pg_try_advisory_lock` devolve false, ou rejeitar host contendo `-pooler`.

Teste de regressão previsto: unitário da validação do host (e, se a segunda conexão for escolhida, integração com lock já mantido).

### SA-9b. 4xx conta no disjuntor

Status: corrigido (#46). Teste de regressão: `api/tests/unit/repositories/sync-lock.test.ts` (keepalive e pooler) e `api/tests/integration/run-units.test.ts` (4xx fora do disjuntor).

Cenário: um `ProviderHttpError` de 400 ou 404 incrementa `consecutiveSourceFailures` (`run-units.ts:220-222`); três seguidos param o run, embora a ADR fale em "rede/5xx".

Evidência: `run-units.ts:220-222`.

Impacto: parada indevida por erro de cliente.

Correção prevista: contar só `ProviderNetworkError` e `ProviderHttpError` com status 5xx.

Teste de regressão previsto: unitário em `jobs/sync` com três respostas 404 seguidas (o run continua) e três 503 (o run para).

### SA-9c. Falha do `finishRun` descarta o status calculado

Cenário: o `finishRun` do caminho normal falha; o `catch` refaz com `error = <erro do banco>` e status `partial|failed` (`run-units.ts:256-266`), descartando notas e status calculados (um `success` vira `partial`). Se o `finishRun` do `catch` também falhar, o run fica `running` e o próximo o recupera (seguro).

Evidência: `run-units.ts:256-266`.

Impacto: mínimo.

Correção prevista: reaproveitar o status e as notas calculados no `catch` quando o erro vier do `finishRun`.

Teste de regressão previsto: unitário com `finishRun` falhando uma vez.

### SA-9d. `record()` falho subconta o orçamento

Cenário: a chamada real aconteceu, mas `record()` falha e não há linha em `provider_call` (`call-gate.ts:125`); o erro não é de unidade e o run aborta. Um processo morto no meio do fetch também não deixa linha.

Evidência: `call-gate.ts:125`.

Impacto: orçamento subcontado em no máximo 1.

Correção prevista: registrar a tentativa como `pending` antes da chamada e fechar o resultado depois.

Teste de regressão previsto: unitário com `record()` falhando e checagem da contagem de orçamento.

### SA-9e. `Retry-After` como data HTTP

Cenário: `parseRetryAfter` aceita só inteiros (`call-gate.ts:56-60`); uma data HTTP cai para 1 s ou 2 s (`:68-74`) e pode gastar as 3 tentativas contra um bloqueio longo. Documentado na ADR 0004.

Evidência: `call-gate.ts:56-60,68-74`.

Impacto: mínimo.

Correção prevista: interpretar a data HTTP como atraso em segundos, com o mesmo teto de 60 s.

Teste de regressão previsto: unitário de `parseRetryAfter` com data HTTP.

### SW-1. Chunk lazy que falha desmonta o app

Status: corrigido (#49). Teste de regressão: `web/tests/e2e/state-transitions.spec.ts` (chunk do minigráfico e chunk da página abortados) e `web/src/shared/ui/lazy-area.test.tsx`.

Cenário (reproduzido por E2E):

1. Abrir `/`.
2. O chunk `country-sparkline-*.js` falha ao carregar: offline, rede instável ou deploy novo da Vercel que removeu assets com hash antigos enquanto a aba seguia aberta.
3. Clicar em qualquer marcador. `React.lazy` rejeita, nenhum ErrorBoundary captura e o React desmonta a raiz. O mesmo vale para `CumulativeChart`, `DailyNewChart` (`dashboard-page.tsx:18-27`), `DashboardPage`/`AboutPage` (`app.tsx:8-13`) e qualquer exceção de renderização (Recharts, Leaflet).

Evidência: `lazy(() => import('../charts/country-sparkline')...` (`country-markers.tsx:10-12`); nenhum ErrorBoundary na árvore (`main.tsx:28-38`). Reproduzido: `page.route(/country-sparkline-.*\.js/, r => r.abort())`, `goto('/')`, clique em Brasil; `#root` com innerHTML de tamanho 0.

Impacto: página em branco; só recarregar recupera; some também a atribuição da fonte (viola RN-10 e W6-I1).

Correção prevista: ErrorBoundary em cada área lazy (conteúdo do popup, cada gráfico, o Suspense das páginas) renderizando `ErrorState` com "Tentar de novo" que reseta o boundary e refaz o import; opcionalmente recarregar em erro de chunk após deploy; ativar Skew Protection da Vercel se disponível.

Teste de regressão previsto: o E2E acima afirmando que mapa e card "Geral" seguem visíveis e o popup mostra erro com "Tentar de novo"; em Vitest, mock de `../charts/country-sparkline` rejeitando.

Correção aplicada: `LazyArea` (`shared/ui/lazy-area.tsx`) junta um ErrorBoundary e o Suspense em cada área lazy (página, cada gráfico, minigráfico do popup); `retryableLazy` (`shared/ui/retryable-lazy.ts`) troca o `lazy` rejeitado por um novo no "Tentar de novo", porque o `React.lazy` guarda a rejeição para sempre. A área da página também se recupera ao mudar de rota. Na verificação apareceu um efeito colateral: o retry do boundary remove o botão no mesmo evento (o React escuta no nó do portal do popup) e o Leaflet, ao subir a partir de um nó já fora do DOM, lia o clique como clique no mapa e fechava o popup; o botão do `ErrorState` agora para a propagação.

### SW-2. Troca de métrica mostra números da métrica anterior

Status: corrigido (#48). Teste de regressão: `web/tests/e2e/state-transitions.spec.ts` (troca de métrica e retry do /meta que falha) e `web/src/features/charts/series-fallback.test.tsx`.

Cenário (reproduzido por E2E):

1. Abrir `/` com cases.
2. Clicar em "Mortes".
3. Com `/countries?metric=deaths` em voo (função fria na Vercel, rede lenta), todo rótulo e tooltip de marcador lê, por exemplo, "Brasil: 300.000 mortes" (o total de casos); raios, legenda "Total de mortes" com degraus de casos, preenchimentos do coroplético (rampa de mortes sobre valores de casos) e popup aberto ("Mortes: 300.000") ficam errados. Se a requisição falhar, os dados viram `undefined` e aparece o overlay de erro; a rotulagem errada dura até sucesso ou erro.

Evidência: `placeholderData: keepPreviousData` (`queries.ts:24`); `countries={countries.data?.countries}` e `metric={metric}` passados juntos (`dashboard-page.tsx:101-103`); rótulo `${country.name}: ${formatNumber(country.total)} ${METRIC_LABELS[metric].noun}` (`country-markers.tsx:126`); o overlay checa só `countriesStatus === 'pending'` (`world-map.tsx:130`). Com atraso de 3 s em `countries?metric=deaths`, o botão "Brasil: 300.000 mortes" ficou visível, a legenda dizia "Total de mortes" e "Carregando países" não apareceu; "Brasil: 6.000 mortes" só veio depois. O E2E `history.spec.ts` "a closed popup does not fetch its series again" espera `/^Brasil:.*mortes/`, que já casa com o estado mal rotulado.

Impacto: número errado com rótulo confiante, inclusive nos nomes acessíveis.

Correção prevista: passar a métrica que produziu os dados: chavear o placeholder por métrica (como `useChartSeries`: devolver o anterior só se `previousQuery.queryKey[1] === metric`) ou pegar a métrica do próprio dado (adicionar `metric` ao resultado da queryFn) e esmaecer o mapa com overlay enquanto `isPlaceholderData`. A busca pode continuar usando a lista placeholder (só nomes).

Teste de regressão previsto: E2E que atrasa a lista de deaths, afirma que não existe botão "300.000 mortes" e que overlay ou esmaecimento aparece (WorldMap em jsdom é difícil, ficar no E2E).

### SW-3. Retry ou refetch de `/meta` que falha troca dado bom por erro

Status: corrigido (#48). Teste de regressão: `web/tests/e2e/state-transitions.spec.ts` (troca de métrica e retry do /meta que falha) e `web/src/features/charts/series-fallback.test.tsx`.

Cenário A, retry (reproduzido por E2E):

1. `/paises/BRA`: a série diária de BRA devolve 5xx, os dois gráficos mostram "Tentar de novo"; faixa, card Por tempo e demais estão bem.
2. A API segue instável e `/meta` passa a falhar também.
3. Clicar em "Tentar de novo" em "Crescimento acumulado": `useSeriesRetry` chama `meta.refetch()`, que falha após 1 retry, e meta vira `status:'error'` com dado retido. A faixa troca para "Não foi possível carregar a data de referência" e a data some; o card "Por tempo", com número válido, vira erro (`series-fallback.tsx:50`); o minigráfico do popup, se aberto, faz o mesmo.

Cenário B, dado velho (reproduzido por E2E):

1. Deixar o dashboard aberto mais de 5 min (`staleTime`).
2. Qualquer coisa que monte um novo observador de `useMeta` (abrir popup monta `CountrySparkline`; ir a `/sobre` e voltar) dispara refetch em segundo plano.
3. Se falhar, ocorre a mesma cascata. Vale também para `global`, `rankings`, `country` e `countries` após o `staleTime` ao remontar.

Evidência: `void meta.refetch().then(() => queryClient.invalidateQueries(...))` (`use-series-retry.ts:11-16`); `if (meta.isError) return <ErrorState .../>` antes de usar dados (`series-fallback.tsx:50`); `else if (meta.isError) {` (`data-banner.tsx:13`); mesma ordem em `global-card.tsx:16`, `ranking-table.tsx:40`, `country-card.tsx:32`, `about-page.tsx`. Reproduzido: A, após o clique a faixa de erro ficou visível, "Dados históricos até 09/03/2023" teve contagem 0 e "Por tempo" mostrou "Não foi possível carregar os novos no período"; B, com `page.clock.install()` e `fastForward('06:00')` e meta falhando, clicar no marcador de Brasil virou faixa e card Por tempo em erro.

Impacto: uma falha transitória apaga a data de referência (regra do produto: sempre exibir) e vários cards saudáveis.

Correção prevista: renderizar o dado quando `data !== undefined`, mesmo com `isError`, com no máximo um aviso discreto de dado velho; em `seriesFallback` usar `meta.data === undefined && meta.isError`; em `useSeriesRetry`, refazer o meta só se faltar ou estiver em erro sem dado.

Teste de regressão previsto: Vitest + MSW renderizando `DataBanner`, `PeriodCard` e `CumulativeChart`, falhando a série diária, mudando `/meta` para 500, clicando em "Tentar de novo" e afirmando que a faixa ainda mostra "Dados históricos até"; ou o E2E acima.

### SW-4. Selecionar o país já selecionado empilha histórico

Status: corrigido (#50). Teste de regressão: `web/tests/e2e/state-transitions.spec.ts` (seleções repetidas e um Voltar até `/`).

Cenário (reproduzido por E2E):

1. `/`.
2. Selecionar Brasil (clique ou Enter).
3. Clicar ou dar Enter em Brasil de novo, buscar "brasil" ou clicar nele no ranking: cada ação adiciona uma entrada `/paises/BRA` (necessária só para carregar a chave nova).
4. Voltar: a URL continua `/paises/BRA` e o popup não muda porque o estado da entrada foi limpo; parece um no-op. São necessários N+1 Voltar para sair.

Evidência: `void navigate({ pathname: `/paises/${code}`, search: location.search }, { state: selectionState() })` sem `replace` (`dashboard-page.tsx:56-59`; igual em `dashboard-controls.tsx:20-23`); `<Link ... state={selectionState()}>` no ranking (`ranking-table.tsx:70-72`); teclado em `country-markers.tsx:139-141`. Reproduzido: três Enter em Brasil, Voltar deu `/paises/BRA` e um segundo Voltar ainda deu `/paises/BRA`.

Impacto: histórico confuso; Voltar parece quebrado.

Correção prevista: em `onSelect`, usar `replace: true` quando `/paises/${code}` já é o `location.pathname` (a chave nova ainda chega ao mapa); no Link do ranking, `replace={item.code === selectedCode}`.

Teste de regressão previsto: E2E em que um Voltar retorna a `/`; em Vitest, DashboardPage com WorldMap mockado, clicar "Selecionar Índia" duas vezes em `/paises/IND` e afirmar `navigation-type` REPLACE.

### SW-5. Contornos falham com toggle "Cores" e sem retry

Status: corrigido (#50). Teste de regressão: `web/tests/e2e/choropleth.spec.ts` (contornos indisponíveis: "Cores" desabilitado, retry e volta da vista escolhida).

Cenário (reproduzido por E2E):

1. Abrir `/?view=choropleth` com `countries-110m.geojson` falhando (404 ou rede).
2. O mapa mostra marcadores dimensionados, a legenda "Total de casos" sem entrada "Sem dados", aparece a nota "Contornos indisponíveis" e o radio "Cores" segue marcado.
3. A consulta geo tem `staleTime: Infinity` e só se recupera ao remontar.

Evidência: `const shownView: MapView = geo.isError ? 'markers' : view;` (`world-map.tsx:82`); `<MapViewToggle view={view} ...>` (`:127`); a nota em `:140-144` não tem retry. Reproduzido: "Contornos indisponíveis" visível, `radio 'Cores'` marcado, legenda sem "Sem dados".

Impacto: baixo a médio; controle enganoso, mitigado pela nota; contornos não têm retry sem sair da página (contraria a regra de erro local com "Tentar de novo").

Correção prevista: desabilitar a opção "Cores" (ou mostrar `shownView` com dica) enquanto `geo.isError` e adicionar botão de retry chamando `geo.refetch()`.

Teste de regressão previsto: o E2E acima afirmando botão de retry e `Cores` desabilitado ou não marcado.

### SW-6. Tema do sistema velho após outra aba limpar a escolha

Status: corrigido (#50). Teste de regressão: `web/src/shared/theme/theme-provider.test.tsx`.

Cenário (reproduzido por Vitest):

1. SO escuro, escolha salva "claro": tema claro; enquanto `stored !== null` não há listener de media.
2. O SO muda para claro (não observado; `system` fica `dark`).
3. Em outra aba, `localStorage.clear()` ou `removeItem('mapp-theme')` (ou reset do devtools) dispara `storage` com chave null: `stored` vira null e o tema vira escuro embora o SO esteja claro, até a próxima mudança do SO. O app nunca remove a chave, então exige limpeza externa.

Evidência: `if (stored !== null) return;` (`theme-provider.tsx:26`); `useState<Theme>(systemTheme)` lido uma vez (`:18`); o handler de storage só altera `stored` (`:35`). Reproduzido com `matchMedia` mockado: após a limpeza o tema foi `dark` com `matches` falso.

Impacto: baixo (caso de borda).

Correção prevista: no handler de storage (e ao reanexar o efeito de media) chamar também `setSystem(systemTheme())`, ou manter o listener sempre ligado.

Teste de regressão previsto: o Vitest acima em `theme-provider.test.tsx` com `mockSystem`.

### SW-7. Popup reaparece e mapa revoa quando marcadores remontam

Cenário 1 (por leitura):

1. Em `/paises/BRA`, o usuário fecha o popup e move o mapa.
2. Uma troca de métrica cuja requisição falha deixa `countries` indefinido (`keepPreviousData` não retém dado em erro): marcadores desmontam e aparece o overlay de erro.
3. "Tentar de novo" tem sucesso, os marcadores remontam, o popup de BRA abre de novo e o mapa voa de volta ao Brasil.

Cenário 2: na vista de marcadores, o país selecionado cujo total da nova métrica é 0 ou nulo some (`isMappable`, `country-markers.tsx:18-21`); ao voltar, remonta e reabre o popup mesmo que o usuário o tenha fechado.

Evidência: `country-markers.tsx:203-208` (abre em `selected` na montagem), `world-map.tsx:40-58` (deps `lat,lng` passam de null a valor), `queries.ts:24`.

Impacto: baixo; conflita com "Esc fecha só o popup".

Correção prevista: registrar "popup dispensado para a chave X" no nível da página, ou só abrir automaticamente em mudança real de `selectedCode` (comparar o anterior numa ref em `CountryMarkers`, não por montagem de marcador).

Teste de regressão previsto: E2E que faz `countries?metric=deaths` responder 500 uma vez, fecha o popup, troca a métrica, tenta de novo e afirma `.leaflet-popup` com contagem 0.

### SW-8. ArrowUp não abre a lista; `aria-activedescendant` pode apontar para opção ausente

Status: corrigido (#50). Teste de regressão: `web/src/features/search/country-search.test.tsx`.

Cenário (por leitura):

1. Após Esc (fechado, texto mantido), ArrowUp muda `active` com `expanded` falso; Enter é ignorado (`if (!expanded) return`).
2. Após blur e novo foco, a lista segue oculta até digitar ou ArrowDown.
3. Se `options` encolher com `active` alto (a lista de countries muda), `options[active]` é indefinido e o Enter cai em `options[0]`, em silêncio; o id do descendente aponta para nada.

Evidência: `country-search.tsx:47-51` (sem `setOpen(true)`), `:54`, `:77`.

Impacto: baixo (UX de teclado e nit de ARIA); a lista só muda na troca de métrica e os nomes são os mesmos, então o segundo caso é raro.

Correção prevista: `setOpen(true)` no ArrowUp; limitar `active` quando `options` mudar.

Teste de regressão previsto: Vitest com Testing Library: Esc, ArrowUp, e afirmar lista expandida; e `options` encolhendo com `active` alto.

### SW-9. Sheet do celular fica aberto em Voltar/Avançar

Status: corrigido (#50). Teste de regressão: `web/src/app/app-sidebar.test.tsx` (reproduzido: falhava antes da correção).

Cenário (confirmado por Vitest na correção):

1. Largura de celular, abrir o menu.
2. Pressionar Voltar do navegador ou do SO: a rota muda sob o sheet modal, que continua aberto (só clique em link fecha, `app-sidebar.tsx:54`).
3. Redimensionar para desktop e voltar reabre um sheet deixado aberto (`openMobile` persiste, `sidebar.tsx:62`). Comportamento herdado do shadcn.

Evidência: `app-sidebar.tsx:54`, `sidebar.tsx:62`.

Impacto: baixo.

Correção prevista: `useEffect(() => setOpenMobile(false), [location.key])` em `AppSidebar`.

Teste de regressão previsto: Vitest em largura de celular: abrir o menu, navegar por `history.back()` e afirmar sheet fechado.

### SW-10. Foco volta a marcador antigo quando o popup fecha por Voltar/Avançar

Cenário (confirmado por leitura):

1. O foco do teclado está dentro do popup de BRA (`focusInside=true`).
2. Alt+Esquerda vai a `/`, `selected` vira falso e o popup fecha.
3. `element.focus()` move o foco ao marcador de Brasil, já desselecionado, e abre o tooltip.

Evidência: `country-markers.tsx:187-194`.

Impacto: muito baixo; discutível, pois sem isso o foco iria ao body.

Correção prevista: nenhuma por ora (ver "Adiados").

Teste de regressão previsto: nenhum.

## Adiados

Acompanhados na issue #51.

- SA-4: exige uma nova view materializada por país (`country_daily_stat`), isto é, mudança de arquitetura. Afeta sobretudo cargas multi-run da API Ninjas; a carga da JHU acontece num único run, com dados idênticos.
- SA-8: lacuna de especificação no modo full; exige uma passada de descoberta. Os dados da JHU estão arquivados e os aliases foram curados, então o risco prático é pequeno.
- SA-9c, SA-9d, SA-9e: impacto mínimo (status `partial` no lugar de `success` num caso raro; subcontagem de 1 no orçamento; `Retry-After` em data HTTP, já documentado na ADR 0004).
- SW-7: impacto baixo e conflita com abrir o popup num link direto, que depende de abrir o popup na montagem do marcador selecionado.
- SW-10: comportamento aceitável: sem ele o foco iria para o body.

## Verificado e seguro

Backend:

- Linha `running` única (A1-I1): sob o lock, órfãos são fechados antes de `startRun` e nada mais insere `running`; P2002 só é alcançável com lock quebrado (pooler, SA-9a).
- Ordem na recuperação de órfão: refresh e depois fechamento; se o refresh falha, o órfão fica `running` e `runSync` lança (`full-sync.test.ts:257`); se o fechamento falha no meio, no máximo um órfão existe.
- Crash ou kill em qualquer ponto de uma unidade: linhas, aliases `pending` e checkpoint `done` são uma transação (`sync-unit.repository.ts:24-47`); kill deixa `pending` ou `running`, recuperado no run seguinte; `timeout-minutes` e cancelamento do GitHub fecham o socket e liberam o lock na hora.
- Actions e CLI local concorrentes: lock advisory mais `concurrency: sync` no workflow; quem perde sai com 1 (`SyncLockedError`) sem escrita antes do lock.
- Falhas na aquisição do lock: o client é sempre encerrado (`sync-lock.repository.ts:32-37`); há listeners `error` e `end`, sem crash por `error` não tratado; `release` é best-effort.
- CallGate: orçamento checado antes de toda tentativa (retries incluídos); toda tentativa é registrada antes da decisão; janela do mês UTC correta independente do TZ da sessão (`date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`); timeout de 10 s cobre cabeçalhos e corpo; aborto do lock durante fetch ou sleep vira `LockLostError`, e aborto após resposta boa é pego pela checagem pós-load.
- Cache da JHU: falha que não é de payload (inclusive LockLost) remove a promise para a próxima unidade tentar; falha de payload fica em cache (sem downloads repetidos); unidades em ordem cases e deaths, então `markLastInvalid` marca o download da métrica (comportamento documentado).
- Reversão de alias `pending`: a inserção está na transação da unidade; `ON CONFLICT DO NOTHING` nunca rebaixa alias curado; seed concorrente com sync converge (o seed vence com `DO UPDATE`).
- Aliases `mapped` duplicados: o full recusa (`DuplicateAliasError`) antes de criar run, sem `running` perdido.
- `dataVersion` conta só `success|partial`: run `failed` nunca o muda; `/meta` usa `v{dataVersion}.r{lastSync.id}` e `no-store` sem dados.
- 304 antes da validação usa o mesmo `current()`; erros removem o ETag e usam `no-store` (`error-handler.ts:40-42`).
- `/ready`: erro de banco vira 503 `DATA_NOT_READY`; estado nulo (sem versão ou sem data completa, por exemplo só uma métrica carregada) dá 503, por desenho (RN-06).
- Express 5: rejeições de middleware assíncrono chegam ao handler único (express ^5.3); queda do banco em rotas de dados dá 500 `INTERNAL_ERROR` sem stack trace.
- Pool serverless: o adapter registra listener `error` no pool (sem crash quando o Neon fecha sockets ociosos); o timeout ocioso de 5 s libera conexões antes do autosuspend; timers vencidos disparam na fase de timers ao descongelar, antes de novo I/O; resta o caso improvável de um socket morto entregue logo após o descongelamento, com um 500.
- Timeout de 5 s da transação: a unidade faz cerca de 5 idas e voltas no máximo; estouro dá P2028, o run aborta, fecha `partial` ou `failed` e a unidade é retentada; só a borda do commit ambíguo (SA-3) é insegura.
- Remapeamento de alias deixa linhas no código antigo e a unidade `done`: procedimento manual documentado na ADR 0004 ("apague os checkpoints…"); não é defeito de código, mas é armadilha operacional.
- Cobertura em cargas parciais multi-run: N = maior `country_count` trata países ainda não carregados como "nunca na fonte"; por desenho (RN-06), mas os números parecem completos enquanto parciais (só API Ninjas).

Front:

- Respostas fora de ordem e troca rápida de país: toda consulta é chaveada por código/métrica/faixa e os componentes leem só a chave atual; placeholders de `useChartSeries` limitados ao mesmo lugar e métrica (`queries.ts:96-99`); o `previousQuery` é o `lastQueryWithDefinedData` do TanStack, que pode ser mais antigo, mas a guarda de lugar/métrica vale; a guarda `mixed` do acumulado impede desenhar mundo e país de períodos diferentes (`cumulative-chart.tsx:98-105`).
- Seleção A para B durante `flyTo`: o cleanup remove o handler de `zoomend` de A e `flyTo` para a animação antiga; o popup de B abre e `autoClose` fecha o de A; o refit roda no `zoomend` de B; zoom do usuário durante o voo também o interrompe, com refit inofensivo; sem animação (`setView`, mesmo zoom) não há `zoomend` e o handler restante é removido no cleanup.
- Relayout do popup fechado: `Popup.update()` retorna cedo quando o popup não está no mapa.
- Limpeza da chave de seleção: o efeito passivo roda depois dos efeitos dos filhos, no mesmo commit; cada seleção passa por `''`, então reuso de chave após recarga não bloqueia reabertura; chave velha numa entrada (countries com erro) é limpa assim que os marcadores existem, e Voltar até ela só reabre por `selected`.
- Guardas de retorno do foco: mover o foco para a busca, um link do ranking ou outro marcador define `focusInside=false` pelo `relatedTarget` do `focusout`, então o fechamento causado por isso nunca rouba foco.
- ChoiceToggle: o `''` do Radix no reclique é ignorado; a flag da seta é limpa em Tab, `pointerdown` e blur fora do grupo; o ToggleGroup do Radix dá a volta, então as setas sempre movem o foco.
- País desconhecido: `/paises/ZZZ` mantém `selectedCode='ZZZ'` só com o detalhe pendente; os gráficos mostram skeleton (`swapComing`) e em 404 a página troca para a visão mundial; detalhe 5xx mantém o país e a série 404 mostra o erro local (F9b vale); `/paises/12` não faz requisição; `/paises/bra` redireciona com replace.
- Escopo do retry: o retry dos gráficos invalida só `chart-series` com erro; os predicados do card Por tempo e do minigráfico restringem às chaves `month`/`week` do próprio lugar e métrica; a série mundial saudável compartilhada não é refeita.
- Coroplético com dados faltando: `fills` fica nulo até existirem countries (polígonos neutros sob o overlay de loading/erro); países com total nulo e polígonos fora da base recebem `noData` (`country-polygons.tsx:44-47`); o GeoJSON só remonta quando muda o conjunto de códigos conhecidos e a atualização de estilo usa `setStyle`.
- Tema entre abas: o toggle grava no storage, as outras abas leem por `storage`, e o script inline e `theme.ts` compartilham chave, valores e consulta (testado em `theme.test.ts:52-57`); exceções de storage são engolidas dos dois lados.
- Toggle de escala: o estado local persiste entre mudanças de dados de propósito; lacunas em log para valores menores ou iguais a 0 são por desenho.
- Parâmetros de URL minúsculos ou inválidos: o parse é total, valores lixo não produzem estado de UI inválido.
