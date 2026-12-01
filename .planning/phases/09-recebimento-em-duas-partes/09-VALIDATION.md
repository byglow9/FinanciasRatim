---
phase: "9"
slug: "recebimento-em-duas-partes"
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-01"
---

# Phase 9 — Validation Strategy

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | `node --test` |
| **Config file** | none (scripts in `package.json`) |
| **Quick run command** | `node --test shared/core/cycle.test.js shared/core/limits.test.js shared/core/budget.test.js` |
| **Full suite command** | `npm run test:core:tz && npm run test:static && npm run test:server && npm run lint && npm run build` |

## Sampling Rate

- After every task commit: quick run command
- After every wave: `npm run test:core:tz && npm run test:static`
- Before `/gsd-verify-work`: full suite green; emulator and rules suites before publishing

## Per-Task Verification Map

See "Validation Architecture" in `09-RESEARCH.md` (maps D-01 to D-06). D-07 to D-10 need unit cases in `budget.test.js`, `limits.test.js` and `cycle.test.js`.

## Wave 0 Requirements

- [ ] `test/static/phase9-two-pay.test.js`
- [ ] New cases in `cycle.test.js`, `limits.test.js`, `budget.test.js`

## Manual-Only Verifications

| Behavior | Why Manual | Test Instructions |
|----------|------------|-------------------|
| Enable, save, reload, see line; disable; partner read-only; solo mode; small screen; light and dark | visual | `npm run dev` with `VITE_USE_EMULATOR=true` |
