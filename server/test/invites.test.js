import { test, describe, afterEach, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { InviteError, createInviteService } from '../src/invites.js'
import { createPublicInviteRouter } from '../src/public-routes.js'
import { createLimiter } from '../src/limiter.js'

// Rotas publicas do convite sem emulador: servico falso injetado, relogio falso nos limitadores.
const ORIGIN = 'https://app.exemplo.test'
const TOKEN = 'T'.repeat(43)
const VALID = {
  token: TOKEN,
  nome: 'Marcador-Nome',
  genero: 'f',
  modo: 'sozinho',
  email: 'marcador@exemplo.com',
  senha: 'Marcador-Senha-1',
}

let clock = 0
let calls
let behavior
let server
let base
let logs

function fakeService() {
  return {
    async peek(token) {
      calls.push(['peek', token])
      return behavior('peek')
    },
    async accept(body) {
      calls.push(['accept', body])
      return behavior('accept')
    },
  }
}

async function start({ ipMax = 1000, globalMax = 1000, trustProxy = 0, service = fakeService() } = {}) {
  const app = createApp({
    verifyToken: async () => ({}),
    db: {},
    pluggy: {},
    sync: {},
    origins: [ORIGIN],
    trustProxy,
    publicRouters: [
      {
        path: '/public/invite',
        router: createPublicInviteRouter({
          service,
          ipLimiter: createLimiter({ max: ipMax, windowMs: 15 * 60_000, now: () => clock }),
          globalLimiter: createLimiter({ max: globalMax, windowMs: 60 * 60_000, now: () => clock }),
        }),
      },
    ],
  })
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  return { srv, base: `http://127.0.0.1:${srv.address().port}` }
}

async function post(path, body, headers = {}) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers }
}

