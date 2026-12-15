<script lang="ts">
  import { onMount } from 'svelte';
  import {
    fetchScheduleImports,
    uploadSchedulePdf,
    type ImportRecord,
    type ImportResult,
  } from '#lib/schedule';

  let file = $state<File | null>(null);
  let result = $state<ImportResult | null>(null);
  let error = $state<string | null>(null);
  let uploading = $state(false);
  // `null` until the first imports request resolves; the list from the server
  // is already newest-first and is shown in that order.
  let imports = $state<ImportRecord[] | null>(null);
  let importsError = $state<string | null>(null);
  let importsLoading = $state(true);

  async function loadImports() {
    importsLoading = true;
    try {
      imports = await fetchScheduleImports();
      importsError = null;
    } catch (cause) {
      // Keep any imports already on screen; only the refresh failed.
      importsError = cause instanceof Error ? cause.message : String(cause);
    } finally {
      importsLoading = false;
    }
  }

  function handleFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    file = input.files?.[0] ?? null;
  }

  async function handleSubmit(event: Event) {
    event.preventDefault();
    if (file === null) {
      error = 'Please choose a PDF file to upload.';
      return;
    }

    uploading = true;
    error = null;
    try {
      result = await uploadSchedulePdf(file);
      error = null;
    } catch (cause) {
      // A failed upload changes nothing on screen: the previous import
      // summary and past-imports list stay as they were.
      error = cause instanceof Error ? cause.message : String(cause);
      return;
    } finally {
      uploading = false;
    }
    // Show the new import in the past-imports list straight away. A failed
    // refresh leaves the previous summary and list on screen.
    void loadImports();
  }

  onMount(() => {
    void loadImports();
  });
</script>

<main class="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-6 p-4 sm:p-8">
  <header>
    <h1 class="text-3xl font-bold tracking-tight sm:text-4xl">Admin</h1>
    <p class="mt-1 text-neutral-500">
      Upload a schedule PDF to update the
      <a href="/" class="font-medium underline">weekly calendar</a>.
    </p>
  </header>

  <section class="rounded-xl border border-neutral-200 bg-white p-6">
    <h2 class="text-xl font-semibold">Upload schedule PDF</h2>

    <form data-testid="upload-form" class="mt-4 flex flex-col gap-4" onsubmit={handleSubmit}>
      <div>
        <label for="schedule-pdf" class="font-medium">Schedule PDF</label>
        <input
          id="schedule-pdf"
          name="file"
          type="file"
          accept="application/pdf,.pdf"
          class="mt-2 block w-full"
          onchange={handleFileChange}
        />
      </div>
      <div>
        <button
          type="submit"
          disabled={uploading}
          class="rounded-lg border border-neutral-900 bg-neutral-900 px-4 py-2 font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Upload PDF
        </button>
      </div>
    </form>

    {#if error !== null}
      <div
        role="alert"
        data-testid="import-error"
        class="mt-6 rounded-xl border border-red-300 bg-red-50 p-4 text-red-900"
      >
        <h3 class="font-semibold">Upload failed</h3>
        <p class="mt-1">{error}</p>
      </div>
    {/if}

    {#if result !== null}
      <div
        role="status"
        aria-live="polite"
        data-testid="import-result"
        class="mt-6 rounded-xl border border-neutral-200 bg-neutral-50 p-4"
      >
        <h3 class="font-semibold">Import complete</h3>
        <p class="mt-2">
          Imported <strong>{result.fileName}</strong>: {result.firstDate} – {result.lastDate}
        </p>
        <p class="mt-1">
          {result.lessonCount} lessons in {result.dayCount} days
        </p>
        {#if result.warnings.length > 0}
          <h4 class="mt-4 font-semibold">Parser warnings</h4>
          <ul class="mt-1 list-disc space-y-1 pl-5">
            {#each result.warnings as warning, index (index)}
              <li>{warning}</li>
            {/each}
          </ul>
        {:else}
          <p class="mt-3 text-neutral-600">No parser warnings</p>
        {/if}
      </div>
    {/if}
  </section>

  <section class="rounded-xl border border-neutral-200 bg-white p-6">
    <h2 class="text-xl font-semibold">Past imports</h2>

    {#if importsError !== null}
      <div
        role="alert"
        data-testid="imports-error"
        class="mt-4 rounded-xl border border-red-300 bg-red-50 p-4 text-red-900"
      >
        <p class="font-semibold">Could not load past imports</p>
        <p class="mt-1">{importsError}</p>
      </div>
    {/if}

    {#if imports === null}
      {#if importsLoading}
        <p data-testid="imports-loading" class="mt-4 text-neutral-500">Loading past imports…</p>
      {/if}
    {:else if imports.length === 0}
      <p data-testid="imports-empty" class="mt-4 text-neutral-500">No imports yet.</p>
    {:else}
      <ul data-testid="past-imports" class="mt-4 flex flex-col gap-4">
        {#each imports as record, index (`${record.importedAt}-${index}`)}
          <li data-testid="import-entry" class="rounded-lg border border-neutral-200 p-4">
            <p class="font-semibold">{record.fileName}</p>
            <p class="mt-1">
              {record.firstDate} – {record.lastDate}
            </p>
            <p class="mt-1 text-neutral-600">
              {record.dayCount} days · {record.lessonCount} lessons
            </p>
            <p class="mt-1 text-sm text-neutral-500">
              Imported at <time datetime={record.importedAt}>{record.importedAt}</time>
            </p>
          </li>
        {/each}
      </ul>
    {/if}

    {#if importsLoading && imports !== null}
      <p class="mt-4 text-sm text-neutral-500">Loading past imports…</p>
    {/if}
  </section>
</main>
