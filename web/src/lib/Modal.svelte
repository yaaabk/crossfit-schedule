<script lang="ts">
  import { onMount, type Snippet } from 'svelte';

  const FOCUSABLE_SELECTOR =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const INTERACTIVE_SELECTOR =
    'a[href], button, input, select, textarea, [role="button"], [contenteditable="true"]';
  const PANEL_PRESS_SLOP_PX = 8;

  const PANEL_CLASSES = {
    fixed: 'h-[calc(100dvh-0.5rem)] w-[min(48rem,calc(100vw-0.5rem))] overflow-hidden',
    content: 'max-h-[calc(100dvh-2rem)] w-[min(28rem,calc(100vw-2rem))] overflow-y-auto',
  } as const;

  interface Props {
    labelId: string;
    testId: string;
    size?: keyof typeof PANEL_CLASSES;
    closeOnPanelPress?: boolean;
    onClose: () => void;
    children: Snippet;
  }

  let {
    labelId,
    testId,
    size = 'content',
    closeOnPanelPress = false,
    onClose,
    children,
  }: Props = $props();

  let dialogElement = $state<HTMLElement | null>(null);

  type PressSource = 'pointer' | 'mouse' | 'touch';

  interface PanelPress {
    source: PressSource;
    id: number;
    startX: number;
    startY: number;
    exceeded: boolean;
    scrolled: boolean;
  }

  let panelPress: PanelPress | null = null;
  let blockPanelClick = false;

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

  function isInteractiveTarget(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest(INTERACTIVE_SELECTOR) !== null;
  }

  function isScrollbarPress(target: EventTarget | null, clientX: number, clientY: number): boolean {
    let element = target instanceof Element ? target : null;
    while (element !== null) {
      if (element instanceof HTMLElement) {
        const rect = element.getBoundingClientRect();
        const scrollbarWidth = element.offsetWidth - element.clientWidth;
        const scrollbarHeight = element.offsetHeight - element.clientHeight;
        const onVerticalScrollbar =
          scrollbarWidth > 0 && clientX >= rect.left + element.clientWidth && clientX <= rect.right;
        const onHorizontalScrollbar =
          scrollbarHeight > 0 &&
          clientY >= rect.top + element.clientHeight &&
          clientY <= rect.bottom;
        if (onVerticalScrollbar || onHorizontalScrollbar) return true;
      }
      element = element.parentElement;
    }
    return false;
  }

  function startPanelPress(
    source: PressSource,
    id: number,
    x: number,
    y: number,
    target: EventTarget | null,
  ) {
    if (!closeOnPanelPress) return;
    blockPanelClick = false;
    if (panelPress !== null) return;
    if (isInteractiveTarget(target)) return;
    if (isScrollbarPress(target, x, y)) {
      blockPanelClick = true;
      return;
    }
    panelPress = {
      source,
      id,
      startX: x,
      startY: y,
      exceeded: false,
      scrolled: false,
    };
  }

  function movePanelPress(source: PressSource, id: number, x: number, y: number) {
    const press = panelPress;
    if (press === null || press.source !== source || press.id !== id) return;
    if (Math.hypot(x - press.startX, y - press.startY) > PANEL_PRESS_SLOP_PX) {
      press.exceeded = true;
    }
  }

  function endPanelPress(source: PressSource, id: number, x: number, y: number) {
    const press = panelPress;
    if (press === null || press.source !== source || press.id !== id) return;
    panelPress = null;
    if (Math.hypot(x - press.startX, y - press.startY) > PANEL_PRESS_SLOP_PX) {
      press.exceeded = true;
    }
    blockPanelClick = true;
    if (!press.exceeded && !press.scrolled) {
      onClose();
    }
  }

  function cancelPanelPress(source: PressSource, id: number) {
    const press = panelPress;
    if (press === null || press.source !== source || press.id !== id) return;
    panelPress = null;
    blockPanelClick = true;
  }

  function handlePointerDown(event: PointerEvent) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.button !== undefined && event.button !== 0) return;
    startPanelPress('pointer', event.pointerId ?? 0, event.clientX, event.clientY, event.target);
  }

  function handlePointerMove(event: PointerEvent) {
    movePanelPress('pointer', event.pointerId ?? 0, event.clientX, event.clientY);
  }

  function handlePointerUp(event: PointerEvent) {
    endPanelPress('pointer', event.pointerId ?? 0, event.clientX, event.clientY);
  }

  function handlePointerCancel(event: PointerEvent) {
    cancelPanelPress('pointer', event.pointerId ?? 0);
  }

  function handleMouseDown(event: MouseEvent) {
    if (event.button !== 0 || panelPress !== null) return;
    startPanelPress('mouse', 0, event.clientX, event.clientY, event.target);
  }

  function handleMouseMove(event: MouseEvent) {
    movePanelPress('mouse', 0, event.clientX, event.clientY);
  }

  function handleMouseUp(event: MouseEvent) {
    endPanelPress('mouse', 0, event.clientX, event.clientY);
  }

  function touchPoint(event: TouchEvent, preferChanged: boolean): Touch | null {
    const changed = event.changedTouches?.[0] ?? null;
    const active = event.touches?.[0] ?? null;
    return preferChanged ? (changed ?? active) : (active ?? changed);
  }

  function handleTouchStart(event: TouchEvent) {
    if (panelPress !== null) return;
    const touch = touchPoint(event, true);
    if (touch === null) return;
    startPanelPress('touch', touch.identifier ?? 0, touch.clientX, touch.clientY, event.target);
  }

  function handleTouchMove(event: TouchEvent) {
    const touch = touchPoint(event, false);
    if (touch === null) return;
    movePanelPress('touch', touch.identifier ?? 0, touch.clientX, touch.clientY);
  }

  function handleTouchEnd(event: TouchEvent) {
    const touch = touchPoint(event, true);
    if (touch === null) return;
    endPanelPress('touch', touch.identifier ?? 0, touch.clientX, touch.clientY);
  }

  function handleTouchCancel(event: TouchEvent) {
    const touch = touchPoint(event, true);
    if (touch === null) return;
    cancelPanelPress('touch', touch.identifier ?? 0);
  }

  function handlePanelScroll() {
    if (panelPress !== null) {
      panelPress.scrolled = true;
    }
  }

  function handlePanelClick(event: MouseEvent) {
    if (!closeOnPanelPress) return;
    if (isInteractiveTarget(event.target)) return;
    if (blockPanelClick) {
      blockPanelClick = false;
      return;
    }
    onClose();
  }

  onMount(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const dialog = dialogElement;
    if (dialog !== null) {
      const first = focusableElements(dialog)[0];
      (first ?? dialog).focus();
      dialog.addEventListener('scroll', handlePanelScroll, { capture: true, passive: true });
    }
    window.addEventListener('keydown', handleKeydown);

    return () => {
      if (dialog !== null) {
        dialog.removeEventListener('scroll', handlePanelScroll, true);
      }
      window.removeEventListener('keydown', handleKeydown);
      document.body.style.overflow = previousOverflow;
    };
  });
</script>

<div
  role="presentation"
  data-testid={`${testId}-backdrop`}
  class="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/70 {size === 'fixed'
    ? 'p-1'
    : 'p-4'}"
  onclick={handleBackdropClick}
>
  <!-- svelte-ignore a11y_click_events_have_key_events -->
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
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={handlePointerUp}
    onpointercancel={handlePointerCancel}
    onmousedown={handleMouseDown}
    onmousemove={handleMouseMove}
    onmouseup={handleMouseUp}
    ontouchstart={handleTouchStart}
    ontouchmove={handleTouchMove}
    ontouchend={handleTouchEnd}
    ontouchcancel={handleTouchCancel}
    onclick={handlePanelClick}
  >
    {@render children()}
  </div>
</div>
