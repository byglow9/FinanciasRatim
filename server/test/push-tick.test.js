import { test, describe, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DEFAULT_CATEGORY_DEFS } from '../../shared/core/categories.js'
import { DEFAULT_PUSH_PREFS } from '../../shared/core/pushPrefs.js'
import { withAfterSync } from '../src/push/after-sync.js'
import { readPushConfig } from '../src/push/config.js'
import { createPushFeature } from '../src/push/index.js'
import { createNotifier } from '../src/push/notifier.js'
import { createTick } from '../src/push/tick.js'
import { createFakeFirestore } from './_fake-firestore.js'

// 17/11 as 12:00 em Sao Paulo.
const NOW = Date.parse('2026-11-17T15:00:00Z')
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

const reg = (fid, ownerId, person, ageDays = 0) => ({ fid, ownerId, person, updatedAt: new Date(NOW - ageDays * DAY) })

function makeRegistry(list) {
  const state = { list: [...list], deleted: [] }
  return {
    state,
    async listRegistrations() {
      return state.list.map((r) => ({ ...r }))
    },
    async deleteRegistration(fid) {
      state.deleted.push(fid)
      state.list = state.list.filter((r) => r.fid !== fid)
    },
  }
}

function makeNotifier() {
  const calls = []
  const notifier = {
    calls,
    failFor: null,
    async evaluateSpontaneous({ hid, person }) {
      calls.push(`espontaneo:${hid}:${person}`)
      if (notifier.failFor === `${hid}:${person}`) throw Object.assign(new Error('Fulano 123'), { code: 'unavailable' })
      return { sent: 0 }
    },
    async evaluateDue({ hid, person }) {
      calls.push(`vencimentos:${hid}:${person}`)
      if (notifier.failFor === `${hid}:${person}`) throw new Error('falha')
      return { sent: 0 }
    },
    async deliverHeld() {
      calls.push('retidos')
      return { sent: 0 }
    },
  }
  return notifier
}

const REGS = [
  reg('fidEle-aparelho1', 'casalA', 'ele'),
  reg('fidEle-aparelho2', 'casalA', 'ele'),
  reg('fidEla-aparelho1', 'casalA', 'ela'),
  reg('fidB-ele-aparelho', 'casalB', 'ele'),
]

describe('readPushConfig', () => {
  const DEFAULTS = {
    maxPerDay: 20,
    dueHour: 9,
    spontPerDay: 3,
    spontWindow: { from: '09:00', to: '21:00' },
    tickMinutes: 15,
    billCheckMinutes: 60,
    pruneDays: 30,
  }

  test('ausente, vazio ou invalido vale o padrao, sem lancar', () => {
    assert.deepEqual(readPushConfig({}), DEFAULTS)
    assert.deepEqual(readPushConfig(), DEFAULTS)
    for (const bad of ['', '  ', 'abc', '-1', '2.5', '999999']) {
      const env = {
        PUSH_MAX_PER_DAY: bad,
        PUSH_DUE_HOUR: bad,
        PUSH_SPONT_PER_DAY: bad,
        PUSH_SPONT_WINDOW: bad,
        PUSH_TICK_MINUTES: bad,
        PUSH_BILL_CHECK_MINUTES: bad,
        PUSH_PRUNE_DAYS: bad,
      }
      assert.deepEqual(readPushConfig(env), DEFAULTS, JSON.stringify(bad))
    }
    assert.equal(readPushConfig({ PUSH_SPONT_PER_DAY: '7' }).spontPerDay, 3)
    for (const n of [0, 1, 3, 6]) assert.equal(readPushConfig({ PUSH_SPONT_PER_DAY: String(n) }).spontPerDay, n)
    assert.equal(readPushConfig({ PUSH_PRUNE_DAYS: '0' }).pruneDays, 30)
    assert.equal(readPushConfig({ PUSH_DUE_HOUR: '24' }).dueHour, 9)
    assert.equal(readPushConfig({ PUSH_DUE_HOUR: '0' }).dueHour, 0)
    assert.equal(readPushConfig({ PUSH_DUE_HOUR: '23' }).dueHour, 23)
  })

  test('valores validos valem, inclusive zero para o espontaneo e para o relogio', () => {
    const config = readPushConfig({
      PUSH_MAX_PER_DAY: '3',
      PUSH_DUE_HOUR: '7',
      PUSH_SPONT_PER_DAY: '0',
      PUSH_SPONT_WINDOW: '09:30-18:00',
      PUSH_TICK_MINUTES: '0',
      PUSH_BILL_CHECK_MINUTES: '120',
      PUSH_PRUNE_DAYS: '45',
    })
    assert.deepEqual(config, {
      maxPerDay: 3,
      dueHour: 7,
      spontPerDay: 0,
      spontWindow: { from: '09:30', to: '18:00' },
      tickMinutes: 0,
      billCheckMinutes: 120,
      pruneDays: 45,
    })
  })
})

