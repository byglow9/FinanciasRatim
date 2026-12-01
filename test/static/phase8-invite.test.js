// Guarda da interface do convite (plano 08-08): o token fica fora de storage, query e console; a tela
// publica abre fora do portao sem nova rota; nenhum aviso tecnico no cadastro (D-09); a documentacao
// descreve o convite (D-01). Rodar: node --test test/static/phase8-invite.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { code, read, scaleProblems, touchProblems } from './helpers/phase3-1.js'
import { SETTINGS_GROUPS } from '../../shared/core/settingsViews.js'

const APP = 'src/App.tsx'
const PAGE = 'src/pages/InvitePage.tsx'
const SERVICE = 'src/services/invite.service.ts'
const API = 'src/lib/api.ts'
const CARD = 'src/components/settings/InvitesCard.tsx'
const SETTINGS = 'src/pages/SettingsPage.tsx'
const NEW_FILES = [PAGE, SERVICE, API, CARD]

const STORAGE = /\b(localStorage|sessionStorage|indexedDB)\b/
const CONSOLE = /\bconsole\s*\./

test('o InviteGate devolve InvitePage em /convite, vem antes do ProtectedRoute e nao acrescenta Route', () => {
  const src = code(APP)
  assert.match(src, /function InviteGate\(/)
  assert.match(src, /pathname === '\/convite'\) return <InvitePage \/>/)
  const gate = src.indexOf('<InviteGate>')
  const closeGate = src.indexOf('</InviteGate>')
  assert.ok(gate >= 0 && closeGate > gate, 'InviteGate nao envolve a arvore')
  const inside = src.slice(gate, closeGate)
  for (const tag of ['<HouseholdProvider>', '<AreaProvider>', '<ProtectedRoute>']) {
    assert.ok(inside.includes(tag), `${tag} deve ficar dentro do InviteGate`)
  }
  assert.ok(src.indexOf('<AuthProvider>') < gate, 'o InviteGate fica dentro do AuthProvider')
  assert.ok(gate < src.indexOf('<HouseholdProvider>'), 'o InviteGate vem antes dos providers de dados')
  assert.ok(gate < src.indexOf('<ProtectedRoute>'), 'o InviteGate vem antes do ProtectedRoute')
  // a arvore interna continua dentro do ProtectedRoute
  const guarded = src.slice(src.indexOf('<ProtectedRoute>'), src.indexOf('</ProtectedRoute>'))
  for (const tag of ['<CycleProvider>', '<AppShell>', '<AnimatedRoutes />']) {
    assert.ok(guarded.includes(tag), `${tag} deve continuar dentro do ProtectedRoute`)
  }
  assert.equal([...src.matchAll(/<Route path=/g)].length, 11, 'continuam exatamente 11 rotas')
  assert.doesNotMatch(src, /path="\/convite"/, '/convite nao e uma Route')
})

test('InvitePage le o token do fragmento, limpa a URL e nao usa storage, query nem console', () => {
  const src = code(PAGE)
  assert.match(src, /location\.hash/)
  assert.match(src, /history\.replaceState\([^)]*'\/convite'\)/)
  assert.doesNotMatch(src, STORAGE)
  assert.doesNotMatch(src, /useSearchParams|location\.search|URLSearchParams/)
  assert.doesNotMatch(src, CONSOLE)
  // o token vive so em estado de memoria
  assert.match(src, /const \[token\] = useState/)
  // nenhuma consulta ao Firestore nem provider de dados na tela publica
  assert.doesNotMatch(src, /firebase\/firestore|HouseholdContext|AreaContext|household\.service/)
})

