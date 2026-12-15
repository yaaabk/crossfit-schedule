import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** The three workout sections of a lesson, as printed in the PDF columns. */
export interface LessonSections {
  warmingUp: string[];
  strength: string[];
  metcon: string[];
}

export interface ParsedLesson {
  name: string;
  sections: LessonSections;
}

export interface ParsedDay {
  /** Calendar date as `YYYY-MM-DD`. */
  date: string;
  /** Dutch weekday token exactly as printed in the PDF, e.g. `Maandag`. */
  weekday: string;
  /** Lines printed under the date before the first lesson, e.g. a holiday note. */
  note: string[];
  lessons: ParsedLesson[];
}

export interface ParsedSchedule {
  days: ParsedDay[];
  warnings: string[];
}

export interface ParseSchedulePdfOptions {
  /** Original file name, used as one source for inferring the year. */
  fileName?: string;
  /** Reference date for the current year; defaults to today. */
  now?: Date;
}

/**
 * Column boundaries as a share of page width. The sample PDFs are landscape
 * Word tables whose columns start at about 9% (date/lesson), 30% (warming-up),
 * 51% (strength) and 71% (metcon); indented bullet lines start a little to
 * the right of their column. The boundaries sit between those starts so a
 * different page size still parses.
 */
const COLUMN_BOUNDARIES = [0.23, 0.46, 0.7] as const;

const WEEKDAYS: Record<string, number> = {
  maandag: 1,
  dinsdag: 2,
  woensdag: 3,
  donderdag: 4,
  vrijdag: 5,
  zaterdag: 6,
  zondag: 0,
};

const DUTCH_WEEKDAY_BY_JS_DAY = [
  'Zondag',
  'Maandag',
  'Dinsdag',
  'Woensdag',
  'Donderdag',
  'Vrijdag',
  'Zaterdag',
];

const MONTHS: Record<string, number> = {
  januari: 1,
  februari: 2,
  maart: 3,
  april: 4,
  mei: 5,
  juni: 6,
  juli: 7,
  augustus: 8,
  september: 9,
  sept: 9,
  oktober: 10,
  november: 11,
  december: 12,
};

interface DutchDateToken {
  weekday: string;
  weekdayIndex: number;
  day: number;
  month: number;
}

interface RawTextItem {
  x: number;
  y: number;
  width: number;
  fraction: number;
  str: string;
}

const DAY_MS = 86_400_000;