describe('relogio do notificador', () => {
  let clock
  let repo
  let notifier
  let tick

  const setup = (regs = REGS) => {
    clock = { t: NOW }
    repo = makeRegistry(regs)
    notifier = makeNotifier()
    tick = createTick({ repo, notifier, now: () => new Date(clock.t) })
  }

  beforeEach(() => setup())

  test('avalia cada par casal e pessoa uma vez e entrega os retidos uma vez por rodada', async () => {
    const out = await tick.runOnce()
    assert.equal(out.pairs, 3)
    assert.deepEqual(notifier.calls, [
      'espontaneo:casalA:ele',
      'vencimentos:casalA:ele',
      'espontaneo:casalA:ela',
      'vencimentos:casalA:ela',
      'espontaneo:casalB:ele',
      'vencimentos:casalB:ele',
      'retidos',
    ])
  })

  test('os vencimentos sao reavaliados no maximo de hora em hora e o espontaneo a cada rodada', async () => {
    const count = (prefix) => notifier.calls.filter((c) => c.startsWith(prefix)).length
    for (let i = 0; i < 4; i++) {
      await tick.runOnce()
      clock.t += 15 * MINUTE
    }
    assert.equal(count('vencimentos:casalA:ele'), 1)
    assert.equal(count('espontaneo:casalA:ele'), 4)
    assert.equal(count('retidos'), 4)
    await tick.runOnce()
    assert.equal(count('vencimentos:casalA:ele'), 2)
  })

  test('inscricao sem dono ou com pessoa invalida e ignorada, e sem aparelho ainda entrega retidos', async () => {
    setup([reg('fid-sem-dono-0001', undefined, 'ele'), reg('fid-porquinho-001', 'casalA', 'porquinho')])
    const out = await tick.runOnce()
    assert.equal(out.pairs, 0)
    assert.deepEqual(notifier.calls, ['retidos'])
  })

  test('uma rodada em andamento faz a seguinte ser pulada', async () => {
    let release
    const gate = new Promise((resolve) => {
      release = resolve
    })
    notifier.deliverHeld = async () => {
      notifier.calls.push('retidos')
      await gate
      return { sent: 0 }
    }
    const first = tick.runOnce()
    const second = await tick.runOnce()
    assert.equal(second.skipped, true)
    release()
    assert.equal((await first).skipped, false)
    assert.equal(notifier.calls.filter((c) => c === 'retidos').length, 1)
    assert.equal((await tick.runOnce()).skipped, false)
  })

  test('o erro de um par nao derruba os outros e o log leva so o codigo', async () => {
    const error = mock.method(console, 'error', () => {})
    const log = mock.method(console, 'log', () => {})
    try {
      notifier.failFor = 'casalA:ele'
      const out = await tick.runOnce()
      assert.equal(out.errors, 2)
      assert.ok(notifier.calls.includes('vencimentos:casalB:ele'))
      assert.ok(notifier.calls.includes('retidos'))
      const text = [...error.mock.calls, ...log.mock.calls].map((c) => c.arguments.join(' ')).join('\n')
      assert.match(text, /unavailable/)
      assert.doesNotMatch(text, /Fulano|casalA|fid/)
    } finally {
      error.mock.restore()
      log.mock.restore()
    }
  })

  test('falha ao listar ou ao entregar nunca lanca e a rodada seguinte funciona', async () => {
    const error = mock.method(console, 'error', () => {})
    const log = mock.method(console, 'log', () => {})
    try {
      const real = repo.listRegistrations
      repo.listRegistrations = async () => {
        throw new Error('fora do ar')
      }
      notifier.deliverHeld = async () => {
        throw new Error('fora do ar')
      }
      const out = await tick.runOnce()
      assert.equal(out.errors, 2)
      repo.listRegistrations = real
      assert.equal((await tick.runOnce()).pairs, 3)
    } finally {
      error.mock.restore()
      log.mock.restore()
    }
  })

  test('a poda remove so as inscricoes sem renovacao ha mais de 30 dias, uma vez por dia', async () => {
    const log = mock.method(console, 'log', () => {})
    try {
      setup([
        reg('fid-novo-0000001', 'casalA', 'ele', 0),
        reg('fid-no-limite-01', 'casalA', 'ele', 30),
        reg('fid-velho-000001', 'casalA', 'ela', 31),
        { fid: 'fid-sem-data-001', ownerId: 'casalA', person: 'ela', updatedAt: null },
      ])
      assert.equal((await tick.runOnce()).pruned, 1)
      assert.deepEqual(repo.state.deleted, ['fid-velho-000001'])

      // No mesmo dia nao poda de novo; no dia seguinte, o que venceu sai.
      clock.t += 60 * MINUTE
      assert.equal((await tick.runOnce()).pruned, 0)
      clock.t += DAY
      assert.equal((await tick.runOnce()).pruned, 1)
      assert.deepEqual(repo.state.deleted, ['fid-velho-000001', 'fid-no-limite-01'])
    } finally {
      log.mock.restore()
    }
  })
})

