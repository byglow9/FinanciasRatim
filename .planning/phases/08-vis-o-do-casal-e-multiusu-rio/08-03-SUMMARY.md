---
phase: 08-vis-o-do-casal-e-multiusu-rio
plan: 03
subsystem: server
tags: [multi-tenant, settings, firestore, migration, backup, node-test]

requires:
  - phase: 08-vis-o-do-casal-e-multiusu-rio
    provides: "resolveSettingsSource, normalizeHousehold, unscopedId, NEUTRAL_TONE e PENDING_PARTNER_NAME no nucleo (08-02)"
provides:
  - server/src/household.js com loadHousehold, settingsFor, toneOf e tabNamesOf
  - os tres leitores de configuracoes do servidor (sync, push/repo e ai/snapshot) por grupo
  - ids logicos de alertas silenciosos e insights lidos pelo servidor
  - server/scripts/migrate-settings.js (simulacao por padrao) e export-firestore.js --hid
affects: [08-06, 08-14]

plan_head_before: 88e92afd4deaf259ec7009c6ddcab84ee26d0e5e
actuals:
  tokens: 45000
  tasks: 3
  commits: 3

tech-stack:
  added: []
  patterns:
    - "Servidor le configuracoes por um helper unico (settingsFor) que confere o dono; a regra de escolha e a mesma do cliente (resolveSettingsSource)"
    - "Grupo com households/{hid} nunca le settings/main; o casal legado le o main so com o dono conferido"
    - "Migracao de dados em dois passos: simulacao por padrao, --apply com copia recente, create sem sobrescrever"

key-files:
  created:
    - server/src/household.js
    - server/scripts/migrate-settings.js
    - server/test/household.test.js
    - server/test/emu/migrate-settings.test.js
  modified:
    - server/src/push/repo.js
    - server/src/sync.js
    - server/src/ai/snapshot.js
    - server/scripts/export-firestore.js
    - server/test/ai-snapshot.test.js
    - server/test/emu/ai-snapshot.test.js
    - server/test/emu/export-import.test.js

key-decisions:
  - "load do snapshot devolve household ao lado de tone e tabNames (o plano 08-06 usa)"
  - "A contagem de leituras do snapshot passa a ser honesta: o casal legado le tres documentos de configuracao (perfil, settings/{hid} e main) em vez de um"
  - "exportAll com hid filtra por consulta de igualdade em ownerId (sem indice novo) e omite colecoes vazias"
  - "O script de migracao exige copia que traga a colecao settings e recusa grupo com households"

requirements-completed: [MULTI-01, MULTI-02]

coverage:
  - id: D1
    description: "O servidor le configuracoes por grupo em um unico helper; grupo novo nunca le settings/main e o casal legado segue com os padroes de hoje"
    requirement: MULTI-01
    verification:
      - kind: unit
        ref: "server/test/household.test.js (casal legado, grupo novo sem leitura do main, dono errado, tom e nomes invalidos, documento malformado, readSettings)"
        status: pass
      - kind: integration
        ref: "server/test/emu/ai-snapshot.test.js, sync.test.js e push-tick.test.js passam sem mudar a expectativa do casal legado (so a contagem de leituras mudou)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Insights e alertas lidos pelo servidor voltam ao id logico; dois grupos de mesma categoria e ciclo nao se misturam"
    requirement: MULTI-01
    verification:
      - kind: unit
        ref: "server/test/ai-snapshot.test.js#snapshot: grupos separados (fase 8) e server/test/household.test.js#readSilentAlertIds"
        status: pass
    human_judgment: false
  - id: D3
    description: "migrate-settings copia so com --hid, simula por padrao, exige copia recente, nunca sobrescreve nem altera o main e repetir nao escreve"
    requirement: MULTI-02
    verification:
      - kind: integration
        ref: "server/test/emu/migrate-settings.test.js (9 casos: simulacao, backup, hid, repeticao, outro dono, conflito, households, outro grupo, sem main)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Backup filtrado por grupo traz so documentos do hid; sem --hid o comportamento e o de antes e o script avisa"
    requirement: MULTI-02
    verification:
      - kind: integration
        ref: "server/test/emu/export-import.test.js#exportAll com hid leva so os documentos do grupo"
        status: pass
    human_judgment: false

duration: 35min
completed: 2026-11-30
status: complete
---

# Phase 8 Plan 03: Isolamento do servidor por grupo Summary

**Helper unico settingsFor para os tres leitores de configuracoes do servidor (sync, push e IA), padroes neutros para grupo com perfil, ids logicos de alertas e insights, migrate-settings.js seguro por padrao e backup filtrado por grupo.**

