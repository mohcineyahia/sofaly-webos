import { XtreamError } from "./errors.ts";
import { callAction, type Account, type RequestOptions } from "./xtream.ts";

/** Opaque provider reference, kept as text so leading zeros survive. */
export type Ref = string;

export interface Listing<T> {
  items: T[];
  /** Entries dropped because they were unusable or conflicting; not a count of missing titles. */
  omitted: number;
  /** Resolved through category requests; uncategorized titles may be missing. */
  categoryOnly?: true;
  /** References quarantined for conflicting names or formats within a source list. */
  conflictingIds?: Ref[];
}

export interface Category {
  id: Ref;
  /** Null when the provider gave no name; the UI shows a neutral label. */
  name: string | null;
}

export interface Movie {
  id: Ref;
  name: string | null;
  categoryIds: Ref[];
  /** Null means the file type is unknown and details are needed before playback. */
  extension: string | null;
  poster: string | null;
}

export interface Series {
  id: Ref;
  name: string | null;
  categoryIds: Ref[];
  poster: string | null;
}

export interface TextSource {
  language: string;
  format: "srt" | "vtt";
  url: string;
}

/**
 * External subtitle files for one playable item. "unknown" means the provider gave no
 * list, which is not evidence that no text exists. Only entries that explicitly name the
 * same item reference are eligible; other cuts and unusable sources are only counted.
 */
export type TextSources =
  | { status: "unknown" }
  | { status: "listed"; eligible: TextSource[]; ineligible: number };

export interface MovieDetails {
  id: Ref;
  /** True when the response explicitly names the requested reference. */
  identityConfirmed: boolean;
  name: string | null;
  year: string | null;
  plot: string | null;
  durationSeconds: number | null;
  extension: string | null;
  poster: string | null;
  backdrop: string | null;
  textSources: TextSources;
  /** Diagnostic only: subtitle field names and list structure in the response. */
  subtitleProbe: SubtitleProbe;
}

export interface Episode {
  id: Ref;
  seriesId: Ref;
  season: number;
  number: number | null;
  title: string | null;
  extension: string | null;
  textSources: TextSources;
  /** Diagnostic only: subtitle field names and list structure in the episode rows. */
  subtitleProbe: SubtitleProbe;
}

export interface Season {
  number: number;
  name: string | null;
  /** Null when the provider did not say which episodes the season holds. */
  episodes: Episode[] | null;
}

export interface SeriesDetails {
  id: Ref;
  name: string | null;
  plot: string | null;
  poster: string | null;
  backdrop: string | null;
  seasons: Season[];
  /** Episodes dropped for a missing reference or an ambiguous season. */
  omittedEpisodes: number;
}

type Data = Record<string, unknown>;

function isObject(value: unknown): value is Data {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function toRef(value: unknown): Ref | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  return /^[A-Za-z0-9_.-]{1,64}$/.test(text) ? text : null;
}

function toText(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text : null;
}

function toCount(value: unknown): number | null {
  const number =
    typeof value === "string" && /^\d+$/.test(value.trim())
      ? Number(value)
      : value;
  return typeof number === "number" &&
    Number.isSafeInteger(number) &&
    number >= 0
    ? number
    : null;
}

function toExtension(value: unknown): string | null {
  return typeof value === "string" && /^[a-z0-9]{2,5}$/i.test(value.trim())
    ? value.trim().toLowerCase()
    : null;
}

/** Accepts only plain http(s) addresses without embedded credentials. */
function toSafeUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function toDuration(info: Data): number | null {
  // Zero is how providers often say "unknown", so it is not a duration.
  const seconds = toCount(info.duration_secs);
  if (seconds) return seconds;
  const match = /^(\d+):([0-5]\d):([0-5]\d)$/.exec(toText(info.duration) ?? "");
  const total = match
    ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
    : 0;
  return total || null;
}

function toYear(info: Data): string | null {
  const year = toText(info.year);
  if (year && /^[1-9]\d{3}$/.test(year)) return year;
  for (const date of [info.release_date, info.releasedate]) {
    const match = /^([1-9]\d{3})(?:-\d{2}-\d{2})?$/.exec(toText(date) ?? "");
    if (match) return match[1];
  }
  return null;
}

