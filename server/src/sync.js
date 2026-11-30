import { Timestamp } from 'firebase-admin/firestore'
import {
  classify,
  cleanDescription,
  findDuplicate,
  mapCategory,
  normalize,
  DUPLICATE_WINDOW_DAYS,
} from '../../shared/core/classify.js'
import { settingsFor } from './household.js'
import { asResolver } from './pluggy-pool.js'
import { ownerHasCard, reconcileCardPayments } from './card-payments.js'
import { refreshCardAggregates, syncCardSnapshot, syncCardTransactions } from './card-sync.js'
import {
  DEFAULT_CATEGORY_DEFS,
  buildCategoryDefs,
  resolveCategoryId,
} from '../../shared/core/categories.js'

const DAY_MS = 24 * 60 * 60 * 1000
const CONNECTIONS = 'bankConnections'
const IMPORTS = 'bankImports'
const TRANSACTIONS = 'transactions'

let categoryChainCache = null

// id da categoria -> nomes [mais específica, ..., raiz]
async function getCategoryChains(pluggy) {
  if (categoryChainCache) return categoryChainCache
  const chains = new Map()
  try {
    const { results } = await pluggy.fetchCategories()
    const byId = new Map(results.map((c) => [c.id, c]))
    for (const c of results) {
      const names = []
      let cur = c
      while (cur && names.length < 5) {
        names.push(cur.description)
        cur = cur.parentId ? byId.get(cur.parentId) : null
      }
      chains.set(c.id, names)
    }
    categoryChainCache = chains
  } catch (err) {
    console.warn('[sync] nao foi possivel carregar categorias da Pluggy:', err.message)
  }
  return chains
}

// Definicoes de categoria do grupo, lidas por settingsFor (settings/{hid}; o casal legado volta ao
// settings/main com o dono conferido; Admin SDK ignora regras, nunca usar categorias de outro grupo).
async function getAppCategories(db, ownerId) {
  const { data } = await settingsFor(db, ownerId)
  if (!data) return DEFAULT_CATEGORY_DEFS
  if (Array.isArray(data.categoryDefs) && data.categoryDefs.length) return data.categoryDefs
  // Definições com id estável; sem categorias salvas, usa as padrão.
  return Array.isArray(data.categories) && data.categories.length
    ? buildCategoryDefs(data.categories)
    : DEFAULT_CATEGORY_DEFS
}

async function getExisting(db, ids) {
  const existing = new Set()
  for (let i = 0; i < ids.length; i += 300) {
    const refs = ids.slice(i, i + 300).map((id) => db.collection(IMPORTS).doc(id))
    const snaps = await db.getAll(...refs)
    for (const s of snaps) if (s.exists) existing.add(s.id)
  }
  return existing
}

// Reescreve descrições já importadas no formato antigo (cru do banco).
// Idempotente; não mexe no nome de lançamentos que você editou no site.
export async function cleanExistingDescriptions(db, hid) {
  if (typeof hid !== 'string' || !hid) throw new Error('cleanExistingDescriptions exige o hid do dono')
  let updated = 0
  let batch = db.batch()
  let ops = 0
  const flush = async () => {
    if (ops) await batch.commit()
    batch = db.batch()
    ops = 0
  }

  const imports = await db.collection(IMPORTS).where('ownerId', '==', hid).get()
  for (const doc of imports.docs) {
    const d = doc.data()
    const raw = d.originalDescription ?? d.description
    const clean = cleanDescription(raw)
    if (d.description === clean && d.originalDescription === raw) continue
    batch.update(doc.ref, { description: clean, originalDescription: raw })
    ops++
    if (ops >= 400) await flush()
  }

  const txs = await db
    .collection(TRANSACTIONS)
    .where('ownerId', '==', hid)
    .where('source', '==', 'bank')
    .get()
  for (const doc of txs.docs) {
    const d = doc.data()
    const raw = d.originalDescription ?? d.bankDescription ?? d.description
    const clean = cleanDescription(raw)
    const untouched = d.description === raw || d.description === d.bankDescription
    const patch = { bankDescription: clean, originalDescription: raw }
    if (untouched) patch.description = clean
    if (d.bankDescription === clean && d.originalDescription === raw && (!untouched || d.description === clean)) continue
    batch.update(doc.ref, patch)
    ops++
    updated++
    if (ops >= 400) await flush()
  }
  await flush()
  return { transactions: updated, imports: imports.size }
}