describe('rotas publicas do convite', () => {
  beforeEach(async () => {
    clock = 1_000_000
    calls = []
    behavior = () => ({ kind: 'grupo' })
    logs = []
    for (const m of ['log', 'warn', 'error', 'info']) {
      mock.method(console, m, (...args) => logs.push(args.map(String).join(' ')))
    }
    const started = await start()
    server = started.srv
    base = started.base
  })

  afterEach(() => {
    server?.close()
    mock.restoreAll()
  })

  test('corpo invalido da 400 sem tocar no servico', async () => {
    const bad = [
      [],
      'texto',
      {},
      { ...VALID, token: 7 },
      { ...VALID, nome: undefined },
      { ...VALID, genero: 1 },
      { ...VALID, email: null },
      { ...VALID, senha: {} },
      { ...VALID, modo: 5 },
      { ...VALID, nome: 'x'.repeat(201) },
    ]
    for (const body of bad) {
      const res = await post('/public/invite/accept', body)
      assert.equal(res.status, 400, JSON.stringify(body))
      assert.deepEqual(res.body, { error: 'Dados invalidos' })
    }
    assert.equal((await post('/public/invite/peek', { token: 3 })).status, 400)
    assert.equal((await post('/public/invite/peek', '{ quebrado')).status, 400)
    assert.deepEqual(calls, [])
  })

  test('senha curta e genero fora da lista dao 400 antes de reservar o convite', async () => {
    const touch = () => {
      throw new Error('tocou no banco')
    }
    // So a leitura do convite (para saber o tipo) e permitida; reservar ou escrever derruba o teste.
    const found = async () => ({ exists: true, data: () => ({ kind: 'grupo' }) })
    const db = {
      collection: () => ({ doc: () => ({ get: found, update: touch, create: touch }), where: touch }),
      runTransaction: touch,
      batch: touch,
    }
    const auth = { getUser: touch, createUser: touch, setCustomUserClaims: touch }
    const service = createInviteService({
      db,
      auth,
      env: { OWNER_HID: 'casal-dono-0001', INVITES_ENABLED: 'true' },
    })
    const started = await start({ service })
    const prev = base
    base = started.base
    try {
      const cases = [
        { ...VALID, senha: '1234567' },
        { ...VALID, senha: 'x'.repeat(129) },
        { ...VALID, genero: 'outro' },
        { ...VALID, modo: 'trio' },
        { ...VALID, modo: undefined },
        { ...VALID, nome: '   ' },
        { ...VALID, email: 'sem-arroba' },
      ]
      for (const body of cases) {
        const res = await post('/public/invite/accept', body)
        assert.equal(res.status, 400, JSON.stringify(body))
        assert.deepEqual(res.body, { error: 'Dados invalidos' })
      }
    } finally {
      base = prev
      started.srv.close()
    }
  })

  test('o corpo valido chega ao servico e a resposta e 201 com no-store', async () => {
    behavior = () => ({ ok: true })
    const res = await post('/public/invite/accept', VALID)
    assert.equal(res.status, 201)
    assert.deepEqual(res.body, { ok: true })
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.equal(calls.length, 1)
    assert.equal(calls[0][0], 'accept')
  })

  test('toda falha do convite volta com a mesma resposta', async () => {
    const seen = new Set()
    for (const [code, status] of [
      ['invite_invalid', 404],
      ['disabled', 503],
    ]) {
      behavior = () => {
        throw new InviteError(code, status, 'texto interno')
      }
      for (const path of ['/public/invite/accept', '/public/invite/peek']) {
        const res = await post(path, path.endsWith('accept') ? VALID : { token: TOKEN })
        assert.equal(res.status, 404)
        seen.add(JSON.stringify(res.body))
      }
    }
    assert.deepEqual([...seen], [JSON.stringify({ error: 'Convite invalido' })])
  })

  test('e-mail repetido da 409 fixo e erro inesperado da 500 sem detalhe', async () => {
    behavior = () => {
      throw new InviteError('email_taken', 409, 'E-mail ja cadastrado')
    }
    const taken = await post('/public/invite/accept', VALID)
    assert.equal(taken.status, 409)
    assert.deepEqual(taken.body, { error: 'E-mail ja cadastrado' })

    behavior = () => {
      const err = new Error(`falha com ${VALID.email} e ${VALID.senha} e ${TOKEN}`)
      err.code = 'auth/internal-error'
      throw err
    }
    const boom = await post('/public/invite/accept', VALID)
    assert.equal(boom.status, 500)
    assert.deepEqual(boom.body, { error: 'Erro interno' })
  })

  test('freio por IP e global dao 429 com Retry-After', async () => {
    server.close()
    let started = await start({ ipMax: 2 })
    server = started.srv
    base = started.base
    assert.equal((await post('/public/invite/peek', { token: TOKEN })).status, 200)
    assert.equal((await post('/public/invite/peek', { token: TOKEN })).status, 200)
    const blocked = await post('/public/invite/peek', { token: TOKEN })
    assert.equal(blocked.status, 429)
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1)
    // O freio vem antes de qualquer trabalho: o servico nao foi chamado na terceira.
    assert.equal(calls.length, 2)
    // Janela de 15 minutos passou: libera.
    clock += 15 * 60_000
    assert.equal((await post('/public/invite/peek', { token: TOKEN })).status, 200)

    server.close()
    started = await start({ globalMax: 1 })
    server = started.srv
    base = started.base
    assert.equal((await post('/public/invite/peek', { token: TOKEN })).status, 200)
    const globalBlock = await post('/public/invite/accept', VALID)
    assert.equal(globalBlock.status, 429)
    assert.ok(globalBlock.headers.has('retry-after'))
  })

  test('com trust proxy cada IP tem o proprio freio; sem ele vale o IP da conexao', async () => {
    server.close()
    let started = await start({ ipMax: 1, trustProxy: 1 })
    server = started.srv
    base = started.base
    assert.equal((await post('/public/invite/peek', { token: TOKEN }, { 'x-forwarded-for': '203.0.113.1' })).status, 200)
    assert.equal((await post('/public/invite/peek', { token: TOKEN }, { 'x-forwarded-for': '203.0.113.2' })).status, 200)
    assert.equal((await post('/public/invite/peek', { token: TOKEN }, { 'x-forwarded-for': '203.0.113.1' })).status, 429)

    server.close()
    started = await start({ ipMax: 1, trustProxy: 0 })
    server = started.srv
    base = started.base
    assert.equal((await post('/public/invite/peek', { token: TOKEN }, { 'x-forwarded-for': '203.0.113.1' })).status, 200)
    assert.equal((await post('/public/invite/peek', { token: TOKEN }, { 'x-forwarded-for': '203.0.113.2' })).status, 429)
  })

  test('origem fora da lista e recusada antes do servico', async () => {
    const res = await post('/public/invite/accept', VALID, { origin: 'https://evil.exemplo.test' })
    assert.equal(res.status, 403)
    assert.deepEqual(calls, [])
  })

  test('nenhum log contem token, e-mail, senha nem nome', async () => {
    behavior = (what) => {
      if (what === 'peek') return { kind: 'grupo' }
      const err = new Error(`${VALID.email} ${VALID.senha} ${VALID.nome} ${TOKEN}`)
      err.code = 'auth/internal-error'
      throw err
    }
    await post('/public/invite/peek', { token: TOKEN })
    await post('/public/invite/accept', VALID)
    await post('/public/invite/accept', '{ ' + JSON.stringify(VALID))
    const all = logs.join('\n')
    for (const secret of [TOKEN, VALID.email, VALID.senha, VALID.nome]) {
      assert.ok(!all.includes(secret), `log vazou ${secret}`)
    }
    assert.match(all, /auth\/internal-error/)
  })

  test('createApp recusa rota publica fora de /public/', () => {
    for (const path of ['/api/invites', '/invite', undefined]) {
      assert.throws(
        () => createApp({ origins: [ORIGIN], publicRouters: [{ path, router: {} }] }),
        /\/public\//
      )
    }
  })
})

