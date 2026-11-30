// Convites de cadastro contra os emuladores de Auth e Firestore (relogio falso).
// Rodar: npm run test:emu
import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, signInWithEmailAndPassword } from 'firebase/auth'
import { initAdmin } from '../../scripts/lib/admin.js'
import { createApp } from '../../src/app.js'
import { createInviteService, createInvitesRouter, hashToken } from '../../src/invites.js'
import { createPublicInviteRouter } from '../../src/public-routes.js'
import { createLimiter } from '../../src/limiter.js'
import { PROJECT_ID, emulatorHosts, resetEmulators } from './_helpers.js'

const OWNER_HID = 'casal-dono-0001'
const ORIGIN = 'https://app.exemplo.test'
const hosts = emulatorHosts()
const DAY = 24 * 60 * 60 * 1000

let admin
let clock
let service
let server
let base
let seq = 0
const cleanups = []

const T0 = new Date('2026-11-30T12:00:00Z')
const now = () => new Date(clock)

const TOKENS = {
  'tok-dono': { uid: 'u-dono', hid: OWNER_HID, person: 'ele' },
  'tok-dono-ela': { uid: 'u-dono-ela', hid: OWNER_HID, person: 'ela' },
  'tok-outro': { uid: 'u-outro', hid: 'casal-outro-0002', person: 'ele' },
}
const verifyToken = async (token) => {
  if (TOKENS[token]) return TOKENS[token]
  throw new Error('token invalido')
}

function buildService(envOver = {}) {
  return createInviteService({
    db: admin.db,
    auth: admin.auth,
    now,
    env: { OWNER_HID, INVITES_ENABLED: 'true', MAX_HOUSEHOLDS: '4', ...envOver },
  })
}

async function startServer(svc) {
  const app = createApp({
    verifyToken,
    db: admin.db,
    pluggy: {},
    sync: {},
    origins: [ORIGIN],
    features: [{ mounts: [{ path: '/api/invites', router: createInvitesRouter({ service: svc }) }] }],
    publicRouters: [
      {
        path: '/public/invite',
        router: createPublicInviteRouter({
          service: svc,
          ipLimiter: createLimiter({ max: 1000, windowMs: 60_000, now: () => clock }),
          globalLimiter: createLimiter({ max: 1000, windowMs: 60_000, now: () => clock }),
        }),
      },
    ],
  })
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  return { srv, base: `http://127.0.0.1:${srv.address().port}` }
}

async function post(path, body, token) {
  const headers = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) })
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers }
}

async function login(email, password) {
  const app = initializeApp({ apiKey: 'fake-key', projectId: PROJECT_ID }, `inv-${++seq}`)
  const auth = getAuth(app)
  connectAuthEmulator(auth, `http://${hosts.auth.host}:${hosts.auth.port}`, { disableWarnings: true })
  cleanups.push(() => deleteApp(app))
  const cred = await signInWithEmailAndPassword(auth, email, password)
  return cred.user.getIdTokenResult(true)
}

const PROFILE = { nome: 'Amigo', genero: 'm', modo: 'sozinho', email: 'amigo@exemplo.com', senha: 'senha-segura-1' }

async function createGroupInvite() {
  const res = await post('/api/invites', { kind: 'grupo' }, 'tok-dono')
  assert.equal(res.status, 201)
  return res.body
}

