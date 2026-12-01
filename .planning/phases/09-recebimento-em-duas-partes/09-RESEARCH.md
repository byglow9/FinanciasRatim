# Phase 9: Recebimento em duas partes - Research

**Researched:** 2026-12-01
**Domain:** In-repo change to the pay cycle, income config and the Home number (React 19 + `shared/core` pure ESM + Firestore settings)
**Confidence:** HIGH for the code map and mechanics; the product rules listed under Open Questions are not decided

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
- **D-01:** Opção "Recebo em duas vezes", com dois dias de pagamento. É por pessoa, como o dia do salário hoje.
- **D-02:** A pessoa informa o total e o app divide meio a meio; cada parte pode ser ajustada, porque podem ser diferentes (costumam ser iguais).
- **D-03:** O ciclo continua um só por mês e começa no **primeiro pagamento** (ex.: dias 5 e 20, o ciclo começa no dia 5). Não criar ciclos quinzenais.
- **D-04:** Limites por categoria, relatórios e histórico não mudam.
- **D-05:** Mostrar "Pode gastar no mês" (como hoje) e, abaixo, "Até dia X você tem", considerando só o dinheiro já recebido e descontando as contas fixas que vencem antes do próximo pagamento.
- **D-06:** Quem recebe uma vez só não percebe mudança nenhuma; documentos antigos continuam válidos sem migração.

### Claude's Discretion
- Formato do dado em `personConfig`.
- O que "Até dia X" mostra depois do segundo pagamento e quando o valor fica negativo.
- Como a renda ajustada "só este ciclo" se divide entre as partes.
- Efeito na aba Casal, nas falas e avisos do OINC e na IA (levantar na pesquisa; não ampliar escopo sem perguntar).

### Deferred Ideas (OUT OF SCOPE)
- Ciclos quinzenais com orçamento separado (rejeitado).
- Mais de duas datas de pagamento (não pedido).
</user_constraints>

## Project Constraints (from CLAUDE.md)

- Interface in Brazilian Portuguese. No emojis in the UI, Lucide icons only (Phase 3 D-18).
- Money is integer centavos in the core; the screen formats with the core formatters.
- Pure logic lives in `shared/core` (no packages, no implicit clock, `America/Sao_Paulo`), tested with `node --test`. Static guards forbid budget formulas in `src/`.
- Services follow the `MOCK` / Firestore pattern; `VITE_USE_EMULATOR=true` is dev only.
- Zero cost (Spark, Railway, free AI). Mobile PWA first.
- Compatibility: keep what works, no data loss, no change of Firebase project.
- Privacy: nothing new goes to the AI.
- Work goes through a GSD command; no direct edits outside it.
- This research: no production access, no `.env*` read, no code changes.

## Summary

The phase is small and local. The cycle already starts on `personConfig.salaryDay`, so `salaryDay` stays as the first payment day and `expectedIncomeCents` stays as the monthly total. With that choice every existing consumer (limits, reports, Casal, push, AI, OINC) keeps computing the same numbers with no change. What is new is: one optional field in `personConfig`, one extra value in the `BudgetView` (null for single payers), the settings editor, and one line on the Home.

The one real trap in the data layer: `normalizePersonConfig` rebuilds the object from four known keys and every write replaces the whole person node, so any new field is silently erased unless the normalizer carries it. [VERIFIED: probe run this session against `shared/core/limits.js`]

The real design difficulty is "Até dia X você tem". The app has no account balance; it has expected income, recorded entries and cycle expenses. The number is a budget figure: money counted as received so far, minus fixed bills up to the next payment, minus spending so far. Followed literally, it can be **larger** than "Pode gastar no mês" when the second part is small and big bills fall after it. That and a few other points need the owner.

