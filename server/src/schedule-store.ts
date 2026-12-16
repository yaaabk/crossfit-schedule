import { readFileSync } from 'node:fs';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ParsedDay, ParsedLesson, ParsedSchedule } from './schedule-parser';

/** A day as stored in `schedule.json`: note lines plus lessons, keyed by date in the file. */
export interface StoredDay {
  date: string;
  note: string[];
  lessons: ParsedLesson[];
}

/** A day in the week API response. `note` is omitted when the day has no note lines. */
export interface ScheduleWeekDay {
  date: string;
  note?: string[];
  lessons: ParsedLesson[];
}

export interface ScheduleWeek {
  weekStart: string;
  days: ScheduleWeekDay[];
}

export interface ImportRecord {
  fileName: string;
  importedAt: string;
  firstDate: string;
  lastDate: string;
  dayCount: number;
  lessonCount: number;
}

/** The full persisted schedule: days keyed by `YYYY-MM-DD`, import history and parser version. */
export interface ScheduleData {
  days: Record<string, StoredDay>;
  imports: ImportRecord[];
  parserVersion: number;
}

const DAY_MS = 86_400_000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function formatDate(timeMs: number): string {
  const date = new Date(timeMs);
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** UTC midnight for a `YYYY-MM-DD` string, or null when it is not a real calendar date. */
function parseCalendarDate(value: string): number | null {
  const match = DATE_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return time;
}

export function isValidCalendarDate(value: string): boolean {
  return parseCalendarDate(value) !== null;
}

/** Monday of the week containing `value` (any day of that week), or null for a malformed date. */
export function mondayOfWeek(value: string): string | null {
  const time = parseCalendarDate(value);
  if (time === null) return null;
  // getUTCDay(): 0 = Sunday … 6 = Saturday. Offset back to Monday.
  const offset = (new Date(time).getUTCDay() + 6) % 7;
  return formatDate(time - offset * DAY_MS);
}

/** Monday of the current week, based on the local calendar date. */
export function currentWeekStart(now: Date = new Date()): string {
  const localAsUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return mondayOfWeek(formatDate(localAsUtc)) ?? formatDate(localAsUtc);
}

function addDays(date: string, days: number): string {
  const time = parseCalendarDate(date);
  if (time === null) throw new Error(`Invalid calendar date: ${date}`);
  return formatDate(time + days * DAY_MS);
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function cloneLesson(lesson: ParsedLesson): ParsedLesson {
  return {
    name: lesson.name,
    sections: {
      warmingUp: [...lesson.sections.warmingUp],
      strength: [...lesson.sections.strength],
      metcon: [...lesson.sections.metcon],
    },
  };
}

function toStoredDay(day: ParsedDay): StoredDay {
  return {
    date: day.date,
    note: [...day.note],
    lessons: day.lessons.map(cloneLesson),
  };
}

function toWeekDay(day: StoredDay): ScheduleWeekDay {
  return {
    date: day.date,
    ...(day.note.length > 0 ? { note: [...day.note] } : {}),
    lessons: day.lessons.map(cloneLesson),
  };
}

function sortedDays(days: Record<string, StoredDay>): Record<string, StoredDay> {
  const result: Record<string, StoredDay> = {};
  for (const date of Object.keys(days).sort()) {
    result[date] = days[date];
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function parseStoredDay(date: string, value: unknown): StoredDay | null {
  if (!isRecord(value) || value['date'] !== date) return null;
  if (value['note'] !== undefined && !isStringArray(value['note'])) return null;
  if (!Array.isArray(value['lessons'])) return null;
  const lessons: ParsedLesson[] = [];
  for (const lesson of value['lessons']) {
    if (!isRecord(lesson) || typeof lesson['name'] !== 'string' || !isRecord(lesson['sections'])) {
      return null;
    }
    const sections = lesson['sections'];
    if (
      !isStringArray(sections['warmingUp']) ||
      !isStringArray(sections['strength']) ||
      !isStringArray(sections['metcon'])
    ) {
      return null;
    }
    lessons.push({
      name: lesson['name'],
      sections: {
        warmingUp: [...sections['warmingUp']],
        strength: [...sections['strength']],
        metcon: [...sections['metcon']],
      },
    });
  }
  return { date, note: isStringArray(value['note']) ? [...value['note']] : [], lessons };
}

function parseImportRecord(value: unknown): ImportRecord | null {
  if (!isRecord(value)) return null;
  const { fileName, importedAt, firstDate, lastDate, dayCount, lessonCount } = value;
  if (
    typeof fileName !== 'string' ||
    typeof importedAt !== 'string' ||
    Number.isNaN(Date.parse(importedAt)) ||
    typeof firstDate !== 'string' ||
    typeof lastDate !== 'string' ||
    typeof dayCount !== 'number' ||
    typeof lessonCount !== 'number'
  ) {
    return null;
  }
  return { fileName, importedAt, firstDate, lastDate, dayCount, lessonCount };
}

function parseScheduleData(value: unknown): ScheduleData | null {
  if (!isRecord(value) || !isRecord(value['days'])) return null;
  if (value['imports'] !== undefined && !Array.isArray(value['imports'])) return null;
  const rawParserVersion = value['parserVersion'];
  if (
    rawParserVersion !== undefined &&
    (typeof rawParserVersion !== 'number' || !Number.isInteger(rawParserVersion))
  ) {
    return null;
  }
  const days: Record<string, StoredDay> = {};
  for (const [date, rawDay] of Object.entries(value['days'])) {
    const day = parseStoredDay(date, rawDay);
    if (day === null) return null;
    days[date] = day;
  }
  const imports: ImportRecord[] = [];
  for (const rawImport of (value['imports'] as unknown[] | undefined) ?? []) {
    const record = parseImportRecord(rawImport);
    if (record === null) return null;
    imports.push(record);
  }
  return { days, imports, parserVersion: rawParserVersion ?? 1 };
}

function emptySchedule(): ScheduleData {
  return { days: {}, imports: [], parserVersion: 1 };
}

function toIsoString(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid import time: ${String(value)}`);
  return date.toISOString();
}

/**
 * JSON-file schedule store.
 *
 * Loads `schedule.json` from `DATA_DIR` (default `data`) at construction; a
 * missing file starts empty and a corrupt file logs an error and starts empty.
 * Imports merge by date and persist atomically via a temp file plus rename,
 * so a crash mid-write keeps the previous file.
 */
export class ScheduleStore {
  readonly dataDir: string;
  readonly filePath: string;

  private days: Record<string, StoredDay>;
  private imports: ImportRecord[];
  private parserVersion: number;
  private tempCounter = 0;

  constructor(dataDir?: string) {
    const fromEnv = process.env['DATA_DIR'];
    this.dataDir =
      dataDir && dataDir.trim() !== ''
        ? dataDir
        : fromEnv && fromEnv.trim() !== ''
          ? fromEnv
          : 'data';
    this.filePath = join(this.dataDir, 'schedule.json');
    const loaded = this.load();
    this.days = loaded.days;
    this.imports = loaded.imports;
    this.parserVersion = loaded.parserVersion;
  }

  private load(): ScheduleData {
    let raw: string;
    try {
      raw = readFileSync(this.filePath, 'utf8');
    } catch (error) {
      if ((error as { code?: unknown }).code === 'ENOENT') {
        return emptySchedule();
      }
      console.error(
        `Failed to load schedule data from ${this.filePath}: ${error instanceof Error ? error.message : String(error)}. ` +
          'Starting with an empty schedule.',
      );
      return emptySchedule();
    }
    try {
      const parsed = parseScheduleData(JSON.parse(raw) as unknown);
      if (parsed === null) throw new Error('unexpected schedule file shape');
      return parsed;
    } catch (error) {
      console.error(
        `Failed to load schedule data from ${this.filePath}: ${error instanceof Error ? error.message : String(error)}. ` +
          'Starting with an empty schedule.',
      );
      return emptySchedule();
    }
  }

  /** The week (Monday to Sunday) containing `date`, which may be any day of that week. */
  getWeek(date: string): ScheduleWeek {
    const weekStart = mondayOfWeek(date);
    if (weekStart === null) throw new Error(`Invalid calendar date: ${date}`);
    const days: ScheduleWeekDay[] = [];
    for (let offset = 0; offset < 7; offset++) {
      const dayDate = addDays(weekStart, offset);
      const stored = this.days[dayDate];
      days.push(stored ? toWeekDay(stored) : { date: dayDate, lessons: [] });
    }
    return { weekStart, days };
  }

  getDay(date: string): StoredDay | undefined {
    const stored = this.days[date];
    return stored ? clone(stored) : undefined;
  }

  /** All stored days, sorted by date. */
  getDays(): StoredDay[] {
    return Object.keys(this.days)
      .sort()
      .map((date) => clone(this.days[date]));
  }

  /** The full imported schedule (days keyed by date, import records and parser version) — for tests and admin views. */
  getFullSchedule(): ScheduleData {
    return {
      days: sortedDays(clone(this.days)),
      imports: clone(this.imports),
      parserVersion: this.parserVersion,
    };
  }

  getParserVersion(): number {
    return this.parserVersion;
  }

  /** Past imports, newest first. */
  listImports(): ImportRecord[] {
    return this.imports
      .map((record, index) => ({ record, index }))
      .sort((a, b) => b.record.importedAt.localeCompare(a.record.importedAt) || b.index - a.index)
      .map(({ record }) => ({ ...record }));
  }

  /**
   * Merge a parsed import by date: imported days replace stored days with the
   * same date, days outside the imported range stay unchanged. The new state
   * is saved atomically before it becomes visible, so a failed save changes
   * no stored data.
   */
  async mergeImport(
    parsed: ParsedSchedule,
    fileName: string,
    importedAt: Date | string = new Date(),
  ): Promise<ImportRecord> {
    if (parsed.days.length === 0) {
      throw new Error('Cannot merge an import with no days');
    }
    const importedDays = new Map<string, StoredDay>();
    for (const day of parsed.days) {
      importedDays.set(day.date, toStoredDay(day));
    }
    const dates = [...importedDays.keys()].sort();
    const record: ImportRecord = {
      fileName,
      importedAt: toIsoString(importedAt),
      firstDate: dates[0],
      lastDate: dates[dates.length - 1],
      dayCount: importedDays.size,
      lessonCount: [...importedDays.values()].reduce((total, day) => total + day.lessons.length, 0),
    };
    const nextDays = sortedDays({ ...this.days, ...Object.fromEntries(importedDays) });
    const nextImports = [...this.imports, record];
    await this.save({
      days: nextDays,
      imports: nextImports,
      parserVersion: this.parserVersion,
    });
    this.days = nextDays;
    this.imports = nextImports;
    return { ...record };
  }

  /**
   * Replace the given days, keep all other days and import records, and set
   * the parser version in a single atomic save.
   */
  async replaceDays(days: ParsedDay[], parserVersion: number): Promise<void> {
    if (!Number.isInteger(parserVersion)) {
      throw new Error(`Invalid parser version: ${String(parserVersion)}`);
    }
    const replacement = new Map<string, StoredDay>();
    for (const day of days) {
      replacement.set(day.date, toStoredDay(day));
    }
    const nextDays = sortedDays({ ...this.days, ...Object.fromEntries(replacement) });
    const nextImports = clone(this.imports);
    await this.save({ days: nextDays, imports: nextImports, parserVersion });
    this.days = nextDays;
    this.imports = nextImports;
    this.parserVersion = parserVersion;
  }

  private async save(data: ScheduleData): Promise<void> {
    await mkdir(this.dataDir, { recursive: true });
    this.tempCounter += 1;
    const tempPath = join(this.dataDir, `.schedule.json.tmp-${process.pid}-${this.tempCounter}`);
    try {
      await writeFile(tempPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
      await rename(tempPath, this.filePath);
    } catch (error) {
      await unlink(tempPath).catch(() => undefined);
      throw error;
    }
  }
}

export function createScheduleStore(dataDir?: string): ScheduleStore {
  return new ScheduleStore(dataDir);
}

export default ScheduleStore;
