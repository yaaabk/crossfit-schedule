<script lang="ts">
  import { onMount } from 'svelte';

  const DISMISSED_KEY = 'crossfit-schedule.install-dismissed';

  interface BeforeInstallPromptEvent extends Event {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  }

  let installEvent = $state<BeforeInstallPromptEvent | null>(null);
  let showPrompt = $state(false);
  let showIOSSteps = $state(false);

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

  function hidePrompt() {
    showPrompt = false;
    installEvent = null;
  }

  function dismiss() {
    hidePrompt();
    try {
      window.localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // Storage can be unavailable in private browsing; dismissing still hides the card.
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
      showPrompt = false;
    }
  }

  function handleBeforeInstallPrompt(event: Event) {
    if (isStandalone() || isDismissed()) return;
    event.preventDefault();
    installEvent = event as BeforeInstallPromptEvent;
    showPrompt = true;
  }

  function handleAppInstalled() {
    hidePrompt();
  }

  onMount(() => {
    if (isStandalone() || isDismissed()) return;
    if (isAppleMobile()) {
      showIOSSteps = true;
      showPrompt = true;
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
  <section
    data-testid="install-prompt"
    aria-label="Add CrossFit Schedule to your Home Screen"
    class="mx-auto w-full max-w-7xl px-3 pt-3 sm:px-8 sm:pt-4"
  >
    <div
      class="flex flex-col gap-3 rounded-xl border border-charcoal/10 border-l-4 border-l-signal bg-chalk p-4 text-charcoal shadow-sm sm:flex-row sm:items-center sm:justify-between"
    >
      <div class="min-w-0">
        <h2 class="text-sm font-black uppercase tracking-wide">Add to Home Screen</h2>
        {#if showIOSSteps}
          <p data-testid="install-ios-steps" class="mt-1 text-sm text-charcoal/80">
            Tap Share, then Add to Home Screen.
          </p>
        {:else if installEvent !== null}
          <p class="mt-1 text-sm text-charcoal/80">
            Install CrossFit Schedule for quick access to the weekly workouts.
          </p>
        {/if}
      </div>
      <div class="flex shrink-0 items-center gap-2">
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
  </section>
{/if}
