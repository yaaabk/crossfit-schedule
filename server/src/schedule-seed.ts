import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  PARSER_VERSION,
  parseSchedulePdf,
  type ParsedDay,
  type ParsedSchedule,
} from './schedule-parser';
import type { ImportRecord, ScheduleStore } from './schedule-store';

export interface SkippedDuplicate {
  fileName: string;
  duplicateOf: string;
}

export interface SeedFailure {
  fileName: string;
  error: string;
}

export interface SeedResult {
  /** True when the store already had days at the current parser version and the seed changed nothing. */
  skipped: boolean;
  imported: ImportRecord[];
  duplicates: SkippedDuplicate[];
  failures: SeedFailure[];
}

export interface SeedReferenceSchedulesOptions {
  /** Directory holding the reference PDFs; defaults to `REFERENCE_DIR` or `docs/reference`. */
  referenceDir?: string;
  /** Import time for every record; defaults to the current time. */
  now?: Date;
}

const defaultReferenceDir = join(import.meta.dir, '..', '..', 'docs', 'reference');

function resolveReferenceDir(referenceDir?: string): string {
  if (referenceDir && referenceDir.trim() !== '') return referenceDir;
  const fromEnv = process.env['REFERENCE_DIR'];
  if (fromEnv && fromEnv.trim() !== '') return fromEnv;
  return defaultReferenceDir;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function logFailures(failures: SeedFailure[]): void {
  for (const failure of failures) {
    console.error(`seed: failed ${failure.fileName}: ${failure.error}`);
  }
}

interface ReferenceDocument {
  fileName: string;
  parsed: ParsedSchedule;
}

/**
 * Seed or refresh a schedule store from the reference PDFs.
 *
 * A fresh store imports each unique PDF in name order and writes parser
 * version 3, keeping import history. A store with days at an older parser
 * version parses every unique reference PDF first, then replaces only
 * reference dates not covered by a non-reference import in one atomic write,
 * without adding import records. Any failure during refresh leaves stored
 * days, import history and the parser version unchanged.
 */
export async function seedReferenceSchedules(
  store: ScheduleStore,
  options: SeedReferenceSchedulesOptions = {},
): Promise<SeedResult> {
  const hasDays = store.getDays().length > 0;
  if (hasDays && store.getParserVersion() >= PARSER_VERSION) {
    return { skipped: true, imported: [], duplicates: [], failures: [] };
  }
  const isRefresh = hasDays;

  const referenceDir = resolveReferenceDir(options.referenceDir);
  const imported: ImportRecord[] = [];
  const duplicates: SkippedDuplicate[] = [];
  const failures: SeedFailure[] = [];

  let names: string[];
  try {
    const entries = await readdir(referenceDir, { withFileTypes: true });
    names = entries
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.pdf'))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    failures.push({
      fileName: referenceDir,
      error: `Cannot read reference directory: ${errorMessage(error)}`,
    });
    logFailures(failures);
    return { skipped: false, imported, duplicates, failures };
  }

  const hashOwner = new Map<string, string>();
  const now = options.now ?? new Date();

  if (isRefresh) {
    const documents: ReferenceDocument[] = [];
    for (const fileName of names) {
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await readFile(join(referenceDir, fileName)));
      } catch (error) {
        failures.push({ fileName, error: `Failed to read PDF: ${errorMessage(error)}` });
        continue;
      }

      const hash = createHash('sha256').update(bytes).digest('hex');
      const owner = hashOwner.get(hash);
      if (owner !== undefined) {
        duplicates.push({ fileName, duplicateOf: owner });
        continue;
      }
      hashOwner.set(hash, fileName);

      try {
        const parsed = await parseSchedulePdf(bytes, { fileName });
        if (parsed.days.length === 0) {
          failures.push({ fileName, error: 'No schedule days found in PDF' });
          continue;
        }
        documents.push({ fileName, parsed });
      } catch (error) {
        failures.push({ fileName, error: errorMessage(error) });
      }
    }

    if (failures.length > 0) {
      logFailures(failures);
      return { skipped: false, imported, duplicates, failures };
    }

    const referenceFileNames = new Set(names);
    const adminImports = store
      .getFullSchedule()
      .imports.filter((record) => !referenceFileNames.has(record.fileName));
    const referenceDays = new Map<string, ParsedDay>();
    for (const document of documents) {
      for (const day of document.parsed.days) {
        referenceDays.set(day.date, day);
      }
    }
    const selectedDays = [...referenceDays.values()].filter(
      (day) =>
        !adminImports.some((record) => day.date >= record.firstDate && day.date <= record.lastDate),
    );
    await store.replaceDays(selectedDays, PARSER_VERSION);
    return { skipped: false, imported, duplicates, failures };
  }

  const importedDays: ParsedDay[] = [];
  for (const fileName of names) {
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await readFile(join(referenceDir, fileName)));
    } catch (error) {
      failures.push({ fileName, error: `Failed to read PDF: ${errorMessage(error)}` });
      continue;
    }

    const hash = createHash('sha256').update(bytes).digest('hex');
    const owner = hashOwner.get(hash);
    if (owner !== undefined) {
      duplicates.push({ fileName, duplicateOf: owner });
      continue;
    }
    hashOwner.set(hash, fileName);

    try {
      const parsed = await parseSchedulePdf(bytes, { fileName });
      if (parsed.days.length === 0) {
        failures.push({ fileName, error: 'No schedule days found in PDF' });
        continue;
      }
      const record = await store.mergeImport(parsed, fileName, now);
      imported.push(record);
      importedDays.push(...parsed.days);
    } catch (error) {
      failures.push({ fileName, error: errorMessage(error) });
    }
  }

  if (importedDays.length > 0) {
    await store.replaceDays(importedDays, PARSER_VERSION);
  }
  if (failures.length > 0) logFailures(failures);
  return { skipped: false, imported, duplicates, failures };
}

export default seedReferenceSchedules;
