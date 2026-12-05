/**
 * Counts the things that are working (agent turns, terminals, jobs…). Main asks
 * for this count before quitting. Hold while working; call the returned release
 * function when done (calling it twice is harmless).
 */
export class BusyTracker {
  readonly #holds = new Map<number, string>();
  readonly #listeners = new Set<(count: number) => void>();
  #nextId = 1;

  get count(): number {
    return this.#holds.size;
  }

  /** What is holding, for logs. Labels must not contain secrets. */
  get labels(): string[] {
    return [...this.#holds.values()];
  }

  hold(label: string): () => void {
    const id = this.#nextId++;
    this.#holds.set(id, label);
    this.#notify();
    return () => {
      if (this.#holds.delete(id)) this.#notify();
    };
  }

  onChange(listener: (count: number) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) listener(this.count);
  }
}
