import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import InstallPrompt from './InstallPrompt.svelte';

const DISMISSED_KEY = 'crossfit-schedule.install-dismissed';
const ANDROID_USER_AGENT = 'Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36';

interface InstallChoice {
  outcome: 'accepted' | 'dismissed';
  platform: string;
}

function stubUserAgent(userAgent: string) {
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    get: () => userAgent,
  });
}

function stubMatchMedia(standalone: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: standalone && query.includes('display-mode: standalone'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

function createInstallEvent() {
  const prompt = vi.fn().mockResolvedValue(undefined);
  let resolveChoice!: (choice: InstallChoice) => void;
  const userChoice = new Promise<InstallChoice>((resolve) => {
    resolveChoice = resolve;
  });
  const event = new Event('beforeinstallprompt', { cancelable: true });
  Object.defineProperties(event, {
    prompt: { value: prompt },
    userChoice: { value: userChoice },
  });
  return { event, prompt, resolveChoice };
}

function createOpener() {
  const opener = document.createElement('button');
  opener.type = 'button';
  opener.textContent = 'Open';
  document.body.appendChild(opener);
  opener.focus();
  return opener;
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  document.querySelectorAll('body > button').forEach((button) => button.remove());
  Reflect.deleteProperty(navigator, 'userAgent');
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

it('opens a centered modal dialog with Install and Dismiss on beforeinstallprompt', async () => {
  stubUserAgent(ANDROID_USER_AGENT);
  render(InstallPrompt);

  expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();

  const { event } = createInstallEvent();
  window.dispatchEvent(event);

  expect(event.defaultPrevented).toBe(true);
  const dialog = await screen.findByRole('dialog', { name: 'Add to Home Screen' });
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect(screen.getByTestId('install-prompt-backdrop').className).toContain('items-center');
  expect(screen.getByTestId('install-prompt-backdrop').className).toContain('justify-center');
  expect(screen.getByRole('button', { name: 'Install' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Dismiss install prompt' })).toBeInTheDocument();
});

it('opens on beforeinstallprompt and hides after the accepted install choice', async () => {
  stubUserAgent(ANDROID_USER_AGENT);
  render(InstallPrompt);

  const { event, prompt, resolveChoice } = createInstallEvent();
  window.dispatchEvent(event);

  const installButton = await screen.findByRole('button', { name: 'Install' });
  await fireEvent.click(installButton);
  expect(prompt).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('install-prompt')).toBeInTheDocument();

  resolveChoice({ outcome: 'accepted', platform: 'web' });
  await waitFor(() => {
    expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();
  });
});

it('hides the modal after the dismissed install choice', async () => {
  stubUserAgent(ANDROID_USER_AGENT);
  render(InstallPrompt);

  const { event, resolveChoice } = createInstallEvent();
  window.dispatchEvent(event);
  await fireEvent.click(await screen.findByRole('button', { name: 'Install' }));

  resolveChoice({ outcome: 'dismissed', platform: 'web' });
  await waitFor(() => {
    expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();
  });
});

it('hides the modal after appinstalled', async () => {
  stubUserAgent(ANDROID_USER_AGENT);
  render(InstallPrompt);

  const { event } = createInstallEvent();
  window.dispatchEvent(event);
  await screen.findByTestId('install-prompt');

  window.dispatchEvent(new Event('appinstalled'));
  await waitFor(() => {
    expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();
  });
});

it.each([
  ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15'],
  ['iPad', 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15'],
])('shows Home Screen steps in a modal on %s', async (_device, userAgent) => {
  stubUserAgent(userAgent);
  render(InstallPrompt);

  const dialog = await screen.findByRole('dialog', { name: 'Add to Home Screen' });
  expect(dialog).toHaveTextContent('Tap Share, then Add to Home Screen.');
  expect(screen.getByTestId('install-ios-steps')).toHaveTextContent(
    'Tap Share, then Add to Home Screen.',
  );
  expect(screen.queryByRole('button', { name: 'Install' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Dismiss install prompt' })).toBeInTheDocument();
});

it('stays hidden when no install event fires on Android', async () => {
  stubUserAgent(ANDROID_USER_AGENT);
  render(InstallPrompt);

  await Promise.resolve();
  expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();
});

it('closes on Dismiss, stores the dismissal, and restores focus and scrolling', async () => {
  stubUserAgent(ANDROID_USER_AGENT);
  const opener = createOpener();
  render(InstallPrompt);

  const { event } = createInstallEvent();
  window.dispatchEvent(event);

  const installButton = await screen.findByRole('button', { name: 'Install' });
  expect(installButton).toHaveFocus();
  expect(document.body.style.overflow).toBe('hidden');

  await fireEvent.click(screen.getByRole('button', { name: 'Dismiss install prompt' }));

  await waitFor(() => {
    expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();
  });
  expect(window.localStorage.getItem(DISMISSED_KEY)).toBe('1');
  expect(opener).toHaveFocus();
  expect(document.body.style.overflow).toBe('');
});

it('closes on Escape, stores the dismissal, and restores focus and scrolling', async () => {
  stubUserAgent(ANDROID_USER_AGENT);
  const opener = createOpener();
  render(InstallPrompt);

  const { event } = createInstallEvent();
  window.dispatchEvent(event);

  const installButton = await screen.findByRole('button', { name: 'Install' });
  await fireEvent.keyDown(installButton, { key: 'Escape' });

  await waitFor(() => {
    expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();
  });
  expect(window.localStorage.getItem(DISMISSED_KEY)).toBe('1');
  expect(opener).toHaveFocus();
  expect(document.body.style.overflow).toBe('');
});

it('closes on a backdrop press, stores the dismissal, and restores focus', async () => {
  stubUserAgent(ANDROID_USER_AGENT);
  const opener = createOpener();
  render(InstallPrompt);

  const { event } = createInstallEvent();
  window.dispatchEvent(event);
  const dialog = await screen.findByRole('dialog', { name: 'Add to Home Screen' });

  await fireEvent.click(dialog);
  expect(screen.getByTestId('install-prompt')).toBeInTheDocument();

  await fireEvent.pointerDown(dialog, {
    pointerId: 1,
    pointerType: 'touch',
    button: 0,
    clientX: 100,
    clientY: 100,
  });
  await fireEvent.pointerUp(dialog, {
    pointerId: 1,
    pointerType: 'touch',
    button: 0,
    clientX: 100,
    clientY: 100,
  });
  expect(screen.getByTestId('install-prompt')).toBeInTheDocument();

  await fireEvent.click(screen.getByTestId('install-prompt-backdrop'));

  await waitFor(() => {
    expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();
  });
  expect(window.localStorage.getItem(DISMISSED_KEY)).toBe('1');
  expect(opener).toHaveFocus();
});

it('keeps Tab focus inside the dialog', async () => {
  stubUserAgent(ANDROID_USER_AGENT);
  render(InstallPrompt);

  const { event } = createInstallEvent();
  window.dispatchEvent(event);

  const dialog = await screen.findByRole('dialog', { name: 'Add to Home Screen' });
  const installButton = screen.getByRole('button', { name: 'Install' });
  const dismissButton = screen.getByRole('button', { name: 'Dismiss install prompt' });
  expect(installButton).toHaveFocus();

  dismissButton.focus();
  await fireEvent.keyDown(dismissButton, { key: 'Tab' });
  expect(installButton).toHaveFocus();

  installButton.focus();
  await fireEvent.keyDown(installButton, { key: 'Tab', shiftKey: true });
  expect(dismissButton).toHaveFocus();
  expect(dialog.contains(document.activeElement)).toBe(true);
});

it('hides the modal in standalone mode', async () => {
  stubMatchMedia(true);
  stubUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15');
  render(InstallPrompt);

  await Promise.resolve();
  expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();

  const { event } = createInstallEvent();
  window.dispatchEvent(event);
  await Promise.resolve();
  expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();
});

it('stays hidden when a dismissal is stored and keeps it hidden on the next render', async () => {
  stubUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15');
  window.localStorage.setItem(DISMISSED_KEY, '1');
  render(InstallPrompt);

  await Promise.resolve();
  expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();

  const { event } = createInstallEvent();
  window.dispatchEvent(event);
  await Promise.resolve();
  expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();
});

it('stores a dismissal from the modal and keeps it hidden on the next render', async () => {
  stubUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15');
  render(InstallPrompt);

  await fireEvent.click(await screen.findByRole('button', { name: 'Dismiss install prompt' }));
  expect(window.localStorage.getItem(DISMISSED_KEY)).toBe('1');
  expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();

  cleanup();
  render(InstallPrompt);
  await Promise.resolve();
  expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();

  const { event } = createInstallEvent();
  window.dispatchEvent(event);
  await Promise.resolve();
  expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();
});
