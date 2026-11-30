import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createApp } from '../src/app.js'
import { readAiConfig } from '../src/ai/config.js'
import { createChain, createProviders } from '../src/ai/providers.js'
import { createLimiter } from '../src/limiter.js'
import { createAiRouter } from '../src/ai/routes.js'
import { createBudget } from '../src/ai/budget.js'
import { createCache } from '../src/ai/cache.js'
import { createOincState } from '../src/ai/state.js'
import { createMemoryDb } from './_ai-memory-db.js'
import { createSpeech, pickSpontaneousFact } from '../src/ai/speech.js'
import { hintsOf } from '../src/ai/topics.js'
import { mapTransaction } from '../src/ai/snapshot.js'
import { labelHash } from '../../shared/core/aiCacheKey.js'
import { DATA_CLOSE, DATA_OPEN } from '../../shared/core/aiPrompt.js'
import { buildFacts, factOfTransaction } from '../../shared/core/oincFacts.js'
import { OINC_SCENES } from '../../shared/core/oincScenes.js'
import { OINC_LINES } from '../../shared/core/oincLines.js'
import { createFakeFirestore } from './_fake-firestore.js'
import { createRefill } from '../src/ai/refill.js'
import { readAiConfig as readConfig } from '../src/ai/config.js'

// Testes HTTP da fala por IA com snapshot, provedor e fetch injetados (sem rede, sem Firestore).
const ORIGIN = 'https://app.exemplo.test'
const NOW = new Date('2026-11-17T15:00:00Z')

const CLAIMS = {
  'tok-a-ele': { uid: 'u-a-ele', hid: 'casalA', person: 'ele' },
  'tok-a-ela': { uid: 'u-a-ela', hid: 'casalA', person: 'ela' },
  'tok-semhid': { uid: 'u-sem' },
}

const verifyToken = async (token) => {
  const claims = CLAIMS[token]
  if (!claims) throw new Error('token invalido')
  return claims
}

const AI_ENV = {
  AI_PROVIDERS: 'groq',
  AI_GROQ_API_KEY: 'chave-secreta-de-teste-1234',
  AI_GROQ_MODEL: 'modelo-de-teste',
}

const GOOD = 'Mais um iFood, seu trouxa. Você vai ficar sem grana no fim do mês desse jeito.'
const WRONG_STORE = 'Mais um iFood e ainda o Uber, seu trouxa, que desperdício de dinheiro.'

function tx(id, description, amount, day, categoryId, category) {
  return {
    id,
    type: 'saida',
    amount,
    category,
    categoryId,
    description,
    source: 'bank',
    person: 'ele',
    date: new Date(Date.UTC(2026, 10, day, 15)),
  }
}

// Snapshot falso: registra cada chamada de load e devolve um resumo pequeno e fixo.
function fakeSnapshot() {
  const calls = []
  return {
    calls,
    failWith: null,
    extra: {},
    async load(args) {
      calls.push(args)
      if (this.failWith) throw this.failWith
      return {
        input: {
          now: NOW,
          person: args.person,
          config: { salaryDay: 1, expectedIncomeCents: 500000 },
          categoryDefs: [
            { id: 'alimentacao', name: 'Alimentacao', kind: 'gasto' },
            { id: 'transporte', name: 'Transporte', kind: 'gasto' },
          ],
          transactions: [
            tx('t1', 'IFOOD *RESTAURANTE', 45.9, 16, 'alimentacao', 'Alimentacao'),
            tx('t2', 'UBER *TRIP', 23.5, 15, 'transporte', 'Transporte'),
          ],
          ...this.extra,
        },
        reads: 3,
        tone: 'sem-filtro',
        tabNames: this.tabNames ?? { area1: 'Nirigue', area2: 'Nirigua' },
        household: this.household,
      }
    },
  }
}

// fetch falso: responde pela fila (texto da IA ou { status }) e guarda cada pedido.
function fakeFetch(queue) {
  const requests = []
  const fn = async (url, init) => {
    requests.push({ url: String(url), init, body: JSON.parse(init.body) })
    const next = queue.length > 1 ? queue.shift() : queue[0]
    if (next && typeof next === 'object' && next.status) {
      return new Response(JSON.stringify({ errors: [{ code: next.code ?? 0 }] }), { status: next.status })
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: next } }] }), { status: 200 })
  }
  fn.requests = requests
  return fn
}

/** O fato que foi ao provedor: o JSON entre as marcas da mensagem de usuario. */
function factOf(request) {
  const user = request.body.messages.find((m) => m.role === 'user').content
  return JSON.parse(user.slice(user.indexOf(DATA_OPEN) + DATA_OPEN.length, user.indexOf(DATA_CLOSE)))
}

const promptOf = (request) => request.body.messages.map((m) => m.content).join('\n')

// Banco proprio dos testes: as provas de exemplo e de quase copia nao dependem do acervo real.
const BANK_LINE = 'O fogão pediu demissão porque o {loja} virou o dono da casa inteira.'
const BANK = { delivery: [{ id: 'delivery-t01', t: BANK_LINE, g: 'x', lote: 2 }] }

// Textos livres que geram fatos de IA (anotacao, compromisso com local e detalhe, padrao guardado),
// cada um com um nome proprio no meio, que nunca pode sair de casa.
const AI_SOURCES = {
  notes: [{ title: 'Parar de pedir comida', content: 'Combinado com o Fulgencio', date: null, person: 'ele' }],
  events: [
    {
      title: 'Dentista',
      date: new Date('2026-11-18T15:00:00Z'),
      time: '14:00',
      location: 'sala da Doutora Zulmira',
      notes: 'levar o exame para o Belarmino',
      person: 'ele',
    },
  ],
  insights: [
    {
      id: 'ele__i1',
      person: 'ele',
      type: 'delivery-heavy',
      severity: 3,
      cycleKey: '2026-11',
      subjectKind: 'category',
      subjectKey: 'alimentacao',
      metrics: { count: 4 },
    },
  ],
}
const PRIVATE_NAMES = ['Fulgencio', 'Zulmira', 'Belarmino']
const NEUTRAL = 'Segura a onda, teu bucho agradece e o cofre também.'

function captureLog() {
  const lines = []
  const push = (...a) => lines.push(a.map(String).join(' '))
  return { lines, info: push, log: push, warn: push, error: push }
}

