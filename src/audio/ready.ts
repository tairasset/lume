import { db, type Track } from '../core/db';
import { loadPack } from '../core/pack';
import { openSound } from './decode';
import { fileHash } from './sync';

/** Готовые записи живых дикторов LibriVox (общественное достояние) к книгам комплекта. */
export interface Ready { item: string; reader: string; seconds: number; mb: number; files: string[] }
const READY: Record<string, Ready> = {
  money: { item: 'art_of_money_getting_librivox', reader: 'Jill Preston', seconds: 5925, mb: 45, files: ["artofmoneygetting_00_barnum", "artofmoneygetting_01_barnum", "artofmoneygetting_02_barnum", "artofmoneygetting_03_barnum", "artofmoneygetting_04_barnum", "artofmoneygetting_05_barnum", "artofmoneygetting_06_barnum", "artofmoneygetting_07_barnum", "artofmoneygetting_08_barnum", "artofmoneygetting_09_barnum", "artofmoneygetting_10_barnum", "artofmoneygetting_11_barnum", "artofmoneygetting_12_barnum", "artofmoneygetting_13_barnum", "artofmoneygetting_14_barnum", "artofmoneygetting_15_barnum", "artofmoneygetting_16_barnum", "artofmoneygetting_17_barnum", "artofmoneygetting_18_barnum", "artofmoneygetting_19_barnum", "artofmoneygetting_20_barnum"] },
  franklin: { item: 'franklin_autobio_gg_librivox', reader: 'Gary Gilberd', seconds: 27039, mb: 206, files: ["franklin_00_pine", "franklin_01_pine", "franklin_02_pine", "franklin_03_pine", "franklin_04_pine", "franklin_05_pine", "franklin_06_pine", "franklin_07_pine", "franklin_08_pine", "franklin_09_pine", "franklin_10_pine", "franklin_11_pine", "franklin_12_pine", "franklin_13_pine", "franklin_14_pine", "franklin_15_pine", "franklin_16_pine", "franklin_17_pine", "franklin_18_pine", "franklin_19_pine", "franklin_20_pine"] },
  war: { item: 'art_of_war_librivox', reader: 'Moira Fogarty', seconds: 4334, mb: 33, files: ["art_of_war_01-02_sun_tzu", "art_of_war_03-04_sun_tzu", "art_of_war_05-06_sun_tzu", "art_of_war_07-08_sun_tzu", "art_of_war_09-10_sun_tzu", "art_of_war_11_sun_tzu", "art_of_war_12-13_sun_tzu"] },
  walden: { item: 'walden_librivox', reader: 'Gord Mackenzie', seconds: 51472, mb: 393, files: ["walden_c01_p01", "walden_c01_p02", "walden_c01_p03", "walden_c01_p04", "walden_c01_p05", "walden_c02_p01", "walden_c02_p02", "walden_c03", "walden_c04", "walden_c05", "walden_c06", "walden_c07", "walden_c08", "walden_c09", "walden_c10", "walden_c11", "walden_c12", "walden_c13", "walden_c14", "walden_c15", "walden_c16", "walden_c17", "walden_c18"] },
  sherlock: { item: 'adventures_sherlock_holmes_rg_librivox', reader: 'Ruth Golding', seconds: 48567, mb: 371, files: ["adventuresholmes_01_doyle", "adventuresholmes_02_doyle", "adventuresholmes_03_doyle", "adventuresholmes_04_doyle", "adventuresholmes_05_doyle", "adventuresholmes_06_doyle", "adventuresholmes_07_doyle", "adventuresholmes_08_doyle", "adventuresholmes_09_doyle", "adventuresholmes_10_doyle", "adventuresholmes_11_doyle", "adventuresholmes_12_doyle", "adventuresholmes_13_doyle", "adventuresholmes_14_doyle", "adventuresholmes_15_doyle", "adventuresholmes_16_doyle", "adventuresholmes_17_doyle", "adventuresholmes_18_doyle", "adventuresholmes_19_doyle", "adventuresholmes_20_doyle", "adventuresholmes_21_doyle", "adventuresholmes_22_doyle", "adventuresholmes_23_doyle", "adventuresholmes_24_doyle"] },
};
/** Имя файла книги комплекта остаётся в её карточке: по нему и находим запись. */
export const readyFor = (fileName: string): Ready | undefined => READY[fileName.replace(/\.epub$/, '')];

/** Качает запись с archive.org по главам. Для Барнума разметка уже сделана и лежит рядом с приложением. */
export async function fetchReady(bookId: string, fileName: string, r: Ready, onPart: (n: number) => void): Promise<void> {
  const tracks: Track[] = [];
  let next = 0;
  await Promise.all([0, 1, 2].map(async () => {
    while (next < r.files.length) {
      const index = next++;
      const name = `${r.files[index]}_64kb.mp3`;
      const res = await fetch(`https://archive.org/download/${r.item}/${name}`);
      if (!res.ok) throw new Error(`archive.org ${res.status}`);
      const file = new Blob([await res.arrayBuffer()], { type: 'audio/mpeg' });
      tracks.push({ bookId, index, name, file, seconds: (await openSound(file)).seconds, hash: await fileHash(file) });
      onPart(tracks.length);
    }
  }));
  if (fileName === 'money.epub') {
    const pack = await loadPack({ name: 'sync-money', parts: 1 }).catch(() => undefined);
    for (const [hash, data] of pack ?? []) await db.syncs.put({ bookId, hash, data: data.slice().buffer, until: Infinity });
  }
  await db.tracks.bulkPut(tracks);
}
