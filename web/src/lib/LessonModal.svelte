<script lang="ts">
  import Modal from '#lib/Modal.svelte';
  import type { ScheduleLesson } from '#lib/schedule';

  const SECTIONS = [
    { key: 'warmingUp', title: 'Warming-up & Mobility' },
    { key: 'strength', title: 'Strength' },
    { key: 'metcon', title: 'MetCon' },
  ] as const;

  interface Props {
    lesson: ScheduleLesson;
    weekday: string;
    date: string;
    dateLabel: string;
    onClose: () => void;
  }

  let { lesson, weekday, date, dateLabel, onClose }: Props = $props();

  const titleId = 'lesson-modal-title';
</script>

<Modal labelId={titleId} testId="lesson-modal" size="fixed" closeOnPanelPress {onClose}>
  <header
    data-testid="lesson-modal-header"
    class="flex shrink-0 items-start justify-between gap-4 border-b border-charcoal/10 p-5 sm:p-6"
  >
    <div>
      <h2 id={titleId} class="text-2xl font-black uppercase leading-tight tracking-tight">
        {lesson.name}
      </h2>
      <p class="mt-1 text-sm font-medium text-charcoal/70">
        {weekday} · <time datetime={date}>{dateLabel}</time>
      </p>
    </div>
    <button
      type="button"
      aria-label="Close"
      class="-mr-1 -mt-1 flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-charcoal/25 bg-chalk px-3 text-lg font-black uppercase text-charcoal hover:border-signal hover:text-signal"
      onclick={() => onClose()}
    >
      <span aria-hidden="true">×</span>
    </button>
  </header>

  <div data-testid="lesson-modal-body" class="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
    <div class="grid gap-5 sm:grid-cols-3">
      {#each SECTIONS as section (section.key)}
        {#if lesson.sections[section.key].length > 0}
          <section aria-labelledby={`${titleId}-${section.key}`}>
            <h3
              id={`${titleId}-${section.key}`}
              class="text-sm font-black uppercase tracking-wide text-charcoal/80"
            >
              {section.title}
            </h3>
            <ul class="mt-2 list-disc space-y-1 pl-5">
              {#each lesson.sections[section.key] as line, index (index)}
                <li>{line}</li>
              {/each}
            </ul>
          </section>
        {/if}
      {/each}
    </div>
  </div>
</Modal>
