# Fase 8, plano 08-11: política de exclusão de conta (D-10)

**Status:** proposta para o dono conferir no portão de decisão que abre o plano 08-12. Nenhum código foi escrito e nada foi apagado.
**Reversibilidade da decisão escrita aqui:** reversível (é só texto). **Reversibilidade da exclusão em si:** sem volta (one-way, D-10).
**Fonte:** 08-CONTEXT.md (D-10, D-11), 08-RESEARCH.md (seção "Exclusão de conta" e perguntas 2, 3, 4 e 10), código atual de `src/services`, `server/src` e `firestore.rules`.

## 1. Contexto e por que é sem volta

O D-10 já decidiu que a própria pessoa apaga a conta nas Configurações: conta, dados e credenciais do banco. Não existe cópia para desfazer: depois que os documentos somem e a conta do Firebase Auth é removida, não há como recuperar. Por isso esta política fica escrita antes de qualquer código, e o plano 08-12 só começa depois da resposta do dono.

O que é fácil de errar:

- **Apagar a coleção inteira** atingiria todos os grupos. Toda exclusão filtra sempre por `ownerId` (o `hid` do grupo) e, quando o dado é da pessoa, também por `person`. Nunca se usa `recursiveDelete` em coleção inteira.
- **Apagar o que o par ainda usa**: o Porquinho, as contas fixas e eventos do tipo `conjunto`, as categorias e as credenciais do banco são compartilhados. Quando um membro do casal sai e o outro fica, isso permanece.
- **Apagar a conta do dono** do sistema derrubaria o convite, o servidor de banco do dono e o grupo original.

As respostas abaixo seguem as recomendações da pesquisa (perguntas 2, 3, 4 e 10), já aceitas pelo dono, e entram aqui como a política proposta.

## 2. Cenários

Quem decide o cenário é o servidor, lendo `households/{hid}` e o token verificado. O corpo do pedido nunca informa grupo, pessoa nem dono.

### Cenário A: uma pessoa de um casal apaga a conta e o par continua

Vale quando `households/{hid}` tem o outro membro com uid.

- **Apaga:** tudo que é só da pessoa (documentos com o `person` dela), o que deriva desses documentos, os registros de push dela, as preferências e o estado de IA dela, as conexões bancárias dela (com remoção do item na Pluggy) e a conta dela no Firebase Auth.
- **Mantém (fica com quem permanece):** Porquinho (`savings`), itens do tipo `conjunto` (contas fixas e eventos), categorias de eventos, configurações do grupo (`settings/{hid}`), perfil do grupo (`households/{hid}`) e as credenciais do banco em `householdSecrets/{hid}` quando o par tem conexão.
- **Ajusta:** em `settings/{hid}` remove só `personConfig.{pessoa}` (nada mais); em `households/{hid}` o lugar da pessoa vira `null`; convites criados por ela são cancelados. O grupo continua existindo com um membro só.
- **Credenciais do banco:** ficam se o par ainda tem conexão. Se o par não tem nenhuma conexão restante, são apagadas (não há para quem guardá-las).

### Cenário B: Último membro

Vale quando a pessoa é a única com uid em `households/{hid}`: modo sozinho, ou casal em que o par já saiu.

- **Apaga tudo do grupo**, inclusive o que é compartilhado: Porquinho, itens `conjunto`, categorias, configurações, perfil, credenciais do banco (`householdSecrets/{hid}`), convites do grupo, conexões e todo o estado de servidor do grupo. Também remove os itens na Pluggy.
- Nada de outro grupo é tocado. Conferido por teste de emulador com dois grupos (contagem de documentos do outro grupo igual antes e depois).

### Cenário C: conta do dono (`OWNER_HID`)

- **Não é apagada pela interface.** A rota recusa o grupo igual a `OWNER_HID` (403 fixo) e a interface esconde o cartão de exclusão para essa conta (pesquisa, pergunta 3).
- Se o dono quiser sair do sistema algum dia, é decisão e procedimento manuais fora desta fase.
- O servidor também recusa grupo sem `households` (o casal legado do dono), pelo mesmo motivo.

## 3. Tabela por coleção

Coleções levantadas por busca de `collection(` e das constantes de nome em `src/services` e `server/src`, mais `clientCollections()` de `firestore.rules`. "Chave" é o campo que o filtro usa. Todo filtro inclui `ownerId` igual ao `hid`.