function toBackdrop(value: unknown): string | null {
  if (!Array.isArray(value)) return toSafeUrl(value);
  for (const entry of value) {
    const url = toSafeUrl(entry);
    if (url) return url;
  }
  return null;
}

function categoryIds(entry: Data): Ref[] {
  const ids = [
    entry.category_id,
    ...(Array.isArray(entry.category_ids) ? entry.category_ids : []),
  ]
    .map(toRef)
    .filter((id): id is Ref => id !== null);
  return [...new Set(ids)];
}

function listOf(data: unknown): unknown[] {
  if (!Array.isArray(data)) throw new XtreamError("invalid");
  return data;
}

function finish<T>(
  entries: unknown[],
  items: T[],
  omitted: number,
): Listing<T> {
  if (entries.length > 0 && items.length === 0)
    throw new XtreamError("invalid");
  return { items, omitted };
}

export function parseCategories(data: unknown): Listing<Category> {
  const entries = listOf(data);
  const byId = new Map<Ref, Category>();
  let omitted = 0;
  for (const entry of entries) {
    const id = isObject(entry) ? toRef(entry.category_id) : null;
    if (!isObject(entry) || id === null) {
      omitted++;
      continue;
    }
    const known = byId.get(id);
    if (known) {
      known.name ??= toText(entry.category_name);
    } else {
      byId.set(id, { id, name: toText(entry.category_name) });
    }
  }
  return finish(entries, [...byId.values()], omitted);
}

/**
 * Merges duplicate references: compatible entries pool their category memberships, while
 * entries that disagree on name or file type are quarantined and counted as omitted.
 */
function mergeTitles<
  T extends { id: Ref; name: string | null; categoryIds: Ref[] },
>(
  entries: (T | null)[],
  compatible: (a: T, b: T) => boolean,
  options?: { conflictingIds?: Ref[]; allowConflictOnly?: boolean },
): Listing<T> {
  const byId = new Map<Ref, T>();
  const counts = new Map<Ref, number>();
  const conflicts = new Set(options?.conflictingIds);
  let omitted = 0;
  for (const item of entries) {
    if (!item) {
      omitted++;
      continue;
    }
    counts.set(item.id, (counts.get(item.id) ?? 0) + 1);
    const known = byId.get(item.id);
    if (!known) {
      byId.set(item.id, item);
    } else if (compatible(known, item)) {
      for (const [key, value] of Object.entries(item)) {
        const field = key as keyof T;
        if (known[field] === null) known[field] = value as T[keyof T];
      }
      known.categoryIds = [
        ...new Set([...known.categoryIds, ...item.categoryIds]),
      ];
    } else {
      conflicts.add(item.id);
    }
  }
  for (const id of conflicts) {
    byId.delete(id);
    omitted += counts.get(id) ?? 0;
  }
  const items = [...byId.values()];
  const result =
    options?.allowConflictOnly && conflicts.size > 0
      ? { items, omitted }
      : finish(entries, items, omitted);
  return conflicts.size > 0
    ? { ...result, conflictingIds: [...conflicts] }
    : result;
}

function sameValue<T>(a: T | null, b: T | null): boolean {
  return a === null || b === null || a === b;
}

function same(a: string | null, b: string | null): boolean {
  return a === null || b === null || a === b;
}

export function parseMovies(
  data: unknown,
  allowConflictOnly = false,
): Listing<Movie> {
  return mergeTitles(
    listOf(data).map((entry): Movie | null => {
      if (!isObject(entry)) return null;
      const id = toRef(entry.stream_id);
      return id === null
        ? null
        : {
            id,
            name: toText(entry.name),
            categoryIds: categoryIds(entry),
            extension: toExtension(entry.container_extension),
            poster: toSafeUrl(entry.stream_icon),
          };
    }),
    (a, b) => same(a.name, b.name) && same(a.extension, b.extension),
    { allowConflictOnly },
  );
}

