// Guarda estatica do indice de Configuracoes com sub-telas (quick 261201-e84).
// Rodar: node --test test/static/settings-index.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { code, listSrc, read, scaleProblems, touchProblems } from './helpers/phase3-1.js'
import { SETTINGS_GROUPS, settingsViewOf } from '../../shared/core/settingsViews.js'

const PAGE = 'src/pages/SettingsPage.tsx'
const INDEX = 'src/components/settings/SettingsIndex.tsx'
const SUBVIEW = 'src/components/settings/SettingsSubview.tsx'
const SUMMARY = 'src/hooks/useSettingsSummary.ts'
const NEW_FILES = [INDEX, SUBVIEW, SUMMARY]

// Sub-tela -> componente e arquivo do cartao que carrega a ancora.
const CARDS = {
  ciclo: 'CycleIncomeCard',
  categorias: 'CategoriesCard',
  contas: 'AccountsCard',
  bancos: 'BankConnections',
  vintem: 'VintemToneCard',
  aparencia: 'AppearanceCard',
  notificacoes: 'NotificationsCard',
  convites: 'InvitesCard',
  aplicativo: 'AppCard',
}
const VIEWS = SETTINGS_GROUPS.flatMap((g) => g.views)

test('a pagina monta cada um dos nove cartoes exatamente uma vez', () => {
  const src = code(PAGE)
  assert.deepEqual(Object.keys(CARDS).sort(), [...VIEWS].sort(), 'a tabela da guarda nao cobre as sub-telas')
  for (const name of Object.values(CARDS)) {
    assert.equal((src.match(new RegExp(`<${name}\\b`, 'g')) ?? []).length, 1, `${name} deve ser montado uma vez`)
  }
})

test('a sub-tela sai da ancora, remonta por chave e o voltar usa o historico ou troca a entrada', () => {
  const src = code(PAGE)
  assert.match(src, /settingsViewOf\(hash\)/, 'a sub-tela nao vem da ancora')
  assert.match(src, /<SettingsSubview key=\{view\}/, 'sub-tela sem key={view}')
  assert.match(src, /fromIndex\) navigate\(-1\)/, 'voltar do indice sem navigate(-1)')
  assert.match(src, /navigate\('\/configuracoes', \{ replace: true \}\)/, 'link direto sem replace')
  assert.match(src, /useInviteList\(\)/, 'a pagina nao le os convites')
  assert.match(src, /hasInviteContent\(invites\.load\)/, 'a linha Convites nao depende da resposta do servidor')
  assert.match(src, /<div hidden=\{view !== null\}>\s*<DeleteAccountCard \/>/, 'apagar conta deve ficar sempre montado')
  assert.match(code(INDEX), /state=\{\{ fromIndex: true \}\}/, 'a linha do indice nao marca a origem')
})

test('toda ancora de Configuracoes usada no app e no servidor resolve para uma sub-tela ou para conta', () => {
  const found = new Set()
  const bad = []
  for (const f of [...listSrc('src'), ...listSrc('server/src')]) {
    for (const m of read(f).matchAll(/\/configuracoes#([A-Za-z0-9_%-]+)/g)) {
      found.add(m[1])
      if (m[1] !== 'conta' && settingsViewOf(`#${m[1]}`) === null) bad.push(`${f}: #${m[1]}`)
    }
  }
  assert.deepEqual(bad, [], `ancora sem destino: ${bad.join(', ')}`)
  for (const id of ['contas', 'bancos', 'ciclo', 'categorias', 'notificacoes']) {
    assert.ok(found.has(id), `a varredura nao achou o link antigo #${id}`)
  }
})

test('cada sub-tela existe como id no arquivo do proprio cartao', () => {
  for (const id of VIEWS) {
    const file = `src/components/settings/${CARDS[id]}.tsx`
    assert.ok(code(file).includes(`id="${id}"`), `${file} sem id="${id}"`)
  }
})

test('o indice e o resumo nao chamam servico nenhum', () => {
  for (const f of [INDEX, SUMMARY]) assert.doesNotMatch(code(f), /@\/services/, `${f} importa servico`)
})

test('escala de texto, emoji e alvos de toque nos arquivos novos', () => {
  assert.deepEqual(scaleProblems(NEW_FILES), [])
  assert.deepEqual(touchProblems(NEW_FILES), [])
  assert.match(code(INDEX), /min-h-14/, 'linha do indice sem altura de toque')
  assert.match(code(SUBVIEW), /min-h-11/, 'voltar sem altura de toque')
  assert.match(code(SUBVIEW), /aria-label="Voltar para Configurações"/)
})
