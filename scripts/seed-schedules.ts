#!/usr/bin/env bun
/**
 * Seed the schedule store selected by `DATA_DIR` from the reference PDFs in
 * `docs/reference/` (or `REFERENCE_DIR`). Prints the summary and exits with
 * status 1 when the reference directory is unreadable or any PDF fails.
 */

import { seedReferenceSchedules } from '../server/src/schedule-seed';
import { ScheduleStore } from '../server/src/schedule-store';

const store = new ScheduleStore();
const result = await seedReferenceSchedules(store);

if (result.skipped) {
  console.log('seed: store already has schedule days; skipped');
}
for (const record of result.imported) {
  console.log(
    `seed: imported ${record.fileName}: ${record.dayCount} days, ${record.lessonCount} lessons, ` +
      `${record.firstDate} to ${record.lastDate}`,
  );
}
for (const duplicate of result.duplicates) {
  console.log(`seed: duplicate ${duplicate.fileName} of ${duplicate.duplicateOf}`);
}
for (const failure of result.failures) {
  console.error(`seed: failed ${failure.fileName}: ${failure.error}`);
}

if (result.failures.length > 0) {
  process.exitCode = 1;
}