export function parseSeriesList(
  data: unknown,
  allowConflictOnly = false,
): Listing<Series> {
  return mergeTitles(
    listOf(data).map((entry): Series | null => {
      if (!isObject(entry)) return null;
      const id = toRef(entry.series_id);
      return id === null
        ? null
        : {
            id,
            name: toText(entry.name),
            categoryIds: categoryIds(entry),
            poster: toSafeUrl(entry.cover),
          };
    }),
    (a, b) => same(a.name, b.name),
    { allowConflictOnly },
  );
}

export function mergeCategoryListings<T extends Movie | Series>(
  full: Listing<T>,
  categories: { id: Ref; titles: Listing<T> }[],
): Listing<T> {
  const entries = [
    ...full.items.map((item) => ({ ...item })),
    ...categories.flatMap(({ id, titles }) =>
      titles.items.map((item) => ({
        ...item,
        categoryIds: [...new Set([id, ...item.categoryIds])],
      })),
    ),
  ];
  const combined = mergeTitles(
    entries,
    (a, b) =>
      same(a.name, b.name) &&
      (!("extension" in a) ||
        !("extension" in b) ||
        same(a.extension, b.extension)),
    {
      conflictingIds: [
        ...(full.conflictingIds ?? []),
        ...categories.flatMap(({ titles }) => titles.conflictingIds ?? []),
      ],
      allowConflictOnly: true,
    },
  );
  const omitted =
    combined.omitted +
    full.omitted +
    categories.reduce((total, category) => total + category.titles.omitted, 0);
  return {
    ...combined,
    omitted,
    categoryOnly: true,
  };
}

/** Runs every check on one `subtitles` entry; `item` false or a null marks a failed one. */
function checkTextEntry(entry: unknown, itemId: Ref) {
  const data = isObject(entry) ? entry : {};
  const stated = toText(data.format)?.toLowerCase();
  const format: TextSource["format"] | null =
    stated === "srt" || stated === "vtt" ? stated : null;
  return {
    item: toRef(data.stream_id ?? data.id) === itemId,
    language: toText(data.language),
    format,
    url: toSafeUrl(data.url),
  };
}

/**
 * Reads the provisional `subtitles` list of a movie or episode. Each entry must name the
 * same item reference (`stream_id` or `id`), a language, an explicit SRT or WebVTT format
 * and a plain http(s) address; a filename alone never establishes a match.
 */
export function parseTextSources(holder: unknown, itemId: Ref): TextSources {
  if (!isObject(holder) || !("subtitles" in holder))
    return { status: "unknown" };
  const list = holder.subtitles;
  if (!Array.isArray(list)) return { status: "unknown" };
  const eligible: TextSource[] = [];
  let ineligible = 0;
  for (const entry of list) {
    const { item, language, format, url } = checkTextEntry(entry, itemId);
    if (item && language && format && url) {
      eligible.push({ language, format, url });
    } else {
      ineligible++;
    }
  }
  return { status: "listed", eligible, ineligible };
}

// Candidate names a provider might use for external subtitles. Only these names are ever shown.
const SUBTITLE_KEYS = [
  "subtitles",
  "subtitle",
  "subs",
  "sub",
  "subtitles_url",
  "subtitle_url",
  "sub_url",
  "srt",
  "vtt",
  "webvtt",
  "captions",
  "cc",
  "tracks",
  "text_tracks",
  "external_subtitles",
  "external_subs",
];

// Names a `subtitles` entry might use, seen in public panels, clients and ffprobe output.
// Only these names are ever shown.
const ENTRY_KEYS = [
  "index",
  "id",
  "stream_id",
  "subtitle_id",
  "sub_id",
  "language",
  "lang",
  "title",
  "name",
  "label",
  "format",
  "type",
  "codec",
  "codec_name",
  "extension",
  "ext",
  "url",
  "subtitle_url",
  "file",
  "filename",
  "path",
  "src",
  "link",
  "tags",
  "disposition",
  "default",
  "forced",
];

/** Diagnostic only: the structure of the item's `subtitles` fields, all pooled. */
export interface SubtitleListProbe {
  /** Whether a field held a list. */
  list: boolean;
  /** The exact type of each field that held anything else, never its content. */
  forms: string[];
  entries: number;
  /** Entries that are plain text instead of an object. */
  texts: number;
  /** Allowlisted names found on the entries. */
  keys: string[];
  /** The most other names found on one entry, never which ones. */
  others: number;
  /** How many entries fail each eligibility check. */
  refused: { item: number; language: number; format: number; url: number };
}

