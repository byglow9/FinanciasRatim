import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  scopedId,
  unscopedId,
  genderFor,
  normalizeHousehold,
  isSolo,
  householdDefaults,
  resolveSettingsSource,
  validateProfileInput,
  NEUTRAL_TONE,
  PENDING_PARTNER_NAME,
} from './household.js'
import { limitEvents, spontaneousEvent } from './pushEvents.js'
import { dueEvent } from './pushDue.js'

const HID_A = 'casal-aaaa-0001'
const HID_B = 'casal-bbbb-0002'

test('scopedId junta hid, dois sublinhados e o id logico', () => {
  assert.equal(scopedId(HID_A, 'ele__2026-11__alimentacao__80'), `${HID_A}__ele__2026-11__alimentacao__80`)
})

test('unscopedId desfaz o scopedId (ida e volta)', () => {
  for (const id of ['x', 'ele__2026-11__alimentacao__80', 'a__b__c']) {
    assert.equal(unscopedId(HID_A, scopedId(HID_A, id)), id)
  }
})

test('unscopedId devolve o id intacto quando o documento e antigo (sem prefixo)', () => {
  assert.equal(unscopedId(HID_A, 'ele__2026-11__alimentacao__80'), 'ele__2026-11__alimentacao__80')
  assert.equal(unscopedId(HID_A, 'main'), 'main')
  // prefixo de outro grupo nao e removido
  assert.equal(unscopedId(HID_A, scopedId(HID_B, 'x')), scopedId(HID_B, 'x'))
  // so o prefixo, sem id logico: nada a remover
  assert.equal(unscopedId(HID_A, `${HID_A}__`), `${HID_A}__`)
})

test('scopedId lanca para hid invalido e para id vazio', () => {
  for (const hid of ['', 'curto', 'tem espaco aqui', 'tem/barra-aqui', 'a'.repeat(65), null, undefined, 12345678]) {
    assert.throws(() => scopedId(/** @type {any} */ (hid), 'x'), /hid invalido/)
  }
  assert.throws(() => scopedId(HID_A, ''), /id vazio/)
  assert.throws(() => scopedId(HID_A, /** @type {any} */ (undefined)), /id vazio/)
})

test('ids de dois grupos para a mesma categoria e ciclo diferem', () => {
  const logico = 'ele__2026-11__alimentacao__80'
  assert.notEqual(scopedId(HID_A, logico), scopedId(HID_B, logico))
})

const casal = (extra = {}) => ({
  mode: 'casal',
  members: { ele: { name: 'Ana', gender: 'f' }, ela: { name: 'Bia', gender: 'x' } },
  createdByUid: 'u1',
  ...extra,
})

test('genderFor sem household (casal atual) mantem ele m e ela f', () => {
  assert.equal(genderFor('ele', null), 'm')
  assert.equal(genderFor('ela', null), 'f')
  assert.equal(genderFor('ele', undefined), 'm')
  assert.equal(genderFor('outro', null), null)
  assert.equal(genderFor('porquinho', null), null)
})

test('genderFor com household usa o genero do perfil; neutro devolve nulo', () => {
  const h = normalizeHousehold(casal())
  assert.equal(genderFor('ele', h), 'f')
  assert.equal(genderFor('ela', h), null)
  assert.equal(genderFor('porquinho', h), null)
  const solo = normalizeHousehold({ mode: 'sozinho', members: { ele: { name: 'Ana', gender: 'm' } } })
  assert.equal(genderFor('ele', solo), 'm')
  assert.equal(genderFor('ela', solo), null)
  for (const gender of ['x', 'y', undefined, 3]) {
    const n = normalizeHousehold({ mode: 'casal', members: { ele: { name: 'A', gender }, ela: { name: 'B', gender } } })
    assert.equal(genderFor('ele', n), null)
    assert.equal(genderFor('ela', n), null)
  }
})

test('normalizeHousehold devolve nulo para documento ausente ou nao objeto', () => {
  for (const raw of [null, undefined, 'x', 3, [], true]) assert.equal(normalizeHousehold(raw), null)
})

