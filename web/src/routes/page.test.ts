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

async function renderAndOpenLesson(url = '/?week=2026-07-06') {
  setUrl(url);
  stubWeekFetch();
  render(Page);

  const trigger = await screen.findByRole('button', { name: 'CrossFit 101' });
  await fireEvent.click(trigger);

  const dialog = await screen.findByRole('dialog', { name: 'CrossFit 101' });
  return { trigger, dialog };
}

it('opens a lesson in a modal with its sections and hides empty ones', async () => {
  const { dialog } = await renderAndOpenLesson();

  expect(dialog).toHaveAttribute('aria-modal', 'true');
  const heading = within(dialog).getByRole('heading', { name: 'CrossFit 101' });
  expect(dialog).toHaveAttribute('aria-labelledby', heading.id);
  expect(dialog).toHaveTextContent('Monday');
  expect(dialog).toHaveTextContent('6 July 2026');
  expect(
    within(dialog).getByRole('heading', { name: 'Warming-up & Mobility' }),
  ).toBeInTheDocument();
  expect(within(dialog).getByRole('heading', { name: 'Strength' })).toBeInTheDocument();
  expect(within(dialog).getByRole('heading', { name: 'MetCon' })).toBeInTheDocument();
  // Lesson names and lines are shown verbatim.
  expect(dialog).toHaveTextContent('Back squat 5x5');
  expect(dialog).toHaveTextContent('- 20 Cal Bike/ROw');

  const params = new URLSearchParams(window.location.search);
  expect(params.get('week')).toBe('2026-07-06');
  expect(params.get('date')).toBe('2026-07-06');
  expect(params.get('lesson')).toBe('CrossFit 101');

  expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveFocus();
  expect(document.body.style.overflow).toBe('hidden');
});

it('updates the open modal when another lesson is picked and hides its empty section', async () => {
  const { dialog } = await renderAndOpenLesson();

  const hyCrossButton = screen.getByRole('button', { name: 'HyCross' });
  await fireEvent.click(hyCrossButton);

  await waitFor(() => {
    expect(within(dialog).getByRole('heading', { name: 'HyCross' })).toBeInTheDocument();
  });
  expect(screen.getByRole('dialog')).toBe(dialog);
  expect(
    within(dialog).getByRole('heading', { name: 'Warming-up & Mobility' }),
  ).toBeInTheDocument();
  expect(within(dialog).getByRole('heading', { name: 'MetCon' })).toBeInTheDocument();
  expect(within(dialog).queryByRole('heading', { name: 'Strength' })).not.toBeInTheDocument();
  expect(dialog).toHaveTextContent('HyCross warm-up');
  expect(dialog).toHaveTextContent('Sprint finisher');

  const params = new URLSearchParams(window.location.search);
  expect(params.get('week')).toBe('2026-07-06');
  expect(params.get('date')).toBe('2026-07-06');
  expect(params.get('lesson')).toBe('HyCross');

  await fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  expect(hyCrossButton).toHaveFocus();
});

it('opens the modal from date and lesson URL parameters after the week loads', async () => {
  setUrl(`/?date=2026-07-06&lesson=${encodeURIComponent('CrossFit 101')}`);
  const fetchMock = stubWeekFetch();

  render(Page);

  const dialog = await screen.findByRole('dialog', { name: 'CrossFit 101' });
  expect(dialog).toHaveTextContent('CrossFit 101');
  expect(dialog).toHaveTextContent('- 20 Cal Bike/ROw');
  expect(fetchedWeeks(fetchMock)).toContain('2026-07-06');
});

it('shows a centered fixed-size panel with a fixed header and a scrolling body', async () => {
  const { dialog } = await renderAndOpenLesson();
  const backdrop = screen.getByTestId('lesson-modal-backdrop');

  expect(backdrop.className).toContain('items-center');
  expect(backdrop.className).toContain('justify-center');
  expect(backdrop.className).toContain('p-1');
  expect(dialog.className).toContain('h-[calc(100dvh-0.5rem)]');
  expect(dialog.className).toContain('w-[min(48rem,calc(100vw-0.5rem))]');
  expect(dialog.className).toContain('overflow-hidden');

  const header = within(dialog).getByTestId('lesson-modal-header');
  const body = within(dialog).getByTestId('lesson-modal-body');
  expect(header.className).toContain('shrink-0');
  expect(body.className).toContain('flex-1');
  expect(body.className).toContain('overflow-y-auto');
  expect(within(header).getByRole('heading', { name: 'CrossFit 101' })).toBeInTheDocument();
  expect(within(header).queryByRole('heading', { name: 'MetCon' })).not.toBeInTheDocument();
  expect(within(body).getByRole('heading', { name: 'MetCon' })).toBeInTheDocument();
});

