// The meaning of each verse, fetched from QuranEnc.com when asked for, so it is
// always their latest version. Their conditions: show the text exactly as
// published, with the translation name, version number and source.

const API = 'https://quranenc.com/api/v1';
// The translation used for each language of i18n.js.
export const TRANSLATIONS = { en: 'english_rwwad', ta: 'tamil_omar', si: 'sinhalese_mahir' };

const surahs = new Map(); // "language:surah" -> [{ translation, footnotes }], verse 1 first
const credits = new Map(); // language -> name, version and source

async function get(path) {
  const res = await fetch(`${API}/${path}`);
  if (!res.ok) throw new Error(`QuranEnc answered ${res.status}`);
  return res.json();
}

// What is already loaded for a surah, or null.
export const meaningOf = (language, surah) => (credits.has(language) && surahs.get(`${language}:${surah}`)) || null;
export const meaningCredit = (language) => credits.get(language);

export async function loadMeaning(language, surah) {
  const key = TRANSLATIONS[language];
  if (!credits.has(language)) {
    const { translations } = await get(`translations/list/${language}`);
    const t = translations.find((x) => x.key === key);
    if (!t) throw new Error('the translation is no longer listed');
    credits.set(language, `${t.title}, version ${t.version}. Source: QuranEnc.com`);
  }
  const id = `${language}:${surah}`;
  if (!surahs.has(id)) surahs.set(id, (await get(`translation/sura/${key}/${surah}`)).result);
}
