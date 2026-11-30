---
phase: 08-vis-o-do-casal-e-multiusu-rio
plan: 04
subsystem: cliente
tags: [multi-tenant, isolation, settings, localStorage, firestore-client]

requires:
  - phase: 08-vis-o-do-casal-e-multiusu-rio
    provides: scopedId, unscopedId, resolveSettingsSource, householdDefaults e regras com id com dono (08-02)
provides:
  - household.service.ts (leitura do perfil do grupo, cache por hid, permission-denied tratado como legado)
  - settings.service.ts por grupo (settings/{hid}; volta ao documento antigo so no casal legado)
  - alertas de limite e insights do Vintem gravados com hid + '__' + id logico
  - purgeLocalData e limpeza no logout e na troca de grupo
affects: [08-05, 08-14]

plan_head_before: 801cd509caa7010c6fff734810939c4ad1a2a0fa
actuals:
  tokens: 32000
  tasks: 3
  commits: 3

tech-stack:
  added: []
  patterns:
    - "O id do documento de settings sai de resolveSettingsSource (mesma funcao do servidor); o cliente nunca declara o id antigo"
    - "Grupo com perfil usa householdDefaults como base; so o casal legado usa DEFAULT_SETTINGS"
    - "Lista de alertas devolve id logico e docId real; mapa de modulo leva o id logico ao id real para marcar como lido"
    - "Chaves locais com dados so entram no purge por lista fechada, protegida por guarda estatica"

key-files:
  created:
    - src/services/household.service.ts
    - src/lib/localData.ts
    - test/static/phase8-isolation.test.js
  modified:
    - src/services/settings.service.ts
    - src/services/limitAlerts.service.ts
    - src/services/vintemInsights.service.ts
    - src/contexts/AuthContext.tsx
    - src/types/index.ts
    - test/static/owner-queries.test.js
    - test/static/phase4-persist.test.js
    - test/static/phase5-final.test.js

key-decisions:
  - "O id do documento antigo (casal legado) e obtido chamando resolveSettingsSource com um documento sem dono, nunca como literal no cliente"
  - "Leitura negada de um settings antigo inexistente (as regras negam get de id diferente do hid) vale como sem documento antigo"
  - "Sem ultimo grupo guardado (primeira abertura com esta versao) nao limpa nada: o casal atual mantem a linha de base"
  - "O cancelamento do push na saida espera no maximo 4 s e nunca trava o logout"

requirements-completed: [MULTI-01]

coverage:
  - id: D1
    description: "Configuracoes lidas e gravadas em settings/{hid}; casal legado volta ao documento antigo; grupo com perfil nunca le o documento antigo nem usa os padroes do casal"
    requirement: MULTI-01
    verification:
      - kind: unit
        ref: "test/static/phase8-isolation.test.js (settings.service escolhe o documento pela funcao do nucleo; nunca usa os padroes do casal; le o antigo so sem perfil e sem documento proprio)"
        status: pass
    human_judgment: false
  - id: D2
    description: "household.service so le; permission-denied vira legado e erro de rede sobe"
    requirement: MULTI-01
    verification:
      - kind: unit
        ref: "test/static/phase8-isolation.test.js (household.service so le, trata permission-denied e deixa o erro de rede subir)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Alertas e insights com id com dono; a transacao nunca le o id sem prefixo; lista devolve id logico para novos e antigos; marcar como lido usa o id real"
    requirement: MULTI-01
    verification:
      - kind: unit
        ref: "test/static/phase8-isolation.test.js (alertas: a transacao le e grava so o id com prefixo; insights: setDoc com id com prefixo)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Logout, troca de grupo e exclusao removem as chaves locais com dados e o FID; preferencias do aparelho ficam"
    requirement: MULTI-01
    verification:
      - kind: unit
        ref: "test/static/phase8-isolation.test.js (localData so remove e lista exatamente as chaves; as chaves batem com os modulos de origem; AuthContext cancela o push e limpa no logout e na troca)"
        status: pass
    human_judgment: false

duration: 1 sessao
completed: 2026-11-30
status: complete
---

# Phase 8 Plan 04: Isolamento do cliente por grupo Summary

**Configuracoes em settings/{hid} (escolha pela mesma funcao do servidor), alertas e insights com id hid + '__' + id logico e limpeza das chaves locais com dados no logout e na troca de grupo, tudo com o casal atual preservado.**

## Performance

- **Tasks:** 3 (1 tracer, 2 auto)
- **Files modified:** 11 (3 novos)

## Accomplishments

