// The performance budgets, read from a reading that `pnpm bench:reading --out <file>` wrote:
//   node bench/budgets.mjs bench-results/reading.json [--summary <file.md>]
//
// Four budgets, each a proposal until the package's numbers show it can be held:
// - peak memory under 20 times the input for a dense shape (the worklist item and the SR: many small
//   elements, no Pixel Data), read as @cosyte/bench's `budgetPeakBytes` gives it: the highest call's
//   heap and external memory together, or, for an input under `BENCH_CONTRACT.FLOOR_INPUT_BYTES`
//   (64 KiB), the median call's above the empty-call floor, since the probe's own highest call can
//   cost more than 20 times a 1 KiB input;
// - peak memory under 3 times the input for a large opaque payload (the CT shapes, whose bytes are
//   almost all Pixel Data);
// - a cold import under 15 ms;
// - throughput, in bytes a second, not falling by more than half from a shape's smallest size to its
//   largest.
//
// The reading's peak heap is the V8 heap only. Pixel Data is a Buffer, outside it, so for the CT
// shapes the heap row is the header's cost alone, and the opaque budget is read from the resident
// peak in `pnpm bench:profile`, which counts every byte. Each row also gives the raw peak heap, as
// a multiple of the input, beside the figure the budget reads.
//
// It prints a Markdown table and always exits 0 when it could read the reading: this table is for
// reading, and a finding is a number to act on, not a red check. It exits 2 when it cannot read it.
// The budgets a reading is held to are in bench/budgets.json, judged by `cosyte-bench gate` in
// .github/workflows/bench.yml; they were written from measured readings and differ from the
// proposals above where the package does not hold them (parse then read tags, the cold import).

import { readFileSync, writeFileSync } from "node:fs";

import { BENCH_CONTRACT, budgetPeakBytes, readResults } from "@cosyte/bench";

const DENSE_PEAK_MULTIPLE = 20;
const OPAQUE_PEAK_MULTIPLE = 3;
const COLD_IMPORT_MS = 15;
const THROUGHPUT_KEPT = 0.5;

/** The shape a benchmark measures: the text after the operation's name. */
function shapeOf(benchmark) {
  const at = benchmark.lastIndexOf(": ");
  return at === -1 ? benchmark : benchmark.slice(at + 2);
}

function isOpaque(benchmark) {
  return shapeOf(benchmark) === "CT";
}

/** A case's bytes a second, or why there is none. */
function bytesPerSecond(c) {
  if (c.throughput.status !== "measured") return `skipped (${c.throughput.reason})`;
  return c.throughput.bytesPerSecond ?? "no byte count";
}

