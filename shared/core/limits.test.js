import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LIMIT_MAX_CENTS,
  INCOME_MAX_CENTS,
  limitForCycle,
  setLimit,
  limitsForCycle,
  limitState,
  normalizePersonConfig,
  setSalaryDay,
  setExpectedIncome,
  setCategoryLimit,
  setPaySchedule,
  incomePartsForCycle,
  setPayPart,
} from './limits.js'

const HIST = [
  { from: '2026-10', cents: 40000 },
  { from: '2026-12', cents: 50000 },
]

test('limitForCycle pega a entrada vigente do ciclo', () => {
  assert.equal(limitForCycle(HIST, '2026-11'), 40000)
  assert.equal(limitForCycle(HIST, '2026-12'), 50000)
  assert.equal(limitForCycle(HIST, '2027-01'), 50000)
  assert.equal(limitForCycle(HIST, '2026-10'), 40000)
  assert.equal(limitForCycle(HIST, '2026-09'), null)
})

test('limitForCycle com historico vazio ou ausente e null', () => {
  assert.equal(limitForCycle([], '2026-11'), null)
  assert.equal(limitForCycle(undefined, '2026-11'), null)
  assert.equal(limitForCycle(null, '2026-11'), null)
})

test('limitForCycle: cents null vale como sem limite dali em diante', () => {
  const h = [
    { from: '2026-10', cents: 40000 },
    { from: '2026-12', cents: null },
  ]
  assert.equal(limitForCycle(h, '2026-11'), 40000)
  assert.equal(limitForCycle(h, '2026-12'), null)
  assert.equal(limitForCycle(h, '2027-03'), null)
})

test('limitForCycle nao depende da ordem do array', () => {
  assert.equal(limitForCycle([...HIST].reverse(), '2027-01'), 50000)
})

test('setLimit substitui a entrada do mesmo ciclo (historico nao cresce)', () => {
  const h = [{ from: '2026-11', cents: 40000 }]
  const once = setLimit(h, '2026-11', 45000)
  const twice = setLimit(once, '2026-11', 47000)
  assert.equal(once.length, 1)
  assert.equal(twice.length, 1)
  assert.equal(twice[0].cents, 47000)
})

test('setLimit mantem ordem por from e nao muta o original', () => {
  const original = [{ from: '2026-12', cents: 50000 }]
  const snapshot = JSON.stringify(original)
  const next = setLimit(original, '2026-10', 30000)
  assert.deepEqual(
    next.map((e) => e.from),
    ['2026-10', '2026-12'],
  )
  assert.equal(JSON.stringify(original), snapshot)
  assert.deepEqual(setLimit(undefined, '2026-11', 100), [{ from: '2026-11', cents: 100 }])
})

test('setLimit com null grava sem limite', () => {
  const next = setLimit(HIST, '2027-01', null)
  assert.equal(limitForCycle(next, '2027-01'), null)
  assert.equal(limitForCycle(next, '2026-12'), 50000)
})

test('setLimit recusa valor invalido', () => {
  for (const bad of [0, -1, 10.5, LIMIT_MAX_CENTS + 1, NaN, '100']) {
    assert.throws(() => setLimit([], '2026-11', bad), /Limite invalido/)
  }
  assert.doesNotThrow(() => setLimit([], '2026-11', LIMIT_MAX_CENTS))
})

test('setLimit recusa ciclo fora do formato YYYY-MM', () => {
  for (const bad of ['2026-1', '2026-13', '2026-00', '26-11', '', 'novembro', 202611]) {
    assert.throws(() => setLimit([], bad, 100), /Ciclo invalido/)
  }
})

test('ciclos passados mantem o limite da epoca depois de nova edicao', () => {
  const h = setLimit(HIST, '2027-01', 60000)
  assert.equal(limitForCycle(h, '2026-11'), 40000)
  assert.equal(limitForCycle(h, '2026-12'), 50000)
  assert.equal(limitForCycle(h, '2027-01'), 60000)
})