describe('convites (emulador)', () => {
  before(async () => {
    admin = initAdmin()
    assert.equal(admin.mode, 'emulator')
  })

  after(async () => {
    for (const fn of cleanups.reverse()) await fn()
    server?.close()
    await admin.app.delete()
  })

  beforeEach(async () => {
    await resetEmulators()
    clock = T0.getTime()
    service = buildService()
    server?.close()
    const started = await startServer(service)
    server = started.srv
    base = started.base
  })

  test('TRACER: o dono cria o convite e o aceite no modo sozinho vira conta com claims e perfil neutro', async () => {
    const invite = await createGroupInvite()
    assert.equal(invite.kind, 'grupo')
    assert.match(invite.token, /^[A-Za-z0-9_-]{43}$/)
    assert.equal(invite.id, hashToken(invite.token))
    assert.equal(new Date(invite.expiresAt).getTime(), T0.getTime() + 7 * DAY)

    // O banco guarda o hash, nunca o token.
    const stored = await admin.db.collection('invites').doc(invite.id).get()
    assert.equal(stored.data().status, 'pendente')
    assert.ok(!JSON.stringify(stored.data()).includes(invite.token))
    assert.equal(stored.data().createdByHid, OWNER_HID)

    const res = await post('/public/invite/accept', { token: invite.token, ...PROFILE })
    assert.equal(res.status, 201)
    assert.deepEqual(res.body, { ok: true })
    assert.equal(res.headers.get('cache-control'), 'no-store')

    // Claims no ID token do primeiro login.
    const claims = (await login(PROFILE.email, PROFILE.senha)).claims
    assert.equal(claims.person, 'ele')
    assert.match(claims.hid, /^grp_[A-Za-z0-9_-]{12}$/)
    assert.notEqual(claims.hid, OWNER_HID)
    const hid = claims.hid
    assert.equal(claims.user_id, 'inv_' + invite.id.slice(0, 28))

    // Perfil do grupo.
    const hh = (await admin.db.collection('households').doc(hid).get()).data()
    assert.equal(hh.mode, 'sozinho')
    assert.equal(hh.ownerId, hid)
    assert.equal(hh.members.ele.name, 'Amigo')
    assert.equal(hh.members.ele.gender, 'm')
    assert.equal(hh.members.ele.uid, claims.user_id)
    assert.equal(hh.members.ela, null)
    assert.equal(hh.createdByUid, claims.user_id)

    // Configuracoes neutras.
    const st = (await admin.db.collection('settings').doc(hid).get()).data()
    assert.equal(st.ownerId, hid)
    assert.equal(st.vintemTone, 'suave')
    assert.equal(st.tabNames.area1, 'Amigo')
    const flat = JSON.stringify(st)
    assert.ok(!/Nirigue|Nirigua|sem-filtro/.test(flat))

    // Convite usado e nenhum documento fora do grupo novo.
    const used = (await admin.db.collection('invites').doc(invite.id).get()).data()
    assert.equal(used.status, 'usado')
    assert.equal(used.hid, hid)
    for (const col of ['transactions', 'settings', 'households', 'invites']) {
      const snap = await admin.db.collection(col).get()
      for (const d of snap.docs) {
        if (col === 'invites') continue
        assert.ok(d.id === hid || d.data().ownerId === hid, `${col}/${d.id} fora do grupo novo`)
      }
    }
    assert.equal((await admin.db.collection('transactions').get()).size, 0)

    // O mesmo token de novo e recusado com resposta generica.
    const again = await post('/public/invite/accept', {
      token: invite.token,
      ...PROFILE,
      email: 'outro@exemplo.com',
    })
    assert.equal(again.status, 404)
    assert.deepEqual(again.body, { error: 'Convite invalido' })
  })

  test('so o hid do dono cria convite de grupo; sem token do Firebase e 401', async () => {
    const denied = await post('/api/invites', { kind: 'grupo' }, 'tok-outro')
    assert.equal(denied.status, 403)
    const anon = await post('/api/invites', { kind: 'grupo' })
    assert.equal(anon.status, 401)
    const bad = await post('/api/invites', { kind: 'qualquer' }, 'tok-dono')
    assert.equal(bad.status, 400)
    assert.equal((await admin.db.collection('invites').get()).size, 0)
  })

  test('as rotas publicas ficam fora de /api e respeitam o originGuard', async () => {
    const res = await fetch(base + '/public/invite/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.exemplo.test' },
      body: JSON.stringify({ token: 'x', ...PROFILE }),
    })
    assert.equal(res.status, 403)
    const bad = await fetch(base + '/public/invite/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{ nao e json',
    })
    assert.equal(bad.status, 400)
    assert.deepEqual(await bad.json(), { error: 'Dados invalidos' })
  })
})
