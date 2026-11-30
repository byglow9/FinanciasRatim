import { useEffect, useState } from 'react'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { Copy, Heart, Mail, Share2, UserPlus, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { Sheet } from '@/components/ui/sheet'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { ApiError } from '@/lib/api'
import {
  cancelInvite,
  createInvite,
  listInvites,
  type CreatedInvite,
  type InviteKind,
  type InviteList,
} from '@/services/invite.service'
import { cn } from '@/lib/utils'

// Mensagens fixas em portugues: o corpo de erro do servidor nunca vai para a tela.
const FAIL_LOAD = 'Não foi possível carregar os convites. Confira a conexão e tente de novo.'
const FAIL_CREATE = 'Não foi possível criar o convite. Tente de novo.'
const FAIL_CANCEL = 'Não foi possível cancelar o convite. Tente de novo.'
const MSG_COPIED = 'Link copiado.'
const MSG_COPY_FAILED = 'Não foi possível copiar. Selecione o link e copie à mão.'

const ROW =
  'flex h-14 w-full items-center gap-3 rounded-2xl bg-surface-2 px-4 text-left text-base font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'

const KIND_LABEL: Record<InviteKind, string> = {
  grupo: 'Convite para um grupo novo',
  parceiro: 'Convite para o seu par',
}

type Load = { status: 'loading' } | { status: 'hidden' } | { status: 'error' } | { status: 'ready'; data: InviteList }

function InviteRow({
  icon: Icon,
  label,
  busy,
  onClick,
}: {
  icon: LucideIcon
  label: string
  busy: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-disabled={busy ? true : undefined}
      onClick={onClick}
      className={cn(ROW, busy && 'cursor-not-allowed opacity-60')}
    >
      <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{label}</span>
    </button>
  )
}

/**
 * Convites nas Configuracoes (D-02, D-03). O dono gera o link de um grupo novo; o criador de um grupo
 * em casal gera o link do par. O link aparece uma unica vez, numa folha, e o token so existe em estado
 * de memoria enquanto ela esta aberta: ao fechar some. A lista de pendentes nunca traz o token.
 */
export function InvitesCard() {
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [created, setCreated] = useState<CreatedInvite | null>(null)
  const [copyNote, setCopyNote] = useState<string | null>(null)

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

  const create = async (kind: InviteKind) => {
    if (busy !== null) return
    setBusy(kind)
    setFeedback(null)
    try {
      const made = await createInvite(kind)
      setCopyNote(null)
      setCreated(made)
    } catch {
      setFeedback(FAIL_CREATE)
    } finally {
      setBusy(null)
    }
    refresh()
  }

  const cancel = async (id: string) => {
    if (busy !== null) return
    setBusy(id)
    setFeedback(null)
    try {
      await cancelInvite(id)
    } catch {
      setFeedback(FAIL_CANCEL)
    } finally {
      setBusy(null)
    }
    refresh()
  }

  const closeSheet = () => {
    setCreated(null)
    setCopyNote(null)
  }

  const link = created ? `${window.location.origin}/convite#${created.token}` : ''

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopyNote(MSG_COPIED)
    } catch {
      setCopyNote(MSG_COPY_FAILED)
    }
  }

  const share = async () => {
    try {
      await navigator.share({ title: 'Convite para o Coinc', url: link })
    } catch {
      // pessoa cancelou o compartilhamento ou o aparelho recusou: o link segue na folha
    }
  }

  if (load.status === 'loading' || load.status === 'hidden') return null

  if (load.status === 'error') {
    return (
      <SettingsCard id="convites" icon={Mail} title="Convites" subtitle="Links de cadastro de uso único">
        <Notice
          tone="danger"
          action={
            <Button type="button" variant="outline" size="sm" onClick={retry}>
              Tentar de novo
            </Button>
          }
        >
          {FAIL_LOAD}
        </Notice>
      </SettingsCard>
    )
  }

  const { canInviteGroup, canInvitePartner } = load.data
  const pending = load.data.invites ?? []
  if (!canInviteGroup && !canInvitePartner && pending.length === 0) return null

  return (
    <SettingsCard id="convites" icon={Mail} title="Convites" subtitle="Links de cadastro de uso único">
      {canInviteGroup ? (
        <InviteRow
          icon={UserPlus}
          label="Convidar para um grupo novo"
          busy={busy !== null}
          onClick={() => void create('grupo')}
        />
      ) : null}
      {canInvitePartner ? (
        <InviteRow icon={Heart} label="Convidar meu par" busy={busy !== null} onClick={() => void create('parceiro')} />
      ) : null}

      {pending.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-bold text-muted-foreground">Pendentes</p>
          <ul className="space-y-2">
            {pending.map((p) => (
              <li key={p.id} className="flex items-center gap-3 rounded-2xl bg-surface-2 py-1 pl-4 pr-1">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-bold leading-snug">{KIND_LABEL[p.kind]}</p>
                  <p className="text-xs font-normal text-muted-foreground">
                    Vale até {format(new Date(p.expiresAt), "dd/MM 'às' HH:mm", { locale: ptBR })}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Cancelar ${KIND_LABEL[p.kind].toLowerCase()}`}
                  aria-disabled={busy !== null ? true : undefined}
                  onClick={() => void cancel(p.id)}
                  className={cn(
                    'inline-flex h-11 shrink-0 items-center justify-center gap-1 rounded-full px-3 text-xs font-bold text-danger-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    busy !== null && 'cursor-not-allowed opacity-60',
                  )}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                  Cancelar
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {feedback ? <Notice tone="danger">{feedback}</Notice> : null}

      <Sheet open={created !== null} onClose={closeSheet} title="Seu link de convite">
        {created ? (
          <div className="mt-2 space-y-3">
            <p className="text-base font-bold leading-snug">
              {created.kind === 'grupo' ? 'Link para um grupo novo' : 'Link para o seu par'}
            </p>
            <p className="text-xs font-normal text-muted-foreground">
              Este link aparece só agora. Vale uma vez e expira em 7 dias. Copie e envie para a pessoa.
            </p>
            <p className="select-all break-all rounded-2xl bg-inset p-3 text-xs font-normal" data-testid="invite-link">
              {link}
            </p>
            <div className="flex gap-2">
              <Button type="button" size="lg" className="flex-1 px-4" onClick={() => void copy()} data-autofocus="">
                <Copy className="mr-2 h-5 w-5" aria-hidden="true" />
                Copiar link
              </Button>
              {typeof navigator !== 'undefined' && typeof navigator.share === 'function' ? (
                <Button type="button" variant="outline" size="lg" className="flex-1 px-4" onClick={() => void share()}>
                  <Share2 className="mr-2 h-5 w-5" aria-hidden="true" />
                  Compartilhar
                </Button>
              ) : null}
            </div>
            {copyNote ? (
              <p role="status" className="text-xs font-normal text-muted-foreground">
                {copyNote}
              </p>
            ) : null}
          </div>
        ) : null}
      </Sheet>
    </SettingsCard>
  )
}
