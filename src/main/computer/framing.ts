import { COMPUTER_LIMITS } from "../../shared/computer/protocol";

/** Four-byte big-endian framing; reject lengths before allocating a message buffer. */
export class ComputerFrameDecoder {
  private prefix = Buffer.alloc(4);
  private prefixLength = 0;
  private body: Buffer | undefined;
  private length = 0;

  push(chunk: Buffer): unknown[] {
    const messages: unknown[] = [];
    let offset = 0;
    while (offset < chunk.length) {
      if (!this.body) {
        const n = Math.min(4 - this.prefixLength, chunk.length - offset);
        chunk.copy(this.prefix, this.prefixLength, offset, offset + n);
        offset += n;
        this.prefixLength += n;
        if (this.prefixLength < 4) continue;
        const size = this.prefix.readUInt32BE();
        if (size === 0 || size > COMPUTER_LIMITS.responseBytes)
          throw new Error("Invalid computer frame size");
        this.body = Buffer.allocUnsafe(size);
        this.length = 0;
      }
      const n = Math.min(this.body.length - this.length, chunk.length - offset);
      chunk.copy(this.body, this.length, offset, offset + n);
      offset += n;
      this.length += n;
      if (this.length === this.body.length) {
        const message: unknown = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(this.body),
        );
        messages.push(message);
        this.body = undefined;
        this.length = 0;
        this.prefixLength = 0;
      }
    }
    return messages;
  }

  end(): void {
    if (this.body || this.prefixLength) throw new Error("Truncated computer frame");
  }
}

/** Requests have a smaller independent budget than image-bearing responses. */
export function encodeComputerRequest(value: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(value), "utf8");
  if (body.length === 0 || body.length > COMPUTER_LIMITS.requestBytes)
    throw new Error("Computer request too large");
  const prefix = Buffer.allocUnsafe(4);
  prefix.writeUInt32BE(body.length);
  return Buffer.concat([prefix, body]);
}
