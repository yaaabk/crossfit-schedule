import { createApp } from './app';
import { seedReferenceSchedules } from './schedule-seed';
import { ScheduleStore } from './schedule-store';

const port = Number(process.env['PORT'] ?? 3000);
const store = new ScheduleStore();

if (process.env['SEED_SCHEDULES'] === 'true') {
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
}

const app = createApp(store);

export default {
  port,
  fetch: app.fetch,
};

console.log(`crossfit-schedule listening on http://localhost:${port}`);
