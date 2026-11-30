---
phase: 08-vis-o-do-casal-e-multiusu-rio
plan: 09
subsystem: server
tags: [pluggy, credenciais, aes-256-gcm, multi-tenant, webhook, hmac, sync, node-test]

requires:
  - phase: 08-vis-o-do-casal-e-multiusu-rio
    provides: "OWNER_HID obrigatorio no servidor e hid vindo so do token (08-05)"
provides:
  - server/src/secrets.js com parseKey, keyId, seal e open (AES-256-GCM, IV por gravacao, AAD pluggy:v1:{hid}, chave atual e anterior)
  - server/src/pluggy-pool.js com createPluggyPool (pluggyFor, status, save, clear) e asResolver
  - rotas GET, PUT e DELETE /api/bank/credentials
  - syncAll e syncItem por dono (resolvedor), runExclusive na fila unica do sync
  - webhook por grupo POST /webhooks/pluggy/h/:hid/:sig (HMAC-SHA256 por hid)
affects: [08-10, 08-13, 08-14]

plan_head_before: 23da0ccb7a5be8ff9df49e13d8825fc0aef955b7
actuals:
  tokens: 21000
  tasks: 3
  commits: 7

tech-stack:
  added: []
  patterns:
    - "Resolvedor assincrono pluggyFor(hid) que devolve NULO (nunca o cliente do dono) para quem nao tem segredo; asResolver mantem as chamadas antigas com um cliente fixo"
    - "Segredo por grupo em householdSecrets/{hid} cifrado com AAD ligado ao hid; erro de abertura sempre com o mesmo codigo fixo"
    - "Rotas de credenciais com tratador proprio que loga so o codigo; tratador final do app sem eco de corpo malformado"
    - "Webhook por grupo autenticado pela assinatura HMAC do hid na URL, conferida em tempo constante, mais o ownerId do documento da conexao"

key-files:
  created:
    - server/src/secrets.js
    - server/src/pluggy-pool.js
    - server/test/secrets.test.js
    - server/test/pluggy-pool.test.js
  modified:
    - server/src/app.js
    - server/src/sync.js
    - server/src/webhook.js
    - server/src/index.js
    - server/scripts/card-history.js
    - server/test/app.test.js
    - server/test/webhook.test.js
    - server/test/emu/sync.test.js
    - server/test/emu/card-history.test.js
    - server/test/push-tick.test.js

key-decisions:
  - "pluggyFor devolve o cliente do ambiente so para OWNER_HID; sem segredo legivel (ausente, chave errada, AAD de outro grupo, ownerId diferente) devolve nulo"
  - "save valida formato, prova a credencial chamando createConnectToken e so entao grava; recusa do SDK so vira pluggy-rejected para 4xx de autenticacao, falha de rede ou 5xx vira pluggy-unavailable (502)"
  - "clear (DELETE /api/bank/credentials) apaga itens na Pluggy (melhor esforco), conexoes e segredo; recusa o OWNER_HID para o dono nunca apagar o banco por esta rota"
  - "Conexao sem credencial grava lastSyncError fixo 'Credenciais do banco ausentes' e devolve skipped: 'sem-credenciais' no resumo; conexao sem ownerId segue com o erro de dono ausente de antes"
  - "O eventId do webhook por grupo e conferido por hid (hid + eventId), para um grupo nao consumir o reenvio de outro"

requirements-completed: []

