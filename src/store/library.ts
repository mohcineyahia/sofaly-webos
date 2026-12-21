import {
  getSeries,
  getSeriesCategories,
  getSeriesInfo,
  getVodCategories,
  getVodInfo,
  getVodStreams,
  type Category,
  type Listing,
  type Movie,
  type Ref,
  type Series,
} from "../api/catalog";
import { XtreamError } from "../api/errors";
import type { Account, RequestOptions } from "../api/xtream";
import type { CacheHit, CatalogCache } from "./cache";

export type Kind = "movies" | "series";

export type Title<K extends Kind> = K extends "movies" ? Movie : Series;

/** One section's catalog as the screens show it. */
export interface Shelf<K extends Kind> {
  kind: K;
  /** Null when no category list is available; All stays reachable without it. */
  categories: Listing<Category> | null;
  titles: Listing<Title<K>>;
  /** When the titles were fetched, as epoch milliseconds (NaN if unreadable). */
  savedAt: number;
  /** False when the titles come from a cache older than 24 hours or of unknown age. */
  fresh: boolean;
  /** False when the titles live only in memory, so a relaunch loses them. */
  stored: boolean;
  /** Set when a refresh failed and the shelf is the last good result. */
  refreshError: XtreamError | null;
}

export interface LoadOptions {
  signal?: AbortSignal;
  /** Ask the server even when the cached lists are fresh. */
  refresh?: boolean;
}

const READERS = {
  movies: { categories: getVodCategories, titles: getVodStreams },
  series: { categories: getSeriesCategories, titles: getSeries },
} as const;

/**
 * Catalog access for one account (C3, C4): cache first, the network when a list is
 * missing or stale or on request, and only the latest request per section may settle or
 * write the cache. Details are fetched on demand and never cached.
 */
export class Library {
  private readonly latest = new Map<Kind, number>();
  private readonly pending = new Map<Kind, AbortController>();
  private readonly controller = new AbortController();
  private sequence = 0;

  constructor(
    private readonly account: Account,
    private readonly cache: CatalogCache,
    private readonly options: Pick<RequestOptions, "fetch" | "timeoutMs"> = {},
  ) {}

  /**
   * Loads a section. A call superseded by a newer one for the same section, canceled by
   * its signal or by `close()`, rejects with a "canceled" error and changes nothing.
   */
  async load<K extends Kind>(
    kind: K,
    { signal, refresh = false }: LoadOptions = {},
  ): Promise<Shelf<K>> {
    const ticket = ++this.sequence;
    this.latest.set(kind, ticket);
    const live = () =>
      this.latest.get(kind) === ticket &&
      !signal?.aborted &&
      !this.controller.signal.aborted;
    const settle = () => {
      if (!live()) throw new XtreamError("canceled");
    };
    settle();

    const cachedCategories = this.read<Listing<Category>>(kind, "categories");
    const cachedTitles = this.read<Listing<Title<K>>>(kind, "titles");
    if (!refresh && cachedTitles?.fresh && cachedCategories?.fresh) {
      return this.shelf(kind, cachedCategories.data, cachedTitles, null);
    }

    const request = this.request(signal);
    const [categories, titles] = await Promise.allSettled([
      READERS[kind].categories(this.account, request),
      READERS[kind].titles(this.account, undefined, request) as Promise<
        Listing<Title<K>>
      >,
    ]);
    request.done();
    settle();

    if (categories.status === "fulfilled")
      this.cache.write(this.name(kind, "categories"), categories.value);
    const categoryList =
      categories.status === "fulfilled"
        ? categories.value
        : (cachedCategories?.data ?? null);

    if (titles.status === "fulfilled") {
      const stored = this.cache.write(this.name(kind, "titles"), titles.value);
      const hit = this.read<Listing<Title<K>>>(kind, "titles");
      return {
        kind,
        categories: categoryList,
        titles: titles.value,
        savedAt: hit?.savedAt ?? Date.now(),
        fresh: true,
        stored,
        refreshError: null,
      };
    }
    const error = toXtreamError(titles.reason);
    if (cachedTitles && error.kind !== "refused") {
      return this.shelf(kind, categoryList, cachedTitles, error);
    }
    throw error;
  }

  /** Titles of one category, or All when `categoryId` is null; memberships come from All. */
  titlesIn<K extends Kind>(shelf: Shelf<K>, categoryId: Ref | null) {
    return categoryId === null
      ? shelf.titles.items
      : shelf.titles.items.filter((title) =>
          title.categoryIds.includes(categoryId),
        );
  }

  movieDetails(id: Ref, signal?: AbortSignal) {
    const request = this.request(signal);
    return getVodInfo(this.account, id, request).finally(request.done);
  }

  seriesDetails(id: Ref, signal?: AbortSignal) {
    const request = this.request(signal);
    return getSeriesInfo(this.account, id, request).finally(request.done);
  }

  /** Cancels every pending request, for example when the account changes. */
  close() {
    this.controller.abort();
  }

  private shelf<K extends Kind>(
    kind: K,
    categories: Listing<Category> | null,
    titles: CacheHit<Listing<Title<K>>>,
    refreshError: XtreamError | null,
  ): Shelf<K> {
    return {
      kind,
      categories,
      titles: titles.data,
      savedAt: titles.savedAt,
      fresh: titles.fresh,
      stored: titles.stored,
      refreshError,
    };
  }

  private read<T extends Listing<Category> | Listing<Movie> | Listing<Series>>(
    kind: Kind,
    part: "categories" | "titles",
  ): CacheHit<T> | null {
    return this.cache.read<T>(this.name(kind, part));
  }

  private name(kind: Kind, part: "categories" | "titles") {
    return `${kind}.${part}`;
  }

  /** Request options that stop with the caller's signal or with `close()`. */
  private request(signal?: AbortSignal) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    this.controller.signal.addEventListener("abort", abort, { once: true });
    if (signal?.aborted || this.controller.signal.aborted) abort();
    return {
      ...this.options,
      signal: controller.signal,
      done: () => {
        signal?.removeEventListener("abort", abort);
        this.controller.signal.removeEventListener("abort", abort);
      },
    };
  }
}

function toXtreamError(error: unknown): XtreamError {
  return error instanceof XtreamError ? error : new XtreamError("invalid");
}
