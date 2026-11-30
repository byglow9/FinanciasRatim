// Exclusao de conta contra os emuladores de Auth e Firestore (relogio e Pluggy falsos).
// Rodar: npm run test:emu. Nunca contra producao: o resetEmulators so fala com o emulador.
import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { initAdmin } from '../../scripts/lib/admin.js'
import { createApp } from '../../src/app.js'
import { ACCOUNT_COLLECTIONS, createAccountFeature } from '../../src/account-delete.js'
import { runExclusive } from '../../src/sync.js'
import { emulatorHosts, resetEmulators } from './_helpers.js'

emulatorHosts()

const OWNER_HID = 'casal-dono-0001'
const HID_A = 'grp_aaaaaaaa01'
const HID_B = 'grp_bbbbbbbb02'
const ORIGIN = 'https://app.exemplo.test'
const MIN = 60_000

let admin
let clock
let server
let base
let feature
let pluggyCalls
let pluggyFail
const now = () => new Date(clock)

// token -> claims do ID token (auth_time em segundos)
const claims = new Map()
const revoked = new Set()
const verifyToken = async (token, checkRevoked) => {
  const c = claims.get(token)
  if (!c) throw new Error('token invalido')
  if (checkRevoked && revoked.has(c.uid)) throw new Error('token revogado')
  return { ...c }
}

const tokenOf = (uid, hid, person, ageMin = 1) => {
  const token = `tok-${uid}-${ageMin}`
  claims.set(token, { uid, hid, person, auth_time: Math.floor(clock / 1000) - ageMin * 60 })
  return token
}

const fakePluggy = {
  async deleteItem(id) {
    if (pluggyFail > 0) {
      pluggyFail--
      const err = new Error('falha de rede')
      err.code = 'ECONNRESET'
      throw err
    }
    pluggyCalls.push(id)
  },
}

async function startServer() {
  feature = createAccountFeature({
    db: admin.db,
    auth: admin.auth,
    verifyToken,
    pluggyFor: async () => fakePluggy,
    runExclusive,
    now,
    ownerHid: OWNER_HID,
  })
  const app = createApp({
    verifyToken: (t) => verifyToken(t, false),
    db: admin.db,
    pluggy: {},
    sync: {},
    origins: [ORIGIN],
    ownerHid: OWNER_HID,
    features: [feature],
  })
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  base = `http://127.0.0.1:${server.address().port}`
}

async function call(method, path, token, body) {
  const headers = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: res.status, body: await res.json().catch(() => null) }
}

