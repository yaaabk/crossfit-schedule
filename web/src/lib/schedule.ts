/** The three workout sections of a lesson, as printed in the PDF columns. */
export interface LessonSections {
  warmingUp: string[];
  strength: string[];
  metcon: string[];
}

export interface ScheduleLesson {
  name: string;
  sections: LessonSections;
}

export interface ScheduleDay {
  date: string;
  /** Day note lines (e.g. a holiday line); omitted when the day has none. */
  note?: string[];
  lessons: ScheduleLesson[];
}

/** One week, Monday to Sunday. `weekStart` is the Monday as `YYYY-MM-DD`. */
export interface ScheduleWeek {
  weekStart: string;
  days: ScheduleDay[];
}

/** The server's response to a successful PDF import. */
export interface ImportResult {
  fileName: string;
  dayCount: number;
  lessonCount: number;
  firstDate: string;
  lastDate: string;
  warnings: string[];
}

/** One past import, as returned newest-first by `GET /api/admin/imports`. */
export interface ImportRecord {
  fileName: string;
  importedAt: string;
  firstDate: string;
  lastDate: string;
  dayCount: number;
  lessonCount: number;
}

async function responseError(response: Response): Promise<Error> {
  let message = `Request failed (${response.status})`;
  try {
    const body = (await response.clone().json()) as { error?: unknown };
    if (typeof body.error === 'string' && body.error.trim() !== '') {
      message = body.error;
    }
  } catch {
    // Keep the status-based message when the body is not a JSON error.
  }
  return new Error(message);
}

/** Fetch the schedule week containing `weekStart` (a Monday as `YYYY-MM-DD`). */
export async function fetchScheduleWeek(weekStart: string): Promise<ScheduleWeek> {
  const response = await fetch(`/api/schedule/week?week=${encodeURIComponent(weekStart)}`);
  if (!response.ok) {
    throw await responseError(response);
  }
  return (await response.json()) as ScheduleWeek;
}

/** Fetch past imports from `GET /api/admin/imports`, newest first as sent by the server. */
export async function fetchScheduleImports(): Promise<ImportRecord[]> {
  const response = await fetch('/api/admin/imports');
  if (!response.ok) {
    throw await responseError(response);
  }
  const body = (await response.json()) as { imports: ImportRecord[] };
  return body.imports;
}

/** Upload a schedule PDF to `POST /api/admin/import` and return the import summary. */
export async function uploadSchedulePdf(file: File): Promise<ImportResult> {
  const formData = new FormData();
  formData.append('file', file);
  const response = await fetch('/api/admin/import', { method: 'POST', body: formData });
  if (!response.ok) {
    throw await responseError(response);
  }
  return (await response.json()) as ImportResult;
}
