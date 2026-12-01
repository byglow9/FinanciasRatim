// @ts-check
// Limites por categoria com historico por ciclo (LIM-01, D-10, PR-09), estado do
// limite (LIM-02) e helpers imutaveis da configuracao por pessoa (LIM-06,
// LIM-10, PR-10). Tudo em centavos inteiros e sem relogio. Passar do limite
// nunca bloqueia nada (D-09): so se informa estado e excesso.

/** Teto de limite em centavos (8 digitos, o mesmo do teclado numerico). */
export const LIMIT_MAX_CENTS = 99_999_999
/** Teto de renda em centavos (8 digitos). */
export const INCOME_MAX_CENTS = 99_999_999

/**
 * Entrada do historico: vale a partir do ciclo `from` (YYYY-MM); `cents` null
 * significa sem limite daquele ciclo em diante.
 * @typedef {{ from: string, cents: number | null }} LimitEntry
 */

/**
 * Segundo pagamento de quem recebe em duas vezes: `day` (diferente de salaryDay),
 * `cents` (parte dele na renda base) e `overrides` (ciclo YYYY-MM para a parte
 * dele naquele ciclo). A 1a parte nunca e gravada: e o total menos a 2a.
 * @typedef {{ day: number, cents: number, overrides: Record<string, number> }} SecondPay
 */

/**
 * Configuracao por pessoa guardada em settings. salaryDay e o 1o pagamento (abre
 * o ciclo) e expectedIncomeCents e o total do mes; sem segundo pagamento a chave
 * secondPay nao existe.
 * @typedef {{
 *   salaryDay: number,
 *   expectedIncomeCents: number,
 *   incomeOverrides: Record<string, number>,
 *   limits: Record<string, LimitEntry[]>,
 *   secondPay?: SecondPay,
 * }} PersonConfig
 */

/**
 * Estado de um limite: ok (abaixo de 80%), warn (80% ate 100% inclusive) e
 * over (acima de 100%). `pct` e inteiro (arredonda para baixo) e satura em 100.
 * @typedef {{
 *   state: 'ok' | 'warn' | 'over',
 *   pct: number,
 *   remainingCents: number,
 *   excessCents: number,
 * }} LimitStateInfo
 */

const CYCLE_KEY = /^\d{4}-(0[1-9]|1[0-2])$/
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * @param {unknown} v
 * @returns {v is string}
 */
function isCycleKey(v) {
  return typeof v === 'string' && CYCLE_KEY.test(v)
}

/**
 * @param {unknown} v
 * @returns {v is number}
 */
function isInt(v) {
  return typeof v === 'number' && Number.isInteger(v)
}

/**
 * @param {unknown} v
 * @returns {v is number}
 */
function isLimitCents(v) {
  return isInt(v) && v > 0 && v <= LIMIT_MAX_CENTS
}

/**
 * @param {unknown} v
 * @returns {v is number}
 */
function isIncomeCents(v) {
  return isInt(v) && v >= 0 && v <= INCOME_MAX_CENTS
}

/**
 * @param {unknown} v
 * @returns {v is number}
 */
function isDayOfMonth(v) {
  return isInt(v) && v >= 1 && v <= 31
}

/**
 * Mapa de renda por ciclo saneado: so chave YYYY-MM segura e valor de renda.
 * @param {unknown} raw
 * @returns {Record<string, number>}
 */
function cleanIncomeMap(raw) {
  /** @type {Record<string, number>} */
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [key, value] of Object.entries(raw)) {
    if (UNSAFE_KEYS.has(key)) continue
    if (isCycleKey(key) && isIncomeCents(value)) out[key] = value
  }
  return out
}

/**
 * Segundo pagamento saneado, ou null quando ausente ou invalido (vale como
 * recebimento unico).
 * @param {unknown} raw
 * @param {number} salaryDay
 * @param {number} totalCents renda base, teto da parte
 * @returns {SecondPay | null}
 */
function cleanSecondPay(raw, salaryDay, totalCents) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { day, cents, overrides } = /** @type {Record<string, unknown>} */ (raw)
  if (!isDayOfMonth(day) || day === salaryDay || !isIncomeCents(cents)) return null
  return { day, cents: Math.min(cents, totalCents), overrides: cleanIncomeMap(overrides) }
}

/**
 * Limite vigente num ciclo: o da entrada de maior `from` menor ou igual ao
 * ciclo. Ciclos passados mantem o limite da epoca.
 * @param {LimitEntry[] | undefined | null} history
 * @param {string} cycleKey YYYY-MM
 * @returns {number | null}
 */
