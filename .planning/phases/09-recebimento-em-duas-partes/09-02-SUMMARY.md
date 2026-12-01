---
phase: 09-recebimento-em-duas-partes
plan: 02
subsystem: budget
tags: [shared-core, ciclo, renda, configuracoes, tdd]

requires:
  - phase: 09-recebimento-em-duas-partes
    provides: campo secondPay, setPaySchedule, incomePartsForCycle e a linha "Até dia X" (plano 09-01)
provides:
  - setPayPart e troca dos dois dias levando o valor junto
  - linhas das duas partes, folha "Quanto entra no dia X" e prévia na folha da renda
  - folha "Dias de pagamento" com escolha do 1º e do 2º dia e confirmação
  - resumo "Dias X e Y" no índice de Configurações
  - guardas estáticas da fase
affects: [recebimento em duas partes, Configurações, falas do OINC (pendência)]

actuals:
  tokens: 8908
  tasks: 3
  commits: 5
plan_head_before: 7000b02b2114a3a45e2dfe1ecc1de7c67c4833e8
commits: 5

tech-stack:
  added: []
  patterns:
    - "Prévia na interface: aplicar o setter do núcleo sobre o snapshot e ler o resultado, sem conta em src/"

key-files:
  created: []
  modified:
    - shared/core/limits.js
    - shared/core/limits.test.js
    - src/components/settings/CycleIncomeCard.tsx
    - src/components/settings/PayDaysSheet.tsx
    - src/hooks/useSettingsSummary.ts
    - test/static/phase9-two-pay.test.js

key-decisions:
  - "A parte ajustada grava sempre a 2ª; a 1ª continua sendo o total menos ela"
  - "Trocar os dois dias leva o valor junto; ciclo sem parte própria só ganha uma quando o total ímpar mudaria o centavo de dia"
  - "Mudar só o 2º dia não regrava avisos nem chama bumpData: o ciclo não muda"

requirements-completed: [D-01, D-02, D-03, D-06, D-09, D-10, D-11, D-12]

coverage:
  - id: D1
    description: "Ajustar uma parte compensa na outra e mantém o total, em todos os ciclos ou só neste, com prévia antes de salvar"
    requirement: "D-02"
    verification:
      - kind: unit
        ref: "shared/core/limits.test.js (casos setPayPart)"
        status: pass
      - kind: unit
        ref: "test/static/phase9-two-pay.test.js"
        status: pass
      - kind: automated_ui
        ref: "Chrome sem janela, modo MOCK, 360x640, claro e escuro: ajustar, ver prévia, salvar, recarregar, valor acima do total"
        status: pass
    human_judgment: false
  - id: D2
    description: "Escolher o 1º e o 2º dia (inclusive 20 e 5), com confirmação ao mudar o 1º; a troca mantém o valor de cada dia"
    requirement: "D-10"
    verification:
      - kind: unit
        ref: "shared/core/limits.test.js (casos de troca dos dias)"
        status: pass
      - kind: unit
        ref: "test/static/phase9-two-pay.test.js (ordem gravar, rekey, bumpData)"
        status: pass
      - kind: automated_ui
        ref: "mesma fumaça: dias iguais, manter dia atual, mudar dia, valores trocados no armazenamento"
        status: pass
    human_judgment: false
  - id: D3
    description: "Índice mostra 'Dias X e Y'; desligado, cartão e Home voltam aos textos de quem recebe uma vez"
    requirement: "D-06"
    verification:
      - kind: unit
        ref: "test/static/phase9-two-pay.test.js"
        status: pass
      - kind: automated_ui
        ref: "mesma fumaça: índice, desligar e Home"
        status: pass
    human_judgment: false
  - id: D4
    description: "IA, falas do OINC, Casal e servidor não leem o segundo pagamento"
    requirement: "D-11"
    verification:
      - kind: unit
        ref: "test/static/phase9-two-pay.test.js#D-11 e D-12"
        status: pass
    human_judgment: false
  - id: D5
    description: "Aparência, toque e leitura num celular de verdade, nos dois temas"
    verification: []
    human_judgment: true
    rationale: "A conferência foi em navegador sem janela; toque e leitura em aparelho real são do dono"

duration: 12min
completed: 2026-12-01
status: complete
---

# Phase 9 Plan 02: Partes e dias de pagamento Summary

**Cada parte do salário pode ser ajustada com o total fixo, a pessoa escolhe qual é o 1º pagamento e a fase fica travada por teste. Nada foi publicado.**

## Performance

