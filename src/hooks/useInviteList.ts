import { useEffect, useState } from 'react'
import { ApiError } from '@/lib/api'
import { listInvites, type InviteList } from '@/services/invite.service'

export type InviteLoad =
  | { status: 'loading' }
  | { status: 'hidden' }
  | { status: 'error' }
  | { status: 'ready'; data: InviteList }

export interface InviteListState {
  load: InviteLoad
  /** Le de novo sem voltar ao estado de carregamento (depois de criar ou cancelar). */
  refresh: () => void
  /** Volta ao carregamento e le de novo (depois de uma falha). */
  retry: () => void
}

/**
 * Convites que o servidor permite a esta conta. Uma leitura por visita as Configuracoes: o mesmo
 * resultado decide se a linha aparece e alimenta o cartao. A lista nunca traz o token.
 */
export function useInviteList(): InviteListState {
  const [load, setLoad] = useState<InviteLoad>({ status: 'loading' })
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let cancelled = false
    listInvites()
      .then((data) => {
        if (cancelled) return
        setLoad(data.enabled ? { status: 'ready', data } : { status: 'hidden' })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        // Sem servidor configurado ou sem sessao: o cartao nao aparece. Falha de rede: erro com nova tentativa.
        const silent = err instanceof ApiError && (err.code === 'disabled' || err.code === 'no_session')
        setLoad(silent ? { status: 'hidden' } : { status: 'error' })
      })
    return () => {
      cancelled = true
    }
  }, [tick])

  const refresh = () => setTick((n) => n + 1)

  const retry = () => {
    setLoad({ status: 'loading' })
    refresh()
  }

  return { load, refresh, retry }
}

/** Ha o que mostrar em Convites: falha (com nova tentativa), permissao de convidar ou pendentes. */
export function hasInviteContent(load: InviteLoad): boolean {
  if (load.status === 'error') return true
  if (load.status !== 'ready') return false
  const { canInviteGroup, canInvitePartner, invites } = load.data
  return Boolean(canInviteGroup || canInvitePartner || (invites?.length ?? 0) > 0)
}
