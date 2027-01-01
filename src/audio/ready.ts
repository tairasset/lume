import { db, type Track } from '../core/db';
import { loadPack } from '../core/pack';

const pack = (fileName: string) => loadPack({ name: `voice-${fileName.replace(/\.epub$/, '')}`, parts: 1 });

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
const SOON = new Set(['walden', 'sherlock']);
export const readyFor = (fileName: string): Ready | undefined => { const n = fileName.replace(/\.epub$/, ''); return SOON.has(n) ? undefined : READY[n]; };

const read = (data: Uint8Array | undefined) => JSON.parse(new TextDecoder().decode(data)) as number[];

/** Подключает запись, которая звучит из сети. Разметка к ней сделана заранее (tools/build-voices.mjs), поэтому слушать можно сразу. */
export async function streamReady(bookId: string, fileName: string, r: Ready): Promise<void> {
  const parts = await pack(fileName);
  const seconds = read(parts.get('seconds'));
  const tracks = r.files.map((f, index): Track => {
    const name = `${f}_64kb.mp3`;
    return { bookId, index, name, url: `https://archive.org/download/${r.item}/${name}`, seconds: seconds[index]!, hash: `ready:${r.item}/${index}` };
  });
  await db.transaction('rw', db.tracks, db.syncs, db.listening, async () => {
    await db.tracks.where('bookId').equals(bookId).delete();
    await db.listening.delete(bookId);
    await db.syncs.bulkPut(tracks.map((t) => ({ bookId, hash: t.hash, data: parts.get(String(t.index))!.slice().buffer, until: Infinity })));
    await db.tracks.bulkPut(tracks);
  });
}

/** Скачивание для прослушивания без сети идёт, даже если панель закрыли, и продолжается с недостающих частей. */
export interface Download { bookId: string; done: number; total: number; error?: string }
let now: Download | undefined;
let stop = false;
const watchers = new Set<() => void>();
const tell = (d?: Download) => { now = d; watchers.forEach((w) => w()); };
export const watchDownload = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w); }; };
export const currentDownload = () => now;
export const stopDownload = () => { stop = true; };

export async function downloadReady(bookId: string): Promise<void> {
  if (now && !now.error) return;
  stop = false;
  const all = await db.tracks.where('bookId').equals(bookId).sortBy('index');
  const todo = all.filter((t) => t.url && !t.file);
  let done = all.length - todo.length;
  tell({ bookId, done, total: all.length });
  void navigator.storage?.persist?.();
  try {
    await Promise.all([0, 1].map(async () => {
      for (let t = todo.shift(); t && !stop; t = todo.shift()) {
        const res = await fetch(t.url!);
        if (!res.ok) throw new Error(`archive.org ${res.status}`);
        const file = new Blob([await res.arrayBuffer()], { type: 'audio/mpeg' });
        // Запись могли убрать, пока файл качался.
        if (!(await db.tracks.where('[bookId+index]').equals([bookId, t.index]).modify({ file }))) { stop = true; break; }
        if (!stop) tell({ bookId, done: ++done, total: all.length });
      }
    }));
    tell(undefined);
  } catch (e) {
    console.error(e);
    stop = true;
    tell({ bookId, done, total: all.length, error: /quota/i.test(String(e)) ? 'На устройстве не хватает места.' : 'Скачивание прервалось. Проверьте интернет и продолжите: готовые части сохранены.' });
  }
}

/** Убирает скачанные файлы, запись снова звучит из сети. */
export const forgetFiles = (bookId: string) => db.tracks.where('bookId').equals(bookId).modify((t) => { if (t.url) delete t.file; });