function mib(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

/** The empty-call floor's median, or why there is none. */
function floorMedian(reading) {
  const floor = reading.memoryFloor;
  if (floor === undefined || floor === null) return "not measured";
  if (floor.status !== undefined && floor.status !== "measured") return `skipped (${floor.reason})`;
  const median = floor.medianPeakTotalBytes ?? floor.medianPeakHeapBytes;
  return median === undefined ? "not measured" : mib(median);
}

function main(argv) {
  const file = argv[0];
  if (file === undefined) {
    process.stderr.write("usage: node bench/budgets.mjs <reading.json> [--summary <file.md>]\n");
    return 2;
  }
  const summaryAt = argv.indexOf("--summary");
  const summary = summaryAt === -1 ? undefined : argv[summaryAt + 1];
  let doc;
  try {
    doc = readResults(readFileSync(file, "utf8"));
  } catch (error) {
    process.stderr.write(
      `could not read ${file}: ${error instanceof Error ? error.name : "error"}\n`,
    );
    return 2;
  }
  if (doc.kind !== "reading") {
    process.stderr.write(`${file} is a ${doc.kind}, not a reading\n`);
    return 2;
  }
  const { cases, importCost } = doc.reading;
  const lines = [
    "### Budgets",
    "",
    `Peak heap is the highest call's peak above the settled heap, V8 heap only, over one input's bytes. The budget reads \`budgetPeakBytes\`: the highest call's heap and external memory together, or, for an input under ${mib(BENCH_CONTRACT.FLOOR_INPUT_BYTES)}, the median call's above the empty-call floor (median ${floorMedian(doc.reading)}); it is ${String(DENSE_PEAK_MULTIPLE)} times for a dense shape. The CT rows show the header's heap cost alone: their ${String(OPAQUE_PEAK_MULTIPLE)} times budget counts Pixel Data, and is read from the resident peak in the profile.`,
    "",
    "| Benchmark | Size | Input | Peak heap | Heap multiple | Budget figure | Multiple | Budget | Within |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const c of cases) {
    if (c.peak === null || c.bytesPerPass === null) continue;
    const perInput = c.bytesPerPass / c.inputsPerPass;
    if (c.peak.status !== "measured") {
      lines.push(
        `| ${c.benchmark} | ${c.size} | ${mib(perInput)} | skipped (${c.peak.reason}) | n/a | n/a | n/a | | not measured |`,
      );
      continue;
    }
    const heapMultiple = c.peak.peakHeapBytes / perInput;
    const figure = budgetPeakBytes(c) ?? c.peak.peakHeapBytes;
    const multiple = figure / perInput;
    const opaque = isOpaque(c.benchmark);
    const budget = opaque ? "see profile" : `${String(DENSE_PEAK_MULTIPLE)}x`;
    const within = opaque ? "n/a" : multiple < DENSE_PEAK_MULTIPLE ? "yes" : "**no**";
    lines.push(
      `| ${c.benchmark} | ${c.size} | ${mib(perInput)} | ${mib(c.peak.peakHeapBytes)} | ${heapMultiple.toFixed(2)}x | ${mib(figure)} | ${multiple.toFixed(2)}x | ${budget} | ${within} |`,
    );
  }

  lines.push(
    "",
    `Throughput from a shape's smallest size to its largest; the budget keeps at least ${String(THROUGHPUT_KEPT * 100)}% of it.`,
    "",
    "| Benchmark | Smallest | Largest | Bytes/s, smallest | Bytes/s, largest | Kept | Within |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  );
  const byBenchmark = new Map();
  for (const c of cases) {
    const list = byBenchmark.get(c.benchmark) ?? [];
    list.push(c);
    byBenchmark.set(c.benchmark, list);
  }
  for (const [benchmark, list] of byBenchmark) {
    if (list.length < 2) continue;
    const first = list[0];
    const last = list[list.length - 1];
    const small = bytesPerSecond(first);
    const large = bytesPerSecond(last);
    if (typeof small === "string" || typeof large === "string") {
      // A skip is not a pass: the row says what could not be measured.
      const cell = (v) => (typeof v === "string" ? v : `${mib(v)}/s`);
      lines.push(
        `| ${benchmark} | ${first.size} | ${last.size} | ${cell(small)} | ${cell(large)} | n/a | not measured |`,
      );
      continue;
    }
    const kept = large / small;
    lines.push(
      `| ${benchmark} | ${first.size} | ${last.size} | ${mib(small)}/s | ${mib(large)}/s | ${(kept * 100).toFixed(0)}% | ${kept >= THROUGHPUT_KEPT ? "yes" : "**no**"} |`,
    );
  }

  if (importCost !== null) {
    const own = importCost.medianMs - importCost.emptyMedianMs;
    lines.push(
      "",
      `Cold import: median ${importCost.medianMs.toFixed(2)} ms, ${own.toFixed(2)} ms above an empty module's ${importCost.emptyMedianMs.toFixed(2)} ms; budget ${String(COLD_IMPORT_MS)} ms: ${importCost.medianMs < COLD_IMPORT_MS ? "within" : "**over**"}. Loaded ${String(importCost.files.length)} file(s), ${mib(importCost.totalBytes)}, ${mib(importCost.totalGzipBytes)} gzipped.`,
    );
  }
  const text = `${lines.join("\n")}\n`;
  process.stdout.write(text);
  if (summary !== undefined) writeFileSync(summary, text);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
