#!/usr/bin/env bun
/**
 * End-to-end smoke check for the app.
 *
 * Starts the real server entry point on an ephemeral port with a temporary
 * `DATA_DIR` and seeding enabled, waits for `/health`, checks the health, hello,
 * SPA root and seeded schedule responses, then restarts with the same directory
 * to confirm the seed does not import again. The temporary directory is always
 * removed and the server is always stopped. Exits non-zero on any failure, so
 * `bun run smoke` is safe to use in CI and in an Agent run.
 *
 * The SPA root is served from `web/build`, which `bun run build` creates. Run
 * `bun run check` (which builds first) or `bun run build` before this script.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** How long the server may take to start answering requests. */
const READY_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 100;

const root = join(import.meta.dir, '..');

/** Binds port 0 to let the OS pick a free port, then releases it. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      if (address === null || typeof address === 'string') {
        probe.close();
        reject(new Error('could not determine a free port'));
        return;
      }
      const { port } = address;
      probe.close(() => resolve(port));
    });
  });
}

/** Polls `/health` until the server answers or the timeout expires. */
async function waitForHealth(baseUrl: string, exited: () => number | null): Promise<Response> {
  const deadline = Date.now() + READY_TIMEOUT_MS;

  while (Date.now() < deadline) {
    const exitCode = exited();
    if (exitCode !== null) {
      throw new Error(`the server exited with code ${exitCode} before answering /health`);
    }
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return response;
    } catch {
      // Not listening yet; retry until the deadline.
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }

  throw new Error(`the server did not answer /health within ${READY_TIMEOUT_MS / 1000}s`);
}