coverage:
  - id: D1
    description: "Cada grupo digita as credenciais da Pluggy; o servidor valida na Pluggy, guarda cifrado (AES-256-GCM, IV aleatorio, AAD por hid) em householdSecrets/{hid} e nunca devolve o segredo"
    requirement: MULTI-02
    verification:
      - kind: unit
        ref: "server/test/secrets.test.js (ida e volta, AAD de outro hid, tag adulterada, chave errada, rotacao, ausencia de texto claro)"
        status: pass
      - kind: unit
        ref: "server/test/pluggy-pool.test.js (save valida antes de gravar, rejeicao nao grava, formato, freio 5 por 10 min, status sem segredo)"
        status: pass
      - kind: integration
        ref: "server/test/app.test.js#TRACER: o grupo B grava as credenciais cifradas e recebe o connect token criado com o cliente dele"
        status: pass
    human_judgment: false
  - id: D2
    description: "O cliente do dono nunca atende outro hid; pluggyFor devolve nulo sem segredo e o connect token, a conexao, a reconexao, a sincronizacao e a remocao respondem 409 sem configuracao"
    requirement: MULTI-02
    verification:
      - kind: unit
        ref: "server/test/pluggy-pool.test.js#o dono recebe o cliente do ambiente e os demais sem segredo recebem NULO"
        status: pass
      - kind: integration
        ref: "server/test/app.test.js (409 sem configuracao em connect-token, reconexao e conexoes; resolvedor entregue ao sync)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Sincronizacao por conexao usa o cliente do proprio dono (agendada, manual e webhook); conexao sem credencial vira erro fixo sem derrubar os outros grupos; conectar banco e opcional (D-08)"
    requirement: MULTI-02
    verification:
      - kind: integration
        ref: "server/test/emu/sync.test.js (credenciais por dono; sem credencial vira erro fixo; syncItem sem credencial; sem dono; runExclusive na mesma fila)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Nenhuma resposta, log ou erro leva o segredo, o client ID, a chave, o corpo ou a mensagem crua; o 500 generico responde so Erro interno; corpo JSON malformado nao ecoa o segredo"
    requirement: MULTI-02
    verification:
      - kind: integration
        ref: "server/test/app.test.js#nenhuma resposta nem log contem o segredo (inclui JSON quebrado e erro do SDK) e o erro 500 nao devolve a mensagem crua"
        status: pass
    human_judgment: false
  - id: D5
    description: "Webhook por grupo com HMAC por hid em tempo constante: assinatura errada ou de outro hid 401, item de outro grupo ignorado, reenvio sincroniza uma vez, hid da URL manda no dono; rota do dono inalterada; connect token do grupo leva clientUserId hid:pessoa e webhookUrl; sem WEBHOOK_URL_KEY ou PUBLIC_SERVER_URL fica so o polling"
    requirement: MULTI-02
    verification:
      - kind: unit
        ref: "server/test/webhook.test.js (webhookSignature, signatureMatches, buildWebhookUrl)"
        status: pass
      - kind: integration
        ref: "server/test/app.test.js#POST /webhooks/pluggy/h/:hid/:sig (webhook por grupo) e connect token de grupo com webhookUrl"
        status: pass
    human_judgment: false
  - id: D6
    description: "card-history recusa --hid diferente de OWNER_HID quando a variavel existe, sem abrir nada"
    requirement: MULTI-02
    verification:
      - kind: integration
        ref: "server/test/emu/card-history.test.js#com OWNER_HID no ambiente recusa --hid de outro grupo sem abrir nada"
        status: pass
    human_judgment: false

duration: 1 sessao
completed: 2026-11-30
status: complete
---

# Phase 8 Plan 09: Banco por grupo no servidor Summary

**Credenciais da Pluggy por grupo cifradas com AES-256-GCM (AAD por hid), resolvedor `pluggyFor(hid)` que nunca cai no cliente do dono, sincronizacao e webhook por dono (HMAC por hid) e banco opcional, sem pacote novo.**

## Accomplishments

