/** Serializes asynchronous preparation without locking or consuming the editable draft. */
export class ComposerSendPreparation {
  private busy = false;

  async run<T>(
    isCurrent: () => boolean,
    prepare: () => Promise<T>,
    commit: (result: T) => Promise<void>,
  ): Promise<void> {
    if (this.busy || !isCurrent()) return;
    this.busy = true;
    try {
      const result = await prepare();
      if (isCurrent()) await commit(result);
    } finally {
      this.busy = false;
    }
  }
}
