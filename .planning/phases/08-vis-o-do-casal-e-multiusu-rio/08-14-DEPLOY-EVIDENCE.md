# 08-14: portão local, publicação e conferência

## Situação encontrada em 01/12 (ler antes de tudo)

- O código da fase já está em `origin/main` (push de 30/11 às 18:28, `c6f154c7`), antes deste portão.
- O status do GitHub mostra **`Deployment failed`** no Railway para `c6f154c7` (30/11, 21:28 UTC).
- O último deploy com sucesso é o de `36dfccf3` (27/11, 20:32 UTC), anterior à exigência de `OWNER_HID` (`1c97d4f1`).
- Causa provável, **não confirmada**: falta `OWNER_HID` no Railway. Confirmar no log do deploy que falhou.
- Não conferido: se o servidor antigo está respondendo agora e qual versão da hospedagem e das regras está publicada.
- Consequência para a ordem: definir variáveis no Railway pode disparar um novo deploy. **Fazer o backup (passo 0) antes de mexer nas variáveis.**

## Portão local (01/12, commit `c6f154c7`)

| Verificação | Resultado |
|---|---|
| `npm run build` | ok |
| `npm run lint` | ok |
| `npm run test:core:tz` | 1342 passaram em UTC e em Asia/Tokyo |
| `npm run test:server` | 636 de 636 |
| `npm run test:static` | 878 passaram, 2 pulados, 0 falhas |
| `npm run test:rules` | 19 de 19 |
| `npm run test:emu` | 254 de 254 |
| `DIST_SCAN=1 ... no-legacy-auth.test.js` | 5 de 5 |

- `firestore.indexes.json` não mudou na fase: nenhum índice a publicar.
- `firestore.rules.pre-fase8` é igual às regras anteriores à fase, com uma linha de comentário a mais no topo.
- `firebase.rollback.json` aponta para `firestore.rules.pre-fase8`.

## Variáveis novas do servidor (Railway)

| Nome | Para que serve | Padrão | Obrigatória |
|---|---|---|---|
| `OWNER_HID` | hid do casal do dono; só ele gera convite de grupo | sem padrão | **sim** (sem ela o servidor não sobe) |
| `SECRETS_KEY` | cifra as credenciais Pluggy de cada grupo (32 bytes em base64) | ausente: só o dono usa o banco | não |
| `SECRETS_KEY_PREVIOUS` | rotação da chave | ausente | não |
| `PUBLIC_SERVER_URL` | endereço público do servidor, para o webhook por grupo | ausente: grupos novos só com polling | não |
| `WEBHOOK_URL_KEY` | assina a URL de webhook de cada grupo | ausente: idem | não |
| `MAX_HOUSEHOLDS` | teto de grupos, contando o do dono | 4 | não |
| `INVITES_ENABLED` | só `true` liga os convites | desligado | não (deixar **ausente** até o passo 7) |
| `TRUST_PROXY_HOPS` | saltos de proxy para o IP real | 1 | não |
| `AI_DAILY_CAP_PER_USER` | teto diário de IA por pessoa | 100 (sugerido: 40) | não |

Revisar também `AI_OPEN_PER_DAY` e `AI_PEEK_PER_DAY` (padrão 200 cada).
Para a fase 8 funcionar com o amigo, `SECRETS_KEY` é necessária. Guardar uma cópia fora do Railway.

## Passos em ordem (ações do dono)

Comandos na raiz do projeto, depois de `. ./scripts/dev-env.sh`. Os scripts de produção exigem `FIREBASE_SERVICE_ACCOUNT_FILE` apontando para a chave **fora** do repositório.

### 0. Backup
- `node server/scripts/export-firestore.js --out backups/pre-fase8-<data>.json`
- Conferir: o script lista contagens por coleção; `firebase.rollback.json` aponta para `firestore.rules.pre-fase8`.
- A migração (passo 4) só aceita backup com menos de 24 horas; se passar disso, gerar outro.
- Rollback: não se aplica.

