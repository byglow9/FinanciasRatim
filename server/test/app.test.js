import { test, describe, before, after, beforeEach, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { randomBytes } from 'node:crypto'
import { monthRange } from '../../shared/core/time.js'
import { createPluggyPool } from '../src/pluggy-pool.js'
import { buildWebhookUrl, webhookSignature } from '../src/webhook.js'
import { createLimiter } from '../src/limiter.js'
import { createFakeFirestore } from './_fake-firestore.js'

// Testes HTTP do servidor com verificador de token, banco, Pluggy e sync falsos.
const ORIGIN = 'https://app.exemplo.test'
const OTHER_ORIGIN = 'https://evil.exemplo.test'
const NOW = new Date('2026-11-17T15:00:00Z')

const CLAIMS = {
  'tok-ele': { uid: 'u-ele', hid: 'casalA', person: 'ele' },
  'tok-outro': { uid: 'u-outro', hid: 'casalB', person: 'ele' },
  'tok-semhid': { uid: 'u-sem' },
  'tok-c': { uid: 'u-c', hid: 'casalC', person: 'ele' },
  'tok-grp': { uid: 'u-grp', hid: 'grp_casalBBBB', person: 'ele' },
}

const verifyToken = async (token) => {
  const claims = CLAIMS[token]
  if (!claims) throw new Error('token invalido')
  return claims
}

// Firestore falso em memoria: collection(nome).doc(id) com get, set e delete.
function fakeDb() {
  const store = new Map()
  return {
    store,
    collection(name) {
      return {
        doc(id) {
          const key = `${name}/${id}`
          return {
            id,
            async get() {
              const data = store.get(key)
              return { exists: data !== undefined, id, data: () => (data ? { ...data } : undefined) }
            },
            async set(data, opts) {
              store.set(key, opts?.merge ? { ...(store.get(key) ?? {}), ...data } : { ...data })
            },
            async delete() {
              store.delete(key)
            },
          }
        },
      }
    },
  }
}

function fakePluggy(calls) {
  return {
    async createConnectToken(itemId, options) {
      calls.push(['createConnectToken', itemId, options])
      return { accessToken: 'connect-token-falso' }
    },
    async fetchItem(itemId) {
      calls.push(['fetchItem', itemId])
      return { id: itemId, status: 'UPDATED', connector: { name: 'Banco X', imageUrl: null } }
    },
    async deleteItem(itemId) {
      calls.push(['deleteItem', itemId])
    },
  }
}

function fakeSync(calls) {
  return {
    async syncAll(db, pluggy, opts) {
      calls.push(['syncAll', opts])
      return [{ itemId: 'i1', imported: 1 }]
    },
    async syncConnection(db, pluggy, connection) {
      calls.push(['syncConnection', connection])
      return { itemId: connection.itemId, person: connection.person, imported: 0 }
    },
    async cleanExistingDescriptions(db, hid) {
      calls.push(['cleanExistingDescriptions', hid])
      return { transactions: 0, imports: 0 }
    },
    async syncItem(db, pluggy, itemId) {
      calls.push(['syncItem', itemId])
      if (itemId === 'item-falha-1') throw new Error('falha simulada')
      return {}
    },
  }
}

// Repete fn ate valer (o processamento do webhook roda depois do 200).
async function waitFor(fn, { timeoutMs = 3000, stepMs = 10 } = {}) {
  const limit = Date.now() + timeoutMs
  while (Date.now() < limit) {
    if (await fn()) return
    await new Promise((r) => setTimeout(r, stepMs))
  }
  throw new Error('waitFor: tempo esgotado')
}

const WH_SECRET = 'segredo-de-teste-0123456789abcdef'

describe('createApp', () => {
  let server
  let base
  let db
  let calls

  before(async () => {
    db = fakeDb()
    calls = []
    const app = createApp({
      verifyToken,
      db,
      pluggy: fakePluggy(calls),
      sync: fakeSync(calls),
      origins: [ORIGIN],
      now: () => NOW,
      webhookSecret: WH_SECRET,
    })
    await new Promise((resolve) => {
      server = app.listen(0, resolve)
    })
    base = `http://127.0.0.1:${server.address().port}`
  })

  after(async () => {
    await new Promise((resolve) => server.close(resolve))
  })

  beforeEach(() => {
    db.store.clear()
    calls.length = 0
  })

  const call = (path, { method = 'GET', token, origin, body, headers = {} } = {}) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(origin ? { origin } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    })

  test('createApp lanca erro se origins for vazio', () => {
    assert.throws(
      () => createApp({ verifyToken, db, pluggy: {}, sync: {}, origins: [] }),
      /ALLOWED_ORIGINS/
    )
  })

  test('GET /health responde 200 sem token', async () => {
    const res = await call('/health')
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { ok: true })
  })

  test('sem Authorization responde 401', async () => {
    const res = await call('/api/sync', { method: 'POST' })
    assert.equal(res.status, 401)
  })

  test('cabecalho que nao e Bearer responde 401', async () => {
    const res = await call('/api/sync', { method: 'POST', headers: { authorization: 'Basic abc' } })
    assert.equal(res.status, 401)
  })

  test('verificador que lanca responde 401', async () => {
    const res = await call('/api/sync', { method: 'POST', token: 'qualquer-coisa' })
    assert.equal(res.status, 401)
  })

  test('token sem hid responde 403', async () => {
    const res = await call('/api/sync', { method: 'POST', token: 'tok-semhid' })
    assert.equal(res.status, 403)
    assert.deepEqual(await res.json(), { error: 'Sem acesso' })
  })

  test('x-api-key sozinha nao autentica', async () => {
    const res = await call('/api/sync', { method: 'POST', headers: { 'x-api-key': 'segredo' } })
    assert.equal(res.status, 401)
  })

  test('Origin fora da lista responde 403 mesmo com token valido', async () => {
    const res = await call('/api/sync', { method: 'POST', token: 'tok-ele', origin: OTHER_ORIGIN })
    assert.equal(res.status, 403)
    assert.deepEqual(await res.json(), { error: 'Origem nao autorizada' })
    assert.equal(calls.length, 0)
  })

  test('Origin permitida passa e sem Origin (curl) passa com token valido', async () => {
    const withOrigin = await call('/api/sync', { method: 'POST', token: 'tok-ele', origin: ORIGIN })
    assert.equal(withOrigin.status, 200)
    const without = await call('/api/sync', { method: 'POST', token: 'tok-ele' })
    assert.equal(without.status, 200)
  })

  test('preflight de origem permitida libera Authorization', async () => {
    const res = await call('/api/sync', {
      method: 'OPTIONS',
      origin: ORIGIN,
      headers: {
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization,content-type',
      },
    })
    assert.ok(res.status === 200 || res.status === 204)
    assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN)
    assert.match(res.headers.get('access-control-allow-headers') ?? '', /authorization/i)
  })

  test('POST /api/connect-token valida a pessoa', async () => {
    const bad = await call('/api/connect-token', {
      method: 'POST',
      token: 'tok-ele',
      body: { person: 'porquinho' },
    })
    assert.equal(bad.status, 400)
    const ok = await call('/api/connect-token', {
      method: 'POST',
      token: 'tok-ele',
      body: { person: 'ela' },
    })
    assert.equal(ok.status, 200)
    assert.deepEqual(await ok.json(), { accessToken: 'connect-token-falso' })
  })

  describe('POST /api/connect-token com itemId (reconectar, REV-07)', () => {
    const tokenCall = (body, token = 'tok-ele') =>
      call('/api/connect-token', { method: 'POST', token, body })
    const tokenCalls = () => calls.filter((c) => c[0] === 'createConnectToken')

    test('dono: 200 e token emitido para o item com a pessoa do documento', async () => {
      db.store.set('bankConnections/item-reconnect-1', { ownerId: 'casalA', person: 'ele' })
      const res = await tokenCall({ itemId: 'item-reconnect-1' })
      assert.equal(res.status, 200)
      assert.deepEqual(await res.json(), { accessToken: 'connect-token-falso' })
      assert.deepEqual(tokenCalls(), [
        ['createConnectToken', 'item-reconnect-1', { clientUserId: 'ele' }],
      ])
    })

    test('a pessoa do corpo e ignorada: vale a do documento', async () => {
      db.store.set('bankConnections/item-reconnect-1', { ownerId: 'casalA', person: 'ele' })
      const res = await tokenCall({ itemId: 'item-reconnect-1', person: 'ela' })
      assert.equal(res.status, 200)
      assert.equal(tokenCalls()[0][2].clientUserId, 'ele')
    })

    test('conexao de outro dono: 403 sem chamar a Pluggy', async () => {
      db.store.set('bankConnections/item-reconnect-1', { ownerId: 'casalA', person: 'ele' })
      const res = await tokenCall({ itemId: 'item-reconnect-1' }, 'tok-outro')
      assert.equal(res.status, 403)
      assert.deepEqual(await res.json(), { error: 'Sem acesso' })
      assert.equal(tokenCalls().length, 0)
    })

    test('documento sem ownerId: 403 sem chamar a Pluggy', async () => {
      db.store.set('bankConnections/item-reconnect-2', { person: 'ele' })
      const res = await tokenCall({ itemId: 'item-reconnect-2' })
      assert.equal(res.status, 403)
      assert.equal(tokenCalls().length, 0)
    })

    test('conexao inexistente: 404 sem chamar a Pluggy', async () => {
      const res = await tokenCall({ itemId: 'item-nao-existe' })
      assert.equal(res.status, 404)
      assert.deepEqual(await res.json(), { error: 'Conexao nao encontrada' })
      assert.equal(tokenCalls().length, 0)
    })

    test('itemId malformado: 400 sem chamar a Pluggy', async () => {
      for (const itemId of ['../x', 12345678, '', 'curto', null]) {
        const res = await tokenCall({ itemId })
        assert.equal(res.status, 400, `itemId ${JSON.stringify(itemId)}`)
        assert.deepEqual(await res.json(), { error: 'Dados invalidos' })
      }
      assert.equal(tokenCalls().length, 0)
    })

    test('sem itemId e sem pessoa valida: 400 Pessoa invalida; so pessoa continua 200', async () => {
      const bad = await tokenCall({})
      assert.equal(bad.status, 400)
      assert.deepEqual(await bad.json(), { error: 'Pessoa invalida' })
      const ok = await tokenCall({ person: 'ela' })
      assert.equal(ok.status, 200)
      assert.deepEqual(tokenCalls(), [['createConnectToken', undefined, { clientUserId: 'ela' }]])
    })
  })

  test('POST /api/connections grava ownerId do token e ignora o do corpo', async () => {
    const res = await call('/api/connections', {
      method: 'POST',
      token: 'tok-ele',
      body: { itemId: 'item-1', person: 'ele', ownerId: 'casalB' },
    })
    assert.equal(res.status, 200)
    const saved = db.store.get('bankConnections/item-1')
    assert.equal(saved.ownerId, 'casalA')
    assert.equal(saved.person, 'ele')
    assert.equal(saved.importFrom.toDate().getTime(), monthRange(NOW).start.getTime())
    const sync = calls.find((c) => c[0] === 'syncConnection')
    assert.equal(sync[1].ownerId, 'casalA')
  })

  test('POST /api/connections valida person e itemId', async () => {
    const badPerson = await call('/api/connections', {
      method: 'POST',
      token: 'tok-ele',
      body: { itemId: 'item-1', person: 'porquinho' },
    })
    assert.equal(badPerson.status, 400)
    const noItem = await call('/api/connections', {
      method: 'POST',
      token: 'tok-ele',
      body: { person: 'ele' },
    })
    assert.equal(noItem.status, 400)
    assert.equal(db.store.size, 0)
  })

  test('POST /api/connections de item de outro dono responde 403 sem sincronizar', async () => {
    db.store.set('bankConnections/item-2', { ownerId: 'casalB', person: 'ele' })
    const res = await call('/api/connections', {
      method: 'POST',
      token: 'tok-ele',
      body: { itemId: 'item-2', person: 'ele' },
    })
    assert.equal(res.status, 403)
    assert.equal(calls.some((c) => c[0] === 'syncConnection'), false)
    assert.equal(db.store.get('bankConnections/item-2').ownerId, 'casalB')
  })

  test('POST /api/connections do mesmo dono em outra person responde 409', async () => {
    db.store.set('bankConnections/item-3', { ownerId: 'casalA', person: 'ele' })
    const res = await call('/api/connections', {
      method: 'POST',
      token: 'tok-ele',
      body: { itemId: 'item-3', person: 'ela' },
    })
    assert.equal(res.status, 409)
    assert.equal(calls.some((c) => c[0] === 'syncConnection'), false)
  })

  test('DELETE de conexao de outro dono responde 403 sem chamar a Pluggy nem apagar', async () => {
    db.store.set('bankConnections/item-4', { ownerId: 'casalB', person: 'ele' })
    const res = await call('/api/connections/item-4', { method: 'DELETE', token: 'tok-ele' })
    assert.equal(res.status, 403)
    assert.equal(calls.some((c) => c[0] === 'deleteItem'), false)
    assert.ok(db.store.has('bankConnections/item-4'))
  })

  test('DELETE de conexao inexistente responde 404', async () => {
    const res = await call('/api/connections/nao-existe', { method: 'DELETE', token: 'tok-ele' })
    assert.equal(res.status, 404)
  })

  test('DELETE de conexao do proprio dono remove na Pluggy e no Firestore', async () => {
    db.store.set('bankConnections/item-5', { ownerId: 'casalA', person: 'ele' })
    const res = await call('/api/connections/item-5', { method: 'DELETE', token: 'tok-ele' })
    assert.equal(res.status, 200)
    assert.deepEqual(calls.find((c) => c[0] === 'deleteItem'), ['deleteItem', 'item-5'])
    assert.equal(db.store.has('bankConnections/item-5'), false)
  })

  test('POST /api/sync e clean-descriptions usam o hid do token', async () => {
    const sync = await call('/api/sync', { method: 'POST', token: 'tok-outro' })
    assert.equal(sync.status, 200)
    assert.deepEqual(await sync.json(), { results: [{ itemId: 'i1', imported: 1 }] })
    assert.deepEqual(calls.find((c) => c[0] === 'syncAll')[1], { hid: 'casalB' })

    const clean = await call('/api/maintenance/clean-descriptions', {
      method: 'POST',
      token: 'tok-ele',
    })
    assert.equal(clean.status, 200)
    assert.deepEqual(calls.find((c) => c[0] === 'cleanExistingDescriptions'), [
      'cleanExistingDescriptions',
      'casalA',
    ])
  })
})