test('normalizeHousehold normaliza documento valido e cai em neutro e casal para valores invalidos', () => {
  const h = normalizeHousehold(casal({ members: { ele: { name: '  Ana  ', gender: 'f' }, ela: { name: 'Bia', gender: 'm' } } }))
  assert.deepEqual(h, {
    mode: 'casal',
    members: { ele: { name: 'Ana', gender: 'f' }, ela: { name: 'Bia', gender: 'm' } },
    createdByUid: 'u1',
  })
  const ruim = normalizeHousehold({ mode: 'trio', members: { ele: { name: 7, gender: 'z' }, ela: { name: 'C' } } })
  assert.equal(ruim.mode, 'casal')
  assert.deepEqual(ruim.members.ele, { name: '', gender: 'x' })
  assert.deepEqual(ruim.members.ela, { name: 'C', gender: 'x' })
  assert.equal(ruim.createdByUid, '')
  // par que ainda nao entrou: ela nulo
  assert.equal(normalizeHousehold({ mode: 'casal', members: { ele: { name: 'A', gender: 'm' } } }).members.ela, null)
  // modo sozinho nunca tem par, mesmo que o documento traga
  const solo = normalizeHousehold({ mode: 'sozinho', members: { ele: { name: 'A', gender: 'm' }, ela: { name: 'B', gender: 'f' } } })
  assert.equal(solo.members.ela, null)
  assert.equal(isSolo(solo), true)
  assert.equal(isSolo(h), false)
  assert.equal(isSolo(null), false)
})

test('resolveSettingsSource: grupo com household nunca le settings/main', () => {
  const h = normalizeHousehold(casal())
  const main = { ownerId: HID_A, theme: 'dark' }
  assert.deepEqual(resolveSettingsSource({ hid: HID_A, household: h, own: null, main }), {
    docId: HID_A,
    data: null,
    needsCreate: true,
  })
  const own = { ownerId: HID_A, theme: 'light' }
  assert.deepEqual(resolveSettingsSource({ hid: HID_A, household: h, own, main }), { docId: HID_A, data: own })
})

test('resolveSettingsSource: casal legado le o main so quando o dono bate; sem nada, pede criacao no hid', () => {
  assert.deepEqual(resolveSettingsSource({ hid: HID_A, household: null, own: null, main: { ownerId: HID_A } }), {
    docId: 'main',
    data: { ownerId: HID_A },
  })
  // main sem dono gravado (documento muito antigo) ainda e do casal legado
  assert.equal(resolveSettingsSource({ hid: HID_A, household: null, own: null, main: { theme: 'dark' } }).docId, 'main')
  // main de outro dono nunca e lido
  assert.deepEqual(resolveSettingsSource({ hid: HID_A, household: null, own: null, main: { ownerId: HID_B } }), {
    docId: HID_A,
    data: null,
    needsCreate: true,
  })
  assert.deepEqual(resolveSettingsSource({ hid: HID_A, household: null, own: null, main: null }), {
    docId: HID_A,
    data: null,
    needsCreate: true,
  })
  // own de outro dono nao vale
  assert.equal(resolveSettingsSource({ hid: HID_A, household: null, own: { ownerId: HID_B }, main: null }).needsCreate, true)
  // own do dono vence o main
  assert.equal(
    resolveSettingsSource({ hid: HID_A, household: null, own: { ownerId: HID_A }, main: { ownerId: HID_A } }).docId,
    HID_A
  )
})

test('householdDefaults e neutro: sem nomes nem tom do casal atual, tom suave', () => {
  for (const h of [null, normalizeHousehold(casal()), normalizeHousehold({ mode: 'sozinho', members: { ele: { name: 'Ana', gender: 'f' } } })]) {
    const d = householdDefaults(h)
    const json = JSON.stringify(d)
    for (const proibido of ['Nirigue', 'Nirigua', 'sem-filtro']) assert.ok(!json.includes(proibido), `${proibido} vazou`)
    assert.equal(d.vintemTone, NEUTRAL_TONE)
    assert.equal(d.vintemTone, 'suave')
    assert.equal(d.tabNames.piggy, 'Porquinho')
    assert.equal(d.notificationsEnabled, true)
    assert.equal(d.daysBeforeDueDate, 3)
    assert.equal(d.theme, 'light')
    assert.ok(d.categoryDefs.length > 0)
    assert.deepEqual(d.categories, d.categoryDefs.map((c) => c.name))
  }
  const d = householdDefaults(normalizeHousehold(casal()))
  assert.equal(d.tabNames.area1, 'Ana')
  assert.equal(d.tabNames.area2, 'Bia')
  assert.equal(householdDefaults(normalizeHousehold({ mode: 'casal', members: { ele: { name: 'Ana', gender: 'f' } } })).tabNames.area2, PENDING_PARTNER_NAME)
  // as definicoes devolvidas sao copias: mexer nelas nao altera o proximo grupo
  d.categoryDefs[0].name = 'mexido'
  assert.notEqual(householdDefaults(null).categoryDefs[0].name, 'mexido')
})

