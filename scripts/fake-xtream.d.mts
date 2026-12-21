export interface FakeAccount {
  readonly username: string;
  readonly password: string;
}

export const FAKE_ACCOUNTS: {
  readonly a: FakeAccount;
  readonly b: FakeAccount;
  readonly large: FakeAccount;
};

export interface FakeBehavior {
  status?: number;
  body?: unknown;
  raw?: string;
  delayMs?: number;
}

export interface FakeXtream {
  origin: string;
  override(action?: string, behavior?: FakeBehavior): void;
  close(): Promise<void>;
}

export function startFakeXtream(options?: {
  port?: number;
}): Promise<FakeXtream>;
