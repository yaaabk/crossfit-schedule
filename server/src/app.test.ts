import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'bun:test';
import { app, cacheControlForPath, createApp, MAX_IMPORT_BYTES } from './app';
import type { ParsedSchedule } from './schedule-parser';
import { seedReferenceSchedules } from './schedule-seed';
import { ScheduleStore, type ScheduleWeek } from './schedule-store';

const tempDirs: string[] = [];

async function tempDataDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'crossfit-schedule-api-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeApp(): Promise<{ store: ScheduleStore; api: ReturnType<typeof createApp> }> {
  const store = new ScheduleStore(await tempDataDir());
  return { store, api: createApp(store) };
}

async function makeAppWithStoredDay(): Promise<{
  store: ScheduleStore;
  api: ReturnType<typeof createApp>;
}> {
  const made = await makeApp();
  await made.store.mergeImport(
    {
      days: [
        {
          date: '2026-07-06',
          weekday: 'Maandag',
          note: [],
          lessons: [
            {
              name: 'Stored',
              sections: { warmingUp: ['warm'], strength: [], metcon: ['work'] },
            },
          ],
        },
      ],
      warnings: [],
    },
    'stored.pdf',
    '2026-01-01T10:00:00.000Z',
  );
  return made;
}

const referenceDir = join(import.meta.dir, '..', '..', 'docs', 'reference');
const samplePdfPath = join(referenceDir, 'Bull 202605.pdf');
const januaryPdfPath = join(referenceDir, 'Bull_202701.pdf');
let sampleBytesPromise: Promise<Uint8Array> | undefined;
let januaryBytesPromise: Promise<Uint8Array> | undefined;

function samplePdfBytes(): Promise<Uint8Array> {
  sampleBytesPromise ??= readFile(samplePdfPath).then((bytes) => new Uint8Array(bytes));
  return sampleBytesPromise;
}

function januaryPdfBytes(): Promise<Uint8Array> {
  januaryBytesPromise ??= readFile(januaryPdfPath).then((bytes) => new Uint8Array(bytes));
  return januaryBytesPromise;
}

async function uploadFile(api: ReturnType<typeof createApp>, file: File): Promise<Response> {
  const form = new FormData();
  form.append('file', file);
  return api.request('/api/admin/import', { method: 'POST', body: form });
}

/** A minimal valid one-page PDF whose text contains no schedule dates. */
function minimalPdf(text: string): Uint8Array {
  const content = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefPosition = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPosition}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

