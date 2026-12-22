import process from "node:process";
import { parseCategories, parseMovies } from "../src/api/catalog.ts";
import { XtreamError } from "../src/api/errors.ts";
import {
  commonStarts,
  matchesTitlePrefix,
  matchesWordStart,
  normalizeTitle,
} from "../src/api/title-prefix.ts";
import { callAction, parseServer } from "../src/api/xtream.ts";

// Provider-controlled keys can themselves contain titles, references or secrets.
const FIELDS = [
  "name",
  "title",
  "display_name",
  "stream_display_name",
  "movie_name",
  "stream_id",
  "id",
  "category_id",
  "category_ids",
  "category_name",
  "parent_id",
  "container_extension",
  "stream_icon",
  "num",
  "stream_type",
  "added",
  "rating",
  "rating_5based",
  "data",
  "results",
  "items",
  "movies",
  "streams",
  "categories",
  "status",
  "error",
  "message",
];

function type(value) {
  return Array.isArray(value)
    ? "array"
    : value === null
      ? "null"
      : typeof value;
}

function structure(record) {
  if (type(record) !== "object") return null;
  const fields = FIELDS.filter((key) => Object.hasOwn(record, key));
  // Unlisted snake_case keys look like schema fields; anything else stays a count.
  const schema = Object.keys(record).filter(
    (key) => !FIELDS.includes(key) && /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(key),
  );
  return {
    keys: Object.fromEntries(fields.map((key) => [key, type(record[key])])),
    schemaKeys: Object.fromEntries(
      schema.map((key) => [key, type(record[key])]),
    ),
    otherKeyCount: Object.keys(record).length - fields.length - schema.length,
  };
}

function field(record, key) {
  const exists = type(record) === "object" && Object.hasOwn(record, key);
  const value = exists ? record[key] : null;
  return {
    exists,
    nonEmpty:
      typeof value === "string" ? value.trim().length > 0 : value != null,
  };
}

async function inspect(account, action, category, query, fetchImpl) {
  let httpStatus = null;
  let raw;
  try {
    raw = await callAction(
      account,
      action,
      category === undefined ? {} : { category_id: category },
      {
        fetch: async (...args) => {
          const response = await fetchImpl(...args);
          httpStatus = response.status;
          return response;
        },
      },
    );
  } catch (error) {
    if (!(error instanceof XtreamError)) throw error;
    return { report: { httpStatus, error: error.kind } };
  }
  const topLevel = type(raw);
  const items =
    topLevel === "array"
      ? raw
      : topLevel === "object"
        ? Object.values(raw)
        : [];
  const first = items[0];
  const report = {
    httpStatus,
    topLevel,
    itemCount: items.length,
    ...(topLevel === "object" ? { topLevelFields: structure(raw) } : {}),
    firstItemType: items.length ? type(first) : null,
    firstItemFields: structure(first),
    name: field(first, "name"),
    title: field(first, "title"),
  };
  if (action === "get_vod_streams") {
    try {
      const { items: movies } = parseMovies(raw, category !== undefined);
      report.parsedCount = movies.length;
      const names = movies.map(({ name }) => name ?? "");
      report.prefixMatchCount = names.filter((name) =>
        matchesTitlePrefix(normalizeTitle(name), query),
      ).length;
      report.wordStartMatchCount = names.filter((name) =>
        matchesWordStart(normalizeTitle(name), query),
      ).length;
      report.nameStarts = commonStarts(names);
    } catch (error) {
      if (!(error instanceof XtreamError)) throw error;
      report.parseError = error.kind;
    }
  }
  return { raw, report };
}

export async function diagnoseCatalog(
  account,
  prefix,
  fetchImpl = globalThis.fetch,
) {
  const query = normalizeTitle(prefix);
  const categories = await inspect(
    account,
    "get_vod_categories",
    undefined,
    query,
    fetchImpl,
  );
  const full = await inspect(
    account,
    "get_vod_streams",
    undefined,
    query,
    fetchImpl,
  );
  let refs = [];
  if (Array.isArray(categories.raw)) {
    try {
      refs = parseCategories(categories.raw)
        .items.slice(0, 2)
        .map(({ id }) => id);
    } catch (error) {
      if (!(error instanceof XtreamError)) throw error;
      categories.report.parseError = error.kind;
    }
  }
  const byCategory = [];
  for (const ref of refs) {
    const { report } = await inspect(
      account,
      "get_vod_streams",
      ref,
      query,
      fetchImpl,
    );
    byCategory.push(report);
  }
  return { categories: categories.report, full: full.report, byCategory };
}

if (import.meta.main) {
  try {
    const server = parseServer(process.env.SOFALY_DIAG_SERVER ?? "");
    const username = process.env.SOFALY_DIAG_USERNAME;
    const password = process.env.SOFALY_DIAG_PASSWORD;
    const prefix = process.argv[2] ?? process.env.SOFALY_DIAG_PREFIX ?? "";
    if (!server || !username || !password || !normalizeTitle(prefix)) {
      process.stderr.write(
        "Set SOFALY_DIAG_SERVER, SOFALY_DIAG_USERNAME, SOFALY_DIAG_PASSWORD and a prefix argument or SOFALY_DIAG_PREFIX.\n",
      );
      process.exitCode = 1;
    } else {
      const report = await diagnoseCatalog(
        { server, username, password },
        prefix,
      );
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    }
  } catch {
    process.stderr.write(
      "Catalog diagnostic failed without printing provider data.\n",
    );
    process.exitCode = 1;
  }
}
