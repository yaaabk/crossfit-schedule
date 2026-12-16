import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseSchedulePdf } from './schedule-parser';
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
  /** True when the store already had days and the seed changed nothing. */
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

/**
 * Seed a schedule store from the reference PDFs on first start.
 *
 * Files are read in name order and deduplicated by the SHA-256 hash of their
 * bytes. Each unique PDF is parsed and merged through the store as a normal
 * import. A non-empty store is left untouched, and one broken PDF fails alone
 * without writing data or stopping the other files.
 */
export async function seedReferenceSchedules(
  store: ScheduleStore,
  options: SeedReferenceSchedulesOptions = {},
): Promise<SeedResult> {
  if (store.getDays().length > 0) {
    return { skipped: true, imported: [], duplicates: [], failures: [] };
  }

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
    return { skipped: false, imported, duplicates, failures };
  }

  const hashOwner = new Map<string, string>();
  const now = options.now ?? new Date();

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
    } catch (error) {
      failures.push({ fileName, error: errorMessage(error) });
    }
  }

  return { skipped: false, imported, duplicates, failures };
}

export default seedReferenceSchedules;
