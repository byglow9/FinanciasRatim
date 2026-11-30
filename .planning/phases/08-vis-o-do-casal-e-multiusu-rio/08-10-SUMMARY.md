---
phase: 08-vis-o-do-casal-e-multiusu-rio
plan: 10
subsystem: cliente
tags: [banco, pluggy, credenciais, meupluggy, configuracoes, guarda-estatica]
status: complete

requires:
  - phase: 08-vis-o-do-casal-e-multiusu-rio
    provides: "Rotas GET, PUT e DELETE /api/bank/credentials e conexao por grupo (08-09); apiFetch e HouseholdContext com isSolo (08-06, 08-08); nota do 08-07 sobre a escolha de dono da conexao"
provides:
  - getBankCredentials, saveBankCredentials e removeBankCredentials com motivos fixos
  - hook useBankCredentials (configured, source, updatedAt; nunca o valor)
  - BankCredentialsSection com formulario, estado salvo, remocao com confirmacao e passo a passo do MeuPluggy
  - botao de conectar liberado so com credenciais (dono e ambiente nao mudam) e modo sozinho sem a pergunta de quem e a conexao
  - guarda estatica phase8-bank-ui
affects: [08-13, 08-14]

plan_head_before: e1444ef30729168d87a664c298d6e2507012d485
commits: 4
actuals:
  tokens: 15000
  tasks: 3
  commits: 3

tech-stack:
  added: []
  patterns:
    - "Segredo so no campo controlado: os dois campos sao limpos antes do await do envio, sucesso ou falha"
    - "Erros do servidor viram motivo fixo no servico (invalido, recusado, limite, indisponivel, falhou) e mensagem fixa na tela"
    - "Estado carregando ou com falha de leitura nao bloqueia o conectar; so source nenhuma bloqueia"

key-files:
  created:
    - src/hooks/useBankCredentials.ts
    - src/components/settings/BankCredentialsSection.tsx
    - test/static/phase8-bank-ui.test.js
  modified:
    - src/services/bank.service.ts
    - src/components/settings/BankConnections.tsx

key-decisions:
  - "O estado das credenciais e lido uma vez em BankConnections (useBankCredentials) e passado a BankCredentialsSection por props, para o cartao e o botao de conectar usarem a mesma leitura sem consulta dupla"
  - "Falha ou carregamento da leitura de credenciais nao bloqueia conectar: o servidor ja recusa com 409 sem credencial, e um servidor antigo sem a rota nao tira a funcao do dono"
  - "No modo sozinho a conexao usa user.person (claim, sempre ele nesse modo) e a linha com o nome da pessoa some do menu da conexao"
  - "Falha na remocao e no envio mostra mensagem fixa; o 503 e o 502 do servidor viram o mesmo motivo indisponivel"

requirements-completed: []

coverage:
  - id: D1
    description: "O grupo digita Client ID e Client Secret em Bancos conectados, salva e ve so 'Credenciais da Pluggy salvas' com a data; o segredo nunca fica em storage, console, URL ou estado depois do envio"
    requirement: MULTI-02
    verification:
      - kind: static
        ref: "test/static/phase8-bank-ui.test.js (segredo fora de storage, console e URL; campo limpo antes do envio; motivos fixos)"
        status: pass
      - kind: manual
        ref: "colar credenciais de teste, ver configurado, recarregar e conferir que nenhum valor reaparece (08-14)"
        status: pending
    human_judgment: true
  - id: D2
    description: "Passo a passo do MeuPluggy (cinco passos, os dois enderecos, limites) e deixa claro que conectar banco e opcional (D-08); remover credenciais pede confirmacao e preserva os lancamentos"
    requirement: MULTI-02
    verification:
      - kind: static
        ref: "test/static/phase8-bank-ui.test.js (passo a passo, remocao com confirmacao)"
        status: pass
    human_judgment: true
  - id: D3
    description: "Conectar fica indisponivel sem credenciais do grupo, o dono (ambiente) ve a mensagem do servidor sem formulario, e no modo sozinho nao aparece 'De quem e essa conexao?'"
    requirement: MULTI-02
    verification:
      - kind: static
        ref: "test/static/phase8-bank-ui.test.js (botao de conectar, modo sozinho) e phase8-solo (varredura)"
        status: pass
      - kind: manual
        ref: "conectar banco de verdade com uma conta de convidado (08-14)"
        status: pending
    human_judgment: true

