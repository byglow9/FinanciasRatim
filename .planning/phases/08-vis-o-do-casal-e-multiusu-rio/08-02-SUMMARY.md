---
phase: 08-vis-o-do-casal-e-multiusu-rio
plan: 02
subsystem: database
tags: [firestore-rules, multi-tenant, isolation, rollback, node-test]

requires:
  - phase: 07-push-e-vintem-com-ia
    provides: regras restritivas por ownerId, marcadores do servidor e a guarda phase7-rules
provides:
  - scopedId e unscopedId (id com dono hid + '__' + id logico) no nucleo
  - regras do Firestore com households (get do proprio grupo) e id restrito em settings, limitAlerts e vintemInsights
  - firestore.rules.pre-fase8 como alvo seguro do rollback
  - normalizeHousehold, isSolo, genderFor, householdDefaults, resolveSettingsSource e validateProfileInput
affects: [08-03, 08-04, 08-14]

plan_head_before: 12721e9c649ff3946d2310066c0ba5e5c401edd7
actuals:
  tokens: 40000
  tasks: 3
  commits: 4

tech-stack:
  added: []
  patterns:
    - "Id de documento com dono: hid + '__' + id logico, exigido pelas regras na criacao"
    - "settings passa a ser um documento por grupo (settings/{hid}); settings/main segue legivel para o casal atual"
    - "Cliente e servidor resolvem a origem das configuracoes pela mesma funcao pura (resolveSettingsSource)"

key-files:
  created:
    - firestore.rules.pre-fase8
  modified:
    - shared/core/household.js
    - shared/core/household.test.js
    - firestore.rules
    - firebase.rollback.json
    - test/rules/matrix.test.js
    - test/static/firestore-config.test.js
    - test/static/phase7-rules.test.js

key-decisions:
  - "Grupo com household nunca le settings/main; so o casal legado (sem household) le o main, e so quando o dono bate"
  - "Genero neutro (x) devolve nulo em genderFor, e o seletor de falas ja trata nulo como so falas sem genero"
  - "Padroes de grupo novo usam tom suave e nomes do perfil (ou Voce e Aguardando), nunca os nomes nem o tom do casal atual"

requirements-completed: [MULTI-01]

coverage:
  - id: D1
    description: "Um grupo cria alerta e insight so com o prefixo do proprio hid e nao ocupa settings/{hid de outro}; o casal atual segue lendo, atualizando e apagando"
    requirement: MULTI-01
    verification:
      - kind: integration
        ref: "test/rules/matrix.test.js#settings por grupo: so o id igual ao proprio hid; A nao ocupa nem tranca o documento de B; o main legado segue ativo"
        status: pass
      - kind: integration
        ref: "test/rules/matrix.test.js#limitAlerts/vintemInsights: so cria com o prefixo do proprio hid; id antigo sem prefixo segue atualizavel e apagavel"
        status: pass
    human_judgment: false
  - id: D2
    description: "households so com get do proprio grupo, sem escrita; invites, householdSecrets e accountDeletions negadas por padrao e ausentes das regras"
    requirement: MULTI-01
    verification:
      - kind: integration
        ref: "test/rules/matrix.test.js#households: get so do proprio grupo (inclusive inexistente); nenhuma listagem nem escrita do cliente"
        status: pass
      - kind: unit
        ref: "test/static/phase7-rules.test.js (colecoes do servidor ausentes de firestore.rules)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Rollback aponta para as regras restritivas e nunca para regras abertas"
    requirement: MULTI-01
    verification:
      - kind: unit
        ref: "test/static/firestore-config.test.js (rollback aponta para firestore.rules.pre-fase8; o rollback nunca aponta para regras abertas)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Perfil, genero, padroes neutros e ids de marcadores do servidor com hid, em UTC e Asia/Tokyo"
    requirement: MULTI-01
    verification:
      - kind: unit
        ref: "shared/core/household.test.js (15 casos, incluindo genderFor, resolveSettingsSource, householdDefaults, validateProfileInput e ids de dois grupos)"
        status: pass
    human_judgment: false

duration: retomada
completed: 2026-11-30
status: complete
---

# Phase 8 Plan 02: Isolamento entre grupos nas regras e no nucleo Summary

**Id com dono (hid + '__' + id logico) no nucleo e exigido pelas regras do Firestore, settings por grupo, households so com get do proprio grupo, rollback repontado para as regras restritivas e helpers puros de perfil, genero e padroes neutros, tudo provado com dois grupos no emulador.**

