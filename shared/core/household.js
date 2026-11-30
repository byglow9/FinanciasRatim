// @ts-check
// Nucleo de grupo (casal ou pessoa sozinha): ids com dono e perfil, compartilhado por cliente e
// servidor. Puro: sem rede, sem relogio, sem nomes de pessoas.

import { DEFAULT_CATEGORY_DEFS, activeCategoryNames } from './categories.js'

/** Generos do perfil: m, f e x (x e neutro: nao escolhe fala por genero). */
export const GENDERS = Object.freeze(['m', 'f', 'x'])

/** Modos do grupo. */
export const MODES = Object.freeze(['sozinho', 'casal'])

/** Tom do Vintem de um grupo novo: nunca o do casal atual. */
export const NEUTRAL_TONE = 'suave'

/** Nome mostrado na segunda aba enquanto o par ainda nao entrou. */
export const PENDING_PARTNER_NAME = 'Aguardando'

/** Tamanho maximo do nome no perfil. */
export const NAME_MAX = 30

/** Nome mostrado na primeira aba quando o perfil ainda nao tem nome. */
const SELF_NAME = 'Você'

/** Id de grupo valido: o mesmo alfabeto que as regras do Firestore assumem para o hid. */
const HID_RE = /^[A-Za-z0-9_-]{8,64}$/

/** Separador entre o hid e o id logico. */
const SEP = '__'

/**
 * Id de documento com dono: hid, dois sublinhados e o id logico.
 * @param {string} hid
 * @param {string} id
 * @returns {string}
 */
export function scopedId(hid, id) {
  if (typeof hid !== 'string' || !HID_RE.test(hid)) throw new Error('hid invalido')
  if (typeof id !== 'string' || id.length === 0) throw new Error('id vazio')
  return `${hid}${SEP}${id}`
}

/**
 * Remove o prefixo do grupo quando presente; documento antigo (sem prefixo) volta intacto.
 * @param {string} hid
 * @param {string} docId
 * @returns {string}
 */
export function unscopedId(hid, docId) {
  const prefix = `${hid}${SEP}`
  return typeof docId === 'string' && docId.startsWith(prefix) && docId.length > prefix.length
    ? docId.slice(prefix.length)
    : docId
}

/** @typedef {'m' | 'f' | 'x'} Gender */
/** @typedef {'sozinho' | 'casal'} Mode */
/** @typedef {{ name: string, gender: Gender }} Member */
/** @typedef {{ mode: Mode, members: { ele: Member, ela: Member | null }, createdByUid: string }} Household */

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * @param {unknown} raw
 * @returns {Member}
 */
function normalizeMember(raw) {
  const o = isObject(raw) ? raw : {}
  const name = typeof o.name === 'string' ? o.name.trim().slice(0, NAME_MAX) : ''
  const gender = GENDERS.includes(o.gender) ? /** @type {Gender} */ (o.gender) : 'x'
  return { name, gender }
}

/**
 * Perfil do grupo a partir do documento households/{hid}. Documento ausente ou invalido devolve
 * nulo (casal legado). Valores invalidos caem em neutro e casal; no modo sozinho nao ha par.
 * @param {unknown} raw
 * @returns {Household | null}
 */
export function normalizeHousehold(raw) {
  if (!isObject(raw)) return null
  const mode = /** @type {Mode} */ (MODES.includes(raw.mode) ? raw.mode : 'casal')
  const members = isObject(raw.members) ? raw.members : {}
  const ele = normalizeMember(members.ele)
  const ela = mode === 'sozinho' || !isObject(members.ela) ? null : normalizeMember(members.ela)
  const createdByUid = typeof raw.createdByUid === 'string' ? raw.createdByUid : ''
  return { mode, members: { ele, ela }, createdByUid }
}

/**
 * Verdadeiro so quando o perfil existe e o modo e sozinho.
 * @param {Household | null | undefined} household
 * @returns {boolean}
 */