describe('ai fala', () => {
  let server
  let base
  let snapshot
  let queue
  let fetchFn
  let log
  let db
  let clock
  let usage
  let oinc
  let speechUnderTest

  async function start(env = AI_ENV, opts = {}) {
    snapshot = fakeSnapshot()
    log = captureLog()
    fetchFn = fakeFetch(queue)
    db = createFakeFirestore()
    clock = { t: NOW.getTime() }
    const config = readAiConfig(env, log)
    const providers = createProviders(config, { fetch: fetchFn })
    const chain = opts.chain ?? createChain({ providers, config, now: () => NOW, log })
    // Com opts.spontaneous entram o teto do dia e o cache de verdade (banco em memoria).
    usage = createMemoryDb()
    const budget = opts.spontaneous ? createBudget({ db: usage, config, now: () => NOW, log }) : null
    const cache = opts.spontaneous ? createCache({ db: usage, config, now: () => NOW, log }) : null
    // Com opts.state entra o estado do OINC de verdade (banco em memoria); true usa o padrao.
    oinc = createMemoryDb()
    const state = opts.state === true ? createOincState({ db: oinc, now: () => NOW, log }) : (opts.state ?? null)
    const speech = createSpeech({ snapshot, providers: chain, config, budget, cache, log, bank: opts.bank ?? {}, state })
    speechUnderTest = speech
    const limiter = createLimiter({ max: config.burstPerMin, windowMs: 60_000, now: () => clock.t })
    const router = createAiRouter({ speech, config, db, limiter, log, state })
    const app = createApp({
      verifyToken,
      db: {},
      pluggy: {},
      sync: {},
      origins: [ORIGIN],
      features: [{ mounts: [{ path: '/api/vintem', router }] }],
    })
    await new Promise((resolve) => {
      server = app.listen(0, resolve)
    })
    base = `http://127.0.0.1:${server.address().port}`
  }

  beforeEach(() => {
    queue = [GOOD]
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
  })

  const stop = () => new Promise((resolve) => server.close(resolve))

  const post = (token, body) =>
    fetch(`${base}/api/vintem/fala`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    })

  test('pedido de lancamento percorre snapshot, prompt, provedor e validacao e devolve o texto', async () => {
    await start()
    const res = await post('tok-a-ele', { situation: 'lancamento' })
    assert.equal(res.status, 200)
    const out = await res.json()
    assert.equal(out.text, GOOD)
    assert.equal(fetchFn.requests.length, 1)
    const req = fetchFn.requests[0]
    assert.equal(req.url, 'https://api.groq.com/openai/v1/chat/completions')
    assert.equal(req.init.headers.authorization, 'Bearer chave-secreta-de-teste-1234')
    assert.equal(req.body.model, 'modelo-de-teste')
    assert.ok(req.body.max_tokens > 0)
    const fact = factOf(req)
    assert.equal(fact.cena, 'delivery')
    assert.equal(fact.loja, 'iFood', 'o fato do lancamento mais recente vai no prompt')
    assert.ok(!promptOf(req).includes('IFOOD *RESTAURANTE'), 'a descricao crua nunca vai ao provedor')
    await stop()
  })

  test('a pessoa do token e a unica consultada, mesmo com campos extras no corpo', async () => {
    await start()
    await post('tok-a-ele', { situation: 'lancamento', person: 'ela', hid: 'casalB', ownerId: 'casalB' })
    await post('tok-a-ela', { situation: 'abertura' })
    assert.deepEqual(
      snapshot.calls.map((c) => [c.hid, c.person]),
      [
        ['casalA', 'ele'],
        ['casalA', 'ela'],
      ]
    )
    await stop()
  })

  test('situacoes com dado novo pedem snapshot fresco; abertura e espiar nao', async () => {
    await start()
    for (const situation of ['lancamento', 'limite', 'sync', 'abertura', 'espiar']) {
      await post('tok-a-ele', { situation })
    }
    assert.deepEqual(
      snapshot.calls.map((c) => c.fresh),
      [true, true, true, false, false]
    )
    await stop()
  })

  test('saida de lancamento que cita outra loja do resumo e reprovada e a resposta e text null', async () => {
    queue = [WRONG_STORE]
    await start()
    const res = await post('tok-a-ele', { situation: 'lancamento' })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { text: null })
    await stop()
  })

  test('saida reprovada cai no proximo provedor da lista e a fala aprovada dele e a resposta', async () => {
    queue = [WRONG_STORE, GOOD]
    await start({ ...AI_ENV, AI_PROVIDERS: 'groq,xai', AI_XAI_API_KEY: 'chave-xai-de-teste-1234', AI_XAI_MODEL: 'modelo-xai' })
    const res = await post('tok-a-ele', { situation: 'lancamento' })
    assert.deepEqual(await res.json(), { text: GOOD })
    assert.deepEqual(
      fetchFn.requests.map((r) => new URL(r.url).host),
      ['api.groq.com', 'api.x.ai']
    )
    await stop()
  })

  test('sem provedor configurado a rota responde text null e avisa no log', async () => {
    await start({})
    const res = await post('tok-a-ele', { situation: 'lancamento' })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { text: null })
    assert.equal(fetchFn.requests.length, 0)
    await stop()
  })

  test('provedor com erro 5xx nao vira erro para o cliente', async () => {
    queue = [{ status: 503 }]
    await start()
    const res = await post('tok-a-ele', { situation: 'lancamento' })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { text: null })
    await stop()
  })

  test('sem token a resposta e 401 e nada e gerado', async () => {
    await start()
    const res = await post(null, { situation: 'lancamento' })
    assert.equal(res.status, 401)
    assert.equal(snapshot.calls.length, 0)
    await stop()
  })

  test('situacao fora da lista ou ausente da 400', async () => {
    await start()
    for (const body of [{ situation: 'xingar' }, {}, { situation: 7 }, { situation: 'espiada' }]) {
      const res = await post('tok-a-ele', body)
      assert.equal(res.status, 400, JSON.stringify(body))
    }
    assert.equal(snapshot.calls.length, 0)
    await stop()
  })

  const putTx = (id, data) =>
    db.store.set(`transactions/${id}`, {
      type: 'saida',
      amount: 30,
      category: 'Alimentacao',
      categoryId: 'alimentacao',
      source: 'bank',
      date: new Date(Date.UTC(2026, 10, 17, 12)),
      ...data,
    })

  test('transactionId de outro casal, de outra pessoa e inexistente dao a mesma resposta 404', async () => {
    await start()
    putTx('mine', { ownerId: 'casalA', person: 'ele', description: 'RAPPI *PEDIDO' })
    putTx('outro-casal', { ownerId: 'casalB', person: 'ele', description: 'RAPPI *PEDIDO' })
    putTx('outra-pessoa', { ownerId: 'casalA', person: 'ela', description: 'RAPPI *PEDIDO' })
    const bodies = []
    for (const transactionId of ['outro-casal', 'outra-pessoa', 'nao-existe', '../x', 'a/b', 7]) {
      const res = await post('tok-a-ele', { situation: 'lancamento', transactionId })
      assert.equal(res.status, 404, String(transactionId))
      bodies.push(await res.text())
    }
    assert.equal(new Set(bodies).size, 1, 'a mesma mensagem para todos')
    assert.equal(snapshot.calls.length, 0, 'nada foi gerado')
    assert.equal(fetchFn.requests.length, 0)
    await stop()
  })

  test('transactionId proprio vira o lancamento da fala', async () => {
    queue = ['Mais um Rappi, seu trouxa. Assim o mês acaba antes de começar.']
    await start()
    putTx('mine', { ownerId: 'casalA', person: 'ele', description: 'RAPPI *PEDIDO' })
    const res = await post('tok-a-ele', { situation: 'lancamento', transactionId: 'mine' })
    assert.equal(res.status, 200)
    assert.equal((await res.json()).text, 'Mais um Rappi, seu trouxa. Assim o mês acaba antes de começar.')
    assert.equal(factOf(fetchFn.requests[0]).loja, 'Rappi', 'o fato e o do lancamento do id')
    await stop()
  })

  test('campos extras do corpo (texto, valores, hid) sao ignorados e nunca chegam ao resumo', async () => {
    await start()
    const res = await post('tok-a-ele', {
      situation: 'lancamento',
      text: 'texto-injetado-pelo-cliente',
      summary: { ultimoLancamento: { loja: 'LojaInventada' } },
      amount: 987654,
      valor: 'R$ 1.234,56',
      hid: 'casalB',
      ownerId: 'casalB',
      person: 'ela',
    })
    assert.equal(res.status, 200)
    const prompt = fetchFn.requests[0].body.messages.map((m) => m.content).join('\n')
    for (const bad of ['texto-injetado-pelo-cliente', 'LojaInventada', '987654', '1.234,56']) {
      assert.ok(!prompt.includes(bad), bad)
    }
    assert.deepEqual(snapshot.calls[0], { hid: 'casalA', person: 'ele', fresh: true })
    await stop()
  })

  test('categoryId invalido ou desconhecido e ignorado e a fala sai normal', async () => {
    await start()
    for (const categoryId of ['Cat/../x', 'x'.repeat(41), 42, 'naoexiste', 'transporte']) {
      const res = await post('tok-a-ele', { situation: 'limite', categoryId })
      assert.equal(res.status, 200, String(categoryId))
    }
    await stop()
  })

  test('so o fato vai ao provedor: nada de outro lancamento nem campo do resumo antigo', async () => {
    await start()
    snapshot.extra = { goals: [{ name: 'Viagem', targetCents: 100000, currentCents: 25000 }], porquinhoCents: 123400 }
    await post('tok-a-ele', { situation: 'lancamento' })
    const sent = promptOf(fetchFn.requests[0])
    // Descricao e valor do outro lancamento, dados de meta e Porquinho e os campos do resumo antigo.
    for (const bad of ['Uber', 'UBER', '23,50', 'Viagem', '1.234', 'podeGastar', 'ultimoLancamento', '"porquinho"', '"assuntos"', 'semLimite', '"lojas"']) {
      assert.ok(!sent.includes(bad), `corpo: ${bad}`)
    }
    assert.deepEqual(Object.keys(factOf(fetchFn.requests[0])).sort(), ['cena', 'loja', 'quando', 'valor'])
    await stop()
  })

  test('fala que cita marca fora do fato ou quase copia um exemplo vira text null', async () => {
    queue = ['R$ 45,90 no iFood e o Uber ainda esperando, seu trouxa.']
    await start()
    assert.deepEqual(await (await post('tok-a-ele', { situation: 'lancamento' })).json(), { text: null })
    await stop()

    const copy = BANK_LINE.replace('{loja}', 'iFood')
    queue = [copy]
    await start(AI_ENV, { bank: BANK })
    assert.deepEqual(await (await post('tok-a-ele', { situation: 'lancamento' })).json(), { text: null })
    assert.ok(fetchFn.requests[0].body.messages[0].content.includes(copy), 'o exemplo do banco injetado foi no pedido')
    await stop()

    // sem o banco do teste a mesma frase passa: so o exemplo a reprovava
    await start(AI_ENV, { bank: {} })
    assert.deepEqual(await (await post('tok-a-ele', { situation: 'lancamento' })).json(), { text: copy })
    await stop()
  })

  test('sem AI_REQUIRE_PROFANITY a fala sem palavrao passa; com ele ligado, nao', async () => {
    queue = [NEUTRAL]
    await start()
    assert.equal(readAiConfig(AI_ENV, { warn() {} }).requireProfanity, false)
    assert.deepEqual(await (await post('tok-a-ele', { situation: 'lancamento' })).json(), { text: NEUTRAL })
    await stop()

    await start({ ...AI_ENV, AI_REQUIRE_PROFANITY: 'true' })
    assert.deepEqual(await (await post('tok-a-ele', { situation: 'lancamento' })).json(), { text: null })
    await stop()
  })

  test('AI_MAX_TOKENS_FACTOR multiplica o limite de tokens do pedido', async () => {
    await start()
    await post('tok-a-ele', { situation: 'lancamento' })
    const plain = fetchFn.requests[0].body.max_tokens
    await stop()
    await start({ ...AI_ENV, AI_MAX_TOKENS_FACTOR: '4' })
    await post('tok-a-ele', { situation: 'lancamento' })
    assert.equal(fetchFn.requests[0].body.max_tokens, plain * 4)
    await stop()
  })

  test('AI_LIVE=false: text null sem ler dados, sem teto e sem provedor (D-15)', async () => {
    await start({ ...AI_ENV, AI_LIVE: 'false' }, { spontaneous: true })
    snapshot.extra = AI_SOURCES
    for (const situation of ['lancamento', 'limite', 'sync', 'abertura', 'espiar']) {
      const res = await post('tok-a-ele', { situation })
      assert.equal(res.status, 200, situation)
      assert.deepEqual(await res.json(), { text: null }, situation)
    }
    assert.equal(snapshot.calls.length, 0)
    assert.equal(fetchFn.requests.length, 0)
    assert.deepEqual(Object.keys(usage.all('aiUsage') ?? {}), [])
    await stop()
  })

  test('config montada a mao, sem live nem tokensFactor, gera como antes', async () => {
    const sent = []
    const speech = createSpeech({
      snapshot: fakeSnapshot(),
      providers: {
        complete: async (args) => {
          sent.push(args)
          return { ok: true, text: GOOD }
        },
      },
      config: { requireProfanity: false, totalBudgetMs: 6000 },
      bank: {},
    })
    assert.deepEqual(await speech.generate({ hid: 'casalA', person: 'ele', situation: 'lancamento' }), { text: GOOD, source: 'ia' })
    assert.equal(sent[0].maxTokens, 120)
  })

  test('limite fala da categoria pedida e categoria sem aviso nao vira fala de outra', async () => {
    queue = [NEUTRAL]
    await start()
    snapshot.extra = {
      config: {
        salaryDay: 1,
        expectedIncomeCents: 500000,
        limits: {
          alimentacao: [{ from: '2026-11', cents: 4000 }],
          transporte: [{ from: '2026-11', cents: 2500 }],
        },
      },
    }
    await post('tok-a-ele', { situation: 'limite', categoryId: 'transporte' })
    assert.equal(factOf(fetchFn.requests[0]).cena, 'limite-quase')
    assert.equal(factOf(fetchFn.requests[0]).categoria, 'Transporte')
    await post('tok-a-ele', { situation: 'limite', categoryId: 'alimentacao' })
    assert.equal(factOf(fetchFn.requests[1]).cena, 'limite-estourou')
    assert.equal(fetchFn.requests[1].body.max_tokens, 200, 'estouro aceita fala longa (D-02)')
    // categoria desconhecida: o aviso de maior prioridade
    await post('tok-a-ele', { situation: 'limite', categoryId: 'naoexiste' })
    assert.equal(factOf(fetchFn.requests[2]).categoria, 'Alimentacao')
    await stop()

    await start()
    snapshot.extra = { config: { salaryDay: 1, expectedIncomeCents: 500000, limits: { alimentacao: [{ from: '2026-11', cents: 4000 }] } } }
    assert.deepEqual(await (await post('tok-a-ele', { situation: 'limite', categoryId: 'transporte' })).json(), { text: null })
    assert.equal(fetchFn.requests.length, 0)
    await stop()
  })

  test('parcela do cartao chega ao fato porque o snapshot repassa installment e cardKind', async () => {
    const mapped = mapTransaction('p1', {
      type: 'saida',
      amount: 120,
      description: 'LOJA QUALQUER 1/10',
      source: 'bank',
      cardKind: 'purchase',
      installment: { n: 1, total: 10, source: 'banco' },
      date: NOW,
    })
    assert.equal(mapped.cardKind, 'purchase')
    assert.deepEqual(mapped.installment, { n: 1, total: 10, source: 'banco' })
    const fact = factOfTransaction(mapped, [], { surface: 'ia', now: NOW })
    assert.equal(fact.cena, 'parcelamento')
    assert.equal(fact.slots.vezes, '10 vezes')
    const payment = mapTransaction('p2', { type: 'saida', amount: 10, cardKind: 'payment', date: NOW })
    assert.equal(factOfTransaction(payment, [], { surface: 'ia', now: NOW }), null)
  })

  test('rajada acima de AI_BURST_PER_MIN responde 429 e libera depois de um minuto', async () => {
    await start({ ...AI_ENV, AI_BURST_PER_MIN: '2' })
    assert.equal((await post('tok-a-ele', { situation: 'abertura' })).status, 200)
    assert.equal((await post('tok-a-ele', { situation: 'abertura' })).status, 200)
    const res = await post('tok-a-ele', { situation: 'abertura' })
    assert.equal(res.status, 429)
    assert.deepEqual(await res.json(), { error: 'Muitos pedidos' })
    assert.ok(Number(res.headers.get('retry-after')) >= 1)
    assert.equal(snapshot.calls.length, 2, 'o pedido barrado nao gera nada')
    // outro usuario nao e afetado
    assert.equal((await post('tok-a-ela', { situation: 'abertura' })).status, 200)
    clock.t += 61_000
    assert.equal((await post('tok-a-ele', { situation: 'abertura' })).status, 200)
    await stop()
  })

  test('falha interna de geracao da 200 com text null e nao vaza a mensagem', async () => {
    await start()
    snapshot.failWith = new Error('segredo-interno-do-banco')
    const res = await post('tok-a-ele', { situation: 'lancamento' })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { text: null })
    assert.ok(!log.lines.join('\n').includes('segredo-interno-do-banco'))
    await stop()
  })

  test('prazo total da rota estourado devolve text null sem esperar o provedor', async () => {
    const never = { complete: () => new Promise(() => {}) }
    await start({ ...AI_ENV, AI_TOTAL_BUDGET_MS: '60' }, { chain: never })
    const started = Date.now()
    const res = await post('tok-a-ele', { situation: 'abertura' })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { text: null })
    assert.ok(Date.now() - started < 2000)
    await stop()
  })

  test('o log capturado nao tem nada do fato, da descricao, do texto gerado nem da chave', async () => {
    await start()
    putTx('mine', { ownerId: 'casalA', person: 'ele', description: 'RAPPI *PEDIDO' })
    await post('tok-a-ele', { situation: 'lancamento' })
    await post('tok-a-ele', { situation: 'lancamento', transactionId: 'mine' })
    queue.splice(0, queue.length, WRONG_STORE)
    await post('tok-a-ela', { situation: 'abertura' })
    snapshot.extra = AI_SOURCES
    await post('tok-a-ele', { situation: 'abertura' })
    const everything = log.lines.join('\n')
    assert.ok(everything.length > 0)
    for (const secret of ['chave-secreta-de-teste', GOOD, 'trouxa', 'iFood', 'IFOOD', 'Rappi', 'R$', 'alimentacao', 'Alimentacao', 'casalA', 'u-a-ele', 'tok-a-ele', 'Dentista', 'comida', ...PRIVATE_NAMES]) {
      assert.ok(!everything.includes(secret), `vazou no log: ${secret}`)
    }
    await stop()
  })

  test('a configuracao desliga provedor sem chave ou sem modelo sem lancar', () => {
    const lines = []
    const config = readAiConfig(
      {
        AI_PROVIDERS: 'cloudflare,groq,xai,inexistente',
        AI_CF_ACCOUNT_ID: 'conta123456',
        AI_CF_API_TOKEN: 'token-cloudflare-1234',
        // sem modelo do Cloudflare
        AI_GROQ_API_KEY: 'chave-groq-1234567',
        AI_GROQ_MODEL: 'modelo-a',
        // sem chave do xAI
        AI_XAI_MODEL: 'modelo-b',
      },
      { warn: (l) => lines.push(l) }
    )
    assert.deepEqual(
      config.providers.map((p) => p.id),
      ['groq']
    )
    assert.ok(lines.some((l) => l.includes('cloudflare')))
    assert.ok(lines.some((l) => l.includes('xai')))
    assert.ok(!lines.some((l) => l.includes('token-cloudflare') || l.includes('chave-groq')))
  })

  test('a configuracao usa os padroes e volta ao padrao com numero invalido', () => {
    const c = readAiConfig({ AI_TIMEOUT_MS: 'abc', AI_REACTION_TIMEOUT_MS: '99999', AI_BURST_PER_MIN: '-3' }, { warn() {} })
    assert.equal(c.timeoutMs, 4000)
    assert.equal(c.totalBudgetMs, 6000)
    assert.equal(c.dailyCapPerUser, 100)
    assert.equal(c.cacheTtlHours, 24)
    assert.equal(c.cacheVariants, 3)
    assert.equal(c.requireProfanity, false)
    assert.equal(c.openPerDay, 200)
    assert.equal(c.peekPerDay, 200)
    assert.equal(c.peekFirstMs, 60000)
    assert.equal(c.peekMinMs, 150000)
    assert.equal(c.peekMaxMs, 210000)
    assert.equal(c.burstPerMin, 20)
    assert.equal(c.reactionTimeoutMs, 2500)
    assert.deepEqual(c.providers, [])
    assert.equal(readAiConfig({ AI_REACTION_TIMEOUT_MS: '3000' }, { warn() {} }).reactionTimeoutMs, 3000)
    assert.equal(readAiConfig({ AI_REACTION_TIMEOUT_MS: '1000' }, { warn() {} }).reactionTimeoutMs, 2500)
  })

  const getHints = (token) =>
    fetch(`${base}/api/vintem/hints`, { headers: token ? { authorization: `Bearer ${token}` } : {} })

  test('GET /hints devolve as frequencias e o prazo da configuracao do servidor', async () => {
    await start({
      ...AI_ENV,
      VINTEM_PEEK_FIRST_MS: '90000',
      VINTEM_PEEK_MIN_MS: '120000',
      VINTEM_PEEK_MAX_MS: '240000',
      AI_PEEK_PER_DAY: '4',
      AI_OPEN_PER_DAY: '2',
      AI_REACTION_TIMEOUT_MS: '3200',
    })
    const res = await getHints('tok-a-ele')
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), {
      peekFirstMs: 90000,
      peekMinMs: 120000,
      peekMaxMs: 240000,
      peekPerDay: 4,
      openPerDay: 2,
      reactionTimeoutMs: 3200,
    })
    assert.equal(snapshot.calls.length, 0, 'hints nao le dado nenhum')
    assert.equal((await getHints(null)).status, 401)
    await stop()
  })

  test('GET /hints sem configuracao devolve os padroes (prazo de 2500 ms)', async () => {
    await start()
    assert.deepEqual(await (await getHints('tok-a-ela')).json(), {
      peekFirstMs: 60000,
      peekMinMs: 150000,
      peekMaxMs: 210000,
      peekPerDay: 200,
      openPerDay: 200,
      reactionTimeoutMs: 2500,
    })
    await stop()
  })

  test('o prazo das reacoes fica entre 1500 e 4000: fora disso volta a 2500', async () => {
    const cases = [
      ['1500', 1500],
      ['4000', 4000],
      ['1499', 2500],
      ['4001', 2500],
      ['0', 2500],
      ['99999999', 2500],
      ['abc', 2500],
      ['2000.5', 2500],
    ]
    for (const [raw, expected] of cases) {
      await start({ ...AI_ENV, AI_REACTION_TIMEOUT_MS: raw })
      const out = await (await getHints('tok-a-ele')).json()
      assert.equal(out.reactionTimeoutMs, expected, `AI_REACTION_TIMEOUT_MS=${raw}`)
      await stop()
    }
    // A rota sanea mesmo que receba uma configuracao que nao passou pelo readAiConfig.
    for (const [value, expected] of [[100, 2500], [60000, 2500], [undefined, 2500], [3999, 3999]]) {
      assert.equal(hintsOf({ reactionTimeoutMs: value }).reactionTimeoutMs, expected, String(value))
    }
  })

  test('a primeira espera nunca fica abaixo do piso de 60 s', async () => {
    for (const [raw, expected] of [['1', 60000], ['59999', 60000], ['abc', 60000], ['75000', 75000], ['9000000000', 86400000]]) {
      assert.equal(hintsOf(readAiConfig({ VINTEM_PEEK_FIRST_MS: raw }, { warn() {} })).peekFirstMs, expected, raw)
    }
    // Configuracao que nao passou pelo readAiConfig tambem e saneada.
    for (const [value, expected] of [[undefined, 60000], [5, 60000], [61000, 61000]]) {
      assert.equal(hintsOf({ peekFirstMs: value }).peekFirstMs, expected, String(value))
    }
    assert.deepEqual([hintsOf({}).peekMinMs, hintsOf({}).peekMaxMs], [150000, 210000])
  })

  test('intervalo absurdo e saneado: piso de 60 s e maximo nunca abaixo do minimo', async () => {
    await start({ ...AI_ENV, VINTEM_PEEK_MIN_MS: '1', VINTEM_PEEK_MAX_MS: '2' })
    let out = await (await getHints('tok-a-ele')).json()
    assert.deepEqual([out.peekMinMs, out.peekMaxMs], [60000, 60000])
    await stop()

    await start({ ...AI_ENV, VINTEM_PEEK_MIN_MS: '600000', VINTEM_PEEK_MAX_MS: '120000' })
    out = await (await getHints('tok-a-ele')).json()
    assert.deepEqual([out.peekMinMs, out.peekMaxMs], [600000, 600000])
    await stop()

    await start({ ...AI_ENV, VINTEM_PEEK_MIN_MS: '9000000000', VINTEM_PEEK_MAX_MS: '-5', AI_PEEK_PER_DAY: '0' })
    out = await (await getHints('tok-a-ele')).json()
    assert.deepEqual([out.peekMinMs, out.peekMaxMs, out.peekPerDay], [86400000, 86400000, 0])
    await stop()
  })

  const usageDoc = (person = 'ele') => usage.read('aiUsage', `casalA__${person}__2026-11-17`)
  const say = async (situation, token = 'tok-a-ele', body = {}) => (await post(token, { situation, ...body })).json()
  const TOPIC_RE = /^(.+)-[0-9a-f]{8}$/
  const sceneOf = (topic) => TOPIC_RE.exec(topic)?.[1]

  /** Os fatos de IA que a entrada atual do snapshot falso produz, na ordem de prioridade. */
  async function aiFacts() {
    const other = fakeSnapshot()
    other.extra = AI_SOURCES
    const snap = await other.load({ person: 'ele' })
    return buildFacts(snap.input, { surface: 'ia' }).filter((f) => f.via === 'ia')
  }

  test('anotacao, local, detalhe e padrao chegam ao provedor filtrados, sem nome proprio', async () => {
    queue = [NEUTRAL]
    await start(AI_ENV, { spontaneous: true })
    snapshot.extra = AI_SOURCES
    for (let i = 0; i < 3; i += 1) assert.equal((await say('espiar')).text, NEUTRAL, `espiada ${i}`)
    const facts = fetchFn.requests.map(factOf)
    const note = facts.find((f) => f.anotacao)
    const event = facts.find((f) => f.local)
    const pattern = facts.find((f) => f.padrao)
    assert.match(note.anotacao, /Parar de pedir comida/)
    assert.match(note.texto, /Combinado com/)
    assert.match(event.local, /sala/)
    assert.match(event.detalhe, /levar o exame/)
    assert.ok(pattern.cena, 'o padrao guardado vai como fato')
    const bodies = fetchFn.requests.map((r) => JSON.stringify(r.body)).join('\n')
    for (const name of PRIVATE_NAMES) assert.ok(!bodies.includes(name), `nome saiu: ${name}`)
    await stop()
  })

  test('meta e categoria com nome de pessoa nao aparecem no corpo enviado ao provedor', async () => {
    queue = [NEUTRAL]
    const extra = {
      categoryDefs: [{ id: 'alimentacao', name: 'Mesada do Waldisney', kind: 'gasto' }],
      config: { salaryDay: 1, expectedIncomeCents: 500000, limits: { alimentacao: [{ from: '2026-11', cents: 4000 }] } },
      goals: [{ name: 'Presente do Hermenegildo', targetCents: 100000, currentCents: 25000 }],
      transactions: [tx('t1', 'LOJINHA 123', 45.9, 16, 'alimentacao', 'Mesada do Waldisney')],
    }
    // a meta so vira fala espontanea em suave e direto
    await start(AI_ENV, { spontaneous: true })
    snapshot.extra = extra
    const load = snapshot.load.bind(snapshot)
    snapshot.load = async (args) => ({ ...(await load(args)), tone: 'direto' })
    await say('limite', 'tok-a-ele', { categoryId: 'alimentacao' })
    await say('lancamento')
    for (let i = 0; i < 6; i += 1) await say('espiar')
    assert.ok(fetchFn.requests.length >= 3)
    const bodies = fetchFn.requests.map((r) => JSON.stringify(r.body)).join('\n')
    assert.ok(!bodies.includes('Waldisney'), 'nome de categoria')
    assert.ok(!bodies.includes('Hermenegildo'), 'nome na meta')
    await stop()
  })

  test('sem-filtro sem fato de IA: abertura e espiada devolvem null sem provedor, teto nem assunto (D-10)', async () => {
    await start(AI_ENV, { spontaneous: true })
    // ha muito o que comentar pelo acervo (compras, metas, Porquinho), mas nada para a IA
    snapshot.extra = { goals: [{ name: 'Viagem', targetCents: 100000, currentCents: 25000 }], porquinhoCents: 123400 }
    assert.deepEqual(await say('abertura'), { text: null })
    assert.deepEqual(await say('espiar'), { text: null })
    assert.equal(fetchFn.requests.length, 0)
    assert.deepEqual(Object.keys(usage.all('aiUsage') ?? {}), [], 'nenhum teto nem assunto consumido')
    await stop()
  })

  test('assunto cena-hash, sem repetir no dia, do fato de IA de maior prioridade para o menor', async () => {
    queue = [NEUTRAL]
    await start({ ...AI_ENV, AI_PEEK_PER_DAY: '3' }, { spontaneous: true })
    snapshot.extra = AI_SOURCES
    const expected = (await aiFacts()).map((f) => `${f.cena}-${labelHash(f.key)}`)
    assert.equal(expected.length, 3)
    for (let i = 1; i <= 3; i += 1) assert.equal((await say('espiar')).text, NEUTRAL, `espiada ${i}`)
    const day = usageDoc()
    assert.deepEqual(day.assuntos, expected)
    for (const topic of day.assuntos) assert.ok(Object.hasOwn(OINC_SCENES, sceneOf(topic)), topic)
    assert.equal(day.espiar, 3)
    assert.equal(day.abertura, undefined)
    assert.equal(day.calls, 3, 'a fala espontanea conta no teto diario da pessoa (D-03)')
    assert.deepEqual(await say('espiar'), { text: null }, 'teto do dia')
    assert.equal(fetchFn.requests.length, 3)
    assert.ok(promptOf(fetchFn.requests[0]).includes('espiando o app'), 'o prompt e o da espiada')
    for (const request of fetchFn.requests) assert.equal(request.body.max_tokens, 120)
    await stop()
  })

  test('abertura e espiada dividem a lista de assuntos do dia', async () => {
    queue = [NEUTRAL]
    await start(AI_ENV, { spontaneous: true })
    snapshot.extra = AI_SOURCES
    await say('abertura')
    await say('espiar')
    const day = usageDoc()
    assert.deepEqual([day.abertura, day.espiar], [1, 1])
    assert.equal(day.assuntos.length, 2)
    assert.notEqual(day.assuntos[0], day.assuntos[1], 'o assunto da abertura voltou na espiada')
    await stop()
  })

  test('suave e direto: a fala espontanea segue podendo falar de qualquer fato (D-35)', async () => {
    for (const tone of ['suave', 'direto']) {
      queue = [NEUTRAL]
      await start(AI_ENV, { spontaneous: true, bank: BANK })
      const load = snapshot.load.bind(snapshot)
      snapshot.load = async (args) => ({ ...(await load(args)), tone })
      assert.equal((await say('abertura')).text, NEUTRAL, tone)
      assert.equal((await say('espiar')).text, NEUTRAL, tone)
      const day = usageDoc()
      assert.equal(day.assuntos.length, 2)
      // o de maior prioridade e o gasto de ontem (iFood), via acervo
      assert.equal(sceneOf(day.assuntos[0]), 'delivery')
      assert.ok(!promptOf(fetchFn.requests[0]).includes('fogão pediu demissão'), 'sem exemplo do acervo')
      await stop()
    }
  })

  const sceneFact = (cena, prioridade, via, slots = { dias: '2 dias' }, key = `k:${cena}`) => ({ cena, prioridade, via, slots, key })
  const topicFor = (fact) => `${fact.cena}-${labelHash(fact.key)}`

  test('pickSpontaneousFact: via ia no sem filtro, qualquer origem nos outros, o novo antes do repetido', () => {
    const facts = [
      sceneFact('compra', 70, 'acervo'),
      sceneFact('delivery', 60, 'ia'),
      sceneFact('agenda-notas', 35, 'ia'),
      sceneFact('porco-chapaduxo', 8, 'acervo'),
      sceneFact('do-nada', 10, 'acervo', {}, 'sempre:do-nada'),
    ]
    const [compra, delivery, notas] = facts.map(topicFor)
    const pick = (tone, used) => pickSpontaneousFact(facts, { tone, used })?.cena ?? null
    assert.equal(pick('sem-filtro', []), 'delivery')
    assert.equal(pick('sem-filtro', [delivery]), 'agenda-notas')
    assert.equal(pick('direto', []), 'compra')
    assert.equal(pick('suave', [compra]), 'delivery')
    // tudo ja saiu: recomeca pelo menos recente, nunca pelo ultimo da lista
    assert.equal(pick('sem-filtro', [delivery, notas]), 'delivery')
    assert.equal(pick('sem-filtro', [notas, delivery]), 'agenda-notas')
    // fora do sem filtro: nada da voz nova nem pedido vazio, nem no rodizio
    assert.equal(pick('direto', [compra, delivery, notas]), 'compra')
    assert.equal(pick('direto', [delivery, notas, compra]), 'delivery')
    assert.equal(pickSpontaneousFact([], { tone: 'direto' }), null)
    assert.equal(pickSpontaneousFact([...facts].reverse(), { tone: 'direto' }).cena, 'compra')
  })

  test('pickSpontaneousFact: nunca a cena da fala anterior, e com uma cena so fica calado (D-35)', () => {
    const first = sceneFact('conta-fixa', 60, 'ia', {}, 'conta:luz')
    const second = sceneFact('conta-fixa', 55, 'ia', {}, 'conta:agua')
    const other = sceneFact('delivery', 20, 'ia', {}, 'tx:t1')
    for (const tone of ['suave', 'direto', 'sem-filtro']) {
      // fato novo da mesma cena da fala anterior perde para um repetido de outra cena
      assert.equal(pickSpontaneousFact([first, second, other], { tone, used: [topicFor(other), topicFor(first)] }), other, tone)
      assert.equal(pickSpontaneousFact([first, second, other], { tone, used: [topicFor(first), topicFor(other)] }), second, tone)
      assert.equal(pickSpontaneousFact([first, second], { tone, used: [topicFor(first)] }), null, tone)
      assert.equal(pickSpontaneousFact([first], { tone, used: [topicFor(first)] }), null, tone)
    }
  })

  test('um fato so: a segunda espiada nao tem o que dizer; com dois, quatro espiadas alternam', async () => {
    const budget = createBudget({ db: createMemoryDb(), config: { peekPerDay: 10 }, now: () => NOW, log: { warn() {} } })
    const who = { hid: 'casalA', person: 'ele' }
    const spoken = async (facts) => {
      const day = await budget.readDay(who)
      const fact = pickSpontaneousFact(facts, { tone: 'direto', used: day.assuntos })
      if (fact) await budget.commitSpontaneous({ ...who, kind: 'espiar', topic: topicFor(fact) })
      return fact?.cena ?? null
    }
    const only = [sceneFact('compra', 70, 'acervo')]
    assert.deepEqual([await spoken(only), await spoken(only)], ['compra', null])
    const two = [...only, sceneFact('delivery', 60, 'acervo')]
    const four = []
    for (let i = 0; i < 4; i += 1) four.push(await spoken(two))
    assert.deepEqual(four, ['delivery', 'compra', 'delivery', 'compra'])
  })

  test('suave e direto: quatro espiadas com dois fatos alternam as duas cenas', async () => {
    for (const tone of ['suave', 'direto']) {
      queue = [NEUTRAL]
      await start(AI_ENV, { spontaneous: true })
      // sem lancamento nem renda esperada sobram so dois fatos para comentar
      snapshot.extra = { transactions: [], config: { salaryDay: 1 } }
      const load = snapshot.load.bind(snapshot)
      snapshot.load = async (args) => ({ ...(await load(args)), tone })
      const scenes = []
      for (let i = 0; i < 4; i += 1) {
        assert.equal((await say('espiar')).text, NEUTRAL, `${tone} espiada ${i}`)
        scenes.push(sceneOf(usageDoc().assuntos.at(-1)))
      }
      assert.deepEqual(scenes, ['do-nada', 'entrou', 'do-nada', 'entrou'], tone)
      assert.equal(usageDoc().espiar, 4)
      assert.equal(usageDoc().assuntos.length, 2, 'cada assunto uma vez')
      await stop()
    }
  })

  test('o teto diario da pessoa vale para a espiada e o acerto de cache nao conta', async () => {
    queue = [NEUTRAL]
    await start({ ...AI_ENV, AI_DAILY_CAP_PER_USER: '1', AI_CACHE_VARIANTS: '1' }, { spontaneous: true })
    snapshot.extra = AI_SOURCES
    assert.equal((await say('espiar')).text, NEUTRAL)
    assert.deepEqual(await say('espiar'), { text: null })
    assert.equal(fetchFn.requests.length, 1)
    // Sem o contador do dia, o mesmo assunto sai do cache: conta a espiada, nao a chamada.
    await usage.collection('aiUsage').doc('casalA__ele__2026-11-17').delete()
    assert.equal((await say('espiar')).text, NEUTRAL)
    assert.equal(fetchFn.requests.length, 1)
    assert.deepEqual([usageDoc().espiar, usageDoc().calls], [1, 0])
    await stop()
  })

  test('na fala espontanea pessoa e casal vem so do token', async () => {
    queue = [NEUTRAL]
    await start(AI_ENV, { spontaneous: true })
    snapshot.extra = AI_SOURCES
    const first = (await aiFacts())[0]
    await say('espiar', 'tok-a-ele', { person: 'ela', hid: 'casalB', ownerId: 'casalB', topic: 'porquinho' })
    assert.deepEqual(Object.keys(usage.all('aiUsage')), ['casalA__ele__2026-11-17'])
    assert.deepEqual(snapshot.calls, [{ hid: 'casalA', person: 'ele', fresh: false }])
    assert.deepEqual(usageDoc().assuntos, [`${first.cena}-${labelHash(first.key)}`])
    await stop()
  })

  test('app que desiste antes da resposta nao consome a espiada nem o assunto', async () => {
    let release
    const held = new Promise((resolve) => {
      release = resolve
    })
    let asked
    const reached = new Promise((resolve) => {
      asked = resolve
    })
    const slow = {
      complete: async () => {
        asked()
        await held
        return { ok: true, text: NEUTRAL }
      },
    }
    await start(AI_ENV, { spontaneous: true, chain: slow })
    snapshot.extra = AI_SOURCES
    const control = new AbortController()
    const pending = fetch(`${base}/api/vintem/fala`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok-a-ele' },
      body: JSON.stringify({ situation: 'espiar' }),
      signal: control.signal,
    })
    await reached
    control.abort()
    await assert.rejects(pending)
    await new Promise((resolve) => setTimeout(resolve, 50))
    release()
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(usageDoc().espiar, undefined)
    assert.equal(usageDoc().assuntos, undefined)
    await stop()
  })

  const idOf = (text) => `ia-${createHash('sha256').update(text).digest('hex').slice(0, 16)}`
  const mine = () => oinc.read('oincState', 'casalA__ele')
  const seed = (data) => oinc.collection('oincState').doc('casalA__ele').set({ ownerId: 'casalA', person: 'ele', ...data })
  const vote = (token, body) =>
    fetch(`${base}/api/vintem/voto`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
  const toned = (tone) => {
    const load = snapshot.load.bind(snapshot)
    snapshot.load = async (args) => ({ ...(await load(args)), tone })
  }

  test('com estado, /fala devolve { text, id }, guarda em served e aceita voto com o texto do servidor', async () => {
    await start(AI_ENV, { state: true })
    const out = await (await post('tok-a-ele', { situation: 'lancamento' })).json()
    assert.deepEqual(out, { text: GOOD, id: idOf(GOOD) })
    assert.match(out.id, /^ia-[0-9a-f]{16}$/)
    assert.deepEqual(mine().served, [{ id: out.id, cena: 'delivery', text: GOOD }])
    assert.equal((await vote('tok-a-ele', { id: out.id, voto: 'sim', text: 'texto do cliente' })).status, 200)
    assert.deepEqual(mine().liked, [{ id: out.id, cena: 'delivery', text: GOOD }])
    // a outra pessoa nao alcanca a fala servida
    assert.equal((await vote('tok-a-ela', { id: out.id, voto: 'sim' })).status, 404)
    await stop()
  })

  test('com estado, sem texto a resposta e so { text: null } e nada e guardado', async () => {
    queue = [WRONG_STORE]
    await start(AI_ENV, { state: true })
    assert.deepEqual(await (await post('tok-a-ele', { situation: 'lancamento' })).json(), { text: null })
    assert.equal(mine(), undefined)
    await stop()
  })

  test('fala reprovada nao e servida de novo, nem do cache', async () => {
    await start({ ...AI_ENV, AI_CACHE_VARIANTS: '1' }, { spontaneous: true, state: true })
    const first = await say('lancamento')
    assert.equal(first.text, GOOD)
    assert.equal((await say('lancamento')).text, GOOD, 'antes do voto o cache serve')
    assert.equal(fetchFn.requests.length, 1)
    assert.equal((await vote('tok-a-ele', { id: first.id, voto: 'nao' })).status, 200)
    assert.deepEqual(await say('lancamento'), { text: null })
    assert.equal(fetchFn.requests.length, 2, 'a do cache foi recusada e o provedor repetiu a mesma')
    await stop()
  })

  test('saida quase igual a uma das ultimas servidas vira text null; fala nova passa', async () => {
    await start(AI_ENV, { state: true })
    seed({ served: [{ id: 'ia-0000000000000000', cena: 'delivery', text: GOOD }] })
    assert.deepEqual(await (await post('tok-a-ele', { situation: 'lancamento' })).json(), { text: null })
    queue.splice(0, queue.length, NEUTRAL)
    assert.equal((await (await post('tok-a-ele', { situation: 'lancamento' })).json()).text, NEUTRAL)
    await stop()
  })

  test('no sem filtro a aprovada da mesma cena entra nos exemplos; em suave e direto, nao (D-35)', async () => {
    queue = [NEUTRAL]
    const liked = [
      { id: 'ia-1111111111111111', cena: 'delivery', text: 'Aprovada ao vivo sobre o motoboy teu padrinho.' },
      { id: OINC_LINES.delivery[0].id, cena: 'delivery', text: 'Modelo aprovado: o {loja} virou teu fogão.' },
      { id: 'ia-2222222222222222', cena: 'mercado', text: 'Aprovada de outra cena sobre o carrinho.' },
    ]
    await start(AI_ENV, { state: true })
    seed({ liked })
    await post('tok-a-ele', { situation: 'lancamento' })
    const wild = fetchFn.requests[0].body.messages[0].content
    assert.ok(wild.includes(liked[0].text), 'aprovada ao vivo')
    assert.ok(wild.includes('Modelo aprovado: o iFood virou teu fogão.'), 'modelo preenchido com o fato')
    assert.ok(!wild.includes('{loja}'))
    assert.ok(!wild.includes('carrinho'), 'outra cena fica de fora')
    await stop()

    for (const tone of ['suave', 'direto']) {
      await start(AI_ENV, { state: true })
      seed({ liked })
      toned(tone)
      await post('tok-a-ele', { situation: 'lancamento' })
      const sent = promptOf(fetchFn.requests[0])
      for (const part of ['motoboy teu padrinho', 'Modelo aprovado', 'carrinho']) assert.ok(!sent.includes(part), `${tone}: ${part}`)
      await stop()
    }
  })

  test('falha ao ler ou gravar o estado nao impede a fala nem leva texto ao log', async () => {
    const broken = {
      read: async () => {
        throw new Error('segredo-do-estado')
      },
      recordServed: async () => {
        throw new Error('segredo-do-estado')
      },
      vote: async () => ({ ok: false }),
    }
    await start(AI_ENV, { state: broken })
    assert.deepEqual(await (await post('tok-a-ele', { situation: 'lancamento' })).json(), { text: GOOD, id: idOf(GOOD) })
    const everything = log.lines.join('\n')
    for (const secret of ['segredo-do-estado', 'trouxa', 'iFood']) assert.ok(!everything.includes(secret), secret)
    await stop()
  })

  test('com estado generate devolve text, id, cena e source; pedido abandonado nao entra em served', async () => {
    await start(AI_ENV, { state: true })
    const who = { hid: 'casalA', person: 'ele', situation: 'lancamento' }
    const gone = await speechUnderTest.generate({ ...who, gone: () => true })
    assert.equal(gone.text, GOOD)
    assert.equal(mine(), undefined, 'ninguem viu: nada em served')
    const out = await speechUnderTest.generate(who)
    assert.equal(out.id, idOf(GOOD))
    assert.equal(out.cena, 'delivery')
    assert.equal(out.source, 'ia')
    assert.equal(mine().served.length, 1)
    await stop()
  })

  test('o id da conta do Cloudflare so entra na baseUrl se for seguro (SSRF)', () => {
    const base = { AI_PROVIDERS: 'cloudflare', AI_CF_API_TOKEN: 'token-cloudflare-1234', AI_CF_MODEL: 'modelo-a' }
    const ok = readAiConfig({ ...base, AI_CF_ACCOUNT_ID: 'abc123def456' }, { warn() {} })
    assert.equal(ok.providers[0].baseUrl, 'https://api.cloudflare.com/client/v4/accounts/abc123def456/ai/v1')
    for (const bad of ['evil.com/x', 'a/../b', 'abc123@evil.com', '']) {
      const c = readAiConfig({ ...base, AI_CF_ACCOUNT_ID: bad }, { warn() {} })
      assert.equal(c.providers.length, 0, bad)
    }
  })
})