it('keeps the same fixed panel size for a short and a long workout', async () => {
  setUrl('/?week=2026-07-06');
  const longLesson = makeLesson('Long Workout', {
    metcon: Array.from({ length: 40 }, (_, index) => `Exercise ${index + 1}`),
  });
  stubWeekFetch((weekStart) => makeWeek(weekStart, { [weekStart]: [crossFit101, longLesson] }));

  render(Page);

  await fireEvent.click(await screen.findByRole('button', { name: 'CrossFit 101' }));
  const shortDialog = await screen.findByRole('dialog', { name: 'CrossFit 101' });
  const shortPanelClass = shortDialog.className;

  await fireEvent.click(screen.getByRole('button', { name: 'Long Workout' }));
  await waitFor(() => {
    expect(screen.getByRole('dialog', { name: 'Long Workout' })).toBeInTheDocument();
  });
  const longDialog = screen.getByRole('dialog', { name: 'Long Workout' });
  expect(longDialog.className).toBe(shortPanelClass);
  expect(within(longDialog).getByTestId('lesson-modal-body').className).toContain(
    'overflow-y-auto',
  );
});

it('closes the modal on a plain click inside the panel and restores focus', async () => {
  const { trigger, dialog } = await renderAndOpenLesson();
  const body = within(dialog).getByTestId('lesson-modal-body');

  await fireEvent.click(body);

  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  expect(trigger).toHaveFocus();
  const params = new URLSearchParams(window.location.search);
  expect(params.get('date')).toBeNull();
  expect(params.get('lesson')).toBeNull();
  expect(document.body.style.overflow).toBe('');
});

it('closes the modal on a tap inside the panel with at most 8px of movement', async () => {
  const { trigger, dialog } = await renderAndOpenLesson();
  const body = within(dialog).getByTestId('lesson-modal-body');

  await fireEvent.pointerDown(body, {
    pointerId: 1,
    pointerType: 'mouse',
    button: 0,
    clientX: 100,
    clientY: 100,
  });
  await fireEvent.pointerMove(body, { pointerId: 1, clientX: 108, clientY: 100 });
  await fireEvent.pointerUp(body, { pointerId: 1, clientX: 108, clientY: 100 });

  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  expect(trigger).toHaveFocus();
  expect(new URLSearchParams(window.location.search).get('lesson')).toBeNull();
  expect(document.body.style.overflow).toBe('');
});

it('keeps the modal open and the body scrollable after a pointer drag over 8px', async () => {
  const { dialog } = await renderAndOpenLesson();
  const body = within(dialog).getByTestId('lesson-modal-body');

  await fireEvent.pointerDown(body, {
    pointerId: 1,
    pointerType: 'mouse',
    button: 0,
    clientX: 100,
    clientY: 100,
  });
  await fireEvent.pointerMove(body, { pointerId: 1, clientX: 120, clientY: 100 });
  await fireEvent.pointerUp(body, { pointerId: 1, clientX: 120, clientY: 100 });
  await fireEvent.click(body);

  expect(screen.getByRole('dialog', { name: 'CrossFit 101' })).toBe(dialog);
  expect(new URLSearchParams(window.location.search).get('lesson')).toBe('CrossFit 101');
  expect(document.body.style.overflow).toBe('hidden');
  expect(body.className).toContain('overflow-y-auto');
});

it('keeps the modal open after a touch drag inside the panel', async () => {
  const { dialog } = await renderAndOpenLesson();
  const body = within(dialog).getByTestId('lesson-modal-body');

  await fireEvent.touchStart(body, {
    touches: [{ identifier: 1, clientX: 100, clientY: 100 }],
    changedTouches: [{ identifier: 1, clientX: 100, clientY: 100 }],
  });
  await fireEvent.touchMove(body, {
    touches: [{ identifier: 1, clientX: 130, clientY: 100 }],
    changedTouches: [{ identifier: 1, clientX: 130, clientY: 100 }],
  });
  await fireEvent.touchEnd(body, {
    touches: [],
    changedTouches: [{ identifier: 1, clientX: 130, clientY: 100 }],
  });

  expect(screen.getByRole('dialog', { name: 'CrossFit 101' })).toBe(dialog);
  expect(new URLSearchParams(window.location.search).get('lesson')).toBe('CrossFit 101');
});

