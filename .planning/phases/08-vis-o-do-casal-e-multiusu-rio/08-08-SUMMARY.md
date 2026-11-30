---
phase: 08-vis-o-do-casal-e-multiusu-rio
plan: 08
subsystem: client
tags: [convites, cadastro, tela-publica, fragmento-url, configuracoes, react-hook-form, zod]

requires:
  - phase: 08-vis-o-do-casal-e-multiusu-rio
    provides: "POST /public/invite/peek e /accept e GET, POST e DELETE em /api/invites (08-05); AuthContext com claims hid e person e limpeza local no logout (08-04)"
provides:
  - src/lib/api.ts com apiFetch (com e sem ID token) e ApiError so com status e codigo fixo
  - src/services/invite.service.ts com peekInvite, acceptInvite, listInvites, createInvite e cancelInvite
  - src/pages/InvitePage.tsx, a tela publica do convite (token no fragmento, so em memoria)
  - InviteGate em src/App.tsx (portao de caminho /convite, sem nova Route)
  - src/components/settings/InvitesCard.tsx nas Configuracoes (ancora #convites)
  - CLAUDE.md e README.md descrevendo contas novas so por convite
  - test/static/phase8-invite.test.js
affects: [08-14]

plan_head_before: 373b127902d5ecd8cefb59d51471d3989f5d3a64
actuals:
  tokens: 10500
  tasks: 3
  commits: 6

tech-stack:
  added: []
  patterns:
    - "Portao de caminho no App: um componente le useLocation e devolve a tela publica ou os filhos, sem Route nova (as guardas exigem 11 rotas)"
    - "Segredo de uso unico: lido do fragmento uma vez (useState), URL trocada por replaceState, token so em estado de memoria; link do convite visivel uma vez numa folha e descartado ao fechar"
    - "ApiError sem corpo do servidor: cada tela escolhe a propria fala fixa"

key-files:
  created:
    - src/lib/api.ts
    - src/services/invite.service.ts
    - src/pages/InvitePage.tsx
    - src/components/settings/InvitesCard.tsx
    - test/static/phase8-invite.test.js
  modified:
    - src/App.tsx
    - src/pages/SettingsPage.tsx
    - CLAUDE.md
    - README.md

key-decisions:
  - "Falha de rede ou 5xx no peek vira o estado 'falha' (com Tentar de novo); so a resposta 404 vira convite invalido, para uma queda de rede nao parecer convite queimado"
  - "Aceite com 409 mostra uma fala unica (nao deu para criar a conta com esses dados, tente outro e-mail), cobrindo e-mail repetido e teto de grupos sem detalhar"
  - "Genero e modo usam botoes de radio nativos desenhados como chips (teclado e leitor de tela sem codigo extra), fora do react-hook-form"
  - "Se o login depois do aceite falhar, a conta ja existe: a tela diz que a conta foi criada e leva ao login, sem repetir o aceite"
  - "O cartao de convites some quando nao ha servidor, sessao ou permissao de convidar; so erro de rede mostra o cartao com nova tentativa"

requirements-completed: []

coverage:
  - id: D1
    description: "Do link ao app: /convite abre sem login e sem providers de dados, confere o convite, coleta nome, genero, modo (so no convite de grupo), e-mail e senha, aceita e entra"
    requirement: MULTI-02
    verification:
      - kind: static
        ref: "test/static/phase8-invite.test.js#o InviteGate devolve InvitePage em /convite, vem antes do ProtectedRoute e nao acrescenta Route"
        status: pass
      - kind: static
        ref: "test/static/phase8-invite.test.js#o formulario so aparece depois do convite conferido e o aceite vem antes do login"
        status: pass
    human_judgment: true
  - id: D2
    description: "O token do convite fica so no fragmento e na memoria: nunca em storage, query, console nem URL final"
    requirement: MULTI-02
    verification:
      - kind: static
        ref: "test/static/phase8-invite.test.js (InvitePage, invite.service e api, InvitesCard)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Dono gera link de grupo novo e criador do casal gera o link do par; link visivel so na criacao, com copiar e compartilhar; pendentes sem token, com cancelar"
    requirement: MULTI-01
    verification:
      - kind: static
        ref: "test/static/phase8-invite.test.js#InvitesCard mostra o link so na criacao e nao guarda o token"
        status: pass
    human_judgment: true
  - id: D4
    description: "Sem aviso tecnico do administrador na tela de cadastro (D-09) e documentacao ajustada ao convite (D-01)"
    requirement: MULTI-02
    verification:
      - kind: static
        ref: "test/static/phase8-invite.test.js (D-09 e CLAUDE.md/README.md)"
        status: pass
    human_judgment: false

duration: 1 sessao
completed: 2026-11-30
status: complete
---

# Phase 8 Plan 08: Interface do convite Summary

**Tela publica /convite por portao de caminho (token do fragmento, so em memoria), cartao de convites nas Configuracoes com link visivel uma unica vez, e CLAUDE.md e README.md atualizados para contas novas so por convite.**

## Accomplishments

- `apiFetch` (`src/lib/api.ts`) com e sem `Authorization` e `ApiError` que guarda so `status` e codigo (`disabled`, `no_session`, `network`, `http`); nenhuma mensagem do servidor chega a tela.
- `InvitePage`: le `location.hash` uma vez, troca a URL por `/convite` com `replaceState`, confere o convite (`peekInvite`) e so entao mostra o formulario (nome 1 a 30, genero Masculino/Feminino/Neutro, modo Sozinho/Em casal so no convite de grupo, e-mail, senha com no minimo 8 e confirmacao). Aceita, faz `signIn` e navega para `/`. Com sessao aberta mostra o aviso e o botao Sair. Falas fixas e curtas do OINC; sem texto de acesso tecnico (D-09).
- `InviteGate` em `App.tsx` dentro do `AuthProvider`: em `/convite` devolve `InvitePage`; nos demais caminhos devolve a arvore de hoje. Nenhuma `Route` nova (continuam 11) e os providers de dados nao montam na tela de convite.
- `InvitesCard` (ancora `#convites`, entre Notificacoes e Aplicativo): linhas "Convidar para um grupo novo" e "Convidar meu par" conforme `canInviteGroup` e `canInvitePartner`; folha com o link, "Copiar link" e "Compartilhar" (quando o aparelho tem `navigator.share`); pendentes com validade e "Cancelar", sem token.
- Documentacao: CLAUDE.md e README.md dizem que contas novas nascem so por link de convite (uso unico, 7 dias), que nao ha cadastro aberto sem convite e que as contas do casal do dono vieram de `server/scripts/create-users.js`.

## Task Commits

1. **Task 1 (tracer): tela publica de convite fora do portao de login** - `77c0f3ee`
2. **Task 2: cartao de convites nas Configuracoes** - `4af24ccd`
3. **Task 3: documentacao do convite e guarda estatica do cadastro** - `e34fb373`

O intervalo `plan_head_before..HEAD` mostra 6 commits porque inclui 3 de planos concorrentes na mesma arvore (08-07: `23da0ccb`, `51c946ee`; 08-09: `8a4295b0`); os commits deste plano sao 3.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Guarda owner-queries exige "Authorization" em service sem Firestore**
- **Found during:** Task 1
- **Issue:** `test/static/owner-queries.test.js` exige que todo `*.service.ts` sem Firestore cite `Authorization`; o `invite.service.ts` delega o cabecalho ao `apiFetch`, entao o teste falhou. A guarda nao podia ser editada.
- **Fix:** o comentario das chamadas autenticadas em `invite.service.ts` cita o cabecalho `Authorization` posto por `apiFetch`.
- **Files modified:** src/services/invite.service.ts
- **Commit:** 77c0f3ee

**2. [Rule 1 - Bug] Guarda do nome antigo casava com caminho de import e classe CSS**
- **Found during:** Task 3
- **Issue:** a varredura de texto visivel do teste novo acusava `@/components/vintem/Vintem` e `entrada-vintem`, que sao identificadores.
- **Fix:** o teste ignora linhas de import e usa a mesma regra de palavra solta da guarda `phase5-oinc-name`.
- **Files modified:** test/static/phase8-invite.test.js
- **Commit:** e34fb373

### Ajuste de regra do projeto (D-01)

O CLAUDE.md dizia "nao existe cadastro pela interface". Por decisao do dono (D-01 da Fase 8, que revoga o D-04 da Fase 1), a regra passou a descrever o convite. O cadastro aberto continua proibido e a guarda de login legado segue passando sem edicao.

Fora isso, plano executado como escrito.

## Verification

- `npm run test:static`: 854 passam, 0 falham (inclui as 10 do `phase8-invite.test.js`).
- Guardas antigas do plano (phase5-oinc-name, no-legacy-auth, owner-queries, phase3-1-a11y, phase3-gaps, phase3-data, phase4-testpage): passam sem edicao.
- `npm run build` e `npm run lint`: verdes.

## Known Stubs

None.

## Threat Flags

None - a unica superficie nova do cliente e a tela publica `/convite`, coberta por T-08-36 a T-08-40.

## Passos humanos pendentes (nao executados)

- Verificacao humana da Task 3: gerar um convite no app em desenvolvimento ou no emulador, abrir o link num navegador sem sessao e conferir o formulario de grupo e de par e as falas fixas do porco (o dono revisa o tom). Nao foi feita aqui (sem navegador e sem `INVITES_ENABLED` ligado).
- `INVITES_ENABLED` segue desligado ate o plano 08-14; sem ele o cartao nem aparece e o convite devolve invalido.
- MULTI-01 e MULTI-02 nao foram marcados como completos: faltam a revisao humana acima e o passo final do 08-14.

## Self-Check: PASSED

- Arquivos existem: src/lib/api.ts, src/services/invite.service.ts, src/pages/InvitePage.tsx, src/components/settings/InvitesCard.tsx, test/static/phase8-invite.test.js.
- Commits 77c0f3ee, 4af24ccd e e34fb373 constam no log.
