// Exclusao de conta sem emulador: validacao da rota (login recente, confirmacao, dono), cenarios do
// GET e a guarda de COBERTURA que impede uma colecao nova de escapar da tabela de exclusao.
import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { requireOwner } from '../src/auth.js'
import {
  ACCOUNT_COLLECTIONS,
  createAccountRouter,
  createAccountService,
} from '../src/account-delete.js'
import { createFakeFirestore } from './_fake-firestore.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const OWNER_HID = 'casal-dono-0001'
const HID = 'grp_aaaaaaaa01'
const NOW = Date.parse('2026-11-30T12:00:00Z')

const claims = new Map()
const verifyToken = async (token, checkRevoked) => {
  const c = claims.get(token)
  if (!c || (checkRevoked && c.revoked)) throw new Error('token invalido')
  return { ...c }
}
const addToken = (name, { uid, hid, person, ageMin = 1, revoked = false }) => {
  claims.set(name, { uid, hid, person, auth_time: NOW / 1000 - ageMin * 60, revoked })
  return name
}

let db
let jobs
let server
let base

async function seedProfile(hid, { ele = `u-${hid}-ele`, ela = null } = {}) {
  await db.collection('households').doc(hid).set({
    ownerId: hid,
    mode: ela ? 'casal' : 'sozinho',
    createdByUid: ele,
    members: {
      ele: { name: 'Ele', gender: 'm', uid: ele },
      ela: ela ? { name: 'Ela', gender: 'f', uid: ela } : null,
    },
  })
}

async function call(method, route, token, body) {
  const headers = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(base + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: res.status, body: await res.json().catch(() => null) }
}

