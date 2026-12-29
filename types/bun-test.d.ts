declare module "bun:test" {
  interface Assertion {
    not: Assertion;
    get rejects(): Assertion;
    get resolves(): Assertion;
    toBe(expected: unknown): void;
    toEqual(expected: unknown): void;
    toStrictEqual(expected: unknown): void;
    toContain(item: unknown): void;
    toContainEqual(item: unknown): void;
    toBeDefined(): void;
    toBeUndefined(): void;
    toBeNull(): void;
    toBeTruthy(): void;
    toBeFalsy(): void;
    toBeGreaterThan(expected: number | bigint): void;
    toBeGreaterThanOrEqual(expected: number | bigint): void;
    toBeLessThan(expected: number | bigint): void;
    toBeLessThanOrEqual(expected: number | bigint): void;
    toBeInstanceOf(expected: unknown): void;
    toBeCloseTo(expected: number, numDigits?: number): void;
    toHaveLength(length: number): void;
    toHaveProperty(keyPath: string | readonly string[], value?: unknown): void;
    toMatch(regexp: RegExp | string): void;
    toMatchObject(expected: Record<string, unknown>): void;
    toThrow(error?: unknown): void;
    toResolve(): void;
    toReject(): void;
    toHaveBeenCalled(): void;
    toHaveBeenCalledTimes(expected: number): void;
    toHaveBeenCalledWith(...args: unknown[]): void;
    toHaveBeenLastCalledWith(...args: unknown[]): void;
    toHaveBeenNthCalledWith(nth: number, ...args: unknown[]): void;
    toHaveReturned(): void;
    toHaveReturnedTimes(expected: number): void;
    toHaveReturnedWith(expected: unknown): void;
    toHaveLastReturnedWith(expected: unknown): void;
    toHaveNthReturnedWith(nth: number, expected: unknown): void;
    toHaveThrown(): void;
    toHaveThrownTimes(expected: number): void;
    toHaveThrownWith(...args: unknown[]): void;
  }

  function expect(actual: unknown): Assertion;
  namespace expect {
    function any(expected: unknown): any;
  }
  function describe(name: string, fn: () => void): void;
  function describe(name: string, fn: () => Promise<void>): void;
  function it(name: string, fn: () => void): void;
  function it(name: string, fn: () => Promise<void>): void;
  function test(name: string, fn: () => void): void;
  function test(name: string, fn: () => Promise<void>): void;
  function beforeEach(fn: () => void): void;
  function beforeEach(fn: () => Promise<void>): void;
  function afterEach(fn: () => void): void;
  function afterEach(fn: () => Promise<void>): void;
  function beforeAll(fn: () => void): void;
  function beforeAll(fn: () => Promise<void>): void;
  function afterAll(fn: () => void): void;
  function afterAll(fn: () => Promise<void>): void;
}