// Genero do perfil e modo sozinho na fala e na reposicao (fase 8, D-04). Sem HTTP: a fala e a
// reposicao sao chamadas direto, com o snapshot e o perfil falsos.
describe('ai: genero do perfil e modo sozinho', () => {
  const profile = (eleGender, mode = 'casal', elaGender = 'f') => ({
    mode,
    members: { ele: { name: 'A', gender: eleGender }, ela: mode === 'sozinho' ? null : { name: 'B', gender: elaGender } },
    createdByUid: 'u1',
  })

  const LINE_M = 'Mais um {loja}, magreluxo, o cofre chora.'
  const LINE_F = 'Mais um {loja}, minha filha, o cofre chora.'
  const LINE_X = 'Mais um {loja} e o fogão virou enfeite.'
  const BANK_G = {
    delivery: [
      { id: 'delivery-m', t: LINE_M, g: 'm', lote: 2 },
      { id: 'delivery-f', t: LINE_F, g: 'f', lote: 2 },
      { id: 'delivery-x', t: LINE_X, g: 'x', lote: 2 },
    ],
  }

  const build = ({ household, tabNames, replies = [GOOD] } = {}) => {
    const log = captureLog()
    const config = readConfig(AI_ENV, log)
    const requests = []
    const queue = [...replies]
    const fetchFn = async (_url, init) => {
      requests.push(JSON.parse(init.body))
      const next = queue.length > 1 ? queue.shift() : queue[0]
      return new Response(JSON.stringify({ choices: [{ message: { content: next } }] }), { status: 200 })
    }
    const chain = createChain({ providers: createProviders(config, { fetch: fetchFn }), config, now: () => NOW, log })
    const snapshot = fakeSnapshot()
    snapshot.household = household
    snapshot.tabNames = tabNames
    // Os lancamentos do snapshot falso sao do ele: acompanham a pessoa pedida.
    const load = snapshot.load.bind(snapshot)
    snapshot.load = async (args) => {
      const out = await load(args)
      out.input.transactions = out.input.transactions.map((t) => ({ ...t, person: args.person }))
      return out
    }
    const speech = createSpeech({ snapshot, providers: chain, config, budget: null, cache: null, log, bank: BANK_G, state: null })
    return { speech, requests }
  }
  const promptText = (request) => request.messages.map((m) => m.content).join('\n')
  const ask = async (opts, person = 'ele') => {
    const { speech, requests } = build(opts)
    const out = await speech.generate({ hid: 'casalA', person, situation: 'lancamento' })
    return { out, requests, prompt: requests.length > 0 ? promptText(requests[0]) : '' }
  }

  test('casal legado (sem perfil): ele fala no masculino e ela no feminino, com a apresentacao de casal', async () => {
    const ele = await ask({}, 'ele')
    assert.match(ele.prompt, /é um homem/)
    assert.match(ele.prompt, /app em que um casal controla o dinheiro/)
    assert.doesNotMatch(ele.prompt, /minha filha/)
    const ela = await ask({}, 'ela')
    assert.match(ela.prompt, /é uma mulher/)
    assert.doesNotMatch(ela.prompt, /magreluxo/)
  })

  test('o genero vem do perfil, nao do slot: feminino no slot ele e masculino no slot ela', async () => {
    const ele = await ask({ household: profile('f', 'casal', 'm') }, 'ele')
    assert.match(ele.prompt, /é uma mulher/)
    assert.doesNotMatch(ele.prompt, /magreluxo/)
    const ela = await ask({ household: profile('f', 'casal', 'm') }, 'ela')
    assert.match(ela.prompt, /é um homem/)
    assert.doesNotMatch(ela.prompt, /minha filha/)
  })

  test('neutro usa o leitor desconhecido e so exemplos sem genero, nos dois slots', async () => {
    for (const person of ['ele', 'ela']) {
      const { prompt, out } = await ask({ household: profile('x', 'casal', 'x') }, person)
      assert.equal(out.text, GOOD)
      assert.match(prompt, /não sabe o gênero/)
      assert.doesNotMatch(prompt, /é um homem|é uma mulher/)
      assert.doesNotMatch(prompt, /magreluxo|minha filha/)
      assert.match(prompt, /fogão virou enfeite/)
    }
  })

  test('modo sozinho: a apresentacao fala de uma pessoa e a fala nunca cita a outra aba', async () => {
    const tabNames = { area1: 'Maria', area2: 'Nirigua' }
    const citing = 'Mais um iFood, seu trouxa. A Nirigua nunca faria isso, viu.'
    // Casal: citar a outra aba reprova a fala.
    const couple = await ask({ household: profile('f'), tabNames, replies: [citing] })
    assert.equal(couple.out.text, null)
    // Sozinho: nao ha outra aba, os rotulos ficam vazios na validacao e o prompt muda a introducao.
    const solo = await ask({ household: profile('f', 'sozinho'), tabNames, replies: [citing] })
    assert.equal(solo.out.text, citing)
    assert.match(solo.prompt, /ajuda uma pessoa a controlar o próprio dinheiro/)
    assert.doesNotMatch(solo.prompt.split('\n')[0], /casal/)
    assert.doesNotMatch(solo.prompt, /Nirigua|Maria/, 'nome de aba nunca vai ao provedor')
  })

  describe('reposicao do acervo', () => {
    const REPLY = 'Mais um {loja} e o cofre já nasceu apertado, mano.\nO {loja} te ama e o bucho do porco chora.'

    function setup({ household, throws = false } = {}) {
      const log = captureLog()
      const config = readConfig(AI_ENV, log)
      const requests = []
      const fetchFn = async (_url, init) => {
        requests.push(JSON.parse(init.body))
        return new Response(JSON.stringify({ choices: [{ message: { content: REPLY } }] }), { status: 200 })
      }
      const chain = createChain({ providers: createProviders(config, { fetch: fetchFn }), config, now: () => NOW, log })
      const memory = createMemoryDb()
      const state = createOincState({ db: memory, now: () => NOW, log })
      const budget = createBudget({ db: createMemoryDb(), config, now: () => NOW, log })
      const loadHousehold = async () => {
        if (throws) throw new Error('falha')
        return household ?? null
      }
      const refill = createRefill({ state, providers: chain, budget, config, now: () => NOW, log, bank: BANK_G, loadHousehold })
      return { refill, requests, state }
    }
    const run = async (opts, person = 'ele') => {
      const ctx = setup(opts)
      const out = await ctx.refill.refill({ hid: 'casalA', person, cena: 'delivery' })
      const saved = (await ctx.state.read({ hid: 'casalA', person })).generated
      return { ...ctx, out, saved, prompt: ctx.requests[0] ? promptText(ctx.requests[0]) : '' }
    }

    test('casal legado: ele grava g m e ela grava g f, com os exemplos do genero', async () => {
      const ele = await run({}, 'ele')
      assert.ok(ele.out.novas > 0)
      assert.match(ele.prompt, /é um homem/)
      assert.doesNotMatch(ele.prompt, /minha filha/)
      assert.match(ele.prompt, /app em que um casal controla o dinheiro/)
      const ela = await run({}, 'ela')
      assert.match(ela.prompt, /é uma mulher/)
      assert.doesNotMatch(ela.prompt, /magreluxo/)
    })

    test('neutro usa o leitor desconhecido, so exemplos x e as falas geradas valem para o neutro', async () => {
      const { prompt, out, saved } = await run({ household: profile('x') }, 'ele')
      assert.ok(out.novas > 0)
      assert.equal(saved.length, out.novas)
      assert.match(prompt, /não sabe o gênero/)
      assert.doesNotMatch(prompt, /magreluxo|minha filha/)
      assert.match(prompt, /fogão virou enfeite/)
    })

    test('genero feminino num slot ele usa o leitor feminino e os exemplos f', async () => {
      const { prompt } = await run({ household: profile('f') }, 'ele')
      assert.match(prompt, /é uma mulher/)
      assert.doesNotMatch(prompt, /magreluxo/)
    })

    test('modo sozinho troca a apresentacao do pedido de reposicao', async () => {
      const { prompt } = await run({ household: profile('x', 'sozinho') }, 'ele')
      assert.match(prompt, /ajuda uma pessoa a controlar o próprio dinheiro/)
      assert.doesNotMatch(prompt.split('\n')[0], /casal/)
    })

    test('slot invalido ou perfil que nao carrega nao geram pedido', async () => {
      const bad = await run({}, 'porquinho')
      assert.deepEqual(bad.out, { novas: 0 })
      assert.equal(bad.requests.length, 0)
      const fail = await run({ throws: true }, 'ele')
      assert.deepEqual(fail.out, { novas: 0 })
      assert.equal(fail.requests.length, 0)
    })
  })
})