describe('rota de exclusao de conta', () => {
  before(async () => {
    db = createFakeFirestore()
    const service = createAccountService({
      db,
      auth: {},
      pluggyFor: async () => null,
      forgetPluggy: () => {},
      // o job nao roda aqui (nao ha batch no Firestore falso): so conta os pedidos de execucao
      runExclusive: async (fn) => {
        jobs.push(fn)
      },
      now: () => new Date(NOW),
      ownerHid: OWNER_HID,
    })
    const app = express()
    app.use(express.json())
    app.use('/api', requireOwner((t) => verifyToken(t, false)))
    app.use('/api/account', createAccountRouter({ service, verifyToken, ownerHid: OWNER_HID, now: () => new Date(NOW) }))
    server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s))
    })
    base = `http://127.0.0.1:${server.address().port}`
  })
  after(async () => {
    await new Promise((resolve) => server.close(resolve))
  })
  beforeEach(() => {
    db.store.clear()
    claims.clear()
    jobs = []
  })

  test('sem token a rota responde 401', async () => {
    assert.equal((await call('POST', '/api/account/delete', null, { confirm: 'APAGAR' })).status, 401)
    assert.equal((await call('GET', '/api/account', null)).status, 401)
  })

  test('login antigo: 401 Reautenticacao necessaria e nada e gravado', async () => {
    await seedProfile(HID)
    const t = addToken('velho', { uid: `u-${HID}-ele`, hid: HID, person: 'ele', ageMin: 6 })
    const res = await call('POST', '/api/account/delete', t, { confirm: 'APAGAR' })
    assert.equal(res.status, 401)
    assert.deepEqual(res.body, { error: 'Reautenticacao necessaria' })
    assert.equal(db.store.has(`accountDeletions/u-${HID}-ele`), false)
    assert.equal(jobs.length, 0)
  })

  test('login de ate 5 minutos vale; token revogado nao', async () => {
    await seedProfile(HID)
    const ok = addToken('ok', { uid: `u-${HID}-ele`, hid: HID, person: 'ele', ageMin: 5 })
    const rev = addToken('rev', { uid: `u-${HID}-ele`, hid: HID, person: 'ele', revoked: true })
    assert.equal((await call('POST', '/api/account/delete', rev, { confirm: 'APAGAR' })).status, 401)
    assert.equal((await call('POST', '/api/account/delete', ok, { confirm: 'APAGAR' })).status, 202)
  })

  test('confirmacao errada, ausente ou em minusculas: 400 Confirmacao invalida', async () => {
    await seedProfile(HID)
    const t = addToken('ok', { uid: `u-${HID}-ele`, hid: HID, person: 'ele' })
    for (const body of [{}, { confirm: 'apagar' }, { confirm: 'APAGAR ' }, { confirm: true }, undefined]) {
      const res = await call('POST', '/api/account/delete', t, body)
      assert.equal(res.status, 400)
      assert.deepEqual(res.body, { error: 'Confirmacao invalida' })
    }
    assert.equal(db.store.size, 1, 'so o perfil semeado')
  })

  test('o dono (OWNER_HID) e o grupo sem households recebem 403 fixo', async () => {
    await seedProfile(OWNER_HID)
    const dono = addToken('dono', { uid: `u-${OWNER_HID}-ele`, hid: OWNER_HID, person: 'ele' })
    const legado = addToken('legado', { uid: 'u-legado', hid: 'casal-legado-9', person: 'ele' })
    for (const t of [dono, legado]) {
      const res = await call('POST', '/api/account/delete', t, { confirm: 'APAGAR' })
      assert.equal(res.status, 403)
      assert.deepEqual(res.body, { error: 'Sem acesso' })
    }
    assert.equal(jobs.length, 0)
  })

  test('o uid do token precisa ser o do membro no perfil', async () => {
    await seedProfile(HID)
    const intruso = addToken('intruso', { uid: 'u-outra-pessoa', hid: HID, person: 'ele' })
    assert.equal((await call('POST', '/api/account/delete', intruso, { confirm: 'APAGAR' })).status, 403)
  })

  test('202 grava o controle com hid, pessoa e cenario do token; corpo com hid e uid e ignorado', async () => {
    await seedProfile(HID, { ela: `u-${HID}-ela` })
    await seedProfile('grp_outrogrupo', {})
    const t = addToken('ela', { uid: `u-${HID}-ela`, hid: HID, person: 'ela' })
    const res = await call('POST', '/api/account/delete', t, {
      confirm: 'APAGAR',
      hid: 'grp_outrogrupo',
      person: 'ele',
      uid: 'u-grp_outrogrupo-ele',
    })
    assert.equal(res.status, 202)
    assert.deepEqual(res.body, { ok: true })
    const ctrl = db.store.get(`accountDeletions/u-${HID}-ela`)
    assert.equal(ctrl.hid, HID)
    assert.equal(ctrl.person, 'ela')
    assert.equal(ctrl.scenario, 'par-continua')
    assert.equal(ctrl.status, 'running')
    assert.equal(db.store.has('accountDeletions/u-grp_outrogrupo-ele'), false)
    assert.equal(jobs.length, 1)
  })

  test('pedido repetido nao duplica nem reescreve o controle', async () => {
    await seedProfile(HID)
    const t = addToken('ok', { uid: `u-${HID}-ele`, hid: HID, person: 'ele' })
    assert.equal((await call('POST', '/api/account/delete', t, { confirm: 'APAGAR' })).status, 202)
    const first = { ...db.store.get(`accountDeletions/u-${HID}-ele`) }
    // o perfil muda no meio do job (lugar anulado): o cenario gravado continua valendo
    await db.collection('households').doc(HID).set({ ownerId: HID, members: { ele: null, ela: null } })
    assert.equal((await call('POST', '/api/account/delete', t, { confirm: 'APAGAR' })).status, 202)
    assert.deepEqual(db.store.get(`accountDeletions/u-${HID}-ele`), first)
    const controls = [...db.store.keys()].filter((k) => k.startsWith('accountDeletions/'))
    assert.equal(controls.length, 1)
  })

  test('erro interno responde so Erro interno e o log leva so o codigo', async () => {
    const broken = createAccountService({
      db: {
        collection: () => ({
          doc: () => ({
            get: async () => {
              const err = new Error('detalhe secreto do banco ' + HID)
              err.code = 'boom'
              throw err
            },
          }),
        }),
      },
      auth: {},
      pluggyFor: async () => null,
      forgetPluggy: () => {},
      runExclusive: async () => {},
      ownerHid: OWNER_HID,
    })
    const app = express()
    app.use(express.json())
    app.use('/api', requireOwner((t) => verifyToken(t, false)))
    app.use('/api/account', createAccountRouter({ service: broken, verifyToken, ownerHid: OWNER_HID }))
    const srv = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s))
    })
    const logs = []
    const orig = console.error
    console.error = (...a) => logs.push(a.join(' '))
    try {
      const t = addToken('ok', { uid: `u-${HID}-ele`, hid: HID, person: 'ele' })
      const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/account`, {
        headers: { authorization: `Bearer ${t}` },
      })
      assert.equal(res.status, 500)
      assert.deepEqual(await res.json(), { error: 'Erro interno' })
    } finally {
      console.error = orig
      await new Promise((resolve) => srv.close(resolve))
    }
    assert.ok(logs.some((l) => l.includes('boom')))
    assert.ok(!logs.join('\n').includes('detalhe secreto'))
  })

  describe('GET /api/account', () => {
    test('par continua, ultimo, dono e grupo sem perfil', async () => {
      await seedProfile(HID, { ela: `u-${HID}-ela` })
      await seedProfile('grp_solo00001', {})
      await seedProfile(OWNER_HID, {})
      const cases = [
        [{ uid: `u-${HID}-ela`, hid: HID, person: 'ela' }, { canDelete: true, scenario: 'par-continua' }],
        [{ uid: `u-${HID}-ele`, hid: HID, person: 'ele' }, { canDelete: true, scenario: 'par-continua' }],
        [{ uid: 'u-grp_solo00001-ele', hid: 'grp_solo00001', person: 'ele' }, { canDelete: true, scenario: 'ultimo' }],
        [{ uid: `u-${OWNER_HID}-ele`, hid: OWNER_HID, person: 'ele' }, { canDelete: false, scenario: 'bloqueado' }],
        [{ uid: 'u-x', hid: 'grp_sem_perfil', person: 'ele' }, { canDelete: false, scenario: 'bloqueado' }],
      ]
      for (const [who, expected] of cases) {
        const t = addToken(`t-${who.uid}`, who)
        assert.deepEqual((await call('GET', '/api/account', t)).body, expected, who.uid)
      }
    })
  })
})

describe('requireOwner guarda o authTime do token', () => {
  const run = async (decoded) => {
    const req = { get: () => 'Bearer x' }
    let status = null
    const res = { status: (s) => ((status = s), { json: () => {} }) }
    let called = false
    await requireOwner(async () => decoded)(req, res, () => (called = true))
    return { owner: req.owner, called, status }
  }

  test('auth_time numerico vira authTime; ausente fica indefinido', async () => {
    const a = await run({ uid: 'u', hid: 'h', person: 'ele', auth_time: 1234 })
    assert.equal(a.called, true)
    assert.equal(a.owner.authTime, 1234)
    const b = await run({ uid: 'u', hid: 'h', person: 'ele', auth_time: '1234' })
    assert.equal(b.owner.authTime, undefined)
    const c = await run({ uid: 'u', hid: 'h', person: 'ele' })
    assert.equal(c.owner.authTime, undefined)
  })
})

// ---- guarda de cobertura (T-08-58) ----

const SCOPES = ['pessoa', 'derivada', 'grupo', 'doc-grupo', 'convites', 'controle']
const TABLE = new Set(ACCOUNT_COLLECTIONS.map((c) => c.name))

// Colecoes que o servidor toca de proposito sem estar na tabela, com o motivo. Vazia hoje: toda
// colecao do servidor e classificada. Entrada nova exige um motivo escrito aqui.
const IGNORED_COLLECTIONS = {}
// Chamadas collection(expr) cujo argumento e uma variavel, com o motivo.
const DYNAMIC_OK = {
  'card-sync.js:collection': 'parametro do helper que recebe TRANSACTIONS ou IMPORTS (ja na tabela)',
}

// Nomes de colecao usados em `.collection(...)` num texto de codigo: literais, constantes do mesmo
// arquivo e expressoes dinamicas (devolvidas a parte).
export function findCollections(source) {
  const names = new Set()
  const dynamic = new Set()
  for (const m of source.matchAll(/\.collection\(\s*([^)]+?)\s*\)/g)) {
    const arg = m[1]
    const literal = /^'([^']+)'$|^"([^"]+)"$/.exec(arg)
    if (literal) {
      names.add(literal[1] ?? literal[2])
      continue
    }
    if (/^[A-Z][A-Z0-9_]*$/.test(arg)) {
      const decl = new RegExp(`const ${arg}\\s*=\\s*'([^']+)'`).exec(source)
      if (decl) {
        names.add(decl[1])
        continue
      }
    }
    dynamic.add(arg)
  }
  return { names, dynamic }
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name)
    return e.isDirectory() ? walk(full) : e.name.endsWith('.js') ? [full] : []
  })
}

