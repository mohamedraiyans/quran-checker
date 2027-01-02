// Reciter audio sources. Each reciter has one MP3 per verse, named
// {surah:03}{ayah:03}.mp3 under its folder on everyayah.com.
// Verified: Sudais 001001–114006 and Alafasy 112001 return 200.
// Audio is streamed or cached on the device, never stored in this repo.

export const RECITERS = {
  sudais: {
    id: 'sudais',
    name: 'Abdurrahman As-Sudais',
    folder: 'Abdurrahmaan_As-Sudais_192kbps',
    baseUrl: 'https://everyayah.com/data/',
  },
  alafasy: {
    id: 'alafasy',
    name: 'Mishary Rashid Alafasy',
    folder: 'Alafasy_128kbps',
    baseUrl: 'https://everyayah.com/data/',
  },
};

export const DEFAULT_RECITER = 'alafasy';

export function verseAudioUrl(reciterId, surah, ayah) {
  const reciter = RECITERS[reciterId];
  if (!reciter) throw new Error(`Unknown reciter: ${reciterId}`);
  if (!Number.isInteger(surah) || surah < 1 || surah > 114) throw new Error(`Bad surah: ${surah}`);
  if (!Number.isInteger(ayah) || ayah < 1) throw new Error(`Bad ayah: ${ayah}`);
  const file = `${String(surah).padStart(3, '0')}${String(ayah).padStart(3, '0')}.mp3`;
  return `${reciter.baseUrl}${reciter.folder}/${file}`;
}