**Primary recommendation:** add optional `personConfig.{p}.secondPay`, keep `salaryDay` + `expectedIncomeCents` meaning exactly what they mean today, compute `view.nextPay` inside `buildBudgetView`, show it only on the Home, and do not touch Casal, push, AI or OINC without the owner's answer.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Store second pay day and parts | Database (`settings/{hid}.personConfig.{person}`) | Browser (transactional write) | Same place and writer as `salaryDay` |
| Validate, normalize, split | `shared/core` (`limits.js`) | -- | Client and server read through the same normalizer |
| Second pay date inside a cycle | `shared/core` (`cycle.js`) | -- | Month clamping already lives there |
| "Até dia X" amount | `shared/core` (`budget.js`) | -- | Formulas outside the core are blocked by static tests |
| Editor "Recebo em duas vezes" | Browser (`CycleIncomeCard`) | -- | Existing "Salário e ciclo" screen |
| Display | Browser (`DashboardPage`) | -- | Home only |
| Server (push, AI, sync) | none | -- | Server only reads `personConfig`; no server code change needed |

## Standard Stack

No new packages. Reuse what exists:

| Piece | Where | Use |
|-------|-------|-----|
| `cycleOf`, `billOccurrences`, `daysBetweenParts` | `shared/core/cycle.js` | Cycle and second pay date |
| `normalizePersonConfig`, `setSalaryDay`, `setExpectedIncome` | `shared/core/limits.js` | Config normalization and immutable setters |
| `buildBudgetView`, `billsForCycle`, `incomeForCycle`, `isDayToDay` | `shared/core/budget.js` | Number composition |
| `shortDate`, `formatMoney` | `shared/core/format.js` | Labels |
| `DayPicker`, `FieldRow`, `Sheet`, `MoneyKeypad`, `Switch` | `src/components/{settings,ui}` | Editor |
| `node --test` | repo scripts | Tests |

## Package Legitimacy Audit

Not applicable: the phase installs no external packages.

## Current Code (source of truth)

Config shape, `shared/core/limits.js:20-25` [VERIFIED]:

```js
 * @typedef {{
 *   salaryDay: number,
 *   expectedIncomeCents: number,
 *   incomeOverrides: Record<string, number>,
 *   limits: Record<string, LimitEntry[]>,
 * }} PersonConfig
```

Normalizer return, `shared/core/limits.js:199` [VERIFIED]:

```js
  return { salaryDay, expectedIncomeCents, incomeOverrides, limits }
```

The same four fields are duplicated in `src/types/index.ts:112-117` (`export interface PersonConfig`). Both must change. [VERIFIED]

Write path, `src/services/settings.service.ts:135-136` [VERIFIED]:

```ts
    const next = updater(normalizePersonConfig(data?.personConfig?.[person]))
    transaction.update(settingsRef(), { ['personConfig.' + person]: next })
```

Income, `shared/core/budget.js:288-303` [VERIFIED]:

```js
  const override = Object.prototype.hasOwnProperty.call(cfg.incomeOverrides, cycleKey)
    ? cfg.incomeOverrides[cycleKey]
    : undefined
  const expectedCents = override ?? cfg.expectedIncomeCents
  ...
    if (tx.type !== 'entrada' || tx.transfer === true) continue
  ...
    effectiveCents: Math.max(expectedCents, receivedCents),
```

Monthly number, `shared/core/budget.js:370-372` [VERIFIED]: `return incomeCents - fixedCents - spentCents`. `fixedCents` is every bill occurrence in the cycle (paid value if paid, planned otherwise, `budget.js:344`); `spentCents` is every `saida` that is not `transfer` (`budget.js:182-184`), card purchases included on purchase date.

Cycle key is the month of the start date, `shared/core/cycle.js:121`: `key: keyOf(startParts.year, startParts.month),` [VERIFIED]

Rules: `firestore.rules:22-39` validates only id and `ownerId` for `settings`; no field validation. No rules, index or migration work. [VERIFIED]

## Consumer Map

