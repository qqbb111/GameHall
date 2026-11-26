import { ROOM_VOICE_MAX_DURATION_MS } from '@gamehall/protocol';

export function parseVoiceType(header: string | undefined) {
  const mime = header?.trim().toLowerCase();
  if (/^audio\/webm(?:\s*;\s*codecs\s*=\s*(?:opus|"opus"))?$/.test(mime ?? '')) return 'audio/webm';
  if (/^audio\/ogg(?:\s*;\s*codecs\s*=\s*(?:opus|"opus"))?$/.test(mime ?? '')) return 'audio/ogg';
  if (/^audio\/mp4(?:\s*;\s*codecs\s*=\s*(?:mp4a\.40\.2|"mp4a\.40\.2"))?$/.test(mime ?? '')) return 'audio/mp4';
  return null;
}

export type VoiceType = NonNullable<ReturnType<typeof parseVoiceType>>;
export type StoredVoice = { data: Uint8Array; mimeType: VoiceType; durationMs: number };

export function parseVoiceDuration(header: string | undefined) {
  if (!header || !/^[1-9]\d{0,4}$/.test(header)) return null;
  const value = Number(header);
  return value <= ROOM_VOICE_MAX_DURATION_MS ? value : null;
}

export function hasAudioSignature(data: Buffer, mimeType: VoiceType) {
  if (data.length < 16) return false;
  if (mimeType === 'audio/webm') {
    return data.readUInt32BE(0) === 0x1a45dfa3 && data.subarray(4, 64).includes('webm');
  }
  if (mimeType === 'audio/ogg') {
    const headerSize = 27 + (data[26] ?? 0);
    return data.toString('ascii', 0, 4) === 'OggS' && data[4] === 0 && data[5] === 2 &&
      data.toString('ascii', headerSize, headerSize + 8) === 'OpusHead';
  }
  return data.toString('ascii', 4, 8) === 'ftyp' && data.readUInt32BE(0) >= 16 && data.readUInt32BE(0) <= data.length;
}
