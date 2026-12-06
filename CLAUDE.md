# CLAUDE.md — Mapp

Mapa dashboard de COVID-19: mapa-múndi clicável, 3 cards de estatística e 2 gráficos, alimentados por uma API REST própria. Projeto 08 do Portfólio Boost Program (nível básico, full-stack).

- Repositório: https://github.com/MarcosRBjunior/Mapp
- Não há especificação separada: este arquivo, os ADRs em `docs/adr/` e os specs em `docs/superpowers/specs/` fazem esse papel. Se divergirem, pergunte.

## Estado atual

- F0 Fundação concluída em 2026-10-19 (PR #1): monorepo `api` + `web`, ESLint/Prettier, Vitest, Playwright, Postgres 18 no Docker (porta do host 5435), CI.
- F1 Banco concluída em 2026-10-19 (PR #2): schema Prisma 7.10 + SQL bruto (CHECKs, view `global_daily_stat`), índice parcial nativo, usuários `mapp` (dono/sync) e `mapp_api` (leitura), seed de 202 entidades (198 países + 4 não geográficas) com aliases provisórios da `api_ninjas`, GeoJSON 1:110m, testes de integração no CI.
- F2 Snapshot concluída em 2026-10-19 (PR #3): provider `CovidProvider` da API Ninjas, `CallGate` (orçamento 90/h e mês calendário UTC, timeout de 10 s, 3 tentativas), soma de regiões (RN-02), modo snapshot com lock advisory e recuperação de run órfão, curadoria de aliases em `api/prisma/seed/aliases.json` (ADR 0004). Fixtures recortadas da chamada real em `api/tests/fixtures/api-ninjas` (o repositório é público e os termos proíbem armazenar os dados).
- F3 API N1 concluída em 2026-10-20 (PR #5): middlewares (requestId, pino-http, helmet, CORS para `WEB_ORIGIN`, rate limit 120/min em `/api`, erro único sem stack), `/ready`, `/api/v1/meta`, `/global`, `/countries`, `/countries/:code` (participação RN-04 e posição RN-05 só entre `kind = country`), OpenAPI gerado dos schemas zod em `docs/openapi.yaml` e `/api/docs` (ADR 0005). Data fora da cobertura → 400; entidade não geográfica em `/countries/:code` → 404; país sem dados na lista → `null`.
- F4 Front N1 concluída em 2026-10-21 (PR #6): React Router 8 (país no caminho, métrica em `?metric=`), TanStack Query, tipos gerados de `docs/openapi.yaml` (`npm run api:types -w web`, com `overrides` de `typescript` no `package.json` raiz para o TS 6), mapa Leaflet com polígonos neutros clicáveis e marcadores ∝ √total acessíveis por teclado, busca com combobox, cards Geral e Por país, faixa de dados e rodapé com fonte e tiles em todas as rotas, `/sobre` com atribuições e entidades não geográficas, 404 e `/paises/XYZ` com aviso. Testes com MSW e fixtures inventadas; E2E com a API mockada (ADR 0006). As pendências da F3 no OpenAPI (âncoras YAML, `default` ao lado de `$ref`, formato das datas, `X-Request-Id`) foram conferidas na geração dos tipos e não afetam o front.
- F5 Carga histórica concluída em 2026-10-21 (PR #7): modo `full` retomável (404 unidades por métrica × alias `mapped`, `country=`, pula unidades `done`, para no orçamento e continua no próximo run), executor único de unidades com `ProviderFactory`, upsert da série em lote, status `failed` só sem gravação, 429 com `Retry-After` e parada, orçamento contado no banco, lock perdido para o run, refresh da view em todo run que gravou, cobertura (RN-06) calculada só pela view por métrica, workflow manual `sync.yml` (ADR 0004 atualizado). O full real contra a API Ninjas ainda não rodou: só com pedido explícito.
- F6a API do Nível 2 concluída em 2026-10-23 (PR #8): cobertura só com datas completas (as duas métricas no próprio N; `from` = primeira data completa; `?date=` só aceita datas completas e as séries só trazem datas completas), `/rankings` (limit 1..50, padrão 10) com a ordem no SQL (`row_number()` e collation `pt-BR-x-icu`, também em `/countries` e `/countries/:code`), `/global/timeseries` e `/countries/:code/timeseries` (dia, semana ISO e mês pela RN-11), cache por `dataVersion` (`ETag "v{n}"`, 304 antes de validar a query, `/meta` com `"v{n}.r{último run}"` e `no-store` sem dados, erros e `/health`/`/ready` com `no-store`, memo de 5 s do `dataVersion`), run órfão que gravou fecha `partial` e full sem unidades não cria run.
- F6b Front do Nível 2 concluída em 2026-10-23 (PR #9): shadcn/ui (estilo `radix-nova`, Radix) + Tailwind v4 a partir do bloco `dashboard-01` (sidebar Mapa/Sobre, cabeçalho com busca, métrica e período), período em `?period=7d|30d|90d|all` (padrão `30d`), card Por tempo (novos no período pela série mensal, cortado em `coverage.from` com aviso), ranking Top 10 com link para o país e destaque do selecionado, E2E de comparação e ranking com a API mockada (ADR 0007). Com isso a F6 está concluída. As pendências da F6b foram resolvidas na F8b.
- F7 Nível 3 concluída em 2026-10-25 (PR #10): gráficos com o `chart` do shadcn (Recharts) — crescimento acumulado país × mundo com escala linear/log e novos por dia com média de 7 dias (negativos nunca desenhados, RN-07) — seguindo o `?period=` (busca diária com 6 dias antes para a média), resumo textual em cada gráfico, minigráfico semanal da série inteira no popup do marcador (busca só ao abrir; Esc fecha e devolve o foco), E2E do histórico com a API mockada.
- F8a Portões de qualidade concluída em 2026-10-25 (PR #11): teste de bundle no CI (sem host nem chave da fonte), E2E no CI com guarda de hosts externos (1 retry, relatório e trace como artefato), axe com as regras WCAG 2.1 A/AA e a regra `region` (landmarks), sem violações, em todas as páginas (popup aberto e menu do celular incluídos), Lighthouse no build de produção com API mockada (Acessibilidade 100, Boas práticas e SEO ≥ 90, Performance ≥ 80), Dependabot, actions fixadas por SHA e telemetria do scarf desligada no CI (ADR 0008).
- F8b Pendências concluída em 2026-10-26 (PR #15): datas incompletas da cobertura validadas em memória (sem consulta por requisição), testes do limite superior das séries, do rollback do alias `pending` e do refresh na recuperação de órfão, links para "/" mantendo `?metric=`/`?period=`, país desconhecido sem o aviso "Sem dados no período" piscando, gráficos mantendo o resultado anterior esmaecido só na troca de período (`useMemo`), "Tentar de novo" invalidando as séries ativas, popup que só monta o minigráfico aberto e reabre a cada nova seleção, setas que selecionam nos seletores, cookie da sidebar removido, E2E contra o build de produção. Com isso a F8 está concluída.
- Fonte trocada para o CSV da JHU CSSE em 2026-11-07 (ADR 0009): provider `jhu-csv` com validação zod e dois downloads por run, seed das duas fontes com os mesmos aliases, `DATA_PROVIDER=jhu_csv` como padrão, fixtures com linhas reais (CC BY 4.0), crédito da JHU na página Sobre. O sync real com a JHU rodou só no banco local (2026-11-10).
- TypeScript fixado em `~6.0.3` até o typescript-eslint suportar o TS 7 (ADR 0001).
- F9 Deploy concluída em 2026-11-12 (PRs #28, #29 e #30): api como função na Vercel (`api/api/index.ts` + `src/bootstrap.ts`, região `gru1`, `api/public/robots.txt` como saída estática exigida pelo build), banco no Neon (projeto `mapp`, `aws-sa-east-1`, Postgres 18), workflow manual `db.yml` (`db:check`, `db:migrate`, `db:seed`), leitor criado pelo `db:roles` com senha em texto pela conexão TLS (o Neon recusa verificador SCRAM), seed em lote, `TRUST_PROXY`, `WEB_ORIGIN` comparado com `new URL(v).origin`, pool com timeout ocioso de 5 s, mensagem quando falta `VITE_*`, fonte fixa no rodapé até o `/meta` chegar (RN-10), README e ADR 0010. No ar: site https://mapp-covid.vercel.app e api https://mapp-covid-api.vercel.app (projetos Vercel `mapp-covid` e `mapp-covid-api`, ligados ao GitHub; `mapp-web`/`mapp-api.vercel.app` eram de outras contas). Primeira carga pelo `sync.yml` full em 2026-11-12: `success`, 402 unidades, `dataVersion` 1, cobertura 22/01/2020 a 09/03/2023. Tiles trocados para o servidor padrão do OpenStreetMap (os gratuitos da CARTO passaram a exigir chave).
- F9b Pendências concluída em 2026-11-13 (PR #31): gráfico com série 404 só fica em skeleton enquanto o detalhe do país carrega ou também dá 404 (a página troca pela visão mundial); com o detalhe em 5xx, e no minigráfico do popup, mostra o erro local. "Tentar de novo" invalida só as séries com erro. O front lê só `VITE_API_URL`, `VITE_TILES_URL` e `VITE_TILES_ATTRIBUTION` (passar `import.meta.env` inteiro levava as `VITE_VERCEL_*` para o bundle; o CI faz o build com `VITE_BUNDLE_PROBE` e o `check:bundle` recusa esse nome). Chave de seleção por contador. Testes: espera pelo estado das queries no lugar dos 20 ms, E2E da escala Log depois do resumo, cobertura com a view vazia (o fake sem dados também devolve cobertura vazia), troca de métrica mostra o skeleton e o resultado anterior fica com `opacity-60`. Nada adiado.
- Tema escuro concluído em 2026-11-13 (PR #33): segue o sistema e um botão no cabeçalho alterna (salvo em `localStorage['mapp-theme']`), script inline no `index.html` contra o flash, `ThemeProvider` único (sistema e outras abas), paleta do mapa por tema (`map-colors.ts`), tiles do OSM escurecidos por filtro CSS só na camada de tiles, axe nos dois temas (ADR 0007).
- Mapa coroplético concluído em 2026-11-25 (PR #37): vista "Marcadores | Cores" em `?view=choropleth` (padrão marcadores), polígonos pintados pelo total absoluto em 5 faixas logarítmicas por década, "Sem dados" em cinza, rampas clara e escura, marcadores viram pontos fixos ainda focáveis (tooltip, popup, minigráfico), legenda de faixas, E2E e axe na vista Cores (ADR 0006).
- README do portfólio em 2026-11-30 (PR #40): capturas e GIF do site publicado em `docs/images/`, diagrama Mermaid e seção Qualidade. Correção em seguida: link direto para um país deixava o popup cortado no topo do mapa (o `flyTo` desfazia o ajuste do popup); depois do voo o popup aberto é reposicionado.
- Dependabot mensal em 2026-11-30: grupos minor+patch e major no npm, grupo único nas actions, `cooldown` de 7 dias (ADR 0008).
- Lighthouse no site publicado em 2026-12-06 (mediana de 3, `/`, `/paises/BRA` e `/sobre`): desktop dentro das notas mínimas (Performance 85 a 100, Acessibilidade, Boas práticas e SEO 100); celular só relatório, Performance 59 a 93 (`/paises/BRA` com TBT de 1,1 s), Boas práticas 96, Acessibilidade e SEO 100 (ADR 0008).
- Máquinas de estado em 2026-12-06 (branch `fix/state-machines`): `docs/state-machines.md` com as máquinas da api (A1 a A10) e do front (W1 a W13), invariantes, tabelas de transição e defeitos. Corrigidos com teste de regressão: ciclo de vida do run (refresh que falha deixa `running`, run fechado por outro processo nunca é reescrito, commit ambíguo mantém o checkpoint, #45), lock com keepalive e recusa do pooler, disjuntor só para rede/5xx (#46), memo do `dataVersion` nunca volta (#47), troca de métrica sem números velhos e refetch que falha mantém o cache (#48), chunk lazy que falha fica na própria área com retry (#49), histórico sem entradas repetidas, "Cores" desabilitado sem contornos e com retry, tema, busca e menu do celular (#50). Adiados na #51.
- Da troca de fonte (F9): o alias `Western Sahara` virou `ignored` em 2026-11-11 (nenhuma fonte traz dados dele; antes todo full fechava `partial` e os seguintes `failed`). Unidade mapeada sem linhas continua sendo erro e marca o download inteiro da JHU como payload inválido na `provider_call`.
- Ao terminar cada fase, atualize esta seção com a fase concluída e o que ficou pendente.

## Como trabalhar

- Converse e documente em pt-BR. Código, nomes de arquivos, tabelas e rotas em inglês.
- Uma fase por vez. Só avance quando o critério de saída da fase atual passar.
- Antes de dizer que terminou: `npm run lint`, `npm run typecheck` e `npm test` verdes.
- Não invente regra de negócio. Se algo não está aqui nem na especificação, pergunte.
- Mudanças pequenas, um commit por tarefa, Conventional Commits (`feat:`, `fix:`, `chore:`, `test:`, `docs:`).
- Branches curtas a partir de `main`: `feat/…`, `fix/…`, `chore/…`.
- Nunca rode a sincronização contra a fonte real sem eu pedir: ela gasta cota limitada.
- Nunca leia, imprima ou commite `.env`; mantenha `.env.example` atualizado com valores falsos.

## Arquitetura (não mudar sem perguntar)

- Monorepo com npm workspaces: `web/` (front) e `api/` (back). Um app nunca importa código do outro.
- `web`: React 19 + Vite + TypeScript, React Router, TanStack Query, shadcn/ui (Radix) + Tailwind CSS v4, React Leaflet 5 + Leaflet, Recharts.
- `api`: Node.js LTS + Express + TypeScript, zod, Prisma + PostgreSQL, pino, helmet, express-rate-limit.
- O `web` só fala com a `api`. A `api` só lê do banco e nunca chama a fonte externa. Só o job de sincronização chama a fonte.
- O job vive em `api/src/jobs/sync` e roda por CLI (`npm run sync -w api`) ou GitHub Actions — nunca dentro de função serverless. Em produção a api HTTP roda como função na Vercel (`api/api/index.ts`, ADR 0010).
- Fora do escopo: Next.js, Redis, filas, microsserviços, login de usuários, dados em tempo real.

Camadas da `api`:

- `routes` → rotas + schemas zod
- `controllers` → traduz HTTP ↔ serviço
- `services` → regras de negócio, sem HTTP nem SQL
- `repositories` → único lugar com SQL/Prisma
- `providers` → adaptadores da fonte de dados (interface `CovidProvider`)
- `jobs/sync` → ingestão com orçamento de chamadas e checkpoints

## Estrutura

```text
api/src/{config,routes,controllers,services,repositories,providers,jobs/sync,middlewares,lib}
api/src/app.ts          # monta o Express (testável sem subir porta)
api/src/server.ts       # sobe o HTTP
api/prisma/{schema.prisma,migrations,seed}
api/tests/{unit,integration,api,fixtures}
web/public/geo/countries-110m.geojson   # Natural Earth 1:110m
web/src/{app,config,pages,features/{map,stats,charts,ranking,search},shared/{api,ui,format,url,period},test}
web/src/{components/ui,hooks,lib}       # gerados pelo CLI do shadcn (ADR 0007)
web/tests/e2e
docs/{adr,openapi.yaml}
scripts/
.github/workflows/{ci.yml,sync.yml}
docker-compose.yml      # PostgreSQL local
.nvmrc  .editorconfig  package.json (workspaces ["api","web"])
```

## Comandos (criar na Fase 0 com estes nomes)

```bash
nvm use                                   # versão fixada em .nvmrc
docker compose up -d                      # PostgreSQL
npm install
npm run dev -w api                        # http://localhost:3333
npm run dev -w web                        # http://localhost:5173
npm run lint && npm run typecheck && npm test
npm run test:e2e -w web
npm run check:bundle -w web               # depois do build: o bundle não pode ter host nem chave da fonte
npm run lighthouse -w web                 # build com API mockada + Lighthouse CI (notas mínimas do ADR 0008)
npm run lighthouse:mobile -w web          # relatório do Lighthouse em perfil de celular (só relatório, sem nota mínima)
npm run api:types -w web                  # gera os tipos do front a partir de docs/openapi.yaml
npm run db:migrate -w api
npm run db:seed -w api
npm run db:roles -w api                   # cria/atualiza o usuário leitor (já roda no db:migrate)
npm run db:check -w api                   # confere a collation pt-BR-x-icu e a versão do Postgres (roda no db.yml)
npm run test:integration -w api           # recria o banco mapp_test e roda os testes com Postgres
npm run sync -w api -- --mode=snapshot    # 2 chamadas: só a data de referência
npm run sync -w api -- --mode=full        # série histórica, retomável (JHU: 2 downloads; API Ninjas: ~404 chamadas, para no orçamento e continua)
```

## Dados e fonte externa

- Métricas: `cases` e `deaths`, cada uma com `total` (acumulado) e `new` (do dia). Granularidade: país.
- Fonte decidida: CSV da JHU CSSE (D-01 revista em 2026-11-07, ADR 0009; antes API Ninjas, ADR 0002, que continua implementada). Implemente pela interface `CovidProvider` e selecione por `DATA_PROVIDER` (`jhu_csv` padrão | `api_ninjas` | `apify`, este não implementado).
- JHU CSSE: `time_series_covid19_{confirmed,deaths}_global.csv` em `raw.githubusercontent.com/CSSEGISandData/COVID-19`, sem chave. Totais acumulados por dia; `new` = diferença entre dias seguidos (no primeiro dia, o próprio total). Um download por métrica e por run.
- API Ninjas: `GET https://api.api-ninjas.com/v1/covid19`, header `X-Api-Key`. `country=` devolve a série; `date=YYYY-MM-DD` devolve um dia de todos os países; `type=cases|deaths`. Plano gratuito: 3.000 chamadas/mês, 100/hora, exige atribuição e **não permite cache nem armazenamento**.
- Série da API Ninjas: de 2020-01-22 a 2023-03-09 (D-02, confirmada com chamada real em 2026-10-19). Oito países vêm divididos em regiões (Austrália, Canadá, China, Dinamarca, França, Países Baixos, Nova Zelândia e Reino Unido).
- Apify (agregador COVID): só 45 países, parado em 21/11/2022, mistura `null`, `"NA"` e `0`. Só como fonte secundária.
- JHU CSSE (CSV no GitHub): licença CC BY 4.0, coleta encerrada em 10/03/2023, repositório arquivado. Permite armazenar com atribuição.
- Orçamento do job: no máximo 90 chamadas/hora e o limite mensal, contados na tabela `provider_call`.
- Timeout de 10 s; até 3 tentativas com backoff em 429/5xx; 401/403 encerra a execução: `failed` se nada foi gravado, `partial` se já gravou (ADR 0004). Três unidades seguidas com falha de rede/5xx param o run; `Retry-After` acima de 60 s para na hora.
- Valide toda resposta da fonte com zod antes de gravar. Formato inesperado = checkpoint `error`, nada gravado.
- Testes e CI usam só fixtures gravadas em `api/tests/fixtures`. Zero chamadas reais.
- O produto é um dashboard histórico: sempre mostre a data de referência e a fonte.

## Regras de negócio

- RN-01 Global = soma dos países na mesma data, calculada no banco (view `global_daily_stat`).
- RN-02 País dividido em regiões na fonte → somar as regiões por data.
- RN-04 Participação % = país ÷ global na mesma data × 100, 1 casa decimal; global 0 ou ausente → `null` (UI mostra "—").
- RN-05 Ranking por valor absoluto na data de referência; empate → ordem alfabética.
- RN-06 Data de referência = última data com dados para todos os países presentes na fonte (países da base que a fonte nunca traz, como o Saara Ocidental, não contam); sempre exibida junto dos números. Cálculo: N de cada métrica = maior número de países numa data da view; a data de referência é a última em que as duas métricas atingem o próprio N. Data completa = as duas métricas atingem o próprio N; a cobertura vai da primeira à última data completa, e `?date=` só aceita datas completas e as séries só trazem datas completas.
- RN-07 `new` negativo (correção da fonte) é gravado como veio; o gráfico de novos usa média móvel de 7 dias e nunca desenha valor negativo.
- RN-08 Entidades não geográficas (navios etc.) não viram marcador, mas entram no global e são listadas em `/sobre`.
- RN-09 Upsert idempotente pela chave (país, métrica, data, fonte). Rodar duas vezes não duplica.
- RN-10 Fonte, licença e atribuição dos tiles visíveis em todas as rotas.
- RN-11 Semana/mês: `new` = soma do período; `total` = último valor do período.

## Banco (PostgreSQL)

- Tabelas: `data_source`; `country` (PK ISO3, `kind` = `country` | `non_geographic`, `lat`/`lng`); `country_alias` (nome da fonte → ISO3, status `mapped` | `pending` | `ignored`); `daily_stat` (PK `country_code + metric + stat_date + source_id`, `total` ≥ 0, `new_value` pode ser negativo); `sync_run` (no máximo 1 `running`, via índice único parcial); `sync_checkpoint`; `provider_call`.
- View materializada `global_daily_stat`, atualizada com `REFRESH MATERIALIZED VIEW CONCURRENTLY` ao fim de cada sync. O `id` do último `sync_run` com status `success` ou `partial` é o `dataVersion` (todo run que grava dados muda o ETag, inclusive um órfão recuperado que gravou; um full sem unidades restantes não cria run).
- View e índice parcial entram como SQL bruto na migração do Prisma.
- Dois usuários de banco: a api HTTP só lê (`DATABASE_URL`); o job escreve (`DATABASE_URL_SYNC`).
- Nome da fonte sem mapeamento → grava `pending`, pula o país e fecha o sync como `partial`.

## API REST

Saúde (fora do prefixo): `GET /health` · `GET /ready` (503 sem dados carregados).

Prefixo `/api/v1`:

- `GET /meta` → fonte, licença, cobertura, `referenceDate`, `lastSync`, `dataVersion`
- `GET /global?date=`
- `GET /global/timeseries?metric=&from=&to=&granularity=day|week|month`
- `GET /countries?metric=&date=` → lista para o mapa (só `kind = country`)
- `GET /countries/:code?date=` → detalhe + `comparison` (participação % e posição)
- `GET /countries/:code/timeseries?metric=&from=&to=&granularity=`
- `GET /rankings?metric=&limit=1..50&date=`

Documentação: `GET /api/docs` (OpenAPI gerado dos schemas zod).

Convenções:

- JSON em camelCase; datas `YYYY-MM-DD`; timestamps ISO 8601 em UTC.
- `Cache-Control: public, max-age=3600` + `ETag` com `dataVersion` (304 quando igual, antes de validar a query); `/meta` usa `dataVersion` + id do último run e, sem dados, responde 200 com `no-store` e sem ETag; erros, `/health` e `/ready` com `no-store`.
- Rate limit de 120 req/min por IP.
- Erro sempre no formato `{ "error": { "code", "message", "details", "requestId" } }`. Códigos: `VALIDATION_ERROR` 400, `COUNTRY_NOT_FOUND` 404, `NOT_FOUND` 404 (rota inexistente), `RATE_LIMITED` 429, `DATA_NOT_READY` 503, `INTERNAL_ERROR` 500 (sem stack trace na resposta).
- `:code` = ISO3 (`^[A-Za-z]{3}$`, normalizado para maiúsculas).

## Frontend

- Rotas: `/`, `/paises/:code`, `/sobre`, `*` (404). Métrica, período e vista do mapa ficam na URL.
- Layout: casco do `dashboard-01` (sidebar e cabeçalho com busca, métrica e período); mapa no topo; 3 cards (Geral, Por país, Por tempo); 2 gráficos de linha embaixo; ranking Top 10. No celular, tudo empilhado e a sidebar vira menu.
- Mapa: um `CircleMarker` por país, raio ∝ √total da métrica ativa; tooltip no hover/foco; popup e seleção no clique; legenda de tamanhos. Na vista Cores, polígonos pintados por faixa e marcadores como pontos fixos.
- Clicar ou buscar um país → navega para `/paises/:code` e atualiza card e gráficos.
- Card Por país: total, participação % no global e posição no ranking.
- Gráficos: crescimento acumulado (país × mundo, escala linear/log) e novos por dia com média de 7 dias.
- Todo componente tem loading (skeleton), vazio e erro local com "Tentar de novo"; um erro não derruba os outros.
- Faixa fixa "Dados históricos até DD/MM/AAAA · Fonte: …", lida de `/meta`.
- Números e datas em pt-BR (`Intl.NumberFormat('pt-BR')`, `Intl.DateTimeFormat('pt-BR')`).
- Acessibilidade: marcadores focáveis por teclado, resumo textual em cada gráfico, contraste AA.

## Padrões de código

- TypeScript `strict`, ESLint + Prettier, sem `any`.
- Arquivos `kebab-case`; componentes `PascalCase`; hooks `useAlgo`; banco `snake_case`; variáveis de ambiente `UPPER_SNAKE`.
- zod valida query e body, respostas da fonte e as variáveis de ambiente (a api não sobe com env faltando).
- Erros via `AppError(code, httpStatus, message, details)` + um único middleware final.
- Logs em JSON (pino) com `requestId`; nunca logar chaves ou tokens.
- Tipos do front gerados a partir de `docs/openapi.yaml`.
- Cada decisão de arquitetura vira um ADR curto em `docs/adr/`.

## Testes (obrigatórios em cada fase)

- api: Vitest (unitários em `services/` e `jobs/sync`), integração com Postgres em Docker, Supertest em todo endpoint (sucesso, 400, 404, 503, 304).
- web: Vitest + Testing Library + MSW; E2E com Playwright; axe nas páginas.
- Casos que não podem faltar: soma de regiões; global = soma dos países; participação com global 0; ranking com empate; `new` negativo; agregação semanal; sync idempotente; retomada após interrupção; orçamento de chamadas respeitado; 429, 401 e JSON inválido da fonte; alias sem mapeamento; banco vazio → 503; clique no Brasil → `/paises/BRA`; `/paises/XYZ` → aviso e visão mundial; bundle do `web` sem a chave nem o host da fonte.

## Variáveis de ambiente

- api: `DATABASE_URL`, `DATABASE_URL_SYNC`, `DATA_PROVIDER=jhu_csv`, `API_NINJAS_KEY` (só com `api_ninjas`), `SYNC_CALLS_PER_HOUR=90`, `SYNC_CALLS_PER_MONTH=3000`, `WEB_ORIGIN`, `PORT=3333`, `LOG_LEVEL`, `TRUST_PROXY=0` (na Vercel, 1)
- web: `VITE_API_URL`, `VITE_TILES_URL`, `VITE_TILES_ATTRIBUTION`

## Decisões

Adotadas (mudo se pedir):

- Express + Vite separados, não Next.js · PostgreSQL · React Leaflet com tiles configuráveis (em produção, OpenStreetMap padrão) · Recharts · TypeScript
- Marcadores por padrão e vista coroplética opcional em `?view=choropleth`, por total absoluto em faixas logarítmicas (ADR 0006) · só pt-BR · só nível país · sync por CLI + workflow, sem endpoints admin
- D-01 fonte de dados: CSV da JHU CSSE (ADR 0009, substitui a ADR 0002) · dois usuários de banco, o do sync é dono do schema (ADR 0003) · D-02 a série termina em 2023-03-09 · job de sync: lock advisory, status, orçamento no mês UTC e aliases versionados (ADR 0004) · `dataVersion` conta runs `success` e `partial` · API: camadas com serviços injetados e OpenAPI gerado dos schemas zod (ADR 0005) · Front: dados, tipos e mapa (ADR 0006) · polígonos de territórios sem país na base herdam o soberano (GRL→DNK, PRI→USA, FLK→GBR, NCL→FRA, ATF→FRA, SOL→SOM, CYN→CYP); TKM sem link · D-03 card Por tempo: novos no período (7, 30 ou 90 dias ou tudo, padrão 30, terminando na data de referência) · Front: shadcn/ui + Tailwind v4 a partir do dashboard-01, tema claro e escuro: segue o sistema, botão alterna (ADR 0007) · D-04 segundo gráfico: novos por dia com média de 7 dias · D-06 gráficos ao mapa: o clique seleciona o país e abre um popup com minigráfico · marcadores na ordem de Tab por tamanho, igual ao desenho; a busca dá acesso por nome (F8a) · portões de qualidade no CI (ADR 0008) · a soma do card Por tempo cobre só as datas completas (RN-06) · o `chart.tsx` gerado mantém o override do ESLint e os `--chart-2`/`--chart-5` do tema escuro foram clareados (ADR 0007) · Esc no popup fecha só o popup; o país continua selecionado · gráficos mantêm o resultado anterior esmaecido só na troca de período (país ou métrica mostram o skeleton) · D-12 hospedagem: Neon + Vercel, api como função, São Paulo, subdomínios `*.vercel.app` (ADR 0010) · rate limit em memória, aproximado por instância · rodapé com a fonte JHU fixa até o `/meta` chegar (RN-10) · D-07 "mais afetados" por número absoluto (RN-05), sem dados de população (decidida em 2026-11-13)

Em aberto — pergunte antes de implementar o que depende delas:

- Nenhuma no momento.

## Roteiro

| Fase | Entrega | Critério de saída |
| --- | --- | --- |
| F0 Fundação | Monorepo, scaffolds `api` e `web`, ESLint/Prettier, `docker-compose.yml`, CI | `npm run dev` sobe os dois; `/health` 200; CI verde |
| F1 Banco | Schema, view, índice parcial, GeoJSON, seed de países, fontes e aliases | `db:migrate` + `db:seed` do zero criam ~200 países com coordenadas |
| F2 Snapshot | Adaptador da fonte, fixtures, soma de regiões, modo snapshot | 2 chamadas carregam a data de referência |
| F3 API N1 | Middlewares, `/meta`, `/global`, `/countries`, `/countries/:code`, OpenAPI, `/ready` | Testes de API verdes |
| F4 Front N1 | Mapa, marcadores, clique, busca, rotas, cards Geral e Por país, `/sobre`, 404 | E2E: abrir mapa, clicar país, link direto |
| F5 Carga histórica | Orçamento, checkpoints, retomada, upsert, refresh, CLI, workflow `sync.yml` | Sync completo termina `success` |
| F6 Nível 2 | `/rankings`, cache + ETag, participação %, ranking, card Por tempo | E2E de comparação e ranking |
| F7 Nível 3 | Endpoints de série, 2 gráficos, minigráfico no popup | E2E do histórico |
| F8 Qualidade | E2E no CI, axe, Lighthouse, teste de bundle, Dependabot | Metas verdes no CI |
| F9 Deploy | Banco, api e web publicados, README, ADRs | URL pública funcionando |
