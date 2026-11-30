import { Router } from 'express'
import { FieldValue } from 'firebase-admin/firestore'

// Exclusao de conta (D-10). Sem volta: apaga dados do Firestore e a conta do Firebase Auth.
// O Admin SDK ignora as regras, entao TODO o escopo mora aqui: cada consulta de exclusao comeca por
// ownerId igual ao hid do token (scopedQuery) e, quando o par fica, tambem por person. Nunca se usa
// recursiveDelete nem se apaga colecao inteira. A politica por cenario e a do 08-11-DECISION.md
// (resposta do dono: o compartilhado fica com quem permanece; o ultimo membro apaga tudo; a conta do
// dono nunca sai pela interface). Mensagens de erro sem acento; o log leva so codigos.

const BATCH = 400
const MAX_ROUNDS = 500
const REAUTH_MAX_AGE_S = 5 * 60
const SWEEP_DELAY_MS = 65 * 60_000
const RESUME_EVERY_MS = 10 * 60_000
const MAX_PLUGGY_ATTEMPTS = 3
const PEOPLE = ['ele', 'ela']
const HID_RE = /^[A-Za-z0-9_-]{8,64}$/
export const CONFIRM_TEXT = 'APAGAR'

export const SCENARIO = Object.freeze({ LAST: 'ultimo', PAIR_STAYS: 'par-continua', BLOCKED: 'bloqueado' })

// Escopos da tabela:
//  pessoa    ownerId + person; o par que sai perde so as dela, o ultimo membro perde todas do grupo
//  derivada  ownerId + vinculo com um pai (parent/link); apagada ANTES do pai, a partir dos ids dele
//  grupo     so ownerId (sem pessoa); fica com quem permanece, sai com o ultimo membro
//  doc-grupo documento com id igual ao hid
//  convites  invites (por hid do grupo e por quem criou)
//  controle  accountDeletions, so do servidor
export const ACCOUNT_COLLECTIONS = Object.freeze([
  { name: 'transactions', scope: 'pessoa' },
  { name: 'fixedExpenses', scope: 'pessoa' },
  { name: 'fixedExpensePayments', scope: 'derivada', parent: 'fixedExpenses', link: 'fixedExpenseId' },
  { name: 'goals', scope: 'pessoa' },
  { name: 'goalContributions', scope: 'derivada', parent: 'goals', link: 'goalId' },
  { name: 'events', scope: 'pessoa' },
  { name: 'eventCategories', scope: 'grupo' },
  { name: 'notes', scope: 'pessoa' },
  { name: 'savings', scope: 'grupo' },
  { name: 'settings', scope: 'doc-grupo' },
  { name: 'limitAlerts', scope: 'pessoa' },
  { name: 'vintemInsights', scope: 'pessoa' },
  { name: 'cardSettings', scope: 'derivada', parent: 'cards', link: 'id' },
  { name: 'cards', scope: 'pessoa' },
  { name: 'bankConnections', scope: 'pessoa' },
  { name: 'bankImports', scope: 'pessoa' },
  { name: 'pushRegistrations', scope: 'pessoa' },
  { name: 'pushPrefs', scope: 'pessoa' },
  { name: 'pushEvents', scope: 'pessoa' },
  { name: 'aiUsage', scope: 'pessoa' },
  { name: 'aiCache', scope: 'pessoa' },
  { name: 'oincState', scope: 'pessoa' },
  { name: 'households', scope: 'doc-grupo' },
  { name: 'householdSecrets', scope: 'doc-grupo' },
  { name: 'invites', scope: 'convites' },
  { name: 'accountDeletions', scope: 'controle' },
])

// Passos de dados feitos por etapas proprias (push antes, banco no meio): fora do passo geral.
const OWN_STEPS = ['pushRegistrations', 'bankConnections']
const COL = Object.freeze(Object.fromEntries(ACCOUNT_COLLECTIONS.map((c) => [c.name, c.name])))

