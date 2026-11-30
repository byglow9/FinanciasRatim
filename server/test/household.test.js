// Leitura de configuracoes por grupo (settingsFor, toneOf, tabNamesOf) com o Firestore falso.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { loadHousehold, settingsFor, tabNamesOf, toneOf } from '../src/household.js'
import { createRepo } from '../src/push/repo.js'
import { DEFAULT_CATEGORY_DEFS } from '../../shared/core/categories.js'
import { createFakeFirestore } from './_fake-firestore.js'

const HID = 'casalAlfa01'
const OTHER = 'casalBeta02'

function profile(hid, extra = {}) {
  return {
    ownerId: hid,
    mode: 'casal',
    members: { ele: { name: 'Rafa', gender: 'm' }, ela: { name: 'Bia', gender: 'f' } },
    createdByUid: 'uid1',
    ...extra,
  }
}

/** Banco falso que registra as leituras de settings/main e pode proibi-las. */
function watched(db, { forbidMain = false } = {}) {
  const reads = { main: 0 }
  return {
    reads,
    collection(name) {
      const col = db.collection(name)
      return {
        ...col,
        doc(id) {
          const ref = col.doc(id)
          if (name !== 'settings' || id !== 'main') return ref
          return {
            ...ref,
            async get() {
              reads.main += 1
              if (forbidMain) throw new Error('settings/main nao deveria ser lido')
              return ref.get()
            },
          }
        },
      }
    },
  }
}

describe('settingsFor: casal legado', () => {
  test('le settings/main com o dono certo e usa o tom padrao sem-filtro', async () => {
    const db = createFakeFirestore()
    await db.collection('settings').doc('main').set({ ownerId: HID, categories: ['Casa'] })
    const res = await settingsFor(db, HID)
    assert.equal(res.docId, 'main')
    assert.equal(res.household, null)
    assert.deepEqual(res.data.categories, ['Casa'])
    assert.equal(toneOf(res.data, res.household), 'sem-filtro')
    assert.deepEqual(tabNamesOf(res.data, res.household), { area1: 'Nirigue', area2: 'Nirigua' })
  })

  test('settings/main sem dono continua valendo para o casal legado', async () => {
    const db = createFakeFirestore()
    await db.collection('settings').doc('main').set({ vintemTone: 'direto' })
    const res = await settingsFor(db, HID)
    assert.equal(res.docId, 'main')
    assert.equal(toneOf(res.data, res.household), 'direto')
  })

  test('settings/main de outro dono e ignorado: padroes do legado', async () => {
    const db = createFakeFirestore()
    await db.collection('settings').doc('main').set({ ownerId: OTHER, vintemTone: 'direto', tabNames: { area1: 'X', area2: 'Y' } })
    const res = await settingsFor(db, HID)
    assert.equal(res.data, null)
    assert.equal(toneOf(res.data, res.household), 'sem-filtro')
    assert.deepEqual(tabNamesOf(res.data, res.household), { area1: 'Nirigue', area2: 'Nirigua' })
  })

  test('settings/{hid} migrado tem prioridade sobre o main', async () => {
    const db = createFakeFirestore()
    await db.collection('settings').doc('main').set({ ownerId: HID, vintemTone: 'direto' })
    await db.collection('settings').doc(HID).set({ ownerId: HID, vintemTone: 'suave' })
    const res = await settingsFor(db, HID)
    assert.equal(res.docId, HID)
    assert.equal(toneOf(res.data, res.household), 'suave')
  })
})

