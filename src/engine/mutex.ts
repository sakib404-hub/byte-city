/**
 * Lightweight FIFO async mutex used to serialize state mutations per session_id
 * during concurrent rush-hour bursts.
 */
export class AsyncMutex {
  private tail: Promise<void> = Promise.resolve();

  public async runExclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });

    const previous = this.tail;
    this.tail = this.tail.then(() => next);

    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}