// Relogio com o notificador real sobre um repo falso: prova que o retido sai uma vez, com os
// lancamentos relidos so para montar o texto do aviso de limite.
describe('relogio com o notificador real', () => {
  const T_2330 = Date.parse('2026-11-18T02:30:00Z')
  const T_0805 = Date.parse('2026-11-18T11:05:00Z')
  const QUIET = { ...DEFAULT_PUSH_PREFS, quiet: { enabled: true, from: '22:00', to: '08:00' } }

  test('o aviso retido chega as 08:05 uma so vez, com os lancamentos relidos na entrega', async () => {
    const clock = { t: T_2330 }
    const events = new Map([
      [
        'casalA__limite__ele__2026-11__lazer__100',
        {
          ownerId: 'casalA',
          person: 'ele',
          kind: 'limite',
          threshold: 100,
          categoryId: 'lazer',
          categoryLabel: 'Lazer',
          cycleKey: '2026-11',
          tag: 'limite-lazer-2026-11',
          url: '/',
          dayKey: '2026-11-17',
          status: 'pendente',
        },
      ],
    ])
    const registry = makeRegistry([reg('fidEle-aparelho1', 'casalA', 'ele')])
    const repo = {
      ...registry,
      readCycleTransactions: async () => [
        { id: 't1', person: 'ele', type: 'saida', amount: 120, categoryId: 'lazer', date: new Date('2026-11-16T15:00:00Z') },
      ],
      readCards: async () => [],
      readPrefs: async () => QUIET,
      readSettings: async () => ({
        tone: 'suave',
        categoryDefs: DEFAULT_CATEGORY_DEFS,
        personConfig: { salaryDay: 1, limits: { lazer: [{ from: '2026-01', cents: 10000 }] } },
        faturaEnabled: true,
      }),
      listFids: async () => ['fidEle-aparelho1'],
      claimEvent: async (id, data) => (events.has(id) ? false : (events.set(id, data), true)),
      updateEvent: async (id, patch) => events.set(id, { ...events.get(id), ...patch }),
      countSent: async () => 0,
      listPending: async () => [...events].filter(([, e]) => e.status === 'pendente').map(([id, e]) => ({ ...e, id })),
      transitionEvent: async (id, from, patch) => {
        if (events.get(id)?.status !== from) return false
        events.set(id, { ...events.get(id), ...patch })
        return true
      },
    }
    const sent = []
    const sender = {
      async sendToFids(fids, payload) {
        sent.push({ fids, payload })
        return { sent: fids.length, dead: 0, failed: 0 }
      },
    }
    const now = () => new Date(clock.t)
    const tick = createTick({ repo, notifier: createNotifier({ repo, sender, now }), now })
    const log = mock.method(console, 'log', () => {})
    try {
      assert.equal((await tick.runOnce()).sent, 0)
      clock.t = T_0805
      assert.equal((await tick.runOnce()).sent, 1)
      clock.t += 15 * MINUTE
      assert.equal((await tick.runOnce()).sent, 0)
    } finally {
      log.mock.restore()
    }
    assert.equal(sent.length, 1)
    assert.equal(sent[0].payload.tag, 'limite-lazer-2026-11')
  })
})

