export interface MockCall {
  args: unknown[];
  at: number;
}

export interface MockHandle {
  /** Name the real module being replaced. */
  specifier: string;
  /** Every call the code under test made. */
  calls: MockCall[];
  /** Return value or implementation used for the mock. */
  reset(): void;
}

export type MockImplementation = (...args: unknown[]) => unknown;

/**
 * Isolation mocks for the Correctness dot. A verification run must name every
 * boundary it replaced, and must fail if the code reaches for something that
 * was never mocked — silence is how unit tests lie.
 */
export class MockRegistry {
  private mocks = new Map<string, { impl: MockImplementation | unknown; calls: MockCall[] }>();
  private touched = new Set<string>();

  register(specifier: string, impl: MockImplementation | unknown): MockHandle {
    const entry = { impl, calls: [] as MockCall[] };
    this.mocks.set(specifier, entry);
    return {
      specifier,
      get calls() {
        return entry.calls;
      },
      reset: () => {
        entry.calls.length = 0;
      },
    };
  }

  resolve(specifier: string, at: number = Date.now()): unknown {
    const entry = this.mocks.get(specifier);
    if (!entry) {
      throw new Error(
        `Unmocked dependency "${specifier}" was used. Register a mock or the correctness proof is not isolated.`,
      );
    }
    this.touched.add(specifier);
    if (typeof entry.impl === "function") {
      return (...args: unknown[]) => {
        entry.calls.push({ args, at });
        return (entry.impl as MockImplementation)(...args);
      };
    }
    return entry.impl;
  }

  call(specifier: string, args: unknown[]): unknown {
    const resolved = this.resolve(specifier);
    if (typeof resolved !== "function") {
      throw new Error(`"${specifier}" is a value mock and cannot be called.`);
    }
    return (resolved as (...a: unknown[]) => unknown)(...args);
  }

  get touchedMocks(): string[] {
    return [...this.touched].sort();
  }

  get unusedMocks(): string[] {
    return [...this.mocks.keys()].filter((k) => !this.touched.has(k)).sort();
  }

  get specifiers(): string[] {
    return [...this.mocks.keys()].sort();
  }
}