// Semeia um grupo com documentos em TODAS as colecoes da tabela. persons: ['ele'] ou ['ele', 'ela'].
async function seedGroup(hid, persons, { withConnections = persons, secret = true } = {}) {
  const uidOf = (p) => `uid-${hid}-${p}`
  const writes = []
  const put = (col, id, data) => writes.push([col, id, data])
  for (const p of persons) {
    const own = { ownerId: hid, person: p }
    put('transactions', `${hid}-tx-${p}`, own)
    put('fixedExpenses', `${hid}-fx-${p}`, own)
    put('fixedExpensePayments', `${hid}-fxp-${p}`, { ownerId: hid, fixedExpenseId: `${hid}-fx-${p}` })
    put('goals', `${hid}-goal-${p}`, own)
    put('goalContributions', `${hid}-gc-${p}`, { ownerId: hid, goalId: `${hid}-goal-${p}` })
    put('events', `${hid}-ev-${p}`, own)
    put('notes', `${hid}-note-${p}`, own)
    put('limitAlerts', `${hid}__alert-${p}`, own)
    put('vintemInsights', `${hid}__ins-${p}`, own)
    put('cards', `${hid}-card-${p}`, own)
    put('cardSettings', `${hid}-card-${p}`, { ownerId: hid })
    if (withConnections.includes(p)) put('bankConnections', `${hid}-item-${p}`, own)
    put('bankImports', `${hid}-imp-${p}`, own)
    put('pushRegistrations', `${hid}-fid-${p}`, own)
    put('pushPrefs', `${hid}__${p}`, own)
    put('pushEvents', `${hid}-pe-${p}`, own)
    put('aiUsage', `${hid}__${p}__2026-11-30`, own)
    put('aiCache', `${hid}-cache-${p}`, own)
    put('oincState', `${hid}__${p}`, own)
  }
  // itens compartilhados (conjunto, categorias, Porquinho) e documentos do grupo
  put('fixedExpenses', `${hid}-fx-conjunto`, { ownerId: hid, person: 'conjunto' })
  put('fixedExpensePayments', `${hid}-fxp-conjunto`, { ownerId: hid, fixedExpenseId: `${hid}-fx-conjunto` })
  put('events', `${hid}-ev-conjunto`, { ownerId: hid, person: 'conjunto' })
  put('eventCategories', `${hid}-evcat`, { ownerId: hid })
  put('savings', `${hid}-sav`, { ownerId: hid })
  put('settings', hid, { ownerId: hid, personConfig: { ele: { a: 1 }, ela: { b: 2 } }, tabNames: { area1: 'X' } })
  put('households', hid, {
    ownerId: hid,
    mode: persons.length > 1 ? 'casal' : 'sozinho',
    createdByUid: uidOf('ele'),
    members: {
      ele: { name: 'Ele', gender: 'm', uid: uidOf('ele') },
      ela: persons.includes('ela') ? { name: 'Ela', gender: 'f', uid: uidOf('ela') } : null,
    },
  })
  if (secret) put('householdSecrets', hid, { ownerId: hid, data: 'cifrado' })
  put('invites', `${hid}-inv-grupo`, { kind: 'grupo', hid, createdByHid: OWNER_HID, createdByUid: 'u-dono', status: 'usado' })
  put('invites', `${hid}-inv-ele`, { kind: 'parceiro', hid, createdByHid: hid, createdByUid: uidOf('ele'), status: 'pendente' })
  put('invites', `${hid}-inv-ela`, { kind: 'parceiro', hid, createdByHid: hid, createdByUid: uidOf('ela'), status: 'pendente' })
  for (let i = 0; i < writes.length; i += 400) {
    const batch = admin.db.batch()
    for (const [col, id, data] of writes.slice(i, i + 400)) batch.set(admin.db.collection(col).doc(id), data)
    await batch.commit()
  }
  for (const p of persons) {
    await admin.auth.createUser({ uid: uidOf(p), email: `${uidOf(p)}@exemplo.test`, password: 'senha-teste-123' })
    await admin.auth.setCustomUserClaims(uidOf(p), { hid, person: p })
  }
  return { uid: uidOf }
}

// Foto de todos os documentos das colecoes da tabela (menos o controle), por caminho.
async function snapshotAll() {
  const out = new Map()
  for (const col of ACCOUNT_COLLECTIONS) {
    if (col.name === 'accountDeletions') continue
    const snap = await admin.db.collection(col.name).get()
    for (const d of snap.docs) out.set(`${col.name}/${d.id}`, JSON.stringify(d.data()))
  }
  return out
}

const belongsTo = (path, hid) => path.includes(hid)
const only = (map, hid) => new Map([...map].filter(([k]) => belongsTo(k, hid)))
const authGone = async (uid) => {
  try {
    await admin.auth.getUser(uid)
    return false
  } catch (err) {
    return err?.code === 'auth/user-not-found'
  }
}

