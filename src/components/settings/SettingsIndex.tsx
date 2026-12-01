import {
  Bell,
  ChevronRight,
  CreditCard,
  Landmark,
  LayoutGrid,
  Mail,
  MessageCircle,
  Palette,
  Smartphone,
  User,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { IconCircle } from '@/components/ui/icon-circle'
import type { SettingsProfile, SettingsValues } from '@/hooks/useSettingsSummary'
import { SETTINGS_GROUPS, SETTINGS_TITLES, type SettingsViewId } from '@shared/core/settingsViews.js'

const ICONS: Record<SettingsViewId, LucideIcon> = {
  ciclo: Wallet,
  categorias: LayoutGrid,
  contas: CreditCard,
  bancos: Landmark,
  vintem: MessageCircle,
  aparencia: Palette,
  notificacoes: Bell,
  convites: Mail,
  aplicativo: Smartphone,
}

interface SettingsIndexProps {
  profile: SettingsProfile
  values: SettingsValues
  /** Linhas que esta conta nao ve; um grupo sem linha some junto com o titulo. */
  hidden: readonly SettingsViewId[]
}

/**
 * Indice de Configuracoes: perfil e uma linha por sub-tela, em grupos. Cada linha e um link para a
 * ancora da sub-tela; `fromIndex` faz o voltar da sub-tela desfazer esta navegacao.
 */
export function SettingsIndex({ profile, values, hidden }: SettingsIndexProps) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 rounded-card bg-card p-4">
        <IconCircle icon={User} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-bold leading-snug">{profile.name}</p>
          <p className="truncate text-xs font-normal text-muted-foreground">{profile.email}</p>
          {profile.mode ? <p className="truncate text-xs font-normal text-muted-foreground">{profile.mode}</p> : null}
        </div>
      </div>

      {SETTINGS_GROUPS.map((group) => {
        const views = group.views.filter((id) => !hidden.includes(id))
        if (views.length === 0) return null
        return (
          <div key={group.id} className="space-y-2">
            {group.title ? (
              <h2 className="px-4 text-xs font-bold uppercase text-muted-foreground">{group.title}</h2>
            ) : null}
            <ul className="overflow-hidden rounded-card bg-card">
              {views.map((id) => {
                const Icon = ICONS[id]
                const value = values[id]
                return (
                  <li key={id}>
                    <Link
                      to={`/configuracoes#${id}`}
                      state={{ fromIndex: true }}
                      className="flex min-h-14 w-full items-center gap-3 px-4 py-2 transition-colors hover:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base font-bold">{SETTINGS_TITLES[id]}</span>
                        {value ? (
                          <span className="block truncate text-xs font-normal text-muted-foreground">{value}</span>
                        ) : null}
                      </span>
                      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </Link>
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
    </div>
  )
}
