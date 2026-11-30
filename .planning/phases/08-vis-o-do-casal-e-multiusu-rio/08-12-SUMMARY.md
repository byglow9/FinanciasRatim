---
phase: 08-vis-o-do-casal-e-multiusu-rio
plan: 12
subsystem: server
tags: [exclusao-de-conta, firebase-auth, firestore, pluggy, multi-tenant, emulador, node-test]

requires:
  - phase: 08-vis-o-do-casal-e-multiusu-rio
    provides: "pluggyFor(hid) e runExclusive na fila do sync (08-09); politica de exclusao escrita (08-11-DECISION.md)"
provides:
  - server/src/account-delete.js com ACCOUNT_COLLECTIONS, createAccountService, createAccountRouter e createAccountFeature
  - "GET /api/account ({ canDelete, scenario }) e POST /api/account/delete ({ confirm: 'APAGAR' }, resposta 202)"
  - "req.owner.authTime em requireOwner"
  - colecao accountDeletions/{uid}, so do servidor
affects: [08-13, 08-14]

plan_head_before: d776665873383954a46a4c797f7e166819842815
estimate:
  tokens: 85000
  tasks: 4
actuals:
  tokens: 17800
  tasks: 4
  commits: 7

tech-stack:
  added: []
  patterns:
    - "Tabela unica de colecoes por escopo; toda consulta de exclusao passa por scopedQuery, que comeca por ownerId igual ao hid"
    - "Job idempotente com estado em accountDeletions (running, sweep-pending, blocked), retomado na subida e a cada 10 minutos"
    - "Cenario decidido pelo perfil no pedido e conferido de novo na hora de rodar"

key-files:
  created:
    - server/src/account-delete.js
    - server/test/account-delete.test.js
    - server/test/emu/account-delete.test.js
  modified:
    - server/src/auth.js
    - server/src/index.js

key-decisions:
  - "Portao da Task 1 (D-10): o dono escolheu 'recomendada' (o compartilhado fica com quem permanece, o ultimo membro apaga tudo, a conta do OWNER_HID nunca sai pela interface); os dois pontos da secao 7 foram aceitos; sem ajustes"
  - "Falha da Pluggy ao remover um item mantem a conexao e o job em running; na terceira tentativa (e na varredura) segue em melhor esforco"
  - "O cenario e conferido de novo na execucao: ganhou par, nunca apaga o compartilhado; o par saiu enquanto o pedido esperava, vira ultimo membro"
  - "Se o lugar da conta ja e de outra pessoa, a retomada e a varredura nao apagam dados; so a conta antiga do Auth sai"

requirements-completed: [MULTI-01]

coverage:
  - id: D1
    description: "A propria pessoa pede a exclusao com login recente, token revogavel e APAGAR; dono e grupo sem households sao recusados; 202 antes de apagar"
    requirement: MULTI-01
    verification:
      - kind: unit
        ref: "server/test/account-delete.test.js (rota de exclusao de conta)"
        status: pass
      - kind: integration
        ref: "server/test/emu/account-delete.test.js (tracer: ultimo membro do grupo)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Ultimo membro apaga tudo do grupo; quem sai com o par ficando apaga so o que e dela; outro grupo intacto"
    requirement: MULTI-01
    verification:
      - kind: integration
        ref: "server/test/emu/account-delete.test.js (tracer; pessoa que sai com o par ficando)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Retomada apos falha e reinicio, varredura de 65 minutos, espera do sync em andamento e os dois do casal pedindo juntos"
    requirement: MULTI-01
    verification:
      - kind: integration
        ref: "server/test/emu/account-delete.test.js (retomada, varredura e fila do sync)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Colecao nova sem classificacao faz a guarda de cobertura falhar"
    requirement: MULTI-01
    verification:
      - kind: unit
        ref: "server/test/account-delete.test.js (guarda de cobertura da tabela de exclusao)"
        status: pass
    human_judgment: false

duration: 2 sessoes
completed: 2026-11-30
status: complete
---

# Phase 8 Plan 12: Exclusao de conta no servidor Summary

**Exclusao de conta no servidor, idempotente e retomavel, com escopo estrito por ownerId, cenarios de ultimo membro e de par que fica, fila do sync, segunda varredura e guarda de cobertura das colecoes. So rodou no emulador.**

## Resposta do dono (Task 1, portao de decisao)

Opcao **recomendada**: manter o compartilhado com quem fica; o ultimo membro apaga tudo; a conta do dono (`OWNER_HID`) nao e apagada pela interface. Os dois pontos em aberto da secao 7 foram aceitos como estao. Sem ajustes. Registrada em `08-11-DECISION.md` (commit `7526deb7`). A implementacao segue essa politica.

## Accomplishments

- `account-delete.js`: tabela `ACCOUNT_COLLECTIONS`, job em ordem fixa (revogar tokens, push, itens na Pluggy e conexoes, dados em lotes de ate 400, segredo e perfil, Auth por ultimo), tudo em `runExclusive`.
- `auth.js`: `requireOwner` guarda `authTime`. `index.js`: feature montada em `/api/account`; `start()` retoma na subida e a cada 10 minutos.
- Contrato para o 08-13: `GET /api/account` devolve `scenario` `ultimo`, `par-continua` ou `bloqueado`; `POST /api/account/delete` responde 202 `{ ok: true }`, 400 `Confirmacao invalida`, 401 `Reautenticacao necessaria`, 403 `Sem acesso` ou 500 `Erro interno`.

