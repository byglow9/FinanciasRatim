import { initializeApp, cert } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { getMessaging } from 'firebase-admin/messaging'
import { PluggyClient } from 'pluggy-sdk'
import { createApp } from './app.js'
import { createAiFeature } from './ai/index.js'
import { createAccountFeature } from './account-delete.js'
import { parseOrigins } from './auth.js'
import { createInviteService, createInvitesRouter } from './invites.js'
import { createLimiter } from './limiter.js'
import { createPluggyPool } from './pluggy-pool.js'
import { createPublicInviteRouter } from './public-routes.js'
import { parseKey } from './secrets.js'
import { withAfterSync } from './push/after-sync.js'
import { createPushFeature } from './push/index.js'
import { cleanExistingDescriptions, runExclusive, syncAll, syncConnection, syncItem } from './sync.js'

function required(name) {
  const value = process.env[name]
  if (!value) {
    console.error(`Variavel de ambiente obrigatoria ausente: ${name}`)
    process.exit(1)
  }
  return value
}

const pluggy = new PluggyClient({
  clientId: required('PLUGGY_CLIENT_ID'),
  clientSecret: required('PLUGGY_CLIENT_SECRET'),
})
const serviceAccount = JSON.parse(required('FIREBASE_SERVICE_ACCOUNT'))
const origins = parseOrigins(required('ALLOWED_ORIGINS'))
// Casal do dono (D-02: so ele gera convite de grupo novo). Sem OWNER_HID o servidor nao sobe.
const ownerHid = required('OWNER_HID')
// Convites ficam desligados ate o passo final da fase 8: so a string "true" liga.
const invitesEnabled = process.env.INVITES_ENABLED === 'true'
const maxHouseholds = process.env.MAX_HOUSEHOLDS ?? '4'
// Saltos de proxy confiaveis para req.ip (Railway: 1). 0 desliga.
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 1)

if (process.env.APP_API_KEY) {
  console.warn('[server] APP_API_KEY nao e mais usada (a API aceita so token do Firebase); remova a variavel')
}

// Webhook da Pluggy (REV-06): segredo opcional. Sem ele a rota nao existe e o servidor segue so
// com o polling; por isso nao usa required() (o deploy nao pode derrubar o servidor antes de a
// variavel existir). PREVIOUS cobre a janela de rotacao do segredo.
const webhookSecrets = [
  process.env.PLUGGY_WEBHOOK_SECRET,
  process.env.PLUGGY_WEBHOOK_SECRET_PREVIOUS,
].filter(Boolean)
if (webhookSecrets.length === 0) {
  console.warn('[server] PLUGGY_WEBHOOK_SECRET ausente: webhook da Pluggy desativado (so polling)')
} else {
  console.log('[server] webhook da Pluggy ativo em POST /webhooks/pluggy')
}

// Webhook por grupo (D-07): WEBHOOK_URL_KEY assina a URL de cada grupo e PUBLIC_SERVER_URL e o
// endereco publico do servidor. Sem as duas, o grupo novo segue so com o polling, sem erro.
const webhookUrlKey = process.env.WEBHOOK_URL_KEY || undefined
const publicServerUrl = process.env.PUBLIC_SERVER_URL || undefined
if (!webhookUrlKey || !publicServerUrl) {
  console.warn('[server] WEBHOOK_URL_KEY ou PUBLIC_SERVER_URL ausente: grupos novos ficam so com o polling')
} else {
  console.log('[server] webhook por grupo ativo em POST /webhooks/pluggy/h/:hid/:sig')
}

initializeApp({ credential: cert(serviceAccount) })
const db = getFirestore()
db.settings({ ignoreUndefinedProperties: true })