// Erro de passo com codigo fixo; o job fica em "running" e a retomada tenta de novo.
export class StepError extends Error {
  constructor(code) {
    super(code)
    this.name = 'StepError'
    this.code = code
  }
}

const ms = (v) => (typeof v?.toMillis === 'function' ? v.toMillis() : v instanceof Date ? v.getTime() : Number(v))
const codeOf = (err) => String(err?.code ?? err?.response?.statusCode ?? 'erro')
const isNotFound = (err) => err?.code === 5 || err?.code === 'not-found' || err?.code === 'auth/user-not-found'
const isGoneOnPluggy = (err) => Number(err?.response?.statusCode ?? err?.status ?? err?.code) === 404

// createAccountService({ db, auth, pluggyFor, forgetPluggy, runExclusive, now, ownerHid }) ->
//   { scenarioFor, request, kick, kickSweep, resumePending, whenIdle }
export function createAccountService({
  db,
  auth,
  pluggyFor,
  forgetPluggy,
  runExclusive,
  now = () => new Date(),
  ownerHid,
}) {
  if (typeof ownerHid !== 'string' || ownerHid.length === 0) throw new Error('ownerHid obrigatorio')
  if (typeof runExclusive !== 'function') throw new Error('runExclusive obrigatorio')
  if (typeof forgetPluggy !== 'function') throw new Error('forgetPluggy obrigatorio')
  const inflight = new Map()
  const ctrlRef = (uid) => db.collection(COL.accountDeletions).doc(uid)

  // Alvo valido da exclusao: nunca o dono, sempre um hid bem formado.
  const targetOk = (hid, person) =>
    typeof hid === 'string' && HID_RE.test(hid) && hid !== ownerHid && PEOPLE.includes(person)

  // Unica porta de consulta de exclusao: ownerId do grupo sempre, mais igualdades extras (person).
  function scopedQuery(name, hid, extra = {}) {
    if (!targetOk(hid, 'ele')) throw new StepError('hid-invalid')
    let q = db.collection(name).where('ownerId', '==', hid)
    for (const [field, value] of Object.entries(extra)) q = q.where(field, '==', value)
    return q
  }

  async function deleteDocs(name, ids) {
    for (let i = 0; i < ids.length; i += BATCH) {
      const batch = db.batch()
      for (const id of ids.slice(i, i + BATCH)) batch.delete(db.collection(name).doc(id))
      await batch.commit()
    }
  }

  // Apaga em lotes de ate 400 o que a consulta devolve, conferindo o dono de cada documento.
  async function wipeQuery(name, build, owns) {
    let total = 0
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const snap = await build().limit(BATCH).get()
      if (snap.empty) return total
      const own = snap.docs.filter((d) => owns(d.data() ?? {}))
      if (own.length === 0) throw new StepError('scope-mismatch')
      await deleteDocs(name, own.map((d) => d.id))
      total += own.length
      if (snap.docs.length < BATCH && own.length === snap.docs.length) return total
    }
    throw new StepError('rounds-exceeded')
  }

  // Documento com id igual ao hid: so apaga se o ownerId dele e o hid.
  async function deleteOwnedDoc(name, hid) {
    const snap = await db.collection(name).doc(hid).get()
    if (snap.exists && snap.data()?.ownerId === hid) await db.collection(name).doc(hid).delete()
  }

  // Credenciais do banco: apaga o segredo e descarta o cliente em memoria, mesmo se a exclusao
  // falhar (ela pode ter valido no servidor) ou se o documento ja tiver saido numa tentativa anterior.
  async function deleteSecrets(hid) {
    try {
      await deleteOwnedDoc(COL.householdSecrets, hid)
    } finally {
      forgetPluggy(hid)
    }
  }

  // Perfil bruto (com uid dos membros); o normalizado do shared nao expoe o uid.
  async function readProfile(hid) {
    const snap = await db.collection(COL.households).doc(hid).get()
    const raw = snap.exists ? snap.data() : null
    return raw && typeof raw === 'object' && raw.ownerId === hid ? raw : null
  }

  const memberUid = (profile, person) => {
    const uid = profile?.members?.[person]?.uid
    return typeof uid === 'string' && uid.length > 0 ? uid : null
  }

  // Cenario pelo perfil: o corpo do pedido nunca decide.
  async function scenarioFor({ uid, hid, person }) {
    if (!targetOk(hid, person) || typeof uid !== 'string' || !uid) return { scenario: SCENARIO.BLOCKED }
    const profile = await readProfile(hid)
    if (!profile || memberUid(profile, person) !== uid) return { scenario: SCENARIO.BLOCKED }
    const other = PEOPLE.find((p) => p !== person)
    return { scenario: memberUid(profile, other) ? SCENARIO.PAIR_STAYS : SCENARIO.LAST }
  }

  // ---- passos do job (todos idempotentes) ----

  async function revokeTokens(uid) {
    try {
      await auth.revokeRefreshTokens(uid)
    } catch (err) {
      if (!isNotFound(err)) throw err
    }
  }

  const personExtra = (ctx) => (ctx.scenario === SCENARIO.PAIR_STAYS ? { person: ctx.person } : {})
  const ownsFn = (ctx) => (d) =>
    d.ownerId === ctx.hid && (ctx.scenario !== SCENARIO.PAIR_STAYS || d.person === ctx.person)

  async function wipePush(ctx) {
    await wipeQuery(
      COL.pushRegistrations,
      () => scopedQuery(COL.pushRegistrations, ctx.hid, personExtra(ctx)),
      ownsFn(ctx)
    )
  }

  // Remove os itens na Pluggy com o cliente do grupo e depois as conexoes. Falha da Pluggy (que nao
  // seja item ja removido) mantem a conexao e deixa o job em "running" para nova tentativa; depois de
  // MAX_PLUGGY_ATTEMPTS tentativas segue assim mesmo (melhor esforco), sempre na varredura (final).
  async function wipeBank(ctx, { attempts, final }) {
    const snap = await scopedQuery(COL.bankConnections, ctx.hid, personExtra(ctx)).get()
    const owns = ownsFn(ctx)
    const own = snap.docs.filter((d) => owns(d.data() ?? {}))
    if (own.length === 0) return
    let client = null
    try {
      client = (await pluggyFor(ctx.hid)) ?? null
    } catch {
      client = null
    }
    const giveUp = final || attempts >= MAX_PLUGGY_ATTEMPTS - 1
    let failed = 0
    for (const doc of own) {
      if (client) {
        try {
          await client.deleteItem(doc.id)
        } catch (err) {
          if (!isGoneOnPluggy(err)) {
            console.warn('[account] item nao removido na Pluggy:', codeOf(err))
            if (!giveUp) {
              failed++
              continue
            }
          }
        }
      }
      await deleteDocs(COL.bankConnections, [doc.id])
    }
    if (failed > 0) throw new StepError('pluggy-delete-failed')
  }

  async function wipeData(ctx) {
    const personal = ctx.scenario === SCENARIO.PAIR_STAYS
    const owns = ownsFn(ctx)
    // 1. derivadas primeiro: com o pai ainda no banco, os ids dele continuam conhecidos na retomada
    for (const col of ACCOUNT_COLLECTIONS.filter((c) => c.scope === 'derivada')) {
      if (!personal) {
        await wipeQuery(col.name, () => scopedQuery(col.name, ctx.hid), (d) => d.ownerId === ctx.hid)
        continue
      }
      const parents = await scopedQuery(col.parent, ctx.hid, { person: ctx.person }).get()
      for (const parent of parents.docs.filter((d) => owns(d.data() ?? {}))) {
        if (col.link === 'id') {
          // configuracao do cartao: o id do documento e o id do cartao
          const snap = await db.collection(col.name).doc(parent.id).get()
          if (snap.exists && snap.data()?.ownerId === ctx.hid) await deleteDocs(col.name, [parent.id])
        } else {
          await wipeQuery(
            col.name,
            () => scopedQuery(col.name, ctx.hid, { [col.link]: parent.id }),
            (d) => d.ownerId === ctx.hid && d[col.link] === parent.id
          )
        }
      }
    }
    // 2. dados da pessoa (e, no ultimo membro, tambem os do grupo)
    for (const col of ACCOUNT_COLLECTIONS) {
      if (OWN_STEPS.includes(col.name)) continue
      if (col.scope === 'pessoa' || (col.scope === 'grupo' && !personal)) {
        await wipeQuery(
          col.name,
          () => scopedQuery(col.name, ctx.hid, col.scope === 'pessoa' ? personExtra(ctx) : {}),
          col.scope === 'pessoa' ? owns : (d) => d.ownerId === ctx.hid
        )
      }
    }
  }

  // Cancela os convites pendentes criados por esta conta (so os do proprio grupo).
  async function cancelOwnInvites(ctx) {
    const snap = await db.collection(COL.invites).where('createdByUid', '==', ctx.uid).get()
    for (const doc of snap.docs) {
      const d = doc.data() ?? {}
      if (d.createdByHid === ctx.hid && d.status === 'pendente') {
        await db.collection(COL.invites).doc(doc.id).update({ status: 'cancelado', canceledAt: now() })
      }
    }
  }

  async function wipeProfile(ctx) {
    if (ctx.scenario === SCENARIO.LAST) {
      await deleteSecrets(ctx.hid)
      await deleteOwnedDoc(COL.settings, ctx.hid)
      // convites do grupo: o campo hid (convite de grupo ganha o hid ao ser usado; o de par nasce com ele)
      await wipeQuery(
        COL.invites,
        () => db.collection(COL.invites).where('hid', '==', ctx.hid),
        (d) => d.hid === ctx.hid
      )
      await deleteOwnedDoc(COL.households, ctx.hid)
      return
    }
    // o par fica: o resto do grupo continua; sai so o que e desta pessoa
    try {
      await db
        .collection(COL.settings)
        .doc(ctx.hid)
        .update({ [`personConfig.${ctx.person}`]: FieldValue.delete() })
    } catch (err) {
      if (!isNotFound(err)) throw err
    }
    const profile = await readProfile(ctx.hid)
    if (profile && memberUid(profile, ctx.person) === ctx.uid) {
      await db.collection(COL.households).doc(ctx.hid).update({ [`members.${ctx.person}`]: null })
    }
    await cancelOwnInvites(ctx)
    // credenciais do banco ficam so se o par ainda tem conexao
    const left = await scopedQuery(COL.bankConnections, ctx.hid).limit(1).get()
    if (left.empty) await deleteSecrets(ctx.hid)
  }

  async function deleteAuth(uid) {
    try {
      await auth.deleteUser(uid)
    } catch (err) {
      if (!isNotFound(err)) throw err
    }
  }

  // O cenario e conferido de novo na hora de rodar, pelo perfil:
  //  - ganhou um par depois do pedido: nunca apaga o compartilhado (desce para "par continua");
  //  - o par saiu enquanto o pedido esperava (os dois pediram juntos): virou o ultimo membro.
  // Sem perfil nao ha como afirmar nada novo: vale o cenario gravado.
  function currentScenario(rec, profile) {
    if (!profile) return rec.scenario
    const other = PEOPLE.find((p) => p !== rec.person)
    return memberUid(profile, other) ? SCENARIO.PAIR_STAYS : SCENARIO.LAST
  }

  // O lugar desta conta ja e de outra pessoa: os dados com esta "person" nao sao mais dela.
  function slotTaken(uid, person, profile) {
    const holder = memberUid(profile, person)
    return holder !== null && holder !== uid
  }

  async function execute(uid) {
    const snap = await ctrlRef(uid).get()
    if (!snap.exists || snap.data()?.status !== 'running') return
    const rec = snap.data()
    if (!targetOk(rec.hid, rec.person) || ![SCENARIO.LAST, SCENARIO.PAIR_STAYS].includes(rec.scenario)) {
      await ctrlRef(uid).set({ status: 'blocked', updatedAt: now() }, { merge: true })
      return
    }
    const attempts = Number(rec.pluggyAttempts ?? 0)
    try {
      const profile = await readProfile(rec.hid)
      await revokeTokens(uid)
      if (!slotTaken(uid, rec.person, profile)) {
        const scenario = currentScenario(rec, profile)
        if (scenario !== rec.scenario) await ctrlRef(uid).set({ scenario }, { merge: true })
        const ctx = { uid, hid: rec.hid, person: rec.person, scenario }
        await wipePush(ctx)
        await wipeBank(ctx, { attempts, final: false })
        await wipeData(ctx)
        await wipeProfile(ctx)
      }
      // a conta de Auth sai por ultimo: se algo falhar antes, a pessoa ainda pode tentar de novo
      await deleteAuth(uid)
      await ctrlRef(uid).set(
        {
          status: 'sweep-pending',
          sweepAfter: new Date(now().getTime() + SWEEP_DELAY_MS),
          lastError: null,
          updatedAt: now(),
        },
        { merge: true }
      )
    } catch (err) {
      const code = codeOf(err)
      console.error('[account] exclusao pendente:', code)
      const patch = { lastError: code, updatedAt: now() }
      if (code === 'pluggy-delete-failed') patch.pluggyAttempts = attempts + 1
      try {
        await ctrlRef(uid).set(patch, { merge: true })
      } catch {
        // sem como gravar o estado: a retomada tenta de novo
      }
    }
  }

  // Segunda varredura (o ID token antigo vale ate 1 hora): repete a limpeza de dados e apaga o controle.
  async function executeSweep(uid) {
    const snap = await ctrlRef(uid).get()
    if (!snap.exists || snap.data()?.status !== 'sweep-pending') return
    const rec = snap.data()
    if (now().getTime() < ms(rec.sweepAfter)) return
    if (!targetOk(rec.hid, rec.person)) return
    try {
      const ctx = { uid, hid: rec.hid, person: rec.person, scenario: rec.scenario }
      let repeat = true
      if (ctx.scenario === SCENARIO.PAIR_STAYS) {
        // o lugar foi ocupado por outra pessoa depois da saida: os dados novos nao sao desta conta
        const profile = await readProfile(ctx.hid)
        repeat = memberUid(profile, ctx.person) === null
      }
      if (repeat) {
        await wipePush(ctx)
        await wipeBank(ctx, { attempts: 0, final: true })
        await wipeData(ctx)
        if (ctx.scenario === SCENARIO.LAST) await wipeProfile(ctx)
      }
      await deleteAuth(uid)
      await ctrlRef(uid).delete()
    } catch (err) {
      console.error('[account] varredura pendente:', codeOf(err))
    }
  }

  function track(key, fn) {
    if (inflight.has(key)) return inflight.get(key)
    const p = runExclusive(fn)
      .catch((err) => console.error('[account] job:', codeOf(err)))
      .finally(() => inflight.delete(key))
    inflight.set(key, p)
    return p
  }

  const kick = (uid) => track(`run:${uid}`, () => execute(uid))
  const kickSweep = (uid) => track(`sweep:${uid}`, () => executeSweep(uid))

  // Grava (ou reaproveita) o controle do pedido. Pedido repetido nao duplica.
  async function request({ uid, hid, person, scenario }) {
    try {
      await ctrlRef(uid).create({ hid, person, scenario, status: 'running', startedAt: now(), pluggyAttempts: 0 })
    } catch (err) {
      if (err?.code !== 6 && err?.code !== 'already-exists') throw err
    }
  }

  async function resumePending() {
    const snap = await db.collection(COL.accountDeletions).get()
    const t = now().getTime()
    for (const doc of snap.docs) {
      const rec = doc.data() ?? {}
      if (rec.status === 'running') await kick(doc.id)
      else if (rec.status === 'sweep-pending' && ms(rec.sweepAfter) <= t) await kickSweep(doc.id)
    }
  }

  async function whenIdle() {
    while (inflight.size > 0) await Promise.allSettled([...inflight.values()])
  }

  return { scenarioFor, request, kick, kickSweep, resumePending, whenIdle, controlOf: (uid) => ctrlRef(uid).get() }
}

