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
  let dragging = $state(false);
  let fileInput = $state<HTMLInputElement | null>(null);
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

  function formatFileSize(bytes: number): string {
    const units = ['B', 'KB', 'MB', 'GB'];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit += 1;
    }
    const rounded = unit === 0 ? Math.round(value) : Math.round(value * 10) / 10;
    return `${rounded} ${units[unit]}`;
  }

  function handleFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    file = input.files?.[0] ?? null;
  }

  function handleDragOver(event: DragEvent) {
    event.preventDefault();
    dragging = true;
  }

  function handleDragLeave() {
    dragging = false;
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    dragging = false;
    const dropped = event.dataTransfer?.files?.[0] ?? null;
    if (dropped !== null) {
      file = dropped;
      // Clear the native input so picking the same file again still fires
      // `change` after a drop has replaced the chosen file.
      if (fileInput !== null) {
        fileInput.value = '';
      }
    }
  }

  function chooseAnotherFile() {
    fileInput?.click();
  }

  function removeFile() {
    file = null;
    if (fileInput !== null) {
      fileInput.value = '';
    }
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

<main class="min-h-dvh bg-concrete font-sans text-charcoal">
  <header class="bg-charcoal text-chalk">
    <div class="mx-auto w-full max-w-3xl px-4 py-5 sm:px-8 sm:py-7">
      <h1 class="text-2xl font-black uppercase leading-none tracking-tight sm:text-4xl">Admin</h1>
      <p class="mt-2 text-xs font-bold uppercase tracking-[0.16em] text-chalk/75 sm:text-sm">
        Upload a schedule PDF to update the
        <a
          href="/"
          class="font-black text-chalk underline decoration-signal decoration-2 underline-offset-2 hover:text-signal"
        >
          weekly calendar
        </a>
      </p>
    </div>
  </header>

  <div class="mx-auto flex w-full max-w-3xl flex-col gap-4 p-3 sm:gap-6 sm:p-8">
    <section
      class="rounded-xl border border-charcoal/10 border-t-4 border-t-signal bg-chalk p-5 shadow-sm sm:p-6"
    >
      <h2 class="text-xl font-black uppercase tracking-tight">Upload schedule PDF</h2>

      <form data-testid="upload-form" class="mt-4 flex flex-col gap-4" onsubmit={handleSubmit}>
        <div>
          <input
            bind:this={fileInput}
            id="schedule-pdf"
            name="file"
            type="file"
            accept="application/pdf,.pdf"
            class="peer sr-only"
            onchange={handleFileChange}
          />
          <label
            for="schedule-pdf"
            data-testid="pdf-dropzone"
            class="peer-focus-visible:[outline:3px_solid_var(--color-signal)] peer-focus-visible:[outline-offset:2px] flex min-h-44 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-5 text-center transition-colors {dragging
              ? 'border-signal bg-signal/10'
              : 'border-charcoal/30 bg-concrete/40 hover:border-signal hover:bg-concrete'} {file ===
            null
              ? 'py-10'
              : 'py-5'}"
            ondragover={handleDragOver}
            ondragleave={handleDragLeave}
            ondrop={handleDrop}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              class="h-10 w-10 text-signal"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"
              />
              <path stroke-linecap="round" stroke-linejoin="round" d="M14 3v5h5M9 13h6M9 17h4" />
            </svg>
            <span class="text-lg font-black uppercase tracking-wide">Schedule PDF</span>
            <span class="text-sm font-bold uppercase tracking-wide text-charcoal/70">
              PDF only · up to 25 MB
            </span>
          </label>

          {#if file !== null}
            <div
              data-testid="selected-pdf"
              class="mt-3 flex flex-col gap-3 rounded-xl border border-charcoal/15 bg-concrete/40 p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div class="min-w-0">
                <p class="text-xs font-bold uppercase tracking-[0.16em] text-charcoal/70">
                  Selected file
                </p>
                <p data-testid="selected-file-name" class="mt-1 break-all font-black tracking-wide">
                  {file.name}
                </p>
                <p
                  data-testid="selected-file-size"
                  class="mt-0.5 text-sm font-bold text-charcoal/70"
                >
                  {formatFileSize(file.size)}
                </p>
              </div>
              <div class="flex flex-wrap gap-2">
                <button
                  type="button"
                  class="min-h-11 rounded-md border border-charcoal/30 bg-chalk px-4 py-2 text-sm font-bold uppercase tracking-wide text-charcoal hover:border-signal hover:bg-concrete"
                  onclick={chooseAnotherFile}
                >
                  Choose another file
                </button>
                <button
                  type="button"
                  class="min-h-11 rounded-md border border-charcoal/30 bg-chalk px-4 py-2 text-sm font-bold uppercase tracking-wide text-charcoal hover:border-signal hover:bg-concrete"
                  onclick={removeFile}
                >
                  Remove file
                </button>
              </div>
            </div>
          {/if}
        </div>

        <div>
          <button
            type="submit"
            disabled={uploading}
            aria-busy={uploading}
            class="min-h-11 rounded-md bg-signal px-5 py-2.5 font-black uppercase tracking-wide text-charcoal hover:bg-signal/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Upload PDF
          </button>
        </div>
      </form>

      {#if error !== null}
        <div
          role="alert"
          data-testid="import-error"
          class="mt-6 rounded-xl border border-red-300 border-l-4 border-l-red-700 bg-chalk p-4 text-red-900"
        >
          <h3 class="font-black uppercase tracking-wide">Upload failed</h3>
          <p class="mt-1">{error}</p>
        </div>
      {/if}

      {#if result !== null}
        <div
          role="status"
          aria-live="polite"
          data-testid="import-result"
          class="mt-6 rounded-xl border border-charcoal/10 border-l-4 border-l-signal bg-concrete/40 p-4"
        >
          <h3 class="font-black uppercase tracking-wide">Import complete</h3>
          <p class="mt-2">
            Imported <strong>{result.fileName}</strong>: {result.firstDate} – {result.lastDate}
          </p>
          <p class="mt-1">
            {result.lessonCount} lessons in {result.dayCount} days
          </p>
          {#if result.warnings.length > 0}
            <h4 class="mt-4 font-black uppercase tracking-wide">Parser warnings</h4>
            <ul class="mt-2 list-disc space-y-1 pl-5 text-sm">
              {#each result.warnings as warning, index (index)}
                <li>{warning}</li>
              {/each}
            </ul>
          {:else}
            <p class="mt-3 text-sm font-bold text-charcoal/70">No parser warnings</p>
          {/if}
        </div>
      {/if}
    </section>

    <section
      class="rounded-xl border border-charcoal/10 border-t-4 border-t-signal bg-chalk p-5 shadow-sm sm:p-6"
    >
      <h2 class="text-xl font-black uppercase tracking-tight">Past imports</h2>

      {#if importsError !== null}
        <div
          role="alert"
          data-testid="imports-error"
          class="mt-4 rounded-xl border border-red-300 border-l-4 border-l-red-700 bg-chalk p-4 text-red-900"
        >
          <p class="font-black uppercase tracking-wide">Could not load past imports</p>
          <p class="mt-1">{importsError}</p>
        </div>
      {/if}

      {#if imports === null}
        {#if importsLoading}
          <p
            data-testid="imports-loading"
            class="mt-4 text-sm font-bold uppercase tracking-wide text-charcoal/70"
          >
            Loading past imports…
          </p>
        {/if}
      {:else if imports.length === 0}
        <p data-testid="imports-empty" class="mt-4 text-sm font-bold text-charcoal/70">
          No imports yet.
        </p>
      {:else}
        <ul data-testid="past-imports" class="mt-4 flex flex-col gap-3">
          {#each imports as record, index (`${record.importedAt}-${index}`)}
            <li
              data-testid="import-entry"
              class="rounded-lg border border-charcoal/10 bg-concrete/40 p-4"
            >
              <p class="break-all font-black uppercase tracking-wide">{record.fileName}</p>
              <p class="mt-1 font-medium">
                {record.firstDate} – {record.lastDate}
              </p>
              <p class="mt-1 text-sm font-bold text-charcoal/70">
                {record.dayCount} days · {record.lessonCount} lessons
              </p>
              <p class="mt-1 text-sm text-charcoal/70">
                Imported at <time datetime={record.importedAt}>{record.importedAt}</time>
              </p>
            </li>
          {/each}
        </ul>
      {/if}

      {#if importsLoading && imports !== null}
        <p
          class="mt-4 text-sm font-bold uppercase tracking-wide text-charcoal/70"
          aria-live="polite"
        >
          Loading past imports…
        </p>
      {/if}
    </section>
  </div>
</main>
