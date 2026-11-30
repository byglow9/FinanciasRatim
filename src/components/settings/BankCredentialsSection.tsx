import { useState, type FormEvent } from 'react'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Notice } from '@/components/ui/notice'
import { Sheet } from '@/components/ui/sheet'
import { useReadOnly } from '@/hooks/useReadOnly'
import {
  BankCredentialsError,
  removeBankCredentials,
  saveBankCredentials,
  type BankCredentialsReason,
  type BankCredentialsStatus,
} from '@/services/bank.service'
import { cn } from '@/lib/utils'

// Mensagens fixas em português: o texto cru do servidor ou da Pluggy nunca vai para a tela.
const SAVE_FAIL: Record<BankCredentialsReason, string> = {
  invalido: 'Confira o Client ID e o Client Secret e tente de novo.',
  recusado: 'A Pluggy não aceitou essas credenciais. Confira e tente de novo.',
  limite: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.',
  indisponivel: 'Não foi possível salvar agora. Tente de novo mais tarde.',
  falhou: 'Não foi possível salvar. Tente de novo.',
}

const REMOVE_FAIL = 'Não foi possível remover as credenciais. Tente de novo.'

const LINK =
  'underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'

/** Passo a passo do MeuPluggy, numa seção que abre e fecha. */
function Steps({ defaultOpen }: { defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="space-y-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="pluggy-passos"
        onClick={() => setOpen((v) => !v)}
        className="flex h-11 w-full items-center justify-between rounded-2xl bg-surface-2 px-4 text-left text-base font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <span>Como conseguir as credenciais</span>
        <ChevronDown className={cn('h-5 w-5 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      <Collapsible open={open} id="pluggy-passos">
        <div className="space-y-2 pt-1">
          <ol className="list-decimal space-y-1 pl-5 text-xs font-normal text-muted-foreground">
            <li>
              Crie a sua conta em{' '}
              <a href="https://meu.pluggy.ai" target="_blank" rel="noopener noreferrer" className={LINK}>
                meu.pluggy.ai
              </a>{' '}
              e autorize o seu banco.
            </li>
            <li>
              Entre em{' '}
              <a href="https://dashboard.pluggy.ai" target="_blank" rel="noopener noreferrer" className={LINK}>
                dashboard.pluggy.ai
              </a>{' '}
              com a mesma conta e ative o conector MeuPluggy.
            </li>
            <li>
              Crie uma aplicação e copie o Client ID e o Client Secret. O secret aparece uma vez só; se perder, gere
              outro.
            </li>
            <li>Cole os dois aqui e toque em Salvar.</li>
            <li>Toque em Conectar banco. Faça isso uma vez por banco.</li>
          </ol>
          <p className="text-xs font-normal text-muted-foreground">
            Lembre: é para uso pessoal, vale até 5 conexões e a autorização dura 1 ano.
          </p>
        </div>
      </Collapsible>
    </div>
  )
}

interface BankCredentialsSectionProps {
  /** Estado vindo do servidor; nulo enquanto carrega ou se a leitura falhou. */
  status: BankCredentialsStatus | null
  /** Lê o estado de novo depois de salvar. */
  onChanged: () => Promise<void> | void
}

/** Formata a data de gravação, ex.: "30 de novembro de 2026". */
function savedOn(updatedAt: string | null): string | null {
  if (!updatedAt) return null
  const d = new Date(updatedAt)
  if (Number.isNaN(d.getTime())) return null
  return format(d, "d 'de' MMMM 'de' yyyy", { locale: ptBR })
}

export function BankCredentialsSection({ status, onChanged }: BankCredentialsSectionProps) {
  const { guard } = useReadOnly()
  // O secret existe só neste campo até o envio; o envio limpa os dois campos de imediato.
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [confirmingRemoval, setConfirmingRemoval] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [removeFailed, setRemoveFailed] = useState(false)

  if (!status) return null

  if (status.source === 'ambiente') {
    return (
      <p className="text-xs font-normal text-muted-foreground">O banco do casal já usa a configuração do servidor.</p>
    )
  }

  const confirmRemoval = () => {
    if (guard('editar')) return
    if (removing) return
    setRemoving(true)
    setRemoveFailed(false)
    void removeBankCredentials()
      .then(async () => {
        setConfirmingRemoval(false)
        setSaved(false)
        await onChanged()
      })
      .catch(() => setRemoveFailed(true))
      .finally(() => setRemoving(false))
  }

  if (status.source === 'grupo') {
    const date = savedOn(status.updatedAt)
    return (
      <div className="space-y-3">
        <div className="space-y-1">
          <p className="text-base font-bold leading-snug">Credenciais da Pluggy salvas</p>
          <p className="text-xs font-normal text-muted-foreground">
            {date ? `Configurado em ${date}.` : 'Configurado.'}
          </p>
          {saved ? (
            <p role="status" className="text-xs font-normal text-muted-foreground">
              Credenciais salvas.
            </p>
          ) : null}
        </div>
        <Steps defaultOpen={false} />
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={() => {
            if (guard('editar')) return
            setRemoveFailed(false)
            setConfirmingRemoval(true)
          }}
        >
          Remover credenciais
        </Button>
        <Sheet
          open={confirmingRemoval}
          onClose={() => {
            if (!removing) setConfirmingRemoval(false)
          }}
          title="Remover credenciais"
        >
          <div className="mt-4 space-y-3">
            <p className="text-base font-bold leading-snug">
              Isso desconecta os bancos deste grupo. Os lançamentos já importados continuam.
            </p>
            {removeFailed ? <Notice tone="danger">{REMOVE_FAIL}</Notice> : null}
            <div className="flex gap-2">
              <Button
                type="button"
                variant="destructive"
                size="lg"
                className="flex-1 px-4"
                onClick={confirmRemoval}
                disabled={removing}
                aria-busy={removing}
              >
                Remover
              </Button>
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="flex-1 px-4"
                onClick={() => setConfirmingRemoval(false)}
                disabled={removing}
                data-autofocus=""
              >
                Manter
              </Button>
            </div>
          </div>
        </Sheet>
      </div>
    )
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (guard('editar')) return
    if (saving) return
    const id = clientId.trim()
    const secret = clientSecret.trim()
    if (!id || !secret) {
      setFailure(SAVE_FAIL.invalido)
      return
    }
    // Limpa os campos antes de qualquer espera: nada do segredo fica em estado depois do envio.
    setClientId('')
    setClientSecret('')
    setFailure(null)
    setSaving(true)
    void saveBankCredentials(id, secret)
      .then(async () => {
        setSaved(true)
        await onChanged()
      })
      .catch((err: unknown) => {
        setFailure(SAVE_FAIL[err instanceof BankCredentialsError ? err.reason : 'falhou'])
      })
      .finally(() => setSaving(false))
  }

  return (
    <div className="space-y-3">
      <p className="text-xs font-normal text-muted-foreground">
        Conectar banco é opcional. Sem isso, o Coinc funciona só com lançamentos manuais.
      </p>
      <Steps defaultOpen />
      <form onSubmit={submit} className="space-y-3" autoComplete="off">
        <div className="space-y-1">
          <Label htmlFor="pluggy-client-id">Client ID</Label>
          <Input
            id="pluggy-client-id"
            type="text"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            disabled={saving}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="pluggy-client-secret">Client Secret</Label>
          <Input
            id="pluggy-client-secret"
            type="password"
            value={clientSecret}
            onChange={(e) => setClientSecret(e.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            disabled={saving}
          />
        </div>
        {failure ? <Notice tone="danger">{failure}</Notice> : null}
        <Button type="submit" className="w-full" disabled={saving} aria-busy={saving}>
          Salvar
        </Button>
      </form>
    </div>
  )
}
