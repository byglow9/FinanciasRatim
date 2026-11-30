import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { PersonType } from '@/types'
import { clearHouseholdCache, getHousehold } from '@/services/household.service'
import { genderFor, isSolo } from '@shared/core/household.js'
import type { Household } from '@shared/core/household.js'
import { useAuth } from './AuthContext'

// Perfil do grupo no cliente (fase 8, D-04 e D-06): modo (sozinho ou casal) e genero de cada pessoa.
// household nulo com status ready e o casal legado (sem households/{hid}). Erro de rede fica em
// 'error' e nunca vira legado: rede ruim nao pode trocar o genero de quem usa o app.
export type HouseholdStatus = 'loading' | 'ready' | 'error'

interface HouseholdContextType {
  household: Household | null
  isSolo: boolean
  status: HouseholdStatus
  // Genero de quem le, para o seletor de falas: m, f ou nulo (neutro). Enquanto o perfil nao esta
  // pronto devolve nulo: so falas sem genero, nunca uma fala no genero errado.
  genderOf: (person: PersonType | null | undefined) => 'm' | 'f' | null
  // Le o perfil de novo, sem o cache.
  refresh: () => Promise<void>
}

const HouseholdContext = createContext<HouseholdContextType | undefined>(undefined)

export function HouseholdProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const [household, setHousehold] = useState<Household | null>(null)
  const [status, setStatus] = useState<HouseholdStatus>('loading')
  const loadId = useRef(0)
  const uid = user?.uid
  const hid = user?.hid

  const load = useCallback(async (force: boolean) => {
    const id = ++loadId.current
    try {
      const loaded = await getHousehold({ force })
      if (id !== loadId.current) return
      setHousehold(loaded)
      setStatus('ready')
    } catch {
      // Sem registrar valores: so o estado de erro.
      if (id !== loadId.current) return
      setHousehold(null)
      setStatus('error')
    }
  }, [])

  useEffect(() => {
    if (!uid) {
      // Sem usuario o estado fica limpo e qualquer leitura em andamento perde o efeito.
      loadId.current++
      clearHouseholdCache()
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setHousehold(null)
      setStatus('loading')
      return
    }
    setStatus('loading')
    void load(false)
  }, [uid, hid, load])

  const refresh = useCallback(async () => {
    setStatus('loading')
    await load(true)
  }, [load])

  // Identidade estavel enquanto o perfil nao muda: quem usa em dependencias de hooks nao refaz a toa.
  const genderOf = useCallback(
    (person: PersonType | null | undefined) => (status === 'ready' ? genderFor(person, household) : null),
    [status, household]
  )

  const value = useMemo<HouseholdContextType>(
    () => ({ household, isSolo: isSolo(household), status, genderOf, refresh }),
    [household, status, genderOf, refresh]
  )

  return <HouseholdContext.Provider value={value}>{children}</HouseholdContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useHousehold() {
  const ctx = useContext(HouseholdContext)
  if (!ctx) throw new Error('useHousehold must be used within HouseholdProvider')
  return ctx
}