/**
 * Diagnostic only: which allowlisted subtitle names the received metadata contains.
 * `null` means the object itself was missing. Values are never kept.
 */
export interface SubtitleProbe {
  row: string[] | null;
  info: string[] | null;
  /** How many other field names were present, never which ones. */
  others: number;
  subtitles: SubtitleListProbe;
}

function probeHolder(holder: unknown) {
  if (!isObject(holder)) return { found: null, others: 0 };
  const found = SUBTITLE_KEYS.filter((key) => Object.hasOwn(holder, key));
  return { found, others: Object.keys(holder).length - found.length };
}

/** Types a `subtitles` value that is not a list, with the entries it may hold. */
function describeForm(value: unknown): { form: string; rows: unknown[] } {
  if (value === null) return { form: "null", rows: [] };
  if (typeof value === "string") {
    if (!value.trim()) return { form: "texte vide", rows: [] };
    let decoded: unknown;
    try {
      decoded = JSON.parse(value);
    } catch {
      return { form: "texte", rows: [value] };
    }
    if (typeof decoded === "string") return { form: "texte", rows: [decoded] };
    const inner = Array.isArray(decoded)
      ? { form: decoded.length ? "liste" : "liste vide", rows: decoded }
      : describeForm(decoded);
    return { form: `texte JSON ${inner.form}`, rows: inner.rows };
  }
  if (!isObject(value)) {
    return { form: typeof value === "number" ? "nombre" : "booléen", rows: [] };
  }
  // PHP may encode a list as an index-keyed object: not accepted, but worth describing.
  const indexed = toRows(value);
  if (indexed) return { form: "objet indexé", rows: indexed };
  if (!Object.keys(value).length) return { form: "objet vide", rows: [] };
  // A known entry name holding a plain value means the object is itself one entry.
  const single = ENTRY_KEYS.some(
    (key) =>
      Object.hasOwn(value, key) &&
      (value[key] === null || typeof value[key] !== "object"),
  );
  return single
    ? { form: "objet entrée unique", rows: [value] }
    : {
        form: "objet à clés nommées",
        rows: Object.values(value).flatMap((item) => toRows(item) ?? [item]),
      };
}

function probeList(holder: unknown, itemId: Ref): SubtitleListProbe {
  const present = isObject(holder) && Object.hasOwn(holder, "subtitles");
  const value = present ? holder.subtitles : undefined;
  const list = Array.isArray(value);
  const other = present && !list ? describeForm(value) : null;
  const rows: unknown[] = list ? value : (other?.rows ?? []);
  const objects = rows.filter(isObject);
  // A plain text entry could itself be an address, so it is checked as one.
  const checks = rows.map((entry) =>
    checkTextEntry(typeof entry === "string" ? { url: entry } : entry, itemId),
  );
  return {
    list,
    forms: other ? [other.form] : [],
    entries: rows.length,
    texts: rows.filter((entry) => typeof entry === "string").length,
    keys: ENTRY_KEYS.filter((key) =>
      objects.some((entry) => Object.hasOwn(entry, key)),
    ),
    others: objects.reduce(
      (most, entry) =>
        Math.max(
          most,
          Object.keys(entry).filter((key) => !ENTRY_KEYS.includes(key)).length,
        ),
      0,
    ),
    refused: {
      item: checks.filter((check) => !check.item).length,
      language: checks.filter((check) => !check.language).length,
      format: checks.filter((check) => !check.format).length,
      url: checks.filter((check) => !check.url).length,
    },
  };
}

function mergeLists(
  a: SubtitleListProbe,
  b: SubtitleListProbe,
): SubtitleListProbe {
  return {
    list: a.list || b.list,
    forms: [...new Set([...a.forms, ...b.forms])],
    entries: a.entries + b.entries,
    texts: a.texts + b.texts,
    keys: ENTRY_KEYS.filter(
      (key) => a.keys.includes(key) || b.keys.includes(key),
    ),
    others: Math.max(a.others, b.others),
    refused: {
      item: a.refused.item + b.refused.item,
      language: a.refused.language + b.refused.language,
      format: a.refused.format + b.refused.format,
      url: a.refused.url + b.refused.url,
    },
  };
}

