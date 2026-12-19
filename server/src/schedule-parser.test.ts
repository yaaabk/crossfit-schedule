import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { parseSchedulePdf, type ParsedDay, type ParsedSchedule } from './schedule-parser';

// Golden tests over the real sample PDFs in docs/reference/. Bull202605.pdf
// is a byte-identical copy of Bull 202605.pdf and is skipped, as the Plan
// records.
const SAMPLES = [
  { file: 'Bull 202602.pdf', dayCount: 49, firstDate: '2026-02-23', lastDate: '2026-04-12' },
  { file: 'Bull 202604.pdf', dayCount: 42, firstDate: '2026-05-25', lastDate: '2026-07-05' },
  { file: 'Bull 202605.pdf', dayCount: 42, firstDate: '2026-07-06', lastDate: '2026-08-16' },
  { file: 'Bull 202607.pdf', dayCount: 42, firstDate: '2026-09-28', lastDate: '2026-11-08' },
  { file: 'Bull_202701.pdf', dayCount: 42, firstDate: '2026-12-21', lastDate: '2027-01-31' },
] as const;

const referenceDir = join(import.meta.dir, '..', '..', 'docs', 'reference');

const parsedSamples = new Map<string, Promise<ParsedSchedule>>();

function parseSample(file: string): Promise<ParsedSchedule> {
  let parsed = parsedSamples.get(file);
  if (!parsed) {
    parsed = (async () => {
      const bytes = new Uint8Array(await readFile(join(referenceDir, file)));
      return parseSchedulePdf(bytes, { fileName: file });
    })();
    parsedSamples.set(file, parsed);
  }
  return parsed;
}

const DUTCH_WEEKDAYS = [
  'Zondag',
  'Maandag',
  'Dinsdag',
  'Woensdag',
  'Donderdag',
  'Vrijdag',
  'Zaterdag',
];

function addOneDay(date: string): string {
  const next = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000);
  const month = String(next.getUTCMonth() + 1).padStart(2, '0');
  const day = String(next.getUTCDate()).padStart(2, '0');
  return `${next.getUTCFullYear()}-${month}-${day}`;
}

function weekdayOf(date: string): string {
  return DUTCH_WEEKDAYS[new Date(Date.parse(`${date}T00:00:00Z`)).getUTCDay()];
}

function dayFor(schedule: ParsedSchedule, date: string): ParsedDay {
  const day = schedule.days.find((candidate) => candidate.date === date);
  if (!day) {
    throw new Error(`expected a parsed day for ${date}`);
  }
  return day;
}

