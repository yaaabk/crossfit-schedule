import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import type { ParsedDay } from './schedule-parser';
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

function parsedDay(date: string, names: string[]): ParsedDay {
  return {
    date,
    weekday: 'Maandag',
    note: [],
    lessons: names.map((name) => ({
      name,
      sections: {
        warmingUp: [`${name} warm-up`],
        strength: [],
        metcon: [],
      },
    })),
  };
}

describe('reference schedule seed', () => {
  test('imports the five unique PDFs, stores 217 days at parser version 3 and keeps import history', async () => {
    const dataDir = await tempDir('crossfit-schedule-seed-');
    const store = new ScheduleStore(dataDir);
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
      {
        fileName: 'Bull_202701.pdf',
        firstDate: '2026-12-21',
        lastDate: '2027-01-31',
        dayCount: 42,
      },
    ]);

    const schedule = store.getFullSchedule();
    expect(schedule.parserVersion).toBe(3);
    expect(Object.keys(schedule.days)).toHaveLength(217);
    expect(store.getDays()).toHaveLength(217);
    expect(schedule.imports).toHaveLength(5);
    for (const record of result.imported) {
      expect(record.importedAt).toBe('2026-01-01T10:00:00.000Z');
      expect(schedule.imports).toContainEqual(record);
    }
    expect(new ScheduleStore(dataDir).getParserVersion()).toBe(3);
  }, 60_000);

  test('a second seed run with version 3 skips and changes nothing', async () => {
    const store = new ScheduleStore(await tempDir('crossfit-schedule-seed-'));
    await seedReferenceSchedules(store, { now: new Date('2026-01-01T10:00:00.000Z') });
    const before = store.getFullSchedule();

    const result = await seedReferenceSchedules(store, {
      now: new Date('2026-02-01T10:00:00.000Z'),
    });

    expect(result).toEqual({ skipped: true, imported: [], duplicates: [], failures: [] });
    expect(store.getFullSchedule()).toEqual(before);
    expect(store.getDays()).toHaveLength(217);
    expect(store.listImports()).toHaveLength(5);
  }, 60_000);

  test('refreshes a version 2 store, adds the new reference days and keeps admin-covered days', async () => {
    const store = new ScheduleStore(await tempDir('crossfit-schedule-seed-'));
    const now = new Date('2026-01-01T10:00:00.000Z');
    await store.mergeImport(
      { days: [parsedDay('2026-07-06', ['Old reference'])], warnings: [] },
      'Bull 202605.pdf',
      now,
    );
    await store.mergeImport(
      { days: [parsedDay('2026-07-15', ['Admin day'])], warnings: [] },
      'admin-override.pdf',
      now,
    );
    const adminDays: ParsedDay[] = [];
    for (let day = 1; day <= 20; day++) {
      adminDays.push(parsedDay(`2026-12-${String(day).padStart(2, '0')}`, ['Admin day']));
    }
    await store.mergeImport({ days: adminDays, warnings: [] }, '202608.pdf', now);
    await store.replaceDays([], 2);
    const importsBefore = store.getFullSchedule().imports;
    expect(store.getParserVersion()).toBe(2);

    const result = await seedReferenceSchedules(store, {
      referenceDir,
      now: new Date('2026-02-01T10:00:00.000Z'),
    });

    expect(result.skipped).toBe(false);
    expect(result.imported).toEqual([]);
    expect(result.failures).toEqual([]);
    expect(result.duplicates).toEqual([
      { fileName: 'Bull202605.pdf', duplicateOf: 'Bull 202605.pdf' },
    ]);

    const schedule = store.getFullSchedule();
    expect(schedule.parserVersion).toBe(3);
    expect(store.getParserVersion()).toBe(3);
    expect(schedule.imports).toEqual(importsBefore);
    expect(Object.keys(schedule.days)).toHaveLength(237);
    expect(store.getDay('2026-07-06')?.lessons.map((lesson) => lesson.name)).toEqual([
      'CrossFit',
      'CrossFit 101',
      'Boxing Class',
      'HyCross',
    ]);
    expect(store.getDay('2026-07-06')?.lessons[3].sections.metcon).toContain(
      '- 20 DB in Neck Alternating Lunges',
    );
    expect(store.getDay('2026-07-15')?.lessons.map((lesson) => lesson.name)).toEqual(['Admin day']);
    for (const date of ['2026-12-01', '2026-12-20']) {
      expect(store.getDay(date)?.lessons.map((lesson) => lesson.name)).toEqual(['Admin day']);
    }
    expect(store.getDay('2026-12-21')?.lessons.map((lesson) => lesson.name)).toEqual([
      'CrossFit',
      'CrossFit 101',
      'Boxing Class',
      'HyCross',
    ]);
    expect(store.getDay('2027-01-31')?.lessons.map((lesson) => lesson.name)).toEqual([
      'Strongman',
      'Strongman101',
    ]);
  }, 60_000);

  test('a broken reference PDF during refresh leaves stored days, imports and parser version unchanged', async () => {
    const store = new ScheduleStore(await tempDir('crossfit-schedule-seed-'));
    await store.mergeImport(
      { days: [parsedDay('2026-07-06', ['Stored'])], warnings: [] },
      'Bull 202605.pdf',
      '2026-01-01T10:00:00.000Z',
    );
    const before = store.getFullSchedule();
    expect(before.parserVersion).toBe(1);

    const seedDir = await tempDir('crossfit-schedule-seed-ref-');
    await copyFile(join(referenceDir, 'Bull 202605.pdf'), join(seedDir, 'Bull 202605.pdf'));
    await writeFile(join(seedDir, 'Broken 202601.pdf'), '%PDF-1.4 not a real pdf', 'utf8');

    const errorSpy = spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const result = await seedReferenceSchedules(store, { referenceDir: seedDir });

      expect(result.skipped).toBe(false);
      expect(result.imported).toEqual([]);
      expect(result.failures).toHaveLength(1);
      expect(result.failures[0].fileName).toBe('Broken 202601.pdf');
      expect(result.failures[0].error.length).toBeGreaterThan(0);
      expect(
        errorSpy.mock.calls.some((call) => String(call[0]).includes('Broken 202601.pdf')),
      ).toBe(true);
      expect(store.getFullSchedule()).toEqual(before);
      expect(store.getParserVersion()).toBe(1);
    } finally {
      errorSpy.mockRestore();
    }
  }, 60_000);

  test('a fresh seed imports a valid PDF while reporting one broken PDF as a failure', async () => {
    const storeDataDir = await tempDir('crossfit-schedule-seed-');
    const seedDir = await tempDir('crossfit-schedule-seed-ref-');
    await copyFile(join(referenceDir, 'Bull 202605.pdf'), join(seedDir, 'Bull 202605.pdf'));
    await writeFile(join(seedDir, 'Broken 202601.pdf'), '%PDF-1.4 not a real pdf', 'utf8');
    const store = new ScheduleStore(storeDataDir);

    const errorSpy = spyOn(console, 'error').mockImplementation(() => undefined);
    try {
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
      expect(errorSpy).toHaveBeenCalled();

      const schedule = store.getFullSchedule();
      expect(schedule.parserVersion).toBe(3);
      expect(Object.keys(schedule.days)).toHaveLength(42);
      expect(schedule.imports.map((record) => record.fileName)).toEqual(['Bull 202605.pdf']);
    } finally {
      errorSpy.mockRestore();
    }
  }, 60_000);

  test('reports a missing reference directory as a failure and writes no data', async () => {
    const store = new ScheduleStore(await tempDir('crossfit-schedule-seed-'));
    const missingDir = join(await tempDir('crossfit-schedule-seed-'), 'missing');

    const errorSpy = spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const result = await seedReferenceSchedules(store, { referenceDir: missingDir });

      expect(result.skipped).toBe(false);
      expect(result.imported).toEqual([]);
      expect(result.failures).toHaveLength(1);
      expect(result.failures[0].fileName).toBe(missingDir);
      expect(store.getFullSchedule()).toEqual({ days: {}, imports: [], parserVersion: 1 });
    } finally {
      errorSpy.mockRestore();
    }
  });

  test('uses REFERENCE_DIR when no referenceDir option is given', async () => {
    const store = new ScheduleStore(await tempDir('crossfit-schedule-seed-'));
    const missingDir = join(await tempDir('crossfit-schedule-seed-'), 'env-missing');
    const previous = process.env['REFERENCE_DIR'];
    process.env['REFERENCE_DIR'] = missingDir;
    const errorSpy = spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const result = await seedReferenceSchedules(store);

      expect(result.failures).toHaveLength(1);
      expect(result.failures[0].fileName).toBe(missingDir);
    } finally {
      errorSpy.mockRestore();
      if (previous === undefined) delete process.env['REFERENCE_DIR'];
      else process.env['REFERENCE_DIR'] = previous;
    }
  });
});
