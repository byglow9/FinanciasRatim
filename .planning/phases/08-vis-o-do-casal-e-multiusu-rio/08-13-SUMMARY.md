---
phase: 08-vis-o-do-casal-e-multiusu-rio
plan: 13
subsystem: ui
tags: [exclusao-de-conta, reautenticacao, firebase-auth, configuracoes, guarda-estatica]

requires:
  - phase: 08-vis-o-do-casal-e-multiusu-rio
    provides: "apiFetch com token (08-08); signOut com cancelamento do push e limpeza local (08-04); GET /api/account e POST /api/account/delete (08-12)"
provides:
  - "src/services/account.service.ts: getAccountScenario, deleteAccount, AccountError"
  - "src/components/settings/DeleteAccountCard.tsx: cartão Conta nas Configurações"
  - "test/static/phase8-delete-ui.test.js: guarda da confirmação forte e da saída"
affects: [08-14]

plan_head_before: a9b092407ba5a1076ed73409ac07a84c7dae46fd
estimate:
  tokens: 55000
  tasks: 3
actuals:
  tokens: 5381
  tasks: 3
  commits: 3

tech-stack:
  added: []
  patterns:
    - "Ação sem volta: reautenticar, renovar o token e só então chamar o servidor; falha encerra antes de qualquer saída"
    - "Aviso que precisa sobreviver ao signOut vai no toast, que mora acima do AuthProvider"

key-files:
  created:
    - src/services/account.service.ts
    - src/components/settings/DeleteAccountCard.tsx
    - test/static/phase8-delete-ui.test.js
  modified:
    - src/pages/SettingsPage.tsx

key-decisions:
  - "Motivo fixo 'rede' somado a reauth, recusado e falhou, para a falta de internet no POST ter mensagem própria"
  - "Aviso de sucesso na folha e no toast; o signOut roda na hora, sem espera"
  - "Durante o envio os campos ficam somente leitura (não desabilitados) e o foco vai para o campo de senha, para não sair da folha"

requirements-completed: [MULTI-01]

coverage:
  - id: D1
    description: "A exclusão só é chamada com senha reautenticada, token renovado e texto APAGAR; a senha é limpa ao enviar e ao fechar e não vai a storage, console ou URL"
    requirement: MULTI-01
    verification:
      - kind: unit
        ref: "test/static/phase8-delete-ui.test.js (testes 1 a 4)"
        status: pass
    human_judgment: true
    rationale: "A guarda é estática: o fluxo de reautenticação e exclusão não foi executado em navegador"
  - id: D2
    description: "O cartão não aparece carregando, com erro ou no cenário bloqueado; o texto muda por cenário e diz que não tem volta"
    requirement: MULTI-01
    verification:
      - kind: unit
        ref: "test/static/phase8-delete-ui.test.js (testes 5, 7, 10 e 11)"
        status: pass
    human_judgment: true
    rationale: "Aparência e clareza dos textos não foram conferidas na tela"
  - id: D3
    description: "Depois do 202 o app mostra o aviso, chama signOut e volta para a raiz; falhas usam mensagens fixas"
    requirement: MULTI-01
    verification:
      - kind: unit
        ref: "test/static/phase8-delete-ui.test.js (testes 6, 8 e 9)"
        status: pass
    human_judgment: true
    rationale: "A saída, o toast na tela de entrada e o foco precisam de conferência em aparelho"

duration: 5min
completed: 2026-11-30
status: complete
---

# Phase 8 Plan 13: Exclusão de conta na interface Summary

**Cartão "Conta" nas Configurações que apaga a conta com reautenticação por senha e o texto APAGAR, com texto próprio para par que fica e última pessoa, e saída do app depois do 202. Conferido por guarda estática, build e lint; o fluxo não foi executado em navegador.**

## Performance

- **Duration:** cerca de 5 min depois da leitura do contexto
- **Started:** 2026-11-30T20:04:32Z
- **Completed:** 2026-11-30T20:08:51Z
- **Tasks:** 3
- **Files modified:** 4

## Accomplishments