/** Structure-only probe of the metadata already received; no value is kept. */
export function subtitleProbe(
  row: unknown,
  info: unknown,
  itemId: Ref,
): SubtitleProbe {
  const a = probeHolder(row);
  const b = probeHolder(info);
  return {
    row: a.found,
    info: b.found,
    others: a.others + b.others,
    subtitles: mergeLists(probeList(row, itemId), probeList(info, itemId)),
  };
}

function mergeNames(a: string[] | null, b: string[] | null) {
  if (a === null) return b;
  if (b === null) return a;
  return SUBTITLE_KEYS.filter((key) => a.includes(key) || b.includes(key));
}

/** Combines the probes of duplicate rows, so a later row's names are not lost. */
export function mergeSubtitleProbes(
  a: SubtitleProbe,
  b: SubtitleProbe,
): SubtitleProbe {
  return {
    row: mergeNames(a.row, b.row),
    info: mergeNames(a.info, b.info),
    others: Math.max(a.others, b.others),
    subtitles: mergeLists(a.subtitles, b.subtitles),
  };
}

function formatList(probe: SubtitleListProbe) {
  const { forms, entries, texts, keys, others, refused } = probe;
  const found = [
    ...(forms.length ? [`hors liste (${forms.join(", ")})`] : []),
    ...(entries ? [`entrées ${entries}`] : probe.list ? ["liste vide"] : []),
  ];
  if (!found.length) return "absent";
  if (!entries) return found.join(", ");
  return `${found.join(", ")}${texts ? ` (texte ${texts})` : ""} [${keys.join(", ") || "aucun"}]${others ? ` +${others} autres` : ""} · refus référence ${refused.item}, langue ${refused.language}, format ${refused.format}, adresse ${refused.url}`;
}

export function formatSubtitleProbe(probe: SubtitleProbe) {
  const names = (found: string[] | null) =>
    found === null ? "absent" : `[${found.join(", ") || "aucun"}]`;
  return `ligne ${names(probe.row)} · info ${names(probe.info)} · autres champs ${probe.others} · subtitles ${formatList(probe.subtitles)}`;
}

function mergeTextSources(a: TextSources, b: TextSources): TextSources {
  if (a.status === "unknown") return b;
  if (b.status === "unknown") return a;
  const eligible = [...a.eligible];
  for (const source of b.eligible) {
    if (
      !eligible.some(
        (known) =>
          known.url === source.url &&
          known.language === source.language &&
          known.format === source.format,
      )
    ) {
      eligible.push(source);
    }
  }
  return {
    status: "listed",
    eligible,
    ineligible: a.ineligible + b.ineligible,
  };
}

export function parseMovieDetails(data: unknown, movieId: Ref): MovieDetails {
  if (!isObject(data)) throw new XtreamError("invalid");
  const info = isObject(data.info) ? data.info : {};
  const movie = isObject(data.movie_data) ? data.movie_data : {};
  const target = toRef(movie.stream_id);
  if (movie.stream_id != null && target !== movieId)
    throw new XtreamError("conflict");
  const details: MovieDetails = {
    id: movieId,
    identityConfirmed: target === movieId,
    name: toText(movie.name) ?? toText(info.name),
    year: toYear(info),
    plot: toText(info.plot) ?? toText(info.description),
    durationSeconds: toDuration(info),
    extension: toExtension(movie.container_extension),
    poster: toSafeUrl(info.movie_image) ?? toSafeUrl(info.cover_big),
    backdrop: toBackdrop(info.backdrop_path),
    textSources: parseTextSources(info, movieId),
    subtitleProbe: subtitleProbe(data.movie_data, data.info, movieId),
  };
  if (
    details.name === null &&
    details.year === null &&
    details.plot === null &&
    details.durationSeconds === null &&
    details.extension === null &&
    details.poster === null &&
    details.backdrop === null &&
    details.textSources.status === "unknown"
  ) {
    throw new XtreamError("invalid");
  }
  return details;
}

