import { apiFetch, ApiError } from '@/lib/api'
import { MOCK } from '@/lib/mockStorage'
import { BANK_ENABLED } from '@/services/bank.service'

// Exclusao de conta (D-10, contrato do plano 08-12). O cenario vem sempre do servidor e os erros
// saem daqui como motivos fixos: o corpo da resposta do servidor nunca chega a tela.
// As duas chamadas levam o ID token do Firebase no cabecalho Authorization, posto por apiFetch.

export type AccountScenario = 'ultimo' | 'par-continua' | 'bloqueado'

export interface AccountInfo {
  canDelete: boolean
  scenario: AccountScenario
}

export type AccountErrorReason = 'reauth' | 'recusado' | 'rede' | 'falhou'

export class AccountError extends Error {
  readonly reason: AccountErrorReason

  constructor(reason: AccountErrorReason) {
    super(reason)
    this.name = 'AccountError'
    this.reason = reason
  }
}

const BLOCKED: AccountInfo = { canDelete: false, scenario: 'bloqueado' }

function toReason(err: unknown): AccountErrorReason {
  if (!(err instanceof ApiError)) return 'falhou'
  if (err.code === 'network') return 'rede'
  if (err.code === 'no_session' || err.status === 401) return 'reauth'
  if (err.status === 400 || err.status === 403) return 'recusado'
  return 'falhou'
}

// Sem servidor ou no modo local de desenvolvimento nao ha o que apagar: bloqueado, sem rede.
// Resposta fora do formato tambem vale como bloqueado.
export async function getAccountScenario(): Promise<AccountInfo> {
  if (!BANK_ENABLED || MOCK) return BLOCKED
  try {
    const body = await apiFetch<Partial<AccountInfo>>('/api/account', {}, { auth: true })
    if (body.canDelete !== true) return BLOCKED
    if (body.scenario !== 'ultimo' && body.scenario !== 'par-continua') return BLOCKED
    return { canDelete: true, scenario: body.scenario }
  } catch (err) {
    throw new AccountError(toReason(err))
  }
}

// So chamar depois da reautenticacao: o servidor exige login recente (ate 5 minutos).
export async function deleteAccount(): Promise<void> {
  try {
    await apiFetch<{ ok: true }>(
      '/api/account/delete',
      { method: 'POST', body: JSON.stringify({ confirm: 'APAGAR' }) },
      { auth: true }
    )
  } catch (err) {
    throw new AccountError(toReason(err))
  }
}