- `secrets.js`: `seal` e `open` com IV aleatorio de 12 bytes por gravacao, tag de 16 bytes e AAD `pluggy:v1:{hid}`; `open` tenta a chave atual e depois a anterior e lanca sempre o codigo fixo `secret-open-failed`.
- `pluggy-pool.js`: `pluggyFor`, `status`, `save`, `clear` e `asResolver`. `save` recusa o dono, valida o formato, exige a chave de cifra (`secrets-disabled`), aplica o freio de 5 tentativas por 10 minutos por hid, prova a credencial com `createConnectToken()` e so entao grava `{ ownerId, v, kid, iv, tag, data, updatedAt }` e troca o cache.
- `app.js`: `GET`, `PUT` e `DELETE /api/bank/credentials` com tratador proprio (so codigos), connect token, conexao, reconexao, sincronizacao e remocao pelo cliente do hid (409 `Banco nao configurado` sem credencial; o DELETE da conexao ainda apaga o documento), `handle` generico devolvendo so `Erro interno` e tratador final sem eco de corpo malformado.
- `sync.js`: `syncAll` e `syncItem` resolvem o cliente pelo `ownerId` de cada conexao; sem credencial a conexao recebe `lastSyncError` fixo e o resumo traz `skipped: 'sem-credenciais'`, e a rodada segue. `runExclusive(fn)` entra na mesma fila `tail`.
- `index.js`: `SECRETS_KEY` e `SECRETS_KEY_PREVIOUS` opcionais (chave ausente ou invalida desliga so as credenciais por grupo, com aviso sem o valor), pool com o `PluggyClient` do ambiente como cliente do `OWNER_HID`, agendador com `bank.pluggyFor`, `WEBHOOK_URL_KEY` e `PUBLIC_SERVER_URL` opcionais.
- `webhook.js`: `webhookSignature`, `signatureMatches` (tempo constante, lista de chaves para rotacao) e `buildWebhookUrl`; rota `POST /webhooks/pluggy/h/:hid/:sig` que responde 200 antes de processar e so sincroniza item cujo `ownerId` e o hid da URL. Connect token de grupo leva `clientUserId` `hid:pessoa` e `webhookUrl`; o do dono nao mudou.
- `card-history.js`: com `OWNER_HID` no ambiente recusa `--hid` diferente, antes de abrir qualquer coisa.

## Task Commits

1. **Task 1 (tracer): credenciais por grupo cifradas ate o connect token do grupo** - `8a4295b0`
2. **Task 2: sincronizacao, conexoes e agendador por dono, remocao de credenciais e erro sem vazamento** - `e4c8c09e`
3. **Task 3: webhook por grupo, webhookUrl no connect token e recusa de hid alheio no card-history** - `55da70fc`

O intervalo `plan_head_before..HEAD` mostra 7 commits porque inclui 4 commits dos planos 08-07 e 08-08 (execucao concorrente na mesma arvore: `51c946ee`, `4af24ccd`, `e34fb373`, `fc59ea05`); os commits deste plano sao 3.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] Tratador final sem eco de corpo malformado**
- **Found during:** Task 1
- **Issue:** um JSON quebrado enviado ao `PUT /api/bank/credentials` cai no tratador padrao do Express, que devolve o trecho do corpo na mensagem do parser e o escreve no console (com o segredo digitado).
- **Fix:** ultimo `app.use` do `createApp` responde texto fixo (400 `Dados invalidos`, 413, 500 `Erro interno`) e loga so o tipo do erro. Teste envia JSON quebrado com o segredo e confere resposta e log.
- **Files modified:** server/src/app.js, server/test/app.test.js
- **Commit:** 8a4295b0

**2. [Rule 2 - Missing critical] Falha de rede nao e recusa das credenciais**
- **Found during:** Task 1
- **Issue:** tratar todo erro do SDK como `pluggy-rejected` (422 "Pluggy recusou as credenciais") diria ao usuario que as credenciais estao erradas quando a Pluggy so esta fora do ar.
- **Fix:** 4xx de autenticacao (400, 401, 403, 404, 422) vira `pluggy-rejected`; o resto (rede, tempo esgotado, 5xx) vira `pluggy-unavailable`, resposta 502 `Pluggy indisponivel` (codigo fora da lista do plano; o cliente 08-13 pode tratar como erro generico).
- **Files modified:** server/src/pluggy-pool.js, server/src/app.js
- **Commit:** 8a4295b0