it('keeps the modal open when the panel scrolls during a press', async () => {
  const { dialog } = await renderAndOpenLesson();
  const body = within(dialog).getByTestId('lesson-modal-body');

  await fireEvent.pointerDown(body, {
    pointerId: 1,
    pointerType: 'mouse',
    button: 0,
    clientX: 100,
    clientY: 100,
  });
  await fireEvent.scroll(body);
  await fireEvent.pointerUp(body, { pointerId: 1, clientX: 100, clientY: 100 });

  expect(screen.getByRole('dialog', { name: 'CrossFit 101' })).toBe(dialog);
  expect(new URLSearchParams(window.location.search).get('lesson')).toBe('CrossFit 101');
  expect(document.body.style.overflow).toBe('hidden');
});

it('keeps the modal open on a scrollbar press inside the panel', async () => {
  const { dialog } = await renderAndOpenLesson();
  const body = within(dialog).getByTestId('lesson-modal-body');
  Object.defineProperties(body, {
    offsetWidth: { configurable: true, value: 200 },
    clientWidth: { configurable: true, value: 185 },
  });
  body.getBoundingClientRect = () =>
    ({ left: 0, right: 200, top: 0, bottom: 400, width: 200, height: 400 }) as DOMRect;

  await fireEvent.pointerDown(body, {
    pointerId: 1,
    pointerType: 'mouse',
    button: 0,
    clientX: 190,
    clientY: 100,
  });
  await fireEvent.pointerUp(body, { pointerId: 1, clientX: 190, clientY: 100 });
  await fireEvent.click(body);

  expect(screen.getByRole('dialog', { name: 'CrossFit 101' })).toBe(dialog);
  expect(new URLSearchParams(window.location.search).get('lesson')).toBe('CrossFit 101');
});

it('closes the modal with the close button, clears date and lesson, and restores focus', async () => {
  const { trigger, dialog } = await renderAndOpenLesson();
  expect(document.body.style.overflow).toBe('hidden');

  await fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));

  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  expect(trigger).toHaveFocus();
  const params = new URLSearchParams(window.location.search);
  expect(params.get('week')).toBe('2026-07-06');
  expect(params.get('date')).toBeNull();
  expect(params.get('lesson')).toBeNull();
  expect(document.body.style.overflow).toBe('');
});

it('closes the modal with Escape and restores focus to the lesson button', async () => {
  const { trigger, dialog } = await renderAndOpenLesson();

  await fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Close' }), {
    key: 'Escape',
  });

  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  expect(trigger).toHaveFocus();
  expect(new URLSearchParams(window.location.search).get('date')).toBeNull();
  expect(new URLSearchParams(window.location.search).get('lesson')).toBeNull();
});

it('locks page scroll while the lesson modal is open and restores it on close', async () => {
  const { dialog } = await renderAndOpenLesson();
  expect(document.body.style.overflow).toBe('hidden');

  await fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Close' }), {
    key: 'Escape',
  });

  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  expect(document.body.style.overflow).toBe('');
});

it('closes the modal on a backdrop press and restores focus to the lesson button', async () => {
  const { trigger } = await renderAndOpenLesson();

  await fireEvent.click(screen.getByTestId('lesson-modal-backdrop'));

  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  expect(trigger).toHaveFocus();
  expect(new URLSearchParams(window.location.search).get('lesson')).toBeNull();
});

it('closes the modal on browser Back and restores focus to the lesson button', async () => {
  const { trigger } = await renderAndOpenLesson();

  // Simulate the back button returning to the plain week URL.
  window.history.pushState(null, '', '/?week=2026-07-06');
  window.dispatchEvent(new Event('popstate'));

  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  expect(trigger).toHaveFocus();
  const params = new URLSearchParams(window.location.search);
  expect(params.get('week')).toBe('2026-07-06');
  expect(params.get('date')).toBeNull();
  expect(params.get('lesson')).toBeNull();
});

it('keeps Tab focus inside the modal', async () => {
  const { dialog } = await renderAndOpenLesson();
  const close = within(dialog).getByRole('button', { name: 'Close' });
  expect(close).toHaveFocus();

  await fireEvent.keyDown(close, { key: 'Tab' });
  expect(close).toHaveFocus();

  await fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
  expect(close).toHaveFocus();
  expect(dialog.contains(document.activeElement)).toBe(true);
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
