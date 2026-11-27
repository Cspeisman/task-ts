# task-ts

Typed errors and composable async work, with an object-oriented API.

Inspired by the [Effect-TS library](https://effect.website/), task-ts brings the benefits of typed success and failure to classes and method chaining. We wanted the niceties of the type system with less noise and complexity from functional programming. It has no runtime dependencies.

## Getting started

Build the package from this directory:

```sh
npm install
npm run build
```

Then install it in your application using its local path:

```sh
npm install /path/to/task-ts
```

## Example

Extend `Service` to use task helpers inside your classes. Errors use a literal `kind` field so TypeScript can infer each handler's error type.

```ts
import { Service } from "task-ts";

class InvalidName {
  readonly kind = "InvalidName";
}

class GreetingService extends Service {
  greet(name: string | undefined) {
    return this.fromNullable(name, () => new InvalidName())
      .map(name => name.trim())
      .map(name => {
        if (!name) return this.fail(new InvalidName());
        return `Hello, ${name}!`;
      });
  }
}

const message = await new GreetingService()
  .greet("Alice")
  .catchTags({ InvalidName: () => "Please provide a name." })
  .runPromise();

console.log(message); // Hello, Alice!
```

`greet` returns `Task<string, InvalidName>`. `catchTags` requires a handler for every typed error; after recovery, `runPromise()` returns the value.

## Basic API

Use `Task` directly, or extend `Service` for protected versions of the four creation helpers.

| Method | Purpose |
| --- | --- |
| `Task.succeed(value)` | Create a successful task. |
| `Task.fail(error)` | Create a typed failure. |
| `Task.try(operation, onError)` | Wrap synchronous or async work and convert thrown errors. |
| `Task.fromNullable(value, onNull)` | Fail when a value is `null` or `undefined`. |
| `.map(fn)` | Transform a value or return another task; its errors join the error type. |
| `.mapError(fn)` | Transform a typed failure. |
| `.tap(fn)` | Run a side effect, awaiting it and keeping the original value. |
| `.catchTags(handlers)` | Recover typed failures by `kind`, returning plain values. |
| `.runResult()` | Execute and return `{ ok: true, value }` or `{ ok: false, error }`. |
| `.runPromise()` | Execute after all typed errors have been handled. |

For work that can throw or reject:

```ts
import { Task } from "task-ts";

const result = await Task.try(
  () => JSON.parse('{"count": 3}') as { count: number },
  cause => ({ kind: "ParseError" as const, cause })
)
  .map(data => data.count)
  .catchTags({ ParseError: () => 0 })
  .runPromise(); // 3
```

Tasks execute lazily and repeat their work on each run. `fromNullable` receives an already evaluated value; put work inside `Task.try` to defer it. Unexpected exceptions in callbacks still reject the promise; use `Task.try` to model expected failures.
