// Per-tab, per-user read coalescing for library metadata.
// No write batching: playback progress and completion writes keep their existing ordering.
type State = { revision: number; nextReadAt: number; pending?: Promise<unknown> };

export class UserDataReadGate {
  private states = new Map<string, State>();
  constructor(private readonly cooldownMs = 10000, private readonly now = () => Date.now()) {}

  private state(key: string): State {
    const existing = this.states.get(key);
    if (existing) return existing;
    if (this.states.size >= 64) {
      const oldest = this.states.keys().next().value;
      if (oldest !== undefined) this.states.delete(oldest);
    }
    const state = { revision: 0, nextReadAt: 0 };
    this.states.set(key, state);
    return state;
  }

  // An optimistic edit invalidates any older read and prevents immediate echo reads.
  markMutation(key: string): void {
    const state = this.state(key);
    state.revision++;
    state.pending = undefined;
    state.nextReadAt = this.now() + this.cooldownMs;
  }

  clearOwner(owner: string): void {
    const prefix = owner + '\u0000';
    Array.from(this.states.keys()).forEach(key => {
      if (key.startsWith(prefix)) this.states.delete(key);
    });
  }

  request<T>(key: string, options: {
    cached: () => T | null;
    load: () => Promise<T>;
    apply: (data: T) => void;
    isCurrent: () => boolean;
    force?: boolean;
  }): Promise<T | null> {
    const state = this.state(key);
    if (!options.isCurrent()) return Promise.resolve(null);
    if (state.pending) return state.pending as Promise<T | null>;
    const cached = options.cached();
    if (!options.force && cached !== null && this.now() < state.nextReadAt) {
      return Promise.resolve(cached);
    }

    const revision = state.revision;
    const valid = () => this.states.get(key) === state && state.revision === revision;
    const task: Promise<T | null> = Promise.resolve().then(async () => {
      if (!options.isCurrent()) return null;
      if (!valid()) return options.cached();
      const value = await options.load();
      if (!options.isCurrent()) return null;
      if (!valid()) return options.cached();
      options.apply(value);
      state.nextReadAt = this.now() + this.cooldownMs;
      return value;
    }).finally(() => {
      if (state.pending === task) state.pending = undefined;
    });
    state.pending = task;
    return task;
  }
}
