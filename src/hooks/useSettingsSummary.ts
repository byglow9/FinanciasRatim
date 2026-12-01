import { useArea } from '@/contexts/AreaContext'
import { useAuth } from '@/contexts/AuthContext'
import { useCycle } from '@/contexts/CycleContext'
import { useHousehold } from '@/contexts/HouseholdContext'
import type { InviteListState } from '@/hooks/useInviteList'
import { usePwaInstall } from '@/hooks/usePwaInstall'
import { useTheme } from '@/hooks/useTheme'
import { vintemToneOf, type VintemTone } from '@/types'
import { categoryKind } from '@shared/core/categories.js'
import type { SettingsViewId } from '@shared/core/settingsViews.js'
import type { ThemePref } from '@shared/core/theme.js'

export interface SettingsProfile {
  name: string
  email: string
  /** `null` enquanto o perfil do grupo nao chegou (ou falhou): nunca se chuta o modo. */
  mode: 'Sozinho' | 'Em casal' | null
}

/** Estado curto de cada linha do indice. Sem chave = linha sem segunda linha. */
export type SettingsValues = Partial<Record<SettingsViewId, string>>

const TONE_NAMES: Record<VintemTone, string> = { suave: 'Suave', direto: 'Direto', 'sem-filtro': 'Sem filtro' }
const THEME_NAMES: Record<ThemePref, string> = { auto: 'Automático', claro: 'Claro', escuro: 'Escuro' }

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * Resumo do indice de Configuracoes. So junta o que a pagina ja tem em memoria: nao chama servico
 * nenhum nem faz leitura nova. Cartoes e Avisos ficam sem valor (mostrar estado exigiria leitura).
 */
export function useSettingsSummary({
  bankUpdated,
  invites,
}: {
  bankUpdated: string | null
  invites: InviteListState
}): { profile: SettingsProfile; values: SettingsValues } {
  const { settings, categoryDefs, personConfigFor } = useArea()
  const { user } = useAuth()
  const { viewPerson } = useCycle()
  const { isSolo, status } = useHousehold()
  const { pref } = useTheme()
  const { isStandalone } = usePwaInstall()

  const profile: SettingsProfile = {
    name: user?.person === 'ela' ? settings.tabNames.area2 : settings.tabNames.area1,
    email: user?.username ?? '',
    mode: status === 'ready' ? (isSolo ? 'Sozinho' : 'Em casal') : null,
  }

  const expenses = categoryDefs.filter((d) => !d.archived && categoryKind(d) === 'gasto').length
  const pending = invites.load.status === 'ready' ? (invites.load.data.invites?.length ?? 0) : 0

  const { salaryDay, secondPay } = personConfigFor(viewPerson)

  const values: SettingsValues = {
    ciclo: secondPay ? `Dias ${salaryDay} e ${secondPay.day}` : `Dia ${salaryDay}`,
    categorias: plural(expenses, 'categoria de gasto', 'categorias de gasto'),
    vintem: TONE_NAMES[vintemToneOf(settings)],
    aparencia: THEME_NAMES[pref],
  }
  if (bankUpdated) values.bancos = bankUpdated
  if (pending > 0) values.convites = plural(pending, 'pendente', 'pendentes')
  if (isStandalone) values.aplicativo = 'Já está na tela inicial'

  return { profile, values }
}
