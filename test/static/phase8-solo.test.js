// Guarda estatica do modo sozinho da Fase 8 (MULTI-01, D-05).
// Rodar: node --test test/static/phase8-solo.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { code, assertIncludes } from './helpers/phase3-1.js'

const AREA = 'src/contexts/AreaContext.tsx'
const NAV = 'src/components/layout/NavRail.tsx'
const PROFILE = 'src/components/layout/ProfileSwitcher.tsx'
const COUPLE = 'src/pages/CouplePage.tsx'

test('AreaContext: usa isSolo, trava a area em ele e nunca fica em somente leitura no modo sozinho', () => {
  assertIncludes(AREA, ["from './HouseholdContext'", 'useHousehold()', 'isSolo'])
  const src = code(AREA)
  // setCurrentArea ignora qualquer area diferente de ele e porquinho no modo sozinho
  assert.match(src, /if \(isSolo && area !== 'ele' && area !== 'porquinho'\) return/)
  // a sincronizacao com o claim usa ele no modo sozinho
  assert.match(src, /const target = isSolo \? 'ele' : person/)
  // somente leitura so fora do modo sozinho
  assert.match(src, /const readOnly = !isSolo && /)
})

test('NavRail: o destino Casal sai da lista no modo sozinho', () => {
  assertIncludes(NAV, ["from '@/contexts/HouseholdContext'", 'useHousehold()'])
  assert.match(code(NAV), /isSolo\s*\?\s*DESTINATIONS\.filter\(\(d\) => d\.href !== '\/casal'\)\s*:\s*DESTINATIONS/)
  assert.match(code(NAV), /destinations\.map\(/)
  assert.doesNotMatch(code(NAV), /\{DESTINATIONS\.map\(/)
})

test('ProfileSwitcher: o item do parceiro so aparece fora do modo sozinho e a pessoa e ele', () => {
  const src = code(PROFILE)
  assert.match(src, /useHousehold\(\)/)
  assert.match(src, /const own: PersonType = isSolo \? 'ele'/)
  // o item "Ver perfil de" fica dentro de uma condicional !isSolo
  const at = src.indexOf('Ver perfil de')
  assert.ok(at > 0, 'item do parceiro sumiu do menu')
  const before = src.slice(0, at)
  assert.ok(before.lastIndexOf('{!isSolo && (') > before.lastIndexOf('<ProfileItem') - 80, 'item do parceiro sem !isSolo')
  assert.ok(before.lastIndexOf('{!isSolo && (') > before.lastIndexOf('/>'), 'item do parceiro fora da condicional')
})

test('CouplePage: o exportado redireciona no modo sozinho antes do componente interno que consulta o par', () => {
  const src = code(COUPLE)
  assert.match(src, /export function CouplePage\b/)
  assert.match(src, /function CoupleContent\(/)
  const wrapper = src.slice(src.indexOf('export function CouplePage'), src.indexOf('function CoupleContent('))
  assert.match(wrapper, /useHousehold\(\)/)
  assert.match(wrapper, /if \(isSolo\) return <Navigate to="\/" replace \/>/)
  // o wrapper nao chama nenhum hook de dados; enquanto o perfil carrega, nada do par e consultado
  assert.doesNotMatch(wrapper, /useCoupleBudget|useCoupleData|useSavings|useCycle\b/)
  assert.match(wrapper, /status === 'loading'/)
  assert.match(wrapper, /return <CoupleContent \/>/)
  // so o interno chama os hooks de dados do par
  const inner = src.slice(src.indexOf('function CoupleContent('))
  assert.match(inner, /useCoupleBudget\(\)/)
  assert.match(inner, /useCoupleData\(mode\)/)
  assert.equal((src.match(/useCoupleBudget\(\)/g) ?? []).length, 1)
  assert.equal((src.match(/useCoupleData\(mode\)/g) ?? []).length, 1)
  assert.match(src, /import \{ Navigate \} from 'react-router-dom'/)
})

const FORM = 'src/components/savings/SavingsForm.tsx'
const HISTORY = 'src/components/savings/SavingsHistory.tsx'
const REPORTS = 'src/pages/ReportsPage.tsx'

test('SavingsForm: sem seletor de pessoa no modo sozinho e o lancamento grava ele', () => {
  const src = code(FORM)
  assert.match(src, /useHousehold\(\)/)
  assert.match(src, /const person: PersonType = isSolo \? 'ele' : personChoice/)
  // o seletor Responsavel fica dentro de {!isSolo && (
  const at = src.indexOf('ariaLabel="Responsável"')
  assert.ok(at > 0, 'seletor Responsavel sumiu do modo casal')
  assert.ok(src.slice(0, at).lastIndexOf('{!isSolo && (') > src.slice(0, at).lastIndexOf('</Notice>'), 'seletor fora da condicional')
  assert.match(src, /onSave\(\{[^}]*person,/s)
})

test('SavingsHistory: sem rotulo de pessoa por linha no modo sozinho', () => {
  const src = code(HISTORY)
  assert.match(src, /useHousehold\(\)/)
  assert.match(src, /isSolo \? `\$\{kind\} · \$\{when\}` : `\$\{kind\} · \$\{personName\(t\)\} · \$\{when\}`/)
})

test('ReportsPage: sem a comparacao entre pessoas no modo sozinho', () => {
  const src = code(REPORTS)
  assert.match(src, /useHousehold\(\)/)
  assert.match(src, /isSolo \? TABS\.filter\(\(t\) => t\.value !== 'comparacao'\) : TABS/)
  // o grafico so e montado fora do modo sozinho, e so ha um ponto de montagem
  assert.match(src, /activeTab === 'comparacao' && !isSolo && \(/)
  assert.equal((src.match(/<ComparisonBarChart\b/g) ?? []).length, 1)
})
