export const cudaCompletionMarker = (id: string) => `PIDESK_CUDA_DONE:${id}`;

/** sherpa 2.0.4 logs and silently uses CPU when CUDA initialization fails. Fail this option explicitly.
 * A synchronous stderr marker orders initialization/decode logs before accepting each IPC result.
 * Small CPU shape operations inside a functioning CUDA session remain valid. No native logs reach the UI. */
export class CudaLogGuard {
  private tail = "";
  private completed = "";
  failed = false;

  push(chunk: string): void {
    const text = this.tail + chunk;
    if (/fallback to cpu|failed to enable cuda|cuda provider is disabled/i.test(text))
      this.failed = true;
    for (const match of text.matchAll(/PIDESK_CUDA_DONE:([a-f0-9-]{36})(?:\r?\n)/g))
      this.completed = match[1];
    this.tail = text.slice(-512);
  }

  done(id: string): boolean {
    return this.completed === id;
  }
}
