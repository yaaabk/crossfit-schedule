<script lang="ts">
  import { onMount, tick } from 'svelte';
  import InstallPrompt from '#lib/InstallPrompt.svelte';
  import LessonModal from '#lib/LessonModal.svelte';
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

  /** Today's local calendar date as a `YYYY-MM-DD` string. */
  function currentLocalDate(): string {
    const now = new Date();
    return `${String(now.getFullYear()).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  /** Monday of the current week, based on the local calendar date. */
  function currentWeekStart(): string {
    return mondayOfWeek(currentLocalDate());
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

  function syncUrl(
    updates: {
      week?: string | null;
      date?: string | null;
      lesson?: string | null;
    },
    options: { replace?: boolean } = {},
  ) {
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
      if (options.replace) {
        window.history.replaceState(null, '', url);
      } else {
        window.history.pushState(null, '', url);
      }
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
  let lessonOpener: HTMLElement | null = null;

  const selectedDay = $derived(week?.days.find((day) => day.date === selectedDate) ?? null);
  const selectedLesson = $derived(
    selectedDay?.lessons.find((lesson) => lesson.name === selectedLessonName) ?? null,
  );
  const isEmptyWeek = $derived(week !== null && week.days.every((day) => day.lessons.length === 0));
  const weekRangeLabel = $derived(
    `${formatLongDate(weekStart)} – ${formatLongDate(addDays(weekStart, 6))}`,
  );

  function prefersReducedMotion(): boolean {
    return (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  function scrollTodayIntoView() {
    const today = currentLocalDate();
    const card = document.querySelector<HTMLElement>(
      `[data-testid="calendar-day"][data-date="${today}"]`,
    );
    if (card === null || typeof card.scrollIntoView !== 'function') return;
    card.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start',
    });
  }

  async function loadWeek(start: string) {
    const seq = ++requestSeq;
    loading = true;
    error = null;
    let loaded = false;
    try {
      const data = await fetchScheduleWeek(start);
      if (seq !== requestSeq) return;
      week = data;
      weekStart = data.weekStart;
      loaded = true;
    } catch (cause) {
      if (seq !== requestSeq) return;
      week = null;
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (seq === requestSeq) {
        loading = false;
      }
    }
    if (loaded && seq === requestSeq) {
      await tick();
      if (seq === requestSeq && selectedLesson === null) scrollTodayIntoView();
    }
  }

  function goToWeek(start: string) {
    weekStart = start;
    selectedDate = null;
    selectedLessonName = null;
    syncUrl({ week: start, date: null, lesson: null });
    void loadWeek(start);
  }

  function findLessonButton(date: string | null, lesson: string | null): HTMLElement | null {
    if (date === null || lesson === null) return null;
    for (const button of document.querySelectorAll<HTMLElement>('[data-lesson-trigger]')) {
      if (button.dataset.date === date && button.dataset.lesson === lesson) {
        return button;
      }
    }
    return null;
  }

  function restoreLessonFocus(date: string | null, lesson: string | null) {
    const opener = lessonOpener;
    lessonOpener = null;
    const target = opener !== null && opener.isConnected ? opener : findLessonButton(date, lesson);
    target?.focus();
  }

  function selectLesson(day: ScheduleDay, lesson: ScheduleLesson, trigger: HTMLElement) {
    lessonOpener = trigger;
    if (selectedDate === day.date && selectedLessonName === lesson.name) return;
    selectedDate = day.date;
    selectedLessonName = lesson.name;
    syncUrl({ week: mondayOfWeek(day.date), date: day.date, lesson: lesson.name });
  }

  function closeLesson() {
    const date = selectedDate;
    const lesson = selectedLessonName;
    selectedDate = null;
    selectedLessonName = null;
    syncUrl({ week: weekStart, date: null, lesson: null }, { replace: true });
    restoreLessonFocus(date, lesson);
  }

  function handlePopState() {
    const previousDate = selectedDate;
    const previousLesson = selectedLessonName;
    const previousWeekStart = weekStart;
    const selection = readUrlSelection();
    weekStart = selection.weekStart;
    selectedDate = selection.date;
    selectedLessonName = selection.lesson;
    if (selection.weekStart !== previousWeekStart || week === null) {
      void loadWeek(selection.weekStart);
    }
    if (previousLesson !== null && selection.lesson === null) {
      restoreLessonFocus(previousDate, previousLesson);
    }
  }

  onMount(() => {
    void loadWeek(weekStart);
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  });
</script>

<main class="min-h-dvh bg-concrete font-sans text-charcoal">
  <header class="bg-charcoal text-chalk">
    <div class="mx-auto flex w-full max-w-7xl flex-col gap-1 px-4 py-5 sm:px-8 sm:py-7">
      <h1
        data-testid="app-title"
        class="text-2xl font-black uppercase leading-none tracking-tight sm:text-4xl"
      >
        crossfit-schedule
      </h1>
      <p class="text-xs font-bold uppercase tracking-[0.18em] text-chalk/70 sm:text-sm">
        Weekly CrossFit calendar
      </p>
    </div>
  </header>

  <InstallPrompt />

  <nav
    aria-label="Week navigation"
    class="sticky top-0 z-30 border-b border-chalk/15 bg-charcoal text-chalk shadow-md"
  >
    <div class="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-2 px-3 py-2 sm:px-8">
      <button
        type="button"
        class="min-h-11 rounded-md border border-chalk/35 px-3 py-2 text-xs font-bold uppercase tracking-wide text-chalk hover:border-signal hover:text-signal sm:text-sm"
        onclick={() => goToWeek(addDays(weekStart, -7))}
      >
        Previous week
      </button>
      <button
        type="button"
        class="min-h-11 rounded-md border border-chalk/35 px-3 py-2 text-xs font-bold uppercase tracking-wide text-chalk hover:border-signal hover:text-signal sm:text-sm"
        onclick={() => goToWeek(currentWeekStart())}
      >
        Today
      </button>
      <button
        type="button"
        class="min-h-11 rounded-md border border-chalk/35 px-3 py-2 text-xs font-bold uppercase tracking-wide text-chalk hover:border-signal hover:text-signal sm:text-sm"
        onclick={() => goToWeek(addDays(weekStart, 7))}
      >
        Next week
      </button>
      <p
        data-testid="week-range"
        class="w-full text-xs font-bold uppercase tracking-wide text-chalk/80 sm:ml-auto sm:w-auto sm:text-sm"
      >
        {weekRangeLabel}
      </p>
    </div>
  </nav>

  <div class="mx-auto flex w-full max-w-7xl flex-col gap-4 p-3 sm:gap-6 sm:p-8">
    {#if error !== null}
      <section
        role="alert"
        data-testid="week-error"
        class="rounded-xl border border-red-300 border-l-4 border-l-red-700 bg-chalk p-5 text-red-900 sm:p-6"
      >
        <h2 class="text-xl font-black uppercase tracking-tight">Could not load this week</h2>
        <p class="mt-2">
          Failed to load the schedule for this week. Please try again.{error !== ''
            ? ` ${error}`
            : ''}
        </p>
        <button
          type="button"
          class="mt-4 min-h-11 rounded-md border border-red-300 bg-chalk px-4 py-2 font-bold uppercase tracking-wide text-red-900 hover:bg-red-50"
          onclick={() => loadWeek(weekStart)}
        >
          Retry
        </button>
      </section>
    {:else if loading && week === null}
      <p
        data-testid="week-loading"
        class="p-2 text-sm font-bold uppercase tracking-wide text-charcoal/70"
      >
        Loading schedule…
      </p>
    {:else if week !== null}
      {#if isEmptyWeek}
        <p
          data-testid="empty-week"
          class="rounded-xl border border-charcoal/10 border-l-4 border-l-signal bg-chalk p-4 text-charcoal/80"
        >
          No schedule has been uploaded for this week yet. Go to the
          <a
            href="/admin"
            class="font-bold text-charcoal underline decoration-signal decoration-2 underline-offset-2"
          >
            admin page
          </a> to upload a schedule PDF.
        </p>
      {/if}

      <div
        data-testid="calendar"
        class="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-7"
      >
        {#each week.days as day (day.date)}
          {@const isToday = day.date === currentLocalDate()}
          <section
            data-testid="calendar-day"
            data-date={day.date}
            aria-label={`${weekdayName(day.date)} ${formatLongDate(day.date)}`}
            aria-current={isToday ? 'date' : undefined}
            class="calendar-day flex flex-col rounded-lg border bg-chalk p-3 shadow-sm sm:rounded-xl sm:p-4 {isToday
              ? 'border-signal ring-2 ring-signal/50'
              : 'border-charcoal/10'}"
          >
            <div class="flex items-start justify-between gap-2">
              <h2 class="text-sm font-black uppercase tracking-wide sm:text-base">
                {weekdayName(day.date)}
              </h2>
              {#if isToday}
                <span
                  data-testid="today-marker"
                  class="rounded bg-signal px-2 py-0.5 text-[0.7rem] font-black uppercase tracking-wide text-charcoal"
                >
                  Today
                </span>
              {/if}
            </div>
            <p class="mt-0.5 text-xs font-medium text-charcoal/70">
              <time datetime={day.date}>{formatLongDate(day.date)}</time>
            </p>

            {#if day.note && day.note.length > 0}
              <div class="mt-2">
                {#each day.note as line, index (index)}
                  <p class="text-sm font-medium text-charcoal/80">{line}</p>
                {/each}
              </div>
            {/if}

            {#if day.lessons.length === 0}
              <p class="mt-2 text-sm text-charcoal/70">No lessons</p>
            {:else}
              <ul class="mt-3 flex flex-col gap-2">
                {#each day.lessons as lesson, index (`${day.date}-${index}`)}
                  <li>
                    <button
                      type="button"
                      aria-pressed={selectedDate === day.date && selectedLessonName === lesson.name}
                      aria-haspopup="dialog"
                      data-lesson-trigger
                      data-date={day.date}
                      data-lesson={lesson.name}
                      class="min-h-11 w-full rounded-md border px-3 py-2 text-left text-sm font-bold uppercase tracking-wide transition-colors {selectedDate ===
                        day.date && selectedLessonName === lesson.name
                        ? 'border-charcoal bg-charcoal text-chalk'
                        : 'border-charcoal/25 bg-chalk text-charcoal hover:border-signal hover:bg-concrete'}"
                      onclick={(event) =>
                        selectLesson(day, lesson, event.currentTarget as HTMLElement)}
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
        <LessonModal
          lesson={selectedLesson}
          weekday={weekdayName(selectedDay.date)}
          date={selectedDay.date}
          dateLabel={formatLongDate(selectedDay.date)}
          onClose={closeLesson}
        />
      {/if}
    {/if}
  </div>
</main>