| Consumer | Uses | Change in this phase |
|----------|------|----------------------|
| `shared/core/cycle.js` | `salaryDay` | Cycle math unchanged. Add a second-pay-date helper |
| `shared/core/limits.js` | config, setters | **Change**: normalize and set `secondPay` |
| `shared/core/budget.js` | income, `safeCents` | **Change**: add `nextPay` to the view; monthly math unchanged |
| `src/types/index.ts` | `PersonConfig` | **Change** |
| `src/components/settings/CycleIncomeCard.tsx` | day and income editor | **Change** |
| `src/hooks/useSettingsSummary.ts:56` | ``ciclo: `Dia ${...salaryDay}` `` | **Change**: show both days for two-payers |
| `src/pages/DashboardPage.tsx` | "Pode gastar", per day, live region | **Change**: new line below the month number |
| `src/hooks/useCycleBudget.ts` | builds the view | No change: loads transactions, bills, payments already; `config` is a memo dependency. No extra reads |
| `src/contexts/CycleContext.tsx`, `useCycleWindow`, `useCycleTransactions`, `useCycleBills`, `useCycleSeries`, `useCalendarData`, `CycleSelector`, `lib/cycleData.ts`, `lib/vintemBaseline.ts` | `salaryDay` / cycle | None |
| `HomeSections`, `MonthInOneCard` ("já entrou / esperado"), `FixedMonthCard`, `LimitsList` | view | None (D-04) |
| `LaunchSheet` preview (`previewLaunch`) | `safeCents` | None; stays monthly |
| `LimitAlertsContext` (`rekeyForSalaryDay`), `CategoriesCard`, `CategoryEditorSheet` | `salaryDay` | None; the rekey flow must still run when the first day changes |
| Casal: `useCoupleData` (`sameSalaryDay`), `useCoupleBudget`, `coupleBudget` (`couple.js:289-300`), `TogetherHeadline`, `CouplePage` | each side's `safeCents` | None. "Pode gastar juntos" stays monthly |
| Calendar (`calendarModel.js`, `CalendarPage`) | cycle only; no pay day marker | None |
| Reports (`ReportsPage`, `series.js`, charts) | cycle only | None (D-04) |
| Push: `server/src/push/notifier.js:30-40,254,347`, `repo.js:108` | cycle, limit rows, normalized config | None. Limit and due pushes do not use income |
| AI: `server/src/ai/snapshot.js:595-599`, `speech.js:332`, `shared/core/aiSummary.js:256-283` | `salaryDay`, `podeGastar`, `renda`, `ciclo.diasRestantes` | None. The summary copies fields explicitly, so `nextPay` does not leak to the AI |
| OINC: `shared/core/oincFacts.js:524-545,708-730`, `useOincFacts`, phrase banks | `safeCents`, `daysLeft`, "salário" wording | None unless the owner asks (see below) |
| Onboarding (`onboardingScenes.ts`) | static "Pode gastar" picture | None |
| Invite signup (`server/src/invites.js:291-292`, `householdDefaults`) | creates `settings/{hid}` without `personConfig` | None; absence means single payment |
| `server/scripts/migrate-settings.js` | copies `settings/main` | None; only reports whether `personConfig` exists |
| `server/src/account-delete.js:289` | deletes `personConfig.{person}` | None; the new field goes with the node |
| Solo mode (`isSolo`) | hides Ele/Ela and Casal | None; `personConfig.ele` only |
| `shared/core/settingsViews.js:33` | title "Salário e ciclo" | None |

**OINC wording (finding, not scoped):** `daysLeft` counts to the next cycle start, which is the **first** payment. Eight lines in the banks say "`{dias}` pro salário" or "até o salário" (`oincLinesDinheiro.js` 3, `oincLinesVida.js` 2, `oincLinesPush.js` 3) [VERIFIED: grep]. For a two-payer before the second pay day those are factually wrong. `vespera-salario` and `primeiro-dia` (`oincFacts.js:710-730`) fire around the first payment only; they stay true, but nothing fires for the second. The AI receives `diasRestantes` and could phrase it the same way [ASSUMED].

## Architecture Patterns

### Data flow

```
CycleIncomeCard --(one transaction: salaryDay + secondPay + total)--> settings.personConfig.{p}
                                                                          |
                                                           normalizePersonConfig (client and server)
                                                                          |
transactions + bills + payments of the cycle --> buildBudgetView
                                                   |-- safeCents (unchanged) --> Home, Casal, AI, OINC
                                                   |-- nextPay (null | {date, availableCents}) --> Home only
```

### Pattern 1: data format (discretion, recommended)

```js
// personConfig.{person}
{
  salaryDay: 5,                 // first payment, opens the cycle (unchanged meaning)
  expectedIncomeCents: 500000,  // monthly total (unchanged meaning)
  incomeOverrides: {},          // total per cycle (unchanged meaning)
  limits: {},
  secondPay: {                  // ABSENT for single payers
    day: 20,                    // 1-31, different from salaryDay
    cents: 250000,              // second part; first = total - cents
    overrides: {}               // cycleKey -> second part, for "Só este ciclo"
  }
}
```

