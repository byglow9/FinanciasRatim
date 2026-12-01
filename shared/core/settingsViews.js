// @ts-check
// Sub-telas de Configuracoes: a ordem e os grupos do indice, o titulo de cada uma e a leitura da
// ancora da URL. A URL e texto externo (link antigo, aviso por push): so uma chave propria da tabela
// de titulos vira sub-tela, e nada aqui monta seletor com o que veio nela. Sem imports, sem DOM.

/**
 * @typedef {'ciclo' | 'categorias' | 'contas' | 'bancos' | 'vintem' | 'aparencia' | 'notificacoes' | 'convites' | 'aplicativo'} SettingsViewId
 * @typedef {object} SettingsGroup
 * @property {string} id
 * @property {string | null} title Titulo do bloco no indice (`null` = bloco sem titulo).
 * @property {readonly SettingsViewId[]} views
 */

/**
 * @param {string} id
 * @param {string | null} title
 * @param {SettingsViewId[]} views
 * @returns {Readonly<SettingsGroup>}
 */
const group = (id, title, views) => Object.freeze({ id, title, views: Object.freeze(views) })

/** Blocos do indice, na ordem da tela. */
export const SETTINGS_GROUPS = Object.freeze([
  group('dinheiro', 'Dinheiro', ['ciclo', 'categorias', 'contas', 'bancos']),
  group('jeito', 'Do seu jeito', ['vintem', 'aparencia', 'notificacoes']),
  group('pessoas', 'Pessoas', ['convites']),
  group('app', null, ['aplicativo']),
])

/** Titulo de cada sub-tela; as chaves sao as unicas ancoras aceitas. */
export const SETTINGS_TITLES = Object.freeze(
  /** @type {Record<SettingsViewId, string>} */ ({
    ciclo: 'Salário e ciclo',
    categorias: 'Categorias e limites',
    contas: 'Cartões',
    bancos: 'Bancos',
    vintem: 'OINC',
    aparencia: 'Aparência',
    notificacoes: 'Avisos',
    convites: 'Convites',
    aplicativo: 'Instalar o app',
  }),
)

/**
 * Sub-tela pedida pela ancora da URL, ou `null` (indice). `#conta` e linha do proprio indice.
 * @param {unknown} hash
 * @returns {SettingsViewId | null}
 */
export function settingsViewOf(hash) {
  if (typeof hash !== 'string' || !hash.startsWith('#')) return null
  const id = hash.slice(1)
  return Object.hasOwn(SETTINGS_TITLES, id) ? /** @type {SettingsViewId} */ (id) : null
}