export function isSolo(household) {
  return isObject(household) && household.mode === 'sozinho'
}

/**
 * Genero de quem le, para o seletor de falas: m, f ou nulo. Sem perfil (casal legado) ele e m e ela e f;
 * com perfil vale o genero do membro, e neutro devolve nulo (so falas sem genero).
 * @param {unknown} person
 * @param {Household | null | undefined} household
 * @returns {'m' | 'f' | null}
 */
export function genderFor(person, household) {
  if (person !== 'ele' && person !== 'ela') return null
  if (!isObject(household)) return person === 'ele' ? 'm' : 'f'
  const gender = household.members?.[person]?.gender
  return gender === 'm' || gender === 'f' ? gender : null
}

/**
 * Configuracoes de um grupo novo: neutras, nunca os nomes nem o tom do casal atual.
 * @param {Household | null | undefined} household
 * @returns {{ tabNames: { area1: string, area2: string, piggy: string }, notificationsEnabled: boolean,
 *   daysBeforeDueDate: number, categories: string[], categoryDefs: any[], theme: 'light', vintemTone: string }}
 */
export function householdDefaults(household) {
  const ele = household?.members?.ele?.name
  const ela = household?.members?.ela?.name
  const categoryDefs = DEFAULT_CATEGORY_DEFS.map((d) => ({ ...d }))
  return {
    tabNames: { area1: ele || SELF_NAME, area2: ela || PENDING_PARTNER_NAME, piggy: 'Porquinho' },
    notificationsEnabled: true,
    daysBeforeDueDate: 3,
    categories: activeCategoryNames(categoryDefs),
    categoryDefs,
    theme: 'light',
    vintemTone: NEUTRAL_TONE,
  }
}

/**
 * De onde ler as configuracoes (mesma regra no cliente e no servidor). `own` e o documento
 * settings/{hid} e `main` o settings/main antigo, ambos como dados ou nulo. Um grupo com perfil
 * (household) nunca le o settings/main; o casal legado le o main enquanto ele for do dono.
 * @param {{ hid: string, household: Household | null | undefined, own: any, main: any }} input
 * @returns {{ docId: string, data: any, needsCreate?: boolean }}
 */
export function resolveSettingsSource({ hid, household, own, main }) {
  if (isObject(own) && own.ownerId === hid) return { docId: hid, data: own }
  if (!isObject(household) && isObject(main) && (main.ownerId === undefined || main.ownerId === hid)) {
    return { docId: 'main', data: main }
  }
  return { docId: hid, data: null, needsCreate: true }
}

/**
 * Valida o perfil informado pelo usuario. Mensagens fixas em portugues.
 * @param {{ nome?: unknown, genero?: unknown, modo?: unknown }} input
 * @param {{ needsMode?: boolean }} [opts]
 * @returns {{ ok: true, value: { nome: string, genero: Gender, modo?: Mode } } | { ok: false, error: string }}
 */
export function validateProfileInput(input, opts = {}) {
  const { nome, genero, modo } = isObject(input) ? input : /** @type {any} */ ({})
  const trimmed = typeof nome === 'string' ? nome.trim() : ''
  if (trimmed.length < 1 || trimmed.length > NAME_MAX || /\p{Cc}/u.test(trimmed)) {
    return { ok: false, error: `Informe um nome de 1 a ${NAME_MAX} caracteres.` }
  }
  if (!GENDERS.includes(genero)) return { ok: false, error: 'Escolha uma opção de gênero.' }
  if (opts.needsMode) {
    if (!MODES.includes(modo)) return { ok: false, error: 'Escolha se você usa sozinho ou em casal.' }
    return { ok: true, value: { nome: trimmed, genero: /** @type {Gender} */ (genero), modo: /** @type {Mode} */ (modo) } }
  }
  return { ok: true, value: { nome: trimmed, genero: /** @type {Gender} */ (genero) } }
}
