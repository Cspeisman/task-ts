export type Result<A, E> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: E };

export type TaggedError = { readonly kind: string };

type TaskValue<T> = T extends Task<infer A, any> ? A : never;
type TaskError<T> = T extends Task<any, infer E> ? E : never;

export type TaskAllOptions = {
  /** Maximum number of tasks to run at the same time. */
  readonly concurrency?: number;
};

export type Handlers<E extends TaggedError> = {
  [K in E["kind"]]: (
    error: Extract<E, { readonly kind: K }>
  ) => unknown;
};

export class Task<A, E extends TaggedError = never> {
  private constructor(
    private readonly evaluate: () => Promise<Result<A, E>>
  ) {}

  static succeed<A>(value: A): Task<A, never> {
    return new Task(async () => ({ ok: true, value }));
  }

  static fail<E extends TaggedError>(error: E): Task<never, E> {
    return new Task(async () => ({ ok: false, error }));
  }

  static try<A, E extends TaggedError>(
    operation: () => A | Promise<A>,
    onError: (cause: unknown) => E
  ): Task<A, E> {
    return new Task(async () => {
      try {
        return { ok: true, value: await operation() };
      } catch (cause) {
        return { ok: false, error: onError(cause) };
      }
    });
  }

  static fromNullable<A, E extends TaggedError>(
    value: A,
    onNull: () => E
  ): Task<NonNullable<A>, E> {
    return new Task(async () =>
      value == null
        ? { ok: false, error: onNull() }
        : { ok: true, value }
    );
  }

  static all<const T extends ReadonlyArray<Task<any, TaggedError>>>(
    tasks: T,
    options?: TaskAllOptions
  ): Task<{ [K in keyof T]: TaskValue<T[K]> }, TaskError<T[number]>>;
  static all<const R extends Record<string, Task<any, TaggedError>>>(
    tasks: R,
    options?: TaskAllOptions
  ): Task<{ [K in keyof R]: TaskValue<R[K]> }, TaskError<R[keyof R]>>;
  static all(
    tasks:
      | ReadonlyArray<Task<any, TaggedError>>
      | Record<string, Task<any, TaggedError>>,
    options?: TaskAllOptions
  ): Task<unknown, TaggedError> {
    return new Task<unknown, TaggedError>(async () => {
      const toPositiveInteger = (n: number): number => {
        if (!Number.isFinite(n)) return 0;
        return Math.floor(n);
      };

      const declaredConcurrency = options?.concurrency;
      const concurrency =
        declaredConcurrency === undefined
          ? Number.POSITIVE_INFINITY
          : toPositiveInteger(declaredConcurrency);

      if (concurrency <= 0) {
        throw new Error("Task.all: concurrency must be a positive integer");
      }

      const runAll = async (
        effectTasks: ReadonlyArray<Task<any, TaggedError>>
      ): Promise<Result<ReadonlyArray<unknown>, TaggedError>> => {
        if (effectTasks.length === 0) {
          return { ok: true, value: [] };
        }

        const values: unknown[] = new Array(effectTasks.length);

        return new Promise((resolve, reject) => {
          let settled = false;
          let nextIndex = 0;
          let running = 0;
          let completed = 0;

          const settleOk = (): void => {
            if (settled) return;
            settled = true;
            resolve({ ok: true, value: values });
          };

          const settleErr = (error: Result<never, TaggedError>): void => {
            if (settled) return;
            settled = true;
            resolve(error);
          };

          const launch = (): void => {
            while (
              !settled &&
              running < concurrency &&
              nextIndex < effectTasks.length
            ) {
              const currentIndex = nextIndex;
              nextIndex++;
              running++;

              effectTasks[currentIndex]!
                .evaluate()
                .then((result) => {
                  running--;
                  if (settled) return;

                  if (!result.ok) {
                    settleErr(result as Result<never, TaggedError>);
                    return;
                  }

                  values[currentIndex] = result.value;
                  completed++;

                  if (completed === effectTasks.length) {
                    settleOk();
                    return;
                  }

                  launch();
                })
                .catch((cause) => {
                  running--;
                  if (settled) return;
                  settled = true;
                  reject(cause);
                });
            }
          };

          launch();
        });
      };

      if (Array.isArray(tasks)) {
        return runAll(tasks);
      }

      const entries = Object.entries(tasks);
      if (entries.length === 0) {
        return { ok: true, value: {} };
      }

      const result = await runAll(entries.map(([, task]) => task));
      if (!result.ok) return result;

      const record: Record<string, unknown> = {};
      for (let index = 0; index < entries.length; index++) {
        record[entries[index]![0]] = result.value[index];
      }

      return { ok: true, value: record };
    });
  }

  // A returned Task is executed and its typed errors join this task's errors.
  map<B, E2 extends TaggedError = never>(
    transform: (value: A) => B | Task<B, E2>
  ): Task<B, E | E2> {
    return new Task<B, E | E2>(async () => {
      const result = await this.evaluate();
      if (!result.ok) return result;

      const next = transform(result.value);
      return next instanceof Task
        ? next.evaluate()
        : { ok: true, value: next };
    });
  }

  mapError<E2 extends TaggedError>(
    transform: (error: E) => E2
  ): Task<A, E2> {
    return new Task(async () => {
      const result = await this.evaluate();

      return result.ok
        ? result
        : { ok: false, error: transform(result.error) };
    });
  }

  // Waits for the callback and preserves the original value.
  tap(callback: (value: A) => void | Promise<void>): Task<A, E> {
    return new Task(async () => {
      const result = await this.evaluate();
      if (result.ok) await callback(result.value);
      return result;
    });
  }

  catchTags<H extends Handlers<E>>(
    handlers: H
  ): Task<A | ReturnType<H[E["kind"]]>, never> {
    type Recovery = ReturnType<H[E["kind"]]>;

    return new Task<A | Recovery, never>(async () => {
      const result = await this.evaluate();
      if (result.ok) return result;

      // TypeScript needs help correlating the error with its handler.
      const handle = handlers[
        result.error.kind as E["kind"]
      ] as unknown as (error: E) => Recovery;

      return { ok: true, value: handle(result.error) };
    });
  }

  runResult(): Promise<Result<A, E>> {
    return this.evaluate();
  }

  // Requires all typed errors to have been handled.
  async runPromise(this: Task<A, never>): Promise<A> {
    const result = await this.evaluate();

    if (result.ok) return result.value;

    throw new Error(
      "Unexpected typed failure in Task<A, never>"
    );
  }
}


export abstract class Service {
  protected succeed<A>(value: A): Task<A, never> {
    return Task.succeed(value);
  }

  protected fail<E extends TaggedError>(error: E): Task<never, E> {
    return Task.fail(error);
  }

  protected try<A, E extends TaggedError>(
    operation: () => A | Promise<A>,
    onError: (cause: unknown) => E
  ): Task<A, E> {
    return Task.try(operation, onError);
  }

  protected fromNullable<A, E extends TaggedError>(
    value: A,
    onNull: () => E
  ): Task<NonNullable<A>, E> {
    return Task.fromNullable(value, onNull);
  }
}