duration: 1 sessao
completed: 2026-11-30
---

# Phase 8 Plan 10: Interface do banco por grupo Summary

**Credenciais da Pluggy digitadas em Bancos conectados com passo a passo do MeuPluggy, estado "salvas" sem nenhum valor, remocao com confirmacao e conectar liberado so depois das credenciais, sem pacote novo.**

## O que foi feito

1. **Tracer (d7766658):** `bank.service.ts` ganhou `getBankCredentials`, `saveBankCredentials` e `removeBankCredentials` sobre `apiFetch` com token; o erro vira `BankCredentialsError` com motivo fixo mapeado do status (400, 422, 429, 502 e 503). `useBankCredentials` le o estado ao montar e nao chama a rede sem `BANK_ENABLED`. `BankCredentialsSection` mostra o formulario (Client ID e Client Secret em campo de senha, sem preenchimento nem correcao), limpa os dois campos antes do envio e recarrega o estado; com `grupo` mostra "Credenciais da Pluggy salvas" e a data; com `ambiente` so a mensagem do servidor.
2. **Passo a passo, remocao e conectar (e8af3921):** secao que abre e fecha com os cinco passos, os links para meu.pluggy.ai e dashboard.pluggy.ai (nova aba, `noopener noreferrer`), os limites e o texto de que conectar banco e opcional. Remover abre um Sheet de confirmacao ("Isso desconecta os bancos deste grupo. Os lançamentos já importados continuam."). Em `BankConnections`, sem credenciais o botao fica com `aria-disabled` e a explicacao "Salve as credenciais acima para conectar um banco"; no modo sozinho conectar usa a propria pessoa e nao abre o Sheet de escolha.
3. **Guarda (e91afdfa):** `phase8-bank-ui.test.js` (10 testes) trava o segredo fora de storage, console e URL, a limpeza antes do envio, apiFetch com token e motivos fixos, os textos do passo a passo, a confirmacao de remocao, o botao de conectar e o modo sozinho, a escala de texto, emoji e a ausencia de Vintém em texto visivel.

## Verificacao

- `node --test test/static/phase8-bank-ui.test.js`: 10 passam.
- `npm run test:static`: 864 testes, 862 passam, 0 falham (2 ignorados ja existentes); as guardas antigas (bank-ui-copy, phase6-settings, phase8-solo) passaram sem edicao.
- `npm run build` e `npm run lint` limpos.

## Deviations from Plan

Nenhuma de regra. Plano executado como escrito, com dois detalhes de execucao:

- O estado das credenciais fica em `BankConnections` e desce por props (em vez de a secao chamar o hook sozinha), para nao ler a rota duas vezes. O link do plano `BankConnections -> BankCredentialsSection` e do hook para o servico se mantem.
- O passo a passo aparece tambem com credenciais salvas (fechado por padrao), para consulta depois.

## Observacoes

- `commits: 4` e a medicao bruta contra `plan_head_before`; inclui 1 commit do plano 08-12 na mesma arvore (7526deb7). Os commits deste plano sao 3 (d7766658, e8af3921, e91afdfa); `actuals.commits: 3`.
- A nota "tratada no plano 08-10" na lista revisada de `phase8-solo.test.js` segue valida e nao foi editada.
- MULTI-02 nao foi marcado como completo: faltam o passo humano de conectar um banco real com conta de convidado e a conferencia visual (plano 08-14).

## Known Stubs

None.

## Threat Flags

None - sem superficie nova alem da rota ja coberta no threat_model (T-08-49 a T-08-52 mitigados).

## Passos humanos pendentes (evidencia no plano 08-14)

- Com o app apontando para o servidor com a chave de cifra: colar credenciais de teste, ver "configurado", recarregar e conferir que nenhum valor reaparece; remover e conferir a confirmacao.
- Com uma conta de convidado e as credenciais da propria conta MeuPluggy, conectar um banco de verdade.

## Self-Check: PASSED

- Arquivos existem: src/hooks/useBankCredentials.ts, src/components/settings/BankCredentialsSection.tsx, test/static/phase8-bank-ui.test.js.
- Commits d7766658, e8af3921 e e91afdfa constam no log.
