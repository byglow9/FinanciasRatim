import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

// Pecas puras do webhook da Pluggy (REV-06). Nada aqui toca rede, banco ou log.

// Eventos que disparam a sincronizacao do item (D-06). Qualquer outro evento valido
// recebe 200 e e ignorado.
export const HANDLED_EVENTS = new Set([
  'item/updated',
  'transactions/created',
  'transactions/updated',
  'transactions/deleted',
])

// Formato aceito de itemId (a Pluggy usa UUID). Barra, espaco e curtos demais ficam de fora.
export const ITEM_ID_RE = /^[A-Za-z0-9-]{8,64}$/

// Formato aceito de hid na URL do webhook por grupo (letras, numeros, hifen e sublinhado).
export const HID_RE = /^[A-Za-z0-9_-]{8,64}$/

const digest = (value) => createHash('sha256').update(value).digest()

// Compara o segredo recebido com um ou mais segredos esperados (a lista serve a janela de
// rotacao). Comparacao em tempo constante sobre digests sha256, e todas as entradas da lista
// sao avaliadas para nao vazar qual delas bateu.
export function secretMatches(given, expected) {
  if (typeof given !== 'string' || !given) return false
  const list = (Array.isArray(expected) ? expected : [expected]).filter(
    (s) => typeof s === 'string' && s
  )
  if (list.length === 0) return false
  const givenDigest = digest(given)
  let matched = false
  for (const secret of list) {
    if (timingSafeEqual(givenDigest, digest(secret))) matched = true
  }
  return matched
}

// Valida o corpo do evento. O corpo so e tratado como sinal: nada dele define o dono.
export function validateWebhookBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false }
  const { event, eventId, itemId } = body
  if (typeof event !== 'string') return { ok: false }
  if (typeof eventId !== 'string' || !eventId || eventId.length > 200) return { ok: false }
  if (typeof itemId !== 'string' || !ITEM_ID_RE.test(itemId)) return { ok: false }
  return { ok: true, event, eventId, itemId }
}

// Memoria curta dos eventId ja vistos (reenvios da Pluggy). Somente em memoria: a idempotencia
// de dado ja existe nos ids deterministicos de bankImports e transactions (D-06).
export function createSeenEvents(limit = 500) {
  const ids = new Set()
  return {
    seen(eventId) {
      if (ids.has(eventId)) return true
      ids.add(eventId)
      if (ids.size > limit) ids.delete(ids.values().next().value)
      return false
    },
  }
}

// Webhook por grupo (D-07): a URL leva hid e assinatura HMAC-SHA256(chave, hid) em hexadecimal.
// A Pluggy nao envia cabecalho, entao a assinatura impossivel de adivinhar na URL e o que autentica.
export function webhookSignature(key, hid) {
  return createHmac('sha256', key).update(hid).digest('hex')
}

// Compara a assinatura recebida com a esperada em tempo constante. `key` pode ser uma lista (janela
// de rotacao); todas as chaves sao avaliadas. Vazio, nao string ou tamanho errado e sempre falso.
export function signatureMatches(given, key, hid) {
  if (typeof given !== 'string' || given.length !== 64 || !/^[0-9a-f]{64}$/.test(given)) return false
  if (typeof hid !== 'string' || !hid) return false
  const keys = (Array.isArray(key) ? key : [key]).filter((k) => typeof k === 'string' && k)
  if (keys.length === 0) return false
  const givenBytes = Buffer.from(given, 'hex')
  let matched = false
  for (const k of keys) {
    if (timingSafeEqual(givenBytes, Buffer.from(webhookSignature(k, hid), 'hex'))) matched = true
  }
  return matched
}

// URL de webhook do grupo para o connect token, ou nulo quando falta URL publica, chave ou hid valido.
export function buildWebhookUrl({ publicUrl, key, hid }) {
  const signingKey = Array.isArray(key) ? key[0] : key
  if (typeof publicUrl !== 'string' || !publicUrl || typeof signingKey !== 'string' || !signingKey) return null
  if (typeof hid !== 'string' || !HID_RE.test(hid)) return null
  let base
  try {
    base = new URL(publicUrl)
  } catch {
    return null
  }
  if (base.protocol !== 'https:' && base.protocol !== 'http:') return null
  const prefix = `${base.origin}${base.pathname.replace(/\/+$/, '')}`
  return `${prefix}/webhooks/pluggy/h/${hid}/${webhookSignature(signingKey, hid)}`
}
