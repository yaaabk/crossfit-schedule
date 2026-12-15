import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serveStatic } from 'hono/bun';
import { parseSchedulePdf } from './schedule-parser';
import { ScheduleStore, currentWeekStart, mondayOfWeek } from './schedule-store';

/** Absolute path to the SvelteKit build, independent of the working directory. */
const webRoot = join(import.meta.dir, '..', '..', 'web', 'build');
const indexPath = join(webRoot, 'index.html');

/** Maximum accepted upload size for `POST /api/admin/import`: 25 MB. */
export const MAX_IMPORT_BYTES = 25 * 1024 * 1024;

function hasPdfHeader(bytes: Uint8Array): boolean {
  // "%PDF-" — checked on content, never on the file name or declared type.
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

function isFileValue(value: unknown): value is File {
  return (
    typeof value === 'object' &&
    value !== null &&
    'arrayBuffer' in value &&
    'size' in value &&
    'name' in value
  );
}

/**
 * The crossfit-schedule API.
 *
 * JSON endpoints live under `/api/*`; everything else is served from the
 * SvelteKit build in `web/build`.
 */
export function createApp(store: ScheduleStore = new ScheduleStore()) {
  const app = new Hono();

  app.use('/api/*', cors());

  app.get('/health', (c) => c.json({ status: 'ok' }));

  app.get('/api/hello', (c) => c.json({ message: 'Hello from crossfit-schedule' }));

  app.get('/api/schedule/week', (c) => {
    const week = c.req.query('week');
    let weekStart: string;
    if (week === undefined) {
      weekStart = currentWeekStart();
    } else {
      const monday = mondayOfWeek(week);
      if (monday === null) {
        return c.json({ error: `Invalid week date "${week}"; expected YYYY-MM-DD` }, 400);
      }
      weekStart = monday;
    }
    return c.json(store.getWeek(weekStart));
  });

  app.post('/api/admin/import', async (c) => {
    let formData: FormData;
    try {
      formData = await c.req.formData();
    } catch {
      return c.json({ error: 'Expected multipart form data with a file field' }, 400);
    }

    const file = formData.get('file');
    if (!isFileValue(file)) {
      return c.json({ error: 'Missing file field' }, 400);
    }
    if (file.size === 0) {
      return c.json({ error: 'Uploaded file is empty' }, 400);
    }
    if (file.size > MAX_IMPORT_BYTES) {
      return c.json({ error: 'Uploaded file exceeds the 25 MB limit' }, 413);
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!hasPdfHeader(bytes)) {
      return c.json({ error: 'Uploaded file is not a PDF' }, 400);
    }

    let parsed;
    try {
      parsed = await parseSchedulePdf(bytes, { fileName: file.name });
    } catch (error) {
      // The upload has a PDF header but cannot be parsed, so no days can be
      // read from it: like a PDF with zero parsed days, that is a 422.
      return c.json(
        { error: `Failed to parse PDF: ${error instanceof Error ? error.message : String(error)}` },
        422,
      );
    }
    if (parsed.days.length === 0) {
      return c.json({ error: 'No schedule days found in PDF' }, 422);
    }

    try {
      const record = await store.mergeImport(parsed, file.name);
      return c.json({
        fileName: record.fileName,
        dayCount: record.dayCount,
        lessonCount: record.lessonCount,
        firstDate: record.firstDate,
        lastDate: record.lastDate,
        warnings: parsed.warnings,
      });
    } catch (error) {
      console.error(
        `Failed to save imported schedule: ${error instanceof Error ? error.message : String(error)}`,
      );
      return c.json({ error: 'Failed to save imported schedule' }, 500);
    }
  });

  app.get('/api/admin/imports', (c) => c.json({ imports: store.listImports() }));

  // Serve the built SvelteKit single-page app, falling back to `index.html` so
  // client-side routes resolve. Unknown API routes must stay JSON 404s: without
  // the guard, the fallback would answer them with `index.html` and a 200.
  app.use('*', serveStatic({ root: webRoot }));
  app.get('*', async (c) => {
    const path = c.req.path;
    if (path === '/api' || path.startsWith('/api/')) {
      return c.json({ error: 'Not found' }, 404);
    }
    return c.html(await readFile(indexPath, 'utf8'));
  });

  return app;
}

export const app = createApp();
