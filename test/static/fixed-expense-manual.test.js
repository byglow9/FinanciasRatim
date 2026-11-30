// Guarda estatica de REV-03 / D-02: marcar conta fixa como paga e sempre manual. Grava so em
// fixedExpensePayments; nunca cria nem altera lancamento, e o servidor e o nucleo compartilhado
// nao conhecem contas fixas (o banco nunca cria nem vincula esse pagamento).
// Rodar: node --test test/static/fixed-expense-manual.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
// Remove comentarios de bloco e de linha para nao dar falso positivo em texto explicativo.
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8')

function walk(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue
      walk(full, exts, out)
    } else if (exts.some((e) => entry.name.endsWith(e))) out.push(full)
  }
  return out
}

const SERVICE = 'src/services/fixedExpenses.service.ts'
const HOOK = 'src/hooks/useCycleBills.ts'

test('markAsPaid grava em PAY_COL e nao toca lancamentos', () => {
  const text = read(SERVICE)
  const start = text.indexOf('export async function markAsPaid')
  const end = text.indexOf('export async function unmarkAsPaid')
  assert.ok(start >= 0 && end >= 0 && start < end, 'cabecalhos de markAsPaid e unmarkAsPaid nao encontrados em ordem')
  const body = code(text.slice(start, end))
  assert.ok(body.trim().length > 0, 'o trecho de markAsPaid nao pode ser vazio')
  assert.ok(body.includes('PAY_COL'), 'markAsPaid precisa gravar em PAY_COL')
  for (const word of ['transactions', 'addTransaction', 'TRANSACTIONS']) {
    assert.ok(!body.includes(word), `markAsPaid menciona ${word}`)
  }
})

test('PAY_COL continua sendo a colecao fixedExpensePayments', () => {
  assert.match(code(read(SERVICE)), /const PAY_COL\s*=\s*'fixedExpensePayments'/)
})

test('o hook de contas fixas por ciclo nao importa o servico de lancamentos e usa markAsPaid', () => {
  const src = code(read(HOOK))
  assert.ok(!/@\/services\/transactions\.service/.test(src), 'useCycleBills importa transactions.service')
  assert.ok(src.includes('markAsPaid('), 'o hook precisa chamar markAsPaid(')
  assert.ok(src.includes('unmarkAsPaid('), 'o hook precisa chamar unmarkAsPaid(')
})

test('servidor e nucleo compartilhado nao mencionam contas fixas', () => {
  const files = [
    ...walk(path.join(ROOT, 'server', 'src'), ['.js']),
    ...walk(path.join(ROOT, 'shared', 'core'), ['.js']),
  ]
  assert.ok(files.length >= 8, `a varredura deveria achar ao menos 8 arquivos .js, achou ${files.length}`)
  // Unica excecao (Fase 7, D-16): a carga do resumo da IA le as contas e os pagamentos para a fala
  // conhecer o mes. Leitura apenas; a guarda abaixo garante que nunca grava nelas.
  const readOnly = 'server/src/ai/snapshot.js'
  // Segunda excecao (Fase 8, D-10): a exclusao de conta precisa apagar as contas e os pagamentos.
  // So apaga; a guarda propria mais abaixo garante que nunca cria nem altera nelas.
  const deleteOnly = 'server/src/account-delete.js'
  const hits = files
    .filter((f) => /fixedExpense/i.test(code(fs.readFileSync(f, 'utf8'))))
    .map((f) => path.relative(ROOT, f))
    .filter((f) => f !== readOnly && f !== deleteOnly)
  assert.deepEqual(hits, [], 'nada no servidor nem em shared/core pode tocar contas fixas (D-02)')
})

test('a carga do resumo da IA so le contas fixas e pagamentos, nunca grava', () => {
  const src = code(read('server/src/ai/snapshot.js'))
  assert.ok(/fixedExpense/i.test(src), 'a excecao so vale enquanto o arquivo le contas fixas')
  assert.ok(!/\)\s*\.(set|create|update|delete)\s*\(|\.add\s*\(/.test(src), 'snapshot.js nao pode gravar no Firestore')
  assert.ok(!/\bbatch\b|runTransaction|bulkWriter/i.test(src), 'snapshot.js nao pode gravar em lote')
})

test('a exclusao de conta so apaga contas fixas e pagamentos, nunca grava', () => {
  // sem os comentarios e com as cadeias quebradas em linhas juntadas num so trecho
  const src = code(read('server/src/account-delete.js'))
    .replace(/\s+\/\/.*$/gm, '')
    .replace(/\s*\n\s*\./g, '.')
  // as colecoes so aparecem na tabela; o acesso a elas e generico (por col.name) e passa pelo resto
  const entries = [
    "{ name: 'fixedExpenses', scope: 'pessoa' },",
    "{ name: 'fixedExpensePayments', scope: 'derivada', parent: 'fixedExpenses', link: 'fixedExpenseId' },",
  ]
  let rest = src
  for (const entry of entries) {
    assert.ok(rest.includes(entry), `a excecao so vale com a entrada na tabela: ${entry}`)
    rest = rest.replace(entry, '')
  }
  assert.ok(!/fixedExpense/i.test(rest), 'contas fixas so podem aparecer na tabela de exclusao')
  // toda gravacao do arquivo tem alvo fixo e conhecido; qualquer outra (inclusive generica) reprova
  assert.ok(src.includes('const ctrlRef = (uid) => db.collection(COL.accountDeletions).doc(uid)'))
  const allowed = [
    /\bctrlRef\(uid\)\.(set|create)\(/g,
    /\bdb\.collection\(COL\.(invites|settings|households)\)\.doc\([\w.]+\)\.update\(/g,
    /\b(res|inflight)\.set\(/g,
  ]
  const writes = allowed.reduce((text, re) => text.replace(re, '('), src)
  assert.ok(!/(\.|\[['"])(set|create|update|add)\b/.test(writes), 'account-delete.js so pode apagar contas fixas')
  assert.ok(!/runTransaction|bulkWriter/i.test(src), 'sem transacao nem escrita em massa')
  // em lote, so exclusao
  const batchCalls = [...src.matchAll(/\bbatch\.(\w+)/g)].map((m) => m[1])
  assert.deepEqual([...new Set(batchCalls)].sort(), ['commit', 'delete'])
  assert.equal(src.match(/db\.batch\(\)/g).length, src.match(/const batch = db\.batch\(\)/g).length)
})