## Task Commits

1. **Task 1: portao de decisao** - `7526deb7`
2. **Task 2 (tracer): ultimo membro, do pedido a conta de Auth** - `b99fa810`
3. **Task 3: pessoa que sai com o par ficando** - `4534b265` (testes; o comportamento ja entrou no `b99fa810`)
4. **Task 4: retomada, varredura, fila do sync e guarda de cobertura** - `fab21320`

`plan_head_before..HEAD` mostra 7 commits porque inclui 3 do plano 08-10 executados no meio (`e8af3921`, `e91afdfa`, `47cdc31c`); os deste plano sao 4. A execucao foi retomada no meio da Task 4, com os testes ainda sem commit.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Os dois do casal pedindo quase juntos deixavam dados orfaos**
- **Found during:** Task 4
- **Issue:** os dois pedidos nasciam `par-continua`; o compartilhado e as credenciais do banco ficavam sem nenhum membro para apagar.
- **Fix:** o cenario e recalculado na execucao pelo perfil; sem o par, vira `ultimo` (cenario B da politica). Sem perfil, vale o cenario gravado. Teste no emulador falhou antes e passa depois.
- **Files modified:** server/src/account-delete.js, server/test/emu/account-delete.test.js
- **Commit:** fab21320

**2. [Rule 1 - Bug] Retomada podia apagar dados de quem ja ocupava o lugar**
- **Found during:** Task 4
- **Issue:** a varredura conferia o lugar, mas a retomada de um job `running` nao.
- **Fix:** se `members.{pessoa}` tem outro uid, nenhum dado e apagado; so a conta antiga do Auth sai.
- **Files modified:** server/src/account-delete.js, server/test/emu/account-delete.test.js
- **Commit:** fab21320

## Deferred Issues

Os dois itens abaixo pedem mudanca em arquivo fora de `files_modified`; a regra do plano limita o commit a esses arquivos, entao nao foram alterados.

**1. `npm run test:static` com 1 falha causada por este plano (863 de 866 passam, 1 falha).**
- Teste: `test/static/fixed-expense-manual.test.js`, "servidor e nucleo compartilhado nao mencionam contas fixas" (guarda D-02).
- Causa: `server/src/account-delete.js` precisa citar `fixedExpenses` e `fixedExpensePayments` para apaga-las (politica aprovada). Falha desde `b99fa810`.
- Proposta: aceitar `server/src/account-delete.js` como segunda excecao documentada e acrescentar uma guarda de que ele so apaga nessas colecoes (nenhum `batch.set`, `batch.update`, `batch.create` ou `.add(`).

**2. Cache do cliente Pluggy depois de apagar as credenciais.**
- `server/src/pluggy-pool.js` guarda o cliente em memoria por hid; a exclusao apaga `householdSecrets/{hid}` sem invalidar esse cache.
- Efeito: no cenario em que o par fica sem conexao, ele ainda ve o banco como configurado e pode usar as credenciais apagadas ate o servidor reiniciar. Achado por leitura do codigo, sem teste.
- Proposta: `forget(hid)` no pool, injetado em `createAccountFeature` e chamado quando o segredo e apagado.

### Resolvidos depois do plano (autorizado pelo dono)

- Item 1: `b63bfaf2` aceita `account-delete.js` como segunda excecao da guarda D-02 e acrescenta a guarda de que ele so apaga contas fixas e pagamentos.
- Item 2: `84d82e7e` cria `forget(hid)` no pool e o chama (`forgetPluggy`, agora obrigatorio) sempre que a exclusao apaga `householdSecrets`; uma leitura do segredo ja em andamento nao volta para o cache. Os testes novos falham sem a correcao.
- Rodada depois das correcoes: `test:static` 878 passam, 0 falham, 2 pulados; `test:server` 636 passam; `test:emu` 254 passam; `lint` sem avisos. So no emulador, sem publicar.

## Riscos residuais

- Um convite de par aceito nos poucos segundos em que a exclusao do ultimo membro ja roda nao e bloqueado (o aceite nao passa pela fila).
- Escritas fora da fila (push depois do sync, conexao nova por sessao antiga) dependem da segunda varredura.

## Verification

- `npm run test:server`: 634 passam, 0 falham.
- `npm run test:emu` (rodada completa antes do commit da Task 4): 252 passam, 0 falham.
- `npm run test:core`: 1342 passam. `npm run test:rules`: 19 passam.
- `npm run test:static`: 863 passam, **1 falha** (Deferred Issues 1).
- `npx eslint` nos cinco arquivos do plano: sem avisos.
- Guarda de cobertura conferida com um arquivo temporario usando uma colecao nova: o teste falhou; o arquivo foi removido.

## Known Stubs

None.

## Threat Flags

None - as superficies novas (`/api/account`, `accountDeletions`) sao as do threat_model.

## Passos humanos pendentes

Nada foi publicado nem executado em producao. A publicacao e a conferencia com conta descartavel ficam no plano 08-14.

## Self-Check: PASSED

Arquivos criados e commits 7526deb7, b99fa810, 4534b265 e fab21320 conferidos. A falha em `test:static` (Deferred Issues 1) foi resolvida depois, em `b63bfaf2`.
