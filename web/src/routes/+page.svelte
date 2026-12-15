<script lang="ts">
  import { onMount } from 'svelte';
  import {
    fetchScheduleWeek,
    type ScheduleDay,
    type ScheduleLesson,
    type ScheduleWeek,
  } from '#lib/schedule';

  const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const MONTHS = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  const SECTIONS = [
    { key: 'warmingUp', title: 'Warming-up & Mobility' },
    { key: 'strength', title: 'Strength' },
    { key: 'metcon', title: 'MetCon' },
  ] as const;

  const DAY_MS = 86_400_000;
  const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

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

  function formatDate(time: number): string {
    const date = new Date(time);
    const year = String(date.getUTCFullYear()).padStart(4, '0');
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function addDays(date: string, days: number): string {
    const time = parseCalendarDate(date);
    if (time === null) throw new Error(`Invalid calendar date: ${date}`);
    return formatDate(time + days * DAY_MS);
  }

  /** Monday of the week containing `date` (a `YYYY-MM-DD` string). */
  function mondayOfWeek(date: string): string {
    const time = parseCalendarDate(date);
    if (time === null) throw new Error(`Invalid calendar date: ${date}`);
    const offset = (new Date(time).getUTCDay() + 6) % 7;
    return formatDate(time - offset * DAY_MS);
  }

  /** Monday of the current week, based on the local calendar date. */
  function currentWeekStart(): string {
    const now = new Date();
    const local = `${String(now.getFullYear()).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return mondayOfWeek(local);
  }

  function weekdayName(date: string): string {
    const time = parseCalendarDate(date);
    if (time === null) return '';
    return WEEKDAYS[(new Date(time).getUTCDay() + 6) % 7];
  }

  function formatLongDate(date: string): string {
    const time = parseCalendarDate(date);
    if (time === null) return date;
    const parsed = new Date(time);
    return `${parsed.getUTCDate()} ${MONTHS[parsed.getUTCMonth()]} ${parsed.getUTCFullYear()}`;
  }

  interface UrlSelection {
    weekStart: string;
    date: string | null;
    lesson: string | null;
  }

  function readUrlSelection(): UrlSelection {
    const params = new URLSearchParams(window.location.search);
    const dateParam = params.get('date');
    const weekParam = params.get('week');
    const lessonParam = params.get('lesson');
    if (dateParam !== null && parseCalendarDate(dateParam) !== null) {
      return {
        weekStart: mondayOfWeek(dateParam),
        date: dateParam,
        lesson: lessonParam !== null && lessonParam !== '' ? lessonParam : null,
      };
    }
    if (weekParam !== null && parseCalendarDate(weekParam) !== null) {
      return { weekStart: mondayOfWeek(weekParam), date: null, lesson: null };
    }
    return { weekStart: currentWeekStart(), date: null, lesson: null };
  }

  function syncUrl(updates: {
    week?: string | null;
    date?: string | null;
    lesson?: string | null;
  }) {
    const params = new URLSearchParams(window.location.search);
    if (updates.week !== undefined) {
      if (updates.week) params.set('week', updates.week);
      else params.delete('week');
    }
    if (updates.date !== undefined) {
      if (updates.date) params.set('date', updates.date);
      else params.delete('date');
    }
    if (updates.lesson !== undefined) {
      if (updates.lesson) params.set('lesson', updates.lesson);
      else params.delete('lesson');
    }
    const query = params.toString();
    const url = query === '' ? window.location.pathname : `${window.location.pathname}?${query}`;
    const current = `${window.location.pathname}${window.location.search}`;
    if (url !== current) {
      window.history.pushState(null, '', url);
    }
  }

  const initial: UrlSelection =
    typeof window === 'undefined'
      ? { weekStart: currentWeekStart(), date: null, lesson: null }
      : readUrlSelection();

  let weekStart = $state(initial.weekStart);
  let selectedDate = $state<string | null>(initial.date);
  let selectedLessonName = $state<string | null>(initial.lesson);
  let week = $state<ScheduleWeek | null>(null);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let requestSeq = 0;

  const selectedDay = $derived(week?.days.find((day) => day.date === selectedDate) ?? null);
  const selectedLesson = $derived(
    selectedDay?.lessons.find((lesson) => lesson.name === selectedLessonName) ?? null,
  );
  const isEmptyWeek = $derived(week !== null && week.days.every((day) => day.lessons.length === 0));
  const weekRangeLabel = $derived(
    `${formatLongDate(weekStart)} – ${formatLongDate(addDays(weekStart, 6))}`,
  );

  async function loadWeek(start: string) {
    const seq = ++requestSeq;
    loading = true;
    error = null;
    try {
      const data = await fetchScheduleWeek(start);
      if (seq !== requestSeq) return;
      week = data;
      weekStart = data.weekStart;
    } catch (cause) {
      if (seq !== requestSeq) return;
      week = null;
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (seq === requestSeq) {
        loading = false;
      }
    }
  }

  function goToWeek(start: string) {
    weekStart = start;
    selectedDate = null;
    selectedLessonName = null;
    syncUrl({ week: start, date: null, lesson: null });
    void loadWeek(start);
  }

  function selectLesson(day: ScheduleDay, lesson: ScheduleLesson) {
    if (selectedDate === day.date && selectedLessonName === lesson.name) return;
    selectedDate = day.date;
    selectedLessonName = lesson.name;
    syncUrl({ week: mondayOfWeek(day.date), date: day.date, lesson: lesson.name });
  }

  function handlePopState() {
    const selection = readUrlSelection();
    weekStart = selection.weekStart;
    selectedDate = selection.date;
    selectedLessonName = selection.lesson;
    void loadWeek(selection.weekStart);
  }

  onMount(() => {
    void loadWeek(weekStart);
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  });
</script>

<main class="mx-auto flex min-h-dvh w-full max-w-7xl flex-col gap-6 p-4 sm:p-8">
  <header class="flex flex-col gap-4">
    <div>
      <h1 data-testid="app-title" class="text-3xl font-bold tracking-tight sm:text-4xl">
        crossfit-schedule
      </h1>
      <p class="mt-1 text-neutral-500">Weekly CrossFit calendar</p>
    </div>

    <nav aria-label="Week navigation" class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="rounded-lg border border-neutral-300 px-4 py-2 font-medium hover:bg-neutral-100"
        onclick={() => goToWeek(addDays(weekStart, -7))}
      >
        Previous week
      </button>
      <button
        type="button"
        class="rounded-lg border border-neutral-300 px-4 py-2 font-medium hover:bg-neutral-100"
        onclick={() => goToWeek(currentWeekStart())}
      >
        Today
      </button>
      <button
        type="button"
        class="rounded-lg border border-neutral-300 px-4 py-2 font-medium hover:bg-neutral-100"
        onclick={() => goToWeek(addDays(weekStart, 7))}
      >
        Next week
      </button>
      <p data-testid="week-range" class="ml-1 font-medium text-neutral-700">{weekRangeLabel}</p>
    </nav>
  </header>

  {#if error !== null}
    <section
      role="alert"
      data-testid="week-error"
      class="rounded-xl border border-red-300 bg-red-50 p-6 text-red-900"
    >
      <h2 class="text-xl font-semibold">Could not load this week</h2>
      <p class="mt-2">
        Failed to load the schedule for this week. Please try again.{error !== ''
          ? ` ${error}`
          : ''}
      </p>
      <button
        type="button"
        class="mt-4 rounded-lg border border-red-300 bg-white px-4 py-2 font-medium hover:bg-red-100"
        onclick={() => loadWeek(weekStart)}
      >
        Retry
      </button>
    </section>
  {:else if loading && week === null}
    <p data-testid="week-loading" class="text-neutral-500">Loading schedule…</p>
  {:else if week !== null}
    {#if isEmptyWeek}
      <p data-testid="empty-week" class="rounded-xl bg-neutral-100 p-4 text-neutral-700">
        No schedule has been uploaded for this week yet. Go to the
        <a href="/admin" class="font-medium underline">admin page</a> to upload a schedule PDF.
      </p>
    {/if}

    <div data-testid="calendar" class="grid gap-4 sm:grid-cols-2 xl:grid-cols-7">
      {#each week.days as day (day.date)}
        <section
          data-testid="calendar-day"
          data-date={day.date}
          aria-label={`${weekdayName(day.date)} ${formatLongDate(day.date)}`}
          class="rounded-xl border border-neutral-200 bg-white p-4"
        >
          <h2 class="text-lg font-semibold">{weekdayName(day.date)}</h2>
          <p class="text-sm text-neutral-500">
            <time datetime={day.date}>{formatLongDate(day.date)}</time>
          </p>

          {#if day.note && day.note.length > 0}
            <div class="mt-3">
              {#each day.note as line, index (index)}
                <p class="text-sm font-medium text-neutral-700">{line}</p>
              {/each}
            </div>
          {/if}

          {#if day.lessons.length === 0}
            <p class="mt-3 text-sm text-neutral-500">No lessons</p>
          {:else}
            <ul class="mt-3 flex flex-col gap-2">
              {#each day.lessons as lesson, index (`${day.date}-${index}`)}
                <li>
                  <button
                    type="button"
                    aria-pressed={selectedDate === day.date && selectedLessonName === lesson.name}
                    class="w-full rounded-lg border px-3 py-2 text-left font-medium {selectedDate ===
                      day.date && selectedLessonName === lesson.name
                      ? 'border-neutral-900 bg-neutral-900 text-white'
                      : 'border-neutral-300 hover:bg-neutral-100'}"
                    onclick={() => selectLesson(day, lesson)}
                  >
                    {lesson.name}
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </section>
      {/each}
    </div>

    {#if selectedLesson !== null && selectedDay !== null}
      <section
        data-testid="lesson-detail"
        aria-live="polite"
        class="rounded-xl border border-neutral-200 bg-white p-6"
      >
        <h2 class="text-2xl font-semibold">{selectedLesson.name}</h2>
        <p class="mt-1 text-neutral-500">
          {weekdayName(selectedDay.date)} · {formatLongDate(selectedDay.date)}
        </p>

        <div class="mt-6 grid gap-6 md:grid-cols-3">
          {#each SECTIONS as section (section.key)}
            {#if selectedLesson.sections[section.key].length > 0}
              <div>
                <h3 class="font-semibold">{section.title}</h3>
                <ul class="mt-2 list-disc space-y-1 pl-5">
                  {#each selectedLesson.sections[section.key] as line, index (index)}
                    <li>{line}</li>
                  {/each}
                </ul>
              </div>
            {/if}
          {/each}
        </div>
      </section>
    {/if}
  {/if}
</main>
