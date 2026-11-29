# BFCL Recruitment CRM Apps Script

Google Apps Script source for the BFCL Recruitment CRM web app.

The CRM tracks every MRF position line and candidate for Human Resources – Talent Acquisition, from approval to onboarding, with the BFCL Recruitment Policy v2.0 built in: TAT, JD and screening-question validation with HODs, pipeline stages, automatic to-dos, Day’s Status, KPIs and compliance.

- **Platform:** Google Apps Script web app · Google Sheets database · Google Drive for CVs and documents
- **Live version:** v254 (29 Nov 2026) · database schema 51. The number in `BUILD_ID` (Config.gs) is the release number; the deploy workflow reports it as `Build v<N> is deployed`
- **Documentation (single source of truth):** [`docs/BFCL_Recruitment_CRM_SSOT.md`](docs/BFCL_Recruitment_CRM_SSOT.md), covering every rule, screen, decision record and the detailed changelog

No recruitment data is stored in this repository. The database, CVs and documents stay in Google Sheets and Drive.

## Linked Apps Script project

This folder is configured for `clasp` through `.clasp.json`.

## Developer setup

1. Install clasp if needed:

   ```powershell
   npm install -g @google/clasp
   ```

2. Sign in to Google:

   ```powershell
   clasp login
   ```

3. Pull the latest Apps Script code before editing:

   ```powershell
   clasp pull
   ```

4. Push local changes back to Apps Script:

   ```powershell
   clasp push
   ```

5. Commit and push code changes to GitHub:

   ```powershell
   git add .
   git commit -m "Update recruitment CRM Apps Script"
   git push
   ```

## Notes

- Keep `.clasp.json` committed so this folder stays linked to the Apps Script project.
- Do not commit `.clasprc.json`; it contains local Google login tokens.
- A push to the Apps Script project alone does not update the live web app; a new deployment version does. The release workflow below does both.

## Releasing a version

A release is a merge to `main` that raises `BUILD_ID` in `Config.gs` (one new number per release, in the same pull request as the change), followed by the owner's approval of the `production` environment in GitHub Actions (next section). Add the release to the changelog in `docs/BFCL_Recruitment_CRM_SSOT.md` in the same pull request. The Apps Script editor route (Deploy → Manage deployments → Edit → New version → Deploy) is only a fallback when the workflow is unavailable.

### Releasing (from GitHub, with approval)

**Merging to `main` prepares the release; approving the deployment puts it live.** The workflow `.github/workflows/deploy.yml` runs on every merge that changes `*.gs`, `*.html` or `appsscript.json`:

1. Job **check** (no secrets): `node --check` on every `.gs` file and on the page script in `App.html`. A broken file stops here and nothing is ever offered for approval.
2. Job **deploy** waits in GitHub for a reviewer: open the run (Actions → *Deploy to Apps Script*) and press **Review deployments → production → Approve and deploy** (or **Reject** to cancel; an unanswered run expires after 30 days). The approval screen shows the commit.
3. After approval: `clasp push -f`, then `clasp deploy -i <deployment> -d "v<BUILD_ID> <commit subject>"`, which updates the **existing** web-app deployment, so the link never changes.
4. Verification: the project is pulled back and compared with the repository, and the deployment must show `v<BUILD_ID>`. The log ends with **"Result: live"**, or with **"NOT confirmed live"** and a red run.

**Three details of the deploy job that must stay as they are** (a rewrite of the workflow from an older copy once removed them, and release 144 failed with `EISDIR`; job **check** now fails the run if any is missing): (1) `clasp_config_auth` must point at the file `$HOME/.clasp-auth/.clasprc.json`, not at its folder; (2) clasp 3 pulls the server files as `.js`, so the verify step compares each `X.gs` with the pulled `X.js`; (3) Apps Script lists the new deployment version about a minute after `clasp deploy` returns, so the deployment check asks again for up to 2 minutes. A re-run of an old run reuses the workflow file of that run's commit: after fixing the workflow, start a new run (Actions → *Run workflow* on `main`), do not re-run the old one.

Before merging, set `BUILD_ID` in `Config.gs` to the next number. After the run, hard-reload (Ctrl+Shift+R), check the footer or Admin → Tools shows that number, and open every screen the release touched. To release again without a new commit: Actions → *Deploy to Apps Script* → *Run workflow* (it also waits for approval).

**Page check before merging (stale-screen writers):** no screen code may write into an element looked up by id without `late()` (it returns a throwaway element when the screen has changed). This command must print nothing: `grep -nE "\$\('#[A-Za-z0-9_-]+'\)\.(innerHTML|textContent) *=[^=]" App.html`.

**One-time setup (owner, in GitHub):**

1. Repository → Settings → Environments → *New environment*, named exactly `production`.
2. In it, under *Required reviewers*, add yourself and anyone else allowed to release. Leave *Prevent self-review* off if you merge and approve your own releases. (Required reviewers on a private repository need a paid GitHub plan; on the free plan they work only for public repositories.)
3. In the same environment add the **secret** `CLASPRC_JSON` (on your computer run `clasp login`, then paste the whole contents of `~/.clasprc.json`) and the **variable** `APPS_SCRIPT_DEPLOYMENT_ID` (the existing web-app deployment ID; `clasp deployments` lists it). Keep them in the environment only, so only an approved run can read the Google login.
4. Make sure the Apps Script API is switched on for that Google account (script.google.com/home/usersettings).

If the login ever expires, repeat step 3's `clasp login` and replace the secret. Never commit `.clasprc.json`, never paste it into a chat or issue. The workflow writes it to a temporary file with owner-only permissions, never prints it, and deletes it at the end.

Manual fallback (from your computer, on `main`): `clasp push -f`, then `clasp deploy -i <deploymentId> -d "v<BUILD_ID> <description>"`, and check the live build number.

The first page load after a release that raises the schema version upgrades the database (up to a minute).
