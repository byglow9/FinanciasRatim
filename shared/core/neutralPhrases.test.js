import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PHRASES } from './vintemPhrases.js'
import { PUSH_PHRASES } from './vintemPhrasesPush.js'
import { OINC_PUSH_LINES } from './oincLinesPush.js'

// Guarda do neutro (fase 8, D-04). O banco de frases da Fase 4 (suave, direto e sem filtro) e o
// acervo de push nao tem campo de genero e sao lidos por grupos de qualquer genero, entao nenhuma
// fala pode falar DO leitor com forma flexionada (obrigado, cansada, animado...). Forma flexionada
// que fala do porco ou de uma coisa (o mes, a cabeca, o ritmo) nao e problema.

/** Formas flexionadas que, quando referem o leitor, entregam o genero. */
const FLEXED = /\b(obrigad[oa]s?|sozinh[oa]s?|cansad[oa]s?|animad[oa]s?|atent[oa]s?|pront[oa]s?|convencid[oa]s?|espert[oa]s?|tranquil[oa]s?)\b/giu

/** Achados conferidos um a um: a forma flexionada nao fala do leitor. */
const NOT_ABOUT_THE_READER = Object.freeze({
  'ce-su-05': 'tranquilo qualifica "o resto"',
  'ca-su-08': 'animado qualifica "o ritmo"',
  'lo-su-03': 'obrigado e do porco (masculino, o personagem)',
  'lo-su-04': 'pronto e interjecao',
  'pg-su-08': 'obrigado e do porco (masculino, o personagem)',
  'pg-sf-08': 'tranquila concorda com "cabeca"',
  'mb-su-05': 'pronto e interjecao',
  'sl-sf-08': 'sozinho qualifica "o mes"',
  'rf-su-01': 'tranquilo qualifica "mes"',
  'pf-su-03': 'tranquilo qualifica "tudo"',
  'push-compromisso-d1-006': 'sozinha e do proprio porco ("fico aqui")',
})

/**
 * Achado que fala do leitor com forma masculina numa fala marcada x: fica de fora da guarda por decisao
 * do dono (o acervo do OINC foi votado por ele e a fase 8 nao reescreve fala). Lista fechada: achado
 * novo falha, e este so sai daqui quando a fala for reescrita.
 */
const PENDING_OWNER = Object.freeze({
  'push-meta-004': 'acervo de push: "Tu começou animado" (fala do leitor no masculino, marcada x)',
})

/** Todas as falas de uma arvore de bancos (qualquer fundura): { id, t }. */
function linesOf(node, out = []) {
  if (Array.isArray(node)) {
    for (const item of node) linesOf(item, out)
  } else if (node && typeof node === 'object') {
    if (typeof node.t === 'string') out.push({ id: String(node.id), t: node.t })
    else for (const value of Object.values(node)) linesOf(value, out)
  }
  return out
}

const BANKS = Object.freeze({
  'banco da fase 4 (vintemPhrases)': PHRASES,
  'banco de aviso da fase 4 (vintemPhrasesPush)': PUSH_PHRASES,
  'acervo de push (oincLinesPush)': OINC_PUSH_LINES,
})

const hitsOf = (bank) => linesOf(bank).filter((l) => new RegExp(FLEXED.source, FLEXED.flags).test(l.t))

test('a guarda enxerga os bancos inteiros e reconhece uma forma flexionada de verdade', () => {
  for (const [name, bank] of Object.entries(BANKS)) assert.ok(linesOf(bank).length > 50, name)
  assert.equal(hitsOf({ x: [{ id: 'a', t: 'Você está cansada hoje.' }] }).length, 1)
  assert.equal(hitsOf({ x: [{ id: 'a', t: 'Você está cansade hoje.' }] }).length, 0, 'forma neutra passa')
  assert.equal(hitsOf({ x: [{ id: 'a', t: 'Tudo certo por aqui.' }] }).length, 0)
})

test('nenhuma fala do banco de frases fala do leitor com forma flexionada (lista conferida a mao)', () => {
  const bad = []
  for (const [name, bank] of Object.entries(BANKS)) {
    for (const line of hitsOf(bank)) {
      if (Object.hasOwn(NOT_ABOUT_THE_READER, line.id) || Object.hasOwn(PENDING_OWNER, line.id)) continue
      bad.push(`${name}: ${line.id}: ${line.t}`)
    }
  }
  assert.deepEqual(bad, [], `fala que entrega o genero do leitor:\n${bad.join('\n')}`)
})

test('as listas conferidas so guardam achados que ainda existem', () => {
  const found = new Set(Object.values(BANKS).flatMap((bank) => hitsOf(bank).map((l) => l.id)))
  for (const id of [...Object.keys(NOT_ABOUT_THE_READER), ...Object.keys(PENDING_OWNER)]) {
    assert.ok(found.has(id), `${id} ja nao e achado: tire da lista`)
  }
  assert.deepEqual(Object.keys(PENDING_OWNER), ['push-meta-004'])
})

test('o achado pendente do dono continua sendo marcado x no acervo (a decisao e do dono, nao da guarda)', () => {
  const line = linesOf(OINC_PUSH_LINES['push-meta']).find((l) => l.id === 'push-meta-004')
  assert.ok(line, 'a fala sumiu: tire da lista de pendentes')
})