describe('POST /webhooks/pluggy', () => {
  let server
  let base
  let db
  let calls

  const start = async (opts) => {
    const app = createApp({
      verifyToken,
      db,
      pluggy: fakePluggy(calls),
      sync: fakeSync(calls),
      origins: [ORIGIN],
      now: () => NOW,
      ...opts,
    })
    const s = await new Promise((resolve) => {
      const l = app.listen(0, () => resolve(l))
    })
    return { s, url: `http://127.0.0.1:${s.address().port}` }
  }

  before(async () => {
    db = fakeDb()
    calls = []
    const started = await start({ webhookSecret: WH_SECRET })
    server = started.s
    base = started.url
  })

  after(async () => {
    await new Promise((resolve) => server.close(resolve))
  })

  beforeEach(() => {
    db.store.clear()
    calls.length = 0
    mock.restoreAll()
  })

  const hook = (body, { secret = WH_SECRET, path = '/webhooks/pluggy', url = base } = {}) =>
    fetch(`${url}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(secret ? { 'x-webhook-secret': secret } : {}),
      },
      body: JSON.stringify(body),
    })

  const ev = (extra = {}) => ({
    event: 'item/updated',
    eventId: `ev-${Math.random().toString(36).slice(2)}`,
    itemId: 'item-webhook-1',
    ...extra,
  })

  const seedItem = (itemId = 'item-webhook-1') =>
    db.store.set(`bankConnections/${itemId}`, { ownerId: 'casalA', person: 'ele' })

  const syncCalls = () => calls.filter((c) => c[0] === 'syncItem')

  test('sem segredo ou com segredo errado responde 401 e nao sincroniza', async () => {
    seedItem()
    const none = await hook(ev(), { secret: null })
    assert.equal(none.status, 401)
    assert.deepEqual(await none.json(), { error: 'Nao autorizado' })
    const wrong = await hook(ev(), { secret: 'errado' })
    assert.equal(wrong.status, 401)
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(syncCalls().length, 0)
  })

  test('segredo na query string sem cabecalho responde 401', async () => {
    seedItem()
    const res = await hook(ev(), { secret: null, path: `/webhooks/pluggy?secret=${WH_SECRET}` })
    assert.equal(res.status, 401)
    assert.equal(syncCalls().length, 0)
  })

  test('os 4 eventos tratados respondem 200 e disparam um syncItem cada', async () => {
    seedItem()
    for (const event of [
      'item/updated',
      'transactions/created',
      'transactions/updated',
      'transactions/deleted',
    ]) {
      calls.length = 0
      const res = await hook(ev({ event }))
      assert.equal(res.status, 200)
      assert.deepEqual(await res.json(), { ok: true })
      await waitFor(() => syncCalls().length === 1)
      assert.deepEqual(syncCalls()[0], ['syncItem', 'item-webhook-1'])
    }
  })

  test('evento fora da lista responde 200 ignored e nao sincroniza', async () => {
    seedItem()
    const res = await hook(ev({ event: 'item/login_succeeded' }))
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { ok: true, ignored: true })
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(syncCalls().length, 0)
  })

  test('corpo invalido responde 400', async () => {
    seedItem()
    for (const body of [
      { event: 'item/updated', itemId: 'item-webhook-1' },
      { event: 'item/updated', eventId: 'ev-x' },
      { event: 'item/updated', eventId: 'ev-x', itemId: 'x' },
      { event: 'item/updated', eventId: 'ev-x', itemId: 'a/b/c/d/e/f' },
      { eventId: 'ev-x', itemId: 'item-webhook-1' },
    ]) {
      const res = await hook(body)
      assert.equal(res.status, 400)
      assert.deepEqual(await res.json(), { error: 'Evento invalido' })
    }
    assert.equal(syncCalls().length, 0)
  })

  test('item desconhecido responde 200, nao sincroniza e nao cria documento', async () => {
    const res = await hook(ev({ itemId: 'item-desconhecido-1' }))
    assert.equal(res.status, 200)
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(syncCalls().length, 0)
    assert.equal(db.store.has('bankConnections/item-desconhecido-1'), false)
  })

  test('o mesmo eventId duas vezes gera um unico syncItem', async () => {
    seedItem()
    const body = ev({ eventId: 'ev-repetido-1' })
    assert.equal((await hook(body)).status, 200)
    assert.equal((await hook(body)).status, 200)
    await waitFor(() => syncCalls().length >= 1)
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(syncCalls().length, 1)
  })

  test('ownerId e clientUserId do corpo nao mudam o dono e a evidencia e gravada por merge', async () => {
    seedItem()
    const res = await hook(ev({ ownerId: 'casalB', clientUserId: 'casalB' }))
    assert.equal(res.status, 200)
    await waitFor(() => db.store.get('bankConnections/item-webhook-1')?.lastWebhookAt)
    const doc = db.store.get('bankConnections/item-webhook-1')
    assert.equal(doc.ownerId, 'casalA')
    assert.equal(doc.person, 'ele')
    assert.equal(doc.lastWebhookEvent, 'item/updated')
    assert.ok(doc.lastWebhookAt)
  })

  test('sem webhookSecret a rota nao existe (404)', async () => {
    const started = await start({})
    try {
      const res = await hook(ev(), { url: started.url })
      assert.equal(res.status, 404)
    } finally {
      await new Promise((resolve) => started.s.close(resolve))
    }
  })

  test('/api/sync continua exigindo token mesmo com o cabecalho do webhook', async () => {
    const res = await fetch(`${base}/api/sync`, {
      method: 'POST',
      headers: { 'x-webhook-secret': WH_SECRET },
    })
    assert.equal(res.status, 401)
    assert.equal(calls.filter((c) => c[0] === 'syncAll').length, 0)
  })

  test('falha do syncItem depois do 200 so gera console.error sem o segredo', async () => {
    seedItem('item-falha-1')
    const errors = mock.method(console, 'error', () => {})
    const logs = mock.method(console, 'log', () => {})
    const warns = mock.method(console, 'warn', () => {})
    const res = await hook(ev({ itemId: 'item-falha-1' }))
    assert.equal(res.status, 200)
    await waitFor(() => errors.mock.callCount() >= 1)
    assert.deepEqual(syncCalls()[0], ['syncItem', 'item-falha-1'])
    const all = [errors, logs, warns].flatMap((m) =>
      m.mock.calls.flatMap((c) => c.arguments.map((a) => String(a)))
    )
    assert.ok(all.length > 0)
    for (const text of all) assert.equal(text.includes(WH_SECRET), false)
  })
})

describe('credenciais da Pluggy por grupo (D-07)', () => {
  const WEBHOOK_KEY = 'chave-da-url-do-webhook-0123456789abcdef'
  const KEY = randomBytes(32)
  const ID_B = 'client-id-do-grupo-B-0123456789'
  const SECRET_B = 'segredo-do-grupo-B-ABCDEF-0123456789'
  let server
  let base
  let db
  let pool
  let calls
  let rejectNext
  let logs

  const ownerClient = () => ({
    async createConnectToken(itemId, options) {
      calls.push(['dono', itemId, options])
      return { accessToken: 'token-do-dono' }
    },
  })
  let failFetch
  let resolvers
  const createClient = ({ clientId }) => ({
    async createConnectToken(itemId, options) {
      if (rejectNext) throw Object.assign(new Error(`falha ${SECRET_B}`), { response: { statusCode: 401 } })
      calls.push([clientId, itemId, options])
      return { accessToken: `token-de-${clientId}` }
    },
    async fetchItem(itemId) {
      if (failFetch) throw new Error(`detalhe interno com ${SECRET_B}`)
      calls.push(['fetchItem', clientId, itemId])
      return { id: itemId, status: 'UPDATED', connector: { name: 'Banco B', imageUrl: null } }
    },
    async deleteItem(itemId) {
      calls.push(['deleteItem', clientId, itemId])
    },
  })

  const startApp = async ({ keys = [KEY], limiterMax = 5, webhook = true } = {}) => {
    pool = createPluggyPool({
      db,
      ownerHid: 'casalA',
      ownerClient: ownerClient(),
      keys,
      createClient,
      limiter: createLimiter({ max: limiterMax, windowMs: 10 * 60_000 }),
    })
    const app = createApp({
      verifyToken,
      db,
      pluggy: undefined,
      pluggyFor: pool.pluggyFor,
      bank: pool,
      sync: {
        ...fakeSync(calls),
        async syncAll(_db, resolver, opts) {
          resolvers.push(resolver)
          calls.push(['syncAll', opts])
          return []
        },
        async syncConnection(_db, client, connection) {
          calls.push(['syncConnection', connection.itemId, await client.fetchItem(connection.itemId)])
          return { itemId: connection.itemId, person: connection.person, imported: 0 }
        },
      },
      origins: [ORIGIN],
      now: () => NOW,
      ownerHid: 'casalA',
      ...(webhook ? { webhookUrlKey: WEBHOOK_KEY, publicServerUrl: 'https://api.exemplo.test' } : {}),
    })
    await new Promise((resolve) => {
      server = app.listen(0, resolve)
    })
    base = `http://127.0.0.1:${server.address().port}`
  }

  beforeEach(async () => {
    db = createFakeFirestore()
    calls = []
    resolvers = []
    failFetch = false
    rejectNext = false
    logs = []
    for (const level of ['log', 'warn', 'error']) {
      mock.method(console, level, (...args) => logs.push(args.map(String).join(' ')))
    }
    await startApp()
  })

  afterEach(async () => {
    mock.restoreAll()
    await new Promise((resolve) => server.close(resolve))
  })

  const call = (path, { method = 'GET', token, body, raw } = {}) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        ...(body || raw ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: raw ?? (body ? JSON.stringify(body) : undefined),
    })
  const put = (token, body) => call('/api/bank/credentials', { method: 'PUT', token, body })

  test('TRACER: o grupo B grava as credenciais cifradas e recebe o connect token criado com o cliente dele', async () => {
    const saved = await put('tok-outro', { clientId: ID_B, clientSecret: SECRET_B })
    assert.equal(saved.status, 200)
    assert.deepEqual(await saved.json(), { ok: true, configured: true })

    const doc = db.store.get('householdSecrets/casalB')
    assert.equal(doc.ownerId, 'casalB')
    assert.equal(JSON.stringify(doc).includes(SECRET_B), false)
    assert.equal(JSON.stringify(doc).includes(ID_B), false)

    const token = await call('/api/connect-token', { method: 'POST', token: 'tok-outro', body: { person: 'ele' } })
    assert.equal(token.status, 200)
    assert.deepEqual(await token.json(), { accessToken: `token-de-${ID_B}` })
    assert.equal(calls.filter((c) => c[0] === 'dono').length, 0)
  })

  test('o dono continua com o cliente do ambiente e o grupo sem configuracao recebe 409', async () => {
    const owner = await call('/api/connect-token', { method: 'POST', token: 'tok-ele', body: { person: 'ele' } })
    assert.deepEqual(await owner.json(), { accessToken: 'token-do-dono' })
    assert.equal(calls[0][0], 'dono')

    calls.length = 0
    const none = await call('/api/connect-token', { method: 'POST', token: 'tok-c', body: { person: 'ele' } })
    assert.equal(none.status, 409)
    assert.deepEqual(await none.json(), { error: 'Banco nao configurado' })
    assert.equal(calls.length, 0)
  })

  test('a reconexao de um item do grupo tambem usa o cliente do grupo', async () => {
    await put('tok-outro', { clientId: ID_B, clientSecret: SECRET_B })
    db.store.set('bankConnections/item-b-1', { ownerId: 'casalB', person: 'ela' })
    const res = await call('/api/connect-token', { method: 'POST', token: 'tok-outro', body: { itemId: 'item-b-1' } })
    assert.deepEqual(await res.json(), { accessToken: `token-de-${ID_B}` })
    assert.equal(calls.some((c) => c[0] === 'dono'), false)
    // sem credencial o item do grupo nao cai no cliente do dono
    db.store.set('bankConnections/item-c-1', { ownerId: 'casalC', person: 'ela' })
    const none = await call('/api/connect-token', { method: 'POST', token: 'tok-c', body: { itemId: 'item-c-1' } })
    assert.equal(none.status, 409)
  })

  test('GET devolve so configured, source e updatedAt, nunca o segredo', async () => {
    const owner = await call('/api/bank/credentials', { token: 'tok-ele' })
    assert.deepEqual(await owner.json(), { configured: true, source: 'ambiente', updatedAt: null })
    const before = await call('/api/bank/credentials', { token: 'tok-outro' })
    assert.deepEqual(await before.json(), { configured: false, source: 'nenhuma', updatedAt: null })

    await put('tok-outro', { clientId: ID_B, clientSecret: SECRET_B })
    const after = await call('/api/bank/credentials', { token: 'tok-outro' })
    const body = await after.json()
    assert.deepEqual(Object.keys(body).sort(), ['configured', 'source', 'updatedAt'])
    assert.equal(body.configured, true)
    assert.equal(body.source, 'grupo')
    assert.equal(JSON.stringify(body).includes(SECRET_B), false)
  })

  test('as rotas exigem token e o hid vem so do token', async () => {
    assert.equal((await call('/api/bank/credentials')).status, 401)
    assert.equal((await put(undefined, { clientId: ID_B, clientSecret: SECRET_B })).status, 401)
    // hid do corpo e ignorado: grava para casalB (do token)
    const res = await put('tok-outro', { clientId: ID_B, clientSecret: SECRET_B, hid: 'casalC', ownerId: 'casalC' })
    assert.equal(res.status, 200)
    assert.ok(db.store.has('householdSecrets/casalB'))
    assert.equal(db.store.has('householdSecrets/casalC'), false)
  })

  test('erros fixos: 400 formato e dono, 422 recusa, 503 sem chave, 429 freio', async () => {
    const bad = await put('tok-outro', { clientId: 'curto', clientSecret: SECRET_B })
    assert.equal(bad.status, 400)
    assert.deepEqual(await bad.json(), { error: 'Dados invalidos' })
    assert.equal((await put('tok-ele', { clientId: ID_B, clientSecret: SECRET_B })).status, 400)
    assert.equal((await call('/api/bank/credentials', { method: 'PUT', token: 'tok-outro' })).status, 400)

    rejectNext = true
    const rejected = await put('tok-outro', { clientId: ID_B, clientSecret: SECRET_B })
    assert.equal(rejected.status, 422)
    assert.deepEqual(await rejected.json(), { error: 'Pluggy recusou as credenciais' })
    assert.equal(db.store.size, 0)
    rejectNext = false

    await new Promise((resolve) => server.close(resolve))
    db = createFakeFirestore()
    await startApp({ keys: [] })
    const off = await put('tok-outro', { clientId: ID_B, clientSecret: SECRET_B })
    assert.equal(off.status, 503)
    assert.deepEqual(await off.json(), { error: 'Credenciais por grupo indisponiveis' })

    await new Promise((resolve) => server.close(resolve))
    await startApp({ limiterMax: 2 })
    rejectNext = true
    await put('tok-outro', { clientId: ID_B, clientSecret: SECRET_B })
    await put('tok-outro', { clientId: ID_B, clientSecret: SECRET_B })
    const limited = await put('tok-outro', { clientId: ID_B, clientSecret: SECRET_B })
    assert.equal(limited.status, 429)
    assert.ok(Number(limited.headers.get('retry-after')) >= 1)
  })

  test('nenhuma resposta nem log contem o segredo, inclusive com corpo malformado e erro do SDK', async () => {
    const responses = []
    const keep = async (res) => {
      responses.push(`${res.status} ${await res.text()}`)
    }
    await keep(await put('tok-outro', { clientId: ID_B, clientSecret: SECRET_B }))
    await keep(await call('/api/bank/credentials', { token: 'tok-outro' }))
    rejectNext = true
    await keep(await put('tok-outro', { clientId: ID_B, clientSecret: SECRET_B }))
    // JSON quebrado que carrega o segredo: o padrao do Express ecoaria o trecho no erro e no log
    await keep(
      await call('/api/bank/credentials', {
        method: 'PUT',
        token: 'tok-outro',
        raw: `{"clientId":"${ID_B}","clientSecret":"${SECRET_B}`,
      })
    )
    const everything = [...responses, ...logs].join('\n')
    assert.equal(everything.includes(SECRET_B), false)
    assert.equal(everything.includes(ID_B), false)
    assert.equal(everything.includes(KEY.toString('base64')), false)
    assert.ok(responses[3].startsWith('400 '))
  })

  test('conectar banco, sincronizar e remover usam o cliente do grupo; sem credencial responde 409', async () => {
    const none = await call('/api/connections', { method: 'POST', token: 'tok-c', body: { person: 'ele', itemId: 'item-c-1' } })
    assert.equal(none.status, 409)
    assert.deepEqual(await none.json(), { error: 'Banco nao configurado' })
    assert.equal(db.store.has('bankConnections/item-c-1'), false)

    await put('tok-outro', { clientId: ID_B, clientSecret: SECRET_B })
    const ok = await call('/api/connections', { method: 'POST', token: 'tok-outro', body: { person: 'ele', itemId: 'item-b-1' } })
    assert.equal(ok.status, 200)
    assert.deepEqual(calls.find((c) => c[0] === 'fetchItem'), ['fetchItem', ID_B, 'item-b-1'])
    assert.equal(db.store.get('bankConnections/item-b-1').ownerId, 'casalB')

    await call('/api/sync', { method: 'POST', token: 'tok-outro' })
    assert.deepEqual(calls.find((c) => c[0] === 'syncAll')[1], { hid: 'casalB' })
    // o resolvedor entregue ao sync devolve o cliente de cada dono e nulo a quem nao tem credencial
    const resolver = resolvers[0]
    assert.equal((await resolver('casalB')) !== null, true)
    assert.equal(await resolver('casalC'), null)
    assert.equal(typeof (await resolver('casalA')).createConnectToken, 'function')

    const del = await call('/api/connections/item-b-1', { method: 'DELETE', token: 'tok-outro' })
    assert.equal(del.status, 200)
    assert.deepEqual(calls.find((c) => c[0] === 'deleteItem'), ['deleteItem', ID_B, 'item-b-1'])
  })

  test('remover conexao de grupo sem credencial pula a Pluggy e apaga o documento', async () => {
    db.store.set('bankConnections/item-c-1', { ownerId: 'casalC', person: 'ele' })
    const del = await call('/api/connections/item-c-1', { method: 'DELETE', token: 'tok-c' })
    assert.equal(del.status, 200)
    assert.equal(db.store.has('bankConnections/item-c-1'), false)
    assert.equal(calls.some((c) => c[0] === 'deleteItem'), false)
  })

  test('DELETE /api/bank/credentials apaga itens, conexoes e segredo e preserva os lancamentos', async () => {
    await put('tok-outro', { clientId: ID_B, clientSecret: SECRET_B })
    db.store.set('bankConnections/item-b-1', { ownerId: 'casalB', person: 'ele' })
    db.store.set('bankConnections/item-b-2', { ownerId: 'casalB', person: 'ela' })
    db.store.set('bankConnections/item-a-1', { ownerId: 'casalA', person: 'ele' })
    db.store.set('transactions/bank_t1', { ownerId: 'casalB', amount: 10 })
    db.store.set('bankImports/t1', { ownerId: 'casalB' })

    const res = await call('/api/bank/credentials', { method: 'DELETE', token: 'tok-outro' })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { ok: true, connections: 2 })
    assert.deepEqual(
      calls.filter((c) => c[0] === 'deleteItem').map((c) => c[2]).sort(),
      ['item-b-1', 'item-b-2']
    )
    assert.equal(db.store.has('householdSecrets/casalB'), false)
    assert.equal(db.store.has('bankConnections/item-b-1'), false)
    assert.equal(db.store.has('bankConnections/item-b-2'), false)
    assert.ok(db.store.has('bankConnections/item-a-1'))
    assert.ok(db.store.has('transactions/bank_t1'))
    assert.ok(db.store.has('bankImports/t1'))

    const status = await call('/api/bank/credentials', { token: 'tok-outro' })
    assert.deepEqual(await status.json(), { configured: false, source: 'nenhuma', updatedAt: null })
    const again = await call('/api/connect-token', { method: 'POST', token: 'tok-outro', body: { person: 'ele' } })
    assert.equal(again.status, 409)
  })

  test('o dono nao apaga o banco pelo DELETE de credenciais', async () => {
    db.store.set('bankConnections/item-a-1', { ownerId: 'casalA', person: 'ele' })
    const res = await call('/api/bank/credentials', { method: 'DELETE', token: 'tok-ele' })
    assert.equal(res.status, 400)
    assert.ok(db.store.has('bankConnections/item-a-1'))
  })

  test('o erro 500 nao devolve a mensagem crua nem o segredo', async () => {
    await put('tok-outro', { clientId: ID_B, clientSecret: SECRET_B })
    failFetch = true
    const res = await call('/api/connections', { method: 'POST', token: 'tok-outro', body: { person: 'ele', itemId: 'item-b-9' } })
    assert.equal(res.status, 500)
    assert.deepEqual(await res.json(), { error: 'Erro interno' })
  })

  test('connect token de grupo traz clientUserId com hid e pessoa e a webhookUrl propria; o do dono nao muda', async () => {
    await put('tok-grp', { clientId: ID_B, clientSecret: SECRET_B })
    await call('/api/connect-token', { method: 'POST', token: 'tok-grp', body: { person: 'ela' } })
    // a primeira chamada ao cliente e a validacao da gravacao; a do connect token e a ultima
    const group = calls.filter((c) => c[0] === ID_B).at(-1)
    assert.equal(group[2].clientUserId, 'grp_casalBBBB:ela')
    assert.equal(group[2].webhookUrl, buildWebhookUrl({ publicUrl: 'https://api.exemplo.test', key: WEBHOOK_KEY, hid: 'grp_casalBBBB' }))
    assert.match(group[2].webhookUrl, /^https:\/\/api\.exemplo\.test\/webhooks\/pluggy\/h\/grp_casalBBBB\/[0-9a-f]{64}$/)

    // reconexao de item do grupo: pessoa do documento
    db.store.set('bankConnections/item-b-1', { ownerId: 'grp_casalBBBB', person: 'ele' })
    await call('/api/connect-token', { method: 'POST', token: 'tok-grp', body: { itemId: 'item-b-1', person: 'ela' } })
    const reconnect = calls.filter((c) => c[0] === ID_B).at(-1)
    assert.equal(reconnect[2].clientUserId, 'grp_casalBBBB:ele')
    assert.equal(typeof reconnect[2].webhookUrl, 'string')

    calls.length = 0
    await call('/api/connect-token', { method: 'POST', token: 'tok-ele', body: { person: 'ele' } })
    assert.deepEqual(calls[0], ['dono', undefined, { clientUserId: 'ele' }])
  })

  test('sem WEBHOOK_URL_KEY ou PUBLIC_SERVER_URL o grupo segue so com polling, sem erro e sem a rota', async () => {
    await new Promise((resolve) => server.close(resolve))
    await startApp({ webhook: false })
    await put('tok-grp', { clientId: ID_B, clientSecret: SECRET_B })
    const res = await call('/api/connect-token', { method: 'POST', token: 'tok-grp', body: { person: 'ele' } })
    assert.equal(res.status, 200)
    const group = calls.filter((c) => c[0] === ID_B).at(-1)
    assert.deepEqual(group[2], { clientUserId: 'grp_casalBBBB:ele' })
    assert.equal('webhookUrl' in group[2], false)
    const hook = await fetch(`${base}/webhooks/pluggy/h/grp_casalBBBB/${webhookSignature(WEBHOOK_KEY, 'grp_casalBBBB')}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'item/updated', eventId: 'e1', itemId: 'item-b-1' }),
    })
    assert.equal(hook.status, 404)
  })
})

describe('POST /webhooks/pluggy/h/:hid/:sig (webhook por grupo)', () => {
  const KEY = 'chave-da-url-do-webhook-0123456789abcdef'
  let server
  let base
  let db
  let calls
  let logs

  before(async () => {
    db = fakeDb()
    calls = []
    const app = createApp({
      verifyToken,
      db,
      pluggy: fakePluggy(calls),
      sync: fakeSync(calls),
      origins: [ORIGIN],
      now: () => NOW,
      webhookSecret: WH_SECRET,
      webhookUrlKey: KEY,
    })
    await new Promise((resolve) => {
      server = app.listen(0, resolve)
    })
    base = `http://127.0.0.1:${server.address().port}`
  })

  after(async () => {
    await new Promise((resolve) => server.close(resolve))
  })

  beforeEach(() => {
    db.store.clear()
    calls.length = 0
    logs = []
    mock.restoreAll()
    for (const level of ['log', 'warn', 'error']) {
      mock.method(console, level, (...args) => logs.push(args.map(String).join(' ')))
    }
  })

  const ev = (extra = {}) => ({
    event: 'item/updated',
    eventId: `ev-${Math.random().toString(36).slice(2)}`,
    itemId: 'item-grp-b-1',
    ...extra,
  })
  const hook = (hid, body, sig = webhookSignature(KEY, hid)) =>
    fetch(`${base}/webhooks/pluggy/h/${hid}/${sig}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const syncCalls = () => calls.filter((c) => c[0] === 'syncItem')
  const seed = (itemId, ownerId) => db.store.set(`bankConnections/${itemId}`, { ownerId, person: 'ele' })

  test('assinatura errada, ausente ou de outro hid responde 401 e nao sincroniza', async () => {
    seed('item-grp-b-1', 'casalBBBB')
    assert.equal((await hook('casalBBBB', ev(), 'a'.repeat(64))).status, 401)
    assert.equal((await hook('casalBBBB', ev(), 'curta')).status, 401)
    assert.equal((await hook('casalBBBB', ev(), webhookSignature(KEY, 'casalCCCC'))).status, 401)
    assert.equal((await hook('casalBBBB', ev(), webhookSignature('outra-chave-qualquer-0123456789ab', 'casalBBBB'))).status, 401)
    assert.equal((await fetch(`${base}/webhooks/pluggy/h/casalBBBB/`, { method: 'POST' })).status, 404)
    // hid fora do formato
    assert.equal((await hook('ab', ev(), webhookSignature(KEY, 'ab'))).status, 401)
    // o segredo da rota do dono nao vale aqui
    const res = await fetch(`${base}/webhooks/pluggy/h/casalBBBB/${'b'.repeat(64)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-webhook-secret': WH_SECRET },
      body: JSON.stringify(ev()),
    })
    assert.equal(res.status, 401)
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(syncCalls().length, 0)
  })

  test('assinatura certa sincroniza o item do proprio grupo e grava a evidencia', async () => {
    seed('item-grp-b-1', 'casalBBBB')
    const res = await hook('casalBBBB', ev())
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { ok: true })
    await waitFor(() => syncCalls().length === 1)
    assert.deepEqual(syncCalls()[0], ['syncItem', 'item-grp-b-1'])
    assert.equal(db.store.get('bankConnections/item-grp-b-1').lastWebhookEvent, 'item/updated')
  })

  test('evento de item de outro grupo ou inexistente e ignorado em silencio, sem sincronizar nem gravar', async () => {
    seed('item-grp-b-1', 'casalCCCC')
    const other = await hook('casalBBBB', ev())
    assert.equal(other.status, 200)
    const missing = await hook('casalBBBB', ev({ itemId: 'item-inexistente-1' }))
    assert.equal(missing.status, 200)
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(syncCalls().length, 0)
    assert.equal(db.store.get('bankConnections/item-grp-b-1').lastWebhookEvent, undefined)
    assert.equal(db.store.has('bankConnections/item-inexistente-1'), false)
  })

  test('o hid da URL manda no dono: ownerId e clientUserId do corpo nao mudam nada', async () => {
    seed('item-grp-b-1', 'casalCCCC')
    await hook('casalBBBB', ev({ ownerId: 'casalCCCC', hid: 'casalCCCC', clientUserId: 'casalCCCC:ele' }))
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(syncCalls().length, 0)
  })

  test('reenvio do mesmo evento sincroniza uma vez; evento fora da lista e ignorado; corpo invalido e 400', async () => {
    seed('item-grp-b-1', 'casalBBBB')
    const body = ev()
    assert.equal((await hook('casalBBBB', body)).status, 200)
    assert.equal((await hook('casalBBBB', body)).status, 200)
    await waitFor(() => syncCalls().length >= 1)
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(syncCalls().length, 1)

    const ignored = await hook('casalBBBB', ev({ event: 'item/created' }))
    assert.deepEqual(await ignored.json(), { ok: true, ignored: true })
    assert.equal((await hook('casalBBBB', { event: 'item/updated' })).status, 400)
    assert.equal(syncCalls().length, 1)
  })

  test('o dono continua com a rota antiga (x-webhook-secret)', async () => {
    seed('item-grp-b-1', 'casalA')
    const res = await fetch(`${base}/webhooks/pluggy`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-webhook-secret': WH_SECRET },
      body: JSON.stringify(ev()),
    })
    assert.equal(res.status, 200)
    await waitFor(() => syncCalls().length === 1)
  })

  test('a chave e a assinatura nao aparecem no log', async () => {
    seed('item-grp-b-1', 'casalBBBB')
    await hook('casalBBBB', ev())
    await hook('casalBBBB', ev(), 'f'.repeat(64))
    await waitFor(() => syncCalls().length === 1)
    const out = logs.join('\n')
    assert.equal(out.includes(KEY), false)
    assert.equal(out.includes(webhookSignature(KEY, 'casalBBBB')), false)
  })
})
