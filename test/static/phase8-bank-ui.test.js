// Guarda estatica da interface do banco por grupo (D-07, D-08, T-08-49 a T-08-52).
// Rodar: node --test test/static/phase8-bank-ui.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { code, scaleProblems } from './helpers/phase3-1.js'

const SECTION = 'src/components/settings/BankCredentialsSection.tsx'
const HOOK = 'src/hooks/useBankCredentials.ts'
const SERVICE = 'src/services/bank.service.ts'
const CONNECTIONS = 'src/components/settings/BankConnections.tsx'
const NEW_FILES = [SECTION, HOOK]
const ALL = [SECTION, HOOK, SERVICE, CONNECTIONS]

// Trecho de bank.service.ts que cuida das credenciais (depois do comentario D-07).
const credentialsService = () => {
  const src = code(SERVICE)
  const at = src.indexOf('export type BankCredentialsSource')
  assert.ok(at > 0, 'bank.service sem o bloco de credenciais')
  return src.slice(at)
}

test('o segredo nunca vai a storage, console ou URL (T-08-49)', () => {
  for (const f of [SECTION, HOOK]) {
    const src = code(f)
    assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB/, `${f} usa storage`)
    assert.doesNotMatch(src, /\bconsole\./, `${f} usa console`)
    assert.doesNotMatch(src, /location\.(search|hash|href)|history\.(push|replace)State|navigate\(/, `${f} mexe na URL`)
  }
  const svc = credentialsService()
  assert.doesNotMatch(svc, /localStorage|sessionStorage|\bconsole\./)
  // o segredo vai so no corpo, nunca na URL da chamada
  assert.doesNotMatch(svc, /'\/api\/bank\/credentials[^']*\$\{/)
  assert.doesNotMatch(svc, /`\/api\/bank\/credentials/)
  assert.match(svc, /body: JSON\.stringify\(\{ clientId, clientSecret \}\)/)
})

test('o campo do secret e limpo antes de esperar a resposta, com sucesso ou falha (T-08-49)', () => {
  const src = code(SECTION)
  const clearSecret = src.indexOf("setClientSecret('')")
  const clearId = src.indexOf("setClientId('')")
  const send = src.indexOf('saveBankCredentials(id, secret)')
  assert.ok(clearSecret > 0 && clearId > 0 && send > 0, 'faltam a limpeza dos campos ou o envio')
  assert.ok(clearSecret < send && clearId < send, 'os campos precisam ser limpos antes do envio')
  // campo de senha, sem preenchimento automatico nem correcao ortografica
  assert.match(src, /type="password"/)
  assert.match(src, /autoComplete="off"/)
  assert.match(src, /spellCheck=\{false\}/)
  // nada volta do servidor para o campo: o valor so entra pelo onChange do usuario
  assert.doesNotMatch(src, /setClientSecret\((?!'')(?!e\.target\.value)/)
  assert.doesNotMatch(src, /setClientId\((?!'')(?!e\.target\.value)/)
  // o secret nao e exibido de volta: so o value do proprio campo o le
  assert.doesNotMatch(src, />\s*\{\s*(secret|clientSecret)\s*\}\s*</)
  assert.doesNotMatch(src, /(SAVE_FAIL|setFailure)[^\n]*(secret|clientSecret)/)
})

test('as funcoes de credenciais usam apiFetch com token e devolvem so motivos fixos (T-08-50)', () => {
  const svc = credentialsService()
  for (const fn of ['getBankCredentials', 'saveBankCredentials', 'removeBankCredentials']) {
    assert.match(svc, new RegExp(`export (async )?function ${fn}`), `sem ${fn}`)
  }
  assert.equal((svc.match(/\{ auth: true \}/g) ?? []).length, 3, 'as tres chamadas levam o ID token')
  assert.match(svc, /apiFetch/)
  for (const reason of ['invalido', 'recusado', 'limite', 'indisponivel', 'falhou']) {
    assert.match(svc, new RegExp(`'${reason}'`), `sem o motivo ${reason}`)
  }
  // o erro lancado leva so o motivo fixo, nunca a mensagem ou o corpo do servidor
  assert.match(svc, /throw new BankCredentialsError\(toReason\(err\)\)/)
  assert.doesNotMatch(svc, /err\.message|error\.message|\.error\b/)
  // a tela mostra mensagens fixas, nao o texto do erro
  const sec = code(SECTION)
  assert.doesNotMatch(sec, /\.message\b/)
  assert.match(sec, /SAVE_FAIL\[/)
})

test('o servidor nunca devolve valores: o hook so expoe configured e source (D-07)', () => {
  const hook = code(HOOK)
  assert.match(hook, /getBankCredentials/)
  assert.match(hook, /BANK_ENABLED/)
  assert.doesNotMatch(hook, /clientId|clientSecret|secret/i)
  const sec = code(SECTION)
  assert.match(sec, /status\.source === 'ambiente'/)
  assert.match(sec, /status\.source === 'grupo'/)
  assert.match(sec, /O banco do casal já usa a configuração do servidor\./)
  assert.match(sec, /Credenciais da Pluggy salvas/)
})

test('o passo a passo cobre os cinco passos, os dois enderecos e os limites (D-07, D-08)', () => {
  const src = code(SECTION)
  for (const text of [
    'meu.pluggy.ai',
    'dashboard.pluggy.ai',
    'MeuPluggy',
    'Client ID',
    'Client Secret',
    'aparece uma vez só',
    'Cole os dois aqui',
    'Conectar banco',
    'uma vez por banco',
    'opcional',
    'lançamentos manuais',
    'uso pessoal',
    '5 conexões',
    '1 ano',
  ]) {
    assert.ok(src.includes(text), `${SECTION} sem "${text}"`)
  }
  assert.equal((src.match(/<li>/g) ?? []).length, 5, 'sao cinco passos')
  assert.match(src, /target="_blank"/)
  assert.match(src, /rel="noopener noreferrer"/)
})

test('remover pede confirmacao e diz que os lancamentos ficam (T-08-52)', () => {
  const src = code(SECTION)
  assert.match(src, /Isso desconecta os bancos deste grupo\. Os lançamentos já importados continuam\./)
  // o botao so abre a confirmacao; a chamada fica no tratador da confirmacao
  assert.equal((src.match(/removeBankCredentials\(\)/g) ?? []).length, 1)
  const call = src.indexOf('removeBankCredentials()')
  const confirm = src.indexOf('const confirmRemoval')
  const sheet = src.indexOf('<Sheet')
  assert.ok(confirm > 0 && call > confirm && sheet > call, 'a chamada precisa estar dentro de confirmRemoval')
})

test('o botao de conectar depende das credenciais e do modo sozinho (D-05, D-08)', () => {
  const src = code(CONNECTIONS)
  assert.match(src, /useBankCredentials\(\)/)
  assert.match(src, /<BankCredentialsSection/)
  assert.match(src, /credentials\.status\?\.source === 'nenhuma'/)
  assert.match(src, /Salve as credenciais acima para conectar um banco/)
  // sem credenciais o clique nao faz nada, e o dono (ambiente) nao e bloqueado
  const open = src.slice(src.indexOf('const openChooser'))
  assert.ok(open.indexOf('if (needsCredentials) return') > 0)
  // modo sozinho conecta com a propria pessoa, antes de abrir o Sheet de escolha
  assert.ok(open.indexOf('if (isSolo)') > 0 && open.indexOf('if (isSolo)') < open.indexOf('setChoosing(true)'))
  assert.match(src, /connect\(user\?\.person \?\? 'ele'\)/)
  // textos e botoes de antes seguem
  for (const text of ['De quem é essa conexão?', 'Conectar banco', 'Reconectar', 'Desconectar', 'Sincronizar agora']) {
    assert.ok(src.includes(text), `${CONNECTIONS} sem "${text}"`)
  }
})

test('sem Vintem em texto visivel, sem emoji e dentro da escala de texto', () => {
  assert.deepEqual(scaleProblems(ALL), [])
  for (const f of NEW_FILES) {
    // identificadores podem citar a palavra; texto de tela nao
    const literals = [...code(f).matchAll(/(['"`])((?:\\.|(?!\1).)*)\1|>([^<>{}]+)</g)].map((m) => m[2] ?? m[3] ?? '')
    assert.deepEqual(
      literals.filter((t) => /vint[eé]m/i.test(t)),
      [],
      `${f} cita Vintém em texto`
    )
  }
})

test('os arquivos de credenciais nao importam services de outros dominios de gravacao', () => {
  const allowed = new Set(['@/services/bank.service'])
  for (const f of NEW_FILES) {
    const services = [...code(f).matchAll(/from '(@\/services\/[^']+)'/g)].map((m) => m[1])
    for (const s of services) assert.ok(allowed.has(s), `${f} importa ${s}`)
  }
})

test('a guarda detecta um segredo guardado ou logado', () => {
  const ruim = "localStorage.setItem('s', clientSecret)\nconsole.log(clientSecret)"
  assert.match(ruim, /localStorage|sessionStorage|indexedDB/)
  assert.match(ruim, /\bconsole\./)
})