## Accomplishments

- `server/src/household.js`: `loadHousehold`, `settingsFor` (perfil e `settings/{hid}` em paralelo; `settings/main` so quando nao ha perfil, com o dono conferido pela regra do nucleo), `toneOf` e `tabNamesOf`.
- Grupo com `households/{hid}` recebe tom suave e os nomes do proprio perfil (par pendente com "Aguardando"); o casal legado segue com `sem-filtro`, `Nirigue` e `Nirigua`. Teste que falha se `settings/main` for lido para grupo com perfil.
- `push/repo.js` (`readSettings`), `sync.js` (`getAppCategories`) e `ai/snapshot.js` (`fetchSettings`) usam o helper; `readSettings` devolve as chaves antigas mais `household`, e `load` do snapshot devolve `household` junto de `tone` e `tabNames`.
- `readSilentAlertIds` e `fetchInsights` devolvem o id logico com `unscopedId` (documentos novos com prefixo do hid e antigos sem).
- `migrate-settings.js`: `--hid` obrigatorio, simulacao por padrao, `--apply` exige `--backup` recente com a colecao `settings`, copia com `create` (nunca sobrescreve), nunca altera nem apaga o `main`, recusa grupo com `households`, conflito vira linha de relatorio, repetir nao escreve. Relatorio so com contagens e presenca de campos.
- `export-firestore.js --hid`: `exportAll(db, { hid })` filtra por `ownerId` (consulta de igualdade, sem indice novo) e omite colecoes vazias; sem `--hid` avisa que o arquivo traz todos os grupos.

## Task Commits

1. **Task 1 (tracer): configuracoes por grupo no servidor com settingsFor** - `801cd509`
2. **Task 2: categorias, snapshot da IA e marcadores por grupo** - `4b55e2ec`
3. **Task 3: script de migracao de settings e backup filtrado** - `3ad88da5`

O intervalo `plan_head_before..HEAD` mostra 6 commits porque inclui 3 commits do plano 08-04 (execucao concorrente na mesma arvore: `982608fa`, `df337344`, `51002527`); os commits deste plano sao 3.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Contagem de leituras do snapshot no teste de emulador**
- **Found during:** Task 2
- **Issue:** `server/test/emu/ai-snapshot.test.js` ("a contagem de leituras bate com o numero de documentos lidos") fixava 1 leitura de configuracao. Com `settingsFor` o casal legado le tres documentos (perfil, `settings/{hid}` e `main`; documento ausente tambem conta como leitura no Firestore). A expectativa antiga descrevia a implementacao anterior; manter a contagem em 1 tornaria o numero falso e esconderia custo de cota.
- **Fix:** expectativa do teste atualizada de 1 para 3 leituras de configuracao, com comentario explicando. Nenhuma outra expectativa do casal legado (sync, push-tick, ai-snapshot, ai-speech, push-events) mudou.
- **Files modified:** server/test/emu/ai-snapshot.test.js
- **Commit:** 4b55e2ec

Fora isso, plano executado como escrito. Diferenca de regra conhecida: o main com `ownerId` nulo (campo presente e nulo) deixa de valer para o legado, porque o nucleo (`resolveSettingsSource`, 08-02) so aceita dono ausente (`undefined`) ou igual ao hid; o main real do casal tem `ownerId` desde o backfill da fase 1.

## Verification

- `npm run test:server`: 541 passam, 0 falham.
- `npm run test:emu`: 212 passam, 0 falham (inclui migrate-settings, export-import, sync, push-tick e ai-snapshot).
- `npm run test:core:tz` (UTC e Asia/Tokyo): 1334 passam, 0 falham em cada fuso.

## Known Stubs

None.

## Threat Flags

None - superficies cobertas pelo threat_model (T-08-11 a T-08-15). Nenhum comando de producao foi executado; a migracao real do `settings/main` e passo humano do plano 08-14.

## Next Phase Readiness

O servidor ja le por grupo e o casal atual segue identico. A copia de `settings/main` para `settings/{hid}` ainda nao foi feita em producao: ensaiar com `node server/scripts/migrate-settings.js --hid <hid>` (simulacao) e aplicar com `--apply --backup <arquivo>` no plano 08-14, depois de publicadas as regras do 08-02.

## Self-Check: PASSED

- Arquivos existem: server/src/household.js, server/scripts/migrate-settings.js, server/test/household.test.js, server/test/emu/migrate-settings.test.js.
- Commits 801cd509, 4b55e2ec e 3ad88da5 constam no log.