export function limitForCycle(history, cycleKey) {
  if (!Array.isArray(history)) return null
  /** @type {LimitEntry | null} */
  let best = null
  for (const entry of history) {
    if (entry.from <= cycleKey && (best === null || entry.from > best.from)) best = entry
  }
  return best === null ? null : best.cents
}

/**
 * Grava o limite a partir de um ciclo. Editar duas vezes no mesmo ciclo
 * substitui a entrada (o historico nao cresce). Imutavel.
 * @param {LimitEntry[] | undefined | null} history
 * @param {string} cycleKey YYYY-MM
 * @param {number | null} cents centavos inteiros positivos, ou null para sem limite
 * @returns {LimitEntry[]}
 */
export function setLimit(history, cycleKey, cents) {
  if (!isCycleKey(cycleKey)) throw new Error('Ciclo invalido')
  if (cents !== null && !isLimitCents(cents)) throw new Error('Limite invalido')
  const rest = (Array.isArray(history) ? history : []).filter((e) => e.from !== cycleKey)
  return [...rest, { from: cycleKey, cents }].sort((a, b) => (a.from < b.from ? -1 : 1))
}

/**
 * Limites vigentes de todas as categorias num ciclo (so os nao nulos).
 * @param {Record<string, LimitEntry[]> | undefined | null} limits
 * @param {string} cycleKey YYYY-MM
 * @returns {Record<string, number>}
 */
export function limitsForCycle(limits, cycleKey) {
  /** @type {Record<string, number>} */
  const out = {}
  if (!limits || typeof limits !== 'object') return out
  for (const [categoryId, history] of Object.entries(limits)) {
    const cents = limitForCycle(history, cycleKey)
    if (cents !== null) out[categoryId] = cents
  }
  return out
}

/**
 * Estado do limite so com inteiros: warn a partir de 80% (gasto * 100 >= limite * 80),
 * over acima de 100%. Sem limite valido devolve null. Nunca bloqueia (D-09).
 * @param {number} spentCents gasto no ciclo em centavos
 * @param {number | null | undefined} limitCents limite em centavos
 * @returns {LimitStateInfo | null}
 */
export function limitState(spentCents, limitCents) {
  if (typeof limitCents !== 'number' || !Number.isInteger(limitCents) || limitCents <= 0) return null
  if (typeof spentCents !== 'number' || !Number.isInteger(spentCents)) return null
  const spent = Math.max(spentCents, 0)
  const pct = Math.min(Math.floor((spent * 100) / limitCents), 100)
  /** @type {'ok' | 'warn' | 'over'} */
  let state = 'ok'
  if (spent > limitCents) state = 'over'
  else if (spent * 100 >= limitCents * 80) state = 'warn'
  return {
    state,
    pct,
    remainingCents: Math.max(limitCents - spent, 0),
    excessCents: Math.max(spent - limitCents, 0),
  }
}

/**
 * Historico saneado de uma categoria: so entradas validas, uma por `from`
 * (a ultima vence) e ordenadas.
 * @param {unknown} raw
 * @returns {LimitEntry[]}
 */
function cleanHistory(raw) {
  if (!Array.isArray(raw)) return []
  /** @type {Map<string, LimitEntry>} */
  const byFrom = new Map()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const { from, cents } = /** @type {Record<string, unknown>} */ (item)
    if (!isCycleKey(from)) continue
    if (cents === null) byFrom.set(from, { from, cents: null })
    else if (isLimitCents(cents)) byFrom.set(from, { from, cents })
  }
  return [...byFrom.values()].sort((a, b) => (a.from < b.from ? -1 : 1))
}

/**
 * Configuracao por pessoa com defaults seguros para dado ausente ou ruim do
 * Firestore. Devolve copia profunda e nunca muta a entrada.
 * @param {unknown} raw
 * @returns {PersonConfig}
 */