// Credenciais da Pluggy por grupo (D-07): cifradas com SECRETS_KEY (32 bytes em base64);
// SECRETS_KEY_PREVIOUS cobre a janela de rotacao. Chave ausente ou invalida desliga so essa funcao:
// o servidor sobe e o dono segue com o cliente do ambiente. Nunca imprime o valor da chave.
const secretKeys = []
const currentKey = parseKey(process.env.SECRETS_KEY)
if (currentKey) {
  secretKeys.push(currentKey)
  if (process.env.SECRETS_KEY_PREVIOUS) {
    const previousKey = parseKey(process.env.SECRETS_KEY_PREVIOUS)
    if (previousKey) secretKeys.push(previousKey)
    else console.warn('[server] SECRETS_KEY_PREVIOUS invalida: ignorada')
  }
  console.log('[server] credenciais da Pluggy por grupo ativas')
} else {
  console.warn(
    process.env.SECRETS_KEY
      ? '[server] SECRETS_KEY invalida (esperado 32 bytes em base64): credenciais por grupo desativadas'
      : '[server] SECRETS_KEY ausente: credenciais por grupo desativadas (so o dono usa o banco)'
  )
}
// O cliente do ambiente atende so o OWNER_HID; os demais grupos usam o proprio segredo ou nenhum.
const bank = createPluggyPool({
  db,
  ownerHid,
  ownerClient: pluggy,
  keys: secretKeys,
  createClient: (cfg) => new PluggyClient(cfg),
  limiter: createLimiter({ max: 5, windowMs: 10 * 60_000 }),
})

// Trilhas montadas depois do requireOwner (push agora; IA e avisos de limite entram aqui).
const push = createPushFeature({ db, messaging: getMessaging() })
const features = [push, createAiFeature({ db })]

// Convites e cadastro (D-01 a D-04): servico com Admin SDK, router autenticado em /api/invites e
// rotas publicas em /public/invite com freio por IP (10 por 15 min) e global (60 por hora).
const invites = createInviteService({
  db,
  auth: getAuth(),
  env: { OWNER_HID: ownerHid, INVITES_ENABLED: String(invitesEnabled), MAX_HOUSEHOLDS: maxHouseholds },
})
features.push({ mounts: [{ path: '/api/invites', router: createInvitesRouter({ service: invites }) }] })

// Exclusao de conta (D-10): rota /api/account, job na mesma fila do sync e retomada na subida
// (feature.start roda depois de app.listen). So o servidor grava accountDeletions.
features.push(
  createAccountFeature({
    db,
    auth: getAuth(),
    verifyToken: (token, checkRevoked) => getAuth().verifyIdToken(token, checkRevoked === true),
    pluggyFor: bank.pluggyFor,
    forgetPluggy: bank.forget,
    runExclusive,
    ownerHid,
  })
)
const publicRouters = [
  {
    path: '/public/invite',
    router: createPublicInviteRouter({
      service: invites,
      ipLimiter: createLimiter({ max: 10, windowMs: 15 * 60_000 }),
      globalLimiter: createLimiter({ max: 60, windowMs: 60 * 60_000 }),
    }),
  },
]

// Rota, webhook e agendador usam o mesmo sync envolvido: depois de importar, o push avalia os
// avisos da pessoa sem atrasar nem alterar a sincronizacao.
const sync = withAfterSync(
  { syncAll, syncConnection, cleanExistingDescriptions, syncItem },
  push.afterSync,
  { ownerOf: push.ownerOfItem }
)

const app = createApp({
  verifyToken: (token) => getAuth().verifyIdToken(token),
  db,
  pluggyFor: bank.pluggyFor,
  bank,
  sync,
  origins,
  webhookSecret: webhookSecrets,
  webhookUrlKey,
  publicServerUrl,
  ownerHid,
  features,
  publicRouters,
  trustProxy: trustProxyHops,
})

const port = Number(process.env.PORT ?? 3000)
app.listen(port, () => console.log(`[server] ouvindo na porta ${port}`))
for (const feature of features) feature.start?.()

// Agendador: sincroniza todas as conexões (sem hid), cada uma com o ownerId gravado nela.
const hours = Number(process.env.SYNC_INTERVAL_HOURS ?? 6)
if (hours > 0) {
  const run = () =>
    sync
      .syncAll(db, bank.pluggyFor)
      .then((r) => console.log('[sync] agendada:', JSON.stringify(r)))
      .catch((err) => console.error('[sync] agendada falhou:', err?.message ?? err))
  setTimeout(run, 30_000)
  setInterval(run, hours * 60 * 60 * 1000)
}
