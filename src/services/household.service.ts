import { doc, getDoc } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { MOCK, mGetDoc } from '@/lib/mockStorage'
import { ownerId } from '@/lib/scope'
import { normalizeHousehold } from '@shared/core/household.js'
import type { Household } from '@shared/core/household.js'

// Perfil do grupo (households/{hid}): so leitura. O cliente nunca escreve aqui; o documento nasce no
// servidor, no cadastro por convite. Nulo significa casal legado (sem perfil).
// permission-denied (regras ainda nao publicadas) vale como legado; qualquer outro erro, em especial
// falha de rede, sobe para quem chama: rede ruim nunca pode transformar um grupo novo em casal legado.

const MOCK_DOC_KEY = 'household::main'

// Cache da promessa por hid: varias telas pedem o perfil e o Firestore e consultado uma vez por grupo.
const cache = new Map<string, Promise<Household | null>>()

function isPermissionDenied(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'permission-denied'
}

async function load(hid: string): Promise<Household | null> {
  try {
    const snap = await getDoc(doc(db, 'households', hid))
    return snap.exists() ? normalizeHousehold(snap.data()) : null
  } catch (err) {
    if (isPermissionDenied(err)) return null
    throw err
  }
}

export async function getHousehold(opts: { force?: boolean } = {}): Promise<Household | null> {
  if (MOCK) {
    // Documento mock opcional: sem ele o desenvolvimento local segue como casal legado.
    return normalizeHousehold(mGetDoc<unknown>(MOCK_DOC_KEY))
  }

  const hid = ownerId()
  const cached = cache.get(hid)
  if (cached && !opts.force) return cached

  const pending = load(hid)
  cache.set(hid, pending)
  try {
    return await pending
  } catch (err) {
    // Falha nao fica guardada: a proxima chamada tenta de novo.
    if (cache.get(hid) === pending) cache.delete(hid)
    throw err
  }
}

export function clearHouseholdCache(): void {
  cache.clear()
}
