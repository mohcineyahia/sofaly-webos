import type { ActiveAccount, StorageLike } from "../store/account";
import type { Library } from "../store/library";
import type { ScreenStack } from "./stack";

/** What every screen may use. Screens are created by functions taking this context. */
export interface App {
  readonly stack: ScreenStack;
  readonly storage: StorageLike;
  readonly version: string;
  readonly buildMark: string | undefined;
  /** The configured account, or null when signed out. */
  account: ActiveAccount | null;
  /**
   * Catalog access for the configured account, created once per account and closed when
   * the account changes. Throws when signed out.
   */
  library(): Library;
  /** Replaces every layer with Home when signed in, otherwise with the signed-out root. */
  restart(): void;
}

/** "Version 0.1.0 (CI 1.1)": the visible identity of the installed build (V1). */
export function versionLabel(app: Pick<App, "version" | "buildMark">): string {
  return `Version ${app.version}${app.buildMark ? ` (${app.buildMark})` : ""}`;
}
