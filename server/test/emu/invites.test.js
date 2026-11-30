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

async function http(method, path, token) {
  const headers = {}
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(base + path, { method, headers })
  return { status: res.status, body: await res.json().catch(() => null) }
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

  test('dois aceites simultaneos do mesmo link criam uma conta so', async () => {
    const invite = await createGroupInvite()
    const [a, b] = await Promise.all([
      post('/public/invite/accept', { token: invite.token, ...PROFILE, email: 'a@exemplo.com' }),
      post('/public/invite/accept', { token: invite.token, ...PROFILE, email: 'b@exemplo.com' }),
    ])
    const statuses = [a.status, b.status].sort()
    assert.deepEqual(statuses, [201, 404])
    const users = await admin.auth.listUsers(1000)
    assert.equal(users.users.length, 1)
    assert.equal((await admin.db.collection('households').get()).size, 1)
  })

  test('expirado, cancelado, usado, desligado e inexistente voltam com a mesma resposta', async () => {
    const expired = await createGroupInvite()
    const canceled = await createGroupInvite()
    const used = await createGroupInvite()
    const disabledInvite = await createGroupInvite()
    assert.equal((await post('/public/invite/accept', { token: used.token, ...PROFILE })).status, 201)
    assert.equal((await http('DELETE', `/api/invites/${canceled.id}`, 'tok-dono')).status, 200)

    const bodies = []
    const check = async (token, status = 404) => {
      const peek = await post('/public/invite/peek', { token })
      const acc = await post('/public/invite/accept', { token, ...PROFILE, email: 'x@exemplo.com' })
      assert.equal(peek.status, status)
      assert.equal(acc.status, status)
      bodies.push(JSON.stringify([peek.body, acc.body]))
    }
    await check(canceled.token)
    await check(used.token)
    await check('A'.repeat(43)) // inexistente
    await check('curto') // formato invalido
    // Desligado: o servico desligado responde igual.
    const off = await startServer(buildService({ INVITES_ENABLED: 'false' }))
    try {
      const res = await fetch(off.base + '/public/invite/accept', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: disabledInvite.token, ...PROFILE, email: 'y@exemplo.com' }),
      })
      assert.equal(res.status, 404)
      assert.deepEqual(await res.json(), { error: 'Convite invalido' })
      const peek = await fetch(off.base + '/public/invite/peek', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: disabledInvite.token }),
      })
      assert.equal(peek.status, 404)
    } finally {
      off.srv.close()
    }
    // Expirado: 7 dias depois.
    clock = T0.getTime() + 7 * DAY + 1
    await check(expired.token)
    assert.equal(new Set(bodies).size, 1)
    assert.equal(bodies[0], JSON.stringify([{ error: 'Convite invalido' }, { error: 'Convite invalido' }]))
    assert.equal((await admin.auth.listUsers(1000)).users.length, 1)
  })

  test('peek so devolve o tipo quando o convite esta pendente e valido', async () => {
    const invite = await createGroupInvite()
    const ok = await post('/public/invite/peek', { token: invite.token })
    assert.equal(ok.status, 200)
    assert.deepEqual(ok.body, { ok: true, kind: 'grupo' })
    clock = T0.getTime() + 7 * DAY - 1
    assert.equal((await post('/public/invite/peek', { token: invite.token })).status, 200)
    clock = T0.getTime() + 7 * DAY
    assert.equal((await post('/public/invite/peek', { token: invite.token })).status, 404)
  })

  test('lista sem token, cancelamento por outro grupo nao age e cancelar e idempotente', async () => {
    const a = await createGroupInvite()
    const b = await createGroupInvite()
    const listed = await http('GET', '/api/invites', 'tok-dono')
    assert.equal(listed.status, 200)
    assert.equal(listed.body.enabled, true)
    assert.equal(listed.body.canInviteGroup, true)
    assert.deepEqual(listed.body.invites.map((i) => i.id).sort(), [a.id, b.id].sort())
    assert.ok(!JSON.stringify(listed.body).includes(a.token))
    assert.ok(listed.body.invites.every((i) => !('token' in i)))

    // Outro grupo nao cancela nem enxerga.
    const other = await http('DELETE', `/api/invites/${a.id}`, 'tok-outro')
    assert.equal(other.status, 404)
    assert.equal((await admin.db.collection('invites').doc(a.id).get()).data().status, 'pendente')
    assert.deepEqual((await http('GET', '/api/invites', 'tok-outro')).body.invites, [])

    assert.equal((await http('DELETE', `/api/invites/${a.id}`, 'tok-dono')).status, 200)
    assert.equal((await http('DELETE', `/api/invites/${a.id}`, 'tok-dono')).status, 200)
    assert.equal((await admin.db.collection('invites').doc(a.id).get()).data().status, 'cancelado')
    assert.equal((await http('DELETE', '/api/invites/nao-e-hash', 'tok-dono')).status, 404)
    const after = await http('GET', '/api/invites', 'tok-dono')
    assert.deepEqual(after.body.invites.map((i) => i.id), [b.id])

    // Expirado some da lista.
    clock = T0.getTime() + 8 * DAY
    assert.deepEqual((await http('GET', '/api/invites', 'tok-dono')).body.invites, [])
  })

  test('retomada: falha parcial deixa consumindo e a repeticao depois de 2 minutos conclui com o mesmo uid', async () => {
    let failOnce = true
    const flaky = {
      getUser: (uid) => admin.auth.getUser(uid),
      createUser: (props) => admin.auth.createUser(props),
      setCustomUserClaims: async (uid, claims) => {
        if (failOnce) {
          failOnce = false
          const err = new Error('detalhe interno do SDK com amigo@exemplo.com')
          err.code = 'auth/internal-error'
          throw err
        }
        return admin.auth.setCustomUserClaims(uid, claims)
      },
    }
    const svc = createInviteService({
      db: admin.db,
      auth: flaky,
      now,
      env: { OWNER_HID, INVITES_ENABLED: 'true', MAX_HOUSEHOLDS: '4' },
    })
    const started = await startServer(svc)
    const prev = base
    base = started.base
    try {
      const invite = await createGroupInvite()
      const first = await post('/public/invite/accept', { token: invite.token, ...PROFILE })
      assert.equal(first.status, 500)
      assert.deepEqual(first.body, { error: 'Erro interno' })
      const stored = (await admin.db.collection('invites').doc(invite.id).get()).data()
      assert.equal(stored.status, 'consumindo')
      assert.match(stored.hid, /^grp_/)

      // Dentro de 2 minutos o convite ainda esta reservado.
      clock += 60_000
      assert.equal((await post('/public/invite/accept', { token: invite.token, ...PROFILE })).status, 404)

      // Depois de 2 minutos retoma; a senha da conta ja criada nao muda.
      clock += 2 * 60_000
      const second = await post('/public/invite/accept', {
        token: invite.token,
        ...PROFILE,
        senha: 'outra-senha-xyz',
      })
      assert.equal(second.status, 201)
      const claims = (await login(PROFILE.email, PROFILE.senha)).claims
      assert.equal(claims.user_id, 'inv_' + invite.id.slice(0, 28))
      assert.equal(claims.hid, stored.hid)
      await assert.rejects(login(PROFILE.email, 'outra-senha-xyz'))
      assert.equal((await admin.auth.listUsers(1000)).users.length, 1)
      assert.equal((await admin.db.collection('households').doc(stored.hid).get()).exists, true)
      assert.equal((await admin.db.collection('invites').doc(invite.id).get()).data().status, 'usado')
    } finally {
      base = prev
      started.srv.close()
    }
  })

  test('e-mail ja cadastrado devolve o convite a pendente e permite tentar de novo', async () => {
    await admin.auth.createUser({ uid: 'existente', email: 'amigo@exemplo.com', password: 'qualquer-senha-1' })
    const invite = await createGroupInvite()
    const res = await post('/public/invite/accept', { token: invite.token, ...PROFILE })
    assert.equal(res.status, 409)
    assert.deepEqual(res.body, { error: 'E-mail ja cadastrado' })
    assert.equal((await admin.db.collection('invites').doc(invite.id).get()).data().status, 'pendente')
    assert.equal((await admin.db.collection('households').get()).size, 0)

    const ok = await post('/public/invite/accept', { token: invite.token, ...PROFILE, email: 'novo@exemplo.com' })
    assert.equal(ok.status, 201)
    // A conta que ja existia nao mudou.
    assert.equal((await admin.auth.getUser('existente')).customClaims, undefined)
  })

  test('teto de grupos: o grupo do dono conta como um, ao criar e ao aceitar', async () => {
    const hhDoc = (id) => admin.db.collection('households').doc(id).set({ ownerId: id, mode: 'sozinho' })
    // MAX 3: com 1 grupo extra (total 2) ainda cria.
    service = buildService({ MAX_HOUSEHOLDS: '3' })
    server.close()
    const started = await startServer(service)
    server = started.srv
    base = started.base
    await hhDoc('grp_existente_1')
    const invite = await createGroupInvite()
    assert.equal((await http('GET', '/api/invites', 'tok-dono')).body.canInviteGroup, true)

    // Um segundo grupo extra fecha o teto (dono + 2 = 3).
    await hhDoc('grp_existente_2')
    const full = await post('/api/invites', { kind: 'grupo' }, 'tok-dono')
    assert.equal(full.status, 409)
    assert.equal((await http('GET', '/api/invites', 'tok-dono')).body.canInviteGroup, false)

    // O aceite tambem recusa e o convite continua pendente.
    const acc = await post('/public/invite/accept', { token: invite.token, ...PROFILE })
    assert.equal(acc.status, 409)
    assert.equal((await admin.db.collection('invites').doc(invite.id).get()).data().status, 'pendente')
    assert.equal((await admin.auth.listUsers(1000)).users.length, 0)
  })

  test('convites desligados: criar da 503 e a listagem diz que esta desligado', async () => {
    const off = await startServer(buildService({ INVITES_ENABLED: undefined }))
    try {
      const headers = { authorization: 'Bearer tok-dono', 'content-type': 'application/json' }
      const created = await fetch(off.base + '/api/invites', {
        method: 'POST',
        headers,
        body: JSON.stringify({ kind: 'grupo' }),
      })
      assert.equal(created.status, 503)
      assert.deepEqual(await created.json(), { error: 'Convites desligados' })
      const listed = await fetch(off.base + '/api/invites', { headers })
      assert.deepEqual(await listed.json(), { enabled: false })
      assert.equal((await admin.db.collection('invites').get()).size, 0)
    } finally {
      off.srv.close()
    }
  })

  // Cria um grupo pelo convite do dono e registra o token de quem o criou para chamar a API.
  async function makeGroup(modo, email = 'amigo@exemplo.com') {
    const invite = await createGroupInvite()
    const res = await post('/public/invite/accept', { token: invite.token, ...PROFILE, modo, email })
    assert.equal(res.status, 201)
    const claims = (await login(email, PROFILE.senha)).claims
    const key = `tok-${claims.user_id}`
    TOKENS[key] = { uid: claims.user_id, hid: claims.hid, person: claims.person }
    return { hid: claims.hid, uid: claims.user_id, key }
  }

  const PARTNER = { nome: 'Parceira', genero: 'f', email: 'parceira@exemplo.com', senha: 'senha-dela-9999' }

  test('casal: o criador gera o link do par e o par entra como ela no mesmo grupo com a propria senha', async () => {
    const group = await makeGroup('casal')
    const listedBefore = await http('GET', '/api/invites', group.key)
    assert.equal(listedBefore.body.canInvitePartner, true)
    assert.equal(listedBefore.body.canInviteGroup, false)

    const created = await post('/api/invites', { kind: 'parceiro' }, group.key)
    assert.equal(created.status, 201)
    assert.equal(created.body.kind, 'parceiro')
    assert.match(created.body.token, /^[A-Za-z0-9_-]{43}$/)
    const stored = (await admin.db.collection('invites').doc(created.body.id).get()).data()
    assert.equal(stored.hid, group.hid)
    assert.equal(stored.person, 'ela')
    assert.equal(stored.createdByHid, group.hid)

    const peek = await post('/public/invite/peek', { token: created.body.token })
    assert.deepEqual(peek.body, { ok: true, kind: 'parceiro' })

    // O modo enviado e ignorado: o do convite de par vem do grupo.
    const accepted = await post('/public/invite/accept', { token: created.body.token, ...PARTNER, modo: 'sozinho' })
    assert.equal(accepted.status, 201)

    const claims = (await login(PARTNER.email, PARTNER.senha)).claims
    assert.equal(claims.hid, group.hid)
    assert.equal(claims.person, 'ela')
    assert.equal(claims.user_id, 'inv_' + created.body.id.slice(0, 28))
    // Os dois logins seguem separados e cada um com a propria senha.
    const creatorClaims = (await login('amigo@exemplo.com', PROFILE.senha)).claims
    assert.equal(creatorClaims.hid, group.hid)
    assert.equal(creatorClaims.person, 'ele')
    await assert.rejects(login(PARTNER.email, PROFILE.senha))

    const hh = (await admin.db.collection('households').doc(group.hid).get()).data()
    assert.equal(hh.mode, 'casal')
    assert.equal(hh.members.ele.name, 'Amigo')
    assert.deepEqual(hh.members.ela, { name: 'Parceira', gender: 'f', uid: claims.user_id })
    assert.equal((await admin.db.collection('households').get()).size, 1)
    const st = (await admin.db.collection('settings').doc(group.hid).get()).data()
    assert.equal(st.tabNames.area1, 'Amigo')
    assert.equal(st.tabNames.area2, 'Parceira')
    assert.equal(st.vintemTone, 'suave')
    assert.equal((await admin.db.collection('invites').doc(created.body.id).get()).data().status, 'usado')

    // Lugar ocupado: nao ha mais convite de par.
    const after = await http('GET', '/api/invites', group.key)
    assert.equal(after.body.canInvitePartner, false)
    assert.equal((await post('/api/invites', { kind: 'parceiro' }, group.key)).status, 403)
  })

  test('o nome do par so entra na aba se ela ainda tem o rotulo de par pendente', async () => {
    const group = await makeGroup('casal')
    await admin.db.collection('settings').doc(group.hid).update({ 'tabNames.area2': 'Meu Bem' })
    const created = await post('/api/invites', { kind: 'parceiro' }, group.key)
    assert.equal((await post('/public/invite/accept', { token: created.body.token, ...PARTNER })).status, 201)
    const st = (await admin.db.collection('settings').doc(group.hid).get()).data()
    assert.equal(st.tabNames.area2, 'Meu Bem')
    const hh = (await admin.db.collection('households').doc(group.hid).get()).data()
    assert.equal(hh.members.ela.name, 'Parceira')
  })

  test('so quem criou a conta, no modo casal e com o lugar vazio, gera o link do par', async () => {
    const solo = await makeGroup('sozinho', 'solo@exemplo.com')
    assert.equal((await post('/api/invites', { kind: 'parceiro' }, solo.key)).status, 403)
    assert.equal((await http('GET', '/api/invites', solo.key)).body.canInvitePartner, false)

    const couple = await makeGroup('casal', 'casal@exemplo.com')
    // Outra pessoa do mesmo grupo (nao criou a conta) recebe 403.
    TOKENS['tok-intruso'] = { uid: 'u-intruso', hid: couple.hid, person: 'ela' }
    assert.equal((await post('/api/invites', { kind: 'parceiro' }, 'tok-intruso')).status, 403)
    assert.equal((await http('GET', '/api/invites', 'tok-intruso')).body.canInvitePartner, false)
    // Grupo de outro dono e o casal legado do dono (sem perfil) tambem.
    assert.equal((await post('/api/invites', { kind: 'parceiro' }, 'tok-outro')).status, 403)
    assert.equal((await post('/api/invites', { kind: 'parceiro' }, 'tok-dono')).status, 403)
    assert.equal((await http('GET', '/api/invites', 'tok-dono')).body.canInvitePartner, false)
    // Lugar do par ja ocupado por outra via.
    await admin.db.collection('households').doc(couple.hid).update({
      'members.ela': { name: 'Ocupado', gender: 'x', uid: 'u-ocupado' },
    })
    assert.equal((await post('/api/invites', { kind: 'parceiro' }, couple.key)).status, 403)
    assert.equal((await admin.db.collection('invites').where('kind', '==', 'parceiro').get()).size, 0)
  })

  test('nunca ha mais de um convite de par pendente por grupo, nem com pedidos simultaneos', async () => {
    const group = await makeGroup('casal')
    const [a, b] = await Promise.all([
      post('/api/invites', { kind: 'parceiro' }, group.key),
      post('/api/invites', { kind: 'parceiro' }, group.key),
    ])
    assert.deepEqual([a.status, b.status].sort(), [201, 409])
    const open = await admin.db.collection('invites').where('kind', '==', 'parceiro').get()
    assert.equal(open.size, 1)
    const again = await post('/api/invites', { kind: 'parceiro' }, group.key)
    assert.equal(again.status, 409)
    assert.deepEqual(again.body, { error: 'Ja existe um convite pendente para o par' })
    assert.equal((await http('GET', '/api/invites', group.key)).body.canInvitePartner, false)

    // Cancelar libera um novo; expirar tambem.
    const id = open.docs[0].id
    assert.equal((await http('DELETE', `/api/invites/${id}`, group.key)).status, 200)
    assert.equal((await http('GET', '/api/invites', group.key)).body.canInvitePartner, true)
    const second = await post('/api/invites', { kind: 'parceiro' }, group.key)
    assert.equal(second.status, 201)
    clock += 8 * DAY
    assert.equal((await post('/api/invites', { kind: 'parceiro' }, group.key)).status, 201)
  })

  test('dois aceites simultaneos do link do par criam uma conta so', async () => {
    const group = await makeGroup('casal')
    const created = await post('/api/invites', { kind: 'parceiro' }, group.key)
    const [a, b] = await Promise.all([
      post('/public/invite/accept', { token: created.body.token, ...PARTNER, email: 'p1@exemplo.com' }),
      post('/public/invite/accept', { token: created.body.token, ...PARTNER, email: 'p2@exemplo.com' }),
    ])
    assert.deepEqual([a.status, b.status].sort(), [201, 404])
    // Criador mais um par.
    assert.equal((await admin.auth.listUsers(1000)).users.length, 2)
  })

  test('o link do par nao vale se o lugar foi ocupado antes do aceite', async () => {
    const group = await makeGroup('casal')
    const created = await post('/api/invites', { kind: 'parceiro' }, group.key)
    await admin.db.collection('households').doc(group.hid).update({
      'members.ela': { name: 'Ocupado', gender: 'x', uid: 'u-ocupado' },
    })
    const res = await post('/public/invite/accept', { token: created.body.token, ...PARTNER })
    assert.equal(res.status, 404)
    assert.deepEqual(res.body, { error: 'Convite invalido' })
    assert.equal((await admin.db.collection('invites').doc(created.body.id).get()).data().status, 'pendente')
    assert.equal((await admin.auth.listUsers(1000)).users.length, 1)
  })
})