Why: the total stays in one place, so parts can never disagree with it; old documents need nothing (D-06); it works whichever way Open Question 3 is answered.

Rules for the normalizer:
- Omit the `secondPay` key entirely when absent or invalid. Never emit `null` or `undefined`: existing `deepEqual` tests compare the empty shape, and Firestore rejects `undefined`.
- Invalid: day not an integer 1-31, day equal to `salaryDay`, cents not an integer in 0..`INCOME_MAX_CENTS`. Clamp the part to the total.
- `overrides`: same filtering as `incomeOverrides` (`CYCLE_KEY`, `UNSAFE_KEYS`).

Setters: one for the schedule (first day, second day or off) that throws when both days are equal, and one for the parts (`first`, `second`, `cycleKey | null`) that writes `total = first + second`. `setSalaryDay` must also throw on a collision, otherwise the next normalize silently drops `secondPay`.

Odd centavo on the half split: `second = Math.floor(total / 2)`, `first = total - second`.

### Pattern 2: split of a "só este ciclo" income (discretion, recommended)

1. If `secondPay.overrides[key]` exists, use it (the sheet saved both parts for that cycle).
2. Else if only the total was overridden (set before enabling two payments, or by an old client), keep the base ratio: `Math.round(override * cents / expectedIncomeCents)`; base 0 means half.
3. Else use `secondPay.cents`.

Always clamp to the total of that cycle; first = total - second.

### Pattern 3: second pay date

The second payment is the first occurrence of `secondPay.day` **strictly after** the cycle start. `billOccurrences` already does the clamping and the month wrap:

```js
// shared/core/cycle.js
export function secondPayDate(cycle, day, tz = DEFAULT_TZ) {
  return billOccurrences(day, cycle, tz).find((d) => daysBetweenParts(cycle.startParts, d) > 0) ?? null
}
```

Probe over every (first, second) pair, cycles of 2027 and 2028 [VERIFIED: run this session]: never more than one date; **zero** dates in 34 cases, all with both days 28 or higher around February (example: days 28 and 30, cycle starting 28/02/2027, both clamp to the same day). Treat `null` as "both parts arrived at the start": no extra line.

A second day **numerically smaller** than the first works with no special case: first 20, second 5, cycle 20 nov to 19 dec, second date 5 dec.

### Pattern 4: "Até dia X você tem" (recommended)

Shown only when: two payments configured, cycle is the current one, `income.hasIncome`, second date exists, and today (Sao Paulo) is before it.

```
have      = max(first part of this cycle, entries dated up to today, not transfer)
fixed     = bills of the cycle with (due date < second date) OR already marked paid
spent     = day-to-day expenses dated before the second date
available = have - fixed - spent
```

- **What counts as received:** the same "larger of expected and recorded" rule the app already uses for the month (PR-01), applied to the part whose day has arrived. A manual user who never records the salary still gets a number; a part that arrives early is picked up once it shows in the entries; a bank user is not penalized by the sync lag.
- **Why not bank-detected only:** `source: 'bank'` entries are not a reliable signal for "the salary arrived". Transfers between accounts of the same holder go to review, not to `transactions` (`classify.js:209-211`), possible duplicates of manual entries too (`sync.js`, `status = 'review'`), pending entries are skipped (`classify.js`, `accountType !== 'CREDIT' && tx.status === 'PENDING'`), and MeuPluggy refreshes about once a day. Salary-account portability would commonly land in the first case [ASSUMED].
- **Known limit of the max rule:** extra income smaller than the gap is absorbed by the configured part (same behavior as the month today).
- **Paid bills due after the next payment:** subtract them; the money is gone. This extends D-05's "vencem antes" by one obvious case.
- **Due on the pay day itself:** not subtracted ("antes do próximo pagamento").
- **Consistency invariant:** with the window stretched to the whole cycle the formula equals `safeCents` (ignoring future-dated entries). Use it as a test.
- **Inherited, do not fix here:** a fixed bill paid through the bank is counted twice (PR-02, `budget.js` header); Porquinho deposits are not expenses; card purchases count on purchase date, before the invoice is paid; nothing is carried over from the previous cycle. So the number is not the bank balance, and the copy must not say "saldo".