function toSeasonNumber(value: unknown): number | null {
  const number = toCount(value);
  return number !== null && number <= 9999 ? number : null;
}

/**
 * A season's episode rows. PHP servers encode a list whose indexes do not start at 0 (a
 * later season grouped out of one global list) as an object keyed by index; its values
 * are the same rows, in index order.
 */
function toRows(group: unknown): unknown[] | null {
  if (Array.isArray(group)) return group;
  if (!isObject(group)) return null;
  const entries = Object.entries(group);
  // Rows are checked one by one later, so one unusable row cannot hide its season.
  if (entries.length === 0 || !entries.every(([key]) => /^\d+$/.test(key)))
    return null;
  return entries
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([, row]) => row);
}

export function parseSeriesDetails(
  data: unknown,
  seriesId: Ref,
): SeriesDetails {
  if (!isObject(data)) throw new XtreamError("invalid");
  const info = isObject(data.info) ? data.info : {};
  const target = toRef(info.series_id);
  if (info.series_id != null && target !== seriesId)
    throw new XtreamError("conflict");

  const declared = Array.isArray(data.seasons) ? data.seasons : null;
  const groups = data.episodes;
  if (!declared && !isObject(groups) && !Array.isArray(groups)) {
    throw new XtreamError("invalid");
  }

  const seasons = new Map<number, Season>();
  const seasonFor = (number: number) => {
    let season = seasons.get(number);
    if (!season) {
      season = { number, name: null, episodes: null };
      seasons.set(number, season);
    }
    return season;
  };

  for (const entry of declared ?? []) {
    const number = isObject(entry) ? toSeasonNumber(entry.season_number) : null;
    if (!isObject(entry) || number === null) continue;
    const season = seasonFor(number);
    season.name ??= toText(entry.name);
    if (toCount(entry.episode_count) === 0) season.episodes ??= [];
  }

  // Episodes arrive grouped by season, as an object keyed by number or as a list of lists.
  const keyed = isObject(groups);
  const grouped: [number | null, unknown[] | null][] = keyed
    ? Object.entries(groups).map(([key, list]) => [
        toSeasonNumber(key),
        toRows(list),
      ])
    : Array.isArray(groups)
      ? groups.map((list) => [null, toRows(list)])
      : [];

  type Home = { episode: Episode; entries: number; conflict: boolean };
  const homes = new Map<Ref, Home>();
  let omittedEpisodes = 0;
  let supplied = declared?.length ?? 0;
  const contradicted = new Set<Ref>();
  for (const [key, list] of grouped) {
    if (!list || (keyed && key === null)) {
      // A malformed group or season key hides its entries, so count at least one.
      const lost = list ? Math.max(list.length, 1) : 1;
      omittedEpisodes += lost;
      supplied += lost;
      continue;
    }
    supplied += list.length;
    // Only an explicitly empty list confirms an empty season; rejected entries leave it unknown.
    if (key !== null && list.length === 0) seasonFor(key).episodes ??= [];
    for (const entry of list) {
      const id = isObject(entry) ? toRef(entry.id) : null;
      const stated = isObject(entry) ? toSeasonNumber(entry.season) : null;
      const number = key ?? stated;
      if (
        !isObject(entry) ||
        id === null ||
        number === null ||
        (stated !== null && stated !== number)
      ) {
        // A row that contradicts its season key makes every row of that reference ambiguous.
        if (id !== null && stated !== null && number !== null)
          contradicted.add(id);
        omittedEpisodes++;
        continue;
      }
      const episode: Episode = {
        id,
        seriesId,
        season: number,
        number: toCount(entry.episode_num),
        title: toText(entry.title),
        extension: toExtension(entry.container_extension),
        // Same checks on both lists: the C5 showed `subtitles` on the row, never in `info`.
        textSources: mergeTextSources(
          parseTextSources(entry.info, id),
          parseTextSources(entry, id),
        ),
        subtitleProbe: subtitleProbe(entry, entry.info, id),
      };
      const home = homes.get(id);
      if (!home) {
        homes.set(id, { episode, entries: 1, conflict: false });
        continue;
      }
      home.entries++;
      const known = home.episode;
      if (
        known.season === episode.season &&
        sameValue(known.number, episode.number) &&
        sameValue(known.title, episode.title) &&
        sameValue(known.extension, episode.extension)
      ) {
        known.number ??= episode.number;
        known.title ??= episode.title;
        known.extension ??= episode.extension;
        known.textSources = mergeTextSources(
          known.textSources,
          episode.textSources,
        );
        known.subtitleProbe = mergeSubtitleProbes(
          known.subtitleProbe,
          episode.subtitleProbe,
        );
      } else {
        // Another season, number, title or file type: the identity is not unambiguous.
        home.conflict = true;
      }
    }
  }

  for (const { episode, entries, conflict } of homes.values()) {
    if (conflict || contradicted.has(episode.id)) omittedEpisodes += entries;
    else (seasonFor(episode.season).episodes ??= []).push(episode);
  }
  const ordered = [...seasons.values()].sort((a, b) => a.number - b.number);
  for (const season of ordered) {
    season.episodes?.sort(
      (a, b) =>
        (a.number ?? Infinity) - (b.number ?? Infinity) ||
        a.id.localeCompare(b.id),
    );
  }
  if (ordered.length === 0 && supplied > 0) {
    throw new XtreamError("invalid");
  }
  return {
    id: seriesId,
    name: toText(info.name),
    plot: toText(info.plot),
    poster: toSafeUrl(info.cover),
    backdrop: toBackdrop(info.backdrop_path),
    seasons: ordered,
    omittedEpisodes,
  };
}

