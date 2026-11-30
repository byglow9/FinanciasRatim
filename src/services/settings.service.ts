import {
  doc,
  getDoc,
  runTransaction,
  setDoc,
  updateDoc,
} from 'firebase/firestore'
import { db } from '@/lib/firebase'
import type { CategoryDef, PersonConfig, PersonType, Settings } from '@/types'
import { DEFAULT_SETTINGS } from '@/types'
import { MOCK, mGetDoc, mSetDoc } from '@/lib/mockStorage'
import { ownerId } from '@/lib/scope'
import { activeCategoryNames, reconcileCategoryDefs } from '@shared/core/categories.js'
import { householdDefaults, resolveSettingsSource } from '@shared/core/household.js'
import type { Household } from '@shared/core/household.js'
import { normalizePersonConfig } from '@shared/core/limits.js'
import { getHousehold } from './household.service'

const DOC_KEY = 'settings::main'

// Documento de configuracoes escolhido para o grupo logado. A escolha sai de resolveSettingsSource (a
// mesma funcao do servidor): grupo com perfil usa settings/{hid}; so o casal legado, sem perfil, volta
// para o documento antigo enquanto nao existir o proprio. Guardado por hid para nao vazar entre contas.
interface Resolved {
  hid: string
  docId: string
  household: Household | null
}

let resolved: Resolved | null = null

// Base dos campos que faltam no documento: grupo com perfil usa padroes neutros (nunca os nomes nem o
// tom do casal); so o casal legado usa DEFAULT_SETTINGS.
function baseOf(household: Household | null): Omit<Settings, 'id'> {
  return household ? (householdDefaults(household) as Omit<Settings, 'id'>) : { ...DEFAULT_SETTINGS }
}

function isPermissionDenied(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'permission-denied'
}

// Unico lugar que monta a referencia de settings, sem argumentos: o documento resolvido para o grupo
// (ainda nao resolvido, o proprio hid, que e o unico id que as regras deixam o cliente criar).
const settingsRef = () => {
  const hid = ownerId()
  return doc(db, 'settings', resolved && resolved.hid === hid ? resolved.docId : hid)
}

// Resolve (e guarda) o documento do grupo antes de gravar, quando a leitura ainda nao rodou.
async function ensureResolved(): Promise<void> {
  if (resolved && resolved.hid === ownerId()) return
  await getSettings()
}

export async function getSettings(): Promise<Settings | null> {
  if (MOCK) {
    const id = ownerId()
    const stored = mGetDoc<Settings>(DOC_KEY)
    if (stored) {
      if (stored.tabNames.area1 === 'Ele') stored.tabNames.area1 = 'Nirigue'
      if (stored.tabNames.area2 === 'Ela') stored.tabNames.area2 = 'Nirigua'
      return stored
    }
    const defaults = { id, ...DEFAULT_SETTINGS }
    mSetDoc(DOC_KEY, defaults)
    return defaults
  }

  const hid = ownerId()
  const household = await getHousehold()
  const ownSnap = await getDoc(doc(db, 'settings', hid))
  const own = ownSnap.exists() ? ownSnap.data() : null

  // O documento antigo so e lido pelo casal legado e so quando o proprio ainda nao existe. Ler um
  // inexistente e negado pelas regras: isso vale como "nao ha documento antigo".
  let main: Record<string, unknown> | null = null
  if (!own && !household) {
    try {
      // O id do documento antigo vem do nucleo (nunca um valor fixo aqui): um documento sem dono
      // conhecido faz a funcao escolher justamente o documento do casal legado.
      const legacyId = resolveSettingsSource({ hid, household: null, own: null, main: {} }).docId
      const mainSnap = await getDoc(doc(db, 'settings', legacyId))
      main = mainSnap.exists() ? mainSnap.data() : null
    } catch (err) {
      if (!isPermissionDenied(err)) throw err
    }
  }

  const source = resolveSettingsSource({ hid, household, own, main })
  resolved = { hid, docId: source.docId, household }
  const base = baseOf(household)

  // Tolera documento parcial (por exemplo o criado pelo backfill): o que faltar vem da base do grupo.
  if (!source.needsCreate) return { id: source.docId, ...base, ...source.data } as Settings

  await setDoc(doc(db, 'settings', source.docId), { ...base, ownerId: ownerId() })
  return { id: source.docId, ...base } as Settings
}

export async function updateSettings(settings: Partial<Omit<Settings, 'id'>>): Promise<void> {
  if (MOCK) {
    const existing = mGetDoc<Settings>(DOC_KEY) ?? { id: ownerId(), ...DEFAULT_SETTINGS }
    mSetDoc(DOC_KEY, { ...existing, ...settings })
    return
  }

  await ensureResolved()
  await updateDoc(settingsRef(), settings)
}

// Grava so o no da propria pessoa (a interface do parceiro e somente leitura). O caminho pontilhado
// vai ate o nivel da pessoa, nunca ate a categoria, e nao menciona ownerId (o dono e imutavel).
// WR-01: o atualizador e aplicado, dentro de uma transacao, sobre o que o documento tem AGORA (nunca
// sobre o snapshot velho do contexto), entao uma edicao feita em outro aparelho nao e perdida. O
// atualizador precisa ser puro: a transacao pode repeti-lo. Devolve o no gravado.
export async function updatePersonConfig(
  person: PersonType,
  updater: (current: PersonConfig) => PersonConfig
): Promise<PersonConfig> {
  if (MOCK) {
    // mSetDoc faz mescla rasa: o objeto aninhado e montado a mao para nao apagar o no do parceiro.
    const existing = mGetDoc<Settings>(DOC_KEY) ?? { id: ownerId(), ...DEFAULT_SETTINGS }
    const next = updater(normalizePersonConfig(existing.personConfig?.[person]))
    mSetDoc(DOC_KEY, {
      ...existing,
      personConfig: { ...existing.personConfig, [person]: next },
    })
    return next
  }

  await ensureResolved()
  return runTransaction(db, async (transaction) => {
    const snap = await transaction.get(settingsRef())
    const data = snap.data() as Partial<Settings> | undefined
    const next = updater(normalizePersonConfig(data?.personConfig?.[person]))
    transaction.update(settingsRef(), { ['personConfig.' + person]: next })
    return next
  })
}

// Categorias do casal (categoryDefs e categories, gravadas juntas). Mesma regra do WR-01: le o
// documento atual dentro da transacao, reconcilia com a mesma funcao do nucleo que o contexto usa,
// aplica o atualizador puro e grava as duas coisas. Devolve as definicoes gravadas.
export async function updateCategoryDefs(
  updater: (current: CategoryDef[]) => CategoryDef[]
): Promise<CategoryDef[]> {
  if (MOCK) {
    const existing = mGetDoc<Settings>(DOC_KEY) ?? { id: ownerId(), ...DEFAULT_SETTINGS }
    const next = updater(reconcileCategoryDefs(existing.categories ?? [], existing.categoryDefs ?? []))
    mSetDoc(DOC_KEY, { ...existing, categoryDefs: next, categories: activeCategoryNames(next) })
    return next
  }

  await ensureResolved()
  const base = baseOf(resolved?.household ?? null)
  return runTransaction(db, async (transaction) => {
    const snap = await transaction.get(settingsRef())
    // Tolera documento parcial, como o getSettings: o que faltar vem da base do grupo.
    const data = { ...base, ...(snap.data() as Partial<Settings> | undefined) }
    const next = updater(reconcileCategoryDefs(data.categories ?? [], data.categoryDefs ?? []))
    transaction.update(settingsRef(), { categoryDefs: next, categories: activeCategoryNames(next) })
    return next
  })
}
