import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ScheduleLesson, ScheduleWeek } from '#lib/schedule';
import Page from './+page.svelte';

const DAY_MS = 86_400_000;

function parseDate(value: string): number {
  const [year, month, day] = value.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

function formatDate(time: number): string {
  const date = new Date(time);
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(date: string, days: number): string {
  return formatDate(parseDate(date) + days * DAY_MS);
}

function mondayOfWeek(date: string): string {
  const time = parseDate(date);
  const offset = (new Date(time).getUTCDay() + 6) % 7;
  return formatDate(time - offset * DAY_MS);
}

function currentLocalDate(): string {
  const now = new Date();
  return `${String(now.getFullYear()).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function currentMonday(): string {
  return mondayOfWeek(currentLocalDate());
}

const originalScrollIntoView = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'scrollIntoView',
);

function stubScrollIntoView() {
  const scrollIntoView = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    writable: true,
    value: scrollIntoView,
  });
  return scrollIntoView;
}

function restoreScrollIntoView() {
  if (originalScrollIntoView) {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView);
  } else {
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  }
}

function makeLesson(name: string, sections: Partial<ScheduleLesson['sections']>): ScheduleLesson {
  return {
    name,
    sections: {
      warmingUp: sections.warmingUp ?? [],
      strength: sections.strength ?? [],
      metcon: sections.metcon ?? [],
    },
  };
}

const crossFit101 = makeLesson('CrossFit 101', {
  warmingUp: ['5 minutes rowing', 'Arm circles'],
  strength: ['Back squat 5x5'],
  metcon: ['5 Rounds For Time Of:', '- 20 Cal Bike/ROw'],
});

const hyCross = makeLesson('HyCross', {
  warmingUp: ['HyCross warm-up'],
  strength: [],
  metcon: ['Sprint finisher'],
});

function makeWeek(
  weekStart: string,
  lessonsByDate: Record<string, ScheduleLesson[]> = {},
): ScheduleWeek {
  return {
    weekStart,
    days: Array.from({ length: 7 }, (_, index) => {
      const date = addDays(weekStart, index);
      return { date, lessons: lessonsByDate[date] ?? [] };
    }),
  };
}

/** A week whose Monday carries the two fixture lessons (Tuesday stays empty). */
function weekWithMondayLessons(weekStart: string): ScheduleWeek {
  return makeWeek(weekStart, { [weekStart]: [crossFit101, hyCross] });
}

type WeekBuilder = (weekStart: string) => ScheduleWeek;

function stubWeekFetch(build: WeekBuilder = weekWithMondayLessons) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost');
    const weekParam = url.searchParams.get('week') ?? currentMonday();
    return new Response(JSON.stringify(build(weekParam)), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function fetchedWeeks(fetchMock: { mock: { calls: unknown[][] } }): string[] {
  return fetchMock.mock.calls.map((call) => {
    const url = new URL(String(call[0]), 'http://localhost');
    return url.searchParams.get('week') ?? '';
  });
}

function daySection(date: string): HTMLElement {
  const element = document.querySelector(`[data-date="${date}"]`);
  if (element === null) throw new Error(`No calendar day for ${date}`);
  return element as HTMLElement;
}

function setUrl(path: string) {
  window.history.replaceState(null, '', path);
}

beforeEach(() => {
  setUrl('/');
});

afterEach(() => {
  cleanup();
  restoreScrollIntoView();
  vi.unstubAllGlobals();
  setUrl('/');
});

it('renders seven days Monday to Sunday for the requested week', async () => {
  setUrl('/?week=2026-07-06');
  const fetchMock = stubWeekFetch();

  render(Page);

  await waitFor(() => {
    expect(screen.getAllByTestId('calendar-day')).toHaveLength(7);
  });

  expect(
    screen.getAllByTestId('calendar-day').map((element) => element.getAttribute('data-date')),
  ).toEqual([
    '2026-07-06',
    '2026-07-07',
    '2026-07-08',
    '2026-07-09',
    '2026-07-10',
    '2026-07-11',
    '2026-07-12',
  ]);
  for (const weekday of [
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
    'Sunday',
  ]) {
    expect(screen.getByRole('heading', { name: weekday })).toBeInTheDocument();
  }
  expect(daySection('2026-07-06')).toHaveTextContent('6 July 2026');
  expect(daySection('2026-07-12')).toHaveTextContent('12 July 2026');
  expect(fetchedWeeks(fetchMock)).toContain('2026-07-06');
});

it('shows the current week on first open', async () => {
  const fetchMock = stubWeekFetch();

  render(Page);

  const expected = currentMonday();
  await waitFor(() => {
    expect(daySection(expected)).toBeInTheDocument();
  });
  expect(fetchedWeeks(fetchMock)).toContain(expected);
});

it('marks today and scrolls today into view when the current week loads', async () => {
  const scrollIntoView = stubScrollIntoView();
  stubWeekFetch();

  render(Page);

  const today = currentLocalDate();
  await waitFor(() => {
    expect(daySection(today)).toBeInTheDocument();
  });

  const todayCard = daySection(today);
  expect(todayCard).toHaveAttribute('aria-current', 'date');
  expect(within(todayCard).getByText('Today')).toBeInTheDocument();
  for (const day of screen.getAllByTestId('calendar-day')) {
    if (day === todayCard) continue;
    expect(day).not.toHaveAttribute('aria-current');
    expect(within(day).queryByText('Today')).not.toBeInTheDocument();
  }

  await waitFor(() => {
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });
  expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
});

it('scrolls to today again when the Today control is pressed', async () => {
  const scrollIntoView = stubScrollIntoView();
  stubWeekFetch();

  render(Page);

  const today = currentLocalDate();
  await waitFor(() => {
    expect(daySection(today)).toBeInTheDocument();
  });
  await waitFor(() => {
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  await fireEvent.click(screen.getByRole('button', { name: 'Today' }));
  await waitFor(() => {
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });
});

it('does not scroll when the displayed week does not contain today', async () => {
  const otherWeek = addDays(currentMonday(), 14);
  setUrl(`/?week=${otherWeek}`);
  const scrollIntoView = stubScrollIntoView();
  stubWeekFetch();

  render(Page);

  await waitFor(() => {
    expect(daySection(otherWeek)).toBeInTheDocument();
  });
  expect(screen.queryByTestId('today-marker')).not.toBeInTheDocument();
  expect(scrollIntoView).not.toHaveBeenCalled();
});

it('uses an instant scroll for reduced-motion users', async () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({
      matches: true,
      media: '(prefers-reduced-motion: reduce)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  );
  const scrollIntoView = stubScrollIntoView();
  stubWeekFetch();

  render(Page);

  await waitFor(() => {
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
  });
});

it('week controls and Today change the requested week', async () => {
  setUrl('/?week=2026-07-06');
  const fetchMock = stubWeekFetch();

  render(Page);

  await waitFor(() => {
    expect(daySection('2026-07-06')).toBeInTheDocument();
  });

  await fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
  await waitFor(() => {
    expect(daySection('2026-07-13')).toBeInTheDocument();
  });
  expect(fetchedWeeks(fetchMock)).toContain('2026-07-13');

  await fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
  await waitFor(() => {
    expect(daySection('2026-07-06')).toBeInTheDocument();
  });
  expect(fetchedWeeks(fetchMock)).toContain('2026-07-06');

  await fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
  await waitFor(() => {
    expect(daySection('2026-07-13')).toBeInTheDocument();
  });

  const today = currentMonday();
  await fireEvent.click(screen.getByRole('button', { name: 'Today' }));
  await waitFor(() => {
    expect(daySection(today)).toBeInTheDocument();
  });
  expect(fetchedWeeks(fetchMock)).toContain(today);
});

it('shows an empty message on days without lessons, without an admin hint', async () => {
  setUrl('/?week=2026-07-06');
  stubWeekFetch();

  render(Page);

  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'CrossFit 101' })).toBeInTheDocument();
  });
  expect(daySection('2026-07-07')).toHaveTextContent('No lessons');
  expect(daySection('2026-07-06')).not.toHaveTextContent('No lessons');
  expect(screen.queryByTestId('empty-week')).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /admin/i })).not.toBeInTheDocument();
});

it('shows an admin hint linking to /admin when the week has no schedule', async () => {
  setUrl('/?week=2026-07-06');
  stubWeekFetch((weekStart) => makeWeek(weekStart));

  render(Page);

  const hint = await screen.findByTestId('empty-week');
  expect(hint).toBeInTheDocument();
  const link = screen.getByRole('link', { name: /admin page/i });
  expect(link).toHaveAttribute('href', '/admin');
  expect(screen.getAllByText('No lessons')).toHaveLength(7);
});

it('selecting a lesson shows its three sections and hides empty sections', async () => {
  setUrl('/?week=2026-07-06');
  stubWeekFetch();

  render(Page);

  await fireEvent.click(await screen.findByRole('button', { name: 'CrossFit 101' }));

  const detail = await screen.findByTestId('lesson-detail');
  expect(within(detail).getByRole('heading', { name: 'CrossFit 101' })).toBeInTheDocument();
  expect(
    within(detail).getByRole('heading', { name: 'Warming-up & Mobility' }),
  ).toBeInTheDocument();
  expect(within(detail).getByRole('heading', { name: 'Strength' })).toBeInTheDocument();
  expect(within(detail).getByRole('heading', { name: 'MetCon' })).toBeInTheDocument();
  // Lesson names and lines are shown verbatim.
  expect(detail).toHaveTextContent('Back squat 5x5');
  expect(detail).toHaveTextContent('- 20 Cal Bike/ROw');

  const params = new URLSearchParams(window.location.search);
  expect(params.get('week')).toBe('2026-07-06');
  expect(params.get('date')).toBe('2026-07-06');
  expect(params.get('lesson')).toBe('CrossFit 101');

  await fireEvent.click(screen.getByRole('button', { name: 'HyCross' }));

  await waitFor(() => {
    expect(within(detail).getByRole('heading', { name: 'HyCross' })).toBeInTheDocument();
  });
  expect(
    within(detail).getByRole('heading', { name: 'Warming-up & Mobility' }),
  ).toBeInTheDocument();
  expect(within(detail).getByRole('heading', { name: 'MetCon' })).toBeInTheDocument();
  expect(within(detail).queryByRole('heading', { name: 'Strength' })).not.toBeInTheDocument();
  expect(new URLSearchParams(window.location.search).get('lesson')).toBe('HyCross');
});

it('restores the selected lesson from the URL and clears it on back navigation', async () => {
  setUrl(`/?date=2026-07-06&lesson=${encodeURIComponent('CrossFit 101')}`);
  const fetchMock = stubWeekFetch();

  render(Page);

  const detail = await screen.findByTestId('lesson-detail');
  expect(detail).toHaveTextContent('CrossFit 101');
  expect(detail).toHaveTextContent('- 20 Cal Bike/ROw');
  expect(fetchedWeeks(fetchMock)).toContain('2026-07-06');

  // Simulate the back button returning to the plain week URL.
  window.history.pushState(null, '', '/?week=2026-07-06');
  window.dispatchEvent(new Event('popstate'));

  await waitFor(() => {
    expect(screen.queryByTestId('lesson-detail')).not.toBeInTheDocument();
  });
});

it('shows an error state rather than a blank page when the week request fails', async () => {
  setUrl('/?week=2026-07-06');
  let attempts = 0;
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    attempts += 1;
    if (attempts === 1) {
      return new Response(JSON.stringify({ error: 'boom' }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      });
    }
    const url = new URL(String(input), 'http://localhost');
    const weekParam = url.searchParams.get('week') ?? '2026-07-06';
    return new Response(JSON.stringify(weekWithMondayLessons(weekParam)), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);

  render(Page);

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Could not load this week');
  expect(alert).toHaveTextContent('boom');
  expect(screen.getByTestId('app-title')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Next week' })).toBeInTheDocument();

  await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => {
    expect(screen.getAllByTestId('calendar-day')).toHaveLength(7);
  });
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
