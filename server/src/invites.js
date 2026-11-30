import { createHash, randomBytes } from 'node:crypto'
import { Router } from 'express'
import { PENDING_PARTNER_NAME, householdDefaults, validateProfileInput } from '../../shared/core/household.js'

// Convites de cadastro (D-01 a D-04). O token tem 256 bits, nunca e guardado nem registrado em log:
// o documento invites/{sha256} guarda so o hash. Tudo aqui roda com o Admin SDK (o cliente nao cria
// contas). Mensagens de erro sem acento; nunca devolve a mensagem crua do SDK.

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000
// Um convite "consumindo" ha mais que isso foi abandonado no meio e pode ser retomado.
export const CLAIM_STALE_MS = 2 * 60 * 1000
export const DEFAULT_MAX_HOUSEHOLDS = 4

export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/
export const HASH_RE = /^[0-9a-f]{64}$/
const HID_RE = /^[A-Za-z0-9_-]{8,64}$/
const EMAIL_MAX = 254
const PASSWORD_MIN = 8
const PASSWORD_MAX = 128
const KINDS = ['grupo', 'parceiro']

// Erro com codigo interno e resposta fixa. O router publico e o autenticado so leem status e message.
export class InviteError extends Error {
  constructor(code, status, message) {
    super(message)
    this.code = code
    this.status = status
  }
}

const invalidInvite = () => new InviteError('invite_invalid', 404, 'Convite invalido')
const invalidInput = () => new InviteError('invalid_input', 400, 'Dados invalidos')

export const hashToken = (token) => createHash('sha256').update(token).digest('hex')

// Aceita Timestamp do Firestore, Date ou numero.
const ms = (v) => (typeof v?.toMillis === 'function' ? v.toMillis() : v instanceof Date ? v.getTime() : Number(v))

const emailOk = (email) =>
  typeof email === 'string' &&
  email.length <= EMAIL_MAX &&
  /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/.test(email)

const passwordOk = (senha) =>
  typeof senha === 'string' && senha.length >= PASSWORD_MIN && senha.length <= PASSWORD_MAX

// Convite de par ainda em aberto: pendente ou sendo consumido, dentro da validade.
const isOpenInvite = (d, t) => (d.status === 'pendente' || d.status === 'consumindo') && ms(d.expiresAt) > t

const logCode = (where, err) =>
  console.error(`[invites] ${where}:`, String(err?.code ?? 'erro'))