- `household.service.ts`: `getHousehold({ force })` normaliza o perfil de `households/{hid}`; ramo MOCK, cache da promessa por hid, `permission-denied` vira legado e qualquer outro erro sobe; falha nao fica no cache; `clearHouseholdCache()`. Nenhuma escrita.
- `settings.service.ts`: o documento vem de `resolveSettingsSource`. Grupo com perfil usa `settings/{hid}` e nunca le o antigo; casal legado sem documento proprio le o antigo (id obtido do nucleo, sem literal). Criacao usa `householdDefaults` (grupo com perfil) ou `DEFAULT_SETTINGS` (legado). `updateSettings`, `updatePersonConfig` e `updateCategoryDefs` resolvem o documento antes de gravar e usam `settingsRef()`.
- `limitAlerts.service.ts`: a transacao le e grava so `scopedId(ownerId(), id)`; a lista devolve `id` logico (`unscopedId`) e `docId` real; `markLimitAlertRead` usa o id real (mapa da lista) ou o id com prefixo.
- `vintemInsights.service.ts`: `setDoc` com `scopedId(hid, s.id)`; leitura devolve o id logico; chaves de "ja gravado" seguem com o id logico.
- `localData.ts`: `purgeLocalData()` remove por prefixo ou nome exato `oinc:usadas:v1:`, `vintem:baseline:v1:`, `vintem:written:v1:`, `vintem:seen:v1:`, `oinc:rejeitadas:v1`, `coinc:push:fid`, `coinc:push:off` e, na sessao, `vintem:recent:v1`. Busca em `src` confirmou que nao ha outra chave com dados. Tema, onboarding e modo do calendario ficam.
- `AuthContext`: `signOut` cancela o registro de push (FID local, prazo de 4 s, melhor esforco), limpa os dados locais e o cache do perfil e so entao sai. Na troca de grupo (`coinc:ultimo-hid:v1` diferente do hid do login) limpa antes de `setScope` e `setUser`.
- `test/static/phase8-isolation.test.js` (18 testes) guarda tudo acima.

## Task Commits

1. **Task 1 (tracer): configuracoes por grupo** - `982608fa` (feat)
2. **Task 2: alertas de limite e insights com id com dono** - `df337344` (feat)
3. **Task 3: limpeza das chaves locais no logout e na troca de conta** - `51002527` (feat)

O intervalo medido `plan_head_before..HEAD` tem 4 commits porque inclui `4b55e2ec` (plano 08-03, executado em paralelo na mesma arvore); os commits deste plano sao 3.

## Edicoes em testes antigos (contrato novo)

Nenhuma asserção de isolamento foi relaxada; o plano dava `owner-queries.test.js` como falha se editado, mas nao havia como evitar (ver desvio 1).

- `test/static/owner-queries.test.js`: passa a esperar 14 services com Firestore e reconhece `household` como service somente leitura (sem consulta nem gravacao para guardar; a guarda exige que nao exista nenhum verbo de escrita).
- `test/static/phase4-persist.test.js`: as duas expressoes do `setDoc` de insight passam a esperar `scopedId(hid, s.id)`.
- `test/static/phase5-final.test.js`: o conjunto fechado de chaves `coinc:` ganha `coinc:ultimo-hid:v1`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Bloqueio] owner-queries.test.js nao aceitava um service somente leitura**
- **Found during:** Task 1
- **Issue:** `household.service.ts` e um service com Firestore e 0 consultas/gravacoes; a guarda exige verificacoes > 0 (ou, sem Firestore, a palavra Authorization) e fixa a contagem em 13. Sem editar a guarda era impossivel cumprir o plano (service chamado `household.service.ts`, so leitura).
- **Fix:** conjunto `READ_ONLY` com `household`, contagem 14 e verificacao de que nao ha escrita nele; todo o restante da guarda segue igual.
- **Files modified:** test/static/owner-queries.test.js
- **Commit:** 982608fa

**2. [Rule 3 - Bloqueio] Duas guardas antigas fixavam o formato antigo do id e das chaves**
- **Found during:** Tasks 2 e 3
- **Issue:** `phase4-persist.test.js` exigia `doc(db, COL, s.id)` e `phase5-final.test.js` fixa o conjunto de chaves `coinc:`; o plano exige o id com prefixo e a chave `coinc:ultimo-hid:v1`.
- **Fix:** ajustes minimos descritos acima.
- **Commits:** df337344, 51002527

**Total:** 2 desvios (ambos Rule 3), sem mudanca de escopo.

## Verification

- `npm run test:static`: 833 passam, 0 falham.
- `node --test test/static/phase8-isolation.test.js test/static/owner-queries.test.js test/static/phase3-gaps.test.js test/static/no-legacy-auth.test.js`: verdes, sem editar phase3-gaps nem no-legacy-auth.
- `npm run build` e `npm run lint`: verdes.

## Known Stubs

None.

## Threat Flags

None - as superficies sao as do threat_model (T-08-16 a T-08-20). `coinc:ultimo-hid:v1` guarda so o id do grupo, sem dado financeiro.

## Notas para os proximos planos

- Nao rodei o emulador: nao ha teste de integracao do cliente com o Firestore neste plano; o contrato do servidor e das regras foi provado no 08-02.
- A criacao de `settings/{hid}` por um casal legado sem nenhum documento usa `DEFAULT_SETTINGS` (como antes), mas agora no id `{hid}`, o unico que as regras deixam criar.
- STATE.md e ROADMAP.md nao foram atualizados por este executor para nao disputar a arvore com o 08-03 (paralelo); ficam para o orquestrador.

## Self-Check: PASSED

- Arquivos existem: src/services/household.service.ts, src/lib/localData.ts, test/static/phase8-isolation.test.js.
- Commits 982608fa, df337344 e 51002527 constam no log.
