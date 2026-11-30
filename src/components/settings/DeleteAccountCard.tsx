import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth'
import { Trash2, UserX } from 'lucide-react'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Notice } from '@/components/ui/notice'
import { Sheet } from '@/components/ui/sheet'
import { useAuth } from '@/contexts/AuthContext'
import { auth } from '@/lib/firebase'
import { deleteAccount, getAccountScenario, type AccountScenario } from '@/services/account.service'

const CONFIRM_TEXT = 'APAGAR'
const FAIL = 'Não foi possível apagar a conta. Tente de novo.'
const FAIL_PASSWORD = 'A senha não bate. Confere aí?'
const FAIL_NETWORK = 'Sem conexão. Confira a internet e tente de novo.'

// Codigos do Firebase Auth e motivos do servico viram mensagem fixa; o detalhe do erro nao aparece.
function failText(err: unknown): string {
  const { code, reason } = (err ?? {}) as { code?: unknown; reason?: unknown }
  if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') return FAIL_PASSWORD
  if (code === 'auth/network-request-failed' || reason === 'rede') return FAIL_NETWORK
  return FAIL
}

/**
 * Cartão "Conta" (D-10): a própria pessoa apaga a conta, com reautenticação por senha e o texto
 * APAGAR. O cenário vem do servidor; bloqueado (conta do dono), erro ou carregando não mostram nada.
 */
export function DeleteAccountCard() {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const [scenario, setScenario] = useState<AccountScenario | null>(null)
  const [open, setOpen] = useState(false)
  // A senha existe so neste campo ate o envio; o envio limpa os dois campos de imediato.
  const [password, setPassword] = useState('')
  const [confirmText, setConfirmText] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getAccountScenario()
      .then((info) => {
        if (!cancelled) setScenario(info.scenario)
      })
      .catch(() => {
        if (!cancelled) setScenario('bloqueado')
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (scenario === null || scenario === 'bloqueado') return null

  const ready = password.length > 0 && confirmText === CONFIRM_TEXT

  const close = () => {
    if (busy) return
    setOpen(false)
    setPassword('')
    setConfirmText('')
    setFailure(null)
  }

  const remove = async (secret: string) => {
    try {
      const current = auth?.currentUser
      const email = current?.email ?? user?.username
      if (!current || !email) throw new Error('sem sessao')
      await reauthenticateWithCredential(current, EmailAuthProvider.credential(email, secret))
      // Token novo, com o horario do login recem-feito, antes de o servidor conferir.
      await current.getIdToken(true)
      await deleteAccount()
    } catch (err) {
      setFailure(failText(err))
      setBusy(false)
      return
    }
    // Servidor aceitou: sair cancela o push e limpa os dados do aparelho.
    await signOut()
    navigate('/')
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy || !ready) return
    const secret = password
    setPassword('')
    setConfirmText('')
    setFailure(null)
    setBusy(true)
    void remove(secret)
  }

  return (
    <SettingsCard id="conta" icon={UserX} title="Conta" subtitle="Apagar a conta e os seus dados">
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-surface-2 px-4 py-3 text-left text-base font-bold text-danger-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <Trash2 className="h-5 w-5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1">Apagar minha conta</span>
      </button>

      <Sheet open={open} onClose={close} title="Apagar minha conta">
        <form onSubmit={submit} className="mt-4 space-y-3" autoComplete="off">
          <p className="text-base font-bold leading-snug">Isso não tem volta.</p>
          <div className="space-y-1">
            <Label htmlFor="apagar-senha">Sua senha</Label>
            <Input
              id="apagar-senha"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              disabled={busy}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="apagar-confirma">Digite APAGAR</Label>
            <Input
              id="apagar-confirma"
              type="text"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              disabled={busy}
            />
          </div>
          {failure ? <Notice tone="danger">{failure}</Notice> : null}
          <Button
            type="submit"
            variant="destructive"
            size="lg"
            className="h-auto min-h-14 w-full whitespace-normal px-4 py-2"
            disabled={!ready || busy}
            aria-busy={busy}
          >
            Apagar minha conta para sempre
          </Button>
        </form>
      </Sheet>
    </SettingsCard>
  )
}