**After the second payment (discretion):** hide the line. It would repeat "Pode gastar".

**Negative (discretion):** show it, danger tone, wording like "Até dia 20 faltam R$ X". Never clamp to zero; this is the most useful warning of the feature. Respect `verdictSuppressed` (neutral tone) as the month number does.

**Label:** "Até dia 20" with the day of the second date (already clamped, so 28 in February when configured 30).

**Monthly label:** rename to "Pode gastar no mês" only for two-payers (D-05 wording, D-06 no change for others).

### Pattern 5: editor

- One `updatePersonConfig` write for day(s) and parts; never two writes with an invalid intermediate state.
- If the first day changes (including on enabling, e.g. 20 becomes 5): keep the existing order, confirm notice, write, `rekeyForSalaryDay(person, old, new)`, `bumpData()`.
- Turning the option off removes `secondPay`; the total and first day remain.
- Keep the existing strings and call order asserted by `test/static/phase3-settings-cycle.test.js` ("Dia em que recebo o salário", "Salvar dia do salário", `setExpectedIncome(config` before `updatePersonConfig(person, (cur)`).
- `DayPicker` can be reused; its group label is fixed ("Dia do mês"), the sheet title distinguishes first from second.
- UI hint is "yes" and `ui_phase` is on in config: expect a UI-SPEC step.

### Anti-Patterns to Avoid

- Fortnightly cycles or a second cycle key (rejected, D-03).
- Storing both parts plus the total as three independent values.
- Changing `incomeForCycle`, `safeToSpend` or the meaning of `expectedIncomeCents`.
- Computing the new number in a component or hook.
- Identifying "the salary" by description or category to decide the number.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Month clamping and wrap | own date math | `billOccurrences` | Short months, year turn |
| Bill list and paid state | new query | `view.bills.items` (`occurrence`, `paid`, `costCents`) | Same source as the Home totals |
| "Today" | host-timezone `Date` getters | `zonedParts(now, tz)` | Sao Paulo, injected clock |
| Money text | template strings | `formatMoney` | Consistency |
| Day input | new picker | `DayPicker` | Accessible already |

## Common Pitfalls

1. **Field erased by the normalizer.** `normalizePersonConfig({salaryDay:5, secondPay:{...}})` returns no `secondPay` today [VERIFIED: probe]. Fix the normalizer first, and test that `setSalaryDay`, `setExpectedIncome` and `setCategoryLimit` preserve it.
2. **Old installed client erases it.** A device still on the previous bundle rewrites the whole node on any limit or income save. The PWA updates on open, so the window is small. Accept and publish the hosting before telling the invited person to configure. (Storing outside `personConfig` would avoid it, at the cost of a second source.)
3. **Changing the first day moves the cycle key.** `incomeOverrides` and limit history are keyed by cycle key; a limit created "from" the current key can fall outside after the change. Existing behavior for any day change; do not expand scope, but test enabling with a day change.
4. **Future-dated rows.** Card installments or manual entries dated ahead: entries count up to today; expenses up to the day before the second pay.
5. **Early or late payment.** No business-day or holiday logic exists. Paid early on the second: covered once the entry appears. Paid late: still counted from the configured day. **First** payment early (day before the cycle) lands in the previous cycle and inflates its effective income; this already happens to single payers.
6. **Reading the number as the bank balance.** See inherited limits under Pattern 4.
7. **Larger than the month.** See Open Question 2.

## Code Example

```js
// shared/core/budget.js (sketch; names are suggestions)
export function nextPayView({ now, cycle, parts, secondDate, transactions, bills, tz = DEFAULT_TZ }) {
  if (!parts || !secondDate || isCycleOver(cycle, now)) return null
  const today = dateKey(zonedParts(now, tz))
  const next = dateKey(secondDate)
  if (today >= next) return null

  let received = 0
  let spent = 0
  for (const tx of transactions) { // already filtered to the cycle
    const cents = toCents(tx.amount)
    if (!Number.isFinite(cents)) continue
    const day = dateKey(zonedParts(tx.date, tz))
    if (tx.type === 'entrada' && tx.transfer !== true && day <= today) received += cents
    if (isDayToDay(tx) && day < next) spent += cents
  }
  let fixed = 0
  for (const item of bills.items) {
    if (item.paid || dateKey(item.occurrence) < next) fixed += item.costCents
  }
  return { date: secondDate, availableCents: Math.max(parts.firstCents, received) - fixed - spent }
}
```