**3. [Rule 3 - Blocking] Guarda estatica do index.js**
- **Found during:** Task 2
- **Issue:** `server/test/push-tick.test.js` confere por regex o texto `sync.syncAll(db, pluggy)` no agendador; o agendador agora passa `bank.pluggyFor`.
- **Fix:** so o padrao da regex mudou para `sync.syncAll(db, bank.pluggyFor)`; a garantia (agendador chama o sync envolvido, sem chamada direta de `syncAll`) segue igual.
- **Files modified:** server/test/push-tick.test.js
- **Commit:** e4c8c09e

**4. [Rule 2 - Missing critical] eventId do webhook por grupo conferido por hid**
- **Found during:** Task 3
- **Issue:** um unico conjunto de eventIds permitiria a um grupo consumir o reenvio de outro.
- **Fix:** chave `hid + eventId` no `createSeenEvents` da rota por grupo.
- **Files modified:** server/src/app.js
- **Commit:** 55da70fc

**5. Testes em arquivos fora de `files_modified`** (cobertura pedida pelas tarefas): `server/test/emu/sync.test.js` (resolvedor por dono, erro fixo, `runExclusive`) e `server/test/emu/card-history.test.js` (recusa de hid alheio). Os testes antigos nao perderam nenhuma asserção.

Fora isso, plano executado como escrito.

## Verification

- `npm run test:server`: 617 passam, 0 falham.
- `npm run test:emu` (Auth e Firestore): 235 passam, 0 falham (inclui `emu/sync.test.js`, `emu/push-events.test.js` e `emu/card-history.test.js`).
- `npx eslint server`: sem avisos.

## Known Stubs

None.

## Threat Flags

None - as superficies novas (`/api/bank/credentials`, `householdSecrets`, `/webhooks/pluggy/h/:hid/:sig`) sao as do threat_model (T-08-41 a T-08-46 mitigados; T-08-47 e T-08-48 aceitos).

## Passos humanos pendentes (nao executados; evidencia no plano 08-14)

- Definir `SECRETS_KEY` (32 bytes em base64) no Railway e guardar uma copia fora do Railway (T-08-47: perder a chave obriga cada grupo a digitar de novo). Sem ela o servidor sobe e so as credenciais por grupo ficam desligadas. Rotacao: `SECRETS_KEY_PREVIOUS` (nao ha `rotate-secrets.js` neste plano).
- Definir `WEBHOOK_URL_KEY` e `PUBLIC_SERVER_URL` no Railway para os grupos novos receberem webhook; sem elas ficam so no polling de 6 horas. Se os itens espelho do MeuPluggy disparam para a `webhookUrl` do connect token segue como suposicao A1 a testar na pratica.
- O dono confirmar a suposicao A3 (credenciais de terceiros no servidor cabem no uso pessoal do MeuPluggy; T-08-48).
- O MULTI-02 nao foi marcado como completo: faltam a interface das credenciais (08-13) e o passo humano final (08-14).

## Next Phase Readiness

Contrato de API para a interface do banco (08-13): `GET /api/bank/credentials` devolve `{ configured, source: 'ambiente' | 'grupo' | 'nenhuma', updatedAt }`; `PUT` com `{ clientId, clientSecret }` responde `{ ok: true, configured: true }` ou 400 `Dados invalidos`, 422 `Pluggy recusou as credenciais`, 502 `Pluggy indisponivel`, 503 `Credenciais por grupo indisponiveis`, 429 `Muitas tentativas` com `Retry-After`; `DELETE` responde `{ ok: true, connections }` (400 para o dono). `POST /api/connect-token`, `/api/connections` e `/api/sync` respondem 409 `Banco nao configurado` quando o grupo nao tem credencial. `runExclusive` esta exportado de `server/src/sync.js` para o plano de exclusao de conta.

## Self-Check: PASSED

- Arquivos existem: server/src/secrets.js, server/src/pluggy-pool.js, server/test/secrets.test.js, server/test/pluggy-pool.test.js.
- Commits 8a4295b0, e4c8c09e e 55da70fc constam no log.