// Firestore falso com o que o leitor de vencimentos e o repo usam alem de igualdade: intervalo de
// data, orderBy, limit, count e leitura da colecao inteira. Anota as colecoes consultadas.
function createQueryFirestore() {
  const base = createFakeFirestore()
  const queried = []
  const OPS = { '==': (a, b) => a === b, '>=': (a, b) => a >= b, '<=': (a, b) => a <= b }
  const plain = (v) => (typeof v?.toDate === 'function' ? v.toDate() : v)
  const query = (name, filters) => ({
    where: (field, op, expected) => query(name, [...filters, [field, op, plain(expected)]]),
    orderBy: () => query(name, filters),
    limit: () => query(name, filters),
    count: () => ({
      async get() {
        const { size } = await query(name, filters).get()
        return { data: () => ({ count: size }) }
      },
    }),
    async get() {
      queried.push(name)
      const docs = [...base.store]
        .filter(([key]) => key.startsWith(`${name}/`))
        .filter(([, data]) => filters.every(([field, op, expected]) => OPS[op](plain(data[field]), expected)))
        .map(([key, data]) => ({ id: key.slice(name.length + 1), exists: true, data: () => ({ ...data }) }))
      return { docs, empty: docs.length === 0, size: docs.length }
    },
  })
  return {
    store: base.store,
    queried,
    collection: (name) => ({ ...query(name, []), doc: base.collection(name).doc }),
  }
}