export function normalizePersonConfig(raw) {
  const src = /** @type {Record<string, unknown>} */ (raw && typeof raw === 'object' ? raw : {})
  const salaryDay = isDayOfMonth(src.salaryDay) ? src.salaryDay : 1
  const expectedIncomeCents = isIncomeCents(src.expectedIncomeCents) ? src.expectedIncomeCents : 0
  const incomeOverrides = cleanIncomeMap(src.incomeOverrides)

  /** @type {Record<string, LimitEntry[]>} */
  const limits = {}
  const rawLimits = src.limits
  if (rawLimits && typeof rawLimits === 'object' && !Array.isArray(rawLimits)) {
    for (const [categoryId, history] of Object.entries(rawLimits)) {
      if (UNSAFE_KEYS.has(categoryId)) continue
      const clean = cleanHistory(history)
      if (clean.length > 0) limits[categoryId] = clean
    }
  }
  // Toda gravacao regrava o no inteiro: o que nao for copiado aqui e apagado.
  const secondPay = cleanSecondPay(src.secondPay, salaryDay, expectedIncomeCents)
  const out = { salaryDay, expectedIncomeCents, incomeOverrides, limits }
  return secondPay === null ? out : { ...out, secondPay }
}

/**
 * Novo dia do salario (1 a 31), diferente do dia do 2o pagamento. Imutavel.
 * @param {unknown} config
 * @param {number} day
 * @returns {PersonConfig}
 */
export function setSalaryDay(config, day) {
  if (!isDayOfMonth(day)) throw new Error('Dia do salario invalido')
  const base = normalizePersonConfig(config)
  if (base.secondPay?.day === day) throw new Error('Dias de pagamento iguais')
  return { ...base, salaryDay: day }
}

/**
 * Os dois dias trocados de lugar (D-10): o valor acompanha o dia, entao a 2a parte
 * passa a ser a antiga 1a, na base e em cada ciclo. Ciclo sem parte propria so
 * ganha uma quando a regra normal daria outro valor (total impar).
 * @param {PersonConfig} config normalizada e com segundo pagamento
 * @param {SecondPay} old segundo pagamento antes da troca
 * @returns {PersonConfig}
 */
function swapPayDays(config, old) {
  const cents = config.expectedIncomeCents - old.cents
  /** @type {Record<string, number>} */
  const overrides = {}
  const next = { ...config, salaryDay: old.day, secondPay: { day: config.salaryDay, cents, overrides: {} } }
  const keys = new Set([...Object.keys(old.overrides), ...Object.keys(config.incomeOverrides)])
  for (const key of keys) {
    const value = incomePartsForCycle(config, key)?.firstCents ?? 0
    const own = Object.prototype.hasOwnProperty.call(old.overrides, key)
    if (own || incomePartsForCycle(next, key)?.secondCents !== value) overrides[key] = value
  }
  return { ...next, secondPay: { ...next.secondPay, overrides } }
}

/**
 * Dias de pagamento (D-01, D-02). `secondDay` nulo desliga o segundo pagamento.
 * Ligando, o total base e dividido meio a meio; ja ligado, so os dias mudam, e
 * trocar um pelo outro leva o valor junto (D-10). Imutavel.
 * @param {unknown} config
 * @param {number} firstDay 1o pagamento, que abre o ciclo
 * @param {number | null} secondDay
 * @returns {PersonConfig}
 */
export function setPaySchedule(config, firstDay, secondDay) {
  if (!isDayOfMonth(firstDay) || (secondDay !== null && !isDayOfMonth(secondDay))) {
    throw new Error('Dia do salario invalido')
  }
  if (firstDay === secondDay) throw new Error('Dias de pagamento iguais')
  const current = normalizePersonConfig(config)
  const { secondPay, ...base } = current
  if (secondDay === null) return { ...base, salaryDay: firstDay }
  if (secondPay && firstDay === secondPay.day && secondDay === current.salaryDay) {
    return swapPayDays(current, secondPay)
  }
  const cents = secondPay?.cents ?? Math.floor(base.expectedIncomeCents / 2)
  const overrides = secondPay?.overrides ?? {}
  return { ...base, salaryDay: firstDay, secondPay: { day: secondDay, cents, overrides } }
}

/**
 * Quanto entra em cada pagamento num ciclo (cycleKey null: renda base). A 2a
 * parte e, nesta ordem: a propria do ciclo; a metade, se o total do ciclo difere
 * da base (D-09); senao a da base. A 1a e o total menos a 2a.
 * @param {unknown} config
 * @param {string | null} cycleKey YYYY-MM
 * @returns {{ totalCents: number, firstCents: number, secondCents: number } | null}
 *   null sem segundo pagamento
 */
