---
phase: 08-vis-o-do-casal-e-multiusu-rio
plan: 07
subsystem: cliente
tags: [modo-sozinho, interface, area-context, nav, porquinho, relatorios, guarda-estatica]
status: complete

requires:
  - phase: 08-vis-o-do-casal-e-multiusu-rio
    provides: "HouseholdContext com isSolo (08-06); household.service (08-04); CouplePage e hooks do Casal somado (08-01)"
provides:
  - area travada em ele e Porquinho no modo sozinho, sem somente leitura
  - dock sem Casal e menu de perfil sem o parceiro no modo sozinho
  - /casal volta ao inicio antes de qualquer consulta de dados do par
  - Porquinho e Relatorios sem escolha ou comparacao de pessoas; Aparencia com uma aba de pessoa
  - guarda de varredura de arquivos que assumem duas pessoas
affects: [08-10, 08-14]

plan_head_before: b649c75406db8836300e2e7ecfff444ab771ee29
commits: 6
actuals:
  tokens: 14000
  tasks: 3
  commits: 3

tech-stack:
  added: []
  patterns:
    - "Condicional por isSolo sobre um perfil que ja existe; casal e legado seguem identicos"
    - "Wrapper exportado que decide (Navigate) antes do componente interno que roda os hooks de dados"
    - "Varredura de src com lista revisada e comentada: arquivo novo que cita ela ou area2 precisa tratar isSolo"

key-files:
  created:
    - test/static/phase8-solo.test.js
  modified:
    - src/contexts/AreaContext.tsx
    - src/components/layout/NavRail.tsx
    - src/components/layout/ProfileSwitcher.tsx
    - src/pages/CouplePage.tsx
    - src/components/savings/SavingsForm.tsx
    - src/components/savings/SavingsHistory.tsx
    - src/pages/ReportsPage.tsx
    - src/components/settings/AppearanceCard.tsx

key-decisions:
  - "CouplePage espera o perfil do grupo: com status loading mostra esqueleto e com erro mostra aviso com nova tentativa; so renderiza CoupleContent (que consulta o par) com o perfil pronto e fora do modo sozinho. Assim uma conta sozinha nunca dispara consulta do par enquanto o perfil carrega (T-08-33)"
  - "A aba Comparacao dos Relatorios sai da lista de abas no modo sozinho (ReportTabs recebeu a lista por prop) em vez de so esconder o grafico"
  - "Modo sozinho em SavingsForm: person derivado (isSolo ? ele : escolha), sem alterar o estado do casal"
  - "AccountsCard e CycleIncomeCard conferidos e nao alterados: ambos usam o nome da pessoa vista, e no modo sozinho viewPerson e o claim sao sempre ele (members.ele e o criador do grupo)"

requirements-completed: []

coverage:
  - id: D1
    description: "Modo sozinho: area travada em ele e Porquinho, sem somente leitura, dock sem Casal, menu sem parceiro, /casal volta ao inicio antes dos hooks do par"
    requirement: MULTI-01
    verification:
      - kind: static
        ref: "test/static/phase8-solo.test.js (AreaContext, NavRail, ProfileSwitcher, CouplePage)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Porquinho (formulario e historico), Relatorios e Aparencia falam de uma pessoa so no modo sozinho"
    requirement: MULTI-01
    verification:
      - kind: static
        ref: "test/static/phase8-solo.test.js (SavingsForm, SavingsHistory, ReportsPage, AppearanceCard)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Varredura impede arquivo novo de assumir dois perfis sem tratar o modo sozinho; casal inalterado"
    requirement: MULTI-01
    verification:
      - kind: static
        ref: "phase8-solo (varredura) e npm run test:static inteiro: 846 testes, 844 passam, 0 falham"
        status: pass
    human_judgment: true
---

# Phase 8 Plan 07: modo sozinho na interface Summary

Interface do modo sozinho (D-05): a pessoa e sempre o slot ele, sem seletor Ele/Ela, sem aba Casal, sem comparacao entre pessoas e sem escolha de pessoa no Porquinho, com uma guarda estatica de varredura contra arquivos que assumam dois perfis.

