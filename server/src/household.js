import {
  NEUTRAL_TONE,
  PENDING_PARTNER_NAME,
  normalizeHousehold,
  resolveSettingsSource,
} from '../../shared/core/household.js'
import { TONES } from '../../shared/core/vintemPhrases.js'

// Leitura de configuracoes por grupo para o servidor. O Admin SDK ignora as regras, entao a
// conferencia de dono mora aqui: settings/{hid} e o perfil households/{hid} so valem com ownerId
// igual ao hid; settings/main so vale para o casal legado (sem perfil) e com o dono conferido.

const SETTINGS = 'settings'
const HOUSEHOLDS = 'households'

/** Tom e nomes do casal legado (sem perfil), os mesmos de antes da fase 8. */
const LEGACY_TONE = 'sem-filtro'
const LEGACY_TAB_NAMES = Object.freeze({ area1: 'Nirigue', area2: 'Nirigua' })

/** Tamanho maximo de um nome de aba. */
const TAB_NAME_MAX = 40

/**
 * Perfil do grupo (households/{hid}) normalizado, ou nulo quando ausente, malformado ou de outro dono.
 * @param {any} db
 * @param {string} hid
 * @returns {Promise<import('../../shared/core/household.js').Household | null>}
 */
export async function loadHousehold(db, hid) {
  if (typeof hid !== 'string' || !hid) return null
  const snap = await db.collection(HOUSEHOLDS).doc(hid).get()
  const raw = snap.exists ? snap.data() : null
  if (!raw || typeof raw !== 'object' || raw.ownerId !== hid) return null
  return normalizeHousehold(raw)
}

/**
 * Configuracoes do grupo. Le o perfil e settings/{hid} em paralelo e settings/main so quando nao ha
 * perfil (casal legado). `data` e nulo quando nao ha configuracoes validas; `reads` conta as leituras.
 * @param {any} db
 * @param {string} hid
 * @returns {Promise<{ data: Record<string, any> | null, household: import('../../shared/core/household.js').Household | null, docId: string, reads: number }>}
 */
export async function settingsFor(db, hid) {
  const [household, ownSnap] = await Promise.all([
    loadHousehold(db, hid),
    db.collection(SETTINGS).doc(hid).get(),
  ])
  let reads = 2
  let main = null
  if (household === null) {
    const mainSnap = await db.collection(SETTINGS).doc('main').get()
    reads += 1
    main = mainSnap.exists ? mainSnap.data() : null
  }
  const own = ownSnap.exists ? ownSnap.data() : null
  const src = resolveSettingsSource({ hid, household, own, main })
  return { data: src.data ?? null, household, docId: src.docId, reads }
}

/**
 * Tom do Vintem: o salvo quando valido; senao o neutro do grupo novo, ou o do casal legado.
 * @param {any} data
 * @param {import('../../shared/core/household.js').Household | null | undefined} household
 * @returns {string}
 */
export function toneOf(data, household) {
  const saved = data?.vintemTone
  if (typeof saved === 'string' && TONES.includes(saved)) return saved
  return household ? NEUTRAL_TONE : LEGACY_TONE
}

/** @param {unknown} v */
function validTabName(v) {
  if (typeof v !== 'string') return ''
  const t = v.trim()
  return t.length >= 1 && t.length <= TAB_NAME_MAX ? t : ''
}

/**
 * Nomes das duas abas: o salvo quando valido; senao o nome do membro do perfil (par pendente com o
 * rotulo de espera); senao Nirigue e Nirigua, so no casal legado.
 * @param {any} data
 * @param {import('../../shared/core/household.js').Household | null | undefined} household
 * @returns {{ area1: string, area2: string }}
 */
export function tabNamesOf(data, household) {
  const tabs = data?.tabNames
  const saved1 = validTabName(tabs?.area1)
  const saved2 = validTabName(tabs?.area2)
  if (household) {
    return {
      area1: saved1 || household.members.ele.name || 'Você',
      area2: saved2 || household.members.ela?.name || PENDING_PARTNER_NAME,
    }
  }
  return { area1: saved1 || LEGACY_TAB_NAMES.area1, area2: saved2 || LEGACY_TAB_NAMES.area2 }
}
