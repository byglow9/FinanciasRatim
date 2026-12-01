// Guarda estatica da Fase 9 (recebimento em duas partes): o interruptor em "Salario e ciclo", a folha
// do 2o dia e a linha "Ate dia X" na Home, sem formula de orcamento na interface.
// Rodar: node --test test/static/phase9-two-pay.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertIncludes, code, exists, scaleProblems, touchProblems } from './helpers/phase3-1.js'

const CARD = 'src/components/settings/CycleIncomeCard.tsx'
const SHEET = 'src/components/settings/PayDaysSheet.tsx'
const HOME = 'src/pages/DashboardPage.tsx'
const SUMMARY = 'src/hooks/useSettingsSummary.ts'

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
  assert.match(src, /updatePersonConfig\(person, \(cur\) => setPaySchedule\(cur, firstDraft, secondDraft\)\)/)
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

test('o cartao mostra as duas partes e grava a parte por setPayPart na forma de atualizador', () => {
  assertIncludes(CARD, [
    '1º pagamento, dia ',
    '2º pagamento, dia ',
    'Quanto entra no dia ',
    'Salvar pagamento',
    'O outro pagamento fica com ',
    'O total continua ',
    'Um total novo volta a dividir ao meio.',
    'A parte não pode passar do total.',
    "'Sem segundo pagamento'",
    'incomePartsForCycle(',
  ])
  const src = code(CARD)
  assert.match(src, /updatePersonConfig\(person, \(cur\) => setPayPart\(cur, target, incomeCents, scopeKey\)\)/)
  assert.doesNotMatch(src, /secondPay\??\.cents/, 'as partes so vem de incomePartsForCycle')
})

test('a folha escolhe o 1o e o 2o dia e pede confirmacao antes de mudar o 1o (D-10)', () => {
  assertIncludes(SHEET, [
    '<SegmentedControl',
    'ariaLabel="Qual pagamento"',
    '1º: dia ',
    '2º: dia ',
    'Mudar o dia do salário muda o começo e o fim do ciclo atual. Avisos de limite já enviados neste ciclo não se repetem.',
    'Mudar dia',
    'Manter dia atual',
    'Escolha dois dias diferentes.',
  ])
})

test('mudar o 1o dia grava, regrava os avisos e so entao chama bumpData (PR-08)', () => {
  const src = code(SHEET)
  const write = src.indexOf('updatePersonConfig(person')
  const rekey = src.indexOf('rekeyForSalaryDay(person')
  const bump = src.indexOf('bumpData()')
  assert.ok(write > 0 && rekey > write, 'rekeyForSalaryDay deve vir depois de updatePersonConfig')
  assert.ok(bump > rekey, 'bumpData deve vir depois do rekey')
  assert.equal((src.match(/bumpData\(\)/g) ?? []).length, 1)
  assert.match(src, /try \{\s*await rekeyForSalaryDay\(person, oldDay, firstDraft\)\s*\} catch/)
})

test('com 2o pagamento a linha vira "Dias de pagamento" e abre a folha dos dois dias (D-03)', () => {
  assertIncludes(CARD, [
    'label="Dias de pagamento"',
    'value={`${config.salaryDay} e ${config.secondPay.day}`}',
    'O ciclo começa no 1º pagamento e vai até a véspera dele no mês seguinte. Em meses sem esse dia, vale o último dia do mês.',
  ])
})

test('o indice mostra "Dias X e Y" para quem recebe em duas vezes e "Dia X" para os demais', () => {
  const src = code(SUMMARY)
  assert.match(src, /secondPay\s*\?\s*`Dias \$\{salaryDay\} e \$\{secondPay\.day\}`\s*:\s*`Dia \$\{salaryDay\}`/)
})
