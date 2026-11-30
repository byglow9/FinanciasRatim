import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import * as webhook from '../src/webhook.js'

// Pecas puras do webhook da Pluggy (REV-06): segredo, corpo e idempotencia por eventId.
const SECRET = 'segredo-de-teste-0123456789abcdef'

describe('secretMatches', () => {
  test('igual vale; diferente, vazio, nao string e lista sem o valor nao valem', () => {
    assert.equal(webhook.secretMatches(SECRET, SECRET), true)
    assert.equal(webhook.secretMatches('outro', SECRET), false)
    assert.equal(webhook.secretMatches('', SECRET), false)
    assert.equal(webhook.secretMatches(undefined, SECRET), false)
    assert.equal(webhook.secretMatches(123, SECRET), false)
    assert.equal(webhook.secretMatches(SECRET, []), false)
    assert.equal(webhook.secretMatches(SECRET, ['a', 'b']), false)
    assert.equal(webhook.secretMatches(SECRET, undefined), false)
  })

  test('lista aceita o segredo anterior durante a rotacao', () => {
    assert.equal(webhook.secretMatches('antigo', ['novo', 'antigo']), true)
    assert.equal(webhook.secretMatches('novo', ['novo', 'antigo']), true)
  })
})

describe('validateWebhookBody', () => {
  const valid = { event: 'item/updated', eventId: 'ev-1', itemId: 'item-webhook-1' }

  test('corpo valido devolve event, eventId e itemId', () => {
    assert.deepEqual(webhook.validateWebhookBody(valid), { ok: true, ...valid })
  })

  test('corpo invalido devolve ok false', () => {
    const bad = [
      { ...valid, eventId: undefined },
      { ...valid, eventId: '' },
      { ...valid, eventId: 'x'.repeat(201) },
      { ...valid, event: undefined },
      { ...valid, itemId: 'x' },
      { ...valid, itemId: 'item/../etc' },
      { ...valid, itemId: undefined },
      undefined,
      null,
      'texto',
      [],
    ]
    for (const body of bad) {
      assert.deepEqual(webhook.validateWebhookBody(body), { ok: false })
    }
  })
})

describe('createSeenEvents', () => {
  test('primeira vez false, repeticao true', () => {
    const seen = webhook.createSeenEvents(3)
    assert.equal(seen.seen('a'), false)
    assert.equal(seen.seen('a'), true)
  })

  test('descarta o mais antigo quando passa do limite', () => {
    const seen = webhook.createSeenEvents(3)
    for (const id of ['a', 'b', 'c', 'd']) assert.equal(seen.seen(id), false)
    assert.equal(seen.seen('a'), false, 'a foi descartado e volta a valer false')
    assert.equal(seen.seen('d'), true)
  })
})

describe('assinatura do webhook por grupo (D-07)', () => {
  const KEY = 'chave-da-url-do-webhook-0123456789abcdef'

  test('webhookSignature e um HMAC-SHA256 em hexadecimal, estavel e por hid', () => {
    const a = webhook.webhookSignature(KEY, 'casalAAAA')
    assert.match(a, /^[0-9a-f]{64}$/)
    assert.equal(webhook.webhookSignature(KEY, 'casalAAAA'), a)
    assert.notEqual(webhook.webhookSignature(KEY, 'casalBBBB'), a)
    assert.notEqual(webhook.webhookSignature('outra-chave', 'casalAAAA'), a)
  })

  test('signatureMatches aceita so a assinatura certa do hid certo', () => {
    const sig = webhook.webhookSignature(KEY, 'casalAAAA')
    assert.equal(webhook.signatureMatches(sig, KEY, 'casalAAAA'), true)
    assert.equal(webhook.signatureMatches(sig, KEY, 'casalBBBB'), false)
    assert.equal(webhook.signatureMatches(sig, 'outra-chave', 'casalAAAA'), false)
    assert.equal(webhook.signatureMatches(sig.toUpperCase(), KEY, 'casalAAAA'), false)
  })

  test('signatureMatches devolve falso para vazio, tipo errado, tamanho errado e nao hexadecimal', () => {
    const sig = webhook.webhookSignature(KEY, 'casalAAAA')
    for (const bad of [undefined, null, '', 123, [], sig.slice(1), `${sig}0`, 'z'.repeat(64)]) {
      assert.equal(webhook.signatureMatches(bad, KEY, 'casalAAAA'), false)
    }
    assert.equal(webhook.signatureMatches(sig, '', 'casalAAAA'), false)
    assert.equal(webhook.signatureMatches(sig, undefined, 'casalAAAA'), false)
    assert.equal(webhook.signatureMatches(sig, [], 'casalAAAA'), false)
    assert.equal(webhook.signatureMatches(sig, KEY, ''), false)
    assert.equal(webhook.signatureMatches(sig, KEY, undefined), false)
  })

  test('lista de chaves cobre a rotacao', () => {
    const old = webhook.webhookSignature('chave-antiga-0123456789abcdef0123', 'casalAAAA')
    assert.equal(webhook.signatureMatches(old, [KEY, 'chave-antiga-0123456789abcdef0123'], 'casalAAAA'), true)
    assert.equal(webhook.signatureMatches(old, [KEY], 'casalAAAA'), false)
  })

  test('buildWebhookUrl monta a URL do grupo e devolve nulo sem URL publica, chave ou hid valido', () => {
    const sig = webhook.webhookSignature(KEY, 'casalAAAA')
    const url = webhook.buildWebhookUrl({ publicUrl: 'https://api.exemplo.test', key: KEY, hid: 'casalAAAA' })
    assert.equal(url, `https://api.exemplo.test/webhooks/pluggy/h/casalAAAA/${sig}`)
    assert.equal(
      webhook.buildWebhookUrl({ publicUrl: 'https://api.exemplo.test/', key: KEY, hid: 'casalAAAA' }),
      url
    )
    assert.equal(
      webhook.buildWebhookUrl({ publicUrl: 'https://api.exemplo.test/base/', key: KEY, hid: 'casalAAAA' }),
      `https://api.exemplo.test/base/webhooks/pluggy/h/casalAAAA/${sig}`
    )
    for (const bad of [
      { publicUrl: undefined, key: KEY, hid: 'casalAAAA' },
      { publicUrl: '', key: KEY, hid: 'casalAAAA' },
      { publicUrl: 'nao e url', key: KEY, hid: 'casalAAAA' },
      { publicUrl: 'ftp://api.exemplo.test', key: KEY, hid: 'casalAAAA' },
      { publicUrl: 'https://api.exemplo.test', key: undefined, hid: 'casalAAAA' },
      { publicUrl: 'https://api.exemplo.test', key: '', hid: 'casalAAAA' },
      { publicUrl: 'https://api.exemplo.test', key: KEY, hid: 'a/b' },
      { publicUrl: 'https://api.exemplo.test', key: KEY, hid: 'curto' },
      { publicUrl: 'https://api.exemplo.test', key: KEY, hid: undefined },
    ]) {
      assert.equal(webhook.buildWebhookUrl(bad), null)
    }
  })
})