test('limitsForCycle devolve so categorias com limite no ciclo', () => {
  const limits = {
    alim: [{ from: '2026-10', cents: 40000 }],
    lazer: [{ from: '2026-12', cents: 20000 }],
    saude: [{ from: '2026-09', cents: null }],
  }
  assert.deepEqual(limitsForCycle(limits, '2026-11'), { alim: 40000 })
  assert.deepEqual(limitsForCycle(limits, '2026-12'), { alim: 40000, lazer: 20000 })
  assert.deepEqual(limitsForCycle(undefined, '2026-11'), {})
})

test('limitState nas fronteiras de 80% e 100% (limite 10000)', () => {
  const rows = [
    [0, 'ok', 0, 10000, 0],
    [7999, 'ok', 79, 2001, 0],
    [8000, 'warn', 80, 2000, 0],
    [9999, 'warn', 99, 1, 0],
    [10000, 'warn', 100, 0, 0],
    [10001, 'over', 100, 0, 1],
    [25000, 'over', 100, 0, 15000],
  ]
  for (const [spent, state, pct, remaining, excess] of rows) {
    assert.deepEqual(
      limitState(spent, 10000),
      { state, pct, remainingCents: remaining, excessCents: excess },
      `gasto ${spent}`,
    )
  }
})

test('limitState sem limite valido devolve null', () => {
  assert.equal(limitState(5, 0), null)
  assert.equal(limitState(5, null), null)
  assert.equal(limitState(5, undefined), null)
  assert.equal(limitState(5, 2.5), null)
  assert.equal(limitState(5, -10), null)
})

test('limitState usa inteiros: 9 e 10 sobre limite 11 ja e atencao', () => {
  assert.deepEqual(limitState(9, 11), { state: 'warn', pct: 81, remainingCents: 2, excessCents: 0 })
  assert.equal(limitState(10, 11)?.state, 'warn')
  assert.equal(limitState(8, 11)?.state, 'ok')
})

test('limitState com valor maximo nao perde precisao', () => {
  const max = LIMIT_MAX_CENTS
  assert.deepEqual(limitState(max, max), { state: 'warn', pct: 100, remainingCents: 0, excessCents: 0 })
  assert.equal(limitState(max + 1, max)?.state, 'over')
  assert.equal(limitState(max + 1, max)?.excessCents, 1)
  assert.equal(limitState(max - 1, max)?.pct, 99)
})

test('normalizePersonConfig: defaults para dado ausente ou ruim', () => {
  const empty = { salaryDay: 1, expectedIncomeCents: 0, incomeOverrides: {}, limits: {} }
  for (const raw of [undefined, null, {}, 'texto', 42, [], { salaryDay: 0 }, { salaryDay: '5' }]) {
    assert.deepEqual(normalizePersonConfig(raw), empty, JSON.stringify(raw))
  }
  assert.equal(normalizePersonConfig({ salaryDay: 5 }).salaryDay, 5)
  assert.equal(normalizePersonConfig({ salaryDay: 32 }).salaryDay, 1)
  assert.equal(normalizePersonConfig({ salaryDay: 5.5 }).salaryDay, 1)
})

test('normalizePersonConfig: renda esperada invalida vira 0', () => {
  for (const bad of [-1, 1.5, '5000', NaN, INCOME_MAX_CENTS + 1, null]) {
    assert.equal(normalizePersonConfig({ expectedIncomeCents: bad }).expectedIncomeCents, 0)
  }
  assert.equal(normalizePersonConfig({ expectedIncomeCents: 600000 }).expectedIncomeCents, 600000)
})

test('normalizePersonConfig: sobreposicoes so com chave YYYY-MM e inteiro >= 0', () => {
  const cfg = normalizePersonConfig({
    incomeOverrides: { '2026-11': 650000, '2026-12': 0, '2026-13': 1, novembro: 5, '2027-01': -1, '2027-02': 1.5 },
  })
  assert.deepEqual(cfg.incomeOverrides, { '2026-11': 650000, '2026-12': 0 })
})