describe('guarda de cobertura da tabela de exclusao', () => {
  test('a tabela e coerente: escopos validos, derivadas com pai e vinculo, sem repetidas', () => {
    assert.equal(TABLE.size, ACCOUNT_COLLECTIONS.length, 'nome repetido na tabela')
    for (const c of ACCOUNT_COLLECTIONS) {
      assert.ok(SCOPES.includes(c.scope), `${c.name}: escopo invalido`)
      if (c.scope === 'derivada') {
        assert.ok(TABLE.has(c.parent), `${c.name}: pai fora da tabela`)
        assert.ok(c.link, `${c.name}: sem campo de vinculo`)
      }
    }
  })

  test('toda colecao do cliente em firestore.rules esta na tabela', () => {
    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8')
    const fn = /function clientCollections\(\)\s*\{\s*return \[([^\]]*)\]/.exec(rules)
    assert.ok(fn, 'clientCollections() nao encontrada em firestore.rules')
    const client = [...fn[1].matchAll(/'([A-Za-z]+)'/g)].map((m) => m[1])
    assert.ok(client.length >= 13)
    for (const name of client) assert.ok(TABLE.has(name), `${name} (cliente) fora da tabela de exclusao`)
    // as listas "col in [...]" das regras (colecoes do banco, so leitura) tambem
    for (const list of rules.matchAll(/col in \[([^\]]*)\]/g)) {
      for (const m of list[1].matchAll(/'([A-Za-z]+)'/g)) assert.ok(TABLE.has(m[1]), `${m[1]} (regras) fora da tabela`)
    }
  })

  test('colecoes do banco, do servidor e as novas da fase 8 estao na tabela', () => {
    const expected = [
      'bankConnections', 'bankImports', 'cards',
      'pushRegistrations', 'pushPrefs', 'pushEvents', 'aiUsage', 'aiCache', 'oincState',
      'households', 'invites', 'householdSecrets', 'accountDeletions',
    ]
    for (const name of expected) assert.ok(TABLE.has(name), `${name} fora da tabela de exclusao`)
  })

  test('toda colecao usada em server/src esta na tabela ou numa lista de ignoradas com motivo', () => {
    const src = path.join(ROOT, 'server', 'src')
    const problems = []
    for (const file of walk(src)) {
      const rel = path.relative(src, file)
      // a propria exclusao le a tabela por variavel; nao conta como uso novo
      if (rel === 'account-delete.js') continue
      const { names, dynamic } = findCollections(fs.readFileSync(file, 'utf8'))
      for (const name of names) {
        if (!TABLE.has(name) && !(name in IGNORED_COLLECTIONS)) problems.push(`${rel}: colecao "${name}" sem classificacao`)
      }
      for (const expr of dynamic) {
        if (!(`${path.basename(file)}:${expr}` in DYNAMIC_OK)) problems.push(`${rel}: collection(${expr}) dinamica sem justificativa`)
      }
    }
    assert.deepEqual(problems, [])
    for (const [name, why] of Object.entries({ ...IGNORED_COLLECTIONS, ...DYNAMIC_OK })) {
      assert.ok(String(why).length > 10, `${name}: motivo ausente`)
    }
  })

  test('a guarda falha para uma colecao nova (teste do proprio detector)', () => {
    const { names, dynamic } = findCollections(`
      const NOVA = 'colecaoNova'
      const OUTRA = 'transactions'
      db.collection(NOVA).doc('x'); db.collection(OUTRA).get(); db.collection('literalNovo').get(); db.collection(qualquer).get()
    `)
    const unclassified = [...names].filter((n) => !TABLE.has(n))
    assert.deepEqual(unclassified.sort(), ['colecaoNova', 'literalNovo'])
    assert.deepEqual([...dynamic], ['qualquer'])
  })

  test('o codigo de exclusao nunca usa recursiveDelete nem colecao por literal', () => {
    // sem os comentarios: o texto "recursiveDelete" aparece no aviso do cabecalho
    const code = fs
      .readFileSync(path.join(ROOT, 'server', 'src', 'account-delete.js'), 'utf8')
      .replace(/\/\/.*$/gm, '')
    assert.ok(!code.includes('recursiveDelete'))
    assert.ok(!/\.collection\(\s*['"]/.test(code), 'use a tabela (COL), nunca um literal')
    // toda consulta de dados passa por scopedQuery, que comeca por ownerId
    assert.ok(/where\('ownerId', '==', hid\)/.test(code))
  })
})
