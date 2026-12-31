declare namespace Vi {
  function describe(name: string, fn: () => void): void;
  function test(name: string, fn: () => void): void;
  function expect<T>(actual: T): Assertion<T>;
  interface Assertion<T> {
    toBe(value: T): void;
    toBeInTheDocument(): void;
    toHaveAttribute(name: string, value?: string): void;
  }
}
declare const describe: Vi.describe;
declare const test: Vi.test;
declare const expect: Vi.expect;
