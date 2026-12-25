import {
  getSeries,
  getSeriesCategories,
  getSeriesInfo,
  getVodCategories,
  getVodInfo,
  getVodStreams,
  mergeCategoryListings,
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
  /** Some category fallback requests failed; retry can improve coverage. */
  categoryError?: XtreamError;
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
    /** False when the storage itself lives in memory, so nothing survives a relaunch. */
    private readonly persistent = true,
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
    // A newer load for the section stops the older request instead of letting it finish.
    this.pending.get(kind)?.abort();
    this.pending.delete(kind);
    settle();

    const cachedCategories = this.read<Listing<Category>>(kind, "categories");
    const cachedTitles = this.read<Listing<Title<K>>>(kind, "titles");
    if (
      !refresh &&
      cachedTitles?.fresh &&
      cachedCategories?.fresh &&
      !needsCategoryFallback(cachedTitles.data, cachedCategories.data)
    ) {
      return this.shelf(kind, cachedCategories.data, cachedTitles, null);
    }

    const superseded = new AbortController();
    this.pending.set(kind, superseded);
    const request = this.request(signal, superseded.signal);
    try {
      const readTitles = (categoryId?: Ref) =>
        READERS[kind].titles(this.account, categoryId, request) as Promise<
          Listing<Title<K>>
        >;
      const [categories, titles] = await Promise.allSettled([
        READERS[kind].categories(this.account, request),
        readTitles(),
      ]);
      settle();

      // A refusal from either action means the account is refused, whatever the other says.
      for (const result of [categories, titles]) {
        if (
          result.status === "rejected" &&
          toXtreamError(result.reason).kind === "refused"
        )
          throw new XtreamError("refused");
      }

      const categoryList =
        categories.status === "fulfilled"
          ? categories.value
          : (cachedCategories?.data ?? null);
      let data = titles.status === "fulfilled" ? titles.value : null;
      let categoryError: XtreamError | undefined;
      if (
        data &&
        !data.items.some((title) => title.name) &&
        categories.status === "rejected"
      )
        categoryError = toXtreamError(categories.reason);
      if (data && categoryList && needsCategoryFallback(data, categoryList)) {
        const found: { id: Ref; titles: Listing<Title<K>> }[] = [];
        const items = categoryList.items;
        // Bound provider traffic even when categories are numerous.
        for (let i = 0; i < items.length; i += 4) {
          const batch = await Promise.allSettled(
            items.slice(i, i + 4).map(async ({ id }) => ({
              id,
              titles: await readTitles(id),
            })),
          );
          settle();
          for (const result of batch) {
            if (result.status === "fulfilled") found.push(result.value);
            else {
              const error = toXtreamError(result.reason);
              if (error.kind === "refused") throw error;
              categoryError ??= error;
            }
          }
        }
        data = mergeCategoryListings(data, found);
      }

      if (categories.status === "fulfilled")
        this.cache.write(this.name(kind, "categories"), categories.value);
      const titleKey = this.name(kind, "titles");
      const readFallback = () =>
        this.cache.quarantine<Listing<Title<K>>>(
          titleKey,
          data?.conflictingIds ?? [],
        );
      const invalid =
        data?.categoryOnly && data.items.length === 0 && data.omitted > 0;
      if (data && !invalid) {
        const fallback = categoryError ? readFallback() : null;
        if (categoryError && fallback?.data.items.some((title) => title.name))
          return {
            ...this.shelf(kind, categoryList, fallback, categoryError),
            categoryError,
          };
        const stored = !categoryError && this.cache.write(titleKey, data);
        const hit = this.read<Listing<Title<K>>>(kind, "titles");
        return {
          kind,
          categories: categoryList,
          titles: data,
          savedAt: stored ? (hit?.savedAt ?? Date.now()) : Date.now(),
          fresh: true,
          stored: stored && this.persistent,
          refreshError: null,
          ...(categoryError ? { categoryError } : {}),
        };
      }
      const error =
        titles.status === "rejected"
          ? toXtreamError(titles.reason)
          : new XtreamError("invalid");
      // Re-read: writing the categories may have evicted the stored titles.
      const fallback = readFallback();
      if (fallback) return this.shelf(kind, categoryList, fallback, error);
      // A section may still show a previous partial result that was never cached.
      if (data?.conflictingIds)
        return this.shelf(
          kind,
          categoryList,
          { data, savedAt: Date.now(), fresh: false, stored: false },
          error,
        );
      throw error;
    } finally {
      request.done();
      if (this.pending.get(kind) === superseded) this.pending.delete(kind);
    }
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
      stored: titles.stored && this.persistent,
      refreshError,
    };
  }

  /** When the most recent cached title list was saved, or null when none is cached. */
  lastRefresh(): number | null {
    const times = (["movies", "series"] as const)
      .map(
        (kind) => this.read<Listing<Movie | Series>>(kind, "titles")?.savedAt,
      )
      .filter(
        (time): time is number =>
          time !== undefined && !Number.isNaN(new Date(time).getTime()),
      );
    return times.length > 0 ? Math.max(...times) : null;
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

  /** Request options that stop with any given signal or with `close()`. */
  private request(...signals: (AbortSignal | undefined)[]) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const sources = [...signals, this.controller.signal].filter(
      (source): source is AbortSignal => source !== undefined,
    );
    for (const source of sources) {
      source.addEventListener("abort", abort, { once: true });
      if (source.aborted) abort();
    }
    return {
      ...this.options,
      signal: controller.signal,
      done: () => {
        for (const source of sources)
          source.removeEventListener("abort", abort);
      },
    };
  }
}

function needsCategoryFallback(
  titles: Listing<Movie | Series>,
  categories: Listing<Category>,
) {
  return (
    !titles.categoryOnly &&
    categories.items.length > 0 &&
    !titles.items.some((title) => title.name)
  );
}

function toXtreamError(error: unknown): XtreamError {
  return error instanceof XtreamError ? error : new XtreamError("invalid");
}
