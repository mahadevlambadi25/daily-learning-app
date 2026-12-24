# Production deployment checklist: editorial workflow + role management

Nothing here has been run against production. Each step needs an owner's go-ahead.

## 0. Before you start
- [ ] `main` is green: `npx tsc --noEmit`, `npm test` (155 tests), `npm run build`.
- [ ] Take a Neon backup point (branch or restore point) of the production database. The migration is additive, but a restore point makes rollback trivial.
- [ ] Decide the approval model:
  - [ ] Two or more people: leave `ALLOW_SELF_APPROVAL` unset (four-eyes rule on).
  - [ ] One person only: set `ALLOW_SELF_APPROVAL=true` in Vercel **Production**, and plan to turn it off later.

## 1. Database migration (runs during the Vercel build)
- `20261224000000_editorial_workflow` adds six **nullable** columns to `Lesson` (`submittedAt`, `submittedBy`, `reviewedAt`, `reviewedBy`, `reviewFeedback`, `publishedBy`). No rows are rewritten, no statuses change, no existing lesson or account is touched.
- Verified offline: Prisma's generated SQL for the schema change equals the migration file, and applying all Postgres migrations plus this one to a real Postgres engine (PGlite) with a legacy published lesson and a legacy in-review lesson left both rows unchanged.
- [ ] After deploy, confirm the build log shows `migrate deploy` applying exactly that one migration.

## 2. Deploy
- [ ] Merge to `main` (Vercel builds the production deployment), or `vercel --prod` after approval.
- [ ] Wait for status **Ready**; open the production URL.

## 3. First-run configuration (in the app, as the existing admin)
- [ ] Sign in as the existing admin. Lessons, Approvals, Users, Overview and Settings are all visible.
- [ ] **Admin → Users**: grant Reviewer / Publisher / Editor to the real team members. Confirm each change in the dialog.
- [ ] Existing admin accounts keep full rights. Do not create test accounts in production.

## 4. Post-deploy verification (read-only first)
- [ ] `/`, `/privacy`, `/terms`, `/disclaimer`, `/login` return 200; a learner's Today page still shows the existing published lessons.
- [ ] Admin → Lessons shows the same lesson counts as before; any lesson previously "In review" appears under **Approvals → Pending review**.
- [ ] Optional write test with approval: create one draft, submit, approve with a second account, publish, then unpublish and archive it.

## 5. Daily cron (currently OFF)
- [ ] GitHub → Settings → Secrets and variables → Actions: add `APP_URL` (the production URL, https, no trailing slash) and `CRON_SECRET` (identical to Vercel Production, 16+ chars).
- [ ] Actions → Daily delivery → **Enable workflow**, then **Run workflow** once; expect a green run (HTTP 2xx).
- [ ] Admin → Overview → Scheduled job runs shows a new run.

## 6. Still required from earlier audit (launch blockers outside this change)
- [ ] Verified sending domain in Resend (SPF/DKIM/DMARC), then set `EMAIL_FROM`, `EMAIL_REPLY_TO`, `SUPPORT_EMAIL` (currently a personal Gmail on the legal pages).
- [ ] Live test of Forgot Password, Welcome, Daily Digest and a push reminder, with approval.
- [ ] Confirm the production `SEED_ADMIN_PASSWORD` is not the default.

## Rollback
- The new columns are nullable and unused by older code, so redeploying the previous Vercel deployment (Instant Rollback) is safe with the migration left in place.
- Do not run a down-migration. If the data itself must be restored, use the Neon restore point from step 0.
