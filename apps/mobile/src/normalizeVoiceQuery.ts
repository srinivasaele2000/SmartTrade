export function normalizeVoiceQuery(transcript: string) {
  return transcript.trim()
    .replace(/\s+/g, ' ')
    .replace(/\b(?:dash|hyphen)\b/gi, '-')
    .replace(/\s*-\s*/g, '-')
    .replace(/\b[a-z0-9](?: [a-z0-9]\b)+/gi, code => code.replace(/ /g, ''));
}
