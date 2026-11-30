import { useState, type FormEvent } from 'react'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Notice } from '@/components/ui/notice'
import { useReadOnly } from '@/hooks/useReadOnly'
import { saveBankCredentials, BankCredentialsError, type BankCredentialsReason, type BankCredentialsStatus } from '@/services/bank.service'

// Mensagens fixas em português: o texto cru do servidor ou da Pluggy nunca vai para a tela.
const SAVE_FAIL: Record<BankCredentialsReason, string> = {
  invalido: 'Confira o Client ID e o Client Secret e tente de novo.',
  recusado: 'A Pluggy não aceitou essas credenciais. Confira e tente de novo.',
  limite: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.',
  indisponivel: 'Não foi possível salvar agora. Tente de novo mais tarde.',
  falhou: 'Não foi possível salvar. Tente de novo.',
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

  if (!status) return null

  if (status.source === 'ambiente') {
    return <p className="text-xs font-normal text-muted-foreground">O banco do casal já usa a configuração do servidor.</p>
  }

  if (status.source === 'grupo') {
    const date = savedOn(status.updatedAt)
    return (
      <div className="space-y-2">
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
  )
}
