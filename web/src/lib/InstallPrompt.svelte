<script lang="ts">
  import { onMount } from 'svelte';
  import Modal from '#lib/Modal.svelte';

  const DISMISSED_KEY = 'crossfit-schedule.install-dismissed';
  const TITLE_ID = 'install-prompt-title';

  interface BeforeInstallPromptEvent extends Event {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  }

  let installEvent = $state<BeforeInstallPromptEvent | null>(null);
  let showPrompt = $state(false);
  let showIOSSteps = $state(false);
  let returnFocusTo: HTMLElement | null = null;

  function isStandalone(): boolean {
    const displayMode =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;
    if (displayMode?.matches === true) return true;
    return (navigator as Navigator & { standalone?: boolean }).standalone === true;
  }

  function isDismissed(): boolean {
    try {
      return window.localStorage.getItem(DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  }

  function isAppleMobile(): boolean {
    const userAgent = navigator.userAgent ?? '';
    if (/iPad|iPhone|iPod/.test(userAgent)) return true;
    return /Macintosh/.test(userAgent) && navigator.maxTouchPoints > 1;
  }

  function openPrompt() {
    if (!showPrompt) {
      const active = document.activeElement;
      returnFocusTo = active instanceof HTMLElement && active !== document.body ? active : null;
    }
    showPrompt = true;
  }

  function restoreFocus() {
    const target = returnFocusTo;
    returnFocusTo = null;
    if (target !== null && target.isConnected) {
      target.focus();
    }
  }

  function hidePrompt() {
    showPrompt = false;
    installEvent = null;
    restoreFocus();
  }

  function dismiss() {
    hidePrompt();
    try {
      window.localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // Storage can be unavailable in private browsing; dismissing still hides the prompt.
    }
  }

  async function install() {
    const event = installEvent;
    if (event === null) return;
    installEvent = null;
    try {
      await event.prompt();
      await event.userChoice;
    } finally {
      hidePrompt();
    }
  }

  function handleBeforeInstallPrompt(event: Event) {
    if (isStandalone() || isDismissed()) return;
    event.preventDefault();
    installEvent = event as BeforeInstallPromptEvent;
    openPrompt();
  }

  function handleAppInstalled() {
    hidePrompt();
  }

  onMount(() => {
    if (isStandalone() || isDismissed()) return;
    if (isAppleMobile()) {
      showIOSSteps = true;
      openPrompt();
    }
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  });
</script>

{#if showPrompt}
  <Modal labelId={TITLE_ID} testId="install-prompt" size="content" onClose={dismiss}>
    <div class="p-5 sm:p-6">
      <h2 id={TITLE_ID} class="text-lg font-black uppercase tracking-wide">Add to Home Screen</h2>
      {#if showIOSSteps}
        <p data-testid="install-ios-steps" class="mt-2 text-sm text-charcoal/80">
          Tap Share, then Add to Home Screen.
        </p>
      {:else if installEvent !== null}
        <p class="mt-2 text-sm text-charcoal/80">
          Install CrossFit Schedule for quick access to the weekly workouts.
        </p>
      {/if}
      <div class="mt-5 flex flex-wrap items-center justify-end gap-2">
        {#if installEvent !== null && !showIOSSteps}
          <button
            type="button"
            data-testid="install-button"
            class="min-h-11 rounded-md bg-signal px-4 py-2 text-sm font-black uppercase tracking-wide text-charcoal hover:brightness-95"
            onclick={install}
          >
            Install
          </button>
        {/if}
        <button
          type="button"
          aria-label="Dismiss install prompt"
          data-testid="dismiss-install"
          class="min-h-11 rounded-md border border-charcoal/25 bg-chalk px-3 py-2 text-xs font-bold uppercase tracking-wide text-charcoal hover:border-signal hover:text-signal"
          onclick={dismiss}
        >
          Dismiss
        </button>
      </div>
    </div>
  </Modal>
{/if}
