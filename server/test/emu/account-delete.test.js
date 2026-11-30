// Exclusao de conta contra os emuladores de Auth e Firestore (relogio e Pluggy falsos).
// Rodar: npm run test:emu. Nunca contra producao: o resetEmulators so fala com o emulador.
import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { initAdmin } from '../../scripts/lib/admin.js'
import { createApp } from '../../src/app.js'
import { ACCOUNT_COLLECTIONS, createAccountFeature } from '../../src/account-delete.js'
import { createPluggyPool } from '../../src/pluggy-pool.js'
import { seal } from '../../src/secrets.js'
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
    forgetPluggy: () => {},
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

  describe('pessoa que sai com o par ficando', () => {
    const herPath = (path) => {
      const [col, id] = path.split('/')
      return col !== 'invites' && /(-ela$|__ela(__|$))/.test(id)
    }
    const get = async (col, id) => admin.db.collection(col).doc(id).get()

    test('Ela apaga so o que e dela; o compartilhado e o Ele ficam; depois Ele apaga tudo', async () => {
      const a = await seedGroup(HID_A, ['ele', 'ela'])
      await seedGroup(HID_B, ['ele', 'ela'])
      const before = await snapshotAll()
      const beforeA = only(before, HID_A)

      const res = await call('POST', '/api/account/delete', tokenOf(a.uid('ela'), HID_A, 'ela'), { confirm: 'APAGAR' })
      assert.equal(res.status, 202)
      await feature.whenIdle()

      const after = await snapshotAll()
      const afterA = only(after, HID_A)
      const expectedGone = [...beforeA.keys()].filter(herPath)
      assert.ok(expectedGone.length >= 19, `esperava os documentos dela, achou ${expectedGone.length}`)
      // some exatamente o que e dela
      assert.deepEqual(
        [...beforeA.keys()].filter((k) => !afterA.has(k)).sort(),
        expectedGone.sort()
      )
      // o resto fica igual, menos os tres documentos ajustados de proposito
      const adjusted = [`settings/${HID_A}`, `households/${HID_A}`, `invites/${HID_A}-inv-ela`]
      for (const [k, v] of afterA) {
        if (!adjusted.includes(k)) assert.equal(v, beforeA.get(k), `${k} nao pode mudar`)
      }
      // compartilhado: conjunto, Porquinho, categorias, credenciais (o Ele tem conexao)
      for (const [col, id] of [
        ['fixedExpenses', `${HID_A}-fx-conjunto`],
        ['fixedExpensePayments', `${HID_A}-fxp-conjunto`],
        ['events', `${HID_A}-ev-conjunto`],
        ['savings', `${HID_A}-sav`],
        ['eventCategories', `${HID_A}-evcat`],
        ['householdSecrets', HID_A],
        ['transactions', `${HID_A}-tx-ele`],
        ['bankConnections', `${HID_A}-item-ele`],
      ]) {
        assert.equal((await get(col, id)).exists, true, `${col}/${id} deve ficar`)
      }
      // ajustes: personConfig.ela some, members.ela nulo, convite dela cancelado
      const settings = (await get('settings', HID_A)).data()
      assert.deepEqual(settings.personConfig, { ele: { a: 1 } })
      assert.equal(settings.tabNames.area1, 'X')
      const hh = (await get('households', HID_A)).data()
      assert.equal(hh.members.ela, null)
      assert.equal(hh.members.ele.uid, a.uid('ele'))
      assert.equal((await get('invites', `${HID_A}-inv-ela`)).data().status, 'cancelado')
      assert.equal((await get('invites', `${HID_A}-inv-ele`)).data().status, 'pendente')
      // so o item dela na Pluggy; Auth do Ele continua e o dela sai
      assert.deepEqual(pluggyCalls, [`${HID_A}-item-ela`])
      assert.equal(await authGone(a.uid('ela')), true)
      assert.equal(await authGone(a.uid('ele')), false)
      // grupo B intacto
      assert.deepEqual([...only(after, HID_B)], [...only(before, HID_B)])

      // GET informa o cenario novo: ele agora e o ultimo
      const info = await call('GET', '/api/account', tokenOf(a.uid('ele'), HID_A, 'ele'))
      assert.deepEqual(info.body, { canDelete: true, scenario: 'ultimo' })

      // depois o Ele apaga e vira o ultimo membro: tudo some
      const last = await call('POST', '/api/account/delete', tokenOf(a.uid('ele'), HID_A, 'ele'), { confirm: 'APAGAR' })
      assert.equal(last.status, 202)
      await feature.whenIdle()
      const end = await snapshotAll()
      assert.equal(only(end, HID_A).size, 0)
      assert.deepEqual([...only(end, HID_B)], [...only(before, HID_B)])
      assert.equal(await authGone(a.uid('ele')), true)
      assert.deepEqual(pluggyCalls, [`${HID_A}-item-ela`, `${HID_A}-item-ele`])
    })

    test('o par sem conexao: as credenciais do banco saem junto', async () => {
      const a = await seedGroup(HID_A, ['ele', 'ela'], { withConnections: ['ela'] })
      await seedGroup(HID_B, ['ele'])
      const beforeB = only(await snapshotAll(), HID_B)
      const res = await call('POST', '/api/account/delete', tokenOf(a.uid('ela'), HID_A, 'ela'), { confirm: 'APAGAR' })
      assert.equal(res.status, 202)
      await feature.whenIdle()
      assert.equal((await get('householdSecrets', HID_A)).exists, false)
      // o resto compartilhado continua
      assert.equal((await get('savings', `${HID_A}-sav`)).exists, true)
      assert.equal((await get('households', HID_A)).exists, true)
      assert.equal((await get('transactions', `${HID_A}-tx-ele`)).exists, true)
      assert.deepEqual(pluggyCalls, [`${HID_A}-item-ela`])
      assert.deepEqual([...only(await snapshotAll(), HID_B)], [...beforeB])
    })

    // Pool de verdade: o cliente ja estava em memoria quando a exclusao apagou o segredo.
    for (const [label, persons, leaving] of [
      ['ultimo membro', ['ele'], 'ele'],
      ['par sem conexao', ['ele', 'ela'], 'ela'],
    ]) {
      test(`${label}: o cliente Pluggy em cache sai junto com as credenciais`, async () => {
        const a = await seedGroup(HID_A, persons, { withConnections: [leaving] })
        const key = randomBytes(32)
        const sealed = seal(key, HID_A, { clientId: 'client-id-do-grupo-A', clientSecret: 'segredo-do-grupo-A' })
        await admin.db.collection('householdSecrets').doc(HID_A).set({ ownerId: HID_A, ...sealed })
        const pool = createPluggyPool({ db: admin.db, ownerHid: OWNER_HID, keys: [key], createClient: () => fakePluggy })
        assert.equal(await pool.pluggyFor(HID_A), fakePluggy)
        const real = createAccountFeature({
          db: admin.db,
          auth: admin.auth,
          verifyToken,
          pluggyFor: pool.pluggyFor,
          forgetPluggy: pool.forget,
          runExclusive,
          now,
          ownerHid: OWNER_HID,
        })
        const who = { uid: a.uid(leaving), hid: HID_A, person: leaving }
        const { scenario } = await real.service.scenarioFor(who)
        await real.service.request({ ...who, scenario })
        await real.service.kick(who.uid)
        assert.equal((await get('householdSecrets', HID_A)).exists, false)
        assert.equal(await pool.pluggyFor(HID_A), null)
        assert.equal((await pool.status(HID_A)).configured, false)
      })
    }

    test('GET /api/account: cenario por pessoa, dono e grupo sem perfil bloqueados', async () => {
      const a = await seedGroup(HID_A, ['ele', 'ela'])
      const solo = await seedGroup(HID_B, ['ele'])
      const dono = await seedGroup(OWNER_HID, ['ele'])
      assert.deepEqual((await call('GET', '/api/account', tokenOf(a.uid('ela'), HID_A, 'ela'))).body, {
        canDelete: true,
        scenario: 'par-continua',
      })
      assert.deepEqual((await call('GET', '/api/account', tokenOf(solo.uid('ele'), HID_B, 'ele'))).body, {
        canDelete: true,
        scenario: 'ultimo',
      })
      assert.deepEqual((await call('GET', '/api/account', tokenOf(dono.uid('ele'), OWNER_HID, 'ele'))).body, {
        canDelete: false,
        scenario: 'bloqueado',
      })
      assert.deepEqual((await call('GET', '/api/account', tokenOf('uid-x', 'grp_semperfil1', 'ele'))).body, {
        canDelete: false,
        scenario: 'bloqueado',
      })
      assert.equal((await call('GET', '/api/account', null)).status, 401)
    })
  })

  describe('retomada, varredura e fila do sync', () => {
    const get = async (col, id) => admin.db.collection(col).doc(id).get()
    const ctrlOf = async (uid) => (await get('accountDeletions', uid)).data()

    test('falha da Pluggy: fica running, a retomada conclui sem duplicar e o Auth sai por ultimo', async () => {
      const a = await seedGroup(HID_A, ['ele'])
      await seedGroup(HID_B, ['ele', 'ela'])
      const beforeB = only(await snapshotAll(), HID_B)
      pluggyFail = 1
      const res = await call('POST', '/api/account/delete', tokenOf(a.uid('ele'), HID_A, 'ele'), { confirm: 'APAGAR' })
      assert.equal(res.status, 202)
      await feature.whenIdle()

      // parou na Pluggy: nada de dados do banco nem a conta foram apagados ainda
      let ctrl = await ctrlOf(a.uid('ele'))
      assert.equal(ctrl.status, 'running')
      assert.equal(ctrl.lastError, 'pluggy-delete-failed')
      assert.equal(ctrl.pluggyAttempts, 1)
      assert.equal((await get('bankConnections', `${HID_A}-item-ele`)).exists, true)
      assert.equal((await get('transactions', `${HID_A}-tx-ele`)).exists, true)
      assert.equal(await authGone(a.uid('ele')), false)
      assert.equal((await get('pushRegistrations', `${HID_A}-fid-ele`)).exists, false)

      await feature.resumePending()
      await feature.whenIdle()
      assert.equal(only(await snapshotAll(), HID_A).size, 0)
      assert.equal(await authGone(a.uid('ele')), true)
      assert.deepEqual(pluggyCalls, [`${HID_A}-item-ele`])
      ctrl = await ctrlOf(a.uid('ele'))
      assert.equal(ctrl.status, 'sweep-pending')
      assert.equal(ctrl.lastError, null)
      assert.deepEqual([...only(await snapshotAll(), HID_B)], [...beforeB])

      // rodar de novo nao apaga a mais nem falha
      await feature.resumePending()
      await feature.whenIdle()
      assert.deepEqual([...only(await snapshotAll(), HID_B)], [...beforeB])
    })

    test('a Pluggy fora do ar nao trava para sempre: na terceira tentativa segue (melhor esforco)', async () => {
      const a = await seedGroup(HID_A, ['ele'])
      pluggyFail = 99
      await call('POST', '/api/account/delete', tokenOf(a.uid('ele'), HID_A, 'ele'), { confirm: 'APAGAR' })
      await feature.whenIdle()
      assert.equal((await ctrlOf(a.uid('ele'))).pluggyAttempts, 1)
      await feature.resumePending()
      assert.equal((await ctrlOf(a.uid('ele'))).pluggyAttempts, 2)
      assert.equal(await authGone(a.uid('ele')), false)
      await feature.resumePending()
      assert.equal((await ctrlOf(a.uid('ele'))).status, 'sweep-pending')
      assert.equal(only(await snapshotAll(), HID_A).size, 0)
      assert.equal(await authGone(a.uid('ele')), true)
    })

    test('retomada depois de reiniciar o servidor: outra instancia conclui o trabalho', async () => {
      const a = await seedGroup(HID_A, ['ele'])
      pluggyFail = 1
      await call('POST', '/api/account/delete', tokenOf(a.uid('ele'), HID_A, 'ele'), { confirm: 'APAGAR' })
      await feature.whenIdle()
      assert.equal((await ctrlOf(a.uid('ele'))).status, 'running')
      const reborn = createAccountFeature({
        db: admin.db,
        auth: admin.auth,
        verifyToken,
        pluggyFor: async () => fakePluggy,
        forgetPluggy: () => {},
        runExclusive,
        now,
        ownerHid: OWNER_HID,
      })
      await reborn.resumePending()
      assert.equal(only(await snapshotAll(), HID_A).size, 0)
      assert.equal(await authGone(a.uid('ele')), true)
      assert.equal((await ctrlOf(a.uid('ele'))).status, 'sweep-pending')
    })

    test('varredura depois de 65 minutos remove o que uma sessao antiga recriou e apaga o controle', async () => {
      const a = await seedGroup(HID_A, ['ele'])
      await seedGroup(HID_B, ['ele'])
      await call('POST', '/api/account/delete', tokenOf(a.uid('ele'), HID_A, 'ele'), { confirm: 'APAGAR' })
      await feature.whenIdle()
      assert.equal((await ctrlOf(a.uid('ele'))).status, 'sweep-pending')
      // o ID token antigo ainda vale: o cliente recria documentos do grupo
      await admin.db.collection('transactions').doc(`${HID_A}-tx-novo`).set({ ownerId: HID_A, person: 'ele' })
      await admin.db.collection('savings').doc(`${HID_A}-sav-novo`).set({ ownerId: HID_A })
      const beforeB = only(await snapshotAll(), HID_B)

      clock += 64 * MIN
      await feature.resumePending()
      await feature.whenIdle()
      assert.equal((await get('transactions', `${HID_A}-tx-novo`)).exists, true, 'antes da hora nada muda')
      assert.equal((await ctrlOf(a.uid('ele'))).status, 'sweep-pending')

      clock += 2 * MIN
      await feature.resumePending()
      await feature.whenIdle()
      assert.equal((await get('transactions', `${HID_A}-tx-novo`)).exists, false)
      assert.equal((await get('savings', `${HID_A}-sav-novo`)).exists, false)
      assert.equal((await get('accountDeletions', a.uid('ele'))).exists, false)
      assert.deepEqual([...only(await snapshotAll(), HID_B)], [...beforeB])
    })

    test('varredura de quem saiu com o par ficando nao toca o lugar se outra pessoa o ocupou', async () => {
      const a = await seedGroup(HID_A, ['ele', 'ela'])
      await call('POST', '/api/account/delete', tokenOf(a.uid('ela'), HID_A, 'ela'), { confirm: 'APAGAR' })
      await feature.whenIdle()
      // um par novo entra no lugar e escreve dados como ela
      await admin.db.collection('households').doc(HID_A).update({ 'members.ela': { name: 'Nova', gender: 'f', uid: 'uid-nova' } })
      await admin.db.collection('notes').doc(`${HID_A}-note-nova`).set({ ownerId: HID_A, person: 'ela' })
      clock += 66 * MIN
      await feature.resumePending()
      await feature.whenIdle()
      assert.equal((await get('notes', `${HID_A}-note-nova`)).exists, true)
      assert.equal((await get('accountDeletions', a.uid('ela'))).exists, false)
      assert.equal((await get('transactions', `${HID_A}-tx-ele`)).exists, true)
    })

    test('pedido de ultimo membro que ganhou par no meio do caminho nunca apaga o compartilhado', async () => {
      const a = await seedGroup(HID_A, ['ele', 'ela'])
      await admin.db.collection('accountDeletions').doc(a.uid('ela')).set({
        hid: HID_A,
        person: 'ela',
        scenario: 'ultimo',
        status: 'running',
        startedAt: now(),
        pluggyAttempts: 0,
      })
      await feature.resumePending()
      await feature.whenIdle()
      assert.equal((await ctrlOf(a.uid('ela'))).scenario, 'par-continua')
      assert.equal((await get('savings', `${HID_A}-sav`)).exists, true)
      assert.equal((await get('households', HID_A)).exists, true)
      assert.equal((await get('transactions', `${HID_A}-tx-ele`)).exists, true)
      assert.equal((await get('transactions', `${HID_A}-tx-ela`)).exists, false)
    })

    test('a exclusao entra na fila do sync: so comeca depois da sincronizacao em andamento', async () => {
      const a = await seedGroup(HID_A, ['ele'])
      let finishSync
      const gate = new Promise((resolve) => (finishSync = resolve))
      const order = []
      // sincronizacao falsa presa na MESMA fila do sync; ao terminar ainda importa um lancamento
      const syncing = runExclusive(async () => {
        await gate
        await admin.db.collection('transactions').doc(`${HID_A}-tx-importado`).set({ ownerId: HID_A, person: 'ele' })
        order.push('sync')
      })
      try {
        const res = await call('POST', '/api/account/delete', tokenOf(a.uid('ele'), HID_A, 'ele'), { confirm: 'APAGAR' })
        assert.equal(res.status, 202, 'o pedido responde mesmo com a fila ocupada')
        await new Promise((resolve) => setTimeout(resolve, 300))
        assert.equal((await ctrlOf(a.uid('ele'))).status, 'running')
        assert.equal((await get('transactions', `${HID_A}-tx-ele`)).exists, true, 'nada apagado durante o sync')
        assert.equal((await get('pushRegistrations', `${HID_A}-fid-ele`)).exists, true)
        assert.equal(await authGone(a.uid('ele')), false)
        assert.deepEqual(pluggyCalls, [])
      } finally {
        // sempre libera a fila, senao os testes seguintes travam
        finishSync()
      }
      await syncing
      await feature.whenIdle()
      assert.deepEqual(order, ['sync'])
      assert.equal(only(await snapshotAll(), HID_A).size, 0, 'o que o sync importou tambem saiu')
      assert.equal(await authGone(a.uid('ele')), true)
    })

    test('os dois do casal pedem quase juntos: o segundo vira ultimo membro e nada fica orfao', async () => {
      const a = await seedGroup(HID_A, ['ele', 'ela'])
      await seedGroup(HID_B, ['ele', 'ela'])
      const beforeB = only(await snapshotAll(), HID_B)
      let release
      const gate = new Promise((resolve) => (release = resolve))
      const busy = runExclusive(() => gate)
      try {
        // com a fila ocupada os dois pedidos ainda enxergam o par: ambos nascem "par-continua"
        for (const person of ['ela', 'ele']) {
          const res = await call('POST', '/api/account/delete', tokenOf(a.uid(person), HID_A, person), {
            confirm: 'APAGAR',
          })
          assert.equal(res.status, 202)
          assert.equal((await ctrlOf(a.uid(person))).scenario, 'par-continua')
        }
      } finally {
        release()
      }
      await busy
      await feature.whenIdle()

      assert.equal(only(await snapshotAll(), HID_A).size, 0)
      assert.equal(await authGone(a.uid('ele')), true)
      assert.equal(await authGone(a.uid('ela')), true)
      assert.equal((await ctrlOf(a.uid('ela'))).scenario, 'par-continua')
      assert.equal((await ctrlOf(a.uid('ele'))).scenario, 'ultimo')
      assert.deepEqual([...only(await snapshotAll(), HID_B)], [...beforeB])
    })

    test('retomada de quem saiu: se outra pessoa ja ocupa o lugar, os dados dela ficam', async () => {
      const a = await seedGroup(HID_A, ['ele', 'ela'])
      // o job anterior ja tinha anulado o lugar e falhou antes do Auth; um par novo entrou no meio
      await admin.db.collection('households').doc(HID_A).update({ 'members.ela': { name: 'Nova', gender: 'f', uid: 'uid-nova' } })
      await admin.db.collection('accountDeletions').doc(a.uid('ela')).set({
        hid: HID_A,
        person: 'ela',
        scenario: 'par-continua',
        status: 'running',
        startedAt: now(),
        pluggyAttempts: 0,
      })
      const before = only(await snapshotAll(), HID_A)
      await feature.resumePending()
      await feature.whenIdle()
      assert.deepEqual([...only(await snapshotAll(), HID_A)], [...before])
      assert.deepEqual(pluggyCalls, [])
      assert.equal(await authGone(a.uid('ela')), true, 'a conta antiga ainda sai')
      assert.equal(await authGone(a.uid('ele')), false)
      assert.equal((await ctrlOf(a.uid('ela'))).status, 'sweep-pending')
    })

    test('controle malformado ou do dono vira blocked e nao apaga nada', async () => {
      const dono = await seedGroup(OWNER_HID, ['ele'])
      await admin.db.collection('accountDeletions').doc(dono.uid('ele')).set({
        hid: OWNER_HID,
        person: 'ele',
        scenario: 'ultimo',
        status: 'running',
        startedAt: now(),
      })
      const before = await snapshotAll()
      await feature.resumePending()
      await feature.whenIdle()
      assert.equal((await ctrlOf(dono.uid('ele'))).status, 'blocked')
      assert.deepEqual([...(await snapshotAll())], [...before])
      assert.equal(await authGone(dono.uid('ele')), false)
    })
  })
})
