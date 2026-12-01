# Mapp

Dashboard histórico de COVID-19: mapa-múndi clicável, cards de estatística, gráficos e ranking, alimentados por uma API REST própria. Projeto 08 do Portfólio Boost Program.

Links públicos:

- Site: https://mapp-covid.vercel.app
- API: https://mapp-covid-api.vercel.app (documentação em [`/api/docs`](https://mapp-covid-api.vercel.app/api/docs))

![Página do Brasil no tema claro: mapa com marcadores, popup com minigráfico e cards](docs/images/dashboard-light.png)

## Funcionalidades

- Mapa-múndi com um marcador por país (raio proporcional à raiz do total), acessível por teclado. Clique ou busca abrem o país, com popup e minigráfico da série inteira.
- Vista "Cores" (mapa coroplético): países pintados pelo total em 5 faixas logarítmicas, com "Sem dados" em cinza.
- Cards Geral, Por país (total, participação no global e posição no ranking) e Por tempo (novos no período).
- Gráficos de crescimento acumulado (país × mundo, escala linear ou log) e de novos por dia com média de 7 dias, cada um com resumo em texto.
- Ranking Top 10. Métrica (casos ou mortes), período (7, 30, 90 dias ou tudo) e vista do mapa ficam na URL, então todo estado pode ser compartilhado por link.
- Tema claro e escuro: segue o sistema, e um botão no cabeçalho alterna e guarda a escolha.
- Layout responsivo: no celular tudo empila e a barra lateral vira menu.
- Página Sobre com fonte, licenças e entidades não geográficas.

![Demonstração: hover num marcador, clique no Brasil, troca para a vista Cores e para o tema escuro](docs/images/demo.gif)

<p>
  <img src="docs/images/choropleth.png" width="68%" alt="Vista Cores: mapa coroplético com a legenda de faixas" />
  <img src="docs/images/mobile.png" width="28%" alt="Vista Cores no celular" />
</p>

<details>
<summary>Página inteira no tema escuro</summary>

![Página do Brasil no tema escuro, com gráficos e ranking](docs/images/dashboard-dark.png)

</details>

## Stack e arquitetura

```mermaid
flowchart LR
  JHU[(CSV da JHU CSSE)] -->|download| Sync[Job de sync<br/>GitHub Actions ou CLI]
  Sync -->|escreve| DB[(PostgreSQL<br/>Neon)]
  DB -->|só leitura| API[api REST<br/>Express na Vercel]
  API -->|JSON + ETag| Web[web<br/>React na Vercel]
  OSM[Tiles OpenStreetMap] --> Web
```

- Monorepo com npm workspaces: `api/` e `web/`. Um app nunca importa código do outro.
- `api`: Node.js 24, Express 5, TypeScript, zod, Prisma 7 + PostgreSQL 18, pino. Camadas `routes → controllers → services → repositories`; OpenAPI gerado dos schemas zod (`/api/docs`).
- `web`: React 19, Vite, React Router, TanStack Query, shadcn/ui + Tailwind CSS v4, React Leaflet, Recharts. Tipos do front gerados do `docs/openapi.yaml`.
- A api só lê do banco, com um usuário de leitura. Só o job de sincronização (`api/src/jobs/sync`, por CLI ou GitHub Actions) baixa os dados da fonte, com orçamento de chamadas, checkpoints e retomada.
- Cache HTTP por versão dos dados: `ETag` muda a cada sync que grava, e o 304 sai antes de validar a query.
- Produção: banco no Neon, api como função na Vercel, front estático na Vercel, tudo em São Paulo.
- Decisões em [`docs/adr/`](docs/adr/).

## Qualidade

Cada PR passa por estes portões no CI (ADR 0008):