| Coleção | Quem grava | Chave de escopo | Pessoa que sai (o par fica) | Último membro |
|---|---|---|---|---|
| `transactions` | cliente e servidor | `ownerId` + `person` | apaga as dela | apaga todas do grupo |
| `fixedExpenses` | cliente | `ownerId` + `person` (`ele`, `ela` ou `conjunto`) | apaga as dela; **mantém `conjunto`** | apaga todas |
| `fixedExpensePayments` | cliente | `ownerId` + vínculo por conta fixa (`fixedExpenseId`) | apaga os pagamentos das contas fixas apagadas | apaga todos |
| `goals` | cliente | `ownerId` + `person` | apaga as dela | apaga todas |
| `goalContributions` | cliente | `ownerId` + vínculo por meta (`goalId`) | apaga os aportes das metas apagadas | apaga todos |
| `events` | cliente | `ownerId` + `person` (`ele`, `ela` ou `conjunto`) | apaga os dela; **mantém `conjunto`** | apaga todos |
| `eventCategories` | cliente | `ownerId` (sem pessoa) | **mantém** | apaga todas |
| `notes` | cliente | `ownerId` + `person` | apaga as dela | apaga todas |
| `savings` (Porquinho) | cliente | `ownerId` (sem pessoa: o saldo é do casal) | **mantém** | apaga tudo |
| `settings/{hid}` | cliente | id igual ao `hid` | **mantém**; remove só `personConfig.{pessoa}` | apaga o documento |
| `limitAlerts` | cliente | `ownerId` + `person` (id com prefixo `hid__`; os antigos sem prefixo só existem no grupo do dono) | apaga os dela | apaga todos |
| `vintemInsights` | cliente | `ownerId` + `person` (mesmo prefixo de id) | apaga os dela | apaga todos |
| `cardSettings` | cliente | `ownerId` + vínculo por cartão (`accountId`) | apaga as dos cartões dela | apaga todas |
| `cards` | servidor | `ownerId` + `person` | apaga os dela | apaga todos |
| `bankConnections` | servidor | `ownerId` + `person` (id é o `itemId` da Pluggy) | apaga as dela, **depois** de remover o item na Pluggy | apaga todas, idem |
| `bankImports` | servidor | `ownerId` + `person` | apaga os dela | apaga todos |
| `pushRegistrations` | servidor | `ownerId` + `person` | apaga as dela | apaga todas do grupo |
| `pushPrefs` | servidor | `ownerId` + `person` (id `{hid}__{pessoa}`) | apaga a dela | apaga todas |
| `pushEvents` | servidor | `ownerId` + `person` | apaga os dela | apaga todos |
| `aiUsage` | servidor | `ownerId` + `person` (id `{hid}__{pessoa}__{dia}`) | apaga os dela | apaga todos |
| `aiCache` | servidor | `ownerId` + `person` (id é um hash; o filtro é pelos campos) | apaga os dela | apaga todos |
| `oincState` | servidor | `ownerId` + `person` (id `{hid}__{pessoa}`) | apaga o dela | apaga todos |
| `householdSecrets/{hid}` | servidor (cifrado) | id igual ao `hid` | **mantém se o par tem conexão**; sem conexão restante, apaga | apaga |
| `households/{hid}` | servidor | id igual ao `hid` | lugar da pessoa vira `null` | apaga o documento |
| `invites` | servidor | `createdByHid`/`hid` e `createdByUid` | cancela os criados por ela | apaga os do grupo |
| `accountDeletions/{uid}` | só servidor | uid | controle do trabalho; apagado ao fim da segunda varredura | idem |
| Firebase Auth | Admin SDK | uid | `deleteUser` da pessoa, **por último** | `deleteUser`, por último |
| Aparelho (navegador) | cliente | chaves do app em `localStorage` | limpa as chaves do app | idem |

Observações de escopo:

- `savings`, `eventCategories`, `settings` e `cardSettings` não têm campo `person`; por isso o escopo é só `ownerId` ou o vínculo. No cenário A as três primeiras ficam, e `cardSettings` segue o cartão.
- `bankImports`, `cards` e `bankConnections` são escritos só pelo servidor (a regra deixa o cliente só ler). A exclusão roda no servidor, com Admin SDK, que ignora as regras: o filtro explícito por `ownerId` e `person` é a única proteção.
- A conta do dono (`OWNER_HID`) não tem cenário de exclusão; os documentos antigos sem prefixo (`settings/main`, ids sem `hid__`) pertencem ao grupo do dono e nunca são alvo.
- O plano 08-12 inclui um teste de cobertura que falha se alguma coleção gravada pelo cliente ou pelo servidor não aparecer nesta tabela nem numa lista explícita de ignoradas.

## 4. Ordem de execução do job

O pedido responde 202 antes de apagar e grava `accountDeletions/{uid}`; o resto roda em segundo plano.