describe('cache headers', () => {
  test('chooses the cache header for each response path', () => {
    expect(cacheControlForPath('/health')).toBe('no-store');
    expect(cacheControlForPath('/api')).toBe('no-store');
    expect(cacheControlForPath('/api/hello')).toBe('no-store');
    expect(cacheControlForPath('/api/schedule/week')).toBe('no-store');
    expect(cacheControlForPath('/')).toBe('no-store');
    expect(cacheControlForPath('/index.html')).toBe('no-store');
    expect(cacheControlForPath('/_app/immutable/entry/app.abc123.js')).toBe(
      'public, max-age=31536000, immutable',
    );
    expect(cacheControlForPath('/_app/immutable/assets/app.abc123.css')).toBe(
      'public, max-age=31536000, immutable',
    );
    expect(cacheControlForPath('/manifest.webmanifest')).toBe('no-cache');
    expect(cacheControlForPath('/favicon.svg')).toBe('no-cache');
    expect(cacheControlForPath('/robots.txt')).toBe('no-cache');
    expect(cacheControlForPath('/icons/icon-192.png')).toBe('no-cache');
  });

  test('sets no-store on health and API responses', async () => {
    for (const path of [
      '/health',
      '/api/hello',
      '/api/does-not-exist',
      '/api/schedule/week?week=2026-07-06',
    ]) {
      const response = await app.request(path);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
  });
});

describe('crossfit-schedule API', () => {
  test('reports health', async () => {
    const response = await app.request('/health');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  test('greets the project by name', async () => {
    const response = await app.request('/api/hello');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: 'Hello from crossfit-schedule' });
  });

  test('answers an unknown API route with a JSON 404, not the SPA shell', async () => {
    const response = await app.request('/api/does-not-exist');

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Not found' });
  });
});

describe('schedule week API', () => {
  test('returns an empty week of seven days for an empty store', async () => {
    const { api } = await makeApp();

    const response = await api.request('/api/schedule/week?week=2026-07-06');

    expect(response.status).toBe(200);
    const body = (await response.json()) as ScheduleWeek;
    expect(body.weekStart).toBe('2026-07-06');
    expect(body.days).toHaveLength(7);
    expect(body.days.map((day) => day.date)).toEqual([
      '2026-07-06',
      '2026-07-07',
      '2026-07-08',
      '2026-07-09',
      '2026-07-10',
      '2026-07-11',
      '2026-07-12',
    ]);
    for (const day of body.days) {
      expect(day.lessons).toEqual([]);
      expect(day.note).toBeUndefined();
    }
  });

  test('resolves a date inside a week to that Monday', async () => {
    const { api } = await makeApp();

    const response = await api.request('/api/schedule/week?week=2026-07-12');

    expect(response.status).toBe(200);
    const body = (await response.json()) as ScheduleWeek;
    expect(body.weekStart).toBe('2026-07-06');
    expect(body.days[0].date).toBe('2026-07-06');
    expect(body.days[6].date).toBe('2026-07-12');
  });

  test('a missing week parameter means the current week', async () => {
    const { api } = await makeApp();

    const response = await api.request('/api/schedule/week');

    expect(response.status).toBe(200);
    const body = (await response.json()) as ScheduleWeek;
    expect(body.days).toHaveLength(7);
    expect(body.days[0].date).toBe(body.weekStart);
    expect(new Date(Date.parse(`${body.weekStart}T00:00:00Z`)).getUTCDay()).toBe(1);
  });

  test('a malformed week date returns 400 with an error', async () => {
    const { api } = await makeApp();

    for (const week of ['not-a-date', '2026-02-30', '2026-13-01', '2026-7-6']) {
      const response = await api.request(`/api/schedule/week?week=${week}`);
      expect(response.status).toBe(400);
      const body = (await response.json()) as { error?: unknown };
      expect(typeof body.error).toBe('string');
      expect(body.error as string).toContain(week);
    }
  });
});

describe('PDF import API', () => {
  test('imports a real sample PDF and reads its week back', async () => {
    const { api } = await makeApp();
    const bytes = await samplePdfBytes();

    const response = await uploadFile(
      api,
      new File([bytes], 'Bull 202605.pdf', { type: 'application/pdf' }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      fileName: 'Bull 202605.pdf',
      dayCount: 42,
      lessonCount: 129,
      firstDate: '2026-07-06',
      lastDate: '2026-08-16',
      warnings: [],
    });

    const weekResponse = await api.request('/api/schedule/week?week=2026-07-06');
    expect(weekResponse.status).toBe(200);
    const week = (await weekResponse.json()) as ScheduleWeek;
    expect(week.weekStart).toBe('2026-07-06');
    expect(week.days).toHaveLength(7);
    expect(week.days[0].date).toBe('2026-07-06');
    expect(week.days[0].lessons.map((lesson) => lesson.name)).toEqual([
      'CrossFit',
      'CrossFit 101',
      'Boxing Class',
      'HyCross',
    ]);
    expect(week.days[0].lessons[1].sections.metcon).toEqual([
      'MetCon',
      '5 Rounds For Time Of:',
      '- 20 Cal Bike/ROw',
      '- 15 Ring Rows',
      '- 15 Pushups',
      '- 10 Plate Ground 2 Overhead',
    ]);
    // A Sunday inside the week resolves to the same Monday.
    const sundayResponse = await api.request('/api/schedule/week?week=2026-07-12');
    const sundayWeek = (await sundayResponse.json()) as ScheduleWeek;
    expect(sundayWeek.weekStart).toBe('2026-07-06');
    expect(sundayWeek.days).toEqual(week.days);

    const importsResponse = await api.request('/api/admin/imports');
    expect(importsResponse.status).toBe(200);
    const importsBody = (await importsResponse.json()) as {
      imports: Array<Record<string, unknown>>;
    };
    expect(importsBody.imports).toHaveLength(1);
    expect(importsBody.imports[0]).toMatchObject({
      fileName: 'Bull 202605.pdf',
      firstDate: '2026-07-06',
      lastDate: '2026-08-16',
      dayCount: 42,
      lessonCount: 129,
    });
    expect(Number.isNaN(Date.parse(String(importsBody.imports[0].importedAt)))).toBe(false);
  }, 30_000);

  test('imports Bull_202701.pdf with short Dutch month names and reads its week back', async () => {
    const { api } = await makeApp();
    const bytes = await januaryPdfBytes();

    const response = await uploadFile(
      api,
      new File([bytes], 'Bull_202701.pdf', { type: 'application/pdf' }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      fileName: 'Bull_202701.pdf',
      dayCount: 42,
      lessonCount: 123,
      firstDate: '2026-12-21',
      lastDate: '2027-01-31',
      warnings: [],
    });

    const weekResponse = await api.request('/api/schedule/week?week=2026-12-21');
    expect(weekResponse.status).toBe(200);
    const week = (await weekResponse.json()) as ScheduleWeek;
    expect(week.weekStart).toBe('2026-12-21');
    expect(week.days).toHaveLength(7);
    expect(week.days[0].date).toBe('2026-12-21');
    expect(week.days[0].lessons.map((lesson) => lesson.name)).toEqual([
      'CrossFit',
      'CrossFit 101',
      'Boxing Class',
      'HyCross',
    ]);
    expect(week.days[6].date).toBe('2026-12-27');
    expect(week.days[6].lessons.map((lesson) => lesson.name)).toEqual([
      'Olympic Lifting',
      'Olympic Lifting 101',
    ]);
  }, 30_000);

  test('a second import replaces overlapping dates while keeping other dates', async () => {
    const { api, store } = await makeApp();
    const bytes = await samplePdfBytes();
    const firstResponse = await uploadFile(
      api,
      new File([bytes], 'Bull 202605.pdf', { type: 'application/pdf' }),
    );
    expect(firstResponse.status).toBe(200);

    const before = store.getFullSchedule();
    const replacement: ParsedSchedule = {
      days: [
        {
          date: '2026-07-06',
          weekday: 'Maandag',
          note: ['Corrected day'],
          lessons: [
            {
              name: 'Replacement',
              sections: { warmingUp: [], strength: ['5x5'], metcon: [] },
            },
          ],
        },
      ],
      warnings: [],
    };
    await store.mergeImport(replacement, 'corrected.pdf');

    // The covered date is replaced …
    expect(store.getDay('2026-07-06')).toEqual({
      date: '2026-07-06',
      note: ['Corrected day'],
      lessons: replacement.days[0].lessons,
    });
    // … and every other imported date is unchanged.
    for (const date of ['2026-07-07', '2026-08-16']) {
      expect(store.getDay(date)).toEqual(before.days[date]);
    }
    expect(Object.keys(store.getFullSchedule().days)).toHaveLength(42);

    // The week API shows the replacement, and imports list newest first.
    const weekResponse = await api.request('/api/schedule/week?week=2026-07-06');
    const week = (await weekResponse.json()) as ScheduleWeek;
    expect(week.days[0].note).toEqual(['Corrected day']);
    expect(week.days[0].lessons.map((lesson) => lesson.name)).toEqual(['Replacement']);
    expect(week.days[1].date).toBe('2026-07-07');
    expect(week.days[1].lessons.length).toBeGreaterThan(0);

    const importsResponse = await api.request('/api/admin/imports');
    const imports = ((await importsResponse.json()) as { imports: Array<{ fileName: string }> })
      .imports;
    expect(imports.map((entry) => entry.fileName)).toEqual(['corrected.pdf', 'Bull 202605.pdf']);
  }, 30_000);

  test('a text file upload returns 400 and leaves stored data unchanged', async () => {
    const { api, store } = await makeAppWithStoredDay();
    const before = store.getFullSchedule();

    const response = await uploadFile(
      api,
      new File(['not a pdf'], 'notes.txt', { type: 'text/plain' }),
    );

    expect(response.status).toBe(400);
    expect(typeof ((await response.json()) as { error?: unknown }).error).toBe('string');
    expect(store.getFullSchedule()).toEqual(before);
  });

  test('a missing file field returns 400 and leaves stored data unchanged', async () => {
    const { api, store } = await makeAppWithStoredDay();
    const before = store.getFullSchedule();

    const response = await api.request('/api/admin/import', {
      method: 'POST',
      body: new FormData(),
    });

    expect(response.status).toBe(400);
    expect(typeof ((await response.json()) as { error?: unknown }).error).toBe('string');
    expect(store.getFullSchedule()).toEqual(before);
  });

  test('an empty file returns 400 and leaves stored data unchanged', async () => {
    const { api, store } = await makeAppWithStoredDay();
    const before = store.getFullSchedule();

    const response = await uploadFile(api, new File([], 'empty.pdf', { type: 'application/pdf' }));

    expect(response.status).toBe(400);
    expect(store.getFullSchedule()).toEqual(before);
  });

  test('a PDF with zero parsed days returns 422 and leaves stored data unchanged', async () => {
    const { api, store } = await makeAppWithStoredDay();
    const before = store.getFullSchedule();

    const response = await uploadFile(
      api,
      new File([minimalPdf('No schedule dates here')], 'empty.pdf', {
        type: 'application/pdf',
      }),
    );

    expect(response.status).toBe(422);
    expect(typeof ((await response.json()) as { error?: unknown }).error).toBe('string');
    expect(store.getFullSchedule()).toEqual(before);
  });

  test('an unparseable PDF returns 422 and leaves stored data unchanged', async () => {
    const { api, store } = await makeAppWithStoredDay();
    const before = store.getFullSchedule();

    const response = await uploadFile(
      api,
      new File(['%PDF-1.4 not a real pdf'], 'broken.pdf', { type: 'application/pdf' }),
    );

    expect(response.status).toBe(422);
    expect(typeof ((await response.json()) as { error?: unknown }).error).toBe('string');
    expect(store.getFullSchedule()).toEqual(before);
  });

  test('a file over 25 MB returns 413 and leaves stored data unchanged', async () => {
    const { api, store } = await makeAppWithStoredDay();
    const before = store.getFullSchedule();

    const response = await uploadFile(
      api,
      new File([new Uint8Array(MAX_IMPORT_BYTES + 1)], 'huge.pdf', {
        type: 'application/pdf',
      }),
    );

    expect(response.status).toBe(413);
    expect(store.getFullSchedule()).toEqual(before);
  }, 30_000);
});

describe('seeded schedule API', () => {
  test('serves lessons from every seeded range, an empty gap week and five imports', async () => {
    const store = new ScheduleStore(await tempDataDir());
    const seed = await seedReferenceSchedules(store, {
      now: new Date('2026-01-01T10:00:00.000Z'),
    });
    expect(seed.failures).toEqual([]);
    expect(seed.imported).toHaveLength(5);
    const api = createApp(store);

    for (const weekStart of [
      '2026-02-23',
      '2026-05-25',
      '2026-07-06',
      '2026-09-28',
      '2026-12-21',
    ]) {
      const response = await api.request(`/api/schedule/week?week=${weekStart}`);
      expect(response.status).toBe(200);
      const week = (await response.json()) as ScheduleWeek;
      expect(week.weekStart).toBe(weekStart);
      expect(week.days).toHaveLength(7);
      expect(week.days.some((day) => day.lessons.length > 0)).toBe(true);
    }

    const gapResponse = await api.request('/api/schedule/week?week=2026-08-17');
    expect(gapResponse.status).toBe(200);
    const gapWeek = (await gapResponse.json()) as ScheduleWeek;
    expect(gapWeek.weekStart).toBe('2026-08-17');
    expect(gapWeek.days).toHaveLength(7);
    for (const day of gapWeek.days) {
      expect(day.lessons).toEqual([]);
    }

    const importsResponse = await api.request('/api/admin/imports');
    expect(importsResponse.status).toBe(200);
    const importsBody = (await importsResponse.json()) as {
      imports: Array<{ fileName: string; importedAt: string }>;
    };
    expect(importsBody.imports.map((entry) => entry.fileName)).toEqual([
      'Bull_202701.pdf',
      'Bull 202607.pdf',
      'Bull 202605.pdf',
      'Bull 202604.pdf',
      'Bull 202602.pdf',
    ]);
    for (let index = 1; index < importsBody.imports.length; index++) {
      expect(
        importsBody.imports[index - 1].importedAt >= importsBody.imports[index].importedAt,
      ).toBe(true);
    }
  }, 60_000);
});
