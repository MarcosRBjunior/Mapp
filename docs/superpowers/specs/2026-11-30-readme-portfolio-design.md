# README para o portfólio — design

Data: 2026-11-30 · O usuário escolheu o polimento do README como próxima etapa, sem emoji.

## Decisões

- Imagens em `docs/images/`, capturadas do site publicado (dados reais da JHU) por um script do Playwright fora do repositório:
  - `dashboard-light.png` e `dashboard-dark.png` (desktop 1440 × 900, página do Brasil);
  - `choropleth.png` (vista Cores, visão mundial);
  - `mobile.png` (390 × 844);
  - `demo.gif` (clique num marcador, popup com minigráfico, troca para Cores), gerado com ffmpeg a partir do vídeo do Playwright, até ~3 MB.
- README: imagem de abertura logo depois dos links; funcionalidades atualizadas (tema escuro, vista Cores, popup com minigráfico); diagrama da arquitetura em Mermaid (o GitHub renderiza); seção "Qualidade" com os portões do CI (lint, typecheck, unitários, integração, E2E, axe nos dois temas, Lighthouse, teste de bundle).
- Sem emoji, sem badges com ícones. Texto em pt-BR.

## Fora do escopo

Mudança de código, vídeo longo, tradução do README.