Worked example for tests: days 5 and 20, parts R$ 2.500 + 2.500, today 10 dec, rent R$ 1.500 due day 10, internet R$ 100 due day 25 (unpaid), spent R$ 400. Month: 5.000 - 1.600 - 400 = **3.000**. Until day 20: 2.500 - 1.500 - 400 = **600**. On day 20: no line.

## Runtime State Inventory

Not a rename or migration phase. Additive optional field only: no data migration, no OS state, secrets or build artifacts affected (D-06).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Salary-account portability often reaches the app as a self-transfer in review | Pattern 4 | Weakens one argument against bank-only detection; the others stand |
| A2 | Some employers pay by business day ("5º dia útil") rather than a fixed date | Open Q7 | If the invited person is one, fixed days are approximate |
| A3 | The AI could phrase `diasRestantes` as "até o salário" | Consumer Map | Possibly no effect |

## Open Questions (for the owner, not decided here)

1. **When does a part count as received?** Recommended: from its agreed day, even if the bank has not shown it yet (and earlier if the entry already shows). Alternative: only when an entry appears, which gives zero or negative numbers to manual users and during sync lag. D-05 says "só o dinheiro já recebido", so confirm the reading.
2. **"Até dia X" larger than "Pode gastar no mês".** Example: parts 4.000 + 1.000, a 2.000 bill due after the second payment: month 3.000, until day X 4.000. Same issue when the month is negative and the partial is positive. Options: (a) literal D-05; (b) show the smaller of the two, with a short caption; (c) literal plus a warning. Recommended: (b). Until answered the planner has only (a) as locked behavior.
3. **Adjusting a part.** Does the total change (parts are independent) or does the other part absorb the difference? And when the total changes later, do the parts go back to half and half or keep the proportion? Recommended: total fixed while adjusting (the other absorbs); a new total splits in half again, showing both before saving. The data format works for any answer.
4. **Which day is the "first"?** With 20 and 5, does the month start on 5 (smaller) or on the one the person marks as first? Recommended: the person chooses, field "1º pagamento (começa o mês)"; any second day, including a smaller one.
5. **OINC and AI.** Leave as is, or stop the eight "pro salário / até o salário" lines for two-payers (needs a condition in the phrase selection; new lines would need your vote)? Recommended default for this phase: no change, record as follow-up.
6. **Monthly-only elsewhere.** Confirm that per day, rhythm, arc, launch preview and Casal stay monthly. Note that "R$ por dia" is month-based and can exceed what the first part supports. Recommended: keep, change nothing.
7. **Pay date type.** Does the person you want to invite receive on fixed dates (e.g. 5 and 20) or on a business day? Only fixed days are in scope.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | tests, build | yes | 22.23.5 | -- |
| firebase CLI | rules and emulator tests | yes | not checked | -- |
| Java (for emulators) | `test:rules`, `test:emu` | not on default PATH; `scripts/dev-env.sh` adds the JDK | 21+ required by the script | `source scripts/dev-env.sh` |

Phase 8 publication (08-14) is still open and its evidence file records a failed Railway deploy on `c6f154c7`. [CITED: `.planning/phases/08*/08-14-DEPLOY-EVIDENCE.md`] Phase 9 needs only a hosting publish to work for users, but a push to `main` may also trigger the server deploy. The plan should not publish without the owner and should state this dependency.

## Validation Architecture

### Test Framework

| Property | Value |
|----------|-------|
| Framework | `node --test` (core, static, server) |
| Config file | none; scripts in `package.json` |
| Quick run command | `node --test shared/core/cycle.test.js shared/core/limits.test.js shared/core/budget.test.js` |
| Full suite command | `npm run test:core:tz && npm run test:static && npm run test:server && npm run lint && npm run build` |

