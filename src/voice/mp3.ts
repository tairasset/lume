const RATE = 24000;
/** Сжимает речь в MP3, 64 кбит/с: час занимает около 29 МБ вместо 170. Работает кусками, чтобы страница не замирала. */
export async function toMp3(pcm: Float32Array): Promise<Blob> {
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const enc = new Mp3Encoder(1, RATE, 64);
  const out: Uint8Array<ArrayBuffer>[] = [];
  const STEP = 1152 * 20;
  let breath = performance.now();
  for (let i = 0; i < pcm.length; i += STEP) {
    const part = pcm.subarray(i, i + STEP);
    const s = new Int16Array(part.length);
    for (let k = 0; k < part.length; k++) s[k] = Math.max(-1, Math.min(1, part[k]!)) * 32767;
    const d = enc.encodeBuffer(s);
    if (d.length) out.push(Uint8Array.from(d));
    if (performance.now() - breath > 12) { await new Promise((r) => setTimeout(r)); breath = performance.now(); }
  }
  const end = enc.flush();
  if (end.length) out.push(Uint8Array.from(end));
  return new Blob(out, { type: 'audio/mpeg' });
}