test('normalizePersonConfig: limites so com from valido e cents null ou positivo, ordenados', () => {
  const cfg = normalizePersonConfig({
    limits: {
      alim: [
        { from: '2026-12', cents: 50000 },
        { from: '2026-10', cents: 40000 },
        { from: '2026-11', cents: 0 },
        { from: '2026-09', cents: -5 },
        { from: 'x', cents: 100 },
        { from: '2026-08', cents: 1.5 },
        { from: '2027-01', cents: null },
        null,
      ],
      lazer: 'ruim',
      vazio: [{ from: 'x', cents: 1 }],
    },
  })
  assert.deepEqual(cfg.limits, {
    alim: [
      { from: '2026-10', cents: 40000 },
      { from: '2026-12', cents: 50000 },
      { from: '2027-01', cents: null },
    ],
  })
})

test('normalizePersonConfig nao muta a entrada e devolve copia profunda', () => {
  const raw = { salaryDay: 5, limits: { alim: [{ from: '2026-10', cents: 40000 }] } }
  const snapshot = JSON.stringify(raw)
  const cfg = normalizePersonConfig(raw)
  cfg.limits.alim[0].cents = 1
  cfg.limits.alim.push({ from: '2027-01', cents: 2 })
  assert.equal(JSON.stringify(raw), snapshot)
})

test('normalizePersonConfig ignora chaves perigosas', () => {
  const raw = JSON.parse('{"limits":{"__proto__":[{"from":"2026-10","cents":1}]},"incomeOverrides":{"__proto__":5}}')
  const cfg = normalizePersonConfig(raw)
  assert.deepEqual(Object.keys(cfg.limits), [])
  assert.deepEqual(Object.keys(cfg.incomeOverrides), [])
  assert.equal({}.cents, undefined)
})

test('setSalaryDay devolve novo objeto e recusa dia invalido', () => {
  const cfg = normalizePersonConfig({ expectedIncomeCents: 100 })
  const next = setSalaryDay(cfg, 5)
  assert.notEqual(next, cfg)
  assert.equal(next.salaryDay, 5)
  assert.equal(cfg.salaryDay, 1)
  assert.equal(next.expectedIncomeCents, 100)
  for (const bad of [0, 32, 1.5, NaN, '5']) {
    assert.throws(() => setSalaryDay(cfg, bad), /Dia do salario invalido/)
  }
})

test('setExpectedIncome altera a base e preserva sobreposicoes', () => {
  const cfg = normalizePersonConfig({ incomeOverrides: { '2026-11': 650000 } })
  const next = setExpectedIncome(cfg, 600000, null)
  assert.equal(next.expectedIncomeCents, 600000)
  assert.deepEqual(next.incomeOverrides, { '2026-11': 650000 })
  assert.equal(setExpectedIncome(cfg, 700000).expectedIncomeCents, 700000)
})

test('setExpectedIncome com ciclo grava so a sobreposicao', () => {
  const cfg = normalizePersonConfig({ expectedIncomeCents: 600000 })
  const next = setExpectedIncome(cfg, 650000, '2026-11')
  assert.equal(next.expectedIncomeCents, 600000)
  assert.deepEqual(next.incomeOverrides, { '2026-11': 650000 })
  assert.deepEqual(cfg.incomeOverrides, {})
})

test('setExpectedIncome recusa valor e ciclo invalidos', () => {
  const cfg = normalizePersonConfig({})
  for (const bad of [-1, 1.5, INCOME_MAX_CENTS + 1, NaN, '100']) {
    assert.throws(() => setExpectedIncome(cfg, bad, null), /Renda invalida/)
  }
  assert.throws(() => setExpectedIncome(cfg, 100, '2026-13'), /Ciclo invalido/)
  assert.equal(setExpectedIncome(cfg, 0).expectedIncomeCents, 0)
})

test('setCategoryLimit atualiza so o historico da categoria', () => {
  const cfg = normalizePersonConfig({
    limits: { lazer: [{ from: '2026-10', cents: 20000 }] },
  })
  const next = setCategoryLimit(cfg, 'alimentacao', '2026-11', 40000)
  assert.deepEqual(next.limits.alimentacao, [{ from: '2026-11', cents: 40000 }])
  assert.deepEqual(next.limits.lazer, [{ from: '2026-10', cents: 20000 }])
  assert.equal(cfg.limits.alimentacao, undefined)
  const again = setCategoryLimit(next, 'alimentacao', '2026-11', 45000)
  assert.equal(again.limits.alimentacao.length, 1)
  assert.equal(again.limits.alimentacao[0].cents, 45000)
})