- `account.service.ts`: chamadas autenticadas por `apiFetch`; erros viram motivos fixos; sem servidor, em MOCK ou com resposta fora do formato o cenário é bloqueado.
- `DeleteAccountCard`: senha mais APAGAR exato habilitam o botão; `reauthenticateWithCredential`, `getIdToken(true)`, `deleteAccount`, `signOut`, raiz.
- Cartão montado depois de Aplicativo e antes de "Sair da conta".
- Guarda com 12 testes. Conferi que ela falha em seis quebras propositais: sem reautenticar, sem exigir APAGAR, senha em storage, senha não limpa no envio, bloqueado renderizando e sem sair.

## Task Commits

1. **Task 1 (tracer): da reautenticação à saída** - `d7cd769e` (feat)
2. **Task 2: texto por cenário, estados e falhas** - `1db0c73a` (feat)
3. **Task 3: guarda estática** - `2d8fcde8` (test)

Portão do tracer: a verificação automática foi repetida depois do commit da Task 1 e passou antes da Task 2.

## Verification

- `node --test test/static/phase8-delete-ui.test.js`: 12 passam, 0 falham.
- `npm run test:static`: 879 testes, 876 passam, 2 pulados, **1 falha anterior a este plano** (`fixed-expense-manual`, guarda D-02 contra `server/src/account-delete.js`, do 08-12). Não foi alterada.
- `npm run build` e `npm run lint`: saída 0.
- `DIST_SCAN=1 node --test test/static/no-legacy-auth.test.js`: 5 passam.
- Nenhuma guarda antiga foi editada. Testes de servidor, emulador e regras não rodaram: o plano não muda servidor nem regras.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] Motivo 'rede' no serviço**
- **Found during:** Task 1
- **Issue:** o plano listava `reauth`, `recusado` e `falhou`, mas pedia mensagem própria para falta de internet também no envio ao servidor.
- **Fix:** quarto motivo fixo, `rede`.
- **Files modified:** src/services/account.service.ts
- **Commit:** d7cd769e

**2. [Rule 3 - Blocking] Guarda antiga `owner-queries`**
- **Found during:** Task 1
- **Issue:** a guarda exige a palavra `Authorization` em service sem Firestore; o cabeçalho é posto por `apiFetch`, então o texto não aparecia.
- **Fix:** comentário verdadeiro no serviço, como já faz `invite.service.ts`. Como comentário não prova comportamento, a guarda nova confere `{ auth: true }` nas duas chamadas.
- **Files modified:** src/services/account.service.ts, test/static/phase8-delete-ui.test.js
- **Commit:** d7cd769e, 2d8fcde8

### Ajustes de implementação

- O aviso "Pedido recebido. Saindo da conta…" vai também no toast: o `signOut` desmonta a folha e a espera atrasaria a limpeza local.
- Campos somente leitura durante o envio, para o foco ficar na folha.

## Issues Encountered

- O fluxo não pôde ser exercitado localmente: o app não se conecta ao emulador (`src/lib/firebase.ts` não chama `connectAuthEmulator`) e o modo MOCK esconde o cartão. Nada foi executado em produção. O `<human-check>` da Task 3 fica para o plano 08-14, com conta descartável (registrado em `.planning/WINDOWS.md`).

## Riscos residuais (leitura de código, sem teste)

- **Resposta do 202 perdida:** se o servidor aceitar e a resposta não chegar, a tela mostra falta de conexão e não chama `signOut`. Quando o Firebase derrubar a sessão sozinho, o `AuthContext` não limpa os dados locais; eles saem só quando outro grupo entrar no aparelho. Atinge T-08-67. Correção possível em `AuthContext.tsx`, fora dos arquivos deste plano (registrado em `.planning/WINDOWS.md`).
- **Cenário lido ao abrir as Configurações:** se o par sair com a tela aberta, o texto ainda diz "seu par continua", e o servidor, que recalcula ao executar, apaga tudo do grupo.
- Continuam abertos os dois itens adiados do 08-12 (guarda D-02 e cache do cliente Pluggy).

## Known Stubs

None.

## Threat Flags

None.

## User Setup Required

None. A publicação fica no plano 08-14.

## Next Phase Readiness

Pronto para o 08-14. Antes de publicar, decidir sobre a falha de `test:static` herdada do 08-12.

## Self-Check: PASSED

Os arquivos criados e os commits d7cd769e, 1db0c73a e 2d8fcde8 foram conferidos. A falha de `test:static` herdada do 08-12 continua aberta.
