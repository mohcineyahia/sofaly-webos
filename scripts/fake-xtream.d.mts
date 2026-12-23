export interface FakeAccount {
  readonly username: string;
  readonly password: string;
}

export const FAKE_ACCOUNTS: {
  readonly a: FakeAccount;
  readonly b: FakeAccount;
  readonly large: FakeAccount;
  /** Invented titles with generated artwork, for checking and capturing the interface. */
  readonly showcase: FakeAccount;
};

export interface FakeBehavior {
  status?: number;
  body?: unknown;
  raw?: string;
  delayMs?: number;
}

export interface FakeXtream {
  origin: string;
  override(
    action?: string,
    behavior?:
      FakeBehavior | ((categoryId: string | null) => FakeBehavior | undefined),
  ): void;
  /** Requests received so far for an action, so tests can wait until one is in flight. */
  received(action: string): number;
  close(): Promise<void>;
}

export function startFakeXtream(options?: {
  port?: number;
}): Promise<FakeXtream>;
