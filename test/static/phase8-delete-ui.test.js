// Guarda estatica da exclusao de conta na interface (D-10, T-08-63 a T-08-67).
// Rodar: node --test test/static/phase8-delete-ui.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { code, read, scaleProblems } from './helpers/phase3-1.js'

const CARD = 'src/components/settings/DeleteAccountCard.tsx'
const SERVICE = 'src/services/account.service.ts'
const PAGE = 'src/pages/SettingsPage.tsx'

const count = (src, text) => src.split(text).length - 1

/** Posicao de `text` em `src`; falha se nao existir. */
function at(src, text, from = 0) {
  const i = src.indexOf(text, from)
  assert.ok(i >= 0, `sem "${text}"`)
  return i
}

/** Trecho de `src` entre o inicio de `start` e o inicio de `end`. */
const between = (src, start, end) => src.slice(at(src, start), at(src, end, at(src, start)))

const STORAGE = /localStorage|sessionStorage|indexedDB|document\.cookie/
const CONSOLE = /\bconsole\./

test('a exclusao so e chamada depois da reautenticacao e do token novo (T-08-63)', () => {
  const src = code(CARD)
  assert.match(src, /EmailAuthProvider\.credential\(email, secret\)/)
  assert.equal(count(src, 'deleteAccount()'), 1, 'uma unica chamada de exclusao')
  const body = between(src, 'const remove = async', 'const submit =')
  const order = [
    'try {',
    'await reauthenticateWithCredential(',
    'await current.getIdToken(true)',
    'await deleteAccount()',
    'catch (err)',
  ].map((text) => at(body, text))
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'ordem: senha, token novo, exclusao')
  // a falha encerra a funcao antes de qualquer saida
  const failed = body.slice(at(body, 'catch (err)'), at(body, 'await signOut()'))
  assert.match(failed, /setBusy\(false\)\s*return\s*\}/)
})