test('setCategoryLimit recusa categoria, ciclo e limite invalidos', () => {
  const cfg = normalizePersonConfig({})
  assert.throws(() => setCategoryLimit(cfg, '', '2026-11', 100), /Categoria invalida/)
  assert.throws(() => setCategoryLimit(cfg, '__proto__', '2026-11', 100), /Categoria invalida/)
  assert.throws(() => setCategoryLimit(cfg, 'alim', 'x', 100), /Ciclo invalido/)
  assert.throws(() => setCategoryLimit(cfg, 'alim', '2026-11', 0), /Limite invalido/)
})

const TWO_PAY_BASE = { salaryDay: 5, expectedIncomeCents: 500000 }

test('setPaySchedule: liga o 2o pagamento com o total meio a meio (D-01, D-02)', () => {
  const cfg = setPaySchedule(TWO_PAY_BASE, 5, 20)
  assert.equal(cfg.salaryDay, 5)
  assert.equal(cfg.expectedIncomeCents, 500000)
  assert.deepEqual(cfg.secondPay, { day: 20, cents: 250000, overrides: {} })
  assert.deepEqual(incomePartsForCycle(cfg, null), { totalCents: 500000, firstCents: 250000, secondCents: 250000 })
})

test('setPaySchedule: renda impar deixa o centavo a mais na 1a parte', () => {
  const cfg = setPaySchedule({ salaryDay: 5, expectedIncomeCents: 500001 }, 5, 20)
  assert.equal(cfg.secondPay.cents, 250000)
  assert.equal(incomePartsForCycle(cfg, null).firstCents, 250001)
})

test('setPaySchedule: desligar remove a chave e mantem total e 1o dia', () => {
  const on = setPaySchedule(TWO_PAY_BASE, 5, 20)
  const off = setPaySchedule(on, 5, null)
  assert.equal(Object.prototype.hasOwnProperty.call(off, 'secondPay'), false)
  assert.equal(off.salaryDay, 5)
  assert.equal(off.expectedIncomeCents, 500000)
  assert.equal(incomePartsForCycle(off, null), null)
})

test('setPaySchedule: dias iguais ou invalidos lancam erro; setSalaryDay recusa a colisao', () => {
  assert.throws(() => setPaySchedule(TWO_PAY_BASE, 5, 5), /Dias de pagamento iguais/)
  for (const bad of [0, 32, 1.5, '20', undefined]) {
    assert.throws(() => setPaySchedule(TWO_PAY_BASE, 5, bad), /Dia do salario invalido/, String(bad))
    assert.throws(() => setPaySchedule(TWO_PAY_BASE, bad, 20), /Dia do salario invalido/, String(bad))
  }
  assert.throws(() => setSalaryDay(setPaySchedule(TWO_PAY_BASE, 5, 20), 20), /Dias de pagamento iguais/)
})

test('sem 2o pagamento a configuracao normalizada continua com as quatro chaves (D-06)', () => {
  assert.deepEqual(Object.keys(normalizePersonConfig(TWO_PAY_BASE)), [
    'salaryDay',
    'expectedIncomeCents',
    'incomeOverrides',
    'limits',
  ])
})

// Configuracao ligada com a parte ajustada gravada direto: base 5000, 1a 3000 e 2a 2000.
const adjusted = (extra = {}) => ({
  salaryDay: 5,
  expectedIncomeCents: 500000,
  secondPay: { day: 20, cents: 200000, overrides: {} },
  ...extra,
})
const parts = (cfg, key = null) => {
  const p = incomePartsForCycle(cfg, key)
  return [p.firstCents, p.secondCents]
}

test('D-09: total novo na base refaz a 2a parte para o piso da metade', () => {
  const cfg = setExpectedIncome(adjusted(), 600001)
  assert.equal(cfg.expectedIncomeCents, 600001)
  assert.equal(cfg.secondPay.cents, 300000)
  assert.deepEqual(parts(cfg), [300001, 300000])
})

