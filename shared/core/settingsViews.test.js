import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_GROUPS, SETTINGS_TITLES, settingsViewOf } from './settingsViews.js'

const ORDER = ['ciclo', 'categorias', 'contas', 'bancos', 'vintem', 'aparencia', 'notificacoes', 'convites', 'aplicativo']

test('os grupos e a ordem achatada das nove sub-telas seguem o indice aprovado', () => {
  assert.deepEqual(SETTINGS_GROUPS.map((g) => [g.id, g.title]), [
    ['dinheiro', 'Dinheiro'],
    ['jeito', 'Do seu jeito'],
    ['pessoas', 'Pessoas'],
    ['app', null],
  ])
  assert.deepEqual(SETTINGS_GROUPS.flatMap((g) => g.views), ORDER)
  assert.ok(Object.isFrozen(SETTINGS_GROUPS))
  for (const g of SETTINGS_GROUPS) assert.ok(Object.isFrozen(g) && Object.isFrozen(g.views), g.id)
})

test('toda sub-tela tem titulo e nao sobra titulo', () => {
  assert.ok(Object.isFrozen(SETTINGS_TITLES))
  assert.deepEqual(Object.keys(SETTINGS_TITLES).sort(), [...ORDER].sort())
  assert.deepEqual(ORDER.map((id) => SETTINGS_TITLES[id]), [
    'Salário e ciclo', 'Categorias e limites', 'Cartões', 'Bancos', 'OINC', 'Aparência', 'Avisos', 'Convites', 'Instalar o app',
  ])
})

test('cada ancora antiga resolve para a propria sub-tela', () => {
  for (const id of ORDER) assert.equal(settingsViewOf(`#${id}`), id)
})

test('conta, vazio, desconhecido, nomes herdados de objeto e nao-texto ficam no indice', () => {
  for (const hash of ['#conta', '', '#', '#nada', 'ciclo', '##ciclo', '#ciclo ', '#__proto__', '#constructor', '#toString', '#hasOwnProperty']) {
    assert.equal(settingsViewOf(hash), null, JSON.stringify(hash))
  }
  for (const value of [undefined, null, 1, {}, ['#ciclo']]) assert.equal(settingsViewOf(value), null)
})