1. Conferir de novo o ID token com revogação e `auth_time` de no máximo 5 minutos; recusar `OWNER_HID` e grupo sem `households`.
2. Entrar na mesma fila do sincronismo bancário (`runExclusive`), para uma importação em andamento terminar antes e não recriar dados depois de apagados. Uma importação em andamento é esperada, não cancelada.
3. Revogar os tokens da conta (`revokeRefreshTokens`).
4. Apagar as inscrições de push da pessoa (ou do grupo, no último membro).
5. Remover os itens na Pluggy com o cliente do grupo (melhor esforço: falha da Pluggy é registrada por código, não impede o resto).
6. Apagar as conexões bancárias (isso para o webhook e o agendador).
7. Apagar os dados em lotes de até 400, **sempre filtrando por `ownerId` e `person`** (ou pelo vínculo derivado), uma coleção por vez, as derivadas (pagamentos, aportes, configurações de cartão) a partir dos ids dos documentos já apagados.
8. Segredo (`householdSecrets/{hid}`, conforme o cenário) e perfil (`settings/{hid}`, `households/{hid}`, convites).
9. **Auth por último**: `auth.deleteUser(uid)`.
10. Marcar o estado como `sweep-pending` com `sweepAfter` de cerca de 65 minutos.

Segunda varredura: o ID token antigo continua aceito pelas regras por até cerca de 1 hora, então o cliente poderia recriar algum documento nesse intervalo. Depois de cerca de uma hora o job repete a varredura de dados (mesmos filtros) e só então apaga o próprio documento de controle.

Idempotência e retomada: cada passo pode ser repetido sem falhar nem apagar a mais; o job é retomado na subida do servidor (e periodicamente) a partir do estado em `accountDeletions`. O Auth só sai no fim, para a pessoa poder tentar de novo se algo falhar no meio.

## 5. O que o usuário vê

Nas Configurações, em uma área separada ("Apagar minha conta"):

1. O texto muda conforme o cenário. Um texto diferente para cada situação:
   - **Seu par continua:** "Seus lançamentos, metas, notas, avisos e conexões do banco serão apagados. Seu par continua com os dados compartilhados (Porquinho, contas e eventos em conjunto, categorias)."
   - **Última pessoa:** "Você é a última pessoa deste grupo. Tudo será apagado: lançamentos, Porquinho, metas, categorias, avisos, conexões e credenciais do banco. Isso não tem volta."
2. Reautenticar com a senha (`reauthenticateWithCredential`) e renovar o token.
3. Digitar `APAGAR` exatamente para liberar o botão.
4. Depois do 202, aviso de que a exclusão está em andamento, sair da conta e limpar o que o app guardou no aparelho.
5. A conta do dono não mostra este cartão (cenário C).

## 6. Fora desta fase

- **Recuperar senha** (pesquisa, pergunta 10): fora do escopo. Quem esquecer a senha pede ao dono (script) ou fica para uma fase futura com `sendPasswordResetEmail`.
- **Converter sozinho em casal** (D-05): o modo sozinho não vira casal pela interface.
- **Migração do amigo** (D-11): não há migração. O amigo usa uma conta nova por convite, com senha nova (pergunta 4); o app antigo dele não é tocado.
- Entrar de novo depois de apagar: só com um convite novo; os dados antigos não voltam.

## 7. Consequências a conferir

Efeitos da política que o dono deve conhecer antes de aprovar:

1. **Casal com uma pessoa só.** Depois do cenário A o grupo continua com um membro e o lugar do outro vazio. A aba Casal passa a ter só um lado. Não há convite novo para o lugar vazio nesta fase (a regra atual do segundo link exige o criador do grupo e o lugar vazio; se quem saiu foi o criador, ninguém mais pode convidar). Recomendação: aceitar assim, e tratar "novo par" como fase futura.
2. **O Porquinho fica inteiro com quem permanece**, inclusive os depósitos feitos pela pessoa que saiu (o saldo é do casal e a coleção não guarda a pessoa).
3. **Dados do grupo do dono** (casal legado) não entram em nenhum cenário: a interface esconde o cartão e a rota recusa.
4. **Itens na Pluggy** só são removidos se o grupo tem credenciais cadastradas; falha da Pluggy é registrada e não trava a exclusão.

## 8. Resposta do dono

**Resposta:** opção "recomendada" (manter o compartilhado com quem fica). O último membro apaga tudo. A conta do dono (`OWNER_HID`) não é apagada pela interface. Os dois pontos em aberto da seção 7 foram aceitos como estão:

1. Depois que o par sai, o grupo fica com um membro e o lugar vazio, sem convite novo nesta fase (se quem saiu foi o criador, ninguém mais convida).
2. `savings` não guarda a pessoa, então o Porquinho fica inteiro com quem permanece.

Sem ajustes por cenário: a política das seções 2 a 4 vale como escrita.

**Data:** 2026-11-30 (resposta dada pelo dono na sessão de execução do plano 08-12)