// createInviteService({ db, auth, now, env, countHouseholds }) -> { enabled, create, list, cancel, peek, accept }.
// env: OWNER_HID, INVITES_ENABLED ('true' liga) e MAX_HOUSEHOLDS (padrao 4).
export function createInviteService({ db, auth, now = () => new Date(), env = process.env, countHouseholds }) {
  const invites = db.collection('invites')
  const maxHouseholds = Number(env.MAX_HOUSEHOLDS) >= 1 ? Math.floor(Number(env.MAX_HOUSEHOLDS)) : DEFAULT_MAX_HOUSEHOLDS
  const enabled = () => env.INVITES_ENABLED === 'true'
  const count =
    countHouseholds ??
    (async () => (await db.collection('households').select().limit(maxHouseholds + 1).get()).size)
  // O grupo do dono (sem documento households) conta como um.
  const groupsFull = async () => (await count()) + 1 >= maxHouseholds

  async function create({ owner, kind }) {
    if (!enabled()) throw new InviteError('disabled', 503, 'Convites desligados')
    if (!KINDS.includes(kind)) throw invalidInput()
    if (kind === 'parceiro') return createPartner(owner)
    // D-02: so o casal do dono gera convite para grupo novo.
    if (!env.OWNER_HID || owner?.hid !== env.OWNER_HID) throw new InviteError('forbidden', 403, 'Sem acesso')
    if (await groupsFull()) throw new InviteError('limit', 409, 'Limite de grupos atingido')

    const token = randomBytes(32).toString('base64url')
    const id = hashToken(token)
    const createdAt = now()
    const expiresAt = new Date(createdAt.getTime() + INVITE_TTL_MS)
    await invites.doc(id).create({
      kind,
      hid: null,
      person: 'ele',
      createdByUid: owner.uid,
      createdByHid: owner.hid,
      createdAt,
      expiresAt,
      status: 'pendente',
    })
    // Unica vez em que o token aparece.
    return { id, kind, token, expiresAt: expiresAt.toISOString() }
  }

  // Convite do par (D-03): so quem criou a conta do grupo, no modo casal, com o lugar do par vazio e
  // sem outro convite de par pendente. A checagem e a gravacao ficam na mesma transacao, em cima do
  // documento do grupo (que guarda o ultimo convite de par), para dois pedidos juntos nao criarem dois.
  async function createPartner(owner) {
    const hhRef = db.collection('households').doc(owner.hid)
    const token = randomBytes(32).toString('base64url')
    const id = hashToken(token)
    const createdAt = now()
    const expiresAt = new Date(createdAt.getTime() + INVITE_TTL_MS)
    await db.runTransaction(async (tx) => {
      const hh = await tx.get(hhRef)
      const h = hh.exists ? hh.data() : null
      if (!h || h.createdByUid !== owner.uid || h.mode !== 'casal' || h.members?.ela) {
        throw new InviteError('forbidden', 403, 'Sem acesso')
      }
      if (typeof h.partnerInviteId === 'string' && HASH_RE.test(h.partnerInviteId)) {
        const prev = await tx.get(invites.doc(h.partnerInviteId))
        if (prev.exists && isOpenInvite(prev.data(), createdAt.getTime())) {
          throw new InviteError('pending', 409, 'Ja existe um convite pendente para o par')
        }
      }
      tx.create(invites.doc(id), {
        kind: 'parceiro',
        hid: owner.hid,
        person: 'ela',
        createdByUid: owner.uid,
        createdByHid: owner.hid,
        createdAt,
        expiresAt,
        status: 'pendente',
      })
      tx.update(hhRef, { partnerInviteId: id })
    })
    return { id, kind: 'parceiro', token, expiresAt: expiresAt.toISOString() }
  }

  // O criador do grupo pode convidar o par agora? (casal, lugar vazio, sem convite de par pendente)
  async function canInvitePartner(owner) {
    const hh = await db.collection('households').doc(owner.hid).get()
    const h = hh.exists ? hh.data() : null
    if (!h || h.createdByUid !== owner.uid || h.mode !== 'casal' || h.members?.ela) return false
    if (typeof h.partnerInviteId !== 'string' || !HASH_RE.test(h.partnerInviteId)) return true
    const prev = await invites.doc(h.partnerInviteId).get()
    return !(prev.exists && isOpenInvite(prev.data(), now().getTime()))
  }

  // Convites pendentes e validos do grupo do dono, sem token. Consulta de igualdade em createdByHid;
  // status e validade filtrados em memoria (sem indice composto).
  async function list(owner) {
    if (!enabled()) return { enabled: false }
    const snap = await invites.where('createdByHid', '==', owner.hid).get()
    const t = now().getTime()
    const open = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((d) => d.status === 'pendente' && ms(d.expiresAt) > t)
      .map((d) => ({
        id: d.id,
        kind: d.kind,
        createdAt: new Date(ms(d.createdAt)).toISOString(),
        expiresAt: new Date(ms(d.expiresAt)).toISOString(),
      }))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    const canInviteGroup = owner.hid === env.OWNER_HID && !(await groupsFull())
    return { enabled: true, canInviteGroup, canInvitePartner: await canInvitePartner(owner), invites: open }
  }

  // Cancela um convite criado pelo mesmo grupo. Idempotente; convite de outro grupo nao existe para quem pede.
  async function cancel(owner, id) {
    if (typeof id !== 'string' || !HASH_RE.test(id)) throw new InviteError('not_found', 404, 'Convite nao encontrado')
    const ref = invites.doc(id)
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists || snap.data().createdByHid !== owner.hid) {
        throw new InviteError('not_found', 404, 'Convite nao encontrado')
      }
      // So um convite pendente vira cancelado; usado, consumindo e cancelado ficam como estao.
      if (snap.data().status === 'pendente') tx.update(ref, { status: 'cancelado', canceledAt: now() })
    })
    return { ok: true }
  }

  // Reserva o convite em transacao: pendente -> consumindo (ou retoma um consumindo abandonado).
  // Devolve os dados do convite ja com o hid do grupo definido.
  async function claim(hash) {
    const ref = invites.doc(hash)
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists) throw invalidInvite()
      const d = snap.data()
      const t = now().getTime()
      if (!(ms(d.expiresAt) > t)) throw invalidInvite()
      if (d.kind === 'parceiro') {
        // Confere de novo que o lugar do par continua vazio (ou e deste mesmo convite, na retomada).
        const hh = await tx.get(db.collection('households').doc(d.hid))
        const ela = hh.exists ? hh.data().members?.ela : null
        if (!hh.exists || (ela && ela.uid !== 'inv_' + hash.slice(0, 28))) throw invalidInvite()
      }
      if (d.status === 'pendente') {
        if (d.kind === 'grupo' && (await groupsFull())) {
          throw new InviteError('limit', 409, 'Limite de grupos atingido')
        }
        const hid = d.hid ?? newHid()
        tx.update(ref, { status: 'consumindo', claimedAt: now(), hid })
        return { ...d, hid }
      }
      if (d.status === 'consumindo' && t - ms(d.claimedAt) > CLAIM_STALE_MS) {
        tx.update(ref, { claimedAt: now() })
        return d
      }
      throw invalidInvite()
    })
  }

  // O hid do grupo novo nasce no servidor, nunca vem do corpo.
  function newHid() {
    const hid = 'grp_' + randomBytes(9).toString('base64url')
    if (!HID_RE.test(hid)) throw new Error('hid gerado invalido')
    return hid
  }

  // Olha o convite sem gastar: so devolve o tipo quando esta pendente e dentro da validade.
  async function peek(token) {
    if (!enabled()) throw invalidInvite()
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw invalidInvite()
    const snap = await invites.doc(hashToken(token)).get()
    if (!snap.exists) throw invalidInvite()
    const d = snap.data()
    if (d.status !== 'pendente' || !(ms(d.expiresAt) > now().getTime())) throw invalidInvite()
    return { kind: d.kind }
  }

  async function accept({ token, nome, genero, modo, email, senha }) {
    if (!enabled()) throw invalidInvite()
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw invalidInvite()
    const hash = hashToken(token)
    // O tipo do convite decide a validacao: no convite de par o modo vem do grupo e o enviado e ignorado.
    const found = await invites.doc(hash).get()
    if (!found.exists || !KINDS.includes(found.data().kind)) throw invalidInvite()
    const kind = found.data().kind
    // Valida tudo antes de reservar: entrada ruim nao gasta o convite.
    const profile = validateProfileInput({ nome, genero, modo }, { needsMode: kind === 'grupo' })
    const mail = typeof email === 'string' ? email.trim().toLowerCase() : ''
    if (!profile.ok || !emailOk(mail) || !passwordOk(senha)) throw invalidInput()

    const invite = await claim(hash)
    const uid = 'inv_' + hash.slice(0, 28)
    const { hid } = invite

    try {
      // Conta ja existente com este uid e o mesmo convite retomado: nao troca a senha.
      let exists = true
      try {
        await auth.getUser(uid)
      } catch (err) {
        if (err?.code !== 'auth/user-not-found') throw err
        exists = false
      }
      if (!exists) {
        try {
          await auth.createUser({ uid, email: mail, password: senha, emailVerified: true })
        } catch (err) {
          if (err?.code === 'auth/email-already-exists') {
            // Devolve o convite a pendente para a pessoa tentar com outro e-mail.
            await invites.doc(hash).update({ status: 'pendente', claimedAt: null })
            throw new InviteError('email_taken', 409, 'E-mail ja cadastrado')
          }
          if (err?.code === 'auth/invalid-email' || err?.code === 'auth/invalid-password') {
            await invites.doc(hash).update({ status: 'pendente', claimedAt: null })
            throw invalidInput()
          }
          if (err?.code !== 'auth/uid-already-exists') throw err
        }
      }
      // Claims ANTES de qualquer login: o primeiro ID token ja traz hid e person.
      await auth.setCustomUserClaims(uid, { hid, person: invite.person })
      if (kind === 'grupo') await writeGroup({ hid, uid, profile: profile.value })
      else await writePartner({ hid, uid, profile: profile.value })
      await invites.doc(hash).update({ status: 'usado', usedAt: now(), usedByUid: uid })
    } catch (err) {
      if (err instanceof InviteError) throw err
      // Falha parcial: o convite fica consumindo e a regra de retomada recupera.
      logCode('aceite', err)
      throw new InviteError('internal', 500, 'Erro interno')
    }
    return { ok: true }
  }

  // Cria o perfil e as configuracoes neutras do grupo novo (D-06: tom suave explicito).
  async function writeGroup({ hid, uid, profile }) {
    const at = now()
    const mode = profile.modo
    const ele = { name: profile.nome, gender: profile.genero, uid }
    const batch = db.batch()
    batch.set(db.collection('households').doc(hid), {
      ownerId: hid,
      mode,
      members: { ele, ela: null },
      createdByUid: uid,
      createdAt: at,
    })
    const defaults = householdDefaults({ members: { ele: { name: profile.nome }, ela: null } })
    batch.set(db.collection('settings').doc(hid), { ...defaults, ownerId: hid, createdAt: at })
    await batch.commit()
  }

  // O par entra como ela: preenche o lugar vazio do perfil e, so se a aba ainda tem o rotulo de par
  // pendente, passa o nome dele para a aba (nao apaga um nome que o criador ja tenha escolhido).
  async function writePartner({ hid, uid, profile }) {
    const hhRef = db.collection('households').doc(hid)
    const stRef = db.collection('settings').doc(hid)
    await db.runTransaction(async (tx) => {
      const [hh, st] = await Promise.all([tx.get(hhRef), tx.get(stRef)])
      if (!hh.exists) throw new Error('grupo inexistente')
      const ela = hh.data().members?.ela
      if (ela && ela.uid !== uid) throw new Error('lugar do par ocupado')
      tx.update(hhRef, { 'members.ela': { name: profile.nome, gender: profile.genero, uid } })
      if (st.exists && st.data().tabNames?.area2 === PENDING_PARTNER_NAME) {
        tx.update(stRef, { 'tabNames.area2': profile.nome })
      }
    })
  }

  return { enabled, create, list, cancel, peek, accept, hashToken, groupsFull }
}

// Router autenticado montado em /api/invites. Dono e grupo so de req.owner.
export function createInvitesRouter({ service }) {
  const router = Router()

  const handle = (fn) => (req, res) =>
    fn(req, res).catch((err) => {
      if (err instanceof InviteError) return res.status(err.status).json({ error: err.message })
      console.error(`[invites] ${req.method} ${req.path}:`, String(err?.code ?? 'erro'))
      res.status(500).json({ error: 'Erro interno' })
    })

  router.get(
    '/',
    handle(async (req, res) => {
      res.set('Cache-Control', 'no-store')
      res.json(await service.list(req.owner))
    })
  )

  router.post(
    '/',
    handle(async (req, res) => {
      res.set('Cache-Control', 'no-store')
      const kind = req.body?.kind
      if (typeof kind !== 'string') return res.status(400).json({ error: 'Dados invalidos' })
      res.status(201).json(await service.create({ owner: req.owner, kind }))
    })
  )

  router.delete(
    '/:id',
    handle(async (req, res) => {
      res.set('Cache-Control', 'no-store')
      res.json(await service.cancel(req.owner, req.params.id))
    })
  )

  return router
}