### 1. Variáveis do Railway
- Descobrir o hid: `node server/scripts/create-users.js --list` (a saída tem e-mails; não colar em lugar nenhum).
- Definir `OWNER_HID` primeiro; depois `SECRETS_KEY`, `PUBLIC_SERVER_URL`, `WEBHOOK_URL_KEY`, `MAX_HOUSEHOLDS`. Não definir `INVITES_ENABLED`.
- Rollback: remover as variáveis novas junto com o rollback do servidor.

### 2. Servidor
- O push do código já foi feito. Se definir as variáveis não disparar um deploy, usar "Redeploy" do commit mais recente de `main` no Railway.
- Conferir: deploy Ativo, sem erro de inicialização; log com push e IA ativos; sem `INVITES_ENABLED` definido.
- Rollback: deploy anterior no Railway (`36dfccf3`).

### 3. Hospedagem
- `npm run build` e `firebase deploy --only hosting:coinc --project financias-ratimbum`
- Conferir: "Deploy complete"; **os dois** aparelhos do casal atualizam o app e mostram tudo como antes.
- Rollback: histórico de versões da hospedagem no console.

### 4. Migração das configurações (só depois dos dois aparelhos atualizados)
- Simulação: `node server/scripts/migrate-settings.js --hid <hid>`
- Aplicar: `node server/scripts/migrate-settings.js --hid <hid> --apply --backup backups/pre-fase8-<data>.json`
- Conferir: recarregar os dois aparelhos; mesmas categorias, limites, dia do salário e nomes.
- Rollback: apagar `settings/{hid}` (o `settings/main` não é alterado).

### 5. Regras restritivas
- `firebase deploy --only firestore:rules --project financias-ratimbum`
- Conferir nos dois aparelhos: lançar um gasto, abrir um aviso de limite e marcar como lido, abrir Configurações e a aba Casal.
- Rollback: `firebase deploy --only firestore:rules --config firebase.rollback.json --project financias-ratimbum`

### 6. Fechar o cadastro direto
- Console do Firebase, Authentication, Settings, User actions: desligar criação e exclusão pelo usuário final; conferir o provedor anônimo desligado.
- Conferir: uma tentativa de cadastro fora do convite é recusada.
- Rollback: religar a opção no console.

### 7. Cotas e convites
- Ver o consumo do Firestore (Spark: 50 mil leituras e 20 mil escritas por dia), os limites da conta Groq e o plano do Railway.
- Definir os tetos de IA e só então `INVITES_ENABLED=true`. Esperar o deploy.
- Rollback: remover `INVITES_ENABLED`.

### 8. Contas descartáveis
- Configurações: gerar convite de grupo, abrir em janela anônima, criar conta no modo sozinho. Conferir: sem aba Casal, sem seletor de pessoa, só a área da pessoa e o Porquinho, configurações neutras, banco opcional.
- Criar um segundo grupo no modo casal, gerar o link do par e entrar com a segunda conta.
- Conferir: cada conta vê só os próprios dados; o casal do dono não vê nada delas.
- Apagar todas as contas descartáveis em Configurações, Apagar minha conta; conferir em Authentication e Firestore que nada sobrou e que o casal continua intacto.

### 9. Amigo
- Enviar o convite; ele escolhe modo, nome e gênero, cola as credenciais da própria conta MeuPluggy, conecta um banco.
- Conferir: importação, webhook no log (se não chegar, vale o polling), instalação e login no iPhone dele.
- Aba Casal do dono: "Pode gastar juntos" igual à soma das duas Homes.

## Rollback depois do segundo grupo

**Remover `INVITES_ENABLED` antes de qualquer rollback de cliente ou servidor.** Versões antigas leem `settings/main` e não separam os grupos.
Falha de isolamento (um grupo vê, ocupa ou apaga dado de outro): desligar os convites imediatamente.

## Suposições abertas

| # | Suposição | Se não se confirmar |
|---|---|---|
| A1 | o `webhookUrl` dispara para itens do MeuPluggy | fica só o polling (aceitável) |
| A2 | o widget dispensa o passo do Demo e permite item novo após o teste de 15 dias | o convidado trava na conexão; voltar ao plano 08-10 |
| A3 | guardar no servidor credenciais de cada pessoa cabe no "uso pessoal" da Pluggy | revisar os termos antes de convidar mais gente |

## Respostas do dono

_Preencher com respostas curtas e contagens, sem dados reais._
