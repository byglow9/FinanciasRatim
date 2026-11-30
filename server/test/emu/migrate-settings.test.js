// Ensaio do migrate-settings contra o emulador: simulacao, backup obrigatorio, repeticao e conflito.
// Rodar: npm run test:emu
import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { initAdmin } from '../../scripts/lib/admin.js'
import { migrateSettings } from '../../scripts/migrate-settings.js'
import { exportAll } from '../../scripts/export-firestore.js'
import { resetEmulators } from './_helpers.js'

const HID_A = 'casalAlfa01'
const HID_B = 'casalBeta02'

const MAIN_A = {
  ownerId: HID_A,
  categories: ['Casa', 'Mercado'],
  categoryDefs: [
    { id: 'casa', name: 'Casa', kind: 'gasto' },
    { id: 'mercado', name: 'Mercado', kind: 'gasto' },
  ],
  personConfig: { ele: { salaryDay: 5 }, ela: { salaryDay: 10 } },
  vintemTone: 'direto',
}

describe('migrate-settings', () => {
  let admin
  let dir
  let backup

  before(async () => {
    admin = initAdmin()
    assert.equal(admin.mode, 'emulator')
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'migrate-settings-'))
  })

  after(async () => {
    fs.rmSync(dir, { recursive: true, force: true })
    await admin.app.delete()
  })

  beforeEach(async () => {
    await resetEmulators()
    const { db } = admin
    await db.collection('settings').doc('main').set(MAIN_A)
    // Backup recente e valido: tira a copia do estado atual.
    backup = path.join(dir, 'backup.json')
    fs.writeFileSync(backup, JSON.stringify(await exportAll(db)))
  })

  const read = async (id) => (await admin.db.collection('settings').doc(id).get()).data()

  test('simulacao nao escreve nada e relata so contagens', async () => {
    const lines = []
    const res = await migrateSettings({ db: admin.db, hid: HID_A, log: (l) => lines.push(l) })
    assert.equal(res.dryRun, true)
    assert.equal(res.action, 'copiar')
    assert.equal(res.wrote, 0)
    assert.deepEqual(res.fields, { categoryDefs: 2, categories: 2, personConfig: true })
    assert.equal(await read(HID_A), undefined)
    assert.doesNotMatch(lines.join('\n'), /Mercado|direto|ele/)
  })

  test('--apply sem copia de seguranca recusa e nao escreve', async () => {
    await assert.rejects(migrateSettings({ db: admin.db, hid: HID_A, apply: true }), /Copia de seguranca obrigatoria/)
    await assert.rejects(
      migrateSettings({ db: admin.db, hid: HID_A, apply: true, backupPath: path.join(dir, 'nao-existe.json') }),
      /ausente ou ilegivel/,
    )
    // Backup velho tambem recusa.
    const old = path.join(dir, 'velho.json')
    fs.writeFileSync(old, JSON.stringify({ meta: { exportedAt: '2020-01-01T00:00:00.000Z', version: 1 }, collections: { settings: [] } }))
    await assert.rejects(migrateSettings({ db: admin.db, hid: HID_A, apply: true, backupPath: old }), /mais de 24 horas/)
    assert.equal(await read(HID_A), undefined)
  })

  test('hid ausente ou invalido recusa', async () => {
    await assert.rejects(migrateSettings({ db: admin.db, hid: undefined }), /hid invalido/)
    await assert.rejects(migrateSettings({ db: admin.db, hid: 'curto' }), /hid invalido/)
  })

  test('--apply copia so o main do grupo certo; segunda rodada escreve zero; main intacto', async () => {
    const first = await migrateSettings({ db: admin.db, hid: HID_A, apply: true, backupPath: backup })
    assert.equal(first.action, 'copiado')
    assert.equal(first.wrote, 1)
    assert.deepEqual(await read(HID_A), MAIN_A)
    assert.deepEqual(await read('main'), MAIN_A)

    const second = await migrateSettings({ db: admin.db, hid: HID_A, apply: true, backupPath: backup })
    assert.equal(second.action, 'sem-mudanca')
    assert.equal(second.wrote, 0)
    assert.deepEqual(await read(HID_A), MAIN_A)
    assert.deepEqual(await read('main'), MAIN_A)
  })

  test('main de outro grupo ou sem dono nao e copiado', async () => {
    const other = await migrateSettings({ db: admin.db, hid: HID_B, apply: true, backupPath: backup })
    assert.equal(other.action, 'main-de-outro-dono')
    assert.equal(other.wrote, 0)
    assert.equal(await read(HID_B), undefined)

    await admin.db.collection('settings').doc('main').set({ categories: ['X'] })
    const noOwner = await migrateSettings({ db: admin.db, hid: HID_A, apply: true, backupPath: backup })
    assert.equal(noOwner.action, 'main-sem-dono')
    assert.equal(await read(HID_A), undefined)
  })

  test('destino diferente vira conflito e nao e sobrescrito', async () => {
    const mine = { ownerId: HID_A, vintemTone: 'suave' }
    await admin.db.collection('settings').doc(HID_A).set(mine)
    const res = await migrateSettings({ db: admin.db, hid: HID_A, apply: true, backupPath: backup })
    assert.equal(res.action, 'conflito')
    assert.equal(res.wrote, 0)
    assert.deepEqual(await read(HID_A), mine)
    assert.deepEqual(await read('main'), MAIN_A)
  })

  test('grupo com households recusa (grupo novo nao tem main)', async () => {
    await admin.db.collection('households').doc(HID_A).set({ ownerId: HID_A, mode: 'casal' })
    await assert.rejects(migrateSettings({ db: admin.db, hid: HID_A, apply: true, backupPath: backup }), /Grupo com perfil/)
    assert.equal(await read(HID_A), undefined)
  })

  test('documentos de outro grupo nunca mudam', async () => {
    const theirs = { ownerId: HID_B, categories: ['Outra'] }
    await admin.db.collection('settings').doc(HID_B).set(theirs)
    await migrateSettings({ db: admin.db, hid: HID_A, apply: true, backupPath: backup })
    assert.deepEqual(await read(HID_B), theirs)
  })

  test('sem settings/main nao ha o que copiar', async () => {
    await admin.db.collection('settings').doc('main').delete()
    const res = await migrateSettings({ db: admin.db, hid: HID_A })
    assert.equal(res.action, 'sem-main')
  })
})