test('D-09: salvar o mesmo total na base mantem as partes ajustadas', () => {
  const cfg = setExpectedIncome(adjusted(), 500000)
  assert.equal(cfg.secondPay.cents, 200000)
  assert.deepEqual(parts(cfg), [300000, 200000])
})

test('D-09 por ciclo: total diferente divide ao meio so naquele ciclo', () => {
  const cfg = setExpectedIncome(adjusted(), 700000, '2026-12')
  assert.equal(cfg.incomeOverrides['2026-12'], 700000)
  assert.equal(cfg.secondPay.overrides['2026-12'], 350000)
  assert.deepEqual(parts(cfg, '2026-12'), [350000, 350000])
  assert.deepEqual(parts(cfg, '2027-01'), [300000, 200000])
  assert.deepEqual(parts(cfg), [300000, 200000])
})

test('D-09 por ciclo: o mesmo total leva a divisao atual para o ciclo', () => {
  const cfg = setExpectedIncome(adjusted(), 500000, '2026-12')
  assert.equal(cfg.incomeOverrides['2026-12'], 500000)
  assert.equal(cfg.secondPay.overrides['2026-12'], 200000)
  assert.deepEqual(parts(cfg, '2026-12'), [300000, 200000])
  // um total base novo depois nao mexe no ciclo que tem total proprio
  const later = setExpectedIncome(cfg, 600000)
  assert.deepEqual(parts(later, '2026-12'), [300000, 200000])
  assert.deepEqual(parts(later, '2027-01'), [300000, 300000])
})

test('D-09: total base novo descarta as partes de ciclos sem total proprio', () => {
  const cfg = adjusted({
    incomeOverrides: { '2026-12': 700000 },
    secondPay: { day: 20, cents: 200000, overrides: { '2026-12': 100000, '2027-01': 150000 } },
  })
  assert.deepEqual(setExpectedIncome(cfg, 600000).secondPay.overrides, { '2026-12': 100000 })
  // mesmo total: nada e descartado
  assert.deepEqual(setExpectedIncome(cfg, 500000).secondPay.overrides, {
    '2026-12': 100000,
    '2027-01': 150000,
  })
})

test('D-09: total de um ciclo gravado antes de ligar a opcao divide ao meio', () => {
  const before = setExpectedIncome({ salaryDay: 5, expectedIncomeCents: 500000 }, 600000, '2026-12')
  const cfg = setPaySchedule(before, 5, 20)
  assert.deepEqual(parts(cfg, '2026-12'), [300000, 300000])
  assert.deepEqual(parts(cfg), [250000, 250000])
})

test('sem 2o pagamento, setExpectedIncome devolve o mesmo de antes (D-06)', () => {
  const cfg = { salaryDay: 5, expectedIncomeCents: 500000 }
  assert.equal(
    JSON.stringify(setExpectedIncome(cfg, 600000)),
    '{"salaryDay":5,"expectedIncomeCents":600000,"incomeOverrides":{},"limits":{}}'
  )
  assert.equal(
    JSON.stringify(setExpectedIncome(cfg, 600000, '2026-12')),
    '{"salaryDay":5,"expectedIncomeCents":500000,"incomeOverrides":{"2026-12":600000},"limits":{}}'
  )
})

test('nenhum gravador apaga o 2o pagamento', () => {
  const cfg = adjusted({ secondPay: { day: 20, cents: 200000, overrides: { '2026-12': 100000 } } })
  const expected = { day: 20, cents: 200000, overrides: { '2026-12': 100000 } }
  assert.deepEqual(setSalaryDay(cfg, 10).secondPay, expected)
  assert.deepEqual(setExpectedIncome(cfg, 500000).secondPay, expected)
  assert.deepEqual(setExpectedIncome(cfg, 900000, '2027-02').secondPay, {
    day: 20,
    cents: 200000,
    overrides: { '2026-12': 100000, '2027-02': 450000 },
  })
  assert.deepEqual(setCategoryLimit(cfg, 'lazer', '2026-12', 10000).secondPay, expected)
  assert.deepEqual(setPaySchedule(cfg, 5, 25).secondPay, { ...expected, day: 25 })
})

