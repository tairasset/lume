/** Голоса, которыми Lume читает сама. */
export type Engine = 'kokoro' | 'gemini' | 'eleven';
export interface Voice { id: string; engine: Engine; name: string; label: string; female: boolean }
export const VOICES: Voice[] = [
  { id: 'kokoro-heart', engine: 'kokoro', name: 'af_heart', label: 'Женский', female: true },
  { id: 'kokoro-michael', engine: 'kokoro', name: 'am_michael', label: 'Мужской', female: false },
  { id: 'gemini-sulafat', engine: 'gemini', name: 'Sulafat', label: 'Женский, тёплый', female: true },
  { id: 'gemini-charon', engine: 'gemini', name: 'Charon', label: 'Мужской, спокойный', female: false },
];
export const voiceOf = (id: string | undefined): Voice | undefined => VOICES.find((v) => v.id === id)
  ?? (id?.startsWith('eleven-') ? { id, engine: 'eleven', name: id.slice(7), label: 'ElevenLabs', female: false } : undefined);

/** Сервис просит подождать: до какого времени и почему. */
export class VoiceLimit extends Error { constructor(message: string, readonly until: number, readonly daily: boolean) { super(message); } }
export class VoiceError extends Error {}