// Modo do historico do cartao (06-19, D-13), usado so pelo script do dono:
// - cardHistory 'dry-run': processa so as contas CREDIT e nao grava nada.
// - cardHistory 'apply': grava limite, compras, marcador e agregados do cartao.
// Nos dois nao ha contas BANK, ligacao de pagamentos nem gravacao do documento da conexao, e nada
// e impresso (a mensagem de erro vai so no resumo). claimedManualIds e compartilhado entre as
// conexoes de um mesmo ensaio ou aplicacao, para um manual antigo nao ser contado duas vezes.
// Sem as opcoes o comportamento e o do sync de sempre.
export async function syncConnection(db, pluggy, connection, options = {}) {
  const { cardHistory, claimedManualIds } = options
  // Valor desconhecido nunca pode virar uma rodada normal (que grava).
  if (cardHistory !== undefined && cardHistory !== 'dry-run' && cardHistory !== 'apply') {
    throw new Error('syncConnection: cardHistory invalido (use dry-run ou apply)')
  }
  const history = cardHistory !== undefined
  const dryRun = cardHistory === 'dry-run'
  const { itemId, person, ownerId } = connection
  const ref = db.collection(CONNECTIONS).doc(itemId)
  const summary = { itemId, person, imported: 0, review: 0, ignored: 0 }

  try {
    // O Admin SDK ignora as regras: sem dono explícito, nada é gravado (FUND-04).
    if (typeof ownerId !== 'string' || !ownerId) {
      throw new Error('Conexao sem dono (ownerId): rode o backfill antes de sincronizar')
    }
    const item = await pluggy.fetchItem(itemId)
    const { results: accounts } = await pluggy.fetchAccounts(itemId)
    // "Tem cartao" vale para o dono todo (CARD-04): o banco que paga a fatura do Nubank e outro
    // item, sem conta CREDIT, e o pagamento nao pode entrar como gasto comum.
    // Item com conta CREDIT ja diz que ha cartao; so os demais consultam o dono. Falha na consulta
    // nunca derruba a importacao do banco (so a mensagem vai para o log e para o resumo).
    let hasCreditCard = accounts.some((a) => a.type === 'CREDIT')
    if (!hasCreditCard && !history) {
      try {
        hasCreditCard = await ownerHasCard(db, ownerId)
      } catch (err) {
        console.warn(`[sync] cartao do dono nao consultado no item ${itemId}:`, err?.message ?? String(err))
        summary.cardPaymentError = err?.message ?? String(err)
      }
    }

    const importFrom = connection.importFrom?.toDate?.() ?? new Date(Date.now() - 30 * DAY_MS)
    const dateFrom = importFrom.toISOString().slice(0, 10)
    const windowStart = new Date(importFrom.getTime() - DUPLICATE_WINDOW_DAYS * DAY_MS)

    const [chains, appCategories, personTxSnap, personImportsSnap] = await Promise.all([
      getCategoryChains(pluggy),
      getAppCategories(db, ownerId),
      db
        .collection(TRANSACTIONS)
        .where('ownerId', '==', ownerId)
        .where('person', '==', person)
        .where('date', '>=', Timestamp.fromDate(windowStart))
        .orderBy('date', 'desc')
        .get(),
      db.collection(IMPORTS).where('ownerId', '==', ownerId).where('person', '==', person).get(),
    ])

    const manual = []
    // descrição -> { categoryId, category } já usado (aprende com as correções feitas no site);
    // categoria arquivada ou desconhecida não é reaproveitada, e o nome é sempre o atual (D-07, D-09)
    const learned = new Map()
    for (const doc of personTxSnap.docs) {
      const d = doc.data()
      if (d.source === 'bank') {
        const key = normalize(d.bankDescription ?? d.description)
        if (!key || learned.has(key)) continue
        const id = d.categoryId ?? resolveCategoryId(d.category, appCategories)
        const def = appCategories.find((c) => c.id === id)
        if (def && !def.archived) learned.set(key, { categoryId: def.id, category: def.name })
      } else {
        manual.push({ id: doc.id, type: d.type, amount: d.amount, date: d.date.toDate() })
      }
    }
    const usedManualIds = (history && claimedManualIds) || new Set()
    for (const d of personImportsSnap.docs) {
      const matched = d.data().matchedTransactionId
      if (matched) usedManualIds.add(matched)
    }

    const bankName = item.connector?.name ?? connection.connectorName ?? 'Banco'
    // Categoria do cartao pela mesma regra das demais contas (aprendida, mapeada, padrao).
    const categorize = (entry, categoryNames) => {
      const mapped = mapCategory(categoryNames, appCategories)
      return learned.get(normalize(entry.description)) ?? { categoryId: mapped.id, category: mapped.name }
    }

    for (const account of accounts) {
      // Conta CREDIT segue o caminho proprio do cartao (limite, compras com campos de cartao e
      // agregados por fatura, CARD-02/03/06/07) e nunca o classify generico das contas correntes.
      // Falha aqui nunca derruba a importacao do banco: so a mensagem vai para o log e para o
      // resumo, sem valores nem dados pessoais.
      if (account.type === 'CREDIT') {
        if (history) summary.cardAccounts = (summary.cardAccounts ?? 0) + 1
        try {
          if (!dryRun && (await syncCardSnapshot(db, { ownerId, person, itemId, account }))) {
            summary.cards = (summary.cards ?? 0) + 1
          }
          const counts = await syncCardTransactions(db, {
            ownerId, person, itemId, account, connection, bankName, categorize, usedManualIds, pluggy, chains,
            dryRun, baseline: cardHistory === 'apply' ? 'apply' : undefined,
          })
          if (!dryRun) await refreshCardAggregates(db, { ownerId, accountId: account.id })
          if (counts.skipped === 'baseline_pending') {
            // o dono ainda nao aplicou o historico: so limite e agregados (D-13)
            summary.cardHistoryPending = true
          } else {
            // so contagens (inclui a adocao do manual, D-12): nunca descricao, valor ou id
            const total = summary.cardTxs ?? {
              created: 0, updated: 0, rebound: 0, removed: 0, skippedNoBrl: 0, payments: 0,
              adopted: 0, adoptedLegacy: 0, rehomed: 0, nearMiss: 0, ambiguous: 0,
            }
            // o modo do historico traz contagens extras; o resumo normal mantem as chaves de antes
            const keys = history ? Object.keys(counts) : Object.keys(total)
            for (const key of keys) total[key] = (total[key] ?? 0) + (counts[key] ?? 0)
            summary.cardTxs = total
          }
        } catch (err) {
          const message = err?.message ?? String(err)
          if (!history) console.warn(`[sync] cartao nao gravado no item ${itemId}:`, message)
          summary.cardError = message
        }
        continue
      }
      if (history) continue
      const txs = await pluggy.fetchAllTransactions(account.id, { dateFrom })
      const existing = await getExisting(db, txs.map((t) => t.id))
      let batch = db.batch()
      let ops = 0

      for (const tx of txs) {
        if (existing.has(tx.id)) continue
        const categoryNames = [
          ...(chains.get(tx.categoryId) ?? []),
          tx.category,
          tx.merchant?.category,
        ].filter(Boolean)
        const entry = classify(tx, { accountType: account.type, hasCreditCard, categoryNames })
        if (!entry) continue

        const mapped = mapCategory(categoryNames, appCategories)
        const { categoryId, category } = learned.get(normalize(entry.description)) ?? {
          categoryId: mapped.id,
          category: mapped.name,
        }
        let { status, reason } = entry
        let matchedTransactionId = null
        if (status === 'imported') {
          matchedTransactionId = findDuplicate(entry, manual, usedManualIds)
          if (matchedTransactionId) {
            status = 'review'
            reason = 'duplicate'
            usedManualIds.add(matchedTransactionId)
          }
        }

        // Pagamento da fatura vindo da conta: transferencia vinculada, fora dos gastos (D-05).
        const isPayment = entry.cardKind === 'payment' && status === 'imported'
        const date = Timestamp.fromDate(entry.date)
        const transactionId = `bank_${tx.id}`

        batch.set(db.collection(IMPORTS).doc(tx.id), {
          ownerId,
          person,
          itemId,
          accountId: account.id,
          accountType: account.type,
          accountName: account.marketingName || account.name || '',
          bankName,
          type: entry.type,
          amount: entry.amount,
          description: entry.description,
          originalDescription: entry.raw,
          category,
          categoryId,
          date,
          status,
          reason,
          matchedTransactionId,
          transactionId: status === 'imported' ? transactionId : null,
          createdAt: Timestamp.now(),
          ...(isPayment ? { cardKind: 'payment', transfer: true } : {}),
        })
        ops++

        if (status === 'imported') {
          batch.set(db.collection(TRANSACTIONS).doc(transactionId), {
            ownerId,
            person,
            type: entry.type,
            amount: entry.amount,
            description: entry.description,
            category,
            categoryId,
            date,
            createdAt: Timestamp.now(),
            source: 'bank',
            bankImportId: tx.id,
            bankName,
            bankDescription: entry.description,
            originalDescription: entry.raw,
            ...(isPayment ? { cardKind: 'payment', transfer: true } : {}),
          })
          ops++
        }
        summary[status]++

        if (ops >= 400) {
          await batch.commit()
          batch = db.batch()
          ops = 0
        }
      }
      if (ops) await batch.commit()
    }

    // No modo do historico acaba aqui: so o cartao e tocado.
    if (history) return summary

    // Liga os pagamentos da fatura (cartao, texto na conta, transferencia propria de valor exato)
    // a fatura certa. Falha aqui nunca derruba a importacao: so a mensagem vai ao log e ao resumo.
    // Se o cartao ja falhou nesta rodada, nao ha o que ligar (e nao repete o aviso).
    try {
      if (!summary.cardError) await reconcileCardPayments(db, { ownerId })
    } catch (err) {
      const message = err?.message ?? String(err)
      console.warn(`[sync] pagamentos de fatura nao ligados no item ${itemId}:`, message)
      summary.cardPaymentError = message
    }

    await ref.set(
      {
        status: item.status,
        connectorName: item.connector?.name ?? null,
        connectorImageUrl: item.connector?.imageUrl ?? null,
        accounts: accounts.map((a) => ({
          id: a.id,
          type: a.type,
          name: a.marketingName || a.name || '',
        })),
        bankUpdatedAt: item.lastUpdatedAt ? Timestamp.fromDate(new Date(item.lastUpdatedAt)) : null,
        // Consentimento e estado de execucao para a tela de Bancos (REV-07, D-08).
        // Item sem consentimento grava null; so o codigo do erro, nunca a mensagem.
        executionStatus: item.executionStatus ?? null,
        consentExpiresAt: item.consentExpiresAt ? Timestamp.fromDate(new Date(item.consentExpiresAt)) : null,
        errorCode: item.error?.code ?? null,
        lastSyncAt: Timestamp.now(),
        lastSyncError: null,
      },
      { merge: true }
    )
  } catch (err) {
    const message = err?.message ?? String(err)
    summary.error = message
    // o modo do historico nunca grava na conexao nem imprime identificador
    if (!history) {
      console.error(`[sync] falha no item ${itemId}:`, message)
      await ref.set({ lastSyncAt: Timestamp.now(), lastSyncError: message }, { merge: true })
    }
  }
  return summary
}

