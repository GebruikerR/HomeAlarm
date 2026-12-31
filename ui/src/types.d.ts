import "@testing-library/jest-dom";

declare global {
  const __HOMEALARM_TOKEN__: string;

  // Vitest globals
  function describe(name: string, fn: () => void): void;
  function test(name: string, fn: () => void): void;
  function expect<T>(actual: T): Assertion<T>;
  function vi(): { fn: () => unknown; mockReset: () => void; useFakeTimers: () => void; useRealTimers: () => void; advanceTimersByTime: (ms: number) => void; stubGlobal: (name: string, value: unknown) => void; };
  function beforeEach(fn: () => void): void;
  function afterEach(fn: () => void): void;
  function beforeAll(fn: () => void): void;
  function afterAll(fn: () => void): void;

  interface Assertion<T> {
    toBe(value: T): void;
    toBeNull(): void;
    toBeDefined(): void;
    toEqual(value: T): void;
    toHaveLength(expected: number): void;
    toHaveProperty(key: string, value?: unknown): void;
    toThrow(): void;
    toThrowError(): void;
    toHaveBeenCalled(): void;
    toHaveBeenCalledTimes(n: number): void;
    toHaveBeenCalledWith(...args: unknown[]): void;
    toBeGreaterThan(value: number): void;
    toBeLessThan(value: number): void;
    toBeInstanceOf(cls: Function): void;
    toContain(value: unknown): void;
    toBeInstanceOf<T>(constructor: new (...args: any[]) => T): void;
   toBeInTheDocument(): void;
    toHaveAttribute(name: string, value?: string): void;
    toHaveTextContent(text: string): void;
    toBeVisible(): void;
    toBeHidden(): void;
  }

  declare namespace Vi {
    function useFakeTimers(): void;
    function useRealTimers(): void;
    function advanceTimersByTime(ms: number): void;
  }
}

export {};
