import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

// Cifra dos segredos por grupo (D-07): AES-256-GCM com IV aleatorio por gravacao e AAD ligado ao hid.
// Um texto cifrado copiado para o documento de outro grupo nao abre (a AAD muda). Nada aqui toca
// rede, banco ou log, e nenhum erro carrega texto do runtime: so um codigo fixo.

const ALGORITHM = 'aes-256-gcm'
const KEY_BYTES = 32
const IV_BYTES = 12
const TAG_BYTES = 16
const VERSION = 1
const AAD_PREFIX = 'pluggy:v1:'

export const OPEN_FAILED = 'secret-open-failed'

export class SecretsError extends Error {
  constructor(code) {
    super(code)
    this.name = 'SecretsError'
    this.code = code
  }
}

const aadFor = (hid) => Buffer.from(AAD_PREFIX + hid, 'utf8')

// 32 bytes em base64 (padrao ou url). Devolve Buffer, ou nulo para qualquer outra coisa.
export function parseKey(text) {
  if (typeof text !== 'string') return null
  const trimmed = text.trim()
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(trimmed)) return null
  const key = Buffer.from(trimmed, 'base64')
  return key.length === KEY_BYTES ? key : null
}

// Identificador curto da chave (8 caracteres do sha256), so para saber qual chave gravou o documento.
export function keyId(key) {
  return createHash('sha256').update(key).digest('hex').slice(0, 8)
}

function assertKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) throw new SecretsError('secret-key-invalid')
}

// Cifra o valor (objeto JSON) para o grupo. Devolve { v, kid, iv, tag, data } em base64.
export function seal(key, hid, value) {
  assertKey(key)
  if (typeof hid !== 'string' || !hid) throw new SecretsError('secret-hid-invalid')
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES })
  cipher.setAAD(aadFor(hid))
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  return {
    v: VERSION,
    kid: keyId(key),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  }
}

// Abre o documento tentando as chaves na ordem (atual, depois a anterior). Qualquer falha (tag,
// AAD de outro grupo, chave errada, documento malformado) vira o mesmo erro de codigo fixo.
export function open(keys, hid, doc) {
  const list = (Array.isArray(keys) ? keys : [keys]).filter(Buffer.isBuffer)
  if (
    list.length === 0 ||
    typeof hid !== 'string' ||
    !hid ||
    !doc ||
    doc.v !== VERSION ||
    typeof doc.iv !== 'string' ||
    typeof doc.tag !== 'string' ||
    typeof doc.data !== 'string'
  ) {
    throw new SecretsError(OPEN_FAILED)
  }
  const iv = Buffer.from(doc.iv, 'base64')
  const tag = Buffer.from(doc.tag, 'base64')
  const data = Buffer.from(doc.data, 'base64')
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new SecretsError(OPEN_FAILED)
  for (const key of list) {
    if (key.length !== KEY_BYTES) continue
    try {
      const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES })
      decipher.setAAD(aadFor(hid))
      decipher.setAuthTag(tag)
      const plain = Buffer.concat([decipher.update(data), decipher.final()])
      return JSON.parse(plain.toString('utf8'))
    } catch {
      // tenta a proxima chave
    }
  }
  throw new SecretsError(OPEN_FAILED)
}
