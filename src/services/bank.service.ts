import { collection, onSnapshot, query } from 'firebase/firestore'
import { auth, db } from '@/lib/firebase'
import { ownerScope } from '@/lib/scope'
import { apiFetch, ApiError } from '@/lib/api'
import type { PersonType } from '@/types'

export interface BankConnection {
  itemId: string
  person: PersonType
  connectorName: string | null
  connectorImageUrl: string | null
  status: string
  lastSyncAt?: Date | null
  bankUpdatedAt?: Date | null
  consentExpiresAt?: Date | null
  executionStatus?: string | null
  errorCode?: string | null
  lastWebhookAt?: Date | null
  lastWebhookEvent?: string | null
}

export interface SyncSummary {
  itemId: string
  person: PersonType
  imported: number
  review: number
  ignored: number
}

const API_URL = (import.meta.env.VITE_BANK_API_URL as string | undefined)?.replace(/\/$/, '')

export const BANK_ENABLED = Boolean(API_URL)

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!API_URL) throw new Error('Servidor bancario nao configurado')
  // O servidor so aceita o ID token do Firebase (FUND-04); o token nunca e registrado em log.
  const token = await auth?.currentUser?.getIdToken()
  if (!token) throw new Error('Entre para usar a sincronizacao')
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...init.headers },
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `Erro ${res.status}`)
  return body as T
}

export function subscribeBankConnections(cb: (list: BankConnection[]) => void): () => void {
  if (!db) return () => {}
  return onSnapshot(
    query(collection(db, 'bankConnections'), ...ownerScope()),
    (snap) => {
      cb(
        snap.docs.map((d) => {
          const data = d.data()
          return {
            itemId: d.id,
            person: data.person,
            connectorName: data.connectorName ?? null,
            connectorImageUrl: data.connectorImageUrl ?? null,
            status: data.status ?? '',
            lastSyncAt: data.lastSyncAt?.toDate?.() ?? null,
            bankUpdatedAt: data.bankUpdatedAt?.toDate?.() ?? null,
            consentExpiresAt: data.consentExpiresAt?.toDate?.() ?? null,
            executionStatus: data.executionStatus ?? null,
            errorCode: data.errorCode ?? null,
            lastWebhookAt: data.lastWebhookAt?.toDate?.() ?? null,
            lastWebhookEvent: data.lastWebhookEvent ?? null,
          } as BankConnection
        })
      )
    },
    (err) => {
      console.error('[bank] listener:', err.message)
      cb([])
    }
  )
}

// Banco novo: passa a pessoa. Reconectar um banco existente: passa { itemId } (o servidor
// confere o dono e usa a pessoa do documento).
export const createConnectToken = (target: PersonType | { itemId: string }) =>
  api<{ accessToken: string }>('/api/connect-token', {
    method: 'POST',
    body: typeof target === 'string' ? JSON.stringify({ person: target }) : JSON.stringify({ itemId: target.itemId }),
  })

export const registerConnection = (person: PersonType, itemId: string) =>
  api<SyncSummary>('/api/connections', {
    method: 'POST',
    body: JSON.stringify({ person, itemId }),
  })

export const removeConnection = (itemId: string) =>
  api<{ ok: true }>(`/api/connections/${encodeURIComponent(itemId)}`, { method: 'DELETE' })

export const syncNow = () => api<{ results: SyncSummary[] }>('/api/sync', { method: 'POST' })

// Credenciais da Pluggy por grupo (D-07). O servidor nunca devolve o segredo nem o client ID:
// so o estado (configurado, de onde vem e quando foi salvo). Os erros viram motivos fixos; o texto
// do servidor nunca chega a tela.
export type BankCredentialsSource = 'ambiente' | 'grupo' | 'nenhuma'

export interface BankCredentialsStatus {
  configured: boolean
  source: BankCredentialsSource
  updatedAt: string | null
}

export type BankCredentialsReason = 'invalido' | 'recusado' | 'limite' | 'indisponivel' | 'falhou'

export class BankCredentialsError extends Error {
  readonly reason: BankCredentialsReason

  constructor(reason: BankCredentialsReason) {
    super(reason)
    this.name = 'BankCredentialsError'
    this.reason = reason
  }
}

function toReason(err: unknown): BankCredentialsReason {
  if (!(err instanceof ApiError) || err.code !== 'http') return 'falhou'
  if (err.status === 400) return 'invalido'
  if (err.status === 422) return 'recusado'
  if (err.status === 429) return 'limite'
  if (err.status === 502 || err.status === 503) return 'indisponivel'
  return 'falhou'
}

export async function getBankCredentials(): Promise<BankCredentialsStatus> {
  try {
    const body = await apiFetch<Partial<BankCredentialsStatus>>('/api/bank/credentials', {}, { auth: true })
    const source: BankCredentialsSource =
      body.source === 'ambiente' || body.source === 'grupo' ? body.source : 'nenhuma'
    return {
      configured: source !== 'nenhuma',
      source,
      updatedAt: typeof body.updatedAt === 'string' ? body.updatedAt : null,
    }
  } catch (err) {
    throw new BankCredentialsError(toReason(err))
  }
}

// O segredo vai so no corpo desta chamada; nao e guardado, logado nem posto em URL.
export async function saveBankCredentials(clientId: string, clientSecret: string): Promise<void> {
  try {
    await apiFetch<{ ok: true }>(
      '/api/bank/credentials',
      { method: 'PUT', body: JSON.stringify({ clientId, clientSecret }) },
      { auth: true }
    )
  } catch (err) {
    throw new BankCredentialsError(toReason(err))
  }
}

export async function removeBankCredentials(): Promise<void> {
  try {
    await apiFetch<{ ok: true }>('/api/bank/credentials', { method: 'DELETE' }, { auth: true })
  } catch (err) {
    throw new BankCredentialsError(toReason(err))
  }
}