## Performance

- **Duration:** execucao retomada em duas sessoes (Tasks 1 e 2 antes, Task 3 na retomada)
- **Completed:** 2026-11-30
- **Tasks:** 3 (1 tracer, 1 auto, 1 TDD)
- **Files modified:** 8 (1 novo)

## Accomplishments

- `scopedId` e `unscopedId` no nucleo; o hid fora de `^[A-Za-z0-9_-]{8,64}$` e o id vazio lancam erro; ids antigos sem prefixo voltam intactos.
- `firestore.rules`: `households/{hid}` com `get` so do proprio hid e sem escrita; criacao de settings exige id igual ao hid, e de limitAlerts e vintemInsights exige o prefixo do hid do token; read, update e delete de documentos existentes ficam como estavam (o casal atual mantem settings/main e os ids antigos).
- `firestore.rules.pre-fase8` guarda as regras anteriores; `firebase.rollback.json` aponta para ele e um teste proibe regra aberta no alvo do rollback.
- Coleções `invites`, `householdSecrets` e `accountDeletions` entram nas guardas do servidor (negadas por padrao, ausentes das regras).
- `household.js` ganhou `normalizeHousehold`, `isSolo`, `genderFor`, `householdDefaults`, `resolveSettingsSource` e `validateProfileInput`; os padroes de grupo novo sao neutros (tom suave, sem os nomes nem o tom do casal).
- Provado que `limitEvents`, `spontaneousEvent` e `dueEvent` de dois grupos nunca geram o mesmo id e comecam pelo hid.

## Task Commits

1. **Task 1: Tracer do id com dono, do nucleo as regras com dois grupos** - `ae92102a` (feat)
2. **Task 2: Rollback seguro e guardas das colecoes do servidor** - `d14458ec` (feat)
3. **Task 3: Perfil do grupo, genero e padroes neutros no nucleo** - `c7799d4e` (feat)

O intervalo medido `plan_head_before..HEAD` tem 4 commits porque inclui `36dfccf3` ("save"), um commit manual do dono feito entre as Tasks 2 e 3 (docs das fases 7 e 7.1, `test/static/phase7-final.test.js` e `.env.local`; nenhum arquivo de `files_modified` deste plano).

## Edicoes nos testes antigos (contrato novo)

Todas em `test/rules/matrix.test.js`; nenhuma asserção de isolamento entre grupos foi relaxada:

- "get de settings/main inexistente" passou a "get de settings do proprio hid inexistente: permitido para membro, negado para anonimo e sem claim; main antigo segue legivel".
- A criacao de settings/main pelo cliente deixou de existir: o main passa a ser semeado com as regras desligadas e o cliente cria settings/{hid}.
- Os ids de alerta e insight criados pelo cliente (ALERT_ID e INSIGHT_ID) ganharam o prefixo do hid; o id antigo sem prefixo segue atualizavel e apagavel.
- Em `test/static/firestore-config.test.js` so o teste do rollback foi reescrito (aponta para pre-fase8) e entrou o teste "nunca aponta para regras abertas"; `firestore.rules.legacy` fica como historico.
- Em `test/static/phase7-rules.test.js` e na matriz, SERVER_COLS ganhou as tres colecoes novas (as 13 do cliente e os 20 indices nao mudam).

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None.

## Verification

- `npm run test:core:tz` (UTC e Asia/Tokyo): 1334 passam, 0 falham (em UTC; household.test.js tambem 15/15 em Asia/Tokyo).
- `node --test test/static/firestore-config.test.js test/static/phase7-rules.test.js`: 13 passam, 0 falham.
- `npm run test:rules` (emulador): 19 passam, 0 falham.
- `npm run build` e `npm run lint`: verdes.

## Known Stubs

None.

## Threat Flags

None - as superficies novas (households, id restrito, rollback) sao exatamente as do threat_model do plano (T-08-05 a T-08-09).

## Next Phase Readiness

O contrato de isolamento esta fixado e testado, mas as regras nao foram publicadas: a publicacao e passo humano do plano 08-14 (com backup e rollback). Os planos 08-03 (servidor) e 08-04 (cliente) aplicam o contrato; nenhum segundo grupo pode existir antes de as regras estarem publicadas.

## Self-Check: PASSED

- Arquivos existem: shared/core/household.js, shared/core/household.test.js, firestore.rules, firestore.rules.pre-fase8, firebase.rollback.json.
- Commits ae92102a, d14458ec e c7799d4e constam no log.
