import { initializeApp, cert } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { getMessaging } from 'firebase-admin/messaging'
import { PluggyClient } from 'pluggy-sdk'
import { createApp } from './app.js'
import { createAiFeature } from './ai/index.js'
import { parseOrigins } from './auth.js'
import { createInviteService, createInvitesRouter } from './invites.js'
import { createLimiter } from './limiter.js'
import { createPublicInviteRouter } from './public-routes.js'
import { withAfterSync } from './push/after-sync.js'
import { createPushFeature } from './push/index.js'
import { cleanExistingDescriptions, syncAll, syncConnection, syncItem } from './sync.js'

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

initializeApp({ credential: cert(serviceAccount) })
const db = getFirestore()
db.settings({ ignoreUndefinedProperties: true })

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
  pluggy,
  sync,
  origins,
  webhookSecret: webhookSecrets,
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
      .syncAll(db, pluggy)
      .then((r) => console.log('[sync] agendada:', JSON.stringify(r)))
      .catch((err) => console.error('[sync] agendada falhou:', err?.message ?? err))
  setTimeout(run, 30_000)
  setInterval(run, hours * 60 * 60 * 1000)
}