// Execuções em andamento por chave (hid ou todas): a mesma chave reaproveita a execução.
// Chaves diferentes entram numa fila única para nunca processar duas conexões ao mesmo tempo.
const runs = new Map()
let tail = Promise.resolve()

// Encadeia fn na MESMA fila do sync (a exclusao de conta usa): nunca roda junto de uma conexao.
export function runExclusive(fn) {
  const job = tail.then(fn)
  tail = job.catch(() => {})
  return job
}

// Mensagem fixa gravada na conexao quando o dono dela nao tem credencial da Pluggy.
export const NO_CREDENTIALS_ERROR = 'Credenciais do banco ausentes'

// Cliente Pluggy do dono da conexao, ou nulo (D-07). Conexao sem dono segue com cliente nulo: o
// syncConnection recusa antes de usar o cliente e devolve o erro de dono ausente. Falha do
// resolvedor vale como sem credencial; o erro nunca derruba a rodada dos outros grupos.
async function clientFor(resolve, connection) {
  const ownerId = connection?.ownerId
  if (typeof ownerId !== 'string' || !ownerId) return null
  try {
    return (await resolve(ownerId)) ?? null
  } catch {
    return null
  }
}

// Uma conexao sem cliente nao e erro de servidor (D-08): fica com o erro fixo e a rodada segue.
async function syncResolved(db, resolve, connection) {
  const hasOwner = typeof connection.ownerId === 'string' && connection.ownerId
  const client = await clientFor(resolve, connection)
  if (client || !hasOwner) return syncConnection(db, client, connection)
  try {
    await db
      .collection(CONNECTIONS)
      .doc(connection.itemId)
      .set({ lastSyncAt: Timestamp.now(), lastSyncError: NO_CREDENTIALS_ERROR }, { merge: true })
  } catch (err) {
    console.error('[sync] erro fixo nao gravado:', String(err?.code ?? 'erro'))
  }
  return {
    itemId: connection.itemId,
    person: connection.person,
    imported: 0,
    review: 0,
    ignored: 0,
    skipped: 'sem-credenciais',
  }
}

