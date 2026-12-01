---
phase: 09-recebimento-em-duas-partes
verified: 2026-12-01T15:02:25Z
status: human_needed
score: 11/13 must-haves verified
covered_files:
  - ".planning/phases/09-recebimento-em-duas-partes/09-01-PLAN.md"
  - ".planning/phases/09-recebimento-em-duas-partes/09-01-SUMMARY.md"
  - ".planning/phases/09-recebimento-em-duas-partes/09-02-PLAN.md"
  - ".planning/phases/09-recebimento-em-duas-partes/09-02-SUMMARY.md"
  - "shared/core/budget.js"
  - "shared/core/budget.test.js"
  - "shared/core/cycle.js"
  - "shared/core/cycle.test.js"
  - "shared/core/limits.js"
  - "shared/core/limits.test.js"
  - "src/components/settings/CycleIncomeCard.tsx"
  - "src/components/settings/PayDaysSheet.tsx"
  - "src/hooks/useSettingsSummary.ts"
  - "src/pages/DashboardPage.tsx"
  - "src/types/index.ts"
  - "test/static/phase9-two-pay.test.js"
covered_digest: "v1:sha256:ca111fbdc2d4341eccfc939b737e1e0d1870da0f3521282c2a468e668ea8d884"
behavior_unverified: 1
overrides_applied: 0
behavior_unverified_items:
  - truth: "Mudar o 1º dia pede confirmação, grava, regrava os avisos de limite e só então recarrega"
    test: "Com um aviso de limite já emitido no ciclo, mudar o 1º dia em 'Dias de pagamento' (de modo que a chave do ciclo mude) e confirmar"
    expected: "Pede confirmação; o aviso já enviado não se repete; a Home passa a usar o ciclo novo"
    why_human: "O único teste da ordem gravar, rekey, bumpData compara posições no texto do arquivo; nenhum teste executa a folha"
human_verification:
  - test: "No celular (ou 360x640), claro e escuro: ligar 'Recebo em duas vezes', escolher os dias, informar a renda, recarregar, ajustar uma parte, trocar o 1º dia, olhar a Home, desligar. Rodar `. ./scripts/dev-env.sh && VITE_USE_EMULATOR=true npm run dev`"
    expected: "Valores continuam depois de recarregar; Home mostra 'Pode gastar no mês' e 'Até dia X'; desligado, a Home volta a ser a de hoje; sem rolagem lateral; botões da confirmação alcançáveis"
    why_human: "Aparência, toque e leitura não são cobertos pelas suítes. Esse modo usa localStorage, não o Firestore"
  - test: "Abrir o perfil do parceiro e o modo sozinho"
    expected: "No perfil do parceiro nada é editável; no modo sozinho a opção funciona igual"
    why_human: "Só há guarda estática sobre `locked`"
  - test: "Mudar o 1º dia com um aviso de limite já emitido no ciclo"
    expected: "Pede confirmação e o aviso não se repete"
    why_human: "Ordem de execução não exercitada por teste"
  - test: "Depois de publicar (quando o portão 08-14 permitir): atualizar o app em todos os aparelhos, configurar, recarregar em outro aparelho"
    expected: "O 2º pagamento persiste no Firestore e não some ao salvar renda, dia ou limite"
    why_human: "O caminho real do Firestore não foi exercitado para o segundo pagamento; aparelho com versão antiga apaga o campo"
  - test: "Confirmar que o desenho das duas telas foi aprovado antes do código"
    expected: "O dono confirma"
    why_human: "Só há registro no SUMMARY, que não é evidência de código"
---

# Phase 9: Recebimento em duas partes, Verification Report

**Phase Goal:** Quem recebe em dois dias no mês informa as duas partes e vê quanto pode gastar no ciclo e quanto já tem disponível até o próximo pagamento
**Verified:** 2026-12-01T15:02:25Z
**Status:** human_needed
**Re-verification:** No, initial verification

No blocker found. The money formula, save-path preservation and the single-payer behavior hold in the code.

