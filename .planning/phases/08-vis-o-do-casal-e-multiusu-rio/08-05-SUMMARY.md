---
phase: 08-vis-o-do-casal-e-multiusu-rio
plan: 05
subsystem: server
tags: [convites, cadastro, firebase-auth, custom-claims, multi-tenant, rate-limit, node-test]

requires:
  - phase: 08-vis-o-do-casal-e-multiusu-rio
    provides: "validateProfileInput, householdDefaults e PENDING_PARTNER_NAME no nucleo (08-02); regras que negam invites ao cliente e settings/{hid} (08-02, 08-03)"
provides:
  - server/src/invites.js com createInviteService (criar, listar, cancelar, olhar, aceitar) e createInvitesRouter em /api/invites
  - server/src/public-routes.js com POST /public/invite/peek e /accept, freio por IP e global
  - createApp com publicRouters (antes do portao /api, com originGuard) e trustProxy
  - index.js com OWNER_HID obrigatorio, INVITES_ENABLED, MAX_HOUSEHOLDS e TRUST_PROXY_HOPS
affects: [08-08, 08-14]

plan_head_before: eb90d15ab3462cd883423d9a2c3bcf6776fec045
actuals:
  tokens: 15600
  tasks: 3
  commits: 6

tech-stack:
  added: []
  patterns:
    - "Token de convite de 256 bits (randomBytes); o banco guarda so o sha256 como id; o token so volta na resposta da criacao"
    - "Uso unico por reserva em transacao (pendente -> consumindo -> usado) com uid deterministico inv_{hash}; retomada de consumindo abandonado apos 2 minutos"
    - "Rotas publicas em /public/ montadas antes do portao /api, com originGuard, freio e resposta fixa para toda falha do convite"
    - "Convite de par: marcador partnerInviteId no households/{hid}, conferido e gravado na mesma transacao (um pendente por grupo)"

key-files:
  created:
    - server/src/invites.js
    - server/src/public-routes.js
    - server/test/invites.test.js
    - server/test/emu/invites.test.js
  modified:
    - server/src/app.js
    - server/src/index.js

key-decisions:
  - "hid do grupo novo nasce no servidor (grp_ + 9 bytes base64url) e e gravado no convite na reserva, para a retomada reutilizar o mesmo grupo"
  - "O aceite le o convite antes de validar o corpo so para saber o tipo (grupo exige modo; par ignora): entrada ruim ainda nao gasta o convite"
  - "Convite de par 'em aberto' inclui pendente e consumindo dentro da validade; a unicidade vem de um marcador no documento do grupo, nao de consulta, porque a transacao em documento e deterministica"
  - "Teto de grupos devolve 409 'Limite de grupos atingido' (nao e resposta generica de convite); convite de par pendente repetido devolve 409"
  - "Corpo JSON malformado nas rotas publicas responde 400 'Dados invalidos' por um handler de erro montado so em /public"

requirements-completed: []

coverage:
  - id: D1
    description: "O dono gera o convite de grupo; o aceite cria conta com uid deterministico, claims hid e person antes do primeiro login, households e settings neutras (tom suave, nomes do perfil); o mesmo token nao serve de novo"
    requirement: MULTI-02
    verification:
      - kind: integration
        ref: "server/test/emu/invites.test.js#TRACER: o dono cria o convite e o aceite no modo sozinho vira conta com claims e perfil neutro"
        status: pass
    human_judgment: false
  - id: D2
    description: "Uso unico, expiracao, cancelamento, retomada de falha parcial, e-mail repetido, teto de grupos e convites desligados; todas as falhas do convite com a mesma resposta"
    requirement: MULTI-02
    verification:
      - kind: integration
        ref: "server/test/emu/invites.test.js (aceites simultaneos, expirado/cancelado/usado/desligado, peek, lista e cancelamento, retomada, e-mail repetido, teto, desligado)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Rotas publicas: corpo validado campo a campo, 400/404/409/429/500 fixos, freio por IP e global com Retry-After, trust proxy, originGuard e nenhum log com token, e-mail, senha ou nome"
    requirement: MULTI-02
    verification:
      - kind: unit
        ref: "server/test/invites.test.js (10 casos das rotas publicas, incluindo captura do console)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Segundo link para o par: so o criador do grupo, no modo casal, com o lugar vazio e sem outro convite em aberto; o par entra como ela com a propria senha e o nome na aba"
    requirement: MULTI-01
    verification:
      - kind: integration
        ref: "server/test/emu/invites.test.js (casal: link do par; nome da aba preservado; 403 por cenario; um pendente por grupo com pedidos simultaneos; aceites simultaneos; lugar ocupado antes do aceite)"
        status: pass
      - kind: unit
        ref: "server/test/invites.test.js#canInvitePartner por cenario (servico com banco falso)"
        status: pass
    human_judgment: false

duration: 1 sessao
completed: 2026-11-30
status: complete
---

# Phase 8 Plan 05: Convites e cadastro no servidor Summary

**Convite de uso unico com token de 256 bits (so o hash no banco), conta criada pelo Admin SDK com claims antes do primeiro login, perfil e configuracoes neutras, segundo link para o par no modo casal, rotas publicas com freio por IP e global, tudo desligado por padrao (INVITES_ENABLED).**

## Accomplishments