- **Duration:** 12 min
- **Started:** 2026-12-01T14:45:46Z
- **Completed:** 2026-12-01T14:57:52Z
- **Tasks:** 3
- **Files modified:** 6

## Accomplishments

- `setPayPart` no núcleo: a outra parte compensa, o total não muda, na base ou só no ciclo.
- Linhas "1º pagamento" e "2º pagamento", folha "Quanto entra no dia X" e prévia também na folha da renda.
- Folha "Dias de pagamento" com os dois dias; mudar o 1º pede confirmação, grava, regrava os avisos de limite e só então recarrega.
- Índice com "Dias X e Y".
- Guardas: somente leitura no perfil do parceiro, partes só por `incomePartsForCycle`, e IA, OINC, Casal e servidor sem o 2º pagamento.

## Task Commits

1. **Task 1: ajustar uma parte** - `4d27021b` (test), `b9f72560` (feat)
2. **Task 2: escolher os dois dias** - `766ec33d` (test), `c158eec9` (feat)
3. **Task 3: guardas e suíte completa** - `01413d82` (test)

## Verificação

- `npm run test:core:tz`: 1396/1396 em UTC e em Asia/Tokyo.
- `npm run test:static`: 901 passam, 2 pulados, 0 falhas.
- `npm run test:server`: 636/636.
- `npm run test:rules`: 19/19. `npm run test:emu`: 254/254 (projeto demo, sem produção).
- `npm run lint` e `npm run build`: sem erro.
- RED medido com `check tdd-red-evidence` nas duas tarefas `tdd` (`RED_EVIDENCE_OK`).
- Guardas conferidas por quebra proposital (e restaurada): `secondPay` em IA, OINC, Casal ou servidor, ordem do `bumpData` invertida e resumo do índice removido fazem o teste falhar.
- Fumaça em Chrome sem janela, modo MOCK com dados fictícios, 360x640: claro, escuro, perfil do parceiro (tudo desabilitado) e modo sozinho. Sem rolagem lateral e sem erro no console.

## Para o dono

- **Nada foi publicado** (sem push, sem deploy, sem acesso à produção).
- A publicação é sua e respeita o portão **08-14, ainda aberto**: push em `main` implanta o servidor e leva junto a Fase 8.
- Esta função só precisa da **hospedagem**.
- Depois de publicar, **abra o app em todos os aparelhos antes de configurar**: uma versão antiga que salve renda, dia ou limite apaga o 2º pagamento.
- **Pendência (D-11):** as falas do OINC com "pro salário" ou "até o salário" contam até o 1º pagamento e ficam imprecisas para quem recebe em duas vezes.

### O que conferir no celular

Rodar `. ./scripts/dev-env.sh && VITE_USE_EMULATOR=true npm run dev`. Em claro e escuro: ligar "Recebo em duas vezes", escolher os dias, informar a renda, recarregar, ajustar uma parte, trocar o 1º dia, olhar a Home e desligar. Olhar também o perfil do parceiro e o modo sozinho.

### Comportamentos que podem chamar atenção

- Em 360x640, ao confirmar a mudança do 1º dia na folha nova, "Manter dia atual" fica cortado em 15 px até rolar ("Mudar dia" aparece inteiro). Não foi alterado.
- As linhas das partes mostram a renda base, como a linha da renda: um ajuste "Só este ciclo" não aparece nelas.
- "Até dia X" some a partir do 2º pagamento; com os dias trocados (20 e 5), isso depende de onde o dia de hoje cai no ciclo.
- Como em qualquer troca do dia do salário, mudar o 1º dia muda o mês a que o ciclo atual pertence, e valores "Só este ciclo" seguem presos ao mês em que foram gravados.

## Deviations from Plan

Nenhuma correção automática foi necessária. Ajustes de execução:

- Em `test/static/phase9-two-pay.test.js` (guarda desta fase, criada no 09-01), a forma esperada da gravação da folha passou de `setPaySchedule(cur, cur.salaryDay, secondDraft)` para `setPaySchedule(cur, firstDraft, secondDraft)`, como o plano manda. Nenhum teste de fase anterior foi alterado.
- Além do pedido: a prévia das partes é anunciada a leitores de tela (`aria-live="polite"`).
- Cada tarefa `tdd` gerou dois commits (RED e GREEN). O RED da Task 1 foi medido com uma função vazia temporária, não commitada.

**Total deviations:** 0 auto-fixed.

## Known Stubs

Nenhum.

## Issues Encountered

Nenhum.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Fase 9 completa no código e nos testes. Falta a conferência do dono no celular e a publicação, quando o portão 08-14 permitir.

## Self-Check: PASSED