**MVP mode note:** ROADMAP marks the phase `mode: mvp`, but its goal is not in the user-story format (`user-story.validate` returns `false`; that validator expects the English form). The verification was requested against the success criteria, so it was done that way and no "User Flow Coverage" table was produced. A Portuguese story exists in 09-01-PLAN.md.

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC1: escolher receber em duas vezes, dois dias, meio a meio, cada parte ajustável | VERIFIED | `setPaySchedule`, `setPayPart`, `incomePartsForCycle` in `shared/core/limits.js`; switch, part rows and part sheet in `CycleIncomeCard.tsx`; `PayDaysSheet.tsx`; both write through `updatePersonConfig` with an updater. Core tests pass |
| 2 | SC2: um ciclo por mês, começando no 1º pagamento; limites, relatórios e histórico não mudam | VERIFIED | `cycleOf` unchanged and fed by `salaryDay`; phase diff touches no report or history file; test "duas partes nao mudam o ciclo nem nenhum outro numero da view" passes |
| 3 | SC3: além do Pode gastar, vê quanto tem até o próximo pagamento | VERIFIED | `nextPayFor` in `budget.js`, read by `DashboardPage.tsx` (`view.nextPay`). Line is hidden from the second payment day until the cycle turns (approved design; discretion item in CONTEXT) |
| 4 | SC4 / D-06: quem recebe uma vez continua como hoje | VERIFIED | `twoPay` false keeps label "Pode gastar", no line, same live text; normalizer returns the same four keys; `setExpectedIncome` returns `next` untouched without `secondPay`. The only visible addition is the new switch row in Settings, which SC1 requires (plus a read-only hint under it on the partner profile) |
| 5 | D-05, D-07, D-08: fórmula do "Até dia X" | VERIFIED | See "Money formula" below; unit tests and independent probe |
| 6 | D-09: ajustar uma parte compensa; total novo volta ao meio; mesmo total mantém | VERIFIED | `setPayPart` and `setExpectedIncome` in `limits.js`; tests pass; probe: after a cycle-only adjustment, a new base total gives 300000/300000 |
| 7 | Salvar dia, renda ou limite nunca apaga o 2º pagamento | VERIFIED | The only client writer of `personConfig` is `updatePersonConfig`, with `setSalaryDay`, `setExpectedIncome`, `setCategoryLimit`, `setPaySchedule`, `setPayPart`, all built on `normalizePersonConfig`, which copies `secondPay`. Server only reads (account deletion removes the node). `firestore.rules` does not restrict the field. Old client versions would still erase it (accepted risk T-09-04) |
| 8 | D-10: escolher qual é o 1º (inclusive 20 e 5); trocar mantém o valor de cada dia | VERIFIED | `swapPayDays` in `limits.js`, base and per-cycle values; tests pass |
| 9 | Mudar o 1º dia pede confirmação e regrava os avisos antes de recarregar | PRESENT_BEHAVIOR_UNVERIFIED | Code is right: `PayDaysSheet.save` awaits the write, then `rekeyForSalaryDay`, then `bumpData`. Only a source-order static test covers it |
| 10 | Índice mostra "Dias 5 e 20"; quem recebe uma vez vê "Dia 5" | VERIFIED | `useSettingsSummary.ts` |
| 11 | Perfil do parceiro somente leitura nas linhas novas | VERIFIED | `locked` in every opener, writer, row, switch and button; static guard |
| 12 | D-11, D-12: falas, IA, Casal, servidor, "por dia", ritmo, arco e prévia não mudam | VERIFIED | `safeToSpend`, `incomeForCycle`, `perDayCents`, `restPct`, `rhythm`, `previewLaunch` untouched; `aiSummary` and `oincFacts` build the view but do not read `nextPay` or spread it; static guard passes |
| 13 | O dono aprovou o desenho antes do código de interface | UNCERTAIN | Recorded only in 09-01-SUMMARY.md |

**Score:** 11/13 truths verified (1 present, behavior-unverified; 1 uncertain)

### Money formula (D-05, D-07, D-08)

`availableCents = min(max(firstPart of the cycle, non-transfer entries dated up to today) - bills due before the 2nd pay date (plus already paid ones) - day-to-day spending dated before it, safeCents)`

- D-05: only the first part or what actually came in counts; future-dated entries and transfers are excluded; a bill due on the pay day itself is left out.
- D-07: the first part counts from the cycle start with no bank entry needed.
- D-08: `Math.min(cash, safeCents)`; negative values are kept, never zeroed.

Probe (day 5 and 20, R$ 5.000, rent R$ 1.500 due day 10, today 10/12):

| Case | Month | Until day 20 |
|------|-------|--------------|
| No entries | R$ 3.500 | R$ 1.000 |
| Extra R$ 300 entry, salary not yet recorded | R$ 3.500 | R$ 1.000 |
| Salary R$ 2.500 and extra R$ 300 | R$ 3.500 | R$ 1.300 |
| Second part arrives on day 19 | R$ 3.500 | R$ 3.500 |
| Day 20 | | line hidden |

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| `shared/core/limits.js`, `cycle.js`, `budget.js` | VERIFIED | Substantive and used |
| `src/components/settings/CycleIncomeCard.tsx`, `PayDaysSheet.tsx` | VERIFIED | Wired to core and services |
| `src/pages/DashboardPage.tsx`, `src/hooks/useSettingsSummary.ts`, `src/types/index.ts` | VERIFIED | Wired |
| `test/static/phase9-two-pay.test.js` | VERIFIED | Runs in the static suite |

