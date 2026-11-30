// Guarda estatica do isolamento por grupo no cliente (Fase 8, plano 08-04, MULTI-01).
// So texto-fonte. Rodar: node --test test/static/phase8-isolation.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { code, read } from './helpers/phase3-1.js'

const SETTINGS = 'src/services/settings.service.ts'
const HOUSEHOLD = 'src/services/household.service.ts'

// Corpo de cada funcao exportada (async function nome ... ate a proxima exportada ou o fim).
function exportedBodies(src) {
  const starts = [...src.matchAll(/^export (?:async )?function (\w+)/gm)]
  return starts.map((m, i) => ({
    name: m[1],
    body: src.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : src.length),
  }))
}

// ---------------------------------------------------------------- Tarefa 1: configuracoes por grupo

test('settings.service escolhe o documento pela funcao do nucleo, sem id fixo', () => {
  const src = code(SETTINGS)
  assert.match(src, /import \{[^}]*resolveSettingsSource[^}]*\} from '@shared\/core\/household\.js'/)
  assert.match(src, /import \{[^}]*householdDefaults[^}]*\} from '@shared\/core\/household\.js'/)
  assert.match(src, /import \{ getHousehold \} from '\.\/household\.service'/)
  assert.ok(!/SETTINGS_DOC_ID/.test(src), 'sem constante de id fixo')
  assert.ok(!/'main'|"main"/.test(src), 'o id do documento antigo nunca e literal no cliente')
  assert.match(src, /resolveSettingsSource\(\{ hid, household, own, main \}\)/)
})

test('settings.service nunca usa os padroes do casal no caminho de grupo com perfil', () => {
  const src = code(SETTINGS)
  // DEFAULT_SETTINGS so aparece na base do casal legado (ramo sem perfil) e no ramo MOCK.
  const base = src.match(/function baseOf[\s\S]*?\n\}/)
  assert.ok(base, 'baseOf existe')
  assert.match(base[0], /household \? \(householdDefaults\(household\)/)
  // Fora do ramo MOCK e da base do casal legado, nada le DEFAULT_SETTINGS.
  const real = src.slice(src.indexOf('const hid = ownerId()\n  const household'))
  const outside = real.replace(/if \(MOCK\) \{[\s\S]*?\n  \}\n/g, '')
  assert.ok(!/DEFAULT_SETTINGS/.test(outside), 'o caminho de grupo nunca usa DEFAULT_SETTINGS direto')
  // Criar o documento usa a base do grupo e o dono do escopo.
  assert.match(src, /setDoc\(doc\(db, 'settings', source\.docId\), \{ \.\.\.base, ownerId: ownerId\(\) \}\)/)
})

test('settings.service le o documento antigo so sem perfil e sem documento proprio', () => {
  const src = code(SETTINGS)
  assert.match(src, /if \(!own && !household\)/)
  assert.match(src, /isPermissionDenied\(err\)/)
})

test('settings.service mantem o ramo MOCK em toda funcao exportada', () => {
  const bodies = exportedBodies(code(SETTINGS))
  const names = bodies.map((b) => b.name)
  for (const n of ['getSettings', 'updateSettings', 'updatePersonConfig', 'updateCategoryDefs']) {
    assert.ok(names.includes(n), `${n} exportada`)
  }
  for (const { name, body } of bodies) assert.match(body, /if \(MOCK\)/, `${name} sem ramo MOCK`)
})

test('gravadores resolvem o documento antes e usam settingsRef()', () => {
  const src = code(SETTINGS)
  assert.match(src, /const settingsRef = \(\) =>/)
  assert.ok(src.split('await ensureResolved()').length - 1 >= 3, 'update, pessoa e categorias resolvem antes de gravar')
  assert.ok(!/doc\(db, 'settings', 'main'\)/.test(src))
})

test('household.service so le, trata permission-denied e deixa o erro de rede subir', () => {
  const src = code(HOUSEHOLD)
  for (const w of ['setDoc', 'updateDoc', 'addDoc', 'deleteDoc', 'runTransaction', 'writeBatch']) {
    assert.ok(!src.includes(w), `household.service nao pode usar ${w}`)
  }
  assert.match(src, /permission-denied/)
  assert.match(src, /throw err/)
  assert.match(src, /if \(MOCK\)/)
  assert.match(src, /export function clearHouseholdCache/)
  assert.match(src, /opts\.force/)
})

test('so household.service le a colecao households', () => {
  for (const f of ['src/services/settings.service.ts', 'src/contexts/AreaContext.tsx', 'src/contexts/AuthContext.tsx']) {
    assert.ok(!/'households'/.test(code(f)), `${f} nao le households direto`)
  }
  assert.match(code(HOUSEHOLD), /doc\(db, 'households', hid\)/)
})

// ---------------------------------------------------------------- Tarefa 2: ids com dono

const ALERTS = 'src/services/limitAlerts.service.ts'
const INSIGHTS = 'src/services/vintemInsights.service.ts'

test('alertas e insights importam scopedId e unscopedId do nucleo', () => {
  for (const f of [ALERTS, INSIGHTS]) {
    assert.match(code(f), /import \{ scopedId, unscopedId \} from '@shared\/core\/household\.js'/, f)
  }
})

test('alertas: a transacao le e grava so o id com prefixo e a lista devolve o id logico', () => {
  const src = code(ALERTS)
  assert.match(src, /const ref = doc\(db, COL, scopedId\(ownerId\(\), draft\.id\)\)/)
  assert.ok(!/doc\(db, COL, draft\.id\)/.test(src), 'nunca o id sem prefixo na transacao')
  assert.match(src, /unscopedId\(hid, d\.id\)/)
  assert.match(src, /docId: d\.id/)
  // Marcar como lido usa o id real (mapa da lista) ou o id com prefixo, nunca o id logico direto.
  assert.match(src, /docIds\.get\(mapKey\(id\)\) \?\? scopedId\(ownerId\(\), id\)/)
  assert.ok(!/updateDoc\(doc\(db, COL, id\)/.test(src))
  // Ramo MOCK segue sem prefixo.
  for (const { name, body } of exportedBodies(src).filter((b) => b.name !== 'markLimitAlertsRead')) {
    assert.match(body, /if \(MOCK\)/, `${name} sem ramo MOCK`)
  }
})

test('insights: setDoc com id com prefixo, leitura devolve o id logico e o MOCK fica', () => {
  const src = code(INSIGHTS)
  assert.match(src, /setDoc\(doc\(db, COL, scopedId\(hid, s\.id\)\)/)
  assert.ok(!/doc\(db, COL, s\.id\)/.test(src), 'nunca o id sem prefixo')
  assert.match(src, /id: unscopedId\(hid, d\.id\)/)
  assert.match(src, /if \(MOCK\)/)
  // As chaves de "ja gravado" seguem com o id logico.
  assert.match(src, /saveWritten\(person, cycleKey, \[\.\.\.written, \.\.\.done\]\)/)
})

test('LimitAlert tem docId opcional', () => {
  assert.match(code('src/types/index.ts'), /export interface LimitAlert \{[^}]*docId\?: string/)
})
