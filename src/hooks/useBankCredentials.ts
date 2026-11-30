import { useCallback, useEffect, useState } from 'react'
import { BANK_ENABLED, getBankCredentials, type BankCredentialsStatus } from '@/services/bank.service'

/**
 * Estado das credenciais da Pluggy do grupo (D-07): configured e source, nunca o valor.
 * Sem BANK_ENABLED devolve o estado desligado sem chamar a rede.
 */
export function useBankCredentials() {
  const [status, setStatus] = useState<BankCredentialsStatus | null>(null)
  const [loading, setLoading] = useState(BANK_ENABLED)
  const [error, setError] = useState(false)

  const load = useCallback(async () => {
    if (!BANK_ENABLED) return
    try {
      const next = await getBankCredentials()
      setStatus(next)
      setError(false)
    } catch {
      // So o estado de erro: o motivo e o texto do servidor nao vao para a tela.
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return { status, loading, error, reload: load }
}
