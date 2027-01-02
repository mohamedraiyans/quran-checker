// The English meaning of each verse, fetched from QuranEnc.com when asked for,
// so it is always their latest version. Their conditions: show the text exactly
// as published, with the translation name, version number and source.

const API = 'https://quranenc.com/api/v1';
const KEY = 'english_rwwad';

const surahs = new Map(); // number -> [{ translation, footnotes }], verse 1 first
let credit = null;

async function get(path) {
  const res = await fetch(`${API}/${path}`);
  if (!res.ok) throw new Error(`QuranEnc answered ${res.status}`);
  return res.json();
}

// What is already loaded for a surah, or null.
export const meaningOf = (surah) => (credit && surahs.get(surah)) || null;
export const meaningCredit = () => credit;

export async function loadMeaning(surah) {
  if (!credit) {
    const { translations } = await get('translations/list/en');
    const t = translations.find((x) => x.key === KEY);
    if (!t) throw new Error('the translation is no longer listed');
    credit = `${t.title}, version ${t.version}. Source: QuranEnc.com`;
  }
  if (!surahs.has(surah)) surahs.set(surah, (await get(`translation/sura/${KEY}/${surah}`)).result);
}