test('o envio exige a senha e o texto APAGAR exato, sem atalho (T-08-63)', () => {
  const src = code(CARD)
  assert.match(src, /const CONFIRM_TEXT = 'APAGAR'/)
  assert.match(src, /const ready = password\.length > 0 && confirmText === CONFIRM_TEXT\n/)
  assert.match(src, /disabled=\{!ready \|\| busy\}/)
  assert.match(src, /Digite APAGAR/)
  assert.match(src, /Apagar minha conta para sempre/)
  // remove() so e chamado pelo envio do formulario, depois da trava
  assert.equal(count(src, 'remove(secret)'), 1)
  const submit = between(src, 'const submit =', 'return (\n    <div id="conta"')
  assert.ok(at(submit, 'if (busy || !ready) return') < at(submit, 'void remove(secret)'))
  assert.equal(count(src, 'onSubmit={submit}'), 1)
  assert.doesNotMatch(src, /useEffect\([\s\S]{0,300}?(remove\(|deleteAccount\()/, 'nada de confirmacao automatica')
})

test('a senha nao vai a storage, console nem URL (T-08-64)', () => {
  for (const f of [CARD, SERVICE]) {
    const src = code(f)
    assert.doesNotMatch(src, STORAGE, `${f} usa storage`)
    assert.doesNotMatch(src, CONSOLE, `${f} usa console`)
    assert.doesNotMatch(src, /location\.(search|hash|href)|history\.(push|replace)State|URLSearchParams/, `${f} mexe na URL`)
  }
  const card = code(CARD)
  // a navegacao e sempre para a raiz, sem dado na URL
  for (const m of card.matchAll(/(navigate|location\.assign)\(([^)]*)\)/g)) assert.equal(m[2], "'/'")
  assert.match(card, /type="password"/)
  // o valor so entra pelo campo e o estado nunca recebe a copia enviada
  assert.doesNotMatch(card, /setPassword\((?!''\)|e\.target\.value\))/)
  assert.doesNotMatch(card, /useRef[^\n]*secret|\bset\w+\([^)\n]*secret/)
  // o servico nem recebe a senha
  assert.doesNotMatch(code(SERVICE), /password|senha|secret/i)
})

test('os campos sao limpos ao enviar e ao fechar (T-08-64)', () => {
  const src = code(CARD)
  const submit = between(src, 'const submit =', 'return (\n    <div id="conta"')
  const send = at(submit, 'void remove(secret)')
  for (const clear of ["setPassword('')", "setConfirmText('')"]) {
    assert.ok(at(submit, clear) < send, `${clear} precisa vir antes do envio`)
  }
  const close = between(src, 'const close =', 'const remove = async')
  assert.match(close, /if \(busy\) return/)
  for (const clear of ["setPassword('')", "setConfirmText('')", 'setFailure(null)']) at(close, clear)
  assert.match(src, /<Sheet open=\{open\} onClose=\{close\}/)
})

test('carregando, erro e cenario bloqueado nao renderizam o cartao (T-08-65)', () => {
  const src = code(CARD)
  const gate = at(src, "if (scenario === null || scenario === 'bloqueado') return null")
  assert.ok(gate < at(src, '<div id="conta"'), 'a trava vem antes do cartao')
  assert.match(src, /useState<AccountScenario \| null>\(null\)/)
  assert.match(src, /\.catch\(\(\) => \{\s*if \(!cancelled\) setScenario\('bloqueado'\)/)
  const svc = code(SERVICE)
  const get = between(svc, 'export async function getAccountScenario', 'export async function deleteAccount')
  assert.ok(at(get, 'if (!BANK_ENABLED || MOCK) return BLOCKED') < at(get, 'apiFetch'), 'sem servidor, sem rede')
  assert.match(get, /if \(body\.canDelete !== true\) return BLOCKED/)
  assert.match(get, /body\.scenario !== 'ultimo' && body\.scenario !== 'par-continua'\) return BLOCKED/)
})

test('depois do aceite o app sai da conta e limpa o aparelho (T-08-67)', () => {
  const src = code(CARD)
  assert.match(src, /const \{ user, signOut \} = useAuth\(\)/)
  const body = between(src, 'const remove = async', 'const submit =')
  const sent = at(body, 'await deleteAccount()')
  const out = at(body, 'await signOut()')
  assert.ok(sent < out, 'a saida vem depois do aceite')
  // o aviso curto nao atrasa a limpeza
  assert.doesNotMatch(body.slice(sent, out), /setTimeout|new Promise/)
  assert.ok(at(body, 'show(DONE)') < out)
  // o signOut do contexto e quem cancela o push e limpa as chaves locais
  const ctx = code('src/contexts/AuthContext.tsx')
  const signOut = ctx.slice(at(ctx, 'const signOut = async'))
  at(signOut, 'dropPushRegistration()')
  at(signOut, 'purgeLocalData()')
})

test('os textos dos dois cenarios dizem o que acontece e que nao tem volta', () => {
  const src = code(CARD)
  assert.match(src, /'par-continua':\s*'[^']*Seu par continua com os dados compartilhados/)
  assert.match(src, /ultimo:\s*'Você é a última pessoa deste grupo, tudo será apagado/)
  assert.match(src, /SCENARIO_TEXT\[scenario\]/)
  assert.match(src, /não tem volta/)
  assert.match(src, /Pedido recebido\. Saindo da conta…/)
  assert.doesNotMatch(src, /desfazer|recuperar|restaurar|reativar|\bUndo|RotateCcw/i, 'nada sugere volta')
})

test('estados: Apagando, aria-live, alvo de toque e foco dentro da folha', () => {
  const src = code(CARD)
  assert.match(src, /busy \? 'Apagando…' : 'Apagar minha conta para sempre'/)
  assert.match(src, /aria-live="polite"/)
  assert.match(src, /text-danger-ink/)
  assert.equal(count(src, 'min-h-14'), 1, 'botao da folha com pelo menos 44px')
  assert.equal(count(src, 'min-h-11'), 1, 'gatilho com pelo menos 44px')
  assert.equal(count(src, 'readOnly={busy}'), 2)
  const submit = between(src, 'const submit =', 'return (\n    <div id="conta"')
  at(submit, 'passwordRef.current?.focus()')
})

test('o servico usa apiFetch com token e devolve so motivos fixos (T-08-66)', () => {
  const svc = code(SERVICE)
  for (const fn of ['getAccountScenario', 'deleteAccount']) {
    assert.match(svc, new RegExp(`export async function ${fn}\\b`), `sem ${fn}`)
  }
  assert.equal(count(svc, 'apiFetch<'), 2)
  assert.equal(count(svc, '{ auth: true }'), 2, 'as duas chamadas levam o ID token')
  assert.match(svc, /body: JSON\.stringify\(\{ confirm: 'APAGAR' \}\)/)
  assert.match(svc, /export type AccountErrorReason = 'reauth' \| 'recusado' \| 'rede' \| 'falhou'/)
  assert.equal(count(svc, 'throw new AccountError(toReason(err))'), 2)
  assert.doesNotMatch(svc, /\.message\b|\.error\b|\bfetch\(/)
  assert.doesNotMatch(code(CARD), /\.message\b/)
  for (const text of ['A senha não bate. Confere aí?', 'Sem conexão.', 'Não foi possível apagar a conta.']) {
    assert.ok(code(CARD).includes(text), `${CARD} sem "${text}"`)
  }
})

test('Configuracoes monta apagar conta uma vez, por ultimo, depois de Sair da conta', () => {
  const src = code(PAGE)
  const order = ['<AppCard', 'Sair da conta', '<DeleteAccountCard'].map((text) => at(src, text))
  assert.deepEqual(order, [...order].sort((a, b) => a - b))
  assert.equal(count(src, '<DeleteAccountCard'), 1)
})

test('sem nome antigo visivel, sem emoji, na escala de texto e sem palavra do login legado', () => {
  assert.deepEqual(scaleProblems([CARD, SERVICE, PAGE]), [])
  for (const f of [CARD, SERVICE]) {
    assert.doesNotMatch(code(f), /vint[eé]m/i, `${f} cita o nome antigo`)
    // mesma lista de test/static/no-legacy-auth.test.js
    for (const word of [
      'signUp',
      'createUserWithEmailAndPassword',
      'VITE_APP_USERNAME',
      'VITE_APP_PASSWORD',
      'financias_legacy_user',
      'financias_auth',
      'VITE_BANK_API_KEY',
      'x-api-key',
    ]) {
      assert.ok(!read(f).includes(word), `${f} contem ${word}`)
    }
  }
})

test('a guarda detecta uma senha guardada ou logada', () => {
  const ruim = "localStorage.setItem('s', secret)\nconsole.log(secret)\nsetPassword(secret)"
  assert.match(ruim, STORAGE)
  assert.match(ruim, CONSOLE)
  assert.match(ruim, /setPassword\((?!''\)|e\.target\.value\))/)
})