test('normalizePersonConfig: 2o pagamento invalido vira recebimento unico', () => {
  const bad = [
    null,
    'x',
    [20, 100],
    { day: 5, cents: 100 },
    { day: 0, cents: 100 },
    { day: 32, cents: 100 },
    { day: '20', cents: 100 },
    { day: 20 },
    { day: 20, cents: -1 },
    { day: 20, cents: 1.5 },
    { day: 20, cents: INCOME_MAX_CENTS + 1 },
  ]
  for (const secondPay of bad) {
    const cfg = normalizePersonConfig({ salaryDay: 5, expectedIncomeCents: 500000, secondPay })
    assert.equal(Object.prototype.hasOwnProperty.call(cfg, 'secondPay'), false, JSON.stringify(secondPay))
  }
})

test('normalizePersonConfig: parte limitada ao total e overrides filtrados, sem mutar a entrada', () => {
  const raw = JSON.parse(
    '{"salaryDay":5,"expectedIncomeCents":100000,"secondPay":{"day":20,"cents":300000,' +
      '"overrides":{"2026-12":5000,"2026-13":1,"x":2,"2027-01":-1,"__proto__":3,"constructor":4}}}'
  )
  const snapshot = JSON.stringify(raw)
  const cfg = normalizePersonConfig(raw)
  assert.equal(cfg.secondPay.cents, 100000)
  assert.deepEqual(Object.keys(cfg.secondPay.overrides), ['2026-12'])
  assert.equal(Object.getPrototypeOf(cfg.secondPay.overrides), Object.prototype)
  cfg.secondPay.overrides['2026-12'] = 1
  assert.equal(JSON.stringify(raw), snapshot)
})

test('incomePartsForCycle: a parte do ciclo nunca passa do total do ciclo', () => {
  const cfg = adjusted({
    incomeOverrides: { '2026-12': 50000 },
    secondPay: { day: 20, cents: 200000, overrides: { '2026-12': 90000 } },
  })
  assert.deepEqual(parts(cfg, '2026-12'), [0, 50000])
})

// Base ligada meio a meio: 5000 no total, 2500 em cada dia.
const halves = () => setPaySchedule({ salaryDay: 5, expectedIncomeCents: 500000 }, 5, 20)

test('setPayPart: ajustar uma parte compensa na outra e mantem o total (D-02, D-09)', () => {
  const first = setPayPart(halves(), 'first', 300000)
  assert.deepEqual(parts(first), [300000, 200000])
  assert.equal(first.expectedIncomeCents, 500000)
  assert.deepEqual(first.secondPay, { day: 20, cents: 200000, overrides: {} })
  const second = setPayPart(halves(), 'second', 100000)
  assert.deepEqual(parts(second), [400000, 100000])
  assert.equal(second.expectedIncomeCents, 500000)
})

test('setPayPart: zero e o total sao aceitos; fora da faixa e lado errado lancam erro', () => {
  for (const which of ['first', 'second']) {
    for (const cents of [0, 500000]) {
      const [a, b] = parts(setPayPart(halves(), which, cents))
      assert.equal(a + b, 500000, `${which} ${cents}`)
      assert.equal(which === 'first' ? a : b, cents, `${which} ${cents}`)
    }
    for (const bad of [500001, -1, 1.5, '100', undefined]) {
      assert.throws(() => setPayPart(halves(), which, bad), /Parte invalida/, `${which} ${bad}`)
    }
  }
  assert.throws(() => setPayPart(halves(), 'third', 100), /Parte invalida/)
  assert.throws(() => setPayPart({ salaryDay: 5, expectedIncomeCents: 500000 }, 'first', 100), /Sem segundo pagamento/)
  assert.throws(() => setPayPart(halves(), 'first', 100, '2026-13'), /Ciclo invalido/)
})

