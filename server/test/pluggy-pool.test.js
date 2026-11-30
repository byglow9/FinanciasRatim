import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createPluggyPool, asResolver } from '../src/pluggy-pool.js'
import { createLimiter } from '../src/limiter.js'
import { createFakeFirestore } from './_fake-firestore.js'

// Pool de clientes Pluggy por grupo (D-07): o cliente do dono nunca atende outro hid.
const KEY = randomBytes(32)
const OWNER = 'casal-dono-0001'
const ID_B = 'client-id-do-grupo-B-0123456789'
const SECRET_B = 'segredo-do-grupo-B-ABCDEF-0123456789'

describe('createPluggyPool', () => {
  let db
  let created
  let ownerClient
  let rejectWith

  // Cliente falso: guarda as credenciais que recebeu e rejeita se rejectWith estiver definido.
  const createClient = (cfg) => {
    const client = {
      cfg,
      deleted: [],
      async createConnectToken() {
        if (rejectWith) throw rejectWith
        return { accessToken: 'tk' }
      },
      async deleteItem(id) {
        client.deleted.push(id)
      },
    }
    created.push(client)
    return client
  }

  const make = (extra = {}) =>
    createPluggyPool({
      db,
      ownerHid: OWNER,
      ownerClient,
      keys: [KEY],
      createClient,
      limiter: createLimiter({ max: 5, windowMs: 10 * 60_000 }),
      ...extra,
    })

  beforeEach(() => {
    db = createFakeFirestore()
    created = []
    ownerClient = { owner: true }
    rejectWith = null
  })

  test('o dono recebe o cliente do ambiente e os demais sem segredo recebem NULO, nunca o do dono', async () => {
    const pool = make()
    assert.equal(await pool.pluggyFor(OWNER), ownerClient)
    for (const hid of ['grp_semsegredo', 'grp_outro', '', undefined, null, 42]) {
      assert.equal(await pool.pluggyFor(hid), null)
    }
    // mesmo sem chave de cifra e sem ownerHid configurado
    assert.equal(await make({ keys: [] }).pluggyFor('grp_x'), null)
    const noOwner = make({ ownerHid: undefined })
    assert.equal(await noOwner.pluggyFor(undefined), null)
    assert.equal(await noOwner.pluggyFor('grp_x'), null)
  })

  test('um segredo ilegivel (chave errada, adulterado, ownerId trocado) tambem devolve NULO', async () => {
    const writer = make()
    await writer.save('grp_b', { clientId: ID_B, clientSecret: SECRET_B })
    assert.equal(await make({ keys: [randomBytes(32)] }).pluggyFor('grp_b'), null)
    assert.equal(await make({ keys: [] }).pluggyFor('grp_b'), null)
    // texto cifrado copiado para o documento de outro grupo
    db.store.set('householdSecrets/grp_c', { ...db.store.get('householdSecrets/grp_b'), ownerId: 'grp_c' })
    assert.equal(await make().pluggyFor('grp_c'), null)
    // ownerId diferente do hid do documento
    db.store.set('householdSecrets/grp_d', { ...db.store.get('householdSecrets/grp_b') })
    assert.equal(await make().pluggyFor('grp_d'), null)
  })

  test('hid com segredo recebe o cliente proprio, criado com as credenciais dele, e cacheado', async () => {
    const pool = make()
    await pool.save('grp_b', { clientId: ID_B, clientSecret: SECRET_B })
    // outra instancia (reinicio do servidor) le o documento cifrado
    const fresh = make()
    const client = await fresh.pluggyFor('grp_b')
    assert.deepEqual(client.cfg, { clientId: ID_B, clientSecret: SECRET_B })
    assert.notEqual(client, ownerClient)
    assert.equal(await fresh.pluggyFor('grp_b'), client)
    assert.equal(created.filter((c) => c.cfg.clientId === ID_B).length, 2)
  })

  test('save grava cifrado: nenhum texto claro no documento', async () => {
    const pool = make({ now: () => new Date('2026-11-30T12:00:00Z') })
    await pool.save('grp_b', { clientId: ID_B, clientSecret: SECRET_B })
    const doc = db.store.get('householdSecrets/grp_b')
    assert.equal(doc.ownerId, 'grp_b')
    assert.equal(doc.v, 1)
    assert.deepEqual(Object.keys(doc).sort(), ['data', 'iv', 'kid', 'ownerId', 'tag', 'updatedAt', 'v'])
    const dump = JSON.stringify(doc)
    assert.equal(dump.includes(ID_B), false)
    assert.equal(dump.includes(SECRET_B), false)
    assert.equal(doc.updatedAt.toDate().toISOString(), '2026-11-30T12:00:00.000Z')
  })

  test('save valida o formato e a Pluggy ANTES de gravar; a rejeicao nao grava nada', async () => {
    const pool = make()
    const bad = [
      {},
      { clientId: ID_B },
      { clientId: 'curto', clientSecret: SECRET_B },
      { clientId: ID_B, clientSecret: 'x'.repeat(129) },
      { clientId: 'com espaco no meio-0123456789', clientSecret: SECRET_B },
      { clientId: ID_B, clientSecret: `${'a'.repeat(20)}\n` },
      { clientId: 123, clientSecret: SECRET_B },
    ]
    for (const input of bad) {
      await assert.rejects(pool.save('grp_b', input), { code: 'invalid-input' })
    }
    assert.equal(created.length, 0)

    rejectWith = Object.assign(new Error('Response code 401'), { response: { statusCode: 401 } })
    await assert.rejects(pool.save('grp_b', { clientId: ID_B, clientSecret: SECRET_B }), {
      code: 'pluggy-rejected',
    })
    assert.equal(db.store.has('householdSecrets/grp_b'), false)
    assert.equal(await pool.pluggyFor('grp_b'), null)

    // falha de rede nao e recusa das credenciais
    rejectWith = Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' })
    await assert.rejects(pool.save('grp_b', { clientId: ID_B, clientSecret: SECRET_B }), {
      code: 'pluggy-unavailable',
    })
    assert.equal(db.store.size, 0)
  })

  test('o erro de save nao carrega o segredo nem a mensagem do SDK', async () => {
    rejectWith = Object.assign(new Error(`falha com ${SECRET_B}`), { response: { statusCode: 403 } })
    const pool = make()
    await assert.rejects(pool.save('grp_b', { clientId: ID_B, clientSecret: SECRET_B }), (err) => {
      assert.equal(err.code, 'pluggy-rejected')
      assert.equal(err.message, 'pluggy-rejected')
      assert.equal(JSON.stringify(err).includes(SECRET_B), false)
      return true
    })
  })

  test('save do dono e recusado e sem chave de cifra o codigo e secrets-disabled', async () => {
    await assert.rejects(make().save(OWNER, { clientId: ID_B, clientSecret: SECRET_B }), {
      code: 'invalid-input',
    })
    assert.equal(db.store.size, 0)
    const off = make({ keys: [] })
    assert.equal(off.enabled, false)
    await assert.rejects(off.save('grp_b', { clientId: ID_B, clientSecret: SECRET_B }), {
      code: 'secrets-disabled',
    })
    assert.equal(created.length, 0)
  })

  test('freio: 5 tentativas por 10 minutos por hid', async () => {
    let t = 0
    const pool = make({ limiter: createLimiter({ max: 5, windowMs: 10 * 60_000, now: () => t }) })
    rejectWith = Object.assign(new Error('x'), { response: { statusCode: 401 } })
    for (let i = 0; i < 5; i++) {
      await assert.rejects(pool.save('grp_b', { clientId: ID_B, clientSecret: SECRET_B }), {
        code: 'pluggy-rejected',
      })
    }
    const before = created.length
    await assert.rejects(pool.save('grp_b', { clientId: ID_B, clientSecret: SECRET_B }), (err) => {
      assert.equal(err.code, 'rate-limited')
      assert.ok(err.retryAfterMs > 0)
      return true
    })
    assert.equal(created.length, before)
    // outro grupo nao e afetado, e a janela vence
    rejectWith = null
    await pool.save('grp_c', { clientId: ID_B, clientSecret: SECRET_B })
    t = 10 * 60_000 + 1
    await pool.save('grp_b', { clientId: ID_B, clientSecret: SECRET_B })
  })

  test('status: dono pelo ambiente, grupo com segredo e grupo sem nada', async () => {
    const pool = make({ now: () => new Date('2026-11-30T12:00:00Z') })
    assert.deepEqual(await pool.status(OWNER), { configured: true, source: 'ambiente', updatedAt: null })
    assert.deepEqual(await pool.status('grp_b'), { configured: false, source: 'nenhuma', updatedAt: null })
    await pool.save('grp_b', { clientId: ID_B, clientSecret: SECRET_B })
    assert.deepEqual(await pool.status('grp_b'), {
      configured: true,
      source: 'grupo',
      updatedAt: '2026-11-30T12:00:00.000Z',
    })
    assert.equal(JSON.stringify(await pool.status('grp_b')).includes(SECRET_B), false)
  })

  test('nova gravacao troca o cliente em cache', async () => {
    const pool = make()
    await pool.save('grp_b', { clientId: ID_B, clientSecret: SECRET_B })
    const first = await pool.pluggyFor('grp_b')
    await pool.save('grp_b', { clientId: `${ID_B}-novo`, clientSecret: SECRET_B })
    const second = await pool.pluggyFor('grp_b')
    assert.notEqual(second, first)
    assert.equal(second.cfg.clientId, `${ID_B}-novo`)
  })

  test('clear: remove itens na Pluggy, conexoes e segredo do grupo e preserva o resto', async () => {
    const pool = make()
    await pool.save('grp_b', { clientId: ID_B, clientSecret: SECRET_B })
    db.store.set('bankConnections/item-b1', { ownerId: 'grp_b', person: 'ele' })
    db.store.set('bankConnections/item-b2', { ownerId: 'grp_b', person: 'ela' })
    db.store.set('bankConnections/item-a1', { ownerId: OWNER, person: 'ele' })
    db.store.set('transactions/t1', { ownerId: 'grp_b', amount: 10 })
    db.store.set('householdSecrets/grp_c', { ownerId: 'grp_c' })
    const client = await pool.pluggyFor('grp_b')

    assert.deepEqual(await pool.clear('grp_b'), { connections: 2, itemsRemoved: 2 })
    assert.deepEqual(client.deleted.sort(), ['item-b1', 'item-b2'])
    assert.equal(db.store.has('bankConnections/item-b1'), false)
    assert.equal(db.store.has('bankConnections/item-b2'), false)
    assert.equal(db.store.has('householdSecrets/grp_b'), false)
    assert.ok(db.store.has('bankConnections/item-a1'))
    assert.ok(db.store.has('transactions/t1'))
    assert.ok(db.store.has('householdSecrets/grp_c'))
    assert.equal(await pool.pluggyFor('grp_b'), null)
  })

  test('clear segue mesmo se a Pluggy falhar e nunca mexe no dono', async () => {
    const pool = make()
    await pool.save('grp_b', { clientId: ID_B, clientSecret: SECRET_B })
    const client = await pool.pluggyFor('grp_b')
    client.deleteItem = async () => {
      throw new Error('falha')
    }
    db.store.set('bankConnections/item-b1', { ownerId: 'grp_b', person: 'ele' })
    db.store.set('bankConnections/item-a1', { ownerId: OWNER, person: 'ele' })
    assert.deepEqual(await pool.clear('grp_b'), { connections: 1, itemsRemoved: 0 })
    assert.equal(db.store.has('bankConnections/item-b1'), false)
    await assert.rejects(pool.clear(OWNER), { code: 'invalid-input' })
    assert.ok(db.store.has('bankConnections/item-a1'))
  })

  test('forget: segredo apagado por fora deixa de valer', async () => {
    const pool = make()
    await pool.save('grp_b', { clientId: ID_B, clientSecret: SECRET_B })
    db.store.delete('householdSecrets/grp_b')
    pool.forget('grp_b')
    assert.equal(await pool.pluggyFor('grp_b'), null)
    assert.deepEqual(await pool.status('grp_b'), { configured: false, source: 'nenhuma', updatedAt: null })
  })

  test('forget durante a leitura do segredo: a leitura antiga nao volta para o cache', async () => {
    await make().save('grp_b', { clientId: ID_B, clientSecret: SECRET_B })
    let release
    const gate = new Promise((resolve) => {
      release = resolve
    })
    // a primeira leitura ja pegou o documento, mas so responde depois do forget
    let held = true
    const slow = {
      collection: (name) => ({
        doc: (id) => ({
          get: async () => {
            const snap = await db.collection(name).doc(id).get()
            if (held) {
              held = false
              await gate
            }
            return snap
          },
        }),
      }),
    }
    const pool = make({ db: slow })
    const pending = pool.pluggyFor('grp_b')
    await new Promise((resolve) => setImmediate(resolve))
    db.store.delete('householdSecrets/grp_b')
    pool.forget('grp_b')
    release()
    await pending
    assert.equal(await pool.pluggyFor('grp_b'), null)
  })
})

describe('asResolver', () => {
  test('um cliente fixo vira um resolvedor que o devolve sempre', async () => {
    const client = { a: 1 }
    const resolve = asResolver(client)
    assert.equal(await resolve('qualquer'), client)
    assert.equal(await resolve(undefined), client)
  })

  test('uma funcao vira resolvedor assincrono e undefined vira nulo', async () => {
    const resolve = asResolver((hid) => (hid === 'a' ? { hid } : undefined))
    assert.deepEqual(await resolve('a'), { hid: 'a' })
    assert.equal(await resolve('b'), null)
    assert.equal(await asResolver(undefined)('x'), null)
  })
})