/**
 * Builds a playback address. It contains the credentials: keep it in memory only and never
 * log, persist or display it.
 */
export function streamUrl(
  account: Account,
  kind: "movie" | "series",
  id: Ref,
  extension: string | null,
): string {
  const ext = toExtension(extension);
  if (!ext || toRef(id) !== id) throw new XtreamError("invalid");
  // URL parsers read "." and ".." (even percent-encoded) as path steps, which would
  // send the request elsewhere, so such credentials cannot form a playback address.
  const segment = (value: string) => {
    if (/^\.{1,2}$/.test(value)) throw new XtreamError("invalid");
    try {
      return encodeURIComponent(value);
    } catch {
      throw new XtreamError("invalid");
    }
  };
  const user = segment(account.username);
  const pass = segment(account.password);
  return `${account.server}/${kind}/${user}/${pass}/${id}.${ext}`;
}

export async function getVodCategories(
  account: Account,
  options?: RequestOptions,
) {
  return parseCategories(
    await callAction(account, "get_vod_categories", {}, options),
  );
}

export async function getSeriesCategories(
  account: Account,
  options?: RequestOptions,
) {
  return parseCategories(
    await callAction(account, "get_series_categories", {}, options),
  );
}

/** All movies, or one category's movies when `categoryId` is given. */
export async function getVodStreams(
  account: Account,
  categoryId?: Ref,
  options?: RequestOptions,
) {
  const params: Record<string, string> = categoryId
    ? { category_id: categoryId }
    : {};
  return parseMovies(
    await callAction(account, "get_vod_streams", params, options),
    categoryId != null,
  );
}

export async function getSeries(
  account: Account,
  categoryId?: Ref,
  options?: RequestOptions,
) {
  const params: Record<string, string> = categoryId
    ? { category_id: categoryId }
    : {};
  return parseSeriesList(
    await callAction(account, "get_series", params, options),
    categoryId != null,
  );
}

export async function getVodInfo(
  account: Account,
  movieId: Ref,
  options?: RequestOptions,
) {
  const data = await callAction(
    account,
    "get_vod_info",
    { vod_id: movieId },
    options,
  );
  return parseMovieDetails(data, movieId);
}

export async function getSeriesInfo(
  account: Account,
  seriesId: Ref,
  options?: RequestOptions,
) {
  const data = await callAction(
    account,
    "get_series_info",
    { series_id: seriesId },
    options,
  );
  return parseSeriesDetails(data, seriesId);
}