// Composicao inteira (index.js): o leitor de verdade injetado no notificador e o relogio chamando-o.
describe('vencimentos pelo relogio com a composicao do servidor', () => {
  const setup = () => {
    const db = createQueryFirestore()
    const sent = []
    const messaging = {
      async sendEach(messages) {
        sent.push(...messages)
        return { responses: messages.map(() => ({ success: true })) }
      },
    }
    const put = (path, data) => db.store.set(path, data)
    for (const [fid, ownerId, person] of [
      ['fidEle-aparelho1', 'casalA', 'ele'],
      ['fidEla-aparelho1', 'casalA', 'ela'],
      ['fidB-ele-aparelho', 'casalB', 'ele'],
    ]) {
      put(`pushRegistrations/${fid}`, { ownerId, person, updatedAt: new Date(NOW) })
    }
    // Vence em 19/11: 2 dias depois de NOW.
    put('fixedExpenses/net', { ownerId: 'casalA', person: 'ele', name: 'Internet', amount: 129.9, dueDay: 19, isActive: true })
    put('events/dentista', {
      ownerId: 'casalA',
      person: 'ele',
      title: 'Dentista',
      date: new Date('2026-11-19T15:00:00Z'),
      time: '14:30',
    })
    const clock = { t: NOW }
    const push = createPushFeature({ db, messaging, now: () => new Date(clock.t), env: { PUSH_SPONT_PER_DAY: '0' } })
    return { db, sent, clock, push }
  }

  const quietly = async (fn) => {
    const log = mock.method(console, 'log', () => {})
    try {
      return await fn()
    } finally {
      log.mock.restore()
    }
  }

  test('conta e compromisso a 2 dias saem uma vez, so para a pessoa dona, sem escrever em contas', async () => {
    const { db, sent, clock, push } = setup()
    await quietly(async () => {
      const first = await push.tick.runOnce()
      assert.equal(first.errors, 0)
      assert.equal(first.sent, 2)
      clock.t += 60 * MINUTE
      assert.equal((await push.tick.runOnce()).sent, 0)
    })

    assert.deepEqual(sent.map((m) => m.fid), ['fidEle-aparelho1', 'fidEle-aparelho1'])
    const markers = [...db.store.keys()].filter((k) => k.startsWith('pushEvents/')).sort()
    assert.deepEqual(markers, [
      'pushEvents/casalA__ele__compromisso__dentista__2026-11-19__d2',
      'pushEvents/casalA__ele__conta__net__2026-11-19__d2',
    ])
    assert.ok(![...db.store.keys()].some((k) => /^(fixedExpensePayments|transactions)\//.test(k)))
    assert.ok(!db.queried.includes('transactions'), 'o relogio nao pode ler lancamentos sem limite a avaliar')
  })

  test('antes das 9h de Sao Paulo o relogio nao le contas nem compromissos', async () => {
    const { db, sent, clock, push } = setup()
    clock.t = Date.parse('2026-11-17T11:00:00Z')
    await quietly(() => push.tick.runOnce())
    assert.equal(sent.length, 0)
    assert.ok(!db.queried.includes('fixedExpenses') && !db.queried.includes('events'))
  })
})

// Espera o gancho, que roda fora da promessa devolvida.
const settle = () => new Promise((resolve) => setImmediate(resolve))

describe('withAfterSync', () => {
  const OWNERS = { 'item-a-ele': 'casalA', 'item-a-ele-2': 'casalA', 'item-a-ela': 'casalA', 'item-b-ele': 'casalB' }
  const summary = (itemId, person, imported, extra = {}) => ({ itemId, person, imported, review: 0, ignored: 0, ...extra })

  let hooked
  let ownerReads
  const ownerOf = async (itemId) => {
    ownerReads.push(itemId)
    return OWNERS[itemId] ?? null
  }
  const wrap = (fns, hook = async (pair) => hooked.push(pair)) =>
    withAfterSync(
      {
        syncAll: async () => [],
        syncConnection: async () => null,
        syncItem: async () => null,
        cleanExistingDescriptions: async () => 'limpo',
        ...fns,
      },
      hook,
      { ownerOf }
    )

  beforeEach(() => {
    hooked = []
    ownerReads = []
  })

  test('devolve o mesmo resultado, repassa os argumentos e nao envolve a limpeza', async () => {
    const results = [summary('item-a-ele', 'ele', 2)]
    const received = []
    const clean = async () => 'limpo'
    const sync = wrap({
      syncAll: async (...args) => (received.push(args), results),
      syncConnection: async (...args) => (received.push(args), results[0]),
      syncItem: async (...args) => (received.push(args), results[0]),
      cleanExistingDescriptions: clean,
    })
    const connection = { itemId: 'item-a-ele', ownerId: 'casalA', person: 'ele' }
    assert.equal(await sync.syncAll('db', 'pluggy', { hid: 'casalA' }), results)
    assert.equal(await sync.syncConnection('db', 'pluggy', connection), results[0])
    assert.equal(await sync.syncItem('db', 'pluggy', 'item-a-ele'), results[0])
    assert.deepEqual(received, [
      ['db', 'pluggy', { hid: 'casalA' }],
      ['db', 'pluggy', connection],
      ['db', 'pluggy', 'item-a-ele'],
    ])
    assert.equal(sync.cleanExistingDescriptions, clean)
  })

  test('o erro da sincronizacao passa igual e o gancho nao roda', async () => {
    const boom = new Error('pluggy fora do ar')
    const fail = async () => {
      throw boom
    }
    const sync = wrap({ syncAll: fail, syncConnection: fail, syncItem: fail })
    for (const name of ['syncAll', 'syncConnection', 'syncItem']) {
      await assert.rejects(() => sync[name]('db', 'pluggy', {}), (err) => err === boom)
    }
    await settle()
    assert.deepEqual(hooked, [])
  })

  test('chama o gancho so com lancamento novo e uma vez por casal e pessoa', async () => {
    const sync = wrap({
      syncAll: async () => [
        summary('item-a-ele', 'ele', 1),
        summary('item-a-ele-2', 'ele', 3),
        summary('item-a-ela', 'ela', 0),
        summary('item-b-ele', 'ele', 1),
        summary('item-sem-dono', 'ele', 5),
      ],
    })
    await sync.syncAll('db', 'pluggy')
    await settle()
    assert.deepEqual(hooked, [
      { hid: 'casalA', person: 'ele' },
      { hid: 'casalB', person: 'ele' },
    ])
    assert.ok(!ownerReads.includes('item-a-ela'), 'sem importacao nao precisa ler o dono')
  })

  test('compra de cartao nova tambem conta; so atualizacao ou resumo nulo nao', async () => {
    const cases = [
      [summary('item-a-ele', 'ele', 0, { cardTxs: { created: 2 } }), 1],
      [summary('item-a-ele', 'ele', 0, { cardTxs: { created: 0, updated: 4 } }), 0],
      [summary('item-a-ele', 'ele', 0, { error: 'falhou' }), 0],
      [null, 0],
    ]
    for (const [result, expected] of cases) {
      hooked = []
      await wrap({ syncItem: async () => result }).syncItem('db', 'pluggy', 'item-a-ele')
      await settle()
      assert.equal(hooked.length, expected, JSON.stringify(result))
    }
  })

  test('o casal vem do argumento quando existe, sem ler a conexao', async () => {
    const one = summary('item-a-ela', 'ela', 1)
    const sync = wrap({ syncAll: async () => [one], syncConnection: async () => one })
    await sync.syncAll('db', 'pluggy', { hid: 'casalA' })
    await sync.syncConnection('db', 'pluggy', { itemId: 'item-a-ela', ownerId: 'casalA' })
    await settle()
    assert.equal(hooked.length, 2)
    assert.deepEqual(ownerReads, [])
  })

  test('nao espera o gancho, e um gancho que lanca nao altera nada', async () => {
    const result = summary('item-a-ele', 'ele', 1)
    const never = wrap({ syncItem: async () => result }, () => new Promise(() => {}))
    assert.equal(await never.syncItem('db', 'pluggy', 'item-a-ele'), result)

    const error = mock.method(console, 'error', () => {})
    try {
      for (const hook of [
        () => {
          throw new Error('sincrono')
        },
        async () => {
          throw new Error('assincrono')
        },
      ]) {
        assert.equal(await wrap({ syncItem: async () => result }, hook).syncItem('db', 'pluggy', 'item-a-ele'), result)
        await settle()
      }
      assert.equal(error.mock.callCount(), 2)
      assert.doesNotMatch(error.mock.calls.map((c) => c.arguments.join(' ')).join(' '), /sincrono/)
    } finally {
      error.mock.restore()
    }
  })
})

describe('composicao do push no servidor', () => {
  const messaging = { sendEach: async (messages) => ({ responses: messages.map(() => ({ success: true })) }) }
  const feature = (env) => createPushFeature({ db: createFakeFirestore(), messaging, env })

  // Troca os temporizadores globais so durante o start().
  const startWith = (env, times = 1) => {
    const timers = []
    const fake = (kind) => (fn, ms) => {
      const timer = { kind, ms, unrefed: false }
      timers.push(timer)
      return {
        unref() {
          timer.unrefed = true
        },
      }
    }
    const timeout = mock.method(globalThis, 'setTimeout', fake('uma-vez'))
    const interval = mock.method(globalThis, 'setInterval', fake('intervalo'))
    try {
      const push = feature(env)
      for (let i = 0; i < times; i++) push.start()
    } finally {
      timeout.mock.restore()
      interval.mock.restore()
    }
    return timers
  }

  test('start liga o relogio uma vez, com a primeira rodada em 60 s, sem segurar o processo', () => {
    assert.deepEqual(startWith({}, 2), [
      { kind: 'uma-vez', ms: 60_000, unrefed: true },
      { kind: 'intervalo', ms: 15 * MINUTE, unrefed: true },
    ])
    assert.equal(startWith({ PUSH_TICK_MINUTES: '5' })[1].ms, 5 * MINUTE)
  })

  test('PUSH_TICK_MINUTES igual a zero nao liga nada', () => {
    assert.deepEqual(startWith({ PUSH_TICK_MINUTES: '0' }), [])
  })

  test('afterSync avalia limites e depois os vencimentos, e a falha de um nao impede o outro', async () => {
    const push = feature({})
    const calls = []
    push.notifier.evaluateLimits = async (pair) => {
      calls.push(['limites', pair])
      throw new Error('falha')
    }
    push.notifier.evaluateDue = async (pair) => {
      calls.push(['vencimentos', pair])
      return { sent: 0 }
    }
    const error = mock.method(console, 'error', () => {})
    try {
      await push.afterSync({ hid: 'casalA', person: 'ele' })
    } finally {
      error.mock.restore()
    }
    assert.deepEqual(calls, [
      ['limites', { hid: 'casalA', person: 'ele' }],
      ['vencimentos', { hid: 'casalA', person: 'ele' }],
    ])
  })

  test('o index.js entrega o sync envolvido a rota, ao webhook e ao agendador', () => {
    const source = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8')
    assert.match(source, /const sync = withAfterSync\(/)
    assert.match(source, /\n  sync,\n/)
    // O agendador agora entrega o resolvedor por dono (08-09); continua chamando o sync envolvido.
    assert.match(source, /sync\s*\.syncAll\(db, bank\.pluggyFor\)/)
    // Nenhuma chamada direta da funcao sem o gancho.
    assert.doesNotMatch(source, /(?<![.\w])syncAll\(/)
  })
})
