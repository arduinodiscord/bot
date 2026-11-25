/**
 * Serialise async work per key (e.g. per user), so two DMs arriving together
 * can't both open a ticket. In-process only: the bot runs as one process.
 * Entries are removed once a key's queue drains, so the map stays small.
 */
export class KeyedLock {
  private readonly tails = new Map<string, Promise<unknown>>();

  public run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const result = previous.then(task, task);
    const tail = result.catch(() => undefined);
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return result;
  }

  public get size(): number {
    return this.tails.size;
  }
}
