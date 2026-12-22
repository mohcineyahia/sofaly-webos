import { expect, test } from "vitest";
import { diagnoseCatalog } from "./diag-catalog.mjs";
import { FAKE_ACCOUNTS, startFakeXtream } from "./fake-xtream.mjs";

test("the owner diagnostic reports only safe structure and app prefix counts", async () => {
  const fake = await startFakeXtream();
  try {
    fake.override("get_vod_streams", (id) => ({
      body:
        id === null
          ? { results: [], "private dynamic key": [] }
          : [
              {
                stream_id: "opaque-example-ref",
                name:
                  id === "01"
                    ? "Étoile synthétique"
                    : "FR - Étoile synthétique",
                title: "Not used by the app",
                tmdb_id: "opaque-tmdb-ref",
                private_dynamic_key: "hidden",
                "https://example.invalid/path": "hidden",
              },
            ],
    }));
    const report = await diagnoseCatalog(
      { server: fake.origin, ...FAKE_ACCOUNTS.a },
      "etoi",
    );
    expect(report.categories).toMatchObject({
      httpStatus: 200,
      topLevel: "array",
      itemCount: 2,
      firstItemFields: { keys: { category_id: "string" } },
    });
    expect(report.full).toMatchObject({
      topLevel: "object",
      itemCount: 2,
      topLevelFields: { keys: { results: "array" }, otherKeyCount: 1 },
      parseError: "invalid",
    });
    expect(report.byCategory.map((row) => row.prefixMatchCount)).toEqual([
      1, 0,
    ]);
    expect(report.byCategory.map((row) => row.wordStartMatchCount)).toEqual([
      1, 1,
    ]);
    expect(report.byCategory[1].nameStarts).toEqual([
      { shape: "AA - A", count: 1 },
    ]);
    expect(report.byCategory[0]).toMatchObject({
      firstItemFields: {
        keys: { name: "string", title: "string", tmdb_id: "string" },
        otherKeyCount: 2,
      },
      name: { exists: true, nonEmpty: true },
      title: { exists: true, nonEmpty: true },
    });
    const output = JSON.stringify(report);
    for (const secret of [
      fake.origin,
      FAKE_ACCOUNTS.a.username,
      FAKE_ACCOUNTS.a.password,
      "opaque-example-ref",
      "opaque-tmdb-ref",
      "synthétique",
      "private dynamic key",
      "private_dynamic_key",
      "example.invalid",
    ])
      expect(output).not.toContain(secret);
  } finally {
    await fake.close();
  }
});