test('validateProfileInput aceita nome de 1 a 30 caracteres, genero m f x e modo quando pedido', () => {
  assert.deepEqual(validateProfileInput({ nome: '  Ana ', genero: 'f' }), { ok: true, value: { nome: 'Ana', genero: 'f' } })
  assert.deepEqual(validateProfileInput({ nome: 'A'.repeat(30), genero: 'x' }), {
    ok: true,
    value: { nome: 'A'.repeat(30), genero: 'x' },
  })
  assert.deepEqual(validateProfileInput({ nome: 'Ana', genero: 'm', modo: 'casal' }, { needsMode: true }), {
    ok: true,
    value: { nome: 'Ana', genero: 'm', modo: 'casal' },
  })
  assert.equal(validateProfileInput({ nome: 'Ana', genero: 'm', modo: 'sozinho' }, { needsMode: true }).ok, true)
  // sem needsMode o modo e ignorado
  assert.equal('modo' in validateProfileInput({ nome: 'Ana', genero: 'm', modo: 'casal' }).value, false)
})

test('validateProfileInput recusa o resto com mensagem fixa', () => {
  const nomeRuim = ['', '   ', 'A'.repeat(31), 'Ana\u0000', 'Ana\nB', 7, null, undefined]
  for (const nome of nomeRuim) {
    const r = validateProfileInput({ nome, genero: 'f' })
    assert.equal(r.ok, false)
    assert.equal(r.error, 'Informe um nome de 1 a 30 caracteres.')
  }
  for (const genero of ['', 'M', 'outro', null, undefined, 1]) {
    const r = validateProfileInput({ nome: 'Ana', genero })
    assert.equal(r.ok, false)
    assert.equal(r.error, 'Escolha uma opção de gênero.')
  }
  for (const modo of ['', 'trio', null, undefined]) {
    const r = validateProfileInput({ nome: 'Ana', genero: 'f', modo }, { needsMode: true })
    assert.equal(r.ok, false)
    assert.equal(r.error, 'Escolha se você usa sozinho ou em casal.')
  }
  assert.equal(validateProfileInput(null).ok, false)
})

test('ids dos marcadores do servidor de dois grupos diferem e comecam pelo hid', () => {
  const now = new Date('2026-11-26T13:00:00Z')
  const rows = [{ categoryId: 'alimentacao', spentCents: 8500, limitCents: 10000 }]
  const stage = { kind: 'conta', refId: 'b1', dueKey: '2026-11-20', daysLeft: 1 }
  const make = (hid) => ({
    limite: limitEvents({ hid, person: 'ele', cycleKey: '2026-11', rows }).map((e) => e.id),
    espontanea: [spontaneousEvent({ hid, person: 'ele', now, slot: 1 }).id],
    vencimento: [dueEvent({ hid, person: 'ele', stage }).id],
  })
  const a = make(HID_A)
  const b = make(HID_B)
  for (const kind of ['limite', 'espontanea', 'vencimento']) {
    assert.ok(a[kind].length > 0, `${kind}: sem evento`)
    for (const id of a[kind]) assert.ok(id.startsWith(HID_A), `${kind}: ${id} nao comeca pelo hid`)
    for (const id of b[kind]) assert.ok(id.startsWith(HID_B), `${kind}: ${id} nao comeca pelo hid`)
    for (const id of a[kind]) assert.ok(!b[kind].includes(id), `${kind}: colisao entre grupos`)
  }
})