describe('exclusao de conta no emulador', () => {
  before(async () => {
    admin = initAdmin()
    await startServer()
  })
  after(async () => {
    await new Promise((resolve) => server.close(resolve))
  })
  beforeEach(async () => {
    await resetEmulators()
    clock = Date.parse('2026-11-30T12:00:00Z')
    claims.clear()
    revoked.clear()
    pluggyCalls = []
    pluggyFail = 0
  })

  describe('tracer: ultimo membro do grupo', () => {
    test('apaga tudo do grupo A, a conta por ultimo, e deixa o grupo B identico', async () => {
      const a = await seedGroup(HID_A, ['ele'])
      await seedGroup(HID_B, ['ele', 'ela'])
      const before = await snapshotAll()
      assert.ok(only(before, HID_A).size > 20)
      const beforeB = only(before, HID_B)

      const token = tokenOf(a.uid('ele'), HID_A, 'ele')
      const res = await call('POST', '/api/account/delete', token, { confirm: 'APAGAR' })
      assert.equal(res.status, 202)
      assert.deepEqual(res.body, { ok: true })
      await feature.whenIdle()

      const after = await snapshotAll()
      assert.equal(only(after, HID_A).size, 0, 'nada do grupo A pode sobrar')
      const afterB = only(after, HID_B)
      assert.equal(afterB.size, beforeB.size)
      assert.deepEqual([...afterB], [...beforeB])
      assert.equal(await authGone(a.uid('ele')), true)
      // o item na Pluggy do grupo foi removido
      assert.deepEqual(pluggyCalls, [`${HID_A}-item-ele`])

      const ctrl = (await admin.db.collection('accountDeletions').doc(a.uid('ele')).get()).data()
      assert.equal(ctrl.status, 'sweep-pending')
      assert.equal(ctrl.hid, HID_A)
      assert.equal(ctrl.scenario, 'ultimo')
      assert.equal(ctrl.sweepAfter.toMillis() - clock, 65 * MIN)
      // o usuario do grupo B continua
      assert.equal(await authGone(`uid-${HID_B}-ele`), false)
    })

    test('responde 202 antes de apagar e grava o estado em accountDeletions', async () => {
      const a = await seedGroup(HID_A, ['ele'])
      const token = tokenOf(a.uid('ele'), HID_A, 'ele')
      let release
      const gate = new Promise((r) => (release = r))
      // uma sincronizacao em andamento segura a fila: a exclusao so comeca depois
      const syncing = runExclusive(() => gate)
      const res = await call('POST', '/api/account/delete', token, { confirm: 'APAGAR' })
      assert.equal(res.status, 202)
      const ctrl = (await admin.db.collection('accountDeletions').doc(a.uid('ele')).get()).data()
      assert.equal(ctrl.status, 'running')
      assert.equal((await admin.db.collection('transactions').doc(`${HID_A}-tx-ele`).get()).exists, true)
      assert.equal(await authGone(a.uid('ele')), false)
      release()
      await syncing
      await feature.whenIdle()
      assert.equal((await admin.db.collection('transactions').doc(`${HID_A}-tx-ele`).get()).exists, false)
      assert.equal(await authGone(a.uid('ele')), true)
    })

    test('sem login recente, sem APAGAR, token revogado ou conta do dono: recusa e nada e apagado', async () => {
      const a = await seedGroup(HID_A, ['ele'])
      const dono = await seedGroup(OWNER_HID, ['ele'])
      const before = await snapshotAll()
      const ok = tokenOf(a.uid('ele'), HID_A, 'ele')
      const velho = tokenOf(a.uid('ele'), HID_A, 'ele', 20)

      assert.equal((await call('POST', '/api/account/delete', velho, { confirm: 'APAGAR' })).status, 401)
      assert.equal((await call('POST', '/api/account/delete', ok, { confirm: 'apagar' })).status, 400)
      assert.equal((await call('POST', '/api/account/delete', ok, {})).status, 400)
      revoked.add(a.uid('ele'))
      assert.equal((await call('POST', '/api/account/delete', ok, { confirm: 'APAGAR' })).status, 401)
      revoked.clear()
      // conta do dono: 403 mesmo com tudo certo
      const donoTok = tokenOf(dono.uid('ele'), OWNER_HID, 'ele')
      assert.equal((await call('POST', '/api/account/delete', donoTok, { confirm: 'APAGAR' })).status, 403)
      // hid e pessoa do corpo sao ignorados: o grupo B nao e alvo
      const res = await call('POST', '/api/account/delete', tokenOf('uid-sem-grupo', 'grp_semperfil1', 'ele'), {
        confirm: 'APAGAR',
        hid: HID_A,
      })
      assert.equal(res.status, 403)
      await feature.whenIdle()
      assert.deepEqual([...(await snapshotAll())], [...before])
      assert.equal((await admin.db.collection('accountDeletions').get()).size, 0)
    })

    test('pedido repetido nao duplica o controle', async () => {
      const a = await seedGroup(HID_A, ['ele'])
      const token = tokenOf(a.uid('ele'), HID_A, 'ele')
      const first = await call('POST', '/api/account/delete', token, { confirm: 'APAGAR' })
      const again = await call('POST', '/api/account/delete', token, { confirm: 'APAGAR' })
      assert.equal(first.status, 202)
      assert.equal(again.status, 202)
      await feature.whenIdle()
      assert.equal((await admin.db.collection('accountDeletions').get()).size, 1)
      assert.deepEqual(pluggyCalls, [`${HID_A}-item-ele`])
    })
  })
})