test('o formulario so aparece depois do convite conferido e o aceite vem antes do login', () => {
  const src = code(PAGE)
  assert.match(src, /const showForm = phase === 'pronto'/)
  assert.ok(src.indexOf('peekInvite(token)') >= 0)
  const accept = src.indexOf('await acceptInvite(')
  const signIn = src.indexOf('await signIn(')
  assert.ok(accept >= 0 && signIn > accept, 'signIn deve vir depois de acceptInvite')
  assert.match(src, /kind === 'grupo'/, 'a escolha de modo so aparece no convite de grupo')
  assert.match(src, /min\(8,/, 'senha com no minimo 8 caracteres')
  for (const label of ['Masculino', 'Feminino', 'Neutro', 'Sozinho', 'Em casal']) {
    assert.ok(src.includes(label), `${PAGE} sem a opcao ${label}`)
  }
  assert.ok(src.includes('Você já está com uma conta aberta neste aparelho. Saia dela para usar este convite.'))
})

test('o convite conferido mostra a apresentacao antes do cadastro, sem entregar o token a ela', () => {
  const src = code(PAGE)
  assert.match(src, /const \[presented, setPresented\] = useState\(\(\) => readOnboardingSeen\(\)\)/, 'estado fora de readOnboardingSeen')
  assert.match(
    src,
    /if \(showForm && !presented\) \{\s*return <Onboarding mode="first" invited onFinish=\{\(\) => setPresented\(true\)\} \/>/,
    'sem o retorno antecipado com mode first e invited',
  )
  // depois de todos os hooks: o retorno antecipado nunca muda a quantidade de hooks por render
  const early = src.indexOf('if (showForm && !presented)')
  assert.ok(early > src.indexOf('useForm<FormData>('), 'o retorno antecipado vem antes do useForm')
  assert.doesNotMatch(src.slice(early), /\buse(State|Effect|Form|Ref|Memo|Callback)\b/, 'hook depois do retorno antecipado')
  const tags = src.match(/<Onboarding\b[\s\S]*?\/>/g) ?? []
  assert.equal(tags.length, 1, 'a apresentacao e montada em um unico lugar')
  assert.doesNotMatch(tags[0], /token/i, 'o token foi passado a apresentacao')
  assert.doesNotMatch(code(APP), /Onboarding/, 'a apresentacao nao mora no App nem no InviteGate')
})

test('a tela de cadastro nao fala de acesso tecnico de quem administra (D-09)', () => {
  const src = code(PAGE)
  assert.doesNotMatch(src, /administra|acesso t[eé]cnico|servidor/i)
})

test('invite.service e api nao gravam token em storage nem registram em console', () => {
  for (const file of [SERVICE, API]) {
    const src = code(file)
    assert.doesNotMatch(src, STORAGE, `${file} usa storage`)
    assert.doesNotMatch(src, CONSOLE, `${file} usa console`)
  }
  const service = code(SERVICE)
  assert.match(service, /peekInvite/)
  assert.match(service, /acceptInvite/)
  // o token vai no corpo, nunca na URL da requisicao
  assert.doesNotMatch(service, /invite\/(peek|accept)\?/)
  assert.doesNotMatch(service, /invite\/(peek|accept)\/\$\{/)
  // erro da API: so status e codigo fixo, nunca o corpo do servidor
  const api = code(API)
  assert.match(api, /class ApiError/)
  assert.doesNotMatch(api, /body\.error|body\.message/)
})

test('InvitesCard mostra o link so na criacao e nao guarda o token', () => {
  const src = code(CARD)
  assert.doesNotMatch(src, STORAGE)
  assert.doesNotMatch(src, CONSOLE)
  assert.match(src, /setCreated\(null\)/, 'ao fechar a folha o token some')
  // o token so e lido a partir do convite recem-criado
  assert.doesNotMatch(src, /(?<!created)\.token\b/)
  assert.match(src, /\/convite#\$\{created\.token\}/)
  assert.match(src, /navigator\.clipboard\.writeText/)
  assert.match(src, /navigator\.share/)
  assert.match(src, /cancelInvite\(/)
  assert.ok(src.includes('Convidar para um grupo novo'))
  assert.ok(src.includes('Convidar meu par'))
})

test('InvitesCard fica depois de Notificacoes e antes de Aplicativo, com ancora #convites', () => {
  const src = code(SETTINGS)
  for (const tag of ['<NotificationsCard', '<InvitesCard', '<AppCard']) assert.ok(src.includes(tag), `SettingsPage sem ${tag}`)
  const views = SETTINGS_GROUPS.flatMap((g) => g.views)
  const order = ['notificacoes', 'convites', 'aplicativo'].map((id) => {
    const at = views.indexOf(id)
    assert.ok(at >= 0, `indice sem ${id}`)
    return at
  })
  assert.deepEqual(order, [...order].sort((a, b) => a - b))
  assert.match(code(CARD), /id="convites"/)
})

test('nenhum Vintem visivel e nenhuma palavra proibida pela guarda de login legado nos arquivos novos', () => {
  const banned = ['signUp', 'createUserWithEmailAndPassword', 'x-api-key', 'VITE_BANK_API_KEY']
  for (const file of NEW_FILES) {
    // caminhos de import (components/vintem) nao sao texto visivel
    const src = code(file).replace(/^import .*$/gm, '')
    for (const m of src.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`|>([^<>{}\n]+)</gu)) {
      const text = m[1] ?? m[2] ?? m[3] ?? m[4] ?? ''
      assert.doesNotMatch(text, /vintém|(?<![\p{L}\p{N}<\/_.:@$-])vintem(?![\p{L}\p{N}_-])/iu, `${file}: texto visivel com o nome antigo: ${text.slice(0, 60)}`)
    }
    for (const word of banned) assert.ok(!read(file).includes(word), `${file}: ${word}`)
  }
})

test('CLAUDE.md e README.md descrevem o convite e nao dizem mais que nao ha cadastro pela interface', () => {
  for (const file of ['CLAUDE.md', 'README.md']) {
    const text = read(file)
    assert.match(text, /convite/i, `${file} nao cita o convite`)
    assert.match(text, /7 dias/, `${file} nao cita a validade de 7 dias`)
    assert.doesNotMatch(
      text,
      /(n[aã]o existe|n[aã]o h[aá]|sem) cadastro pela interface/i,
      `${file} ainda diz que nao ha cadastro pela interface`,
    )
    assert.match(text, /create-users\.js/, `${file} perdeu a origem das contas do casal do dono`)
  }
})

test('escala de texto, emoji e alvos de toque nos arquivos novos', () => {
  assert.deepEqual(scaleProblems(NEW_FILES), [])
  assert.deepEqual(touchProblems([PAGE, CARD]), [])
})