// Router montado em /api/account (depois do requireOwner). Grupo, pessoa e uid so de req.owner.
export function createAccountRouter({ service, verifyToken, ownerHid, now = () => new Date() }) {
  const router = Router()

  const handle = (fn) => (req, res) =>
    fn(req, res).catch((err) => {
      console.error(`[account] ${req.method} ${req.path}:`, codeOf(err))
      res.status(500).json({ error: 'Erro interno' })
    })

  // Token conferido de novo com revogacao e login recente (auth_time de ate 5 minutos).
  async function recentLogin(req) {
    const match = /^Bearer (.+)$/.exec(req.get('authorization') ?? '')
    if (!match) return false
    let decoded
    try {
      decoded = await verifyToken(match[1], true)
    } catch {
      return false
    }
    if (!decoded || decoded.uid !== req.owner.uid) return false
    const authTime = req.owner.authTime ?? decoded.auth_time
    if (typeof authTime !== 'number') return false
    const nowS = now().getTime() / 1000
    return nowS - authTime <= REAUTH_MAX_AGE_S && authTime <= nowS + 60
  }

  router.get(
    '/',
    handle(async (req, res) => {
      const { scenario } = await service.scenarioFor(req.owner)
      res.set('Cache-Control', 'no-store')
      res.json({ canDelete: scenario !== SCENARIO.BLOCKED, scenario })
    })
  )

  router.post(
    '/delete',
    handle(async (req, res) => {
      const { uid, hid, person } = req.owner
      if (hid === ownerHid || !targetShape(hid, person)) return res.status(403).json({ error: 'Sem acesso' })
      // pedido repetido: o cenario ja gravado vale (o perfil pode ja ter mudado no meio do job)
      const existing = await service.controlOf(uid)
      let scenario
      if (existing.exists && existing.data()?.hid === hid && existing.data()?.person === person) {
        scenario = existing.data().scenario
      } else {
        scenario = (await service.scenarioFor({ uid, hid, person })).scenario
      }
      if (scenario !== SCENARIO.LAST && scenario !== SCENARIO.PAIR_STAYS) {
        return res.status(403).json({ error: 'Sem acesso' })
      }
      if (req.body?.confirm !== CONFIRM_TEXT) return res.status(400).json({ error: 'Confirmacao invalida' })
      if (!(await recentLogin(req))) return res.status(401).json({ error: 'Reautenticacao necessaria' })
      await service.request({ uid, hid, person, scenario })
      // responde antes de apagar; o trabalho segue em segundo plano (kick nao espera o job)
      res.status(202).json({ ok: true })
      service.kick(uid)
    })
  )

  return router
}

const targetShape = (hid, person) => typeof hid === 'string' && HID_RE.test(hid) && PEOPLE.includes(person)

// Feature para o index.js: router em /api/account, retomada na subida e a cada 10 minutos.
export function createAccountFeature({ db, auth, verifyToken, pluggyFor, forgetPluggy, runExclusive, now, ownerHid }) {
  const service = createAccountService({ db, auth, pluggyFor, forgetPluggy, runExclusive, now, ownerHid })
  const router = createAccountRouter({ service, verifyToken, ownerHid, now })
  const resumePending = () =>
    service.resumePending().catch((err) => console.error('[account] retomada:', codeOf(err)))
  return {
    mounts: [{ path: '/api/account', router }],
    service,
    resumePending,
    whenIdle: service.whenIdle,
    start() {
      resumePending()
      const timer = setInterval(resumePending, RESUME_EVERY_MS)
      timer.unref?.()
    },
  }
}
