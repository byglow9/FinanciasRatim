---
phase: 09-recebimento-em-duas-partes
plan: 01
subsystem: budget
tags: [shared-core, ciclo, renda, configuracoes, home, tdd]

requires:
  - phase: 03-limites-pode-gastar-e-central
    provides: ciclo do salário, personConfig, BudgetView e a tela "Salário e ciclo"
provides:
  - campo opcional secondPay em personConfig, preservado por todos os gravadores
  - setPaySchedule, incomePartsForCycle e secondPayDate em shared/core
  - twoPay e nextPay na BudgetView
  - interruptor "Recebo em duas vezes" e folha do 2º dia
  - linha "Até dia X" na Home
  - total novo volta ao meio a meio (D-09)
affects: [09-02, recebimento em duas partes, Configurações, Home]

actuals:
  tokens: 11865
  tasks: 3
  commits: 4
plan_head_before: 4478e3ee129a7d52f637aaa3f5e859c36a5bbf68
commits: 4

tech-stack:
  added: []
  patterns:
    - "Campo opcional em personConfig: ausente quando não se aplica, nunca null nem undefined"
    - "Folha com rascunho reiniciado por key, sem setState em useEffect"

key-files:
  created:
    - src/components/settings/PayDaysSheet.tsx
    - test/static/phase9-two-pay.test.js
  modified:
    - shared/core/limits.js
    - shared/core/cycle.js
    - shared/core/budget.js
    - src/types/index.ts
    - src/components/settings/CycleIncomeCard.tsx
    - src/pages/DashboardPage.tsx
    - shared/core/limits.test.js
    - shared/core/cycle.test.js
    - shared/core/budget.test.js

key-decisions:
  - "salaryDay continua sendo o 1º pagamento e expectedIncomeCents o total do mês; só a 2ª parte é gravada em secondPay"
  - "A linha da Home é o menor entre o disponível até o 2º pagamento e o Pode gastar do mês (D-08)"
  - "Ligar ou desligar a opção não chama bumpData: o ciclo e os totais não mudam"

requirements-completed: [D-01, D-02, D-03, D-04, D-05, D-06, D-07, D-08, D-09, D-10, D-12]

coverage:
  - id: D1
    description: "Ligar 'Recebo em duas vezes' e escolher o 2º dia grava o meio a meio e mostra 'Pode gastar no mês' e 'Até dia X' na Home; desligar volta ao que era"
    requirement: "D-01"
    verification:
      - kind: unit
        ref: "shared/core/budget.test.js#duas partes: ponta a ponta, do setter ao armazenamento e a view"
        status: pass
      - kind: unit
        ref: "test/static/phase9-two-pay.test.js"
        status: pass
      - kind: automated_ui
        ref: "fumaça em Chrome sem janela, modo MOCK, 360x640: ligar, salvar, Home, desligar"
        status: pass
    human_judgment: false
  - id: D2
    description: "'Até dia X' conta só o recebido, as contas e os gastos até o 2º pagamento, nunca acima do mês, e some a partir do 2º pagamento"
    requirement: "D-05"
    verification:
      - kind: unit
        ref: "shared/core/budget.test.js (casos nextPay, janela de gasto e parte do ciclo), em UTC e Asia/Tokyo"
        status: pass
    human_judgment: false
  - id: D3
    description: "Total novo volta ao meio a meio, o mesmo total mantém as partes e nenhum gravador apaga o 2º pagamento"
    requirement: "D-09"
    verification:
      - kind: unit
        ref: "shared/core/limits.test.js (casos D-09 e 'nenhum gravador apaga o 2o pagamento')"
        status: pass
    human_judgment: false
  - id: D4
    description: "Quem recebe uma vez vê os mesmos números e textos; documento antigo normaliza para as mesmas quatro chaves"
    requirement: "D-06"
    verification:
      - kind: unit
        ref: "shared/core/budget.test.js#duas partes nao mudam o ciclo nem nenhum outro numero da view"
        status: pass
      - kind: unit
        ref: "shared/core/limits.test.js#sem 2o pagamento a configuracao normalizada continua com as quatro chaves"
        status: pass
    human_judgment: false
  - id: D5
    description: "Aparência e toque do interruptor, da folha e da linha nos dois temas, no perfil do parceiro e no modo sozinho"
    verification: []
    human_judgment: true
    rationale: "A fumaça cobriu só o tema claro, o próprio perfil e 360x640; a conferência está prevista no 09-02"

