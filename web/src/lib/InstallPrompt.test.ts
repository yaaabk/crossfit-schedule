import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import InstallPrompt from './InstallPrompt.svelte';

const DISMISSED_KEY = 'crossfit-schedule.install-dismissed';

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

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, 'userAgent');
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

it('shows Install on beforeinstallprompt and hides after the accepted choice', async () => {
  stubUserAgent('Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36');
  render(InstallPrompt);

  expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();

  const { event, prompt, resolveChoice } = createInstallEvent();
  window.dispatchEvent(event);

  expect(event.defaultPrevented).toBe(true);
  const installButton = await screen.findByRole('button', { name: 'Install' });
  await fireEvent.click(installButton);
  expect(prompt).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('install-prompt')).toBeInTheDocument();

  resolveChoice({ outcome: 'accepted', platform: 'web' });
  await waitFor(() => {
    expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();
  });
});

it('hides the card after the dismissed install choice', async () => {
  stubUserAgent('Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36');
  render(InstallPrompt);

  const { event, resolveChoice } = createInstallEvent();
  window.dispatchEvent(event);
  await fireEvent.click(await screen.findByRole('button', { name: 'Install' }));

  resolveChoice({ outcome: 'dismissed', platform: 'web' });
  await waitFor(() => {
    expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();
  });
});

it('hides the card after appinstalled', async () => {
  stubUserAgent('Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36');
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
])('shows Home Screen steps on %s', async (_device, userAgent) => {
  stubUserAgent(userAgent);
  render(InstallPrompt);

  expect(await screen.findByTestId('install-prompt')).toHaveTextContent(
    'Tap Share, then Add to Home Screen.',
  );
  expect(screen.queryByRole('button', { name: 'Install' })).not.toBeInTheDocument();
});

it('stays hidden when no install event fires on Android', async () => {
  stubUserAgent('Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36');
  render(InstallPrompt);

  await Promise.resolve();
  expect(screen.queryByTestId('install-prompt')).not.toBeInTheDocument();
});

it('hides the card in standalone mode', async () => {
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

it('stores a dismissal and keeps the card hidden on the next render', async () => {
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