// O segundo argumento e um cliente Pluggy fixo (chamadas antigas) ou um resolvedor por dono.
export function syncAll(db, pluggyOrResolver, { hid } = {}) {
  // hid vazio nunca pode virar "todas as conexões": só ausente (agendador) sincroniza tudo.
  if (hid !== undefined && (typeof hid !== 'string' || !hid)) {
    return Promise.reject(new Error('syncAll: hid invalido'))
  }
  const key = hid ?? '*'
  if (!runs.has(key)) {
    const resolve = asResolver(pluggyOrResolver)
    const job = tail.then(async () => {
      const col = db.collection(CONNECTIONS)
      const snap = await (hid ? col.where('ownerId', '==', hid) : col).get()
      const results = []
      for (const doc of snap.docs) {
        results.push(await syncResolved(db, resolve, { itemId: doc.id, ...doc.data() }))
      }
      return results
    })
    const run = job.finally(() => runs.delete(key))
    tail = run.catch(() => {})
    runs.set(key, run)
  }
  return runs.get(key)
}

// Sincroniza uma unica conexao (webhook da Pluggy, REV-06) na MESMA fila do syncAll, para nunca
// haver duas conexoes em processamento ao mesmo tempo. Rajadas do mesmo item coalescem: uma
// execucao em andamento mais uma repeticao final (o evento que chegou no meio nao se perde).
const itemRuns = new Map()

export function syncItem(db, pluggyOrResolver, itemId) {
  if (typeof itemId !== 'string' || !itemId) {
    return Promise.reject(new Error('syncItem: itemId invalido'))
  }
  const resolve = asResolver(pluggyOrResolver)
  const current = itemRuns.get(itemId)
  if (current) {
    current.again = true
    return current.promise
  }
  const state = { again: false, promise: null }
  state.promise = (async () => {
    let result = null
    try {
      do {
        state.again = false
        const job = tail.then(async () => {
          const snap = await db.collection(CONNECTIONS).doc(itemId).get()
          if (!snap.exists) return null
          return syncResolved(db, resolve, { itemId, ...snap.data() })
        })
        tail = job.catch(() => {})
        result = await job
      } while (state.again)
    } finally {
      // Sem await entre a checagem de again e esta remocao: nenhum evento se perde.
      itemRuns.delete(itemId)
    }
    return result
  })()
  itemRuns.set(itemId, state)
  return state.promise
}
