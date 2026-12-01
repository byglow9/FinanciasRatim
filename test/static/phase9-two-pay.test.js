// Guarda estatica da Fase 9 (recebimento em duas partes): o interruptor em "Salario e ciclo", a folha
// do 2o dia e a linha "Ate dia X" na Home, sem formula de orcamento na interface.
// Rodar: node --test test/static/phase9-two-pay.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertIncludes, code, exists, scaleProblems, touchProblems } from './helpers/phase3-1.js'

const CARD = 'src/components/settings/CycleIncomeCard.tsx'
const SHEET = 'src/components/settings/PayDaysSheet.tsx'
const HOME = 'src/pages/DashboardPage.tsx'

test('o cartao traz o interruptor "Recebo em duas vezes" e monta a folha do 2o dia', () => {
  assert.ok(exists(SHEET), 'PayDaysSheet ausente')
  assertIncludes(CARD, ['Recebo em duas vezes', '<Switch', '<PayDaysSheet', 'Dias de pagamento iguais'])
  const src = code(CARD)
  assert.match(src, /updatePersonConfig\(person, \(cur\) => setPaySchedule\(cur, cur\.salaryDay, null\)\)/)
})

test('a folha grava pela forma de atualizador com setPaySchedule (WR-01)', () => {
  assertIncludes(SHEET, [
    'Dias de pagamento',
    'Salvar dias de pagamento',
    'O mês começa no 1º pagamento.',
    '<DayPicker',
    'role="alert"',
    'isRuleError(err)',
    'Salvo',
    'Não foi possível salvar. Confira a conexão e tente de novo.',
  ])
  const src = code(SHEET)
  assert.match(src, /updatePersonConfig\(person, \(cur\) => setPaySchedule\(cur, cur\.salaryDay, secondDraft\)\)/)
  assert.doesNotMatch(src, /useEffect/, 'o rascunho volta por key, sem efeito')
})

test('a Home so le a view: rotulo do mes e linha "Ate dia X", sem conta na pagina', () => {
  assertIncludes(HOME, ['Pode gastar no mês', 'você tem', 'faltam', 'view.nextPay', 'view.twoPay'])
  const src = code(HOME)
  assert.doesNotMatch(src, /incomePartsForCycle|secondPayDate/)
})

test('a folha nova segue a escala, o toque e nao usa console', () => {
  assert.deepEqual(scaleProblems([SHEET]), [])
  assert.deepEqual(touchProblems([SHEET]), [])
  assert.doesNotMatch(code(SHEET), /console\./, 'renda e dias nunca vao a log (T-09-05)')
})
