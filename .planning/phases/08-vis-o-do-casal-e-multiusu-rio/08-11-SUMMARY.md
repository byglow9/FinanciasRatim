---
phase: 08-vis-o-do-casal-e-multiusu-rio
plan: 11
subsystem: documentacao
tags: [exclusao-de-conta, politica, decisao, d-10]

requires:
  - phase: 08-vis-o-do-casal-e-multiusu-rio
    provides: "convites e grupos no servidor (08-05): households, OWNER_HID, createdByUid"
provides:
  - "08-11-DECISION.md: política de exclusão por cenário (par que sai, último membro, conta do dono), tabela por coleção, ordem do job e texto ao usuário"
affects: [08-12]

plan_head_before: 91a80c10acf927f3f7b666866288389ccaa148f9
actuals:
  tokens: 4500
  tasks: 1
  commits: 1

key-files:
  created:
    - .planning/phases/08-vis-o-do-casal-e-multiusu-rio/08-11-DECISION.md
  modified: []

key-decisions:
  - "Política proposta segue as recomendações já aceitas pelo dono: o compartilhado fica com quem permanece; o último membro apaga tudo; a conta do dono não é apagada pela interface"
  - "Resposta do dono fica em branco para o portão do 08-12 preencher"

requirements-completed: []

duration: 1 sessao
completed: 2026-11-30
status: complete
---

# Phase 8 Plan 11: Política de exclusão de conta Summary

**Documento 08-11-DECISION.md com a política de exclusão (D-10) em três cenários, tabela das 25 coleções com chave de escopo, ordem do job (Auth por último, segunda varredura em cerca de 1 hora) e o que o usuário vê, pronto para o portão do plano 08-12.**

## Accomplishments

- Cenários A (par que sai, o par fica), B (último membro) e C (conta do dono, recusada pelo servidor e escondida na interface).
- Tabela por coleção levantada do código (`src/services`, `server/src`, `firestore.rules`): coleções do cliente, do banco, de push, IA, `households`, `householdSecrets`, `invites`, `accountDeletions` e Auth, cada uma com a chave de escopo (`ownerId` + `person`, vínculo por conta fixa, meta ou cartão) e o destino em cada cenário.
- Ordem do job, retomada idempotente e textos do fluxo de confirmação (senha e `APAGAR`).
- Seção "Consequências a conferir" e "Resposta do dono" em branco.

## Task Commits

1. **Task 1: política de exclusão por cenário e tabela por coleção** - `ad58c636`

## Deviations from Plan

None - plan executed exactly as written. Nenhum código, regra ou comando de produção; nenhum dado real de pessoa; `.env*` não lidos.

## Pontos para o dono conferir no portão (do 08-12)

- Depois que o par sai, o grupo fica com um membro e o lugar vazio; não há convite novo para esse lugar nesta fase (o segundo link exige o criador do grupo).
- O Porquinho não guarda a pessoa: fica inteiro com quem permanece.

## Known Stubs

None.

## Self-Check: PASSED

- 08-11-DECISION.md existe e passa nas quatro buscas de palavra-chave (OWNER_HID, Último membro, Auth por último, Resposta do dono).
- Commit `ad58c636` existe.
