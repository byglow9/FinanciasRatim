import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { keyId, open, parseKey, seal } from '../src/secrets.js'

// Cifra dos segredos por grupo (D-07): ida e volta, AAD por hid, adulteracao, rotacao e texto claro.
const KEY = randomBytes(32)
const OTHER_KEY = randomBytes(32)
const VALUE = { clientId: 'client-id-de-teste-0123456789', clientSecret: 'segredo-de-teste-ABCDEF-0123456789' }

describe('parseKey', () => {
  test('aceita 32 bytes em base64 e recusa o resto', () => {
    assert.deepEqual(parseKey(KEY.toString('base64')), KEY)
    assert.deepEqual(parseKey(`  ${KEY.toString('base64')}\n`), KEY)
    assert.equal(parseKey(randomBytes(16).toString('base64')), null)
    assert.equal(parseKey(randomBytes(33).toString('base64')), null)
    assert.equal(parseKey('isto nao e base64!'), null)
    assert.equal(parseKey(''), null)
    assert.equal(parseKey(undefined), null)
    assert.equal(parseKey(123), null)
  })
})

describe('seal e open', () => {
  test('ida e volta com a chave atual', () => {
    const doc = seal(KEY, 'grp_a', VALUE)
    assert.equal(doc.v, 1)
    assert.equal(doc.kid, keyId(KEY))
    assert.equal(doc.kid.length, 8)
    assert.deepEqual(open([KEY], 'grp_a', doc), VALUE)
    assert.deepEqual(open(KEY, 'grp_a', doc), VALUE)
  })

  test('IV novo a cada gravacao: o mesmo valor nao gera o mesmo texto cifrado', () => {
    const a = seal(KEY, 'grp_a', VALUE)
    const b = seal(KEY, 'grp_a', VALUE)
    assert.notEqual(a.iv, b.iv)
    assert.notEqual(a.data, b.data)
  })

  test('o documento selado nao contem o texto claro', () => {
    const doc = seal(KEY, 'grp_a', VALUE)
    const dump = JSON.stringify(doc)
    for (const clear of [VALUE.clientId, VALUE.clientSecret, 'clientSecret']) {
      assert.equal(dump.includes(clear), false)
      assert.equal(Buffer.from(doc.data, 'base64').toString('utf8').includes(clear), false)
    }
    assert.equal(dump.includes(KEY.toString('base64')), false)
  })

  test('AAD de outro grupo: o texto copiado para outro hid nao abre', () => {
    const doc = seal(KEY, 'grp_a', VALUE)
    assert.throws(() => open([KEY], 'grp_b', doc), { code: 'secret-open-failed' })
  })

  test('tag, dados e IV adulterados nao abrem', () => {
    const doc = seal(KEY, 'grp_a', VALUE)
    const flip = (b64) => {
      const buf = Buffer.from(b64, 'base64')
      buf[0] ^= 1
      return buf.toString('base64')
    }
    for (const field of ['tag', 'data', 'iv']) {
      assert.throws(() => open([KEY], 'grp_a', { ...doc, [field]: flip(doc[field]) }), {
        code: 'secret-open-failed',
      })
    }
  })

  test('chave errada e documento malformado nao abrem, sempre com o mesmo codigo e sem texto do runtime', () => {
    const doc = seal(KEY, 'grp_a', VALUE)
    const bad = [
      () => open([OTHER_KEY], 'grp_a', doc),
      () => open([], 'grp_a', doc),
      () => open([KEY], '', doc),
      () => open([KEY], 'grp_a', null),
      () => open([KEY], 'grp_a', { ...doc, v: 2 }),
      () => open([KEY], 'grp_a', { ...doc, iv: 'AAAA' }),
      () => open([KEY], 'grp_a', { ...doc, data: 7 }),
    ]
    for (const fn of bad) {
      assert.throws(fn, (err) => err.code === 'secret-open-failed' && err.message === 'secret-open-failed')
    }
  })

  test('rotacao: a chave anterior ainda abre o documento antigo', () => {
    const old = seal(OTHER_KEY, 'grp_a', VALUE)
    assert.deepEqual(open([KEY, OTHER_KEY], 'grp_a', old), VALUE)
    assert.throws(() => open([KEY], 'grp_a', old), { code: 'secret-open-failed' })
  })

  test('seal recusa chave invalida e hid vazio', () => {
    assert.throws(() => seal(Buffer.alloc(16), 'grp_a', VALUE), { code: 'secret-key-invalid' })
    assert.throws(() => seal(null, 'grp_a', VALUE), { code: 'secret-key-invalid' })
    assert.throws(() => seal(KEY, '', VALUE), { code: 'secret-hid-invalid' })
  })
})