async function startServer(dataDir: string) {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = Bun.spawn([process.execPath, 'server/src/index.ts'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      SEED_SCHEDULES: 'true',
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const stdout = new Response(child.stdout).text();
  const stderr = new Response(child.stderr).text();

  return {
    baseUrl,
    child,
    stdout,
    stderr,
    async stop(): Promise<void> {
      if (child.exitCode === null) {
        child.kill();
      }
      await child.exited;
    },
  };
}

function expectCacheControl(path: string, response: Response, expected: string): void {
  const actual = response.headers.get('cache-control');
  if (actual !== expected) {
    throw new Error(`${path} returned Cache-Control ${actual ?? '(none)'}, expected ${expected}`);
  }
}

async function checkHashedAssets(baseUrl: string, html: string): Promise<void> {
  const assets = new Set<string>();
  for (const match of html.matchAll(
    /(?:href|src)=["'](\/_app\/immutable\/[^"']+\.(?:css|js))["']/gi,
  )) {
    assets.add(match[1]);
  }
  const urls = [...assets];
  if (!urls.some((url) => url.endsWith('.css'))) {
    throw new Error('/ does not reference a hashed CSS file under /_app/immutable/');
  }
  if (!urls.some((url) => url.endsWith('.js'))) {
    throw new Error('/ does not reference a hashed JavaScript file under /_app/immutable/');
  }
  for (const url of urls) {
    const response = await fetch(`${baseUrl}${url}`);
    if (!response.ok) {
      throw new Error(`${url} returned HTTP ${response.status}`);
    }
    expectCacheControl(url, response, 'public, max-age=31536000, immutable');
  }
}

function hasLink(html: string, rel: string, href: string): boolean {
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const relValue = /\brel=["']([^"']+)["']/i.exec(tag)?.[1] ?? '';
    const hrefValue = /\bhref=["']([^"']+)["']/i.exec(tag)?.[1] ?? '';
    if (relValue.split(/\s+/).includes(rel) && hrefValue === href) return true;
  }
  return false;
}

function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 24 || signature.some((value, index) => bytes[index] !== value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

interface ManifestIcon {
  src?: unknown;
  sizes?: unknown;
  type?: unknown;
  purpose?: unknown;
}

async function checkInstallAssets(baseUrl: string, html: string): Promise<void> {
  const manifestResponse = await fetch(`${baseUrl}/manifest.webmanifest`);
  if (!manifestResponse.ok) {
    throw new Error(`/manifest.webmanifest returned HTTP ${manifestResponse.status}`);
  }
  expectCacheControl('/manifest.webmanifest', manifestResponse, 'no-cache');
  const manifestType = manifestResponse.headers.get('content-type') ?? '';
  if (!manifestType.includes('application/manifest+json')) {
    throw new Error(
      `/manifest.webmanifest returned content-type ${manifestType || '(none)'}, expected application/manifest+json`,
    );
  }
  const manifest = (await manifestResponse.json()) as Record<string, unknown>;
  const expected: Record<string, unknown> = {
    name: 'CrossFit Schedule',
    short_name: 'CrossFit',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    theme_color: '#1f2328',
    background_color: '#e7e4dd',
  };
  for (const [key, value] of Object.entries(expected)) {
    if (manifest[key] !== value) {
      throw new Error(
        `/manifest.webmanifest ${key} is ${JSON.stringify(manifest[key])}, expected ${JSON.stringify(value)}`,
      );
    }
  }
  if (!Array.isArray(manifest.icons)) {
    throw new Error('/manifest.webmanifest has no icons array');
  }
  const icons = manifest.icons as ManifestIcon[];
  const requiredIcons = [
    { src: '/icons/icon-192.png', sizes: '192x192', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', purpose: 'any' },
    { src: '/icons/icon-maskable-512.png', sizes: '512x512', purpose: 'maskable' },
  ];
  for (const required of requiredIcons) {
    const found = icons.find((icon) => icon.src === required.src);
    if (!found) {
      throw new Error(`/manifest.webmanifest is missing icon ${required.src}`);
    }
    if (found.sizes !== required.sizes) {
      throw new Error(
        `/manifest.webmanifest icon ${required.src} has sizes ${JSON.stringify(found.sizes)}, expected ${required.sizes}`,
      );
    }
    if (found.type !== 'image/png') {
      throw new Error(
        `/manifest.webmanifest icon ${required.src} has type ${JSON.stringify(found.type)}, expected image/png`,
      );
    }
    if (found.purpose !== required.purpose) {
      throw new Error(
        `/manifest.webmanifest icon ${required.src} has purpose ${JSON.stringify(found.purpose)}, expected ${required.purpose}`,
      );
    }
  }

  async function checkPng(path: string, expectedSize?: string): Promise<void> {
    const response = await fetch(`${baseUrl}${path}`);
    if (!response.ok) {
      throw new Error(`${path} returned HTTP ${response.status}`);
    }
    expectCacheControl(path, response, 'no-cache');
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.startsWith('image/png')) {
      throw new Error(
        `${path} returned content-type ${contentType || '(none)'}, expected image/png`,
      );
    }
    const size = pngSize(new Uint8Array(await response.arrayBuffer()));
    if (size === null) {
      throw new Error(`${path} is not a valid PNG`);
    }
    const [width, height] = [size.width, size.height];
    if (expectedSize !== undefined) {
      const [expectedWidth, expectedHeight] = expectedSize.split('x').map(Number);
      if (width !== expectedWidth || height !== expectedHeight) {
        throw new Error(`${path} is ${width}x${height}, expected ${expectedSize}`);
      }
    }
  }

  for (const icon of icons) {
    if (typeof icon.src !== 'string') {
      throw new Error(`/manifest.webmanifest icon has invalid src ${JSON.stringify(icon.src)}`);
    }
    await checkPng(icon.src, typeof icon.sizes === 'string' ? icon.sizes : undefined);
  }
  await checkPng('/icons/apple-touch-icon.png', '180x180');

  if (!hasLink(html, 'manifest', '/manifest.webmanifest')) {
    throw new Error('/ does not link the web manifest');
  }
  if (!hasLink(html, 'apple-touch-icon', '/icons/apple-touch-icon.png')) {
    throw new Error('/ does not link the Apple touch icon');
  }
  if (!hasLink(html, 'icon', '/favicon.svg')) {
    throw new Error('/ does not link the favicon');
  }
  for (const path of ['/favicon.svg', '/robots.txt']) {
    const response = await fetch(`${baseUrl}${path}`);
    if (!response.ok) {
      throw new Error(`${path} returned HTTP ${response.status}`);
    }
    expectCacheControl(path, response, 'no-cache');
  }
  if (!/<meta\b[^>]*\bname=["']theme-color["'][^>]*\bcontent=["']#1f2328["']/i.test(html)) {
    throw new Error('/ does not set the theme colour');
  }
}

async function checkBasics(baseUrl: string, child: { exitCode: number | null }): Promise<void> {
  const health = await waitForHealth(baseUrl, () => child.exitCode);
  expectCacheControl('/health', health, 'no-store');
  const healthBody = (await health.json()) as { status?: unknown };
  if (healthBody.status !== 'ok') {
    throw new Error(`/health returned ${JSON.stringify(healthBody)}, expected {"status":"ok"}`);
  }

  const hello = await fetch(`${baseUrl}/api/hello`);
  if (!hello.ok) {
    throw new Error(`/api/hello returned HTTP ${hello.status}`);
  }
  expectCacheControl('/api/hello', hello, 'no-store');
  const helloBody = (await hello.json()) as { message?: unknown };
  if (typeof helloBody.message !== 'string' || helloBody.message.trim() === '') {
    throw new Error(`/api/hello returned ${JSON.stringify(helloBody)}, expected a message`);
  }

  const page = await fetch(baseUrl);
  if (!page.ok) {
    throw new Error(`/ returned HTTP ${page.status}; run \`bun run build\` so web/build exists`);
  }
  expectCacheControl('/', page, 'no-store');
  const contentType = page.headers.get('content-type') ?? '';
  if (!contentType.includes('text/html')) {
    throw new Error(`/ returned content-type ${contentType || '(none)'}, expected text/html`);
  }
  const html = await page.text();
  if (!html.toLowerCase().includes('<!doctype html')) {
    throw new Error('/ did not return the SPA shell');
  }

  const admin = await fetch(`${baseUrl}/admin`);
  if (!admin.ok) {
    throw new Error(`/admin returned HTTP ${admin.status}`);
  }
  expectCacheControl('/admin', admin, 'no-store');
  const adminType = admin.headers.get('content-type') ?? '';
  if (!adminType.includes('text/html')) {
    throw new Error(`/admin returned content-type ${adminType || '(none)'}, expected text/html`);
  }

  await checkInstallAssets(baseUrl, html);
  await checkHashedAssets(baseUrl, html);
}

async function checkSeededData(baseUrl: string, phase: string): Promise<void> {
  const week = await fetch(`${baseUrl}/api/schedule/week?week=2026-07-06`);
  if (!week.ok) {
    throw new Error(`/api/schedule/week?week=2026-07-06 returned HTTP ${week.status} ${phase}`);
  }
  const weekBody = await week.text();
  for (const lesson of ['CrossFit 101', 'HyCross']) {
    if (!weekBody.includes(lesson)) {
      throw new Error(
        `/api/schedule/week?week=2026-07-06 did not contain "${lesson}" ${phase}: ${weekBody}`,
      );
    }
  }
  const joinedLine = '- 20 DB in Neck Alternating Lunges';
  if (!weekBody.includes(joinedLine)) {
    throw new Error(
      `/api/schedule/week?week=2026-07-06 did not contain the joined wrapped line "${joinedLine}" ${phase}: ${weekBody}`,
    );
  }

  const newWeek = await fetch(`${baseUrl}/api/schedule/week?week=2026-12-21`);
  if (!newWeek.ok) {
    throw new Error(`/api/schedule/week?week=2026-12-21 returned HTTP ${newWeek.status} ${phase}`);
  }
  const newWeekBody = await newWeek.text();
  for (const expected of ['"weekStart":"2026-12-21"', '2026-12-27', 'CrossFit 101', 'HyCross']) {
    if (!newWeekBody.includes(expected)) {
      throw new Error(
        `/api/schedule/week?week=2026-12-21 did not contain "${expected}" ${phase}: ${newWeekBody}`,
      );
    }
  }

  const imports = await fetch(`${baseUrl}/api/admin/imports`);
  if (!imports.ok) {
    throw new Error(`/api/admin/imports returned HTTP ${imports.status} ${phase}`);
  }
  const importsBody = (await imports.json()) as { imports?: unknown };
  if (!Array.isArray(importsBody.imports)) {
    throw new Error(`/api/admin/imports returned ${JSON.stringify(importsBody)} ${phase}`);
  }
  if (importsBody.imports.length !== 5) {
    throw new Error(
      `/api/admin/imports had ${importsBody.imports.length} entries ${phase}, expected 5`,
    );
  }
}

async function main(): Promise<void> {
  const dataDir = await mkdtemp(join(tmpdir(), 'crossfit-schedule-smoke-'));
  const logs: Array<{ stdout: Promise<string>; stderr: Promise<string> }> = [];
  let failure: unknown;

  try {
    const first = await startServer(dataDir);
    logs.push(first);
    try {
      await checkBasics(first.baseUrl, first.child);
      await checkSeededData(first.baseUrl, 'on first start');
    } finally {
      await first.stop();
    }

    const second = await startServer(dataDir);
    logs.push(second);
    try {
      await checkBasics(second.baseUrl, second.child);
      await checkSeededData(second.baseUrl, 'after restart');
    } finally {
      await second.stop();
    }

    console.log(
      `smoke: /health, /api/hello, /, /admin, cache headers, install assets, hashed assets, seeded weeks with a joined line and five imports answered before and after restart on ${first.baseUrl}`,
    );
  } catch (error) {
    failure = error;
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }

  if (failure !== undefined) {
    console.error(`smoke: ${failure instanceof Error ? failure.message : String(failure)}`);
    const outputs = await Promise.all(
      logs.map(async ({ stdout, stderr }) => ({ out: await stdout, err: await stderr })),
    );
    for (const { out, err } of outputs) {
      if (out.trim() !== '') console.error(out.trim());
      if (err.trim() !== '') console.error(err.trim());
    }
    process.exit(1);
  }
}

await main();
