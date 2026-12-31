/** Far longer than any save takes. */
const LONGEST_SAVE = 15;
const SECOND = 1_000;

/** The device never said whether a save worked. The message says what to do, in words for the user. */
export class StuckSaveError extends Error {
  override name = 'StuckSaveError';
  constructor() {
    super('This device has stopped saving. Close the app fully and open it again, then check that your last change is there.');
  }
}

export type SaveLimit = <T>(work: () => Promise<T>) => Promise<T>;

/**
 * Stops waiting for a save that never ends, or whatever waits for it would run for ever and hold up updates. An iPad is
 * thought to have done this. It counts seconds the app was awake, because an iPhone pauses an app that is left. The save
 * itself can't be taken back, so until it ends, later ones fail at once instead of queueing behind it.
 */
export function createSaveLimit(): SaveLimit {
  const stuck = new Set<symbol>();
  return (work) => {
    if (stuck.size > 0) return Promise.reject(new StuckSaveError());
    const id = Symbol('save');
    return new Promise((resolve, reject) => {
      let seconds = 0;
      const timer = setInterval(() => {
        seconds += 1;
        if (seconds < LONGEST_SAVE) return;
        clearInterval(timer);
        stuck.add(id);
        reject(new StuckSaveError());
      }, SECOND);
      void work().then(resolve, reject).finally(() => {
        clearInterval(timer);
        stuck.delete(id);
      });
    });
  };
}

const ONE_STEP = new Set<PropertyKey>(['get', 'getAll', 'getAllKeys', 'count', 'put', 'delete']);
/** The same database, with a limit on each thing done in one step. A `transaction` needs `limit` around all of it. */
export function limited<D extends object>(database: D, limit: SaveLimit): D {
  return new Proxy(database, {
    get(target, name) {
      const found: unknown = Reflect.get(target, name);
      if (typeof found !== 'function') return found;
      const act = (...values: unknown[]): unknown => Reflect.apply(found, target, values);
      return ONE_STEP.has(name) ? (...values: unknown[]) => limit(async () => act(...values)) : act;
    },
  });
}
