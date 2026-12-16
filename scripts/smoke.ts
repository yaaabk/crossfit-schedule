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

async function checkBasics(baseUrl: string, child: { exitCode: number | null }): Promise<void> {
  const health = await waitForHealth(baseUrl, () => child.exitCode);
  const healthBody = (await health.json()) as { status?: unknown };
  if (healthBody.status !== 'ok') {
    throw new Error(`/health returned ${JSON.stringify(healthBody)}, expected {"status":"ok"}`);
  }

  const hello = await fetch(`${baseUrl}/api/hello`);
  if (!hello.ok) {
    throw new Error(`/api/hello returned HTTP ${hello.status}`);
  }
  const helloBody = (await hello.json()) as { message?: unknown };
  if (typeof helloBody.message !== 'string' || helloBody.message.trim() === '') {
    throw new Error(`/api/hello returned ${JSON.stringify(helloBody)}, expected a message`);
  }

  const page = await fetch(baseUrl);
  if (!page.ok) {
    throw new Error(`/ returned HTTP ${page.status}; run \`bun run build\` so web/build exists`);
  }
  const contentType = page.headers.get('content-type') ?? '';
  if (!contentType.includes('text/html')) {
    throw new Error(`/ returned content-type ${contentType || '(none)'}, expected text/html`);
  }
  const html = await page.text();
  if (!html.toLowerCase().includes('<!doctype html')) {
    throw new Error('/ did not return the SPA shell');
  }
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

  const imports = await fetch(`${baseUrl}/api/admin/imports`);
  if (!imports.ok) {
    throw new Error(`/api/admin/imports returned HTTP ${imports.status} ${phase}`);
  }
  const importsBody = (await imports.json()) as { imports?: unknown };
  if (!Array.isArray(importsBody.imports)) {
    throw new Error(`/api/admin/imports returned ${JSON.stringify(importsBody)} ${phase}`);
  }
  if (importsBody.imports.length !== 4) {
    throw new Error(
      `/api/admin/imports had ${importsBody.imports.length} entries ${phase}, expected 4`,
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
      `smoke: /health, /api/hello, /, seeded week and four imports answered before and after restart on ${first.baseUrl}`,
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