duration: 9min
completed: 2026-12-01
status: complete
---

# Phase 9 Plan 01: Recebimento em duas partes, caminho inteiro Summary

**Opção "Recebo em duas vezes" com o 2º dia, total meio a meio e a linha "Até dia X" na Home, calculada só em `shared/core`, sem mudar o número do mês.**

## Performance

- **Duration:** 9 min
- **Started:** 2026-12-01T14:34:50Z
- **Completed:** 2026-12-01T14:44:00Z
- **Tasks:** 3 (a primeira é o portão de aprovação, sem código)
- **Files modified:** 11

## Aprovação do desenho (Task 1)

O orquestrador apresentou o desenho ao dono em 2026-12-01 e o dono escolheu **"Aprovado"**, sem mudanças, incluindo os três comportamentos:

1. A linha mostra sempre o pior dos dois números (o "até dia X" ou o do mês).
2. A linha some a partir do 2º pagamento.
3. Desligar o interruptor apaga o 2º dia e as partes, sem pedir confirmação.

O 09-02 segue o mesmo desenho e os mesmos textos.

## Accomplishments

- `secondPay` opcional em `personConfig` (`day`, `cents`, `overrides`), validado pelo normalizador e preservado por `setSalaryDay`, `setExpectedIncome` e `setCategoryLimit`.
- `setPaySchedule`, `incomePartsForCycle` e `secondPayDate`; `twoPay` e `nextPay` na BudgetView.
- Interruptor e folha "Dias de pagamento"; Home com "Pode gastar no mês" e "Até dia X você tem" ou "faltam", repetida na região viva.
- `setExpectedIncome` refaz a divisão como decidido em D-09.

## Task Commits

1. **Task 1: aprovação do desenho** - sem commit (nenhum arquivo muda)
2. **Task 2: tracer do interruptor à linha na Home**
   - `25d3efdd` (test)
   - `7bfd899e` (feat)
3. **Task 3: total novo ao meio a meio e casos de borda**
   - `2a7fc1b6` (test)
   - `787c9b8f` (feat)

## Verificação

- `npm run test:core:tz`: 1387/1387 em UTC e em Asia/Tokyo (base: 1350).
- `npm run test:static`: 892 passam, 2 pulados (já eram pulados antes), 0 falhas.
- `npm run test:server`: 636/636.
- `npm run build` e `npm run lint`: sem erro.
- Gate do tracer: `<verify>` repetido depois do commit, passou.
- Nenhum teste antigo foi alterado ou removido; a única linha trocada em arquivo de teste antigo é um `import` que ganhou um nome.
- Fumaça em Chrome sem janela, modo MOCK com dados fictícios (ligar, salvar, Home, desligar): passou, sem rolagem lateral a 360px.
- Não rodados neste plano: `test:rules` e `test:emu` (previstos na Task 3 do 09-02).

## Deviations from Plan

Nenhuma correção automática foi necessária. Ajustes de execução:

- Cada tarefa com `tdd="true"` gerou dois commits (RED e GREEN). No tracer, o RED foi medido com funções vazias temporárias, não commitadas, para a falha ser de asserção e não de import (`check tdd-red-evidence`: `RED_EVIDENCE_OK` nas duas tarefas).
- `shared/core/budget.js` estava nos arquivos da Task 3, mas não precisou mudar: os casos de borda da view já passavam.
- Além do pedido: legenda "Volte ao seu perfil para editar" sob o interruptor no perfil do parceiro, e um caso de teste para o mês negativo (escolha 1 do desenho).

**Total deviations:** 0 auto-fixed.

## Known Stubs

Nenhum.

## Issues Encountered

Nenhum.

## O que fica para o 09-02

- Com a opção ligada, trocar o 2º dia exige desligar e ligar de novo; a escolha do 1º e do 2º dia na folha (tela C do desenho) vem no 09-02.
- A linha do dia ainda diz "Dia em que recebo o salário" com a ajuda antiga, e o índice de Configurações mostra um dia só.
- As linhas das duas partes e a prévia na folha da renda (telas B, D e E) também são do 09-02.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Pronto para o 09-02. Nada foi enviado (sem push) nem publicado, e nenhum acesso à produção foi feito. Não publicar antes do 09-02: aparelhos com versão antiga regravam o nó da pessoa e apagam o 2º pagamento.

## Self-Check: PASSED
