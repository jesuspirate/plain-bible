// Which well-known Bibles the app doesn't have (still under copyright, like
// the NIV or ESV) someone looked for by name in a Bible list on this device
// since the last daily hello (see hello.ts). Only from this fixed list of
// names, never anything else that was typed. Told with the hello, then
// started again. It shows whether people miss them (Jet 12-18).

const KEY = 'plain-bible:looked'

// Short id → the names people type for it (lower case, spaces and dots ignored).
export const PAID: Record<string, string[]> = {
  niv: ['niv', 'niv2011', 'niv84', 'newinternationalversion'],
  esv: ['esv', 'englishstandardversion'],
  nlt: ['nlt', 'newlivingtranslation'],
  nkjv: ['nkjv', 'newkingjamesversion', 'newkingjames'],
  csb: ['csb', 'hcsb', 'christianstandardbible'],
  nasb: ['nasb', 'nasb95', 'nasb2020', 'newamericanstandardbible'],
  nrsv: ['nrsv', 'nrsvue', 'newrevisedstandardversion'],
  rsv: ['rsv', 'revisedstandardversion'],
  amp: ['amp', 'amplified', 'amplifiedbible'],
  msg: ['msg', 'message', 'themessage'],
  cev: ['cev'],
  gnt: ['gnt', 'gnb', 'goodnews', 'goodnewsbible', 'goodnewstranslation'],
  nirv: ['nirv'],
  net: ['net', 'netbible'],
  tpt: ['tpt', 'thepassiontranslation', 'passiontranslation'],
  nabre: ['nabre', 'nab', 'newamericanbible'],
  mev: ['mev'],
  ncv: ['ncv'],
  s21: ['s21', 'segond21'],
  nbs: ['nbs', 'nouvellebiblesegond'],
  colombe: ['colombe', 'segondcolombe'],
  semeur: ['bds', 'semeur', 'biblesemeur', 'labibledusemeur'],
  pdv: ['pdv', 'paroledevie'],
  tob: ['tob'],
  jerusalem: ['bj', 'jerusalem', 'bibledejerusalem'],
  rvr1960: ['rvr1960', 'rvr60', 'reinavalera1960'],
  nvi: ['nvi', 'nuevaversioninternacional'],
  ntv: ['ntv', 'nuevatraduccionviviente'],
  lbla: ['lbla'],
  dhh: ['dhh', 'dioshablahoy'],
}
const byName = new Map(Object.entries(PAID).flatMap(([id, names]) => names.map(n => [n, id])))
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s.\-_']/g, '')

/** The id of the paid Bible this text names, if it names one whole. */
export function paidName(typed: string): string | undefined {
  const g = norm(typed)
  return g ? byName.get(g) ?? byName.get(g.replace(/^the/, '')) : undefined
}

export function lookedSince(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]') as unknown
    return Array.isArray(list) ? [...new Set(list.filter((x): x is string => typeof x === 'string' && x in PAID))].slice(0, 12) : []
  } catch { return [] }
}
const save = (list: string[]) => { try { localStorage.setItem(KEY, JSON.stringify(list)) } catch { /* private mode */ } }

/** A Bible list's filter settled on this text: note it if it names a paid Bible. */
export function lookedFor(typed: string) {
  const id = paidName(typed)
  if (!id) return
  const list = lookedSince()
  if (!list.includes(id)) save([...list, id])
}

/** Told: take off what was sent, keeping what came after. */
export function unlooked(sent: string[]) {
  save(lookedSince().filter(x => !sent.includes(x)))
}
