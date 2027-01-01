/** Filter the known subtitle credit only from speech results, preserving ordinary draft input. */
export function cleanVoiceTranscript(text: string): string {
  return text.replace(/[（(]\s*字幕\s*[:：]\s*J\s*Chong\s*[）)]/gi, "").trim();
}
