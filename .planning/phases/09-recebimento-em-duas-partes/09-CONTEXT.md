# Phase 9: Recebimento em duas partes - Context

**Gathered:** 2026-12-01 (conversa com o dono, sem /gsd-discuss-phase)
**Status:** Ready for planning

<domain>
## Phase Boundary

Quem recebe o salário em dois dias do mês (metade em um, metade no outro) configura as duas partes e passa a ver, além do "Pode gastar" do ciclo, quanto já tem até o próximo pagamento. É função permanente do sistema, motivada por uma pessoa que o dono quer convidar.
</domain>

<decisions>
## Implementation Decisions

- **D-01:** Opção "Recebo em duas vezes", com dois dias de pagamento. É por pessoa, como o dia do salário hoje.
- **D-02:** A pessoa informa o total e o app divide meio a meio; cada parte pode ser ajustada, porque podem ser diferentes (costumam ser iguais).
- **D-03:** O ciclo continua um só por mês e começa no **primeiro pagamento** (ex.: dias 5 e 20, o ciclo começa no dia 5). Não criar ciclos quinzenais.
- **D-04:** Limites por categoria, relatórios e histórico não mudam.
- **D-05:** Mostrar "Pode gastar no mês" (como hoje) e, abaixo, "Até dia X você tem", considerando só o dinheiro já recebido e descontando as contas fixas que vencem antes do próximo pagamento.
- **D-06:** Quem recebe uma vez só não percebe mudança nenhuma; documentos antigos continuam válidos sem migração.
- **D-07:** A parte conta como recebida a partir do dia combinado, mesmo que o banco ainda não mostre a entrada.
- **D-08:** "Até dia X você tem" mostra o **menor** entre ele e o "Pode gastar" do mês.
- **D-09:** Ao ajustar uma parte, a outra compensa e o total fica igual; digitar um total novo volta ao meio a meio.
- **D-10:** A pessoa informa qual é o primeiro pagamento, e o ciclo começa nele (vale também para dias como 20 e 5).
- **D-11:** Falas do OINC e IA ficam como estão nesta fase; tratar "salário em duas vezes" nelas fica anotado para depois (recomendação não contestada pelo dono).
- **D-12:** "Por dia", ritmo, arco, prévia do lançamento e aba Casal continuam mensais (idem).
- Só dias fixos do mês; pagamento em dia útil está fora do escopo.

### Claude's Discretion
- Formato do dado em `personConfig`.
- O que "Até dia X" mostra depois do segundo pagamento e quando o valor fica negativo.
- Como a renda ajustada "só este ciclo" se divide entre as partes.
- Efeito na aba Casal, nas falas e avisos do OINC e na IA (levantar na pesquisa; não ampliar escopo sem perguntar).
</decisions>

<canonical_refs>
## Canonical References

- `shared/core/cycle.js` (ciclo do salário), `shared/core/limits.js` (`normalizePersonConfig`, renda)
- `src/components/settings/CycleIncomeCard.tsx` (tela "Salário e ciclo")
- `.planning/phases/03-limites-pode-gastar-e-central/03-CONTEXT.md` (regras do "Pode gastar")
</canonical_refs>

<deferred>
## Deferred Ideas

- Ciclos quinzenais com orçamento separado (rejeitado).
- Mais de duas datas de pagamento (não pedido).
</deferred>
