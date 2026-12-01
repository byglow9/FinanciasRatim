import type { ReactNode } from 'react'
import { formatDistanceStrict } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { CircleAlert, LogOut } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useArea } from '@/contexts/AreaContext'
import { useAuth } from '@/contexts/AuthContext'
import { useBankFreshness } from '@/hooks/useBankFreshness'
import { hasInviteContent, useInviteList } from '@/hooks/useInviteList'
import { useNow } from '@/hooks/useNow'
import { useHashReveal } from '@/hooks/useSectionReveal'
import { useSettingsSummary } from '@/hooks/useSettingsSummary'
import { AccountsCard } from '@/components/settings/AccountsCard'
import { AppCard } from '@/components/settings/AppCard'
import { AppearanceCard } from '@/components/settings/AppearanceCard'
import { BankConnections } from '@/components/settings/BankConnections'
import { CategoriesCard } from '@/components/settings/CategoriesCard'
import { CycleIncomeCard } from '@/components/settings/CycleIncomeCard'
import { DeleteAccountCard } from '@/components/settings/DeleteAccountCard'
import { InvitesCard } from '@/components/settings/InvitesCard'
import { NotificationsCard } from '@/components/settings/NotificationsCard'
import { SettingsIndex } from '@/components/settings/SettingsIndex'
import { SettingsSubview } from '@/components/settings/SettingsSubview'
import { VintemToneCard } from '@/components/settings/VintemToneCard'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { VintemEmpty } from '@/components/vintem/VintemEmpty'
import { SETTINGS_TITLES, settingsViewOf, type SettingsViewId } from '@shared/core/settingsViews.js'

/**
 * Configurações em índice com sub-telas (UI-SPEC S5 e S6, D-15, CENT-05). `/configuracoes` é o índice e a
 * âncora na URL abre a sub-tela, com o cartão de sempre: #ciclo, #categorias, #contas, #bancos,
 * #vintem, #aparencia, #notificacoes, #convites (só para quem pode convidar) e #aplicativo, na ordem de
 * SETTINGS_GROUPS. Os links antigos continuam valendo. #conta é a última linha do índice, apagar a conta
 * (não aparece para o dono). O limite por categoria só se edita em Categorias (D-21).
 */
export function SettingsPage() {
  const { settingsStatus, reloadSettings } = useArea()
  const { signOut } = useAuth()
  const { items } = useBankFreshness()
  const now = useNow(60_000)
  // Uma leitura de convites por visita: decide a linha e alimenta o cartao.
  const invites = useInviteList()
  const { hash, state } = useLocation()
  const navigate = useNavigate()

  // Convites sem nada para mostrar (nao permitido ou sem servidor) nunca vira tela vazia: fica o indice.
  const asked = settingsViewOf(hash)
  const noInvites = !hasInviteContent(invites.load)
  const view = asked === 'convites' && invites.load.status !== 'loading' && noInvites ? null : asked

  // So o indice usa o destaque da ancora (#conta); cada sub-tela cuida do proprio foco.
  useHashReveal(undefined, settingsStatus === 'ready' && view === null)

  // Dado mais antigo entre as conexões: a legenda não promete frescor que alguma conexão não tem.
  const dates = items.flatMap((item) => (item.updatedAt ? [item.updatedAt] : []))
  const oldest = dates.length > 0 ? dates.reduce((a, b) => (a.getTime() <= b.getTime() ? a : b)) : null
  const bankAge = oldest ? formatDistanceStrict(oldest, now, { locale: ptBR }) : null
  const bankSubtitle = bankAge ? `MeuPluggy · Atualizado há ${bankAge}` : 'MeuPluggy'
  const { profile, values } = useSettingsSummary({
    bankUpdated: bankAge ? `Atualizado há ${bankAge}` : null,
    invites,
  })

  const header = (
    <div>
      <h1 className="font-display text-[28px] font-bold leading-tight">Configurações</h1>
      <p className="text-xs font-normal text-muted-foreground">Ciclo, categorias, bancos e aparência</p>
    </div>
  )

  // CR-01: nenhum cartao editavel fora de 'ready' (carregando = esqueleto neutro; erro = nova tentativa).
  if (settingsStatus === 'loading') {
    return (
      <div className="mx-auto w-full max-w-[480px] space-y-4 md:max-w-[560px]">
        {header}
        <div className="space-y-4" aria-hidden="true">
          {[144, 224, 112, 144].map((h, i) => (
            <div key={`${i}-${h}`} className="anim-pulse rounded-[22px] bg-card" style={{ height: h }} />
          ))}
        </div>
        <span className="sr-only">Carregando suas configurações</span>
      </div>
    )
  }

  if (settingsStatus === 'error') {
    return (
      <div className="mx-auto w-full max-w-[480px] space-y-4 md:max-w-[560px]">
        {header}
        <VintemEmpty pose="surpreso" />
        <Notice
          tone="danger"
          icon={CircleAlert}
          title="Não foi possível carregar suas configurações."
          action={
            <Button type="button" variant="outline" size="sm" onClick={() => void reloadSettings()}>
              Tentar de novo
            </Button>
          }
        >
          Confira a conexão e tente de novo.
        </Notice>
      </div>
    )
  }

  // Cada cartao so e montado na propria sub-tela.
  const cards: Record<SettingsViewId, ReactNode> = {
    ciclo: <CycleIncomeCard />,
    categorias: <CategoriesCard />,
    contas: <AccountsCard />,
    bancos: <BankConnections subtitle={bankSubtitle} />,
    vintem: <VintemToneCard />,
    aparencia: <AppearanceCard />,
    notificacoes: <NotificationsCard />,
    convites: <InvitesCard invites={invites} />,
    aplicativo: <AppCard />,
  }

  // Aberta pelo indice, voltar desfaz a navegacao; por link direto, troca a entrada pelo indice.
  const back = () => {
    if ((state as { fromIndex?: boolean } | null)?.fromIndex) navigate(-1)
    else navigate('/configuracoes', { replace: true })
  }

  return (
    <div className="mx-auto w-full max-w-[480px] space-y-4 md:max-w-[560px]">
      {view === null ? (
        <>
          {header}
          <SettingsIndex profile={profile} values={values} hidden={noInvites ? ['convites'] : []} />
          <button
            type="button"
            onClick={() => void signOut()}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-btn text-base font-bold text-danger-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <LogOut className="h-5 w-5" aria-hidden="true" />
            Sair da conta
          </button>
        </>
      ) : (
        <SettingsSubview key={view} title={SETTINGS_TITLES[view]} onBack={back}>
          {view === 'convites' && invites.load.status === 'loading' ? (
            <div className="anim-pulse h-36 rounded-card bg-card" aria-hidden="true" />
          ) : (
            cards[view]
          )}
        </SettingsSubview>
      )}

      {/* Sempre montado na mesma posicao: o cenario de exclusao e consultado uma vez por visita. */}
      <div hidden={view !== null}>
        <DeleteAccountCard />
      </div>
    </div>
  )
}
