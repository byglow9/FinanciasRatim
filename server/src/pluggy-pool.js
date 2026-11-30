import { Timestamp } from 'firebase-admin/firestore'
import { createLimiter } from './limiter.js'
import { open, seal } from './secrets.js'

// Um cliente Pluggy por grupo (D-07). O cliente do ambiente pertence ao dono (OWNER_HID) e nunca
// atende outro grupo: sem segredo proprio o resolvedor devolve NULO, nunca o cliente do dono.
// Nada aqui devolve ou registra client ID, client secret, chave de cifra ou mensagem crua do SDK;
// os erros carregam so um codigo fixo.

const SECRETS = 'householdSecrets'
const CONNECTIONS = 'bankConnections'
const FORMAT_RE = /^[^\s\u0000-\u001f\u007f]{16,128}$/u

export class PoolError extends Error {
  constructor(code, extra = {}) {
    super(code)
    this.name = 'PoolError'
    this.code = code
    Object.assign(this, extra)
  }
}

// Um cliente fixo (ou uma funcao) vira sempre um resolvedor assincrono: chamadores e testes antigos
// que passam um unico cliente continuam iguais.
export function asResolver(pluggyOrFn) {
  if (typeof pluggyOrFn === 'function') return async (hid) => (await pluggyOrFn(hid)) ?? null
  return async () => pluggyOrFn ?? null
}

// O SDK lanca o HTTPError do got na troca de credenciais: 4xx de autenticacao e recusa; rede,
// tempo esgotado e 5xx nao dizem nada sobre as credenciais.
function rejectedByPluggy(err) {
  const status = Number(err?.response?.statusCode ?? err?.code)
  return status === 400 || status === 401 || status === 403 || status === 404 || status === 422
}

const toIso = (value) => {
  const date = value?.toDate?.() ?? (value instanceof Date ? value : null)
  return date ? date.toISOString() : null
}

export function createPluggyPool({
  db,
  ownerHid,
  ownerClient,
  keys = [],
  createClient,
  limiter = createLimiter({ max: 5, windowMs: 10 * 60_000 }),
  now = () => new Date(),
}) {
  const keyList = (Array.isArray(keys) ? keys : [keys]).filter(Boolean)
  // hid -> { client, updatedAt }; o SDK guarda a chave de API na instancia, entao reaproveitar poupa
  // uma troca de credenciais por rodada. Invalidado ao trocar ou apagar o segredo.
  const cache = new Map()
  // hid -> quantas vezes foi esquecido; uma leitura que comecou antes nao volta para o cache
  const forgotten = new Map()
  const isOwner = (hid) => Boolean(ownerHid) && hid === ownerHid

  async function entryFor(hid) {
    if (typeof hid !== 'string' || !hid || isOwner(hid)) return null
    const cached = cache.get(hid)
    if (cached) return cached
    if (keyList.length === 0) return null
    const generation = forgotten.get(hid) ?? 0
    try {
      const snap = await db.collection(SECRETS).doc(hid).get()
      if (!snap.exists) return null
      const doc = snap.data()
      if (doc.ownerId !== hid) return null
      const { clientId, clientSecret } = open(keyList, hid, doc)
      const entry = { client: createClient({ clientId, clientSecret }), updatedAt: toIso(doc.updatedAt) }
      if ((forgotten.get(hid) ?? 0) !== generation) return null
      cache.set(hid, entry)
      return entry
    } catch {
      // sem chave, documento adulterado ou leitura falha: nunca cai no cliente do dono
      return null
    }
  }

  // Descarta o cliente em memoria do grupo. Chamar sempre que o segredo for apagado.
  function forget(hid) {
    forgotten.set(hid, (forgotten.get(hid) ?? 0) + 1)
    cache.delete(hid)
  }

  // Cliente Pluggy do grupo, ou NULO. So o dono recebe o cliente do ambiente.
  async function pluggyFor(hid) {
    if (isOwner(hid)) return ownerClient ?? null
    return (await entryFor(hid))?.client ?? null
  }

  async function status(hid) {
    if (isOwner(hid)) return { configured: true, source: 'ambiente', updatedAt: null }
    const entry = await entryFor(hid)
    if (!entry) return { configured: false, source: 'nenhuma', updatedAt: null }
    return { configured: true, source: 'grupo', updatedAt: entry.updatedAt }
  }

  // Valida, prova na Pluggy e so entao grava cifrado.
  async function save(hid, input) {
    if (typeof hid !== 'string' || !hid || isOwner(hid)) throw new PoolError('invalid-input')
    const { clientId, clientSecret } = input ?? {}
    if (
      typeof clientId !== 'string' ||
      typeof clientSecret !== 'string' ||
      !FORMAT_RE.test(clientId) ||
      !FORMAT_RE.test(clientSecret)
    ) {
      throw new PoolError('invalid-input')
    }
    if (keyList.length === 0) throw new PoolError('secrets-disabled')
    const turn = limiter.take(hid)
    if (!turn.ok) throw new PoolError('rate-limited', { retryAfterMs: turn.retryAfterMs })

    let client
    try {
      client = createClient({ clientId, clientSecret })
      await client.createConnectToken()
    } catch (err) {
      throw new PoolError(rejectedByPluggy(err) ? 'pluggy-rejected' : 'pluggy-unavailable')
    }

    const at = now()
    const sealed = seal(keyList[0], hid, { clientId, clientSecret })
    await db
      .collection(SECRETS)
      .doc(hid)
      .set({ ownerId: hid, ...sealed, updatedAt: Timestamp.fromDate(at) })
    cache.set(hid, { client, updatedAt: at.toISOString() })
  }

  // Remocao completa do grupo: itens na Pluggy (melhor esforco), conexoes e, por ultimo, o segredo.
  // Os lancamentos ja importados ficam. O dono nunca passa por aqui.
  async function clear(hid) {
    if (typeof hid !== 'string' || !hid || isOwner(hid)) throw new PoolError('invalid-input')
    const client = await pluggyFor(hid)
    const snap = await db.collection(CONNECTIONS).where('ownerId', '==', hid).get()
    let itemsRemoved = 0
    for (const doc of snap.docs) {
      if (client) {
        try {
          await client.deleteItem(doc.id)
          itemsRemoved++
        } catch (err) {
          console.warn('[bank] item nao removido na Pluggy:', String(err?.code ?? err?.response?.statusCode ?? 'erro'))
        }
      }
      await db.collection(CONNECTIONS).doc(doc.id).delete()
    }
    await db.collection(SECRETS).doc(hid).delete()
    forget(hid)
    return { connections: snap.docs.length, itemsRemoved }
  }

  return { pluggyFor, status, save, clear, forget, enabled: keyList.length > 0 }
}
