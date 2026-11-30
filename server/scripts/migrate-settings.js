import { isDeepStrictEqual } from 'node:util'
import { pathToFileURL } from 'node:url'
import { initAdmin } from './lib/admin.js'
import { assertRecentBackup } from './lib/backup-guard.js'

// Copia settings/main para settings/{hid} (MULTI-01), so do casal legado. Duas etapas, como o
// create-users: simulacao por padrao e escrita so com --apply, que exige copia de seguranca recente.
// Regras: nunca altera nem apaga settings/main; nunca sobrescreve o destino (create); so copia quando
// o dono do main e o proprio hid; repetir nao escreve nada. O relatorio traz so contagens e a presenca
// dos campos conferidos, nunca valores. Fora da fase: qualquer outro projeto (D-11).

const HID_RE = /^[A-Za-z0-9_-]{8,64}$/
const ALREADY_EXISTS = 6

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

function isAlreadyExists(err) {
  return err?.code === ALREADY_EXISTS || err?.code === 'already-exists' || /ALREADY_EXISTS/.test(String(err?.message ?? ''))
}

/** Presenca dos campos que importam, sem valores. */
function fieldsOf(data) {
  const defs = Array.isArray(data?.categoryDefs) ? data.categoryDefs.length : 0
  const cats = Array.isArray(data?.categories) ? data.categories.length : 0
  return { categoryDefs: defs, categories: cats, personConfig: isObject(data?.personConfig) }
}

/**
 * @param {{ db: any, hid: string, apply?: boolean, backupPath?: string, now?: Date, log?: (line: string) => void }} args
 * @returns {Promise<{ dryRun: boolean, action: string, wrote: number, fields: ReturnType<typeof fieldsOf> | null }>}
 */
export async function migrateSettings({ db, hid, apply = false, backupPath, now = new Date(), log = () => {} }) {
  if (typeof hid !== 'string' || !HID_RE.test(hid)) {
    throw new Error('hid invalido: use letras, numeros, hifen ou sublinhado, de 8 a 64 caracteres')
  }
  // A copia de seguranca vem antes de qualquer leitura de dados quando ha escrita.
  if (apply) assertRecentBackup(backupPath, { now, required: ['settings'] })

  const mainRef = db.collection('settings').doc('main')
  const ownRef = db.collection('settings').doc(hid)
  const profileSnap = await db.collection('households').doc(hid).get()
  if (profileSnap.exists) {
    throw new Error('Grupo com perfil (households) recusado: grupo novo nao tem settings/main para migrar')
  }

  const [mainSnap, ownSnap] = await Promise.all([mainRef.get(), ownRef.get()])
  const main = mainSnap.exists ? mainSnap.data() : null
  const own = ownSnap.exists ? ownSnap.data() : null
  const prefix = apply ? '' : '[simulacao] '
  const done = (action, wrote = 0, fields = null) => {
    log(`${prefix}settings/${hid}: acao=${action}`)
    if (fields) log(`${prefix}campos: categoryDefs=${fields.categoryDefs} categories=${fields.categories} personConfig=${fields.personConfig ? 'sim' : 'nao'}`)
    return { dryRun: !apply, action, wrote, fields }
  }

  if (main === null) return done('sem-main')
  if (main.ownerId !== hid) return done(main.ownerId === undefined ? 'main-sem-dono' : 'main-de-outro-dono')

  const fields = fieldsOf(main)
  if (own !== null) return done(isDeepStrictEqual(own, main) ? 'sem-mudanca' : 'conflito', 0, fields)

  if (!apply) return done('copiar', 0, fields)
  try {
    // create nunca sobrescreve: se alguem criou o destino no meio do caminho, vira conflito.
    await ownRef.create(main)
  } catch (err) {
    if (isAlreadyExists(err)) return done('conflito', 0, fields)
    throw err
  }
  return done('copiado', 1, fields)
}

function parseArgs(argv) {
  const args = { apply: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--apply') args.apply = true
    else if (a === '--hid') args.hid = argv[++i]
    else if (a === '--backup') args.backup = argv[++i]
  }
  return args
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.hid) {
    console.error('Uso: node server/scripts/migrate-settings.js --hid <id-do-casal> [--apply --backup <arquivo>]')
    console.error('Sem --apply e so uma simulacao. --apply exige copia recente de export-firestore.js (--backup).')
    process.exit(1)
  }
  const { db } = initAdmin()
  const res = await migrateSettings({ db, hid: args.hid, apply: args.apply, backupPath: args.backup, log: console.log })
  if (res.dryRun) console.log('Simulacao: nada foi escrito. Use --apply com --backup para copiar.')
  if (res.action === 'conflito') console.log('Conflito: o destino ja existe e e diferente do main. Nada foi alterado; confira com o dono.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[script] ${err?.message ?? err}`)
    process.exit(1)
  })
}
