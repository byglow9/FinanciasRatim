import { auth } from '@/lib/firebase'

// Cliente HTTP do servidor do app. O ID token do Firebase so vai quando a chamada pede (auth: true);
// as chamadas publicas (convite) seguem sem token. O corpo de erro do servidor nunca chega a tela:
// o ApiError guarda so o status e um codigo fixo, e cada tela escolhe a propria fala.

const API_URL = (import.meta.env.VITE_BANK_API_URL as string | undefined)?.replace(/\/$/, '')

export const API_ENABLED = Boolean(API_URL)

export type ApiErrorCode = 'disabled' | 'no_session' | 'network' | 'http'

export class ApiError extends Error {
  readonly status: number
  readonly code: ApiErrorCode

  constructor(code: ApiErrorCode, status = 0) {
    super(code)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

interface ApiOptions {
  /** Envia o ID token do Firebase como Bearer. Padrao: falso. */
  auth?: boolean
}

export async function apiFetch<T>(path: string, init: RequestInit = {}, options: ApiOptions = {}): Promise<T> {
  if (!API_URL) throw new ApiError('disabled')

  const headers: Record<string, string> = {}
  if (init.body !== undefined && init.body !== null) headers['Content-Type'] = 'application/json'
  if (options.auth) {
    const token = await auth?.currentUser?.getIdToken()
    if (!token) throw new ApiError('no_session')
    headers.Authorization = `Bearer ${token}`
  }

  let res: Response
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } })
  } catch {
    throw new ApiError('network')
  }

  const body: unknown = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError('http', res.status)
  return body as T
}
