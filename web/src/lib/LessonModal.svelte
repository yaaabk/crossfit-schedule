<script lang="ts">
  import { onMount } from 'svelte';
  import type { ScheduleLesson } from '#lib/schedule';

  const SECTIONS = [
    { key: 'warmingUp', title: 'Warming-up & Mobility' },
    { key: 'strength', title: 'Strength' },
    { key: 'metcon', title: 'MetCon' },
  ] as const;

  const FOCUSABLE_SELECTOR =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  interface Props {
    lesson: ScheduleLesson;
    weekday: string;
    date: string;
    dateLabel: string;
    onClose: () => void;
  }

  let { lesson, weekday, date, dateLabel, onClose }: Props = $props();

  const titleId = 'lesson-modal-title';

  let dialogElement = $state<HTMLElement | null>(null);
  let closeButton = $state<HTMLButtonElement | null>(null);

  function handleBackdropClick(event: MouseEvent) {
    if (event.target === event.currentTarget) {
      onClose();
    }
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;

    const dialog = dialogElement;
    if (dialog === null) return;

    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      (element) => element.getAttribute('aria-hidden') !== 'true',
    );
    if (focusable.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;

    if (active === dialog || !dialog.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  onMount(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButton?.focus();
    window.addEventListener('keydown', handleKeydown);

    return () => {
      window.removeEventListener('keydown', handleKeydown);
      document.body.style.overflow = previousOverflow;
    };
  });
</script>

<div
  role="presentation"
  data-testid="lesson-modal-backdrop"
  class="fixed inset-0 z-50 flex items-end justify-center bg-charcoal/70 sm:items-center sm:p-6"
  onclick={handleBackdropClick}
  onkeydown={handleKeydown}
>
  <div
    bind:this={dialogElement}
    role="dialog"
    aria-modal="true"
    aria-labelledby={titleId}
    tabindex="-1"
    data-testid="lesson-modal"
    class="max-h-[90dvh] w-full overflow-y-auto rounded-t-2xl border-t-4 border-t-signal bg-chalk p-5 text-charcoal shadow-2xl sm:max-w-2xl sm:rounded-2xl sm:p-6"
  >
    <div class="flex items-start justify-between gap-4">
      <div>
        <h2 id={titleId} class="text-2xl font-black uppercase leading-tight tracking-tight">
          {lesson.name}
        </h2>
        <p class="mt-1 text-sm font-medium text-charcoal/70">
          {weekday} · <time datetime={date}>{dateLabel}</time>
        </p>
      </div>
      <button
        bind:this={closeButton}
        type="button"
        aria-label="Close"
        class="-mr-1 -mt-1 flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-charcoal/25 bg-chalk px-3 text-lg font-black uppercase text-charcoal hover:border-signal hover:text-signal"
        onclick={() => onClose()}
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>

    <div class="mt-5 grid gap-5 sm:grid-cols-3">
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
</div>
