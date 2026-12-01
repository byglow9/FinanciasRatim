import { useState } from 'react'
import { useArea } from '@/contexts/AreaContext'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { Sheet } from '@/components/ui/sheet'
import { useToast } from '@/components/ui/toast'
import { DayPicker } from '@/components/settings/DayPicker'
import { isRuleError } from '@/lib/errors'
import { setPaySchedule } from '@shared/core/limits.js'
import type { PersonType } from '@/types'

const SAVE_FAILED = 'Não foi possível salvar. Confira a conexão e tente de novo.'

// O núcleo lança mensagens sem acento; a tela mostra o mesmo erro em português correto.
const CORE_ERRORS: Record<string, string> = {
  'Dia do salario invalido': 'Dia do salário inválido. Escolha um dia de 1 a 31.',
  'Dias de pagamento iguais': 'Escolha dois dias diferentes.',
}

function coreMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : ''
  return CORE_ERRORS[message] ?? 'Valor inválido. Confira e tente de novo.'
}

/** Dia sugerido para o 2º pagamento: 15 dias depois do 1º, dando a volta em 31. */
function suggestedSecondDay(firstDay: number): number {
  return ((firstDay - 1 + 15) % 31) + 1
}

interface PayDaysSheetProps {
  open: boolean
  onClose: () => void
  person: PersonType
  // Perfil do parceiro: nada é gravado.
  locked: boolean
}

/**
 * Folha "Dias de pagamento": o 1º é o dia atual do salário e a pessoa escolhe o 2º. Quem abre
 * troca a `key` a cada abertura, para o rascunho voltar ao valor inicial.
 */
export function PayDaysSheet({ open, onClose, person, locked }: PayDaysSheetProps) {
  const { personConfigFor, updatePersonConfig } = useArea()
  const { show } = useToast()
  const config = personConfigFor(person)

  const [secondDraft, setSecondDraft] = useState(
    () => config.secondPay?.day ?? suggestedSecondDay(config.salaryDay)
  )
  const [error, setError] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)

  const pickDay = (day: number) => {
    setSecondDraft(day)
    setError(null)
    setFailed(false)
  }

  const save = async () => {
    if (locked || saving) return
    // Pré-validação sobre o snapshot, só para mostrar o erro sob o campo antes de gravar.
    try {
      setPaySchedule(config, config.salaryDay, secondDraft)
    } catch (err) {
      setError(coreMessage(err))
      return
    }
    setSaving(true)
    setError(null)
    setFailed(false)
    try {
      // WR-01: o atualizador refaz a regra sobre o documento atual (a transação pode repeti-lo).
      await updatePersonConfig(person, (cur) => setPaySchedule(cur, cur.salaryDay, secondDraft))
    } catch (err) {
      setSaving(false)
      if (isRuleError(err)) setError(coreMessage(err))
      else setFailed(true)
      return
    }
    setSaving(false)
    onClose()
    show('Salvo')
  }

  return (
    <Sheet open={open} onClose={onClose} title="Dias de pagamento">
      <p className="mt-3 text-base font-normal">
        1º pagamento: dia {config.salaryDay}, o dia atual do salário.
      </p>
      <p className="text-xs font-normal text-muted-foreground">O mês começa no 1º pagamento.</p>
      <p className="mt-3 text-base font-bold">Escolha o dia do 2º pagamento</p>
      <DayPicker value={secondDraft} onChange={pickDay} />
      {error ? (
        <p role="alert" className="mt-3 text-xs font-normal text-danger-ink">
          {error}
        </p>
      ) : null}
      {failed ? (
        <Notice tone="danger" className="mt-3">
          {SAVE_FAILED}
        </Notice>
      ) : null}
      <Button
        type="button"
        size="lg"
        className="mt-3 w-full"
        onClick={() => void save()}
        disabled={saving || locked}
        aria-busy={saving}
      >
        Salvar dias de pagamento
      </Button>
    </Sheet>
  )
}
