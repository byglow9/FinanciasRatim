// Guarda estatica do modo sozinho da Fase 8 (MULTI-01, D-05).
// Rodar: node --test test/static/phase8-solo.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { code, assertIncludes, listSrc } from './helpers/phase3-1.js'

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

const APPEARANCE = 'src/components/settings/AppearanceCard.tsx'

test('AppearanceCard: so uma aba de pessoa e o Porquinho no modo sozinho', () => {
  const src = code(APPEARANCE)
  assert.match(src, /useHousehold\(\)/)
  assert.match(src, /FIELDS\.filter\(\(f\) => f\.key !== 'area2'\)/)
  assert.match(src, /label: 'Seu nome'/)
  // a validacao cobre so os campos exibidos e o valor gravado de area2 nao e tocado
  assert.match(src, /fields\.some\(\(f\) => !clean\[f\.key\]\)/)
  assert.match(src, /\{fields\.map\(\(field\) => \(/)
  assert.doesNotMatch(src, /\{FIELDS\.map\(/)
})

// Varredura (D-05): todo arquivo de src que assume duas pessoas (cita 'ela' ou area2 em codigo) precisa
// estar na lista revisada abaixo OU tratar o modo sozinho (isSolo ou useHousehold). Um arquivo novo que
// assuma dois perfis sem isso faz o teste falhar com o caminho.
const TWO_PEOPLE = /['"]ela['"]|\barea2\b/
const SOLO_AWARE = /\bisSolo\b|\buseHousehold\b/

// Arquivos conferidos a mao. Cada motivo diz por que nao precisam de tratamento proprio.
const REVIEWED = new Map([
  // tipos e dados base
  ['src/types/index.ts', 'tipos e padroes: o slot ela existe no perfil gravado mesmo no modo sozinho'],
  ['src/contexts/AuthContext.tsx', 'valida o claim person (ele ou ela); sem decisao de interface'],
  ['src/services/settings.service.ts', 'migracao do nome legado do casal; nao toca o modo sozinho'],
  ['src/components/ui/progress.tsx', 'tom de cor ela da paleta; so aparece onde o Casal e montado'],
  // somente telas do Casal ou do par (nao montadas no modo sozinho)
  ['src/components/couple/DualBars.tsx', 'tela do Casal, atras do redirecionamento de CouplePage'],
  ['src/hooks/useCoupleBudget.ts', 'dados do par: so roda dentro de CoupleContent'],
  ['src/hooks/useCoupleData.ts', 'dados do par: so roda dentro de CoupleContent'],
  ['src/components/reports/ComparisonBarChart.tsx', 'so montado fora do modo sozinho (ReportsPage)'],
  // conferidos com o slot ele
  ['src/hooks/useReadOnly.ts', 'deriva de AreaContext: no modo sozinho a area e ele e readOnly e falso'],
  ['src/components/settings/AccountsCard.tsx', 'monta o nome por pessoa dona do cartao; no modo sozinho todos sao ele'],
  ['src/components/settings/CycleIncomeCard.tsx', 'usa viewPerson, que no modo sozinho e sempre ele e igual ao claim'],
  // Conexoes do banco: escolha de dono fica para o plano 08-10
  ['src/components/settings/BankConnections.tsx', 'escolha de pessoa dona da conexao: tratada no plano 08-10'],
])

test('varredura: arquivo que assume duas pessoas esta revisado ou trata o modo sozinho', () => {
  const offenders = []
  const used = new Set()
  for (const file of listSrc('src')) {
    if (!TWO_PEOPLE.test(code(file))) continue
    if (REVIEWED.has(file)) {
      used.add(file)
      continue
    }
    if (SOLO_AWARE.test(code(file))) continue
    offenders.push(file)
  }
  assert.deepEqual(offenders, [], `assume duas pessoas sem tratar o modo sozinho: ${offenders.join(', ')}`)
  // lista revisada sem sobras: um arquivo que deixou de citar as duas pessoas sai da lista
  const stale = [...REVIEWED.keys()].filter((f) => !used.has(f))
  assert.deepEqual(stale, [], `na lista revisada sem citar duas pessoas: ${stale.join(', ')}`)
})

test('varredura: detecta um arquivo novo que assume duas pessoas sem tratar o modo sozinho', () => {
  const novo = "const nome = person === 'ele' ? tabNames.area1 : tabNames.area2"
  assert.ok(TWO_PEOPLE.test(novo) && !SOLO_AWARE.test(novo))
  const tratado = `${novo}\nconst { isSolo } = useHousehold()`
  assert.ok(TWO_PEOPLE.test(tratado) && SOLO_AWARE.test(tratado))
})
