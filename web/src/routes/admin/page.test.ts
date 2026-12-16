import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ImportRecord, ImportResult } from '#lib/schedule';
import Page from './+page.svelte';

const pastImports: ImportRecord[] = [
  {
    fileName: 'Corrected July.pdf',
    importedAt: '2026-07-02T09:30:00.000Z',
    firstDate: '2026-07-06',
    lastDate: '2026-07-12',
    dayCount: 7,
    lessonCount: 20,
  },
  {
    fileName: 'Bull 202605.pdf',
    importedAt: '2026-07-01T08:00:00.000Z',
    firstDate: '2026-07-06',
    lastDate: '2026-08-16',
    dayCount: 42,
    lessonCount: 129,
  },
];

const importResult: ImportResult = {
  fileName: 'Bull 202605.pdf',
  dayCount: 42,
  lessonCount: 129,
  firstDate: '2026-07-06',
  lastDate: '2026-08-16',
  warnings: ['Weekday mismatch on 2026-08-14: expected Friday'],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

interface StubOptions {
  imports?: ImportRecord[];
  /** Answer to the next upload; a stub can change it between uploads. */
  upload?: () => Response | Promise<Response>;
}

function stubFetch({ imports = pastImports, upload }: StubOptions = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/admin/imports') {
      return jsonResponse({ imports });
    }
    if (url === '/api/admin/import' && init?.method === 'POST') {
      return upload ? upload() : jsonResponse(importResult);
    }
    return jsonResponse({ error: 'Not found' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function uploadCalls(fetchMock: { mock: { calls: unknown[][] } }): unknown[][] {
  return fetchMock.mock.calls.filter((call) => String(call[0]) === '/api/admin/import');
}

function importCalls(fetchMock: { mock: { calls: unknown[][] } }): unknown[][] {
  return fetchMock.mock.calls.filter((call) => String(call[0]) === '/api/admin/imports');
}

function getFileInput(): HTMLInputElement {
  return screen.getByLabelText(/schedule pdf/i) as HTMLInputElement;
}

async function chooseFile(file: File) {
  await fireEvent.change(getFileInput(), { target: { files: [file] } });
}

async function chooseAndUpload(file: File) {
  await chooseFile(file);
  await fireEvent.click(screen.getByRole('button', { name: /upload pdf/i }));
}

function setUrl(path: string) {
  window.history.replaceState(null, '', path);
}

beforeEach(() => {
  setUrl('/admin');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setUrl('/');
});

it('shows the PDF picker instructions and a keyboard-accessible file input', async () => {
  stubFetch();

  render(Page);

  const input = getFileInput();
  expect(input).toHaveAttribute('type', 'file');
  expect(input).toHaveAttribute('name', 'file');
  expect(input).toHaveAttribute('accept', 'application/pdf,.pdf');

  const dropzone = screen.getByTestId('pdf-dropzone');
  expect(dropzone).toHaveTextContent('Schedule PDF');
  expect(dropzone).toHaveTextContent('PDF only · up to 25 MB');

  await screen.findAllByTestId('import-entry');
});

it('shows the chosen file name and formatted size with replace and remove controls', async () => {
  stubFetch();

  render(Page);
  await screen.findAllByTestId('import-entry');

  await chooseFile(new File(['x'.repeat(1536)], 'Week 50.pdf', { type: 'application/pdf' }));

  expect(screen.getByTestId('selected-file-name')).toHaveTextContent('Week 50.pdf');
  expect(screen.getByTestId('selected-file-size')).toHaveTextContent('1.5 KB');
  expect(screen.getByRole('button', { name: /choose another file/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /remove file/i })).toBeInTheDocument();
});

it('handles a dropped file the same way as choosing one', async () => {
  const fetchMock = stubFetch();

  render(Page);
  await screen.findAllByTestId('import-entry');

  const dropzone = screen.getByTestId('pdf-dropzone');
  const file = new File(['%PDF-1.4 fake'], 'Dropped schedule.pdf', {
    type: 'application/pdf',
  });
  await fireEvent.drop(dropzone, { dataTransfer: { files: [file] } });

  expect(screen.getByTestId('selected-file-name')).toHaveTextContent('Dropped schedule.pdf');
  expect(screen.getByTestId('selected-file-size')).toHaveTextContent('13 B');

  await fireEvent.click(screen.getByRole('button', { name: /upload pdf/i }));
  await screen.findByTestId('import-result');

  const uploads = uploadCalls(fetchMock);
  expect(uploads).toHaveLength(1);
  const [, init] = uploads[0] as unknown as [string, RequestInit];
  expect(((init.body as FormData).get('file') as File).name).toBe('Dropped schedule.pdf');
});

it('replaces a dropped file with the previously chosen file picked again', async () => {
  const fetchMock = stubFetch();

  render(Page);
  await screen.findAllByTestId('import-entry');

  const input = getFileInput();
  const first = new File(['x'.repeat(100)], 'First.pdf', { type: 'application/pdf' });
  const dropped = new File(['x'.repeat(200)], 'Dropped.pdf', { type: 'application/pdf' });

  await chooseFile(first);
  expect(screen.getByTestId('selected-file-name')).toHaveTextContent('First.pdf');

  const dropzone = screen.getByTestId('pdf-dropzone');
  await fireEvent.drop(dropzone, { dataTransfer: { files: [dropped] } });
  expect(screen.getByTestId('selected-file-name')).toHaveTextContent('Dropped.pdf');
  // The dropped file must not leave the native input holding the earlier pick.
  expect(input.value).toBe('');

  const clickSpy = vi.spyOn(input, 'click').mockImplementation(() => {});
  await fireEvent.click(screen.getByRole('button', { name: /choose another file/i }));
  expect(clickSpy).toHaveBeenCalledTimes(1);

  await chooseFile(first);
  expect(screen.getByTestId('selected-file-name')).toHaveTextContent('First.pdf');
  expect(screen.getByTestId('selected-file-size')).toHaveTextContent('100 B');

  await fireEvent.click(screen.getByRole('button', { name: /upload pdf/i }));
  await screen.findByTestId('import-result');

  const uploads = uploadCalls(fetchMock);
  expect(uploads).toHaveLength(1);
  const [, init] = uploads[0] as unknown as [string, RequestInit];
  expect(((init.body as FormData).get('file') as File).name).toBe('First.pdf');
});

it('replaces a chosen file, removes it, and asks for a PDF when removed before submit', async () => {
  const fetchMock = stubFetch();

  render(Page);
  await screen.findAllByTestId('import-entry');

  const input = getFileInput();
  await chooseFile(new File(['x'.repeat(100)], 'First.pdf', { type: 'application/pdf' }));
  expect(screen.getByTestId('selected-file-name')).toHaveTextContent('First.pdf');
  expect(screen.getByTestId('selected-file-size')).toHaveTextContent('100 B');

  const clickSpy = vi.spyOn(input, 'click').mockImplementation(() => {});
  await fireEvent.click(screen.getByRole('button', { name: /choose another file/i }));
  expect(clickSpy).toHaveBeenCalledTimes(1);

  await chooseFile(new File(['x'.repeat(2048)], 'Second.pdf', { type: 'application/pdf' }));
  expect(screen.getByTestId('selected-file-name')).toHaveTextContent('Second.pdf');
  expect(screen.getByTestId('selected-file-size')).toHaveTextContent('2 KB');

  await fireEvent.click(screen.getByRole('button', { name: /remove file/i }));
  expect(screen.queryByTestId('selected-pdf')).not.toBeInTheDocument();

  await fireEvent.click(screen.getByRole('button', { name: /upload pdf/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Please choose a PDF file to upload.');
  expect(uploadCalls(fetchMock)).toHaveLength(0);
});

it('disables the upload button while a request is running', async () => {
  let resolveUpload!: (response: Response) => void;
  const pendingUpload = new Promise<Response>((resolve) => {
    resolveUpload = resolve;
  });
  stubFetch({ upload: () => pendingUpload });

  render(Page);
  await screen.findAllByTestId('import-entry');

  await chooseFile(new File(['%PDF-1.4 fake'], 'Bull 202605.pdf', { type: 'application/pdf' }));
  const button = screen.getByRole('button', { name: /upload pdf/i });
  await fireEvent.click(button);

  expect(button).toBeDisabled();

  resolveUpload(jsonResponse(importResult));
  await waitFor(() => {
    expect(button).not.toBeDisabled();
  });
  await screen.findByTestId('import-result');
});

it('shows past imports newest first with file name, date range, day count and import time', async () => {
  const fetchMock = stubFetch();

  render(Page);

  const entries = await screen.findAllByTestId('import-entry');
  expect(entries).toHaveLength(2);
  // The stubbed server order is newest first; the page keeps that order.
  expect(entries[0]).toHaveTextContent('Corrected July.pdf');
  expect(entries[0]).toHaveTextContent('2026-07-06');
  expect(entries[0]).toHaveTextContent('2026-07-12');
  expect(entries[0]).toHaveTextContent('7 days');
  expect(entries[0]).toHaveTextContent('2026-07-02T09:30:00.000Z');

  expect(entries[1]).toHaveTextContent('Bull 202605.pdf');
  expect(entries[1]).toHaveTextContent('2026-08-16');
  expect(entries[1]).toHaveTextContent('42 days');
  expect(entries[1]).toHaveTextContent('2026-07-01T08:00:00.000Z');

  expect(screen.getByRole('heading', { name: 'Past imports' })).toBeInTheDocument();
  expect(importCalls(fetchMock).length).toBeGreaterThan(0);
});

it('shows the imported date range, lesson count and parser warnings after a successful upload', async () => {
  const fetchMock = stubFetch({ imports: [] });

  render(Page);
  await screen.findByTestId('imports-empty');

  const file = new File(['%PDF-1.4 fake'], 'Bull 202605.pdf', { type: 'application/pdf' });
  await chooseAndUpload(file);

  const summary = await screen.findByTestId('import-result');
  expect(summary).toHaveTextContent('Bull 202605.pdf');
  expect(summary).toHaveTextContent('2026-07-06');
  expect(summary).toHaveTextContent('2026-08-16');
  expect(summary).toHaveTextContent('129 lessons');
  expect(summary).toHaveTextContent('42 days');
  expect(summary).toHaveTextContent('Weekday mismatch on 2026-08-14: expected Friday');
  expect(screen.queryByTestId('import-error')).not.toBeInTheDocument();

  const uploads = uploadCalls(fetchMock);
  expect(uploads).toHaveLength(1);
  const [, init] = uploads[0] as unknown as [string, RequestInit];
  expect(init.method).toBe('POST');
  expect((init.body as FormData).get('file')).toBeInstanceOf(File);
  expect(((init.body as FormData).get('file') as File).name).toBe('Bull 202605.pdf');

  // The past-imports list is refreshed after a successful import.
  await waitFor(() => {
    expect(importCalls(fetchMock).length).toBeGreaterThanOrEqual(2);
  });
});

it('shows a clear error on a failed upload without changing the displayed schedule data', async () => {
  let failUpload = false;
  const fetchMock = stubFetch({
    upload: () =>
      failUpload
        ? jsonResponse({ error: 'No schedule days found in PDF' }, 422)
        : jsonResponse(importResult),
  });

  render(Page);
  await screen.findAllByTestId('import-entry');

  // A first, successful upload puts a summary on screen.
  await chooseAndUpload(
    new File(['%PDF-1.4 fake'], 'Bull 202605.pdf', { type: 'application/pdf' }),
  );
  const summary = await screen.findByTestId('import-result');
  expect(summary).toHaveTextContent('129 lessons');
  // Let the past-imports refresh after the successful upload finish.
  await waitFor(() => {
    expect(importCalls(fetchMock).length).toBeGreaterThanOrEqual(2);
  });

  failUpload = true;
  await chooseAndUpload(new File(['%PDF-1.4 fake'], 'broken.pdf', { type: 'application/pdf' }));

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Upload failed');
  expect(alert).toHaveTextContent('No schedule days found in PDF');

  // The earlier summary and the past imports stay exactly as shown before.
  expect(screen.getByTestId('import-result')).toHaveTextContent('Bull 202605.pdf');
  expect(screen.getByTestId('import-result')).toHaveTextContent('2026-07-06');
  expect(screen.getByTestId('import-result')).toHaveTextContent('129 lessons');
  expect(screen.getByTestId('import-result')).toHaveTextContent(
    'Weekday mismatch on 2026-08-14: expected Friday',
  );
  const entries = screen.getAllByTestId('import-entry');
  expect(entries[0]).toHaveTextContent('Corrected July.pdf');
  expect(entries[1]).toHaveTextContent('Bull 202605.pdf');
  expect(uploadCalls(fetchMock)).toHaveLength(2);
});

it('asks for a PDF file when the upload is submitted without choosing one', async () => {
  const fetchMock = stubFetch();

  render(Page);
  await screen.findAllByTestId('import-entry');

  await fireEvent.click(screen.getByRole('button', { name: /upload pdf/i }));

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Please choose a PDF file to upload.');
  expect(uploadCalls(fetchMock)).toHaveLength(0);
  expect(screen.getAllByTestId('import-entry')).toHaveLength(2);
});
