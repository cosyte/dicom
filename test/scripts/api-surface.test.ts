/**
 * The export-surface records under `release/` agree with a fresh build of the declarations, one
 * record per entry point, and the check names a drift without rewriting anything.
 *
 * The declarations are built by the real `tsup` with this repository's config into a throwaway
 * directory, so the test never reads a `dist/` left over from another run and never clobbers one.
 * The check is the shared `cosyte-api-surface` bin, started with the running runtime rather than
 * through `node_modules/.bin`, which on Windows is a shell script a subprocess cannot start
 * without a shell.
 *
 * SECURITY: every subprocess call uses spawnSync with array args. No exec, no shell form.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { UNDER_BUN, UNDER_DENO } from "../_helpers/run-script.js";

const REPO_ROOT = join(import.meta.dirname, "..", "..");
/** A build plus a check are well over the suite's default timeout. */
const TIMEOUT = 180_000;

/** Each entry point, with the declarations it builds and the record that holds them. */
const ENTRIES = [
  { entry: "index", declarations: "index.d.ts", record: "public-api.json" },
  { entry: "arbitraries", declarations: "arbitraries.d.ts", record: "public-api-arbitraries.json" },
].map((e) => ({ ...e, record: join(REPO_ROOT, "release", e.record) }));

/** The module a package's bin runs, read from its own `package.json` `bin` field. */
function binOf(manifestPath: string, name: string): string {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    bin?: Record<string, string>;
  };
  const entry = manifest.bin?.[name];
  if (entry === undefined) throw new Error(`${manifestPath} declares no ${name} bin`);
  return join(dirname(manifestPath), entry);
}

const requireHere = createRequire(import.meta.url);

/** The `tsup` that `pnpm build` runs, from `@cosyte/process`, which owns the build tool. */
function tsupBin(): string {
  const fromProcess = createRequire(requireHere.resolve("@cosyte/process/package.json"));
  return binOf(fromProcess.resolve("tsup/package.json"), "tsup");
}

/**
 * The shared check, `cosyte-api-surface` from `@cosyte/script-utils`, whose `exports` map does not
 * publish its `package.json`, so the manifest is read from where pnpm links it.
 */
function apiSurfaceBin(): string {
  const manifest = join(REPO_ROOT, "node_modules", "@cosyte", "script-utils", "package.json");
  return binOf(manifest, "cosyte-api-surface");
}

/** Run the check for one entry point against the fresh build, with a record of its own choice. */
function check(
  entry: string,
  declarations: string,
  record: string,
): { status: number | null; output: string } {
  const r = spawnSync(
    process.execPath,
    [
      apiSurfaceBin(),
      "--entry",
      entry,
      "--declarations",
      join(out, declarations),
      "--inventory",
      record,
    ],
    { cwd: REPO_ROOT, encoding: "utf8", timeout: TIMEOUT },
  );
  return { status: r.status, output: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

let out: string;

// Skipped under Deno and Bun, whose runtime would run tsup's build and the check in place of
// Node. The records describe the same declarations on every runtime, and this runs under Node.js
// in every `verify` job.
describe.skipIf(UNDER_DENO || UNDER_BUN)("the export-surface records", () => {
  beforeAll(() => {
    // Resolved, because on macOS the temporary directory is reached through a symbolic link.
    out = realpathSync(mkdtempSync(join(tmpdir(), "dicom-api-surface-")));
    const build = spawnSync(process.execPath, [tsupBin(), "--out-dir", out], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      timeout: TIMEOUT,
    });
    expect(build.status, `${build.stdout ?? ""}${build.stderr ?? ""}`).toBe(0);
  }, TIMEOUT);

  afterAll(() => {
    rmSync(out, { recursive: true, force: true });
  });

  for (const { entry, declarations, record } of ENTRIES) {
    it(`match a fresh build of the ${entry} entry point`, { timeout: TIMEOUT }, () => {
      const r = check(entry, declarations, record);
      expect(r.status, r.output).toBe(0);
    });
  }

  it("NEGATIVE CONTROL: name a drift and rewrite nothing", { timeout: TIMEOUT }, () => {
    const first = ENTRIES[0];
    if (first === undefined) throw new Error("no entry point to check");
    const { entry, declarations, record } = first;
    const parsed = JSON.parse(readFileSync(record, "utf8")) as {
      exports: { name: string }[];
      exportCount: number;
    };
    const [dropped, ...kept] = parsed.exports;
    const copy = join(out, "drifted.json");
    const drifted = `${JSON.stringify({ ...parsed, exports: kept, exportCount: kept.length }, null, 2)}\n`;
    writeFileSync(copy, drifted);
    const r = check(entry, declarations, copy);
    expect(r.status, r.output).toBe(1);
    expect(r.output).toContain(dropped?.name ?? "<none>");
    expect(readFileSync(copy, "utf8")).toBe(drifted);
  });
});