function formatDate(timeMs: number): string {
  const date = new Date(timeMs);
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** UTC midnight for a calendar date, or null when the date does not exist. */
function calendarTime(year: number, month: number, day: number): number | null {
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

/**
 * Parse a left-column date line such as `Maandag 23 Februari`,
 * `Maandag 28 Sept` or `Vrijdag ` + backtick + `14 Augustus`. A stray
 * character before the day number is tolerated.
 */
function parseDutchDate(text: string): DutchDateToken | null {
  const match = /^([A-Za-z]+)\s+\S*?(\d{1,2})\s+([A-Za-z]+)\.?$/.exec(text.trim());
  if (!match) {
    return null;
  }
  const [, weekdayRaw, dayRaw, monthRaw] = match;
  const weekdayIndex = WEEKDAYS[weekdayRaw.toLowerCase()];
  const month = MONTHS[monthRaw.toLowerCase()];
  if (weekdayIndex === undefined || month === undefined) {
    return null;
  }
  // Normalise the weekday token to the capitalised Dutch spelling.
  const weekday = weekdayRaw.charAt(0).toUpperCase() + weekdayRaw.slice(1).toLowerCase();
  return { weekday, weekdayIndex, day: Number(dayRaw), month };
}

function columnIndex(fraction: number): number {
  if (fraction < COLUMN_BOUNDARIES[0]) return 0;
  if (fraction < COLUMN_BOUNDARIES[1]) return 1;
  if (fraction < COLUMN_BOUNDARIES[2]) return 2;
  return 3;
}

/**
 * Join the items of one visual line in one column. Items are printed with
 * explicit space glyphs between segments; a wide gap without one (a tab stop)
 * still separates words, while touching items (superscripts, quotes) join
 * directly.
 */
function joinItems(items: RawTextItem[], gapThreshold: number): string {
  let text = '';
  let previousEnd = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    if (
      text !== '' &&
      !text.endsWith(' ') &&
      !item.str.startsWith(' ') &&
      item.x - previousEnd > gapThreshold
    ) {
      text += ' ';
    }
    text += item.str;
    previousEnd = item.x + item.width;
  }
  return text.replace(/\s+/g, ' ').trim();
}

function yearFromFileName(fileName: string | undefined): number | null {
  if (!fileName) return null;
  const match = /(?:19|20)\d{2}/.exec(fileName);
  return match ? Number(match[0]) : null;
}

function yearFromPdfDate(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /(\d{4})/.exec(value);
  return match ? Number(match[1]) : null;
}

/**
 * Parse a CrossFit schedule PDF into days, lessons and their three sections.
 *
 * Text is grouped into visual lines by position and assigned to columns by
 * horizontal position as a share of page width, never by plain text order.
 * A lesson continues across a page break. The first date's year is inferred
 * from weekday consistency (PDF creation year, then file name year, then the
 * current year); every following day advances one calendar day, and a
 * weekday mismatch only adds a warning.
 */
export async function parseSchedulePdf(
  bytes: Uint8Array,
  options: ParseSchedulePdfOptions = {},
): Promise<ParsedSchedule> {
  const loadingTask = getDocument({
    // Copy: pdf.js may detach the buffer it is given.
    data: bytes.slice(),
    disableFontFace: true,
    // Keep test/server logs free of pdf.js font warnings.
    verbosity: 0,
  });
  try {
    const pdf = await loadingTask.promise;

    let creationYear: number | null = null;
    try {
      const metadata = await pdf.getMetadata();
      const info = metadata.info as { CreationDate?: unknown; ModDate?: unknown };
      creationYear = yearFromPdfDate(info.CreationDate) ?? yearFromPdfDate(info.ModDate);
    } catch {
      creationYear = null;
    }

    const candidateYears: number[] = [];
    const currentYear = (options.now ?? new Date()).getFullYear();
    for (const year of [creationYear, yearFromFileName(options.fileName), currentYear]) {
      if (year !== null && !candidateYears.includes(year)) {
        candidateYears.push(year);
      }
    }

    const warnings: string[] = [];
    const days: ParsedDay[] = [];
    let currentDay: ParsedDay | null = null;
    let currentLesson: ParsedLesson | null = null;
    let previousDateTime: number | null = null;

    const startDay = (token: DutchDateToken) => {
      let time: number | null = null;
      if (previousDateTime === null) {
        for (const year of candidateYears) {
          const candidate = calendarTime(year, token.month, token.day);
          if (candidate !== null && new Date(candidate).getUTCDay() === token.weekdayIndex) {
            time = candidate;
            break;
          }
        }
        if (time === null) {
          const year = candidateYears[0] ?? currentYear;
          time =
            calendarTime(year, token.month, token.day) ??
            Date.UTC(year, token.month - 1, token.day);
          warnings.push(
            `Weekday mismatch: "${token.weekday} ${token.day}-${token.month}" does not match ` +
              `${formatDate(time)} (${DUTCH_WEEKDAY_BY_JS_DAY[new Date(time).getUTCDay()]}); ` +
              `using year ${year}`,
          );
        }
      } else {
        time = previousDateTime + DAY_MS;
        const expected = new Date(time);
        if (
          expected.getUTCDay() !== token.weekdayIndex ||
          expected.getUTCDate() !== token.day ||
          expected.getUTCMonth() + 1 !== token.month
        ) {
          warnings.push(
            `Weekday mismatch: PDF says "${token.weekday} ${token.day}-${token.month}" but the ` +
              `consecutive date is ${formatDate(time)} ` +
              `(${DUTCH_WEEKDAY_BY_JS_DAY[expected.getUTCDay()]} ${expected.getUTCDate()}-${
                expected.getUTCMonth() + 1
              }); keeping the consecutive date`,
          );
        }
      }
      previousDateTime = time;
      const day: ParsedDay = {
        date: formatDate(time),
        weekday: token.weekday,
        note: [],
        lessons: [],
      };
      days.push(day);
      return day;
    };

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();

      const items: RawTextItem[] = [];
      for (const item of textContent.items) {
        if (!('str' in item) || item.str === '') continue;
        const x = item.transform[4];
        items.push({
          x,
          y: item.transform[5],
          width: item.width,
          fraction: x / viewport.width,
          str: item.str,
        });
      }

      // Group into visual lines, top to bottom. The tolerance covers
      // superscript glyphs sitting a few points above their baseline while
      // staying well below the line spacing.
      const lineTolerance = viewport.height * 0.01;
      items.sort((a, b) => b.y - a.y || a.x - b.x);
      const lines: RawTextItem[][] = [];
      for (const item of items) {
        const line = lines[lines.length - 1];
        if (line && line[0].y - item.y <= lineTolerance) {
          line.push(item);
        } else {
          lines.push([item]);
        }
      }

      const gapThreshold = viewport.width * 0.006;

      for (const line of lines) {
        const byColumn: RawTextItem[][] = [[], [], [], []];
        for (const item of [...line].sort((a, b) => a.x - b.x)) {
          byColumn[columnIndex(item.fraction)].push(item);
        }
        const [left, warmingUp, strength, metcon] = byColumn.map((column) =>
          joinItems(column, gapThreshold),
        );
        if (!left && !warmingUp && !strength && !metcon) continue;
        // Column header row (first page of the samples).
        if (left === 'Datum') continue;

        const dateToken = left ? parseDutchDate(left) : null;
        if (dateToken) {
          currentDay = startDay(dateToken);
          currentLesson = null;
          continue;
        }
        if (!currentDay) continue;

        if (left) {
          const lineHasSections = Boolean(warmingUp || strength || metcon);
          if (currentDay.lessons.length === 0 && !lineHasSections) {
            // A line under the date, before any lesson: the day's note.
            currentDay.note.push(left);
          } else if (
            currentLesson !== null &&
            currentDay.lessons.length > 0 &&
            left.startsWith('&')
          ) {
            // Wrapped lesson name continuing on the next line.
            currentLesson.name = `${currentLesson.name} ${left}`;
          } else {
            currentLesson = {
              name: left,
              sections: { warmingUp: [], strength: [], metcon: [] },
            };
            currentDay.lessons.push(currentLesson);
          }
        }

        if (currentLesson) {
          if (warmingUp) currentLesson.sections.warmingUp.push(warmingUp);
          if (strength) currentLesson.sections.strength.push(strength);
          if (metcon) currentLesson.sections.metcon.push(metcon);
        }
      }
    }

    return { days, warnings };
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

export default parseSchedulePdf;