- `createInviteService`: `create` (grupo so com `hid` igual a `OWNER_HID`; par so do criador), `list` (sem token; `enabled`, `canInviteGroup`, `canInvitePartner`), `cancel` (so do mesmo grupo, idempotente), `peek` e `accept`.
- Reserva em `runTransaction` (pendente para consumindo); conta `inv_{28 primeiros do hash}`; `auth/email-already-exists` devolve o convite a pendente (409 `E-mail ja cadastrado`); outra falha deixa `consumindo` e a retomada (2 minutos) conclui com o mesmo uid sem trocar a senha da conta existente.
- Grupo novo: `households/{hid}` (modo, `members.ele`, `ela: null`, `createdByUid`) e `settings/{hid}` com `householdDefaults` (tom `suave` explicito, nomes do perfil), nunca os nomes nem o tom do casal atual.
- Par: `members.ela` preenchido, claims `person: ela` no mesmo `hid`, e `tabNames.area2` recebe o nome so se ainda for `Aguardando`.
- `createApp` ganhou `publicRouters` (caminho comecando com `/public/`, atras do `originGuard`, antes do portao `/api`) e `trustProxy`; `index.js` le `OWNER_HID` (obrigatorio), `INVITES_ENABLED`, `MAX_HOUSEHOLDS` (4) e `TRUST_PROXY_HOPS` (1) e monta limitadores de 10 por 15 minutos (IP) e 60 por hora (global).
- Respostas fixas e `Cache-Control: no-store`; o log so recebe codigos de erro (teste captura o console e procura token, e-mail, senha e nome).

## Task Commits

1. **Task 1 (tracer): convite de grupo do dono ate a conta com claims e perfil neutro** - `1c97d4f1`
2. **Task 2: uso unico, expiracao, cancelamento, retomada e limites** - `beae5867`
3. **Task 3: segundo link para o par no modo casal** - `edd3a0a6`

O intervalo `plan_head_before..HEAD` mostra 6 commits porque inclui 3 commits do plano 08-06 (execucao concorrente na mesma arvore: `a9a5cbf5`, `e47ac4b1`, `74c9b1bf`); os commits deste plano sao 3.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Leitura do convite antes da validacao do corpo**
- **Found during:** Task 3
- **Issue:** o convite de grupo exige `modo` e o de par o ignora, mas o tipo so se sabe lendo o convite; validar tudo antes de reservar (como o plano pede) exigiu uma leitura previa.
- **Fix:** `accept` le o documento (sem alterar) para obter o tipo e so depois valida e reserva. Entrada ruim continua sem gastar o convite; o teste sem emulador passou a permitir so essa leitura.
- **Files modified:** server/src/invites.js, server/test/invites.test.js
- **Commit:** edd3a0a6

**2. [Rule 2 - Missing critical] Unicidade do convite de par com pedidos simultaneos**
- **Found during:** Task 3
- **Issue:** checar "outro pendente" por consulta e gravar depois deixaria dois convites de par em corrida, contra a regra "nunca mais de um pendente por grupo".
- **Fix:** marcador `partnerInviteId` no `households/{hid}`, lido e gravado na mesma transacao da criacao (documento do grupo e escrito so pelo servidor). Teste com dois pedidos simultaneos: um 201 e um 409.
- **Files modified:** server/src/invites.js
- **Commit:** edd3a0a6

**3. [Rule 2 - Missing critical] Handler de corpo malformado nas rotas publicas**
- **Found during:** Task 1
- **Issue:** JSON invalido nas rotas publicas cairia no handler padrao do Express (pagina com detalhe do parser).
- **Fix:** handler de erro montado so em `/public` com resposta fixa 400 `Dados invalidos`.
- **Files modified:** server/src/app.js
- **Commit:** 1c97d4f1

Fora isso, plano executado como escrito.

## Verification

- `npm run test:server`: 568 passam, 0 falham.
- `npm run test:emu` (Auth e Firestore): 229 passam, 0 falham (17 do `invites.test.js`).
- `npm run lint`: verde.
- `app.test.js` segue passando sem `publicRouters` (parametro com padrao vazio).

## Known Stubs

None.

## Threat Flags

None - as superficies novas (rotas publicas de cadastro, coleção `invites`, criacao de contas) sao as do threat_model (T-08-21 a T-08-28). T-08-28 (IP real atras do proxy) segue aceito: `TRUST_PROXY_HOPS=1` e suposicao a conferir no passo humano.

## Passos humanos pendentes (nao executados)

- Definir `OWNER_HID` no Railway **antes** do proximo deploy do servidor: agora `required()`, o servidor nao sobe sem ele.
- `INVITES_ENABLED` fica ausente (desligado) ate o plano 08-14; a criacao de contas pelo usuario final no Firebase Auth tambem so se desliga la (T-08-23).
- O requisito MULTI-01/MULTI-02 nao foi marcado como completo: faltam a interface (08-08) e o passo humano final (08-14).

## Next Phase Readiness

O contrato de API esta fixado para o plano 08-08 (tela de convite e Configuracoes): `POST /public/invite/peek` (`{ token }` para `{ ok, kind }`), `POST /public/invite/accept` (`{ token, nome, genero, modo?, email, senha }`), `GET/POST/DELETE /api/invites` (`list` devolve `enabled`, `canInviteGroup`, `canInvitePartner`, `invites`). O token vai no corpo e no fragmento do link, nunca em query string.

## Self-Check: PASSED

- Arquivos existem: server/src/invites.js, server/src/public-routes.js, server/test/invites.test.js, server/test/emu/invites.test.js.
- Commits 1c97d4f1, beae5867 e edd3a0a6 constam no log.
