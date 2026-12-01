import { useState } from 'react'
import { useArea } from '@/contexts/AreaContext'
import { useCycle } from '@/contexts/CycleContext'
import { useLimitAlerts } from '@/contexts/LimitAlertsContext'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { SegmentedControl } from '@/components/ui/segmented-control'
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

// Qual dos dois dias a grade está editando.
type PaySide = 'first' | 'second'

/**
 * Folha "Dias de pagamento": a pessoa diz qual é o 1º e qual é o 2º (D-10). Mudar o 1º muda o ciclo,
 * por isso pede confirmação e regrava os marcadores de aviso (PR-08). Quem abre troca a `key` a cada
 * abertura, para o rascunho voltar ao valor inicial.
 */
export function PayDaysSheet({ open, onClose, person, locked }: PayDaysSheetProps) {
  const { personConfigFor, updatePersonConfig } = useArea()
  const { bumpData } = useCycle()
  const { rekeyForSalaryDay } = useLimitAlerts()
  const { show } = useToast()
  const config = personConfigFor(person)

  // Ligando a opção, abre no 2º (o 1º já é o dia atual); editando, abre no 1º.
  const [side, setSide] = useState<PaySide>(() => (config.secondPay ? 'first' : 'second'))
  const [firstDraft, setFirstDraft] = useState(config.salaryDay)
  const [secondDraft, setSecondDraft] = useState(
    () => config.secondPay?.day ?? suggestedSecondDay(config.salaryDay)
  )
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)

  const pickDay = (day: number) => {
    if (side === 'first') setFirstDraft(day)
    else setSecondDraft(day)
    setConfirming(false)
    setError(null)
    setFailed(false)
  }

  const save = async () => {
    if (locked || saving) return
    const oldDay = config.salaryDay
    setSaving(true)
    setError(null)
    setFailed(false)
    try {
      // WR-01: o atualizador refaz a regra sobre o documento atual (a transação pode repeti-lo).
      await updatePersonConfig(person, (cur) => setPaySchedule(cur, firstDraft, secondDraft))
    } catch (err) {
      setConfirming(false)
      setSaving(false)
      if (isRuleError(err)) setError(coreMessage(err))
      else setFailed(true)
      return
    }
    if (firstDraft !== oldDay) {
      // Melhor-esforço: o contexto de avisos já engole falhas, e o dia novo já está gravado.
      try {
        await rekeyForSalaryDay(person, oldDay, firstDraft)
      } catch {
        // sem efeito sobre o resultado da gravação
      }
      // WR-03: reavalia os avisos DEPOIS do rekey, para nunca correr contra marcadores na chave antiga.
      bumpData()
    }
    setSaving(false)
    onClose()
    show('Salvo')
  }

  // Nada mudou só fecha; 1º dia novo pede a confirmação antes de gravar.
  const submit = () => {
    if (locked || saving) return
    if (config.secondPay && firstDraft === config.salaryDay && secondDraft === config.secondPay.day) {
      onClose()
      return
    }
    // Pré-validação sobre o snapshot, só para mostrar o erro sob o campo antes de gravar.
    try {
      setPaySchedule(config, firstDraft, secondDraft)
    } catch (err) {
      setError(coreMessage(err))
      return
    }
    if (firstDraft !== config.salaryDay) {
      setConfirming(true)
      return
    }
    void save()
  }

  return (
    <Sheet open={open} onClose={onClose} title="Dias de pagamento">
      <div className="mt-3">
        <SegmentedControl<PaySide>
          ariaLabel="Qual pagamento"
          value={side}
          onChange={setSide}
          options={[
            { value: 'first', label: `1º: dia ${firstDraft}` },
            { value: 'second', label: `2º: dia ${secondDraft}` },
          ]}
        />
      </div>
      <p className="mt-3 text-xs font-normal text-muted-foreground">O mês começa no 1º pagamento.</p>
      <DayPicker value={side === 'first' ? firstDraft : secondDraft} onChange={pickDay} />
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
      {confirming ? (
        <div className="mt-3 space-y-3">
          <Notice tone="warn">
            Mudar o dia do salário muda o começo e o fim do ciclo atual. Avisos de limite já enviados neste ciclo não se repetem.
          </Notice>
          <Button type="button" className="w-full" onClick={() => void save()} disabled={saving || locked} aria-busy={saving}>
            Mudar dia
          </Button>
          <Button type="button" variant="outline" className="w-full" onClick={onClose} disabled={saving}>
            Manter dia atual
          </Button>
        </div>
      ) : (
        <Button type="button" size="lg" className="mt-3 w-full" onClick={submit} disabled={saving || locked} aria-busy={saving}>
          Salvar dias de pagamento
        </Button>
      )}
    </Sheet>
  )
}