## O que foi feito

1. **Tracer (91a80c10):** `AreaContext` le `isSolo` de `useHousehold()`; no modo sozinho `setCurrentArea` ignora qualquer area que nao seja `ele` ou `porquinho`, a sincronizacao com o claim usa `ele`, e `readOnly` e falso. `NavRail` filtra o destino Casal, `ProfileSwitcher` mostra so o proprio perfil e Sair. `CouplePage` virou wrapper (redireciona com `Navigate` no modo sozinho) mais `CoupleContent`, o unico que chama `useCoupleBudget` e `useCoupleData`.
2. **Porquinho e Relatorios (373b1279):** formulario sem o seletor Responsavel (grava `ele`), historico sem o nome da pessoa por linha, Relatorios sem a aba Comparacao (e sem montar `ComparisonBarChart`).
3. **Aparencia e varredura (23da0ccb):** Aparencia mostra "Seu nome" e Porquinho (a validacao cobre so os campos exibidos; `area2` gravado nao e tocado). A varredura em `src` falha com o caminho de qualquer arquivo que cite `'ela'` ou `area2` em codigo sem estar na lista revisada e comentada nem usar `isSolo`/`useHousehold`; tambem falha se a lista revisada tiver sobra.

## Verificacao

- `node --test test/static/phase8-solo.test.js` (10 testes) passa; `phase3-1-couple`, `phase8-couple`, `phase3-1-dock`, `phase3-shell`, `phase3-1-savings` e `phase3-1-reports` passam sem edicao.
- `npm run test:static`: 846 testes, 844 passam, 0 falham (2 ignorados ja existentes).
- `npm run build` e `npm run lint` limpos.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Critical] CouplePage nao consulta o par enquanto o perfil carrega**
- **Found during:** Task 1
- **Issue:** `isSolo` e falso enquanto o `HouseholdContext` esta em `loading`; um wrapper que so testasse `isSolo` renderizaria o interno e dispararia a consulta do par para uma conta sozinha por um instante (T-08-33).
- **Fix:** o wrapper mostra esqueleto em `loading` e aviso com "Tentar de novo" em `error`; so renderiza `CoupleContent` com o perfil pronto.
- **Files modified:** src/pages/CouplePage.tsx, test/static/phase8-solo.test.js
- **Commit:** 91a80c10

**2. [Rule 3 - Blocking] ReportTabs recebeu a lista de abas por prop**
- **Found during:** Task 2
- **Issue:** esconder so o grafico deixaria a aba Comparacao vazia no modo sozinho.
- **Fix:** `ReportTabs` ganhou a prop `tabs`; o modo sozinho filtra `comparacao`. O texto `'Comparação'` segue na lista `TABS`, entao a guarda antiga passa sem edicao.
- **Commit:** 373b1279

## Observacoes

- `commits: 6` no frontmatter e a medicao bruta de `git rev-list` contra `plan_head_before`; inclui 3 commits de outros executores concorrentes (08-08, 08-11) na mesma arvore. Os commits deste plano sao 3 (91a80c10, 373b1279, 23da0ccb); `actuals.commits: 3`.
- `BankConnections.tsx` segue com a escolha de pessoa dona da conexao (`['ele','ela']`); esta na lista revisada com a nota "plano 08-10".
- MULTI-01 nao foi marcado como concluido: o plano entrega so a interface do modo sozinho, nao o requisito de ponta a ponta.

## Known Stubs

Nenhum.

## Threat Flags

Nenhum: sem novo endpoint, caminho de auth ou acesso a arquivo; so condicionais de interface.

## Self-Check: PASSED

- src/contexts/AreaContext.tsx, NavRail.tsx, ProfileSwitcher.tsx, CouplePage.tsx, SavingsForm.tsx, SavingsHistory.tsx, ReportsPage.tsx, AppearanceCard.tsx e test/static/phase8-solo.test.js existem.
- Commits 91a80c10, 373b1279 e 23da0ccb existem.