- ESLint, Prettier e `tsc` em modo `strict`, sem `any`.
- Testes unitários e de componente com Vitest, Testing Library e MSW (cerca de 590 entre api e web).
- Testes de integração da api com PostgreSQL no Docker e Supertest em todos os endpoints (sucesso, 400, 404, 503, 304).
- E2E com Playwright contra o build de produção, com a API mockada e falha se a página tentar falar com qualquer outro host.
- axe com as regras WCAG 2.1 A/AA em todas as páginas, nos dois temas e nas duas vistas do mapa.
- Lighthouse com notas mínimas: Acessibilidade 100, Boas práticas e SEO 90, Performance 80.
- Teste de bundle: o build do front não pode conter host nem chave da fonte, nem variáveis de ambiente fora da lista permitida.
- Dependabot mensal em grupos, com espera de 7 dias por versão nova, e actions fixadas por SHA.

## Rodar local

Pré-requisitos: nvm, Docker.

```bash
nvm use                                  # Node da .nvmrc
docker compose up -d                     # PostgreSQL 18 na porta 5435
npm install
cp api/.env.example api/.env             # valores do banco local
cp web/.env.example web/.env
npm run db:migrate -w api                # migrações + usuário leitor
npm run db:seed -w api                   # países, fontes e aliases
npm run sync -w api -- --mode=full       # série histórica da JHU (2 downloads)
npm run dev                              # api em :3333, web em :5173
```

## Testes

```bash
npm run lint && npm run typecheck && npm test
npm run test:integration -w api          # Postgres no Docker, banco mapp_test
npm run test:e2e -w web                  # Playwright contra o build, API mockada
npm run build -w web && npm run check:bundle -w web
npm run lighthouse -w web                # notas mínimas do ADR 0008
```

Testes e CI usam só fixtures: nenhuma chamada real à fonte.

## Deploy

1. **Neon**: projeto em `aws-sa-east-1` (Postgres 18), usuário dono `mapp` e banco `mapp`.
2. **GitHub**: environment `production` com os secrets:
   - `DATABASE_URL`: usuário `mapp_api` (leitor) pelo host com pooler (`-pooler`). A senha é escolhida por você; o `db:roles` cria o usuário.
   - `DATABASE_URL_SYNC`: usuário `mapp` pelo host direto (o lock do sync precisa de sessão).
3. **Workflow `Database`** (`db.yml`, manual): confere a collation `pt-BR-x-icu` e a versão, aplica as migrações, cria o leitor e roda o seed.
4. **Workflow `Sync`** (`sync.yml`, manual) com `mode=full`: carrega a série da JHU.
5. **Vercel, projeto da api** (Root Directory `api`): `DATABASE_URL`, `DATA_PROVIDER=jhu_csv`, `WEB_ORIGIN=https://<front>.vercel.app`, `TRUST_PROXY=1`, `NODE_ENV=production`, `LOG_LEVEL=info`, `SCARF_ANALYTICS=false`.
6. **Vercel, projeto do front** (Root Directory `web`): `VITE_API_URL=https://<api>.vercel.app`, `VITE_TILES_URL`, `VITE_TILES_ATTRIBUTION` (valores do `web/.env.example`), `SCARF_ANALYTICS=false`.

Com a integração Git da Vercel, o `main` vai para produção e cada PR gera preview. Cada projeto só faz build quando a pasta dele ou o `package-lock.json` mudam.

## Dados e atribuição

- Casos e mortes: [COVID-19 Data Repository by the Center for Systems Science and Engineering (CSSE) at Johns Hopkins University](https://github.com/CSSEGISandData/COVID-19), licença CC BY 4.0. Série de 22/01/2020 a 09/03/2023 (a coleta foi encerrada).
- Contornos dos países: Natural Earth (domínio público).
- Tiles: © OpenStreetMap contributors (servidor padrão do OpenStreetMap, sem chave). Os tiles gratuitos da CARTO passaram a exigir chave em 2026-11.

## Limitações

- O rate limit (120 requisições por minuto por IP) conta por instância da função, então é aproximado.
- Os previews de PR do front não falam com a api de produção (o CORS aceita só a origem de produção).
- Com `DATA_PROVIDER=api_ninjas`, um run que começa com o orçamento de chamadas esgotado sai com código 1 sem gravar nada; o próximo continua de onde parou.
- O `postinstall` da api roda `prisma generate`, que é devDependency: a Vercel e o `npm ci` instalam as devDependencies, mas `npm ci --omit=dev` quebra a instalação.
