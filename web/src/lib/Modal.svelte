<script lang="ts">
  import { onMount, type Snippet } from 'svelte';

  const FOCUSABLE_SELECTOR =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  const PANEL_CLASSES = {
    fixed: 'h-[min(42rem,calc(100dvh-2rem))] w-[min(42rem,calc(100vw-2rem))] overflow-hidden',
    content: 'max-h-[calc(100dvh-2rem)] w-[min(28rem,calc(100vw-2rem))] overflow-y-auto',
  } as const;

  interface Props {
    labelId: string;
    testId: string;
    size?: keyof typeof PANEL_CLASSES;
    onClose: () => void;
    children: Snippet;
  }

  let { labelId, testId, size = 'content', onClose, children }: Props = $props();

  let dialogElement = $state<HTMLElement | null>(null);

  function focusableElements(dialog: HTMLElement): HTMLElement[] {
    return Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      (element) => element.getAttribute('aria-hidden') !== 'true',
    );
  }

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

    const focusable = focusableElements(dialog);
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
    const dialog = dialogElement;
    if (dialog !== null) {
      const first = focusableElements(dialog)[0];
      (first ?? dialog).focus();
    }
    window.addEventListener('keydown', handleKeydown);

    return () => {
      window.removeEventListener('keydown', handleKeydown);
      document.body.style.overflow = previousOverflow;
    };
  });
</script>

<div
  role="presentation"
  data-testid={`${testId}-backdrop`}
  class="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/70 p-4"
  onclick={handleBackdropClick}
>
  <div
    bind:this={dialogElement}
    role="dialog"
    aria-modal="true"
    aria-labelledby={labelId}
    tabindex="-1"
    data-testid={testId}
    class="flex flex-col rounded-2xl border-t-4 border-t-signal bg-chalk text-charcoal shadow-2xl {PANEL_CLASSES[
      size
    ]}"
  >
    {@render children()}
  </div>
</div>
