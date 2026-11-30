import express from 'express'
import cors from 'cors'
import { Timestamp } from 'firebase-admin/firestore'
import { monthRange } from '../../shared/core/time.js'
import { originGuard, requireOwner } from './auth.js'
import {
  HANDLED_EVENTS,
  ITEM_ID_RE,
  createSeenEvents,
  secretMatches,
  validateWebhookBody,
} from './webhook.js'

const PEOPLE = ['ele', 'ela']

// Fabrica do app Express. Tudo que toca o mundo externo entra por `deps`, para teste:
// verifyToken(token) -> claims; db (Firestore Admin); pluggy; sync; origins; now;
// webhookSecret (string, lista ou ausente: sem segredo a rota do webhook nao existe).
// O dono dos dados vem sempre de req.owner (token verificado), nunca do corpo (FUND-04).
export function createApp({
  verifyToken,
  db,
  pluggy,
  sync,
  origins,
  now = () => new Date(),
  webhookSecret,
  features = [],
  publicRouters = [],
  trustProxy = 0,
}) {
  if (!Array.isArray(origins) || origins.length === 0) {
    throw new Error('ALLOWED_ORIGINS obrigatoria: informe ao menos uma origem')
  }
  // features: lista de { mounts: [{ path, router }] }. Cada router e montado depois do requireOwner,
  // so em caminhos /api/ (as trilhas de push e de IA entram por aqui, sem mexer mais neste arquivo).
  for (const feature of features) {
    for (const mount of feature?.mounts ?? []) {
      if (typeof mount?.path !== 'string' || !mount.path.startsWith('/api/') || !mount.router) {
        throw new Error('feature invalida: o caminho de cada router deve comecar com /api/')
      }
    }
  }

  // publicRouters: lista de { path, router } montados ANTES do portao /api, cada um atras do originGuard
  // e so em caminhos /public/ (convite e cadastro: nao ha token do Firebase, o token do convite autentica).
  for (const mount of publicRouters) {
    if (typeof mount?.path !== 'string' || !mount.path.startsWith('/public/') || !mount.router) {
      throw new Error('rota publica invalida: o caminho de cada router deve comecar com /public/')
    }
  }

  const app = express()
  // Atras do proxy (Railway) o IP real vem do cabecalho; numero de saltos confiaveis (0 = desligado).
  if (Number(trustProxy) > 0) app.set('trust proxy', Number(trustProxy))
  app.use(cors({ origin: origins }))
  app.use(express.json())

  app.get('/health', (_req, res) => res.json({ ok: true }))

  // Webhook da Pluggy (REV-06): publico, fora de /api. A Pluggy nao envia Origin nem token do
  // Firebase; so o cabecalho secreto autentica. Sem segredo configurado a rota nao existe (404).
  const secrets = (Array.isArray(webhookSecret) ? webhookSecret : [webhookSecret]).filter(
    (s) => typeof s === 'string' && s
  )
  if (secrets.length > 0) {
    const seen = createSeenEvents()
    app.post('/webhooks/pluggy', (req, res) => {
      if (!secretMatches(req.get('x-webhook-secret'), secrets)) {
        return res.status(401).json({ error: 'Nao autorizado' })
      }
      const parsed = validateWebhookBody(req.body)
      if (!parsed.ok) return res.status(400).json({ error: 'Evento invalido' })
      const { event, eventId, itemId } = parsed
      // Responde antes de ler banco ou sincronizar (limite de 10 s da Pluggy).
      const handled = HANDLED_EVENTS.has(event)
      res.status(200).json(handled ? { ok: true } : { ok: true, ignored: true })
      if (!handled) return
      // Reenvio do mesmo evento (a Pluggy tenta ate 3 vezes): so o primeiro sincroniza.
      if (seen.seen(eventId)) return

      // O dono vem sempre do documento bankConnections/{itemId}, nunca do corpo.
      ;(async () => {
        try {
          const ref = db.collection('bankConnections').doc(itemId)
          const snap = await ref.get()
          if (!snap.exists) return
          // Evidencia de entrega para o dono (D-07): so para item conhecido, por merge.
          await ref.set({ lastWebhookAt: Timestamp.now(), lastWebhookEvent: event }, { merge: true })
          await sync.syncItem(db, pluggy, itemId)
          console.log('[webhook]', event, 'item=' + itemId.slice(0, 8))
        } catch (err) {
          console.error('[webhook] falha no processamento:', err?.message ?? err)
        }
      })()
    })
  }

  for (const mount of publicRouters) app.use(mount.path, originGuard(origins), mount.router)
  if (publicRouters.length > 0) {
    // Corpo malformado nas rotas publicas: resposta fixa, sem detalhe do parser.
    app.use('/public', (_err, _req, res, _next) => res.status(400).json({ error: 'Dados invalidos' }))
  }

  app.use('/api', originGuard(origins), requireOwner(verifyToken))

  for (const feature of features) {
    for (const mount of feature.mounts ?? []) app.use(mount.path, mount.router)
  }

  const handle = (fn) => (req, res) =>
    fn(req, res).catch((err) => {
      console.error(`[api] ${req.method} ${req.path}:`, err?.message ?? err)
      res.status(500).json({ error: err?.message ?? 'Erro interno' })
    })

  // Token de curta duração para abrir o widget Pluggy Connect no site.
  app.post(
    '/api/connect-token',
    handle(async (req, res) => {
      const { person, itemId } = req.body ?? {}
      if (itemId !== undefined) {
        // Reconectar (REV-07): token para atualizar um item existente, so do dono.
        if (typeof itemId !== 'string' || !ITEM_ID_RE.test(itemId)) {
          return res.status(400).json({ error: 'Dados invalidos' })
        }
        const snap = await db.collection('bankConnections').doc(itemId).get()
        if (!snap.exists) return res.status(404).json({ error: 'Conexao nao encontrada' })
        const doc = snap.data()
        // Dono vem do token do Firebase; documento sem dono tambem e barrado.
        if (!doc.ownerId || doc.ownerId !== req.owner.hid) {
          return res.status(403).json({ error: 'Sem acesso' })
        }
        // A pessoa e a do documento, nunca a do corpo.
        const { accessToken } = await pluggy.createConnectToken(itemId, { clientUserId: doc.person })
        return res.json({ accessToken })
      }
      if (!PEOPLE.includes(person)) return res.status(400).json({ error: 'Pessoa invalida' })
      const { accessToken } = await pluggy.createConnectToken(undefined, { clientUserId: person })
      res.json({ accessToken })
    })
  )

  // Registra o banco recém-conectado para uma pessoa e já faz a primeira importação.
  app.post(
    '/api/connections',
    handle(async (req, res) => {
      const { person, itemId } = req.body ?? {}
      if (!PEOPLE.includes(person) || typeof itemId !== 'string' || !itemId) {
        return res.status(400).json({ error: 'Dados invalidos' })
      }
      const ownerId = req.owner.hid
      const ref = db.collection('bankConnections').doc(itemId)
      const existing = await ref.get()
      if (!existing.exists) {
        const item = await pluggy.fetchItem(itemId)
        // Importa só a partir do início do mês atual (horário de Brasília) para
        // não misturar com o histórico que já foi lançado à mão.
        await ref.set({
          ownerId,
          person,
          itemId,
          connectorName: item.connector?.name ?? null,
          connectorImageUrl: item.connector?.imageUrl ?? null,
          status: item.status,
          importFrom: Timestamp.fromDate(monthRange(now()).start),
          createdAt: Timestamp.now(),
        })
      } else if (existing.data().ownerId !== ownerId) {
        return res.status(403).json({ error: 'Sem acesso' })
      } else if (existing.data().person !== person) {
        return res.status(409).json({ error: 'Este banco ja esta conectado na outra aba' })
      }
      const saved = await ref.get()
      const summary = await sync.syncConnection(db, pluggy, { itemId, ...saved.data() })
      res.json(summary)
    })
  )

  // Desconecta o banco. Os lançamentos já importados continuam no site.
  app.delete(
    '/api/connections/:itemId',
    handle(async (req, res) => {
      const { itemId } = req.params
      const ref = db.collection('bankConnections').doc(itemId)
      const snap = await ref.get()
      if (!snap.exists) return res.status(404).json({ error: 'Conexao nao encontrada' })
      if (snap.data().ownerId !== req.owner.hid) return res.status(403).json({ error: 'Sem acesso' })
      try {
        await pluggy.deleteItem(itemId)
      } catch (err) {
        console.warn(`[api] nao foi possivel remover o item ${itemId} na Pluggy:`, err?.message)
      }
      await ref.delete()
      res.json({ ok: true })
    })
  )

  app.post(
    '/api/maintenance/clean-descriptions',
    handle(async (req, res) => {
      res.json(await sync.cleanExistingDescriptions(db, req.owner.hid))
    })
  )

  app.post(
    '/api/sync',
    handle(async (req, res) => {
      res.json({ results: await sync.syncAll(db, pluggy, { hid: req.owner.hid }) })
    })
  )

  return app
}
