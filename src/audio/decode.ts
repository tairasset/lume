import { RATE } from './fbank';

/**
 * Длинные записи нельзя раскодировать целиком: десять часов звука заняли бы гигабайты.
 * Поэтому файл режется по границам кадров, и каждый кусок раскодирует сам браузер.
 */
export interface Slice { start: number; seconds: number; read: () => Promise<Uint8Array<ArrayBuffer>> }
export interface Sound { seconds: number; slices: Slice[] }
export class SoundError extends Error {}

const SLICE = 120;
const bytes = async (f: Blob, from: number, to: number) => new Uint8Array(await f.slice(from, to).arrayBuffer());

const MP3_RATES = [44100, 48000, 32000];
const V1L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const V2L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

function mp3Frame(d: Uint8Array, i: number): { size: number; seconds: number } | undefined {
  if (d[i] !== 0xff || (d[i + 1]! & 0xe0) !== 0xe0) return undefined;
  const version = (d[i + 1]! >> 3) & 3; // 3 — MPEG1, 2 — MPEG2, 0 — MPEG2.5
  if (version === 1 || ((d[i + 1]! >> 1) & 3) !== 1) return undefined;
  const kbps = (version === 3 ? V1L3 : V2L3)[d[i + 2]! >> 4];
  const base = MP3_RATES[(d[i + 2]! >> 2) & 3];
  if (!kbps || !base) return undefined;
  const rate = version === 3 ? base : version === 2 ? base / 2 : base / 4;
  const samples = version === 3 ? 1152 : 576;
  return { size: Math.floor((samples * kbps * 125) / rate) + ((d[i + 2]! >> 1) & 1), seconds: samples / rate };
}

async function mp3(file: Blob): Promise<Sound> {
  const head = await bytes(file, 0, 10);
  let at = head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33 ? 10 + ((head[6]! << 21) | (head[7]! << 14) | (head[8]! << 7) | head[9]!) : 0;
  const slices: Slice[] = [];
  const PIECE = 4 << 20;
  let time = 0, from = -1, began = 0;
  const close = (to: number) => {
    const [a, b] = [from, to];
    if (a >= 0 && b > a) slices.push({ start: began, seconds: time - began, read: () => bytes(file, a, b) });
  };
  while (at < file.size) {
    const d = await bytes(file, at, at + PIECE);
    let i = 0;
    while (i + 4 <= d.length) {
      const f = mp3Frame(d, i);
      if (!f) { i++; continue; }
      if (i + f.size + 4 > d.length && at + d.length < file.size) break;
      // Одиночное совпадение в мусоре не считается кадром.
      if (at + i + f.size + 4 <= file.size && !mp3Frame(d, i + f.size) && from < 0) { i++; continue; }
      if (from < 0) from = at + i;
      time += f.seconds;
      i += f.size;
      if (time - began >= SLICE) { close(at + i); from = at + i; began = time; }
    }
    at += Math.max(i, 1);
    if (d.length < 4) break;
  }
  close(file.size);
  return { seconds: time, slices };
}

interface Box { type: string; from: number; to: number }
function boxes(d: DataView, from: number, to: number): Box[] {
  const out: Box[] = [];
  while (from + 8 <= to) {
    let size = d.getUint32(from);
    const type = String.fromCharCode(d.getUint8(from + 4), d.getUint8(from + 5), d.getUint8(from + 6), d.getUint8(from + 7));
    let head = 8;
    if (size === 1) { size = Number(d.getBigUint64(from + 8)); head = 16; }
    if (size < head) break;
    out.push({ type, from: from + head, to: Math.min(to, from + size) });
    from += size;
  }
  return out;
}

/** Настройки AAC лежат в esds: идём по вложенным описателям до DecoderSpecificInfo. */
function aacConfig(d: DataView, from: number, to: number): { type: number; rate: number; channels: number } | undefined {
  let i = from + 4;
  while (i < to) {
    const tag = d.getUint8(i++);
    let size = 0, b: number;
    do { b = d.getUint8(i++); size = (size << 7) | (b & 127); } while (b & 128);
    if (tag === 3) i += 3;
    else if (tag === 4) i += 13;
    else if (tag === 5) {
      const v = d.getUint16(i);
      const type = v >> 11;
      return { type: type === 5 || type === 29 ? 2 : type, rate: (v >> 7) & 15, channels: (v >> 3) & 15 };
    } else i += size;
  }
  return undefined;
}