`verify.artifacts`: 6/6 and 4/4.

### Key Link Verification

`verify.key-links`: 4/4 and 2/2, confirmed by reading the code. PayDaysSheet to `setPaySchedule`, card to `setPayPart`, budget to `incomePartsForCycle` and `secondPayDate`, Home to `view.nextPay`, sheet to `rekeyForSalaryDay`: all WIRED.

### Data-Flow Trace (Level 4)

| Artifact | Data | Source | Status |
|----------|------|--------|--------|
| `DashboardPage` | `view.nextPay` | `useCycleBudget`, loaded cycle transactions, bills and payments, `buildBudgetView` | FLOWING |
| `CycleIncomeCard` | part values | `personConfigFor`, `incomePartsForCycle` | FLOWING |

### Behavioral Spot-Checks (run by the verifier)

| Check | Result | Status |
|-------|--------|--------|
| `npm run test:core:tz` | 1396 pass, 0 fail (last run shown) | PASS |
| `npm run test:static` | 901 pass, 2 skipped, 0 fail | PASS |
| `npm run test:server` | 636 pass, 0 fail | PASS |
| `npm run lint` | no errors | PASS |
| `tsc -b` and `vite build` (output to a temporary directory) | no errors | PASS |
| `test:rules`, `test:emu` | not re-run (no rules or server files changed) | SKIP |
| Browser smoke test claimed in the SUMMARYs | not re-run (no server started) | SKIP |

Old tests: the only line removed from an earlier test file is one import in `budget.test.js` that gained a name.

### Probe Execution

None declared for this phase.

### Requirements Coverage

No requirement IDs for this phase (ROADMAP: TBD; nothing mapped in REQUIREMENTS.md). Decisions D-01 to D-12 are covered by the truths above.

### Anti-Patterns Found

No TBD, FIXME, XXX, TODO or HACK in the changed files; no stubs.

| File | Finding | Severity | Impact |
|------|---------|----------|--------|
| `CycleIncomeCard.tsx` (`openIncome`, part rows) | Part rows and the part keypad always show the base split. Choosing "Só este ciclo" does not load that cycle's current value, and the preview and ceiling then use the cycle total | WARNING | After a "this cycle" adjustment, Settings still shows the base values; reopening, choosing "Só este ciclo" and saving without typing overwrites the adjustment with the base value. The existing income row behaves the same way |
| stored `personConfig` | An app version older than this phase rewrites the node without `secondPay` | WARNING | Known and accepted (T-09-04). Update every device before configuring |
| `budget.js` (`nextPayFor`) | `max(first part, entries)`: extra income recorded before the salary entry does not raise the line | INFO | Matches the monthly rule (PR-01); not an explicit owner decision |
| `cycle.js` (`secondPayDate`) | Pairs of days 28 or later lose the line in some months (30 and 31: whenever both clamp to one date or the second falls outside the cycle) | INFO | Unusual pairs; 15 and 30 works every month |
| `DashboardPage.tsx` | Screen-reader text still says "Pode gastar agora" while the visible label is "Pode gastar no mês" | INFO | Wording mismatch |
| `PayDaysSheet.tsx` | "Manter dia atual" closes the sheet and discards every change, including enabling the option or the 2nd day | INFO | Could surprise |
| OINC lines "pro salário" | Count only to the 1st payment | INFO | Deferred by D-11 |

The SUMMARY also reports "Manter dia atual" clipped by 15 px at 360x640 until scrolled; not checked here.

### Human Verification Required

1. **Phone walkthrough, light and dark:** enable, pick days, enter income, reload, adjust a part, change the 1st day, check Home, disable. Values persist, Home shows both numbers, disabling restores today's Home, no sideways scroll. This dev mode uses localStorage, not Firestore.
2. **Partner profile and solo mode:** nothing editable for the partner; solo works the same.
3. **Change the 1st day with a limit alert already sent:** confirmation appears and the alert does not repeat.
4. **After publishing (owner, gate 08-14):** update all devices, configure, reload on a second device; the 2nd payment persists and survives saving income, day or limit.
5. **Design approval:** confirm the two screens were approved before the UI code.

### Gaps Summary

No gaps. The status is `human_needed` because of the visual and device checks, one ordering behavior without an executing test, and the approval record.

---

_Verified: 2026-12-01T15:02:25Z_
_Verifier: Claude (gsd-verifier)_