describe('schedule PDF parser golden tests', () => {
  for (const sample of SAMPLES) {
    describe(sample.file, () => {
      test('parses the exact day count and the golden first and last dates', async () => {
        const schedule = await parseSample(sample.file);

        expect(schedule.days).toHaveLength(sample.dayCount);
        expect(schedule.days[0].date).toBe(sample.firstDate);
        expect(schedule.days[schedule.days.length - 1].date).toBe(sample.lastDate);
        for (const day of schedule.days) {
          expect(day.date >= sample.firstDate && day.date <= sample.lastDate).toBe(true);
        }
      }, 30_000);

      test('parses consecutive days with no gaps or duplicates', async () => {
        const schedule = await parseSample(sample.file);

        expect(new Set(schedule.days.map((day) => day.date)).size).toBe(schedule.days.length);
        for (let index = 1; index < schedule.days.length; index++) {
          expect(schedule.days[index].date).toBe(addOneDay(schedule.days[index - 1].date));
        }
      }, 30_000);

      test('weekday tokens match the inferred dates and produce no warnings', async () => {
        const schedule = await parseSample(sample.file);

        expect(schedule.warnings).toEqual([]);
        for (const day of schedule.days) {
          expect(day.weekday).toBe(weekdayOf(day.date));
        }
      }, 30_000);
    });
  }

  test('keeps CrossFit 101 and the page-breaking HyCross lesson on 2026-07-06', async () => {
    const schedule = await parseSample('Bull 202605.pdf');
    const day = dayFor(schedule, '2026-07-06');

    expect(day.weekday).toBe('Maandag');
    expect(day.lessons.map((lesson) => lesson.name)).toEqual([
      'CrossFit',
      'CrossFit 101',
      'Boxing Class',
      'HyCross',
    ]);

    const crossFit101 = day.lessons[1];
    expect(crossFit101.sections.metcon).toEqual([
      'MetCon',
      '5 Rounds For Time Of:',
      '- 20 Cal Bike/ROw',
      '- 15 Ring Rows',
      '- 15 Pushups',
      '- 10 Plate Ground 2 Overhead',
    ]);

    // Boxing Class has no strength or metcon lines but is still a lesson.
    expect(day.lessons[2].sections).toEqual({
      warmingUp: ['Robin Own Programming'],
      strength: [],
      metcon: [],
    });

    // HyCross continues on page 2 with the sprint and finisher lines.
    const hyCross = day.lessons[3];
    expect(hyCross.sections.metcon).toEqual([
      'A. 00:00-06:00',
      '- 15 Cal Ski',
      '- 20 DB in Neck Alternating Lunges',
      '06:00-08:00 Rest',
      'B. 08:00-14:00',
      '- 20 Cal Bike',
      '- 10 Burpees',
      '14:00-16:00 Rest',
      'C. 16:00-22:00',
      '- 15 Kettlebell Swing',
      '- 10 Goblet Squats',
      '- 5 Pushups',
      '22:00-24:00 Rest',
      '24:00-06:00',
      'D. 600m Sprint For Time',
      'Coach FInisher',
    ]);
  }, 30_000);

  test('parses the date with a stray character before the day number as 2026-08-14', async () => {
    const schedule = await parseSample('Bull 202605.pdf');
    const day = dayFor(schedule, '2026-08-14');

    expect(day.weekday).toBe('Vrijdag');
    expect(day.lessons.map((lesson) => lesson.name)).toEqual(['CrossFit & Teen Athlete']);
  }, 30_000);

  test('parses the September abbreviation in September 2026', async () => {
    const schedule = await parseSample('Bull 202607.pdf');

    expect(dayFor(schedule, '2026-09-28').weekday).toBe('Maandag');
    expect(dayFor(schedule, '2026-09-30').weekday).toBe('Woensdag');
  }, 30_000);

  test('parses short Dutch month names including Dec and lowercase jan across the year change', async () => {
    const schedule = await parseSample('Bull_202701.pdf');

    expect(dayFor(schedule, '2026-12-21').weekday).toBe('Maandag');
    expect(dayFor(schedule, '2026-12-31').weekday).toBe('Donderdag');
    expect(dayFor(schedule, '2027-01-07').weekday).toBe('Donderdag');
    expect(dayFor(schedule, '2027-01-17').weekday).toBe('Zondag');
    expect(dayFor(schedule, '2027-01-31').weekday).toBe('Zondag');
    expect(schedule.days.reduce((total, day) => total + day.lessons.length, 0)).toBe(123);
  }, 30_000);

  test('preserves a holiday note on its day with lessons still parsed below it', async () => {
    const schedule = await parseSample('Bull 202602.pdf');
    const day = dayFor(schedule, '2026-04-03');

    expect(day.note).toEqual(['Goede Vrijdag']);
    expect(day.lessons.map((lesson) => lesson.name)).toEqual(['CrossFit & Teen Athlete']);
  }, 30_000);

  test('preserves the superscript holiday note on 2026-05-25', async () => {
    const schedule = await parseSample('Bull 202604.pdf');
    const day = dayFor(schedule, '2026-05-25');

    expect(day.note).toEqual(['2de Pinksterdag / Gym Closed']);
    expect(day.lessons[0].name).toBe('CrossFit');
  }, 30_000);

  test('keeps a lesson with empty sections as its own lesson', async () => {
    const schedule = await parseSample('Bull 202602.pdf');
    const day = dayFor(schedule, '2026-02-27');

    expect(day.lessons.map((lesson) => lesson.name)).toEqual([
      'CrossFit & Teen Athlete',
      'CF Open 26.1',
    ]);
    expect(day.lessons[1].sections).toEqual({
      warmingUp: [],
      strength: [],
      metcon: [],
    });
  }, 30_000);

  test('joins wrapped bullets and hyphenated words into one line', async () => {
    const schedule = await parseSample('Bull 202605.pdf');
    const day = dayFor(schedule, '2026-07-06');
    const crossFit = day.lessons[0];

    expect(crossFit.sections.warmingUp).toEqual([
      'Mobility:',
      '- Alternating Scorpion Stretches',
      'Warming-up:',
      '3 Rounds Of:',
      '- 15 Barbell Goodmorning',
      '- 15 Barbell Back Squats',
      '- 15 Slow Pushups',
    ]);
    expect(crossFit.sections.strength).toEqual([
      'Max Effort Lower',
      'A. 3rm Zercher Goodmorning',
      'B. 3x – 12/12 DB Bulgarian Split Squat',
    ]);

    const march4 = dayFor(await parseSample('Bull 202602.pdf'), '2026-03-04');
    expect(march4.lessons[1].sections.metcon).toContain('- 4 Alternating KB Turkish Sit-ups');

    const july15 = dayFor(schedule, '2026-07-15');
    expect(july15.lessons[0].sections.metcon).toContain('- 100/80/60/40/20 Double-Unders');
  }, 30_000);

  test('joins paragraph and parenthetical wraps into one line', async () => {
    const schedule = await parseSample('Bull 202602.pdf');
    const april5 = dayFor(schedule, '2026-04-05');
    expect(april5.lessons[0].sections.warmingUp).toEqual([
      'Mobility:',
      'Coach Own Mobility & Warm-up',
      'Class Divided in 3 Groups that Compete Against Each Other',
      '- Beginner (Total Below 100/80)',
      '- Intermediate (Total Around 150/120)',
      '- Rx (Total Above 200/150)',
    ]);

    const march4 = dayFor(schedule, '2026-03-04');
    expect(march4.lessons[2].sections.metcon).toContain('A. 5x – 5 Banded Front Squat (55% + 25%)');
    expect(march4.lessons[5].sections.strength).toContain(
      'A. 5x – 3x Imro Complex (1 Squat Clean + 1 Back Squat + 1 Thruster)',
    );

    const march28 = dayFor(schedule, '2026-03-28');
    expect(march28.lessons[0].sections.strength).toContain(
      'U.S. Marine Capt. Warren A. Frank, 26, of Cincinnati, Ohio, died Nov. 25, 2008, ' +
        'while supporting combat operations in Ninewa Province, Iraq.',
    );
    expect(march28.lessons[0].sections.metcon).toContain(
      'TC: 36min – Goal is to get as far as possible',
    );
  }, 30_000);

  test('keeps headings, time blocks, numbered items and separate exercise lines apart', async () => {
    const schedule = await parseSample('Bull 202602.pdf');
    const march7 = dayFor(schedule, '2026-03-07');

    expect(march7.lessons[0].sections.warmingUp).toEqual([
      'Mobility:',
      '- Banded ER Stretch',
      'Warming-up:',
      '600m Run',
      '1x Swimmers Challenge',
      '40 Squats',
      '20 Pushups',
      '1x Swimmers Challenge',
    ]);
    expect(march7.lessons[1].sections.metcon).toEqual([
      'MetCon',
      '10min AMRAP',
      '- 9 Thrusters',
      '- 15 Ring Rows',
      '02:00 Rest',
      'Cash-Out: 400m Run',
    ]);
    expect(march7.lessons[0].sections.metcon.slice(0, 5)).toEqual([
      'MetCon',
      '30min EMOM – 2 Person At Each Station',
      '1) Cal Ski',
      '2) Cal Bike-Erg',
      '3) Cal Row',
    ]);
  }, 30_000);
});
