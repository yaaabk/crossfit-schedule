import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'bun:test';
import { seedReferenceSchedules } from './schedule-seed';
import { ScheduleStore } from './schedule-store';

const tempDirs: string[] = [];

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const referenceDir = join(import.meta.dir, '..', '..', 'docs', 'reference');

describe('reference schedule seed', () => {
  test('imports the four unique PDFs, stores 175 days across the four ranges and skips the duplicate', async () => {
    const store = new ScheduleStore(await tempDir('crossfit-schedule-seed-'));
    const now = new Date('2026-01-01T10:00:00.000Z');

    const result = await seedReferenceSchedules(store, { now });

    expect(result.skipped).toBe(false);
    expect(result.failures).toEqual([]);
    expect(result.duplicates).toEqual([
      { fileName: 'Bull202605.pdf', duplicateOf: 'Bull 202605.pdf' },
    ]);
    expect(
      result.imported.map(({ fileName, firstDate, lastDate, dayCount }) => ({
        fileName,
        firstDate,
        lastDate,
        dayCount,
      })),
    ).toEqual([
      {
        fileName: 'Bull 202602.pdf',
        firstDate: '2026-02-23',
        lastDate: '2026-04-12',
        dayCount: 49,
      },
      {
        fileName: 'Bull 202604.pdf',
        firstDate: '2026-05-25',
        lastDate: '2026-07-05',
        dayCount: 42,
      },
      {
        fileName: 'Bull 202605.pdf',
        firstDate: '2026-07-06',
        lastDate: '2026-08-16',
        dayCount: 42,
      },
      {
        fileName: 'Bull 202607.pdf',
        firstDate: '2026-09-28',
        lastDate: '2026-11-08',
        dayCount: 42,
      },
    ]);

    const schedule = store.getFullSchedule();
    expect(Object.keys(schedule.days)).toHaveLength(175);
    expect(store.getDays()).toHaveLength(175);
    expect(schedule.imports).toHaveLength(4);
    for (const record of result.imported) {
      expect(record.importedAt).toBe('2026-01-01T10:00:00.000Z');
      expect(schedule.imports).toContainEqual(record);
    }
  }, 60_000);

  test('leaves a store with one day unchanged and adds no import record', async () => {
    const store = new ScheduleStore(await tempDir('crossfit-schedule-seed-'));
    await store.mergeImport(
      {
        days: [
          {
            date: '2026-07-06',
            weekday: 'Maandag',
            note: [],
            lessons: [
              {
                name: 'Stored',
                sections: { warmingUp: ['warm'], strength: [], metcon: [] },
              },
            ],
          },
        ],
        warnings: [],
      },
      'stored.pdf',
      '2026-01-01T10:00:00.000Z',
    );
    const before = store.getFullSchedule();

    const result = await seedReferenceSchedules(store);

    expect(result).toEqual({ skipped: true, imported: [], duplicates: [], failures: [] });
    expect(store.getFullSchedule()).toEqual(before);
    expect(store.getDays()).toHaveLength(1);
    expect(store.listImports()).toHaveLength(1);
  });

  test('imports a valid PDF while reporting one broken PDF as a failure', async () => {
    const storeDataDir = await tempDir('crossfit-schedule-seed-');
    const seedDir = await tempDir('crossfit-schedule-seed-ref-');
    await copyFile(join(referenceDir, 'Bull 202605.pdf'), join(seedDir, 'Bull 202605.pdf'));
    await writeFile(join(seedDir, 'Broken 202601.pdf'), '%PDF-1.4 not a real pdf', 'utf8');
    const store = new ScheduleStore(storeDataDir);

    const result = await seedReferenceSchedules(store, { referenceDir: seedDir });

    expect(result.skipped).toBe(false);
    expect(result.imported).toHaveLength(1);
    expect(result.imported[0]).toMatchObject({
      fileName: 'Bull 202605.pdf',
      firstDate: '2026-07-06',
      lastDate: '2026-08-16',
      dayCount: 42,
    });
    expect(result.duplicates).toEqual([]);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0].fileName).toBe('Broken 202601.pdf');
    expect(result.failures[0].error.length).toBeGreaterThan(0);

    const schedule = store.getFullSchedule();
    expect(Object.keys(schedule.days)).toHaveLength(42);
    expect(schedule.imports.map((record) => record.fileName)).toEqual(['Bull 202605.pdf']);
  }, 60_000);

  test('reports a missing reference directory as a failure and writes no data', async () => {
    const store = new ScheduleStore(await tempDir('crossfit-schedule-seed-'));
    const missingDir = join(await tempDir('crossfit-schedule-seed-'), 'missing');

    const result = await seedReferenceSchedules(store, { referenceDir: missingDir });

    expect(result.skipped).toBe(false);
    expect(result.imported).toEqual([]);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0].fileName).toBe(missingDir);
    expect(store.getFullSchedule()).toEqual({ days: {}, imports: [] });
  });

  test('uses REFERENCE_DIR when no referenceDir option is given', async () => {
    const store = new ScheduleStore(await tempDir('crossfit-schedule-seed-'));
    const missingDir = join(await tempDir('crossfit-schedule-seed-'), 'env-missing');
    const previous = process.env['REFERENCE_DIR'];
    process.env['REFERENCE_DIR'] = missingDir;
    try {
      const result = await seedReferenceSchedules(store);

      expect(result.failures).toHaveLength(1);
      expect(result.failures[0].fileName).toBe(missingDir);
    } finally {
      if (previous === undefined) delete process.env['REFERENCE_DIR'];
      else process.env['REFERENCE_DIR'] = previous;
    }
  });
});
