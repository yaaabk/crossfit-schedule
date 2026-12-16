import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import type { ParsedDay, ParsedLesson } from './schedule-parser';
import { ScheduleStore } from './schedule-store';

const tempDirs: string[] = [];

async function tempDataDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'crossfit-schedule-store-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function lesson(name: string): ParsedLesson {
  return {
    name,
    sections: {
      warmingUp: [`${name} warming up`],
      strength: [`${name} strength`],
      metcon: [`${name} metcon`],
    },
  };
}

function parsedDay(date: string, names: string[], note: string[] = []): ParsedDay {
  return { date, weekday: 'Maandag', note, lessons: names.map(lesson) };
}

describe('schedule store', () => {
  test('starts empty for a missing schedule file and returns an empty week of seven days', async () => {
    const store = new ScheduleStore(await tempDataDir());

    expect(store.getFullSchedule()).toEqual({ days: {}, imports: [], parserVersion: 1 });
    expect(store.getParserVersion()).toBe(1);
    // A Wednesday resolves to the Monday of its week.
    expect(store.getWeek('2026-07-08')).toEqual({
      weekStart: '2026-07-06',
      days: [
        { date: '2026-07-06', lessons: [] },
        { date: '2026-07-07', lessons: [] },
        { date: '2026-07-08', lessons: [] },
        { date: '2026-07-09', lessons: [] },
        { date: '2026-07-10', lessons: [] },
        { date: '2026-07-11', lessons: [] },
        { date: '2026-07-12', lessons: [] },
      ],
    });
  });

  test('rejects malformed week dates', async () => {
    const store = new ScheduleStore(await tempDataDir());

    expect(() => store.getWeek('2026-02-30')).toThrow('Invalid calendar date');
    expect(() => store.getWeek('not-a-date')).toThrow('Invalid calendar date');
  });

  test('a second import replaces overlapping dates and keeps other dates', async () => {
    const store = new ScheduleStore(await tempDataDir());

    const first = await store.mergeImport(
      {
        days: [parsedDay('2026-07-06', ['Old']), parsedDay('2026-07-07', ['Keep me'])],
        warnings: [],
      },
      'first.pdf',
      '2026-01-01T10:00:00.000Z',
    );
    expect(first).toEqual({
      fileName: 'first.pdf',
      importedAt: '2026-01-01T10:00:00.000Z',
      firstDate: '2026-07-06',
      lastDate: '2026-07-07',
      dayCount: 2,
      lessonCount: 2,
    });

    await store.mergeImport(
      { days: [parsedDay('2026-07-06', ['New'], ['Gym closed'])], warnings: [] },
      'second.pdf',
      '2026-01-02T10:00:00.000Z',
    );

    const week = store.getWeek('2026-07-06');
    expect(week.days[0]).toEqual({
      date: '2026-07-06',
      note: ['Gym closed'],
      lessons: [lesson('New')],
    });
    expect(week.days[1]).toEqual({
      date: '2026-07-07',
      lessons: [lesson('Keep me')],
    });
    expect(Object.keys(store.getFullSchedule().days)).toEqual(['2026-07-06', '2026-07-07']);
  });

  test('lists imports newest first with file name, date range, counts and import time', async () => {
    const store = new ScheduleStore(await tempDataDir());

    await store.mergeImport(
      { days: [parsedDay('2026-07-06', ['A'])], warnings: [] },
      'older.pdf',
      '2026-01-01T10:00:00.000Z',
    );
    await store.mergeImport(
      { days: [parsedDay('2026-07-07', ['B', 'C'])], warnings: [] },
      'newer.pdf',
      '2026-01-02T10:00:00.000Z',
    );

    expect(store.listImports()).toEqual([
      {
        fileName: 'newer.pdf',
        importedAt: '2026-01-02T10:00:00.000Z',
        firstDate: '2026-07-07',
        lastDate: '2026-07-07',
        dayCount: 1,
        lessonCount: 2,
      },
      {
        fileName: 'older.pdf',
        importedAt: '2026-01-01T10:00:00.000Z',
        firstDate: '2026-07-06',
        lastDate: '2026-07-06',
        dayCount: 1,
        lessonCount: 1,
      },
    ]);
  });

  test('a new store instance reloads the saved days from a temp DATA_DIR', async () => {
    const dataDir = await tempDataDir();
    const previousDataDir = process.env['DATA_DIR'];
    process.env['DATA_DIR'] = dataDir;
    try {
      const first = new ScheduleStore();
      await first.mergeImport(
        {
          days: [
            parsedDay('2026-07-06', ['CrossFit'], ['Holiday']),
            parsedDay('2026-07-08', ['HyCross']),
          ],
          warnings: [],
        },
        'schedule.pdf',
        '2026-01-01T10:00:00.000Z',
      );

      const reloaded = new ScheduleStore();
      expect(reloaded.getFullSchedule()).toEqual(first.getFullSchedule());
      expect(reloaded.getWeek('2026-07-06').days[0]).toEqual({
        date: '2026-07-06',
        note: ['Holiday'],
        lessons: [lesson('CrossFit')],
      });
      expect(reloaded.listImports()).toHaveLength(1);

      // The atomic save leaves only schedule.json behind, never a temp file.
      expect(await readdir(dataDir)).toEqual(['schedule.json']);
      const saved = JSON.parse(await readFile(join(dataDir, 'schedule.json'), 'utf8')) as {
        days: Record<string, unknown>;
        imports: unknown[];
        parserVersion: number;
      };
      expect(Object.keys(saved.days)).toEqual(['2026-07-06', '2026-07-08']);
      expect(saved.imports).toHaveLength(1);
      expect(saved.parserVersion).toBe(1);
      expect(reloaded.getParserVersion()).toBe(1);
    } finally {
      if (previousDataDir === undefined) delete process.env['DATA_DIR'];
      else process.env['DATA_DIR'] = previousDataDir;
    }
  });

  test('loads a missing parserVersion as version 1 and atomically replaces selected days with a new version', async () => {
    const dataDir = await tempDataDir();
    const store = new ScheduleStore(dataDir);
    await store.mergeImport(
      {
        days: [parsedDay('2026-07-06', ['Old'], ['Keep note'])],
        warnings: [],
      },
      'reference.pdf',
      '2026-01-01T10:00:00.000Z',
    );
    const filePath = join(dataDir, 'schedule.json');
    const legacy = JSON.parse(await readFile(filePath, 'utf8')) as Record<string, unknown>;
    delete legacy['parserVersion'];
    await writeFile(filePath, `${JSON.stringify(legacy, null, 2)}\n`, 'utf8');

    const loaded = new ScheduleStore(dataDir);
    expect(loaded.getParserVersion()).toBe(1);
    expect(loaded.getFullSchedule().parserVersion).toBe(1);

    await loaded.replaceDays([parsedDay('2026-07-07', ['New'], ['Replacement note'])], 2);

    expect(loaded.getParserVersion()).toBe(2);
    expect(loaded.getFullSchedule().parserVersion).toBe(2);
    expect(loaded.getFullSchedule().imports).toHaveLength(1);
    expect(loaded.getDay('2026-07-06')).toEqual({
      date: '2026-07-06',
      note: ['Keep note'],
      lessons: [lesson('Old')],
    });
    expect(loaded.getDay('2026-07-07')).toEqual({
      date: '2026-07-07',
      note: ['Replacement note'],
      lessons: [lesson('New')],
    });

    const reloaded = new ScheduleStore(dataDir);
    expect(reloaded.getFullSchedule()).toEqual(loaded.getFullSchedule());
    const saved = JSON.parse(await readFile(filePath, 'utf8')) as {
      days: Record<string, unknown>;
      imports: unknown[];
      parserVersion: number;
    };
    expect(Object.keys(saved.days)).toEqual(['2026-07-06', '2026-07-07']);
    expect(saved.imports).toHaveLength(1);
    expect(saved.parserVersion).toBe(2);
    expect(await readdir(dataDir)).toEqual(['schedule.json']);
  });

  test('a corrupt schedule file logs an error and starts empty', async () => {
    const dataDir = await tempDataDir();
    await writeFile(join(dataDir, 'schedule.json'), '{not json', 'utf8');

    const errorSpy = spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const store = new ScheduleStore(dataDir);
      expect(store.getFullSchedule()).toEqual({ days: {}, imports: [], parserVersion: 1 });
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(String(errorSpy.mock.calls[0]?.[0])).toContain('schedule.json');
    } finally {
      errorSpy.mockRestore();
    }
  });
});
