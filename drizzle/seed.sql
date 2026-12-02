-- No global seed: all data (projects, tasks) is user-scoped and created on
-- sign-up / onboarding. Kept as a valid no-op so `pnpm db:seed:local` succeeds.
SELECT 1;