Baseline this session: core 1350/1350, static 888 passed and 2 skipped, server 636/636. Emulator, rules, lint and build were not run here.

### Requirements to Test Map (no REQ IDs; mapped to decisions)

| Decision | Behavior | Test type | Command | Exists? |
|----------|----------|-----------|---------|---------|
| D-06 | Config without `secondPay` normalizes to the same four keys; view equals today's, `nextPay` null | unit | `node --test shared/core/limits.test.js shared/core/budget.test.js` | files exist, cases new |
| D-01 | Normalizer accepts valid `secondPay`, drops equal day, bad types, unsafe keys; every setter preserves it | unit | `node --test shared/core/limits.test.js` | cases new |
| D-02 | Half split with odd centavo; adjusted parts; cycle override and proportional fallback; clamp | unit | same | cases new |
| D-03 | Cycle and key unchanged by `secondPay`; second date for 5/20, 20/5, 15/30 in February, 31/1, 28/30 (null), year turn | unit | `node --test shared/core/cycle.test.js` | cases new |
| D-04 | Rows, series, bills totals and `safeCents` identical with and without `secondPay` | unit | `node --test shared/core/budget.test.js` | cases new |
| D-05 | Worked example; day before / on / after second pay; bill due on pay day; paid later bill; early second part; salary not recorded; future-dated rows; negative; transfer ignored; past cycle null; invariant with `safeCents` | unit | same | cases new |
| D-05 | Date boundaries in other time zones | unit | `npm run test:core:tz` | script exists |
| D-01/D-05 | Editor strings and call order; Home renders the line from `view.nextPay`; no formulas in `src/`; no emoji, no console | static | `node --test test/static/phase9-two-pay.test.js` | Wave 0 |
| D-01 | Server resolves the shared change with no regression | unit | `npm run test:server` | exists |
| D-01/D-05 | Enable, save, reload, see line; disable; partner read-only; solo mode; small screen; light and dark | manual (UAT) | `npm run dev` with `VITE_USE_EMULATOR=true` | manual |

### Sampling Rate

- Per task commit: quick run command.
- Per wave merge: `npm run test:core:tz && npm run test:static`.
- Phase gate: full suite green; emulator and rules suites (`source scripts/dev-env.sh`) before publishing.

### Wave 0 Gaps

- [ ] `test/static/phase9-two-pay.test.js`: guards for editor and Home.
- [ ] New cases in `cycle.test.js`, `limits.test.js`, `budget.test.js`.
- No framework install needed.

## Security Domain

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | unchanged |
| V3 Session | no | unchanged |
| V4 Access Control | yes | Existing `ownerId` rules; partner lock is UI only (accepted couple model, Phase 3 / Phase 1 D-05) |
| V5 Input Validation | yes | `normalizePersonConfig`: integer ranges, cycle-key regex, `UNSAFE_KEYS` |
| V6 Cryptography | no | none |

| Threat | STRIDE | Mitigation |
|--------|--------|------------|
| Tampered or partial settings document | Tampering | Normalizer drops invalid `secondPay`; app behaves as single payment |
| Prototype pollution through override keys | Tampering | Same `UNSAFE_KEYS` filter |
| Income values in logs or AI payload | Information disclosure | No `console` in components (static guard); do not add `nextPay` or parts to `buildAiSummary` |

## Sources

### Primary (HIGH)
Read this session: `shared/core/{cycle,limits,budget,couple,household,ledger,classify,aiSummary,oincFacts}.js` (relevant parts), `CycleIncomeCard.tsx`, `DayPicker.tsx`, `DashboardPage.tsx`, `useCycleBudget.ts`, `settings.service.ts`, `src/types/index.ts`, `firestore.rules`, `server/src/push/notifier.js`, `server/src/ai/snapshot.js`, `server/src/sync.js`, static tests, `09-CONTEXT.md`, `03-CONTEXT.md`. Probe script for second-day edge cases.

### Secondary / Tertiary
None. No web research: the phase adds no library or external API.

## Metadata

**Confidence:** Stack HIGH (no new dependency). Architecture HIGH. Pitfalls HIGH for code behavior; product semantics pending the owner.
**Research date:** 2026-12-01
**Valid until:** while the files above do not change (about 30 days)