async function mp4(file: Blob): Promise<Sound> {
  let at = 0, moov: Box | undefined;
  while (at + 8 <= file.size) {
    const h = new DataView((await bytes(file, at, at + 16)).buffer);
    let size = h.getUint32(0);
    const type = String.fromCharCode(h.getUint8(4), h.getUint8(5), h.getUint8(6), h.getUint8(7));
    if (size === 1) size = Number(h.getBigUint64(8));
    if (size === 0) size = file.size - at;
    if (type === 'moov') { moov = { type, from: at + 8, to: at + size }; break; }
    if (size < 8) break;
    at += size;
  }
  if (!moov) throw new SoundError('Не получилось прочитать этот файл M4B.');
  const d = new DataView((await bytes(file, moov.from, moov.to)).buffer);
  const pick = (parent: Box, type: string) => boxes(d, parent.from, parent.to).find((b) => b.type === type);
  for (const trak of boxes(d, 0, d.byteLength).filter((b) => b.type === 'trak')) {
    const mdia = pick(trak, 'mdia');
    const hdlr = mdia && pick(mdia, 'hdlr');
    if (!mdia || !hdlr || d.getUint32(hdlr.from + 8) !== 0x736f756e) continue; // 'soun'
    const mdhd = pick(mdia, 'mdhd')!;
    const scale = d.getUint32(mdhd.from + (d.getUint8(mdhd.from) ? 20 : 12));
    const stbl = pick(pick(mdia, 'minf')!, 'stbl')!;
    const entry = boxes(d, pick(stbl, 'stsd')!.from + 8, pick(stbl, 'stsd')!.to)[0]!;
    if (entry.type === 'enca' || entry.type === 'drms') throw new SoundError('Этот файл защищён магазином, открыть его нельзя. Нужна запись без защиты.');
    const esds = boxes(d, entry.from + 28, entry.to).find((b) => b.type === 'esds');
    const conf = esds && aacConfig(d, esds.from, esds.to);
    if (!conf) throw new SoundError('В этом файле звук в формате, который Lume пока не понимает. Подойдут MP3 и M4B с AAC.');

    const stsz = pick(stbl, 'stsz')!.from, stsc = pick(stbl, 'stsc')!.from, stts = pick(stbl, 'stts')!.from;
    const co = pick(stbl, 'stco') ?? pick(stbl, 'co64')!;
    const fixed = d.getUint32(stsz + 4), count = d.getUint32(stsz + 8);
    const sizeOf = (i: number) => fixed || d.getUint32(stsz + 12 + i * 4);
    const chunks = d.getUint32(co.from + 4);
    const offsetOf = (i: number) => (co.type === 'stco' ? d.getUint32(co.from + 8 + i * 4) : Number(d.getBigUint64(co.from + 8 + i * 8)));
    const runs = d.getUint32(stsc + 4);
    const offsets = new Float64Array(count);
    for (let c = 0, r = 0, s = 0; c < chunks && s < count; c++) {
      if (r + 1 < runs && d.getUint32(stsc + 8 + (r + 1) * 12) <= c + 1) r++;
      let pos = offsetOf(c);
      for (let k = d.getUint32(stsc + 12 + r * 12); k > 0 && s < count; k--) { offsets[s] = pos; pos += sizeOf(s++); }
    }
    const times = new Float64Array(count + 1);
    for (let r = 0, s = 0, n = d.getUint32(stts + 4); r < n; r++) {
      const step = d.getUint32(stts + 12 + r * 8) / scale;
      for (let k = d.getUint32(stts + 8 + r * 8); k > 0 && s < count; k--, s++) times[s + 1] = times[s]! + step;
    }
    const adts = (size: number) => {
      const n = size + 7;
      return [0xff, 0xf1, ((conf.type - 1) << 6) | (conf.rate << 2) | (conf.channels >> 2), ((conf.channels & 3) << 6) | (n >> 11), (n >> 3) & 255, ((n & 7) << 5) | 31, 0xfc];
    };
    const slices: Slice[] = [];
    for (let a = 0; a < count;) {
      let b = a;
      while (b < count && times[b]! - times[a]! < SLICE) b++;
      const [x, y] = [a, b];
      slices.push({
        start: times[x]!, seconds: times[y]! - times[x]!,
        read: async () => {
          const low = offsets.subarray(x, y).reduce((m, v) => Math.min(m, v), Infinity);
          let high = 0, total = 0;
          for (let i = x; i < y; i++) { high = Math.max(high, offsets[i]! + sizeOf(i)); total += sizeOf(i) + 7; }
          const raw = await bytes(file, low, high);
          const out = new Uint8Array(total);
          let o = 0;
          for (let i = x; i < y; i++) {
            out.set(adts(sizeOf(i)), o);
            out.set(raw.subarray(offsets[i]! - low, offsets[i]! - low + sizeOf(i)), o + 7);
            o += sizeOf(i) + 7;
          }
          return out;
        },
      });
      a = b;
    }
    return { seconds: times[count]!, slices };
  }
  throw new SoundError('В этом файле нет звука.');
}

export async function openSound(file: Blob): Promise<Sound> {
  const h = await bytes(file, 0, 12);
  const tag = String.fromCharCode(...h.subarray(4, 8));
  const sound = tag === 'ftyp' ? await mp4(file) : await mp3(file);
  if (sound.seconds < 1) throw new SoundError('Не получилось прочитать запись. Подойдут файлы MP3, M4B и M4A.');
  return sound;
}

/** Кусок записи одним каналом 16 кГц. */
export async function decodeSlice(s: Slice): Promise<Float32Array> {
  const data = await s.read();
  const ctx = new OfflineAudioContext(1, 1, RATE);
  const sound = await ctx.decodeAudioData(data.buffer);
  const mono = new Float32Array(sound.length);
  for (let c = 0; c < sound.numberOfChannels; c++) {
    const ch = sound.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] = mono[i]! + ch[i]! / sound.numberOfChannels;
  }
  return mono;
}