// Firestore falso minimo: so leitura de documento e consulta de igualdade (o que list usa).
function readDb(store) {
  return {
    collection(name) {
      return {
        doc: (id) => ({
          async get() {
            const data = store[`${name}/${id}`]
            return { exists: data !== undefined, id, data: () => data }
          },
        }),
        where: (field, _op, value) => ({
          async get() {
            const docs = Object.entries(store)
              .filter(([k, v]) => k.startsWith(`${name}/`) && v[field] === value)
              .map(([k, v]) => ({ id: k.slice(name.length + 1), data: () => v }))
            return { docs }
          },
        }),
      }
    },
  }
}

describe('canInvitePartner por cenario (servico com banco falso)', () => {
  const NOW = new Date('2026-11-30T12:00:00Z')
  const HASH = 'a'.repeat(64)
  const baseHh = { createdByUid: 'u1', mode: 'casal', members: { ele: { name: 'A' }, ela: null } }
  const run = async (store, owner = { uid: 'u1', hid: 'grp_casal_01' }) => {
    const service = createInviteService({
      db: readDb(store),
      auth: {},
      now: () => NOW,
      env: { OWNER_HID: 'casal-dono-0001', INVITES_ENABLED: 'true', MAX_HOUSEHOLDS: '10' },
      countHouseholds: async () => 0,
    })
    return (await service.list(owner)).canInvitePartner
  }

  test('so o criador, no modo casal, com o lugar vazio e sem convite de par em aberto', async () => {
    const hh = 'households/grp_casal_01'
    assert.equal(await run({ [hh]: baseHh }), true)
    // Casal legado do dono: sem documento households.
    assert.equal(await run({}), false)
    // Modo sozinho.
    assert.equal(await run({ [hh]: { ...baseHh, mode: 'sozinho' } }), false)
    // Quem nao criou a conta.
    assert.equal(await run({ [hh]: baseHh }, { uid: 'u2', hid: 'grp_casal_01' }), false)
    // Lugar ocupado.
    assert.equal(await run({ [hh]: { ...baseHh, members: { ele: {}, ela: { name: 'B', uid: 'u2' } } } }), false)
  })

  test('convite de par pendente ou consumindo bloqueia; cancelado, usado ou vencido libera', async () => {
    const hh = { ...baseHh, partnerInviteId: HASH }
    const open = new Date(NOW.getTime() + 86_400_000)
    const past = new Date(NOW.getTime() - 1000)
    const inv = (status, expiresAt) => ({ [`invites/${HASH}`]: { kind: 'parceiro', status, expiresAt } })
    const store = (extra) => ({ 'households/grp_casal_01': hh, ...extra })
    assert.equal(await run(store(inv('pendente', open))), false)
    assert.equal(await run(store(inv('consumindo', open))), false)
    assert.equal(await run(store(inv('cancelado', open))), true)
    assert.equal(await run(store(inv('usado', open))), true)
    assert.equal(await run(store(inv('pendente', past))), true)
    // Marcador apontando para convite que nao existe mais.
    assert.equal(await run(store({})), true)
  })
})