export function incomePartsForCycle(config, cycleKey) {
  const cfg = normalizePersonConfig(config)
  const { secondPay } = cfg
  if (!secondPay) return null
  /** @param {Record<string, number>} map */
  const ofCycle = (map) =>
    cycleKey !== null && Object.prototype.hasOwnProperty.call(map, cycleKey) ? map[cycleKey] : undefined
  const totalCents = ofCycle(cfg.incomeOverrides) ?? cfg.expectedIncomeCents
  const fallback =
    totalCents !== cfg.expectedIncomeCents ? Math.floor(totalCents / 2) : secondPay.cents
  const secondCents = Math.min(ofCycle(secondPay.overrides) ?? fallback, totalCents)
  return { totalCents, firstCents: totalCents - secondCents, secondCents }
}

/**
 * Renda esperada: base (cycleKey null) ou sobreposicao de um ciclo. Imutavel.
 * Com segundo pagamento (D-09), o total igual ao vigente no escopo mantem a
 * divisao e um total novo volta ao meio a meio; um total base novo tambem
 * descarta as partes proprias dos ciclos que nao tem total proprio.
 * @param {unknown} config
 * @param {number} cents centavos inteiros de 0 ate INCOME_MAX_CENTS
 * @param {string | null} [cycleKey] YYYY-MM da sobreposicao; null ou ausente altera a base
 * @returns {PersonConfig}
 */
export function setExpectedIncome(config, cents, cycleKey = null) {
  if (!isIncomeCents(cents)) throw new Error('Renda invalida')
  const base = normalizePersonConfig(config)
  const scope = cycleKey ?? null
  if (scope !== null && !isCycleKey(scope)) throw new Error('Ciclo invalido')
  const next =
    scope === null
      ? { ...base, expectedIncomeCents: cents }
      : { ...base, incomeOverrides: { ...base.incomeOverrides, [scope]: cents } }

  const { secondPay } = base
  const current = incomePartsForCycle(base, scope)
  if (!secondPay || !current) return next
  const sameTotal = cents === current.totalCents
  const secondCents = sameTotal ? current.secondCents : Math.floor(cents / 2)
  if (scope !== null) {
    const overrides = { ...secondPay.overrides, [scope]: secondCents }
    return { ...next, secondPay: { ...secondPay, overrides } }
  }
  const overrides = sameTotal
    ? secondPay.overrides
    : Object.fromEntries(
        Object.entries(secondPay.overrides).filter(([key]) =>
          Object.prototype.hasOwnProperty.call(base.incomeOverrides, key)
        )
      )
  return { ...next, secondPay: { ...secondPay, cents: secondCents, overrides } }
}

/**
 * Ajusta uma das partes (D-02, D-09): o total do escopo nao muda e a outra parte
 * compensa. Grava sempre a 2a parte, na base ou so no ciclo. Imutavel.
 * @param {unknown} config
 * @param {'first' | 'second'} which pagamento ajustado
 * @param {number} cents centavos inteiros de 0 ate o total do escopo
 * @param {string | null} [cycleKey] YYYY-MM da sobreposicao; null ou ausente altera a base
 * @returns {PersonConfig}
 */
export function setPayPart(config, which, cents, cycleKey = null) {
  const base = normalizePersonConfig(config)
  const scope = cycleKey ?? null
  if (scope !== null && !isCycleKey(scope)) throw new Error('Ciclo invalido')
  const { secondPay } = base
  const current = incomePartsForCycle(base, scope)
  if (!secondPay || !current) throw new Error('Sem segundo pagamento')
  if ((which !== 'first' && which !== 'second') || !isIncomeCents(cents) || cents > current.totalCents) {
    throw new Error('Parte invalida')
  }
  const secondCents = which === 'second' ? cents : current.totalCents - cents
  if (scope === null) return { ...base, secondPay: { ...secondPay, cents: secondCents } }
  const overrides = { ...secondPay.overrides, [scope]: secondCents }
  return { ...base, secondPay: { ...secondPay, overrides } }
}

/**
 * Limite de uma categoria a partir de um ciclo. Imutavel.
 * @param {unknown} config
 * @param {string} categoryId
 * @param {string} cycleKey YYYY-MM
 * @param {number | null} cents centavos positivos, ou null para sem limite
 * @returns {PersonConfig}
 */
export function setCategoryLimit(config, categoryId, cycleKey, cents) {
  if (typeof categoryId !== 'string' || categoryId === '' || UNSAFE_KEYS.has(categoryId)) {
    throw new Error('Categoria invalida')
  }
  const base = normalizePersonConfig(config)
  const history = setLimit(base.limits[categoryId], cycleKey, cents)
  return { ...base, limits: { ...base.limits, [categoryId]: history } }
}
