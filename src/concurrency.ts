import type { Result, TaggedError, TaskAllOptions } from "./Task.js";

type RunnableTask = {
  runResult(): Promise<Result<unknown, TaggedError>>;
};

export const getConcurrency = (options?: TaskAllOptions): number => {
  const declaredConcurrency = options?.concurrency;
  const clamped = Math.max(0, Math.floor(declaredConcurrency ?? 0))
  return clamped === 0 ? Number.POSITIVE_INFINITY : clamped;
};

export const runAllTasks = async (
  tasks: ReadonlyArray<RunnableTask>,
  concurrency: number
): Promise<Result<ReadonlyArray<unknown>, TaggedError>> => {
  if (tasks.length === 0) {
    return { ok: true, value: [] };
  }

  const values: unknown[] = new Array(tasks.length);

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
      while (!settled && running < concurrency && nextIndex < tasks.length) {
        const currentIndex = nextIndex;
        nextIndex++;
        running++;

        tasks[currentIndex]!
          .runResult()
          .then((result) => {
            running--;
            if (settled) return;

            if (!result.ok) {
              settleErr(result as Result<never, TaggedError>);
              return;
            }

            values[currentIndex] = result.value;
            completed++;

            if (completed === tasks.length) {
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

