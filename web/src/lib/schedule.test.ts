import { afterEach, expect, it, vi } from 'vitest';
import { fetchScheduleWeek, uploadSchedulePdf } from '#lib/schedule';

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

it('fetchScheduleWeek requests the week endpoint with the week parameter', async () => {
  const week = { weekStart: '2026-07-06', days: [] };
  const fetchMock = vi.fn(async () => jsonResponse(week));
  vi.stubGlobal('fetch', fetchMock);

  await expect(fetchScheduleWeek('2026-07-06')).resolves.toEqual(week);
  expect(fetchMock).toHaveBeenCalledWith('/api/schedule/week?week=2026-07-06');
});

it('uploadSchedulePdf posts the file to the import endpoint', async () => {
  const result = {
    fileName: 'Bull 202605.pdf',
    dayCount: 42,
    lessonCount: 129,
    firstDate: '2026-07-06',
    lastDate: '2026-08-16',
    warnings: [],
  };
  const fetchMock = vi.fn(async () => jsonResponse(result));
  vi.stubGlobal('fetch', fetchMock);

  const file = new File(['%PDF-1.4 fake'], 'Bull 202605.pdf', { type: 'application/pdf' });
  await expect(uploadSchedulePdf(file)).resolves.toEqual(result);

  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('/api/admin/import');
  expect(init.method).toBe('POST');
  const body = init.body as FormData;
  expect(body).toBeInstanceOf(FormData);
  expect((body.get('file') as File).name).toBe('Bull 202605.pdf');
});

it('throws the server error message when a request fails', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => jsonResponse({ error: 'No schedule days found in PDF' }, 422)),
  );

  const file = new File(['%PDF-1.4 fake'], 'empty.pdf', { type: 'application/pdf' });
  await expect(uploadSchedulePdf(file)).rejects.toThrow('No schedule days found in PDF');
  await expect(fetchScheduleWeek('2026-07-06')).rejects.toThrow('No schedule days found in PDF');
});