describe('settingsFor: grupo novo (com households/{hid})', () => {
  test('sem settings recebe tom suave e nomes do perfil e nunca le settings/main', async () => {
    const raw = createFakeFirestore()
    await raw.collection('households').doc(HID).set(profile(HID))
    await raw.collection('settings').doc('main').set({ ownerId: HID, vintemTone: 'sem-filtro' })
    const db = watched(raw, { forbidMain: true })
    const res = await settingsFor(db, HID)
    assert.equal(db.reads.main, 0)
    assert.equal(res.data, null)
    assert.equal(res.household.members.ele.name, 'Rafa')
    assert.equal(toneOf(res.data, res.household), 'suave')
    assert.deepEqual(tabNamesOf(res.data, res.household), { area1: 'Rafa', area2: 'Bia' })
  })

  test('modo sozinho: par pendente usa o rotulo de espera e o perfil sem nome usa Voce', async () => {
    const db = createFakeFirestore()
    await db.collection('households').doc(HID).set(profile(HID, { mode: 'sozinho', members: { ele: { name: '', gender: 'x' } } }))
    const res = await settingsFor(db, HID)
    assert.deepEqual(tabNamesOf(res.data, res.household), { area1: 'Você', area2: 'Aguardando' })
  })

  test('settings/{hid} do grupo vale e o tom salvo e respeitado', async () => {
    const db = createFakeFirestore()
    await db.collection('households').doc(HID).set(profile(HID))
    await db.collection('settings').doc(HID).set({ ownerId: HID, vintemTone: 'direto', tabNames: { area1: ' Rafinha ', area2: '' } })
    const res = await settingsFor(db, HID)
    assert.equal(res.docId, HID)
    assert.equal(toneOf(res.data, res.household), 'direto')
    assert.deepEqual(tabNamesOf(res.data, res.household), { area1: 'Rafinha', area2: 'Bia' })
  })

  test('settings/{hid} de dono errado e ignorado e o main continua sem ser lido', async () => {
    const raw = createFakeFirestore()
    await raw.collection('households').doc(HID).set(profile(HID))
    await raw.collection('settings').doc(HID).set({ ownerId: OTHER, vintemTone: 'sem-filtro' })
    const db = watched(raw, { forbidMain: true })
    const res = await settingsFor(db, HID)
    assert.equal(res.data, null)
    assert.equal(toneOf(res.data, res.household), 'suave')
  })

  test('perfil de outro dono nao conta: o grupo volta a ser tratado como legado', async () => {
    const db = createFakeFirestore()
    await db.collection('households').doc(HID).set(profile(OTHER))
    assert.equal(await loadHousehold(db, HID), null)
  })

  test('tom invalido cai no neutro do grupo novo e no padrao do legado', () => {
    assert.equal(toneOf({ vintemTone: 'xingar' }, { mode: 'casal' }), 'suave')
    assert.equal(toneOf({ vintemTone: 'xingar' }, null), 'sem-filtro')
    assert.equal(toneOf(null, undefined), 'sem-filtro')
  })

  test('nome de aba invalido (vazio, longo, nao texto) cai no padrao', () => {
    const long = 'x'.repeat(41)
    assert.deepEqual(tabNamesOf({ tabNames: { area1: '   ', area2: long } }, null), { area1: 'Nirigue', area2: 'Nirigua' })
    assert.deepEqual(tabNamesOf({ tabNames: { area1: 7, area2: null } }, null), { area1: 'Nirigue', area2: 'Nirigua' })
  })

  test('documento malformado nao lanca', async () => {
    const db = createFakeFirestore()
    await db.collection('households').doc(HID).set({ ownerId: HID, mode: 42, members: 'x' })
    await db.collection('settings').doc(HID).set({ ownerId: HID, personConfig: 'quebrado' })
    const res = await settingsFor(db, HID)
    assert.ok(res.household)
    assert.equal(toneOf(res.data, res.household), 'suave')
  })
})

describe('readSettings pelo helper', () => {
  test('casal legado: mantem as chaves de hoje e devolve household nulo', async () => {
    const db = createFakeFirestore()
    await db.collection('settings').doc('main').set({ ownerId: HID, vintemTone: 'direto', notificationsEnabled: false, daysBeforeDueDate: 5 })
    const out = await createRepo({ db }).readSettings(HID, 'ele')
    assert.equal(out.tone, 'direto')
    assert.equal(out.household, null)
    assert.equal(out.faturaEnabled, false)
    assert.equal(out.daysBeforeDueDate, 5)
    assert.ok(out.personConfig)
    assert.deepEqual(out.categoryDefs, DEFAULT_CATEGORY_DEFS)
  })

  test('grupo novo: tom suave, household presente e settings/main nunca lido', async () => {
    const raw = createFakeFirestore()
    await raw.collection('households').doc(HID).set(profile(HID))
    const db = watched(raw, { forbidMain: true })
    const out = await createRepo({ db }).readSettings(HID, 'ela')
    assert.equal(out.tone, 'suave')
    assert.equal(out.household.members.ela.name, 'Bia')
    assert.equal(out.daysBeforeDueDate, 3)
    assert.equal(out.faturaEnabled, true)
  })
})

describe('alertas silenciosos e categorias do sync por grupo', () => {
  test('readSilentAlertIds devolve o id logico, com ou sem prefixo do grupo', async () => {
    const db = createFakeFirestore()
    const base = { ownerId: HID, person: 'ele', cycleKey: '2026-11', silent: true }
    await db.collection('limitAlerts').doc(`${HID}__alim__80`).set(base)
    await db.collection('limitAlerts').doc('antigo__80').set(base)
    await db.collection('limitAlerts').doc(`${OTHER}__alim__80`).set({ ...base, ownerId: OTHER })
    const ids = await createRepo({ db }).readSilentAlertIds(HID, 'ele', '2026-11')
    assert.deepEqual(ids.sort(), ['alim__80', 'antigo__80'])
  })

  test('grupo novo sem categorias salvas cai nas categorias padrao via settingsFor', async () => {
    const raw = createFakeFirestore()
    await raw.collection('households').doc(HID).set(profile(HID))
    await raw.collection('settings').doc(HID).set({ ownerId: HID, vintemTone: 'direto' })
    const db = watched(raw, { forbidMain: true })
    const { data } = await settingsFor(db, HID)
    assert.equal(Array.isArray(data.categoryDefs) && data.categoryDefs.length > 0, false)
    assert.equal(Array.isArray(data.categories) && data.categories.length > 0, false)
    // O sync cai em DEFAULT_CATEGORY_DEFS nesse caso (mesma regra do readSettings).
    const out = await createRepo({ db }).readSettings(HID, 'ele')
    assert.deepEqual(out.categoryDefs, DEFAULT_CATEGORY_DEFS)
  })
})
