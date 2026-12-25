import type { Release } from "../api/releases";
import type { ActiveAccount, StorageLike } from "../store/account";
import type { Library } from "../store/library";
import type { SignedOutOptions } from "./signed-out";
import type { ScreenStack } from "./stack";

/** Dispatched on the document when stored personal rows change while Home may be on screen. */
export const PERSONAL_CHANGED = "sofaly:personal-changed";

/** What every screen may use. Screens are created by functions taking this context. */
export interface App {
  readonly stack: ScreenStack;
  readonly storage: StorageLike;
  readonly version: string;
  readonly buildMark: string | undefined;
  /** False when storage is the in-memory fallback, so nothing survives a relaunch. */
  readonly persistent?: boolean;
  /**
   * The latest published release, read once per session unless `refresh`; null when unknown.
   * Absent when the app must not contact GitHub (tests).
   */
  latestRelease?(refresh?: boolean): Promise<Release | null>;
  /** The configured account, or null when signed out. */
  account: ActiveAccount | null;
  /**
   * Catalog access for the configured account, created once per account and closed when
   * the account changes. Throws when signed out.
   */
  library(): Library;
  /** Replaces every layer with Home when signed in, otherwise with the signed-out root. */
  restart(): void;
  /**
   * The server refused the active account (C1): stop its requests, hide its catalog and
   * require sign-in, without erasing anything it stored.
   */
  sessionRefused(): void;
  /**
   * Ends this session after Forget or a refusal: closes the account's catalog access, then
   * shows the signed-out root. Stored data is the caller's business.
   */
  signOut(options?: SignedOutOptions): void;
}

/**
 * "Version 1.0.0 (CI 1.1)": the visible identity of the installed build (V1). The word is
 * the same in French and English.
 */
export function versionLabel(app: Pick<App, "version" | "buildMark">): string {
  return `Version ${app.version}${app.buildMark ? ` (${app.buildMark})` : ""}`;
}