test('setPayPart com ciclo: so aquele ciclo muda e o teto e o total dele', () => {
  const only = setPayPart(halves(), 'first', 300000, '2026-12')
  assert.deepEqual(only.incomeOverrides, {})
  assert.equal(only.secondPay.cents, 250000)
  assert.deepEqual(only.secondPay.overrides, { '2026-12': 200000 })
  assert.deepEqual(parts(only, '2026-12'), [300000, 200000])
  assert.deepEqual(parts(only), [250000, 250000])
  assert.deepEqual(parts(only, '2027-01'), [250000, 250000])

  const bigger = setExpectedIncome(halves(), 700000, '2026-12')
  assert.deepEqual(parts(setPayPart(bigger, 'second', 600000, '2026-12'), '2026-12'), [100000, 600000])
  assert.throws(() => setPayPart(bigger, 'second', 600000), /Parte invalida/)
  const smaller = setExpectedIncome(halves(), 100000, '2026-12')
  assert.throws(() => setPayPart(smaller, 'first', 200000, '2026-12'), /Parte invalida/)
})

test('setPayPart: depois de ajustar, um total novo volta ao meio a meio (D-09)', () => {
  const adjustedPart = setPayPart(halves(), 'first', 400000)
  assert.deepEqual(parts(setExpectedIncome(adjustedPart, 600000)), [300000, 300000])
  assert.deepEqual(parts(setExpectedIncome(adjustedPart, 500000)), [400000, 100000])
})

test('setPayPart nao muta a entrada', () => {
  const cfg = adjusted({ secondPay: { day: 20, cents: 200000, overrides: { '2026-12': 100000 } } })
  const snapshot = JSON.stringify(cfg)
  setPayPart(cfg, 'first', 100000)
  setPayPart(cfg, 'second', 100000, '2026-12')
  assert.equal(JSON.stringify(cfg), snapshot)
})

test('setPaySchedule: trocar os dias mantem o valor de cada dia, na base e por ciclo (D-10)', () => {
  const before = adjusted({
    incomeOverrides: { '2026-12': 700000, '2027-02': 100001 },
    secondPay: { day: 20, cents: 200000, overrides: { '2026-12': 100000, '2027-01': 150000 } },
  })
  const snapshot = JSON.stringify(before)
  const after = setPaySchedule(before, 20, 5)
  assert.equal(after.salaryDay, 20)
  assert.equal(after.secondPay.day, 5)
  assert.equal(after.expectedIncomeCents, 500000)
  assert.deepEqual(after.incomeOverrides, before.incomeOverrides)
  // dia 5 tinha 3000 (agora 2o) e dia 20 tinha 2000 (agora 1o)
  assert.deepEqual(parts(after), [200000, 300000])
  for (const key of ['2026-12', '2027-01', '2027-02', '2027-03']) {
    const [first, second] = parts(before, key)
    assert.deepEqual(parts(after, key), [second, first], key)
  }
  // a mesma transacao repetida sobre o documento ja trocado nao destroca
  assert.deepEqual(setPaySchedule(after, 20, 5), after)
  assert.equal(JSON.stringify(before), snapshot)
})

test('setPaySchedule: trocar os dias nao fixa parte em ciclo que segue a base', () => {
  const after = setPaySchedule(adjusted({ incomeOverrides: { '2026-12': 500000, '2027-01': 600000 } }), 20, 5)
  assert.deepEqual(after.secondPay.overrides, {})
  assert.deepEqual(parts(after, '2026-12'), [200000, 300000])
})

test('setPaySchedule: mudar so um dos dias mantem a parte e os ciclos como estao', () => {
  const secondPay = { day: 20, cents: 200000, overrides: { '2026-12': 100000 } }
  const cfg = adjusted({ secondPay })
  assert.deepEqual(setPaySchedule(cfg, 10, 20).secondPay, secondPay)
  assert.deepEqual(setPaySchedule(cfg, 5, 25).secondPay, { ...secondPay, day: 25 })
  assert.deepEqual(setPaySchedule(cfg, 20, 25).secondPay, { ...secondPay, day: 25 })
  assert.deepEqual(setPaySchedule(cfg, 10, 5).secondPay, { ...secondPay, day: 5 })
})

test('setPaySchedule: 1o dia 20 e 2o dia 5 e aceito e sobrevive ao normalizador (D-10)', () => {
  const cfg = setPaySchedule({ salaryDay: 5, expectedIncomeCents: 500000 }, 20, 5)
  assert.equal(cfg.salaryDay, 20)
  assert.deepEqual(cfg.secondPay, { day: 5, cents: 250000, overrides: {} })
  assert.deepEqual(normalizePersonConfig(cfg), cfg)
})
