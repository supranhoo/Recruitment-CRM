# BFCL Recruitment CRM — Single Source of Truth

| | |
|---|---|
| **Document version** | 1.23 (header brought to v254 on 29 Nov 2026; ADR-090 to ADR-093 and the v247 to v254 changelog entries added. Sections for v168–v246 were not re-audited: where they differ from the code, the code wins) |
| **Describes app version** | **v277** (`BUILD_ID` 277, 21 Dec 2026) |
| **Database schema version** | **51** (Script Property `SCHEMA_V`) |
| **Owner** | Ankit Choudhary (Admin, CRM product owner) |
| **Business owner** | Jaspal Bhanker, Sr GM-HR (Head of HR) |
| **Policy basis** | BFCL Recruitment Policy, Version 2.0, effective 16 July 2026, revision due 01 May 2027 |
| **Status** | Authoritative. Where this document and the code disagree, the code in the live deployment is the fact and this document must be corrected. |

> **How to maintain this document.** Every release adds a changelog entry (§14), updates any section whose behaviour changed, and bumps "Describes app version". Every design decision with lasting effect gets an ADR (§13). Items that are inferred rather than confirmed from release notes are marked *(inferred)*.

---

## Contents

1. [Purpose and scope](#1-purpose-and-scope)
2. [Environment, links and accounts](#2-environment-links-and-accounts)
3. [Users, roles and permissions](#3-users-roles-and-permissions)
4. [Architecture](#4-architecture)
5. [Data model](#5-data-model)
5A. [JD Master](#5a-jd-master-v47-phase-1-of-the-jd-engine)
5B. [JD Maker](#5b-jd-maker-v49-phase-2-of-the-jd-engine)
5C. [JD and screening-question validation](#5c-jd-and-screening-question-validation-v52)
5D. [Candidate screening, fitment and sharing](#5d-candidate-screening-fitment-and-sharing-v53)
6. [Positions (MRF lines) and status](#6-positions-mrf-lines-and-status)
7. [TAT: rules, two clocks and calculation](#7-tat-rules-two-clocks-and-calculation)
8. [Candidates, CV bank, archive, talent pool and CV parser](#8-candidates-cv-bank-archive-talent-pool-and-cv-parser)
9. [Candidate pipeline](#9-candidate-pipeline)
10. [Daily work: My day and daily entries, Daily review, to-do engine, interviews](#10-daily-work)
11. [Reporting: Overview, KPI scorecard, compliance, weekly email, data checks](#11-reporting)
12. [Administration, settings, jobs and operations](#12-administration-settings-jobs-and-operations)
13. [Architecture Decision Records (ADRs)](#13-architecture-decision-records-adrs)
14. [Changelog](#14-changelog)
15. [Open items, known risks and roadmap](#15-open-items-known-risks-and-roadmap)
16. [Glossary](#16-glossary)
17. [Appendix: validation and error messages](#17-appendix-validation-and-error-messages)

---

## 1. Purpose and scope

The BFCL Recruitment CRM replaces the Excel "MRF Tracker / CV Tracker" workbook used by the Talent Acquisition (TA) team of Bihar Foundry & Castings Ltd (BFCL), Ramgarh. The original brief (23 Sep 2026):

- *"Scrap the currently used Excel sheet into the CRM and then build the detailed CRM functionality."*
- It is an **internal tool of the recruitment department only**. All input is made by the recruitment team (for example, a department's MRF is entered by HR, not by the department). Existing manual processes stay; the CRM records and controls them.
- Deployed on **Google Apps Script**; data stored on **Google Drive / Google Sheets**; users access it through the Apps Script web-app link. The Excel workbook was the base of the data.

**In scope:** manpower requisitions (MRF lines) and their TAT; candidates and CVs; the per-candidate hiring pipeline from CV to onboarding; daily activity logging; the automatic to-do list; interview scheduling support; panel members and their unavailability; the monthly KPI scorecard and compliance evidence; oversight (Overview, Daily review, weekly email, data checks, change history); administration (users, roles, TAT rules, task rules, backups, archive).

**Out of scope (by decision):** sending email or messages from the app (ADR-012; the only exception is the opt-in weekly summary to leads); departments or candidates using the app directly; payroll/HRMS onboarding execution; paid AI services (ADR-018).

## 2. Environment, links and accounts

| Item | Value |
|---|---|
| Apps Script project | Script ID `122O8qTkAJrxOf9VFA6ETHArMe-t3w3wnMB0eZQD9cazv2u9zO28I6xNI`, owned by `ankitchoudharymba@gmail.com` |
| Live web app (fixed URL, never changes between versions) | `https://script.google.com/macros/s/AKfycbySIs5CLOQUp32R_roFHW3wlSlYe0cHah_-sNyJHPWLjxUTfI30RrmOD8PKQekX3s9xeg/exec` |
| Deployed version | **159** (8 Nov 2026). A release is a merge to `main` followed by the owner's approval of the `production` environment in GitHub Actions (§12.5); the workflow runs `clasp push -f` and `clasp deploy -i <deployment id> -d` and checks the live code against the repository. Rollback: re-run the workflow on an earlier commit |
| Voice agent (Sarvam) | Agent app `Conversatio-85617fe5-386e` ("BFCL HR Screening"); calls through `apps.sarvam.ai`, results come back through the separate webhook receiver (`docs/voice-webhook`, §8.7). API key only in Script Property `VOICE_API_KEY` |
| Test deployment (HEAD, used before each publish) | `https://script.google.com/macros/s/AKfycbzoKHKHmTjgU5l2XK8XCXaiFNHp-sDzA3XmdZ_QsRSM/dev` |
| Database | Google Sheet "BFCL Recruitment CRM - Database" `1MY4Zpvb7TROiqj_fkbsYCP-gNZaRJAwldenhGC7UyVQ` (ID also held in Script Property `DB_ID`) |
| CV folder | Drive folder "BFCL Recruitment CRM - CVs" (Setting `CV_FOLDER_ID`); sub-folders **JD** (`JD_FOLDER_ID`), **Archive** (`CV_ARCHIVE_FOLDER_ID`), "Position documents", "Psychometric reports", "Joining documents" |
| Backups | Private "Backups" folder of the owner account; copies kept `BACKUP_KEEP_DAYS` (default 14) |
| Execution model | Web app **executes as the user accessing it**; access "anyone with a Google account", gated by the Users sheet (§3) |
| Time zone | `Asia/Kolkata` (IST, fixed +5:30; ADR-007) |
| Source package | `bfcl-recruitment-crm-source.zip` (all `.gs` and `.html` files; `E2E.gs` test harness excluded) |

**Consequence of "execute as user":** every active user needs **edit access to the database file and the CV folder**. Admin → Users grants and removes this automatically (§3.3). This is also the app's main structural weakness: users could edit the sheet directly, bypassing app rules (§15, R-1).

**Known Google limitation:** a browser signed into several Google accounts can fail to open Apps Script web apps ("multi-account bug"). Users should open the app in a browser profile with only their work account signed in.

## 3. Users, roles and permissions

### 3.1 Identity

- The signed-in Google account email (`Session.getActiveUser()`) is matched, case-insensitively, against the **Users** sheet. Only rows with `Active ≠ No` get in.
- Failure messages start with `ACCESS:`; the page shows a sign-in help screen instead of the app.
- The users list is cached for 5 minutes (`users_v1`); any change through Admin → Users clears the cache immediately.
- Each user has a **Recruiter_Name**: the name under which positions are assigned (`MRF.Recruiter`). Recruiters own positions **by name**, not by email.

### 3.2 Roles

Five roles (constant `ROLE_LIST`): **Admin, Head of HR, TA Lead, Recruiter, Onboarding**. Onboarding is a narrow role for the team that confirms hiring and onboards fast-track (W and T level) joiners (§8.8); it holds only the `onboard` permission. Older or informal values in the Users sheet are normalised by `normRole_`: `Head`, `Head HR`, `HR Head`, `Head of HR` → Head of HR; `TA Lead`, `Lead TA`, `TL`, `Lead` → TA Lead; `Admin`, `Administrator` → Admin; anything else → Recruiter.

Permissions are **named** and mapped to roles in one place (`PERMS_` in Config.gs; ADR-021):

| Permission | Meaning | Recruiter | TA Lead | Head of HR | Admin |
|---|---|:-:|:-:|:-:|:-:|
| *(none)* | Use the app; view all positions, candidates, pipeline and reports; edit **own** positions, their pipeline and candidates; log own daily activity | ✓ | ✓ | ✓ | ✓ |
| `lead` | Team-wide powers: edit **all** positions, assign/reassign, move candidates back a stage, "Linked in error", correct locked fields (dates, pipeline fields after switch-over), edit locked daily-log entries, team views (Daily review, team to-dos), Admin page (data checks, change history, HOD contacts, task rules), observations, audit sample, edit/deactivate panel members | – | ✓ | ✓ | ✓ |
| `tat_view` | See Admin → TAT rules | – | ✓ | ✓ | ✓ |
| `withdraw_offer` | Close a position without a hire while a candidate holds an offer ("Offer withdrawn by the company") | – | – | ✓ | ✓ |
| `tat_edit` | Preview and save TAT rule changes | – | – | ✓ | ✓ |
| `users_view` | See Admin → Users | – | – | ✓ | ✓ |
| `users_edit` | Add, change, deactivate users; Fix access | – | – | – | ✓ |
| `jd_manage` | Sign off and edit the JD Master (grades, competency departments, duplicate groups, responsibilities, skills, department map) | – | ✓ | ✓ | ✓ |
| `system` | Backups, candidate archive run, system tools, JD library import | – | – | – | ✓ |
| `bgv_decide` | Decide on a BGV discrepancy or unverified result (§11.8) | – | – | ✓ | ✓ |
| `correct_data` | Correct a joining date already recorded (`apiCorrectJoiningDate`, §9) | – | – | ✓ | ✓ |
| `org_manage` | Import the manpower report; edit the organogram structure, heads, HODs, the department mapping and grade notes (§11.9) | – | – | ✓ | ✓ |
| `tat_exempt` | Approve, reject, grant and revoke TAT exemptions; verify or reject notice extensions (§7.4, ADR-039) | – | – | ✓ | ✓ |
| `kpi_edit` | Change the KPI set-up (TAT targets, score bands, count thresholds) as new dated versions (§11.2). Reading it needs `lead` | – | – | ✓ | ✓ |
| `voice_review` | See a voice call's result and rate, edit and complete the screening from it (§8.7): a recruiter for own positions, leads for all. Does not place calls | ✓ (own) | ✓ | ✓ | ✓ |
| `voice_agent` | Voice agent settings, API key, agent, webhook, the Do Not Disturb register and the access list (Admin → Voice agent; §8.7). Never grantable | – | – | – | ✓ |
| `voice_call` | Place voice screening calls (single or batch). **Computed, not in `PERMS_`:** `currentUser_` adds it from `Voice_Access` (the Admin always has it; named people ticked in Admin → Voice agent), cached 5 minutes. Never given by role | – | – | – | ✓ |
| `onboard` | Confirm the hiring, record the joining and complete onboarding of any fast-track position, and nothing else (§8.8). Held by the Onboarding role | – | – | – | – |
| `ctc_use` | Use the CTC calculator (§11.7). The `ctc_*` permissions other than `ctc_rules` can be given to other roles in CTC calculator → Access (Role_Access sheet, ADR-041); the table shows the launch defaults | – | – | – | ✓ |
| `ctc_rules` | Change and activate CTC rule versions (Admin and Head of HR since v192, ADR-083; never grantable through Access) | – | – | ✓ | ✓ |
| `ctc_access_view` | See the CTC calculator's Access tab, read only (v192) | – | – | ✓ | ✓ |
| `ctc_access` | Change who has what in the CTC calculator and the letter-approval switch; Preview as a role (v192) | – | – | – | ✓ |
| `ctc_view_all` | See everyone's CTC calculations | – | – | – | ✓ |
| `ctc_codes` | Change the structure choices and allowances (without it the structure follows the rules' preselected options) | – | – | – | ✓ |
| `ctc_issue` | Make letters (preview, issue, download) | – | – | – | ✓ |
| `ctc_approve` | Approve or return letters when approval is on; issue own letters directly | – | – | – | ✓ |

Server checks: `can_(u, perm)`, `isLead_(u) = can_(u,'lead')`, `requireAdmin_(u)` (role = Admin; used by Recalculate TAT), `requireEditorOrAdmin_()` (Auth.gs: the database owner or an Admin; a trigger or the editor passes; used by the Admin tools that must not be open to every signed-in web user). Client checks: `can(perm)` / `isLead()` from `S.boot.user.perms`. The Admin → **Roles & permissions** tab shows this matrix read-only.

**Ownership rule (`canEditLine_`):** a user may edit a position if they hold `lead` **or** the position's `Recruiter` equals their Recruiter_Name (case-insensitive). The same rule guards the position's pipeline, attachments and tasks.

**Current team (as recorded):** Ankit Choudhary — Admin; Jaspal Bhanker — Head of HR; recruiters Aditya, Shibashis, Tanaaz, Tishar, Manish (active) and Avinash, Purnima, Randhir (inactive). A TA Lead user is to be added.

### 3.3 User management (Admin → Users) — `Users.gs`

- **List:** name, email, role, recruiter name, status, access status (database / CV folder), added by/on.
- **Add / edit** (`apiSaveUser`, `users_edit`): email (valid format, must be the Google sign-in account), name, role, recruiter name, active.
- **No delete.** Users are deactivated, preserving history and the audit trail.
- **Automatic access** (`syncAccess_`): adding or reactivating shares the database file and CV folder as editor; deactivating removes the access. Failures never block the save; they are reported and can be retried with **Fix access** (`apiFixAccess`).
- **Guards:**
  - cannot deactivate yourself;
  - cannot remove your own Admin role;
  - the last active Admin is protected;
  - recruiter names must be unique;
  - a recruiter name **cannot be renamed** once referenced by positions, candidates, the daily log or KPI history (it would split history);
  - deactivating a user who still has open positions returns `needsReassign` with the list; the save completes only with `reassignTo` (a different recruiter), which reassigns those positions.
- `syncRecruiterList_` keeps **M_Recruiters** (the recruiter dropdown) in step: Recruiters and TA Leads appear; the list follows their active status.
- Every change is written to **Audit_Log**. Added_By/On and Updated_By/At columns were added in schema 19.

## 4. Architecture

### 4.1 Overview

```
 Browser (each team member, own Google account)
   Index.html  → Styles.html + App.html (single-page app, vanilla JS)
      │  google.script.run  (one bridge: api(fn, ...args) with version-check wrapper)
      ▼
 Apps Script web app (executes AS THE USER)
   Api.gs, Pipeline.gs, Tasks.gs, … (server functions apiXxx)
      │  Db.gs data layer (readTable_/insert_/update_/audit_, LockService, CacheService)
      ▼
 Google Sheet "Database" (one sheet per table)      Google Drive (CVs, JD, documents, archive, backups)
      ▲
 Time-driven triggers (owner account): nightlyJob 01:00 · refreshDashboardJob every 30 min · weeklySummaryJob Mon 09:00 (opt-in)
```

- **No external services.** No database server, no paid APIs, no email sending except the opt-in weekly summary (MailApp).
- **Browser libraries** are loaded on demand only where needed: pdf.js 3.11.174 (CV/document viewer and PDF text), JSZip 3.10.1 (Word .docx text including headers/footers), Tesseract.js 5.1.1 with English data (OCR for images and scanned PDFs), mammoth 1.6.0 (legacy viewer path). Sources: cdnjs / jsdelivr. Fonts: Barlow and Barlow Semi Condensed (Google Fonts).
- The page is served by `doGet()` → `Index` template, which inlines `Styles` and `App` with `include()`.

### 4.2 Source files

| File (editor slot) | Responsibility |
|---|---|
| `Main.gs` (file_1) | `doGet`, `include` |
| `Config.gs` (file_2) | Table definitions `T` (sheet, id column, id prefix, date columns, editable columns), `FUNNEL_METRICS`, roles, `PERMS_` |
| `Db.gs` (file_3) | Data access: `readTable_`, `readTableFrom_` (tail read), table cache, fast IST date formatting, `insert_`, `update_` (with guard + audit), `audit_`, `nextId_` (never-reused IDs), version stamps, `withLock_`, `prepare_`/`clean_` (formula-injection guard), `settings_` |
| `Auth.gs` (file_4) | `currentUser_`, `normRole_`, `can_`, `isLead_`, `requireAdmin_`, `canEditLine_`, users cache |
| `Tat.gs` (file_5) | TAT levels, rules lookup (`tatContext_`, `tatRulesMap_`, `ruleFor_`), `positionStatus_`, `tatStart_`/`posStart_`, `tatClock_`, `computeTat_`, `storedTat_`, `orgTat_`, `daysBetween_` |
| `Grades.gs` | Grades and designations (schema 27): `M_Designations`, `checkDesignation_`, `lineTitle_`, Admin → Grades & designations, migration |
| `Org.gs` | Organogram (schema 36): `Org_Divisions`, `Org_Departments`, `Org_Dept_Map`, `Org_Manpower`, `Org_Import_Log`; `apiOrganogram`, `apiOrgImport`, `apiOrgAdmin`, `apiOrgSaveStructure`, `apiOrgSaveMap`; pure helpers `orgKey_`, `orgCategory_`, `orgRollup_`, `orgReadReport_` |
| `VoiceScreen.gs` | Voice screening call (schemas 38–39; §8.7): settings, question plan (`voicePlan_`, `voiceDeskDraft_`), `apiVoiceStartScreening`, results (`voiceIngest_`, `apiVoiceFetchResult`, `apiVoiceCallDetail`), answer parsing and normalising, suggested ratings, review save (`apiVoiceReviewSave`), `voiceSchema_` self-healing columns |
| `FastTrack.gs` | Fast-track hiring route for W and T levels (schema 40; §8.8): route by grade, stage skipping, department-confirmation and W document-pack gates, Onboarding role, `paperException` |
| `Timeline.gs` | Stage tabs on the candidate card for leads (v145; ADR-057): `apiAppTimeline`, read-only, lead-only; whitelisted facts and changes per step from the card, screening, interviews, candidate interview fields, `Stage_History` and `Audit_Log` |
| `KpiAdmin.gs` | Admin set-up of the KPI scorecard (v146; ADR-058): `apiKpiSetup`, `apiKpiPreview`, `apiKpiSave` (new dated versions of the TAT targets, score bands, count thresholds and the scoring start; permission `kpi_edit`) |
| `Exemptions.gs` | TAT exemptions and notice-extension verification (schema 28; ADR-039) |
| `docs/voice-webhook/` | Separate tiny Apps Script project (deployed "Anyone") that receives Sarvam's call results and appends them to `Voice_Inbox` (ADR-048); not part of the main project |
| `CvProfile.gs` | CV profile (schema 35): `cvExtractProfile_`, `cvDerive_`, `apiGetProfile`, `apiBuildProfile`, `apiSaveProfile`, `apiProfileExport` |
| `Bgv.gs` `BgvGov.gs` | BGV tracker (schema 34; governance: Drive folders, retention purge, audit export; efficiency: `apiBgvImport`, `bgvJoinGuard_`, email templates; monitoring: `bgvTasks_`, `bgvSummary_`, `apiBgvReports`, `bgvWeekly_`, `bgvLateCases_`): cases, checks, log, vendors, rules; `bgvEnsureCases_` (automatic cases and sweep), `bgvRag_`, `apiBgv*` |
| `Ctc.gs` | CTC calculator (schemas 29–31; access and approval: `ctcGrants_`, `apiCtcAccess*`, `apiCtcSubmit`, `apiCtcReview`): `CTC_Rules` versions, the shared engine `ctcEngine_` (embedded in Index.html by `ctcEngineScript_`), V1 seed `ctcSeedConfig_`, `apiCtcRules`, `apiCtcCalc`, saved calculations and letters (`CTC_Calcs`, `apiCtcSave/Issue/Discard/List/Get/Version`, folder "CTC letters"), rules editing (`apiCtcDraftNew/DraftSave/DraftDiscard/Activate/Retire`, `ctcCheck_`, `ctcDiff_`) |
| `Api.gs` (file_6) | Bootstrap, positions, daily log, candidates, CV upload/view, panel unavailability, dashboard computation, recompute/nightly job, version-check fetch (`apiFetch`), packed lists (`apiPacked`) |
| `Setup.gs` (file_7) | One-time `setup()` (sheets check, CV folder, admin user, nightly trigger), `shareWithTeam()` |
| `Import.gs` (file_8) | One-time `importDatabase()` from the migrated Excel data |
| `Index.html` / `Styles.html` / `App.html` (file_9/10/11) | Page shell, CSS design system, all client logic |
| file_13 (concatenation) | `Dashboard.gs` (snapshot), `Kpi.gs`, `Compliance.gs` (**schema upgrades** + observations, audit sample, documents, panel master), `Admin.gs` (backups, change history, data checks, weekly email), `DayReview.gs`, `Pipeline.gs`, `Jd.gs`, `Tasks.gs`, `Reconcile.gs` (switch-over check), `Closure.gs`, `Archive.gs`, `Pool.gs`, `CvParse.gs`, `Users.gs`, `TatRules.gs` |
| `E2E.gs` | End-to-end test harness (not deployed in the source zip) |

### 4.3 Request flow and client state

1. Page load → skeleton shell (§4.6) → `apiBootstrap()` returns the user (name, role, perms), master lists (grades, departments, recruiters, lists, panel members), settings needed by the page, `tatRules`, cut-over date and archive days. Bootstrap runs `ensureSchema_()` (§4.8).
2. Navigation is client-side (hash routes: `#overview`, `#myday`, `#review`, `#positions`, `#pipeline`, `#candidates`, `#daily`, `#kpi`, `#compliance`, `#panel`, `#admin`). Global state object `S`.
3. Records open in a right-hand **drawer** (up to 1,000 px wide; ≤ 94 % of the screen). Files (CVs, JDs, BGV reports) open in an **in-app viewer**, fetched as base64 with the user's own Drive access (limit 15 MB) so browser account mix-ups don't matter.
4. Every server function first resolves the user (`currentUser_`), so nothing is reachable without a Users-sheet entry.

### 4.4 Performance design (see ADR-003, 005, 006, 007, 008, 009)

| Layer | Mechanism |
|---|---|
| Overview | Never computed on page load. Reads a **snapshot** (script cache `dash_b<BUILD_ID>`, then `Dash_Snapshot` sheet). A snapshot is used only if it carries this release's build number and every Pipeline stage in its funnel (`snapshotUsable_`); otherwise it is rebuilt on the first open (v128). Rebuilt by **Refresh** button, by the 30-minute trigger when `DASH_DIRTY_AT` is newer than the snapshot, and nightly. Saves only mark it dirty. |
| Small tables | `CACHED_TABLES_` = Settings, M_Grades, M_Designations, TAT_Rules, M_Recruiters, M_Lists, M_Departments, KPI_Targets, M_Panel_Members, Users — script cache 10 minutes (`tbl3_<name>`), dropped on every app write to that table. Sheets under 1,000 rows are read in one trip. |
| Growing tables | `readTableFrom_(name, dateField, from)` reads only the tail from the first row on/after a date (Daily_Funnel, Audit_Log, Stage_History, Candidates). |
| Dates | `fmt_`/`ymd_` compute IST with a fixed +5:30 offset (≈400× faster than `Utilities.formatDate`, identical output); any other zone or pattern falls back to Google's formatter. |
| Payload | Big lists are sent **packed** as `{cols, rows}` (≈ ⅓ size) and only list columns; full records load when opened. After a save, only the changed row is refreshed (`apiGetPosition`). |
| Version check ("ETag") | Each table has a **version stamp** bumped on every write (`bumpStamp_`, cache TTL 1 h). `apiFetch(fn, args, known)` returns `{same:true}` when the stamps (and the period: per day / per hour) are unchanged. Covered: Positions (MRF, M_Grades, Settings, Users; per day), Candidates, Daily log (per day), Pipeline board (Applications, Stage_History, Followups, Candidates, MRF, Job_Posts, Interviews, M_Panel_Members; per hour). Client copies are kept **in memory only**. |
| Daily review (past days) | Pre-computed per day (`daysnap_b<BUILD_ID>_<ver>_<date>`, up to 6 h; the release number is part of the key, so a release never serves older cached days), invalidated precisely by writes touching that day; reassignment/team changes clear all days; today is always live. The 30-minute job pre-builds yesterday. |
| Tasks | Computed from data, cached until underlying data changes or 10 minutes; state reconciled in the background every 30 minutes. |
| KPIs | Cached per financial year; refreshed after data changes or on request. |
| Archive index | Slim candidate index (ID, name, mobile, email, …) cached in chunks per archive version, used for duplicate checks, names and search. |
| Candidates page | Server-side search, one page at a time (`apiSearchCandidates`), so it stays fast at 10,000+ candidates. |

Measured on the live app after the speed work (v23–v24): app start-up 1.2–1.6 s; Positions list 1.5–2.5 s (≈0.5–0.8 s when unchanged); Daily review (past day) 1.0–1.3 s; My day / today's review ≈3.5 s (computed live).

### 4.5 Concurrency, integrity and IDs

- **Locking:** every insert/update/multi-row operation runs inside `withLock_` (script lock, 20 s wait; message *"Someone else is saving right now. Try again in a few seconds."*). Locks are **not re-entrant**; code called inside a lock uses lock-free variants (e.g. `syncGradeTableNoLock_`).
- **Formula injection:** text beginning with `=`, `+` or `@` is stored as plain text by prefixing an apostrophe (`clean_`); all text is trimmed.
- **IDs are never reused (ADR-016):** `nextId_` issues `prefix + zero-padded (max(highest in sheet, highest ever issued) + 1)`. The highest ever issued is kept in Script Property `IDMAX_<table>`, seeded once from Audit_Log. Prefixes: MRL- (positions), DLY- (daily log), CAN- (candidates), PNL- (unavailability), OBS-, PM-, DS-, APP-, SH-, JP-, FU-, AUD-, TR- (TAT rules); tasks use deterministic keys.
- **Audit trail:** `update_` writes one Audit_Log row per changed field (old → new, user, time); creates and special actions are logged too. Calculated clock fields (Pos_*) are **not** stored or audited.
- **Only calculated TAT fields are stored:** `storedTat_()` copies exactly `Position_Status, Standard_TAT, Exemption_Days, Final_TAT, TAT_End_Date, Days_Taken, TAT_Result` onto the position row.

### 4.6 User interface shell

- **Side panel (rail)** defined once (`buildRail`): groups *Daily work* (Overview, My day, Daily review — leads only, Positions, Pipeline, Candidates, BGV tracker, CTC calculator), *Reports* (KPI scorecard, Compliance), *Setup* (Interview panel, Admin — leads only). Head: brand "BFCL / RECRUITMENT" and the only collapse toggle. Foot: profile (initials avatar, name, role, email tooltip). Collapses to a 68 px icon rail with tooltips; preference stored in `localStorage['bfcl.rail']`; screens under 1,100 px start collapsed; phones get a bottom bar. The menu scrolls while the profile stays pinned. No blue top bar (removed in v44).
- **Loading skeletons** (v27): shown only if loading takes > ~0.25 s, kept ≥ 0.4 s once shown; shaped like the real content; shimmer disabled under "reduce motion"; screen readers announce "Loading …".
- **Accessibility:** tabs use `role="tab"`/`aria-selected`; toasts are `aria-live`; drawer has a labelled close button.

### 4.7 The comment-stripping rule (ADR-010)

Google's HTML service can mangle inline scripts containing `//` or `/* */` in some contexts (it broke the app in v13). **Rule:** `App.html`'s `<script>` must contain no `//`, `/*` or `*/` at all, including inside strings. URLs are built as `'https:' + String.fromCharCode(47, 47) + …` or with escaped slashes `'https:\/\/…'`. Every change is checked mechanically before deploy.

### 4.8 Schema upgrades

`ensureSchema_()` (Compliance.gs) runs on bootstrap and other entry points. Since v246 only one request runs the upgrade at a time (claim `SCHEMA_RUN_UNTIL`, 6 minutes); the others skip it at once. A one-off data step must not raise `SCHEMA_VERSION` (guarded lazy step instead). If Script Property `SCHEMA_V` ≥ `SCHEMA_VERSION` it costs one property read; otherwise, under the lock, it runs every idempotent step (add missing columns/sheets, seeds, migrations) and records the new version. Current: **47**. (The step list below is the early order; the code now runs about forty steps, each locked on its own and remembered in `SCHEMA_DONE_<version>`; a failed step is retried after 10, then 30, then 60 minutes (`SCHEMA_RETRY_AT`, `SCHEMA_FAILS`); `ensureSchema_` also runs in the 30-minute and nightly jobs. The exact order is in `Compliance.gs`.) Steps, in order: BGV & panel columns on MRF → seed panel members → `CV_Reviewed` on Daily_Funnel → pipeline sheets (Applications, Stage_History, Job_Posts, Followups; existing linked candidates get a card) → JD/SQ confirmed dates → JD folder migration → Approved_On/Assigned_On → task sheets → replacement columns (Parent_Line_ID, Replaced_By, Replaced_On, TAT_Start_From) and per-candidate offer fields on Applications → reconcile columns → closure columns → panel To_Date/Kind → archive → pool fields → parse log → Users audit columns → **TAT_Rules seed** → **JD Master sheets (schema 21)** → Daily_Summary, psychometric columns, Observations, Audit_Checks → `KPI_CAPTURE_FROM` default (next month).

### 4.9 Background jobs (triggers run under the account that installed them — the Admin)

| Trigger | Schedule | Does |
|---|---|---|
| `nightlyJob` | Daily 01:00 | Database upgrade step, backup (`backupDb_`), recompute stored TAT for all positions, BGV folder sync (`bgvSyncFolders_`), rebuild Overview snapshot |
| `refreshDashboardJob` | Every 30 min | Database upgrade step; rebuild snapshot if data changed; reconcile tasks (record new / critical / resolved); pre-build yesterday's Daily review; daily candidate archive and CV moves (`archiveDaily_`); voice-result ingest (`voiceIngest_`) |
| `voiceQueueJob` | Every minute, only while a voice batch is waiting | Places the next calls of a batch within the rate and calling hours (§8.7); installs itself when a batch starts and removes itself when none is waiting |
| `weeklySummaryJob` | Mondays 09:00 (only when turned on) | Weekly summary email to leads + `WEEKLY_SUMMARY_TO` |

`installTriggers()` (safe to re-run) installs the nightly and 30-minute jobs (`setup()` installs only the nightly one); Admin → Tools turns the weekly one on/off. Every job step runs inside `runStep_`, which records failures in `JOB_LOG` and e-mails the Admins at most once a day per failing step (§12.3).

## 5. Data model

All tables are sheets in the database file; row 1 holds headers; columns are addressed by header name, so column order does not matter. Date columns listed in `T.<table>.dates` are parsed from `yyyy-MM-dd` on write and returned as `yyyy-MM-dd` strings. Only columns in `T.<table>.editable` can be written from the client (`prepare_`).

### 5.1 Core tables

| Sheet | Key | Purpose and columns |
|---|---|---|
| **MRF** | `Line_ID` (MRL-) | One row **per resource** (a 3-position MRF = 3 lines, same MRF_No). Requisition: MRF_No, Receipt_Date, Position, Grade, Dept, Recruiter, No_Of_Positions, Approval_Status, No_Vacancy_Date, Not_Needed_Date, Approved_On, Assigned_On, Justification, Budget_CTC, Vacancy_Reason, MRF_Form_File, JD_Text, JD_File, JD_Confirmed_Date, Screening_Questions, SQ_Confirmed_Date, Tech_Panel, Final_Panel, Notice_Period_Days, Remarks. Offer/joining (pipeline-derived after switch-over): Offer_Sent, Offer_Date, EDOJ, Actual_DOJ, Backout_Date, Candidate_ID. BGV: BGV_Required (Auto/Yes/No), BGV_Prev_Org_Date (initiated), BGV_Current_Org_Date, BGV_Remarks, BGV_Prev_Org_File, BGV_Current_Org_File. Replacement: Parent_Line_ID, Replaced_By, Replaced_On, TAT_Start_From. Closure: Closure_Reason, Closure_Requested_By, Hold_Days, Hold_Log. Switch-over: Reconciled_On/By, Reconcile_Note. Stored TAT: Position_Status, Standard_TAT, Exemption_Days, Final_TAT, TAT_End_Date, Days_Taken, TAT_Result. Legacy_Row; Created/Updated By/At. |
| **Candidates** | `Candidate_ID` (CAN-) | Person record: Name, Mobile (10 digits), Email, Education, Relevant_Experience, Current_CTC, Current_Designation, Current_Company, Offered_Designation, Position, Dept, Business_Unit, Division, Line_ID (current link), CV_Box, CV_File_URL, Possible_Duplicate_Of, Sourced_By, Source_Channel, Notes; interviews (legacy fields): Tech_/HR_Interview_Date/By/Result, Interview_Remarks, DOJ; psychometric: Psychometric_Status/Date/Score/Report/File; pool profile: Function_Area, Key_Skills, Total_Exp_Years, Current_Location, Expected_CTC, Notice_Days; Last_Activity, Legacy_SNo, Legacy_Row; Created/Updated. |
| **Candidates_Archive** | `Candidate_ID` | Same columns + Archived_On, Archive_Reason, CV_Archived. |
| **Applications** | `App_ID` (APP-) | One card per candidate per position: Candidate_ID, Line_ID, MRF_No, Recruiter, **Stage**, **Status** (Active / Rejected / On hold / Withdrawn / Removed), Status_Reason, Stage_Since, Screening_JSON, Docs_JSON, Docs_File, Offer_CTC, Offer_Letter_File, Offer_Date, Offer_Accepted_On, EDOJ, Actual_DOJ, Backout_Date, Backout_Reason, Risk, Next_Followup, Onboard_JSON. |
| **Stage_History** | `Hist_ID` (SH-) | Append-only: App_ID, Candidate_ID, Line_ID, Recruiter, From_Stage, To_Stage, Outcome, Note, Changed_By, Changed_At. **Source of the scorecard after switch-over.** |
| **Daily_Funnel** | `Entry_ID` (DLY-) | Daily log: Line_ID, MRF_No, Entry_Date, Recruiter, CV_Sourced, CV_Reviewed, HR_1st_Round, CV_Shared_Dept, Shortlisted_Dept, Interviews_Done, Selected_Final, FB_From_Dept, Remarks, Exemption_Days, Created_By/At. |
| **Daily_Summary** | `Summary_ID` (DS-) | Recruiter's day note and task list: Summary_Date, Recruiter, Overview, Tasks_JSON. |
| **Job_Posts** | `Post_ID` (JP-) | Line_ID, MRF_No, Post_Type (internal/external), Channel, Posted_On, Closes_On, Reference, Status, Notes. v52 adds JD_Version, SQ_Version (versions the post was made with), Override_Reason, Override_By (Head of HR / Admin posting before both were final). |
| **Screenings** (v53) | `Screen_ID` (SCR-nnnnn) | One screening per candidate per position (App_ID): Line_ID, Candidate_ID, MRF_No, Position, SQ_Doc_ID, SQ_Version, JD_Version, Items_JSON (snapshot of the questions used), Answers_JSON ({id: {a answer, r rating M/P/G, o override}}), Note, Band, Score_Pct, Met, Partly, Gaps, Total, KO_Failed, Status (Draft / Complete), Shared_On, Shared_With, Share_Reason. Text written with the text guard. |
| **Position_Docs** (v52) | `Doc_ID` (PDV-nnnnn) | Every JD and screening-question version of a position: Line_ID, MRF_No, Doc_Type (JD / SQ), Version (1, 2 …), Status (Draft, Shared, Changes requested, Final, Superseded, Re-confirm), Content (typed JD or questions JSON), File_URL, Source, Shared_On, Shared_With, Response_On, Response, Dept_Comments, Final_On, Note. Text is written with the JD-library text guard (§5A). |
| **Followups** | `FU_ID` (FU-) | Pre-joining check-ins: App_ID, Candidate_ID, Line_ID, FU_Date, Mode, Response, Risk (Green/Amber/Red), Next_Date, Note, By. |
| **Interviews** | `Interview_ID` | App_ID, Candidate_ID, Line_ID, Recruiter, Round (Technical/HR), Mode (Teams/In person), Start, Duration_Min, Location, Panel, Status, Attendance_Confirmed, Unavailable, Notes. |
| **Tasks** | `Task_Key` | Task state: Rule, Recruiter, Line_ID, App_ID, Title, Context, First_Seen, Critical_At, Resolved_At, Chase_Count, Last_Chased_At, Snoozed_Until, Snooze_Reason, Done_At, Done_By, Updated_At. |
| **Task_Actions** | `Action_ID` | Append-only log of chased / done / snoozed. |
| **Panel_Unavailability** | `Entry_ID` (PNL-) | Panel_Member, Department, Designation, Interview_For, Date, To_Date, Kind (Full days / Part of a day), From_Time, To_Time, Reason, Availability_Status, Remarks. |
| **Observations** | `Obs_ID` (OBS-) | Process-adherence findings: Obs_Date, Line_ID, MRF_No, Recruiter, Type, Description, Status. |
| **Audit_Checks** | `Audit_ID` (AUD-) | Monthly 20 % sample: Month, Entity, Record_ID, Label, Recruiter, Result (Pending/Correct/Error), Error_Field, Critical, Remarks. |
| **TAT_Rules** | `Rule_ID` (TR-) | Version_ID, Effective_From, Level, Standard_Days, Grace_Days, Risk_Pct, Status (Active/Superseded), Note, Created_By/At. |
| **MRF / Applications (fast-track columns)** | MRF: Hiring_Route (blank = by grade / Fast-track / Standard). Applications: Dept_Confirm_On, Dept_Confirm_By, Dept_Confirm_File, Appointment_Date, Appointment_Letter_File | Schema 40 (ADR-047) |
| **Voice_Calls** | Call_ID (VCL-), App_ID, Candidate_ID, Line_ID, Phone_Last4, Status, Status_Note, Provider_Call_ID, Questions_Version, Started_By/At, Completed_At, Transcript, Answers_JSON, Draft_Applied, Outcome, Duration_Sec, Interaction_ID, Final_Vars_JSON, Plan_JSON, Recording_URL, Cost, Cost_Unit, Suggest_Total, Suggest_Kept, Origin_Line_ID, Updated_By/At | Schema 38 (ADR-045a); result and later columns added by `voiceSchema_` (`VOICE_CALL_EXTRA_`; ADR-048). Shown in the app to people who may review the card, and in the candidate History (§8.9) |
| **Voice_DND**, **Voice_Access**, **Voice_Requests** (`VRQ-`), **Voice_Queue** (`VBQ-` rows, `VBT-` batches) | Columns as in §8.7 | Created by `voiceSchema_` (no schema bump). Do Not Disturb register, who may place calls, requests for a call, batch queue |
| **Candidate_CVs** | Candidate_ID, File_URL, File_Name, Uploaded_By, Uploaded_At, Source | Earlier CV files of a candidate (`histCvRecord_`, written by `apiUploadCv`; schema 47, §8.9) |
| **M_Day_Status**, **Day_Status** (`DS-`) | M_Day_Status: Status, Colour, Kind, Active, Sort, Description. Day_Status: Day_Status_ID, Date, Line_ID, Status, Auto_Status, Note, Set_By, Set_At | The day's status of a position in the Daily review (`DayReview.gs`, `dstatSchema`): the list of statuses (Admin → Day's Status) and the status set per position and day |
| *`Origin_Line_ID` column* | On Interviews, Followups, Screenings and Voice_Calls | The position a record was created on, written when a card is moved to another position of the MRF (§8.9; schema 47) |
| **Voice_Inbox** | Received_At, Attempt_ID, Event_Key, Payload, Processed_At, Result | Written only by the separate webhook receiver (`docs/voice-webhook`); read by `voiceIngest_` (a result fetched by attempt id from the CRM is applied to the call directly and skips the inbox). ADR-048. Admin only |
| **Candidate_Profiles** | Candidate_ID (key), Profile_JSON, Source, Parsed_On, Reviewed_By, Reviewed_On, Updated_By, Updated_At | Schema 35 (ADR-044). One row per candidate; JSON holds the facts, checks are calculated on read |
| **CV_Parse_Log** | `Log_ID` | Candidate_ID, File_Name, Parsed_JSON, Saved_JSON, Chars, By, At (parser pilot accuracy). |
| **Audit_Log** | — | Timestamp, User, Sheet, Record_ID, Action, Field, Old_Value, New_Value. Append-only change history. |

### 5.1a JD Master tables (schema 21)

| Sheet | Key | Contents |
|---|---|---|
| **JDM_Templates** | `JD_ID` (JD-nnn) | Job profiles from the workbook's JD_Register: function, job family, unit, division, department, designation, grade (inferred) and band, grade basis, reporting line, role summary, experience and qualification as written, source file, competency department and mapping basis; Status (Active / Variant / Retired), Primary_JD; sign-off columns Grade_/Dept_/Dup_Confirmed_By/On; Review_Note |
| **JDM_Statements** | `Stmt_ID` (workbook key `JD-001|1`, or `JST-nnnnn` when added in the app) | Responsibility statements: JD_ID, Seq, KRA area as written, standard KRA category, text, Source (Workbook / App), Status (Active / Retired) |
| **JDM_Skills** | `Skill_ID` (workbook key, or `JSK-nnnnn`) | Skill statements: type (Technical / Functional, Behavioural / Leadership), suggested framework competency |
| **JDM_Competencies** | `Code` | The 368 framework competencies with category, criticality and L1–L5 definitions, assessment method |
| **JDM_Comp_Levels** | Comp_Dept + Code | Required level (0–5) of each competency per framework department (75 + Common Core) for every grade W5…M1 |
| **JDM_Grades / JDM_Qual_Norms / JDM_Band_KRAs / JDM_KRA_Categories** | — | Grade master (band, typical designations, recommended experience), qualification by job family × band, standard responsibilities per band (38 in 6 bands), 23 KRA categories |
| **JDM_Review_Notes** | — | The workbook's review log |
| **JDM_Dept_Map** | `CRM_Dept` | CRM department → framework department; Basis (Exact / Suggested / Confirmed / Not mapped), confirmed by/on, note with closest options |
| **JDM_Import_Log** | Lib_Version | Each import: version, when, who, file, counts, warnings |
| **JDM_Drafts** (v49) | `Draft_ID` (JDD-nnnnn) | Each JD generated for a position: Line_ID, MRF_No, Version (1.0, 2.0 …), Template_ID (library profile or `standards only`), Status (`Generated`), File_URL (Word file in the JD folder), Flags (review notes shown to the recruiter), Draft_JSON (the composed content, up to 45,000 characters), Created_By/At. Never replaced by a library import. |

### 5.2 Master and configuration tables

| Sheet | Columns | Notes |
|---|---|---|
| **Users** | Email, Name, Role, Recruiter_Name, Active, Added_By, Added_On, Updated_By, Updated_At | Team list and access (§3) |
| **M_Recruiters** | Recruiter, Email, Active | Recruiter dropdown, kept in sync by Users |
| **M_Grades** | Grade, Designations, Band, Standard_TAT_Days, Active | 17 levels; Standard_TAT_Days mirrors the TAT rule in force **today** (kept in sync; no longer the source of truth). From schema 27, **Designations is a read-only summary** of the grade's active rows in M_Designations; Band and Active are edited in Admin → Grades & designations (ADR-038) |
| **TAT_Exemptions** | Exemption_ID (TEX-), Line_ID, MRF_No, Type (Days / Pause), Days, From_Date, To_Date, Reason, Remark, Proof_File, Applies_Recruiter, Applies_Position, Status (Pending / Approved / Rejected / Withdrawn / Revoked), Requested_By/On, Decided_By/On, Decision_Note | Schema 28 (ADR-039). Applies_* are copied from the reason when decided |
| **M_Exemption_Reasons** | Reason, Default_Type, Applies_Recruiter, Applies_Position, Proof_Required, Max_Days, Active, Note | Schema 28. Seeded: Department / HOD delay; Candidate notice buy-out / DOJ shift by company; Niche / scarce skill, re-advertised (position TAT only); Budget, grade or MRF change mid-way (Pause); from schema 42 also Delay in MRF Evidence and Other, if any (both Days, extend the recruiter TAT and KPI and the position TAT, proof required). A reason added in a release is appended once to an existing sheet by name; an existing row (edited, deactivated or added by hand) is never changed |
| **M_Designations** | Designation_ID (DSG-), Designation, Grade, Active, Note, Created/Updated | Schema 27. One row per designation per grade (M6 → Engineer, Senior Engineer, Officer, Senior Officer). Unique per grade; deactivated, never deleted |
| **CTC_Rules** | Version_ID (CTC-V1…), Effective_From, Status (Draft / Active / Retired / Discarded), Config_JSON, Reason, Remark, Change_Summary, Created_By/At, Updated_By/At, Activated_By/At | Schema 29 (ADR-040). One row per version, never overwritten. V1 is seeded from the "CTC Calculator" sheet of New_CTC_Structure.xlsx. The version in force on a day is the Active one with the latest Effective_From on or before it |
| **CTC_Calcs** | Calc_ID (CTC-00001…), Candidate_ID, Line_ID (schema 32, optional links), Status (Draft / Pending approval / Issued / Superseded / Discarded), Submitted_By/At, Decided_By/At, Decision_Note (schema 31), Name, Designation, Grade, Basis, Target, Total_CTC, Gross, Net, Rule_Version, Inputs_JSON, Result_JSON, Language (en / hi / both), Letter_File, Rerun_Of, Superseded_By, Issued_By/At, Created/Updated | Schema 30. Worked out again on the server when saved. A Draft can be changed by its maker; Issued is locked; a re-run is a new record and issuing it marks the earlier one Superseded. Letters are PDFs in the Drive folder "CTC letters" (setting CTC_FOLDER_ID) |
| **Role_Access** | Role, Permission, Granted (Yes / No), Reason, Updated_By, Updated_At | Schema 31 (ADR-041). One row per role and CTC permission the admin has set; only Head of HR, TA Lead and Recruiter, only ctc_use / ctc_view_all / ctc_codes / ctc_issue / ctc_approve. Read into `effectivePerms_` (cached 5 minutes). Setting **CTC_APPROVAL** (Yes / No) switches approval of letters |
| **BGV_Cases** | Case_ID (BGV-), Type (Previous employer / Current employer), Line_ID, MRF_No, App_ID, Candidate_ID, Candidate_Name, Position, Grade, Dept, Recruiter (owner), Trigger_Date (offer / joining), Due_Date (start by), Result_Due, Consent_On, Consent_File, Vendor_ID, Vendor_Ref, Initiated_On, Initiation_Proof_File, Status, Outcome, Report_On, Report_File, Decision, Decision_By/On/Note, Closed_On, Remarks, Legacy, Rules_Version | Schema 33 (ADR-042) |
| **BGV_Checks** | Check_ID (BGC-), Case_ID, Check_Type, Subject, Period, Status, Finding, Verified_On | Schema 33 |
| **BGV_Cases** extra | Purged_On, Purged_By | Schema 34 (ADR-043); set by a retention purge |
| **BGV_Cases** pending | Track, Track_Note, Waiting_On, Wait_Reason, Expected_On, Pending_Remark, Left_Org, Exp_Letter, Wait_By, Wait_At | Schema 44 (ADR-060); blank = as before. Track: blank (automatic) / NA / Tracked (a lead's override). Waiting_On: Employee. Settings key `BGV_NA_BEFORE` (default 2026-11-05) |
| **BGV_Log** | Log_ID (BGL-), Case_ID, At, By, Kind, Old_Status, New_Status, Note | Schema 33. The timeline |
| **BGV_Vendors** | Vendor_ID (VND-), Name, Contact_Person, Email, Phone, Checks_Offered, Std_TAT_Days, Active, Contract_End, Note | Schema 33 |
| **BGV_Rules** | Version_ID (BGR-V1…), Effective_From, Status, Config_JSON, Reason, Remark | Schema 33. Versioned like TAT and CTC rules; V1 = Policy 9.1.1 and the agreed BGV plan |
| **M_Departments** | Dept, Business_Unit, Division, HOD_Name, HOD_Email | The older MRF-form list (85 departments). Read only until the v244 switch-over; afterwards kept unread as a record of the old names |
| **Org_Divisions** | Division, Division_Group, Division_Head, Active, Sort, Updated_By/At | Schema 36. The 16 divisions; group is the earlier division name (DRI, CPP, Ferro, Support Function) |
| **Org_Departments** | Org_Dept, Division, HOD_Name, HOD_Email, Active, Sort, Updated_By/At | Schema 36. The 59 departments with HODs. A department with headcount cannot be deactivated. After the v244 switch-over this is the only department list: the MRF and candidate forms, HOD contacts and every record use it |
| **Org_Dept_Map** | CRM_Dept, Org_Dept, Mapped_By, Note | Schema 36. One row per existing CRM department (M_Departments / MRF.Dept) mapped to a new department. Before the v244 switch-over it decides where each record moves; afterwards it is only how the manpower report's department names are read at import (records carry the organogram department itself) |
| **Org_Manpower** | Org_Dept, Grade, Approved_HC, Existing_HC, As_On, Batch_ID | Schema 36. Headcount snapshot, one row per department and grade; replaced whole by each import |
| **Org_Import_Log** | Batch_ID, As_On, File, Rows, Approved, Existing, Imported_By, Imported_At, Note | Schema 36. One row per import |
| **Org_Plan_Revisions** | Rev_ID (`ORV-`), Rev_No, Status (Draft / Active / Superseded), Reason, Approved_By, Effective_On, Source (Report import / App edit / Excel upload / Restored), Base_Rev, Total_Approved, Seats_Changed, Created/Updated/Activated By/At | Schema 46. One row per revision of the approved (budgeted) manpower plan; at most one Active and one Draft |
| **Org_Plan** | Row_ID, Rev_ID, Org_Dept, Grade, Approved_HC | Schema 46. The full set of non-zero department × grade rows of each revision, so any revision can be read, compared or restored on its own |
| **Org_Grade_Notes** | Note_ID (`ONT-`), Org_Dept, From_Grade, To_Grade, Seats, Reason, Approved_By, Review_On, Status, Created/Updated By/At | Schema 37. One active note per department, approved grade and grade it is filled at. Upgrades keep a reason, approver and review date; downgrades need none |
| **M_Lists** | List, Value | Dropdown values (Approval_Status, Offer_Sent, Interview_Result, CV_Box, Source_Channel, …) |
| **M_Panel_Members** | Panel_ID (PM-), Name, Aliases, Designation, Department, Email, Roles, Active, Note | Seeded with 68 people from the CV Tracker's interviewer names; aliases merge spelling variants |
| **KPI_Targets** | Recruiter, KPI, Levels, TAT_Days, Notice_Exemption, Effective_From, Note, **Version_ID, Active, Reason, Saved_By, Saved_At** (v146) | Recruiter `*` = team default (Timely closure 60 days all levels; M fulfilment 50 days M; W fulfilment 20 days W). Changes from Admin → KPI targets append a row (`KT-0001`…); `Active = No` ends a recruiter's override. Rows are never edited or deleted |
| **KPI_Scoring** | Version_ID, KPI, Kind (PERCENT / COUNT / CAPTURE), Rules_JSON, Effective_From, Reason, Saved_By, Saved_At | Created by the first score-rule save (`KS-0001`…). No rows = the defaults in `Kpi.gs` (today's scoring). CAPTURE rows only log a change of the scoring start (`KPI_CAPTURE_FROM` stays in Settings) |
| **Settings** | Key, Value, Note | §12.2 |
| **Dash_Snapshot** | — | Serialised Overview snapshot |
| **Import_Report / Import_Exceptions** | — | One-time migration record (13 checks; 71 exceptions) |

### 5.3 Migration from Excel (v1)

The workbook's MRF tracker (348 lines), CV tracker (1,087 candidates), daily funnel (≈4,230 rows) and panel unavailability were imported by `importDatabase()` (gzip+base64 payload) with `Legacy_Row` back-references, an import report and an exceptions list. Migrated records carry `Created_By = migration`, which the archive and activity rules ignore. Historical candidates are not linked to positions, so pipeline boards started empty (v16).

## 5A. JD Master (v47, phase 1 of the JD engine)

Purpose: turn the BFCL Master JD Library workbook (204 job profiles from the Protiviti exercise, 5,422 responsibilities, 1,024 skills, the Skill Competency Framework v3) into a governed library in the CRM, as the base for building and checking JDs for MRFs (phases 2–5, §15.4).

- **Page:** Setup → **JD Master** (everyone can view). Tabs: Overview, Job profiles, Departments, Norms.
- **Import (Admin, `system`):** the workbook is read in the browser (SheetJS 0.18.5) and sent in parts (1,500 rows per call) to staging sheets; the server maps columns by header name (order-independent, prefix matches for long headers), drops note/total rows, validates, then copies staging over the live `JDM_*` sheets in one write per sheet. **Blocking errors** (nothing changes): missing required sheet or column, duplicate JD ID or statement key, a grade outside W5–W1/T/M7–M1, a grade missing from Grade_Master. **Warnings** (import proceeds): orphan statements/skills (skipped), competency codes without definitions, profiles naming an unknown competency department, statements with a non-standard KRA category. Each import is a library version `L<n>`.
- **Re-import keeps work done in the app:** confirmed grades, departments and duplicate decisions; profiles edited in the app keep their edited fields; statements/skills added in the app are kept; workbook statements edited or retired in the app keep those changes; the department map is never overwritten where confirmed.
- **Sign-off (`jd_manage`):** confirm grades (one by one or in bulk for a filtered list, two-click confirm), confirm competency departments, choose the primary of each duplicate group (others become Variants), retire profiles; edit designation, reporting line, summary, experience and qualification; add, edit, retire and restore responsibilities (must use a standard KRA category) and skills; identical wording within a profile is refused. All changes are audited (bulk writes audited in one batch).
- **Department map:** every CRM department (master list and positions) is mapped to a framework department automatically where the names match exactly (normalised; `&` = `and`); otherwise a suggestion is made only when a single framework department clearly fits (token match on synonyms such as E&I, MGMT, MECH, plural stems). If the matched words fit more than one framework department the mapping is left **Not mapped** with the closest options, for a person to decide. At v47 on live-like data: 62 exact, 13 suggested (all correct), 10 not mapped.
- **Profile view:** grade and band, competency department, reporting line, source file; experience in the profile vs the workbook norm vs the **Policy Appendix F minimum** (flagged when below); qualification vs the job-family/band norm; the band's standard responsibilities; responsibilities grouped by KRA category; skills by type; every department and Common Core competency required at the profile's grade with its level definition (safety-critical and statutory highlighted).
- **Norms:** grades with workbook experience ranges vs policy minimums (all seven M grades flagged: M7 0–3 < 2, M6 2–6 < 4, M5 5–10 < 6, M4 8–15 < 10, M3 12–20 < 15, M2 15–25 < 20, M1 20+ < 25), qualification matrix, standard responsibilities by band, KRA categories with counts, workbook review notes.
- **Policy supersedes experience (v48):** the experience a JD asks for is the profile's figure **raised to the Policy Appendix F minimum** wherever it is lower; a profile with no figure takes the policy minimum; figures above the policy are kept. Minimums (degree/diploma, 12th/ITI): M1 25; M2 20; M3 15/20; M4 10/16; **M5 Asst / Dy Manager 8/14, M5 Junior Manager 6/12** (designation-aware; without a designation the stricter 8/14 applies); M6 4/12; M7 2/10; none for W and T grades. Grade norms are shown policy-applied (e.g. M4 8–15 → 10–15). Entering a minimum experience below the policy in the app is refused with the policy message. Talent-pool suggestions use the same designation-aware minimums.
- **Competencies per the framework (v48):** a profile's competencies are those the Skill Competency Framework requires for its competency department and the Common Core at its grade (level ≥ 1), with the level definitions. A competency department **can be confirmed only if the framework requires at least one department competency at the profile's grade**; bulk confirmation skips and lists profiles that fail this. Each skill statement is classified against the framework: department competency, common core, another department's matrix, or not in the framework (on the workbook data: 133 / 703 / 37 / 151).
- **Findings at import:** 89 of 194 active profiles are raised to the policy minimum (84 before the M5 split); the library is white-collar heavy (2 profiles at W3–W5 against 61 % of positions being W3–W5), so workmen JDs will be composed from band standards and competencies in phase 2.
- **Text protection (v50):** Google Sheets re-reads written strings as if typed, so workbook ranges such as `1-3`, `2-5`, `5-8`, `8-12`, `2-6`, `5-10`, `8-15`, `12-20` were stored as dates (e.g. 3 Jan 2026) and the Norms page showed dates (W4–W1) or wrong M ranges (M6 "6+", M4 "15+"). Every write to a `JDM_` sheet now stores strings Sheets could reinterpret (leading digit, `-`, `(`, `.`, currency, TRUE/FALSE, month-name + number) as plain text; real numbers and dates are unaffected. Cells already converted are read back as their original `M-D` text in every column except `_On`/`_At` dates, so no re-import is needed; the next import stores them as text.
- **Decisions assumed (user said "let's start" without answering):** policy minimum is binding; sign-off in the app; TA Lead or Head of HR approves library changes.

## 5B. JD Maker (v49, phase 2 of the JD engine)

Purpose: compose a JD for a position (MRF line) from the JD Master, let the recruiter adjust it, and produce the BFCL Word JD, saved to the JD folder and attached to the position.

- **Where:** Pipeline readiness bar → **Create JD** (shown when the user can edit the position); position form → **Create JD from JD Master** (next to *Choose from JD folder*; the position must be saved first). Anyone who can view a position can compose and download; saving needs edit rights on the line (its recruiter, TA Lead, Head of HR; server rule `canEditLine_`).
- **Prerequisites:** the library must be imported (otherwise: *The JD library has not been imported yet (JD Master).*); the position must have a grade (otherwise: *Set the position's grade before creating its JD.*). Grades T1–T4 are treated as T.
- **Library profile ranking** (`jdmCandidates_`, top 6, active profiles only): same competency department **+5**; shared designation words **+2 each, max +6** (generic level words such as manager, senior, assistant, head, officer, executive, trainee and grade titles are ignored; E and I are read as one token; plural *s* is dropped only for words longer than three letters, not ending in *ss*); same grade **+3**, else same grade band **+2**, else adjacent grade **+1**. A profile qualifies only with score ≥ 3 **and** (department match or a shared designation word). Ties: nearer grade, then JD ID. Each candidate shows its reasons.
- **Default choice:** staff roles take the top candidate. **Workman roles (W grades) use a profile only if it is in the same grade band, the same competency department and shares a designation word** — a different trade is never borrowed. The recruiter can pick another candidate or **No profile** (standards and competencies only).
- **Responsibilities:** taken from the chosen profile (active statements, in sequence, duplicates removed, grouped by KRA category) when the profile is in the same band or both are management/officer bands; otherwise only its job family is used and the band standards apply. A profile from another grade is flagged *re-levelled to <grade>: review items that belong to a different level*. The **band standard duties** are always included. The recruiter can untick any duty and add **Trade duties** (workman/supervisory) or **Additional duties** (one per line).
- **Competencies:** the framework requirements for the position's competency department and the Common Core **at the position's grade** (never the profile's grade), with SAFETY/STATUTORY markers. If the department is not mapped, the profile's department is used (flagged); with neither, only Common Core (flagged).
- **Qualification:** the qualification norm for the job family and the position's band. Job family = the profile's; otherwise the most common family in the competency department; otherwise the most common family among departments with the same function (e.g. *E And I* across plants). Flagged when inferred; flagged *enter with the HOD* when none is found.
- **Experience:** M grades — Policy Appendix F minimum (designation-aware for M5), raised further only by the profile's own figure when the profile is at the **same grade** (ADR-032); W and T grades — the profile figure at the same grade, else the lower bound of the grade norm. The 12th/ITI minimum is shown alongside for M3–M7.
- **Always flagged:** working conditions and preferred experience to be confirmed with the HOD.
- **Word document** (built in the browser with docx 9.6.1, loaded on first use): the approved compact layout — header with BFCL logo, title block (JD ref and version, *On confirmation*, MRF reference), 1 Position details, 2 Role purpose, 3 Key responsibilities (two columns by KRA category, band standard line), 4 Competency requirements (levels L5→L1; under each level one list in three columns, the competency department's items first, then the Common Core; no group sub-headings since v52, as every item listed is required of this role), 5 Skills, qualification and experience, 6 Working conditions and safety, 7 Approval (Recruiter prefilled, HOD, Head of HR; no employee acceptance box), footer with page numbers and source note. Typical length: 1 page for workmen, 2 pages for officers/managers.
- **Save to JD folder and attach** (`apiJdmSaveJd`): uploads the file through the standard JD upload (named by the JD naming rule), sets the position's JD file, records a `JDM_Drafts` row with the next version number. The next draft for the same position shows the following version.
- **Not in phase 2:** HOD confirmation (phase 4 — *JD confirmed* on the readiness bar is unchanged by generating a JD), suggested screening questions, standard workman profiles by trade × level (to be added to the library).

## 5C. JD and screening-question validation (v52)

Process (user instruction, 27 Sep): once the MRF is received, the proposed JD is shared with the department for validation; the department may ask for changes, which produce a revised JD until it is final; screening questions are then written from the final JD, shared, and finalised; only then is the job posted, with the final JD and questions.

- **Versions:** every JD and every set of questions is a numbered version in `Position_Docs`. Statuses: *Draft* (not shared) → *Shared* (with the department) → *Final* (validated) or *Changes requested* (the department's comments are recorded; the next version follows). A new version supersedes open drafts. Revising a final JD supersedes it, clears *JD final on* and *Questions final on*, and puts the latest questions into *Re-confirm*.
- **How a JD version is created:** Create JD (JD Master), choose from the JD folder, upload a file, type it in the panel, or change the JD text on the position form. Each creates a draft version with its source recorded (e.g. *Create JD (JD Master, profile JD-109)*).
- **Share:** records who (default: the department's HOD) and when (not in the future, not before the MRF received date; questions not before the JD's final date). The panel prepares the message: *Copy message*, and, when the HOD's email is on file, *Open in Outlook* and *Open Teams chat*. The JD file is attached by the recruiter.
- **Department's reply:** recorded by the recruiter: *Validated as is* (makes the version Final and sets *JD final on* / *Questions final on* on the position; for a JD also points the position's JD file/text to that version) or *Changes requested* (comments required). The reply date cannot be before the share date, and questions cannot be final before the JD.
- **Questions:** can only be saved and shared once the JD is final. *Suggest from the final JD* adds starter questions: qualification (from the Create JD draft or asked open), minimum experience (Create JD draft, else Policy Appendix F), relevant experience and up to three safety-critical / statutory competencies from the Create JD draft, current and expected CTC, notice period, location.
- **Posting:** a new job post is refused unless both the JD and the questions are final. The Head of HR (or Admin) can post earlier with a reason, recorded on the post. Every post records the JD and question versions. Live posts are flagged when the JD is being revised or when the final JD has moved to a later version.
- **Where:** Pipeline → **JD & questions** (everyone who can see the board; actions need edit rights on the position). The readiness bar shows *JD final* and *Questions final* with version, rounds and dates (e.g. *v2 final 27 Sep 2026 · 2 rounds*), and *Job posted* shows *ready to post* when both are final. *JD final on* and *Screening questions final on* on the position form are read-only.
- **To-dos:** share_jd, dept_reply, revise_doc, share_questions (§10), for open positions whose TAT started in the last 30 days.
- **Existing positions (migration at schema 23):** a JD with a confirmed date became Final v1 (dated), a JD without one became Draft v1; questions with a confirmed date (and a confirmed JD) became Final v1, otherwise Draft v1. Runs once.
- **Decisions (27 Sep, user approved the recommendations):** hard stop on posting with a Head of HR override and recorded reason; sourcing from the CV bank and referrals may start before posting; department reply time 24 h; departments reply by email/Teams and the recruiter records it; a revised JD always sends the questions back for re-confirmation.
- **Not included yet:** time-to-validate and revision-round figures in the KPI scorecard and reports (the data is recorded per version).

## 5D. Candidate screening, fitment and sharing (v53)

Process (user instruction, 27–28 Sep): once the screening questions are approved, the recruiter calls the candidate, records the answers on the same sheet, and shares the CV with the answered sheet with the department in one step; the fit (how the candidate meets the requirement and where the gaps are) must be clear to recruiter and HOD, and kept on the candidate's record even if the candidate is not selected.

- **Question model:** each question has an id (E1… eligibility, R1… role fit, P1… practical), short label, question text, type (text / number / yes-no), requirement ("Needed / meets if"), number rules (min; or max with a "partly" limit), importance (Must ×3, Important ×2, Nice to have ×1), knock-out flag (eligibility only), theme (role fit), source, "a good answer mentions" and "watch for" (recruiter guidance only). Older plain question lists are read as role-fit text questions.
- **Drafting from the final JD** (JD & questions → *Draft from the final JD*): uses the Create JD draft behind the final JD version, else a JD Master composition, else grade and policy only. Eligibility: qualification (knock-out), total experience from Policy Appendix F (knock-out, number), relevant experience from the JD (knock-out, number), rotational shifts (only when the role mentions shifts or is a W grade), plant location (knock-out), notice period (Important; meets ≤30 days, partly ≤60). Role fit: two highest-level technical competencies (Important), two safety-critical / statutory competencies (Must, with red flags), two key responsibilities, problem solving, leading a team (M1–M6 or reportees), records / ERP (Nice to have); requirements use the competency's level definition. Practical: current CTC, expected CTC, earliest joining, location and reason, currently employed, relatives in BFCL (Policy 17.2) — recorded, never scored.
- **Editor:** structured rows (section, label, question; type, requirement, importance, knock-out, number limits, theme; good answer / watch for / source), reorder, add, remove; saved as a new question version (v52 validation flow unchanged). *Download questions* produces the PDF for the HOD (status, summary strip, eligibility with red knock-outs, role fit by theme, practical details, assessment rules).
- **Screening:** Pipeline → candidate → *Record screening* (replaces the free-text Screened form when the position has final questions; moving to Screened without a completed screening is refused). Numbers and yes/no are rated automatically against the requirement (marked "auto"); the recruiter can override (recorded); descriptive answers are rated Meets / Partly / Gap. The fit updates live. *Complete screening* requires every scored answer rated; it moves a candidate at CV received to Screened. A screening keeps the question version it used; if the department later confirms new questions it is flagged, with *Start again on vN*.
- **Scoring:** Meets 1, Partly 0.5, Gap 0, weighted Must 3 / Important 2 / Nice 1; bands Strong ≥85%, Good 70–84%, Borderline 50–69%, Weak <50%; any knock-out rated Gap → Not eligible; not all rated → Incomplete. Shown as band + counts (e.g. *Good fit · 9 of 13 met · 3 partly · 1 gap · knock-outs 4/4 · 84%*).
- **Answered sheet (PDF, one page):** candidate, position, screened on / by / question version; fit strip; eligibility (requirement, needed, answer, rating); role fit (asked about, answer, rating); summary (strengths — *All eligibility met* first when true, then role-fit strengths; gaps; partly, each with the answer); recruiter's note; practical details. Recruiter guidance is not printed.
- **Share with department:** dialog with the fit, the two attachments (CV from the candidate record; screening PDF generated now) and an editable message (To: the department's HOD email from Admin → HOD contacts; subject; strengths, gaps, partly; feedback by next day). Actions: *Download files*; *Copy message*; *Open in Outlook* (Outlook web compose with recipient, subject and message; the same click downloads both files to drag in — Outlook does not allow a web app to attach files). Copy or Outlook records the share (who, when) and, if ticked, moves the candidate to *Shared with dept*. A Not eligible candidate needs a recorded reason. Automatic attachment needs Microsoft Graph with BFCL IT's app registration (not built).
- **Record:** candidate profile → *Screening history*: every position screened, band, counts, gaps, shared date, PDF. Pipeline cards show the fit chip.

## 6. Positions (MRF lines) and status

### 6.1 Position status (`positionStatus_`) — derived, never typed

Evaluated in this order:

| Condition | Status |
|---|---|
| `Replaced_By` is set | **Replaced** (closed after a backout; see §9.6) |
| Approval_Status = Created In Error | **Removed** (the MRF line was entered by mistake; `Closure.gs`, outcome *Created in Error*) |
| Approval_Status = No Vacancy | **No Vacancy** (headcount withdrawn) |
| Approval_Status = Not Needed | **Not Needed** (cancelled by the department) |
| Approval_Status = On Hold | **On Hold** |
| Approved and `Fill_Type` = Internal (filled by transfer or IJP) | **Offered** until `Internal_Effective_Date`, then **Closed** (no candidate, offer or joining date is needed) |
| Approval_Status = Approved and Offer_Sent ≠ Yes | **Open** |
| Approved, Offer_Sent = Yes, no Actual_DOJ | **Offered** |
| Approved, Offer_Sent = Yes, Actual_DOJ set | **Closed** |
| Anything else (blank approval) | *(blank)* |

"Active" statuses are Open and Offered. Replaced positions are excluded from open counts so a vacancy is counted once.

### 6.2 Creating and editing positions (`apiSavePosition`, `apiAddPositionLines`)

- Required: Position, Grade, Dept, MRF receipt date. **Designation** (schema 27, `checkDesignation_`): the form lists only the active designations of the grade picked; a **new** position must pick one when its grade has any; a value must belong to the grade (the line's existing value is kept if it was later deactivated or the grade's list changed); existing positions without one can still be saved. The grade dropdown shows grade and band only.
- A multi-position MRF is added as N identical lines (tracker keeps one row per resource).
- **Dates** (`assignDates_`, ADR-013): when Approval status is Approved and the approved date is blank, MRF approved on defaults to MRF received on; Position assigned on defaults to MRF approved on. Neither may be in the future; approved ≥ received; assigned ≥ approved. **Recruiters can set these dates only while blank**; after that only `lead` users can change them. **Reassigning** a position to another recruiter restarts the recruiter clock: Assigned_On becomes today, unless a `lead` user deliberately sets a different assigned date in the same save; the change history keeps the original. **The TAT starts from the MRF approved date, not the date the MRF was received** (v136): the recruiter clock uses the position assigned date, which defaults to the approved date, so a wrong approved date means a wrong TAT. `MRF.Approved_Date_Check` records how the approved date was set: `Default` (filled in from the received date), `Confirmed` (a real date was typed, or a lead confirmed it) or blank (older positions). Leads open Positions, "Check MRF approved dates", to see approved positions whose approved date equals the received date and is not confirmed (open and offered ones; closed ones on request; replacements are skipped because they carry the original start), then enter the real date or confirm it. Saving moves the assigned date with it when the two were the same day (or the assigned date would fall before it), recalculates the stored TAT and the dashboards, and is audited. The KPI drill-down column is "TAT start" and says which date it is (MRF approved; position assigned, with the approved date; MRF received because the approved date is missing; or carried from the original MRF).
- **JD / screening-question confirmation dates** (`checkConfirmDates_`): received ≤ JD confirmed ≤ SQ confirmed, none in the future; SQ date needs the JD date first and needs questions.
- Status-date rules: No Vacancy needs No_Vacancy_Date; Not Needed / On Hold need Not_Needed_Date; Actual DOJ requires Offer sent = Yes.
- **Ownership:** only the assigned recruiter or a `lead` user can edit (§3.2).
- On save the TAT is recomputed and the **stored** TAT fields written (§4.5); the Overview is marked dirty.

### 6.3 Switch-over lock (`guardPipelineFields_`, ADR-015)

From **`PIPELINE_CUTOVER`** (Setting; default `2026-10-05`):
- Offer sent, Offer letter date, Expected joining date, Actual joining date, Backout date and Selected candidate are **recorded from the pipeline only**. Recruiters cannot type them on the position form; `lead` users can correct them (logged).
- Approval status can only move to Not Needed / No Vacancy / On Hold through **Close without hiring**, and back through **Resume position** (§6.4), so every closure carries a reason.
- A **Replaced** position is read-only: *"Work on the replacement."*

### 6.4 Close without hiring and resume (`Closure.gs`, ADR-017)

**Close without hiring** (position panel or Pipeline board; Open or Offered positions only):

| Field | Rule |
|---|---|
| Outcome | *Cancelled by department* (Not Needed), *Headcount withdrawn* (No Vacancy), *On hold*, *Filled Internally* (transfer / IJP: records `Fill_Type` = Internal, the employee, code, from department, decided-on and effective dates; the position closes on the effective date; a lead can undo it with *Internal fill undone*), *Created in Error* (status Removed) |
| Date | Required; not in the future; not before the MRF receipt date |
| Reason | Required |
| Requested by | Who in the department asked |
| Candidates | Per active card: reject, keep on hold, or move to another **open** position the user can edit. Unlisted cards are rejected (kept on hold when the outcome is On hold) |

Effects: status and TAT stop on the date; open counts and KPIs exclude it; scheduled interviews are cancelled; the position's other tasks stop; an "Inform candidates and panel" task appears; the Daily review shows the closure. **If a candidate holds an offer**, only `withdraw_offer` (Head of HR, Admin) can close; the card becomes *Withdrawn — "Offer withdrawn by the company"*, which is **not** a candidate backout (no replacement MRF, no backout-rate effect). A position where a candidate has **joined** cannot be closed without a hire.

**Resume position** (On Hold only): resume date not in the future and not before the hold started. The days on hold are **added to `Hold_Days`** and appended to `Hold_Log`, and **excluded from TAT** (pause, not restart — decision 26 Sep). Held candidates can be reactivated.

**Backlog helper:** Open/Offered positions whose remarks match *cancelled, not required, not needed, no longer required, closed by, position closed, on hold, withdrawn, dropped, no vacancy* are listed so they can be closed properly.

### 6.5 JD library, screening questions, job posts, documents

- **JD folder (ADR-014):** one Drive folder named **JD** inside the CV folder holds every job description. `apiListJds` lists files (newest first) with the positions using each; `apiUseJd` attaches one file to one or many positions; JDs uploaded in the app are saved into the folder (named from the position). Google Docs are accepted. Older JDs were migrated once (`jdMigrate_`).
- **Screening questions** are set per position (`apiSaveScreeningQuestions`) with the date the department confirmed them; answers are captured at the *Screened* stage.
- **Job posts** (`apiSaveJobPost`): channel and posting date required. Internal postings (IJP) shorter than **15 working days** are flagged (Policy 7.4).
- **Attachments** (`apiUploadDoc` / `apiGetDoc`): PDF, Word, JPG, PNG, ≤ ~10 MB upload, viewer ≤ 15 MB. Types: MRF form, JD, BGV previous-employer report, current-employer BGV proof (Position documents); psychometric report (Psychometric reports); joining documents and offer letter (Joining documents).

### 6.6 Interview panel (Interview panel page)

- **Panel members master** (`M_Panel_Members`): anyone can add a member (duplicate names/aliases refused, matched ignoring titles like Sir/Mr/Dr); only `lead` users edit or deactivate. The position form's Technical and Final panel multi-selects are pre-filled from the policy panel matrix (§8.6 of the policy) by grade and can be adjusted.
- **Unavailability log** (`apiSavePanel`): *Full days* (From date – To date, max 90 days per entry) or *Part of a day* (date + from/to time; end after start). `panelConflicts_` flags any panel member unavailable on a date/overlapping time; interview scheduling refuses conflicts (§10.5). Marking a member unavailable on a scheduled interview writes an entry here automatically.

## 7. TAT: rules, two clocks and calculation

### 7.1 Policy basis

Policy 20.1: closure by grade from **MRF approval to joining date, excluding the MRF approved date** — W levels 20 days, M levels 50 days; **notice period > 30 days is added**. Appendix A defines M-level stage timings. Trainee levels are not stated in the policy.

### 7.2 Versioned rules (Admin → TAT rules; `Tat.gs`, `TatRules.gs`; ADR-023)

- **Levels (17):** W1–W5, M1–M7, T, T1–T4. T1–T4 follow T when they have no rule of their own.
- **Each rule row:** Level, Standard days (1–365, whole), Notice grace days (0–180, whole), At-risk threshold (50–99 %), **Effective from** date, Version ID, Status (Active / Superseded), Note, Created by/at.
- **Rule lookup (`ruleFor_`):** for a clock that started on date *S*, use the **latest Active version effective on or before S** (if S is before every version, the earliest one). A level with no rules falls back to M_Grades days + Settings grace/risk.
- **Baseline V1** (seeded by schema 20): every level, effective **all dates** (`1900-01-01`), from the grade table with **W1–W3 corrected to 20 days** per policy; M1–M7 = 50; W4–W5, T, T1–T4 = 20; grace 30; at-risk 80 %.
- **Changing rules** (`tat_edit`: Head of HR, Admin; TA Lead views):
  1. Edit the levels; changed rows highlight.
  2. Choose **Takes effect from** and the **apply mode**:
     - *Positions whose clock starts on or after this date* — earlier positions keep their rules, **past results don't change**; an existing version with the same date for that level is superseded;
     - *Every position, past and present* — all Active rows for those levels are superseded and the new values apply to all dates.
  3. **Preview impact** (mandatory before Save): recalculates every affected position under the proposal for both clocks, shows the number of positions that change, the result moves (e.g. *Recruiter: Achieved → Missed: 10*) and up to 60 examples. Nothing is saved.
  4. **Save**: writes a new version `V<n>` (superseded rows kept as history), syncs M_Grades to today's values, audits the change, drops caches and Daily-review snapshots, **recalculates stored TAT on every position immediately**, and marks the Overview dirty.
- The tab shows today's rule per level, any upcoming (future-dated) change, and the version history.

### 7.3 Two clocks (ADR-022)

| Clock | Starts at (`start`) | Used by |
|---|---|---|
| **Recruiter TAT** (stored fields) | `TAT_Start_From` ‖ Assigned_On ‖ Approved_On ‖ Receipt_Date (`tatStart_`) | Recruiters' lists and position progress bars; KPI scorecard; to-do "Positions past TAT"; stored TAT columns |
| **Position TAT** (`Pos_*`, calculated only) | `TAT_Start_From` ‖ Approved_On ‖ Receipt_Date (`posStart_`) | TA Lead / Head of HR / Admin lists (bars, "TAT used" sort); Overview; weekly email overdue list |

`TAT_Start_From` is set on replacement MRFs to the original position's start, so a backout never resets either clock. The position form shows both clocks side by side with their start dates, basis and rule versions; the browser preview (`previewTat`) mirrors the server using `S.boot.tatRules`.

### 7.4 Calculation (`tatClock_`, per clock)

```
rule        = ruleFor_(grade, start)
notice      = max(Notice_Period_Days − rule.grace, 0)        // only days above the grace; always applied (v151: a rejection and the KPI target's notice switch no longer change it)
extra       = Σ approved TAT exemption days for this clock    // Type Days; Applies_Recruiter (recruiter clock) / Applies_Position (position clock)
allowed     = rule.std + extra + notice                       // today's rule (v151)
offer       = Offer_Date if Offer_Sent = Yes, else none       // tatOffer_
if offer ≤ start + rule.std + extra + Hold_Days + paused      // offered within the TAT (v152, tatAllowed_)
  allowed   = max(allowed, (offer − start) + Notice_Period_Days − Hold_Days − paused)
                                                              // the full notice runs from the offer: due on the later of the two dates
exemption   = allowed − rule.std                              // stored Exemption_Days (recruiter clock)
                                                              // Final_TAT = allowed
end         = Actual_DOJ
              ‖ No_Vacancy_Date            (status No Vacancy)
              ‖ Not_Needed_Date            (status Not Needed / On Hold)
              ‖ Replaced_On ‖ Backout_Date (status Replaced)
              ‖ today
paused      = days of approved Pause exemptions for this clock inside [start, end), not already on hold (Hold_Log), each day once
days        = max(0, calendarDaysBetween(start, end) − Hold_Days − paused)   // start day excluded
result      = Open/Offered : days > allowed → Overdue; days ≥ risk × allowed → At risk; else On track
              Replaced     : Replaced
              otherwise    : days > allowed → Missed; else Achieved
```

Calendar days (decision 26 Sep); notice adds only days above the grace; on-hold days excluded. **An offer sent within the TAT runs the full notice from the offer (v152, ADR-064):** the clock falls due on the later of today's due date and the offer date + the notice period (example: a 50-day TAT, a 60-day notice, offered on day 40: due on day 100 instead of day 80). The offer deadline is the TAT without the notice (start + standard + approved exemption days + on-hold and paused days); a late offer, or no offer sent, keeps the rule above, so no position gets less time than before. The same rule (`tatAllowed_`) sets the three TAT KPIs and the position screen's live readout, which then says "offered …, within the TAT, so the N-day notice runs from the offer". Stored results are refreshed on every position save, nightly, on TAT rule save, and by Admin → Tools → Recalculate TAT (Admin).

**Known impact of the W1–W3 correction (v46, measured on live-like data):** 36 W1–W3 positions; 11 change result — 10 closed positions Achieved → Missed, 1 open On track → Overdue. Reversible via TAT rules (set 50 for every position, then 20 from a chosen date).

## 8. Candidates, CV bank, archive, talent pool and CV parser

### 8.1 Candidate records (`apiSaveCandidate`)

- Name required; mobile normalised to **10 digits**; email format checked.
- **Duplicate check** on mobile and email against active **and archived** candidates. A duplicate warns and needs an explicit override (`force`); an archived match offers **Restore** instead of a new record.
- A candidate saved with a position link gets a pipeline card automatically (`ensureApp_`).
- **CV upload** with the candidate form (PDF, Word, JPG, PNG; ~10 MB); replacing a CV keeps the old file in Drive. CVs open in the in-app viewer with the user's own access.

### 8.2 Candidates page and search (`apiSearchCandidates`, ADR-019)

Server-side, paged search. Every typed word must match somewhere (name, mobile, email, position, ID, designation, education, department). Filters: HR result, source, possible duplicates, has CV, linked position, archive scope (*exclude / include / only archived*), and pool profile filters (function, experience range, location, notice, expected CTC).

### 8.3 Archive (`Archive.gs`; decision 26 Sep)

- **Rule:** no activity for `ARCHIVE_DAYS` (default **180**) **and** no Active or On-hold pipeline card. Activity = latest of interview/DOJ/psychometric dates, and non-migration create/update times of the candidate and their cards.
- **Where:** rows move to **Candidates_Archive** (appended first, then the main sheet compacted in place — a failure can never lose a row); CV files move in batches to the **Archive** sub-folder (links keep working).
- **Effect:** archived candidates don't affect lists, search, to-dos or reports, but duplicate checks and "Include archived" search still see them.
- **Restore:** manual (`apiRestoreCandidate`) or automatic when an archived candidate is used again (added to a pipeline, reactivated, linked).
- **Runs** daily from the 30-minute job; Admin can run it now (`system`).

### 8.4 Talent pool (`Pool.gs`)

- The pool = candidates with **no Active or On-hold card** (added without a position, or whose last application ended). CVs can be saved **without a position**.
- Profile fields: Function_Area (fixed list, e.g. Production / Operations, Mechanical Maintenance, Electrical Maintenance, Instrumentation & Automation, …), Key_Skills, Total_Exp_Years (or first number in the legacy experience text), Current_Location, Expected_CTC (parsed to LPA from "8 LPA", "65000 per month", …), Notice_Days.
- **"Find candidates for this position"** (`apiSuggestForLine`) scores pool candidates: function matches the department's function **+3**; shared title/skill words **+2 each (max +4)** (stop-words ignored); experience vs the grade minimum from Policy Appendix F (degree: M1 25, M2 20, M3 15, M4 10, M5 6, M6 4, M7 2 years; 12th/ITI: M3 20, M4 16, M5 12, M6 12, M7 10) **+2** if met, **+1** if ≥ 75 %, **−1** if below; notice ≤ 30 days **+1**. Needs a function or title match and a score ≥ 2; ranked by score then recency; each result lists its reasons. One click adds to the pipeline.

### 8.9 Candidate history (`History.gs`; schema 47)

- **Rule:** nothing about a candidate is deleted when a card is moved, rejected, put on hold, withdrawn, backed out or unlinked. Interviews, Screenings, Voice_Calls, Followups, Stage_History, BGV_Cases and CTC_Calcs all carry `Candidate_ID` (and `App_ID`, `Line_ID`). A move between positions of one MRF (`apiMoveToLine`) re-points `Line_ID` on the card's interviews, follow-ups, screenings and voice calls and writes the position they were created on into the new column `Origin_Line_ID` (only when blank, so a second move keeps the first origin); the stage history keeps its rows and gains a "Moved" row. The only deliberate removal is the admin BGV purge after retention (§11.8). What the candidate row itself overwrites (Tech and HR result, remarks, joining date) is kept per position in Stage_History (outcome, date, by) and in the change log; a re-uploaded CV is listed in `Candidate_CVs`.
- **Profile → History across all positions** (`apiCandidateHistory`, pure `histBuild_`, read only; loaded after the form so the profile opens at once; also on an archived candidate's reduced drawer, because the history tables are not archived): the candidate's cards (every status including Removed, with stage, reason, offer and joining dates and *Open position*), interview results by position, a timeline with filters (stages and status including moves, interviews, screening with each answer and its rating, voice calls with summary, outcome, answers read, transcript and recording, joining follow-ups, record changes), and the CV files list. Decision (8 Nov 2026, user): everyone who may open a candidate sees the whole history, including other positions and voice calls with their **transcripts and recordings** (voice results can still only be edited by the people who may review that card). This replaces the earlier "transcripts stay Admin-only" consequence of ADR-048 for the History view. Older moves made before schema 47 show no origin; their "Moved" history line names the positions.
- **Not shown:** the content of BGV findings (status chips remain), unlinked CTC calculations, Drive file contents, e-mails (not stored).

### 8.11 Policy library and policy search (`Policy.gs`; ADR-076; schema 49; v162 finds passages only, no AI)
- **One folder.** All policy files live in the Drive folder `Policies` (Setting `POLICY_FOLDER_ID`, created under the CV folder on first use, so team sharing already covers it). Sheets: `Policy_Docs` (one row per policy version: title, version label, effective-from, status Indexing/Active/Superseded/Withdrawn, file, characters, passages, text hash, which policy it replaces), `Policy_Chunks` (one row per passage: section, page, text up to 1,800 characters, search roots, status) and `Policy_Queries` (every search: who, when, question, outcome Searched/Not covered, passages shown). Nothing is deleted: a replaced or withdrawn policy stays as history and is no longer searched. No recruitment data is stored in these sheets and no policy file is committed to the repository.
- **Adding a policy (Admin > Policies; `policy_manage`: Head of HR, Admin).** The browser reads the PDF (every page, scanned pages by OCR) or Word file, cuts it into passages of about 1,200 characters (new passage at each numbered clause or heading; 150-character overlap; page footers dropped), shows a preview, and sends the file and the passages in parts (`apiPolicyStart` / `apiPolicyPart` / `apiPolicyFinish`). A file with under 200 characters of text is refused. The effective date cannot be in the future; the policy goes live when finished and retires the one it replaces. Withdrawing needs a reason of 10 or more characters.
- **Search (page *Policy search*, every role; `policy_ask`; `apiPolicySearch`).** The question is reduced to roots (stop words removed, light stemming, clause numbers such as 9.5 kept whole, built-in and Setting `POLICY_SYNONYMS` partners at weight 0.6) and passages are ranked by BM25 with a bonus for words in the section label. **Not-covered gate:** the answer is "The policy documents do not cover this. Ask HR." unless the best passage matches at least 2 of the question's words (a clause number counts as 2) and scores at least `POLICY_MIN_SCORE` (default 1.5). The page shows the policy text itself with title, version, section, page and effective date, never a generated sentence. A question with a phone number or e-mail address, under 5 or over 500 characters, is refused.
- **Not built yet.** The AI answer with citations (v163) and tuning (v164), per the approved plan. Policy text is not sent anywhere in v162.

### 8.10 Check-in plan (`Checkin.gs`; ADR-075; schema 48; v161 plans only, no call is placed)
- **What it is.** A versioned timeline of check-in calls from the accepted offer to 90 days after joining. Each call (touchpoint) has an id (C1, C2 …), a title, *when* (an anchor date plus days: `Offer_Accepted_On`, `EDOJ` or `Actual_DOJ`), *what it asks* (up to 4 questions: text, type yesno/text/number/choice, the risk a worrying answer means, what it signals), *what it tells* (up to 6 approved facts), tries (1 to 3), an On switch and an Always keep switch. Sheet `Checkin_Plan`: one row per call per version, append-only (`Version_ID` V1, V2 …, `Status` Active/Superseded, `Effective_From`). A save appends a whole new version; a version starting the same day supersedes the earlier one for that day; older versions stay as history. V1 is seeded with a first draft (C1 welcome +2 days after acceptance, C2 resignation check +7, C3 mid-notice pulse EDOJ −14, C4 joining logistics EDOJ −3, C5 joining-day confirmation EDOJ −1, C6 day-1 welcome (off), C7/C8/C9 months 1, 2, 3 after the actual joining date).
- **Dates (`checkinSchedule_`, pure).** The version in force is the Active one with the latest `Effective_From` on or before today. A call whose anchor date is not known yet is *Waiting*. A day that falls on a Sunday moves to the Saturday before (counted from acceptance or EDOJ) or the Monday after (counted from the actual joining date). A call before joining that falls after the expected joining date, or on or before the day the offer was accepted, is *Skipped*. A day that has passed is *Skipped* (never back-filled). A call less than 2 days after the previous kept call is *Skipped* unless it is marked Always keep. The position's EDOJ is used, with the card's copy as a fallback.
- **Guards.** Questions and facts may use `{name}`, `{role}`, `{joining_date}`, `{days_to_joining}` only; any wording about pay or terms (salary, CTC, package, LPA, lakh, grade, hike, bonus, ₹ …) is refused when saving, because a check-in call never states or negotiates terms. Saving needs a reason of at least 10 characters and an effective date of today or later.
- **Who.** Reading needs `lead`; changing needs `checkin_plan_edit` (Head of HR, Admin). Admin tab *Check-in plan* (timeline, editor, preview for a sample candidate with a chosen notice period, version history). The pipeline card shows a *Check-in calls* table (dates and status) for live Prejoin, Joined and Onboarded cards (`apiCheckinFor`, read only).
- **Not built yet (planned v162/v163).** Placing calls (gate, runner, retries, a check-in agent), the schedule sheet, answers as a draft Followup that a person confirms, the to-do rules, the post-joining rollout. A call will never move a stage or set the risk by itself.

### 8.7 Voice screening call (`VoiceScreen.gs`; ADR-045a, 048, 049, 050; schemas 38–39; named users place calls, recruiters review)

**Current state (v159).** Where an older bullet below disagrees with a newer one (release A, B, C, batch calling), the newer one is right; the bullets on settings, the call connection and the agent variables were brought up to date on 8 Nov 2026.
- **Working:** placing a call (Sarvam outbound API), the question plan, results coming back through the webhook receiver (or fetched by attempt id), the call-plan desk, a follow-up call for questions still missing, the review table with suggested ratings, and a recruiter completing the screening from the result (`voice_review`).
- **Question plan** (`voicePlan_`, `apiVoicePlanDraft`, `voiceDeskDraft_`): the Admin opens a call-plan desk on the card: the standard facts first, then the position's role questions, location/notice/pay last; wording and which questions to ask are editable; a warning shows above 12 questions or 8 minutes. The plan is stored on the call (`Plan_JSON`).
- **Agent variables:** `candidate_name`, `role_applied`, `role_questions` (all numbered questions; the questions variable name is a setting), `call_mode` (`full` or `follow_up`), `question_criteria` (read after the call only). Outputs: `call_summary`, `call_disposition` (completed / not_interested / callback_requested / incomplete_screening / wrong_number), `screening_answers` (one Q-line per answer, English, digits), `screening_ratings` (Q1: Meets / Partly / Does not meet / Unclear with a reason; agent version 6 and later, `VOICE_RATINGS_FROM_`; list-only prompt from version 5, `VOICE_LISTONLY_FROM_`). A call with role questions and no questions variable set is refused.
- **Result and review:** `voiceAnswersFromVars_` and `voiceParseAnswers_` turn the agent's text into answers (Hindi digits and words, dictionary-style lines, aliases); `voiceCombined_` is the single definition of "answered", used by the card, the desk and the dialog so the counts agree. The review dialog is editable: the recruiter changes answers, accepts or edits the suggested rating, and may complete the screening; it saves through the normal screening save (`apiSaveScreening`), so scoring is unchanged. The agent only suggests; the recruiter decides.
- **Permissions:** `voice_agent` (Admin only): settings, API key, Do Not Disturb register, access list. `voice_call` (Admin, and named people, see *Who may call*): place and fetch calls. `voice_review` (recruiter for own positions; TA Lead, Head of HR and Admin for all): see, rate, edit, complete.
- **Review aids (release A):** `apiVoiceCallDetail` adds per question *What was said* (`voiceSaidFor_`: the candidate's turn that shares most words with the answer and the agent turn before it) and flags (`voiceRowFlags_`: Unclear, Could not read, Not answered, No rating; only what the call itself shows, never a judgement of the candidate), a call-level note for a call under a minute or without a transcript (`voiceCallFlags_`), the provider's recording link when its payload carries one (`voiceFindRecording_`, stored in `Voice_Calls.Recording_URL`) and a reported cost (`voiceFindCost_`, stored in `Cost`, `Cost_Unit`). The review dialog shows chips, *Check these first* filter, the recording player or "No recording came back". Field names for recording and cost are matched by key pattern and are confirmed only by a real payload.
- **Disposition to-dos (release A):** the latest completed call of an active card becomes one to-do for its recruiter by `call_disposition` (`voiceDispositionAction_`, `voiceTaskRows_`, task rules `voice_review`, `voice_notint`, `voice_callback`, `voice_incomplete`, `voice_wrongno`, `voice_optout`; all switchable in Admin → Task rules). Nothing is rejected or changed automatically: a person confirms. The review and incomplete to-dos disappear once the screening is completed; the others stay until marked done.
- **"Do not call me again" (v160):** when a result is recorded (`voiceIngestRun_`, and the manual fetch `apiVoiceFetchResult`), `voiceOptoutFromCall_` puts the candidate's number on the register at once (source *Candidate opted out*, note with the call id, added by `voice-agent`) if the agent's `call_disposition` is `do_not_call`, or if `voiceOptoutScan_` finds a do-not-call phrase in the **candidate's own lines** of the transcript (English, romanised Hindi, Devanagari Hindi; phrases anchored to "again, ever, never, anymore" so "do not call me now" does not match). Nothing about the card changes and nothing is messaged. The pipeline card shows a *Do not call* badge and the candidate profile and the card's voice section show a banner with the reason, date and who (`voiceDncMap_`, `apiPipeline` field `dnc`, `apiGetCandidate` field `_dnc`; the number itself is not sent to the page), the call buttons are disabled, and the Admin can undo it with a reason (`apiVoiceDndUnmark`, `apiVoiceDndUnmarkCandidate`). A `do_not_call` disposition also creates the to-do `voice_optout`. The register is now **always** checked before a real call: the setting `VOICE_DND_REQUIRED` no longer has any effect and is no longer on the page. The agent needs a `do_not_call` value added to its post-call analysis (a change in the provider workspace); until then only the transcript scan triggers it. A call placed before the result is read can still go out, and the scan can wrongly match, in which case the Admin undoes it.
- **Do Not Disturb register, access and requests (release B):** `Voice_DND` (Phone, Source Candidate opted out / HR added / Uploaded list, Note, Active, who/when added and removed with reason), `Voice_Access` (Email, Active, Daily_Limit, Reason, Granted_By/At) and `Voice_Requests` (`VRQ-`; App_ID, Requested_By, Reason, Status Pending / Approved / Declined / Placed, Decided_By/At, Decision_Note, Call_ID), all created by `voiceSchema_` (no schema bump). The register is the Do Not Disturb check (`voiceDndCheck_` reads it; `voiceDndProvider_` is the hook for the provider's own list and returns false until its API is documented), so calls are no longer blocked for lack of the provider list; the register holds full numbers (needed to match), the call log still keeps only the last four digits. Admin adds numbers (pasted list), removes one with a reason (row kept), and anyone who may call, and any lead, can *Do not call this number* from the card.
- **Who may call (`voice_call`):** the Admin always; named people the Admin ticks in Admin → Voice agent → *Who can place calls*, each with a daily limit (default 20, counted from `Voice_Calls`, failed and blocked calls not counted), a reason and an audit entry. The permission is computed in `currentUser_` from `Voice_Access` (cached 5 minutes) and is never granted by role. A caller works only on positions they may edit (leads: all). Previewing a call has no limit. Settings, API key, agent and webhook stay Admin only.
- **Request and approval:** a recruiter without access sees *Request a voice call* (with a reason) on the card when the position has final questions; one open request per card. A TA Lead, the Head of HR or the Admin approves or declines on the card (decline needs a reason); pending requests are also listed in the Admin tab. An approval lets the person who asked, or the approver, place **one** call for that card (the request becomes Placed with the call id).
- **Command center (release C):** Admin → Voice agent, top panel, last 7, 30 or 90 days (`apiVoiceStats`, pure `voiceStats_`). Calls placed (not counting those stopped by Do Not Disturb or cancelled), completed with answers, **success rate** (calls with answers ÷ calls placed), failed / no answer / busy, average length, cost, cost per call with answers, the share of the agent's suggested ratings that reviewers kept (`Voice_Calls.Suggest_Total`, `Suggest_Kept`, written by `apiVoiceReviewSave` through `voiceSuggestKept_`), by person, by position, by outcome, and a CSV. **Cost** is the provider's own figure when its payload carried one (`Voice_Calls.Cost`), else minutes × the optional setting *Cost per minute* (`VOICE_RATE_PER_MIN`), labelled as an estimate, else shown as not reported.
- **What the provider sends (checked against its webhook schema and real calls, Nov 2026):** `recording_url` is a top-level field, present only when the provider kept a recording (`voiceFindRecording_` reads it). **No cost, credit or price field exists** in the webhook, the attempts report or the interaction trace, so `Voice_Calls.Cost` stays empty and cost is **call minutes × the optional setting *Cost per minute*** (estimate, labelled as such). The post-call analysis on agent version 6 returned `screening_ratings` as an **empty object**, so no ratings are suggested until the agent's post-call prompt fills it (the parser ignores object values, so nothing breaks). The provider also has a workspace-wide Do Not Disturb list (look up, list, add, remove, +91 numbers) that its own campaigns honour; calls placed one by one from the CRM do not read it.
- **Provider Do Not Disturb list:** no web address for it is documented to the CRM, so the list is **copied into `Voice_DND`** (`voiceDndSyncRows_`, `apiVoiceDndImportProvider`, source *Sarvam list*) when someone reads it with the provider's tools and syncs it; numbers added to the CRM register are sent to the provider only on request. The check before every call is the register.
- **Batch calling (up to 30 candidates):** on a position's board, *Call a batch* (Admin or a person with `voice_call`, only for positions they may edit) lists the active cards at Sourced and Screened. *Check the ticked candidates* shows a verdict per card without calling anyone (the single-call checks, the Do Not Disturb register, the same number twice) with the minutes, an estimated cost when a rate is set, the calls left today and whether it is inside the calling hours. *Start the batch* puts the ready cards in `Voice_Queue` (`VBT-` batch, `VBQ-` rows; Waiting, Calling, Placed, Failed, Stopped; created by `voiceSchema_`, no schema bump) and creates a one-minute trigger (`voiceQueueJob`). Each run places up to *Batch calls per minute* (setting `VOICE_QUEUE_PER_MIN`, 1 to 6, default 2) one after another through the same code as a single call (`voiceStartFor_`, as the person who started the batch, so the daily limit and access rules apply to every call), only inside the *Calling hours* (`VOICE_CALL_HOURS`, default 09:00-19:00, Monday to Saturday, India time). A failed call is marked and the batch goes on; the rest of the batch stops when the person's daily limit is reached, when access is gone, or after three failed calls in a row. At most 30 candidates per batch and one open batch per person; the trigger removes itself when nothing is waiting. Admin → Voice agent → *Batches* shows progress per candidate and *Stop the waiting calls* (a call already placed carries on); leads see all batches, others their own. Results come back through the usual webhook and review.
- **Parked by the business (not built):** language switching (English for M1–M3 and Hindi otherwise, per-profile start language), a short question set for W/T levels, profile packs, accuracy feedback on the suggested ratings. Needs one more real call on agent version 6 to confirm post-call `screening_ratings` (the provider's simulated chats do not run the post-call step).

- **Settings** (Admin → **Voice agent**; permission `voice_agent`; Settings sheet keys `VOICE_*`): `VOICE_ENABLED` (allow calls), `VOICE_AGENT_ID`, `VOICE_AGENT_VERSION` (which agent version a call runs; 6 or later gives suggested ratings), `VOICE_CONNECTION_ID`, `VOICE_FROM_NUMBER`, `VOICE_ORG_ID`, `VOICE_WORKSPACE_ID`, `VOICE_OPENING_LINE`, `VOICE_ENTRY_STATE`, `VOICE_WEBHOOK_URL`, `VOICE_QUESTIONS_VAR` (name of the agent variable that receives the questions), `VOICE_MAX_Q` (warning above this many questions), `VOICE_DND_REQUIRED` (kept in the sheet, no effect since v160: the register check is always on), `VOICE_RATE_PER_MIN` (optional cost per minute, estimate), `VOICE_QUEUE_PER_MIN` (batch calls per minute), `VOICE_CALL_HOURS` (batch calling hours); API key (Script Property `VOICE_API_KEY`; the page shows only "set, ends …1234"; the key is never returned, logged or stored in Settings). Changes are audited by name, never by value.
- **On a pipeline card** (a person who may call, position has final questions, card active): **Preview the call** shows who would be called (last 4 digits), what the agent is told (first name, position, company, the questions with type and what is needed, knock-outs marked), the Do Not Disturb rule and what still blocks a call. **Place the call** runs the checks (settings, valid 10-digit mobile, active card, final questions, no call already in progress for this card in the last 30 minutes, Do Not Disturb), logs the call and calls the provider.
- **Call log** (`Voice_Calls`, visible in the app only to people who may review the card: id, card, candidate, last 4 digits only, status Starting / Started / Completed / Failed / Blocked (Do Not Disturb) / Cancelled, note, provider call id, questions version, who and when, transcript, answers, whether a draft was written). Transcripts and answers are written directly, never through the change log.
- **Result** (`apiVoiceApplyResult`): a completed call writes the answers into a **draft** screening (through the normal screening save, with a note to check every answer); never completes it, never overwrites a completed screening, and is not used if the questions changed after the call started.
- **The call is connected** (`voicePlaceCall_`): `POST https://apps.sarvam.ai/api/outbounds/v1/orgs/{org}/workspaces/{workspace}/outbounds` with header `X-API-Key`, body exactly as the provider's own example: `app_config` (agent id as `app_id`, `app_version`, `app_type: agent`, `connection_config` with the connection id and the calling number, `agent_variables`, optional `app_overrides` with the opening line and entry state), `user_config.user_phone_number` as `+91` + the 10 digits, and `webhook_config` (`url` and `metadata` `{call_id, lead_id}`, both our call id) when a webhook address is set. The agent version is a setting (`VOICE_AGENT_VERSION`); the known ids are the settings defaults (agent `Conversatio-85617fe5-386e`, its connection and calling number); the API key is entered by the Admin. A refusal or network error is recorded as Failed with the key scrubbed from the message. The provider's response carries `attempt_id`; the first of `attempt_id`, `id`, `outbound_id`, `call_id`, `uuid` (also inside `data`) is kept as the provider call id and, if none, the start of the response is kept as a note.
- **Agent variables sent:** `candidate_name` (first name), `role_applied`, the numbered questions in the variable named by `VOICE_QUESTIONS_VAR` (a call with role questions and no such variable is refused), `call_mode` and `question_criteria`. `gender`, `candidate_location` and `resume_highlights` (variables the agent defines) are **not** sent.
- **Historical note, no longer true:** (the two items that were "not written" in October, the Do Not Disturb check and results coming back, are both in place: §8.7 Do Not Disturb register and ADR-048): calling out needs the script permission `script.external_request` (in `appsscript.json`).

### 8.6 CV profile (`CvProfile.gs`; ADR-044; schema 35)

- **Where:** candidate card → **CV profile** (existing candidates with a CV: *Build the profile from the saved CV*; new candidates and the bulk upload store it when the candidate is saved). Candidates page → **Export profiles** (CSV: name, current role, experience, location, skills, current employer, education, certifications, pipeline status, reading confidence, risks, reviewed).
- **Facts read** (pure patterns, in `cvExtractProfile_`): employment entries from the Experience section with employer, role, start and end month (or "Present"), duration and up to four responsibilities; education entries (level, discipline, institute, year, score); certifications (the Certifications section plus well-known certificates named anywhere); languages (known names only); LinkedIn, GitHub and portfolio links; achievements (Achievements/Awards section); skills in five groups (Technical, Functional, Leadership, Communication, Soft skills) and industry exposure, **each with the CV line that shows it**; work authorisation only if the CV mentions it. Date formats: "Apr 2019", "Apr'19", "04/2019", "01/04/2019", "2019" (year only, marked approximate), "Present / Till date / Current / since Apr 2019". Layouts handled: *Role | Company | dates* on one line, company-role-dates on separate lines, labelled blocks (Organisation / Designation / Duration), *Role at Company from … to …* sentences. OCR text with repeated passes is read once.
- **Checks** (`cvDerive_`, recalculated on every read): counted experience (union of the dated periods) against the stated years (flagged if they differ by more than 2 years); gaps of `CV_GAP_MONTHS` (setting, default 3) or more between jobs and since the last job; short stays (3 or more completed jobs under 18 months in the last 5 years; or an average tenure under 18 months); overlaps of more than 3 months between employers; jobs with year-only dates (gaps around them are not reported); OCR and "check" notes; a list of what is **Not Found**; a reading-confidence score (High / Medium / Low). These are prompts to ask the candidate, not findings of fact.
- **Summary:** built from the facts only (role, employer, experience, career, highest qualification, skills, industry, certifications, achievements, languages), up to 200 words, ending with a note that it is not an assessment of suitability.
- **Review:** *Review and correct* edits jobs, education, certifications, achievements, languages and links; saving marks the profile **reviewed** (who, when). A reviewed profile is replaced by a fresh reading only when the recruiter confirms. Every build and review is written to the change log.
- **Limits:** English text only (OCR is English); table-style and two-column CVs may need correcting; skills are matched to word lists, and proficiency is not judged.
- **Not read, not stored:** date of birth, age, gender, marital status, religion, nationality, photograph.

### 8.5 Free CV parser (`CvParse.gs` + browser; ADR-018)

- **Where:** Candidates → Add candidate → **Fill from a CV** (one CV), and **Upload CVs** (bulk queue for quick review).
- **Text extraction in the browser:** PDF via pdf.js (lines rebuilt by position; email/phone links behind icons captured); Word .docx via JSZip (body **plus every header/footer**, text boxes, hyperlinks); images and scanned PDFs via **Tesseract.js OCR**, **two passes** (upscaled to ≈2,600 px with grayscale/contrast, plus native size; scanned PDF pages rendered at high resolution ×1.6). **No data leaves Google/the browser; no AI service; no cost.**
- **Parsing on the server** (`parseCvText_`): Name (`pickName_`: 2–4-word spans, title-word exclusion, scoring by email local part and "My name is"), Mobile (OCR digit fixes O→0, l/I/|→1, S→5, B→8 on number-like runs; landlines not mistaken for mobiles), Email ("name @ gmail . com", "[at]/[dot]", run-on addresses), Education (ordered levels + discipline from the same line), Total experience (incl. value on the line after the label), Current designation (incl. the title printed under the name), Current company, Location (known city list, "City New Delhi"), Current/Expected CTC, Notice days, Key skills (skill dictionary), Function area. Each field returns **found** or **check**.
- **Only empty form fields are filled**; the message says how many already had a value. The recruiter reviews before saving. The **duplicate check** runs immediately (active + archive).
- **Pilot measurement:** parsed vs saved values are logged per candidate (`CV_Parse_Log`); Admin → Tools → **CV parser accuracy** shows per field how often the value was kept, corrected or missed. Target: 30–50 real CVs before deciding whether any AI option is needed. Benchmark at v42: 43/43 fields correct on 8 test CVs in the browser; 52/52 on the sample suite.
- **"Show the text that was read"** helps diagnose misses (missing text = OCR/format issue; present text = parser pattern gap).

### 8.8 Fast-track hiring route (`FastTrack.gs`; ADR-047; schema 40)
- **Who:** positions at fast-track levels (default W1–W5 and T levels; Admin → Hiring routes) or set by hand on the position form (Head of HR / TA Lead). Everything else is the standard route.
- **Steps:** CV received → Sent to department → Department confirmed (written) → Hiring confirmed → Joined → Onboarded. The other stages are skipped, not removed (history note lists them), so reports and KPIs are unchanged. KPI: a Suitable department decision counts as shortlisted, interview and selected.
- **Gates:** the department's decision, name and date are recorded at Confirmed; the hiring cannot be confirmed (Offer) without the department's written confirmation file; Onboarded needs the W document pack (Aadhaar, PAN, family details, spouse and children Aadhaar for ESIC, photographs, basic education, identity proof, birth proof) verified, or an approved exception. Offer letter is optional; the appointment letter date and file are recorded at Joined.
- **Onboarding role** (`onboard` permission): may confirm the hiring, record the joining and complete onboarding of any fast-track position, and nothing else. Create users with role "Onboarding".
- **To-dos:** JD, questions, CV sharing, interview and offer-acceptance to-dos are not raised for fast-track positions.
- Later phases: referral slip / department form PDF, walk-in "Hire now", Onboarding to-dos, fast-track time-to-hire reports.

## 9. Candidate pipeline

### 9.0 Finding a position or a candidate on the Pipeline page (v114)
- Above the board: a **Search** box, filters **Recruiter** (leads only; a recruiter sees only their own positions), **Division**, **Department** (limited to the chosen division; choosing a department also sets its division), **Status** (Open and offered by default, All, Open, Offered, Closed, Replaced, On hold / not needed / no vacancy) and **Grade band** (M / W / Trainees), a count ("23 of 241"), **Clear filters**, and **Previous / Next** buttons that step through the filtered positions. The position that is open always stays in the list. The filters (not the search text) are remembered in the browser. Division comes from the department list (`M_Departments`).
- The search words (all must match) are looked for in MRF number, position, designation, department, division, recruiter, grade, Line id and status. From 2 characters the box also lists up to 15 **candidates** whose name, candidate id or mobile digits (4 or more) match (`apiPipelineFind`): name, id, last 4 digits of the mobile, MRF, position, department, recruiter, stage and status; one click opens that position with the candidate's card open. A lead searches every position, anyone else only the positions where they are the recruiter.

### 9.1 Model (ADR-015)

One **candidate** (person) → one **application card per position** (`Applications`) → every move appended to **Stage_History**. The card is the only place a candidate's progress, offer and joining live; the position's offer/joining fields are derived from its live card; the daily scorecard, KPIs and to-dos read from the same moves.

### 9.2 Stages (the user's 12-step process, 23 Sep)

| # | Process step | Stage key | Stage name | Required when moving in |
|---|---|---|---|---|
| 1–4 | MRF, JD, screening questions, job post | — | *Position readiness strip* on the board (JD, questions, job post shown orange until done). Since v51 each step can be opened by anyone who can see the board, including read-only (closed / on-hold) boards: **View MRF** (signed MRF form in the in-app preview; the step shows approval status, approval date and *form attached* / *no signed form*), **View JD** (attached JD file in the preview, or the typed JD text in a dialog), **View questions** (read-only list with the department confirmation date; *Edit questions* for users who can edit the position). Step subtitles wrap instead of being cut off. | — |
| 5 | CV received | `Sourced` | CV received | — (card created) |
| 5 | Screening by recruiter | `Screened` | Screened by recruiter | Answers to the position's screening questions |
| 6 | Share with department | `Shared` | Shared with department | — (starts the 24 h HOD-feedback clock) |
| 7 | Post-confirmation | `Confirmed` | Dept confirmed for interview | The department's **decision** (Suitable / Not suitable / Hold), **who in the department** confirmed and the **date** (v145, as on the fast-track route): saved on the card (`Dept_Confirm_By`, `Dept_Confirm_On`); the result is the history outcome. *Not suitable* → card Rejected; *Hold* → card On hold. Cards confirmed before v145 keep only the history note. |
| 7 | Technical interview | `Technical` | Technical interview | Interview date and result (panel optional). Result *Reject…* → card Rejected; *Hold…* → card On hold |
| 8 | HR interview (**optional**, v135) | `HR` | HR interview | Same as Technical, but held only when needed. The recruiter discusses with the candidate while the documents are verified, so a card at Technical normally goes straight to Documents verified; an HR interview is recorded with the smaller "Record an HR interview (optional)" button. A card that skips it is shown "not held" on the stage track and is not counted at HR in the funnel |
| 9 | Document verification | `Docs` | Documents verified | Joining checklist sections A–H each *Verified* or *NA*, **or** an approved exception recorded (Policy 9.3; outcome logged "Conditional: …") |
| 10 | Offer | `Offer` | Offer released | Offer letter date (CTC and expected joining optional). Writes Offer_Sent = Yes, Offer_Date, EDOJ, Candidate_ID to the position → status **Offered** |
| 11 | Joining status check / fail-safe | `Prejoin` | Pre-joining follow-up | Offer acceptance date; risk set to Green |
| 12 | Joining | `Joined` | Joined | Actual joining date. Writes Actual_DOJ (and Offer_Sent = Yes) to the position → status **Closed**; candidate DOJ set |
| 12 | Onboarding | `Onboarded` | Onboarded | Induction date **and** buddy assigned (Policy 14.3); HRMS and 1/2/3-month check-ins recorded |

Joining document sections (Policy Appendix B): A Core joining pack · B Identity, age and address proof · C Education and technical qualification · D Employment history and compensation proof · E Payroll, tax, PF and ESI · F Medical, safety and verification · G Company declarations and acknowledgements · H Role-specific and operational documents.

### 9.3 Movement controls (`apiMoveStage`)

- Only the position's recruiter or a `lead` user can change its pipeline. The position must not be Replaced, closed without a hire, or on hold.
- The card must be **Active**.
- **Forward** moves may go to any later stage. **Moving back** (or re-recording the same stage) requires `lead`; a backward move clears all Daily-review snapshots and cancels, in the scorecard, the forward moves it undid (§10.3).
- **One live offer per position:** no card may enter Offer or later while another card on the position holds Offer, Pre-joining, Joined or Onboarded (`liveOfferHolder_`). Backups can advance up to Documents.
- Detail saves without moving (`apiSaveAppDetails`): screening answers, document checklist, onboarding details.

### 9.4 Card statuses (`apiSetAppStatus`)

Active · Rejected · On hold · Withdrawn · Removed (switch-over/"linked in error" only). Any status other than Active needs a reason. Reactivating needs an open position and, at Offer or later, no other live offer holder; archived candidates are restored automatically.

### 9.5 Pre-joining fail-safe (`apiAddFollowup`)

Check-ins record date, mode, response, **risk (Green / Amber / Red)** and the next check-in date. Alerts: HOD feedback overdue (card at *Shared* > 24 h; fast-track cards are included and read "Department's written confirmation (fast-track)" with a Fast-track tag, since that paper is what the fast-track route waits for), joiners at risk (Amber/Red), follow-ups due today (and Pre-joining cards with no next date). These show on the Overview, in the weekly email and as to-dos.

### 9.6 Backout and replacement MRF — Policy 9.5 (ADR-015)

Withdrawing a card at **Offer or Pre-joining** is a **backout**:
1. Backout date required; not in the future; not before that candidate's offer date. The backout stays on record under the candidate's name.
2. The original position closes as **Replaced** (Replaced_By, Replaced_On = backout date, Backout_Date, Candidate_ID).
3. A **replacement MRF** is created: MRF number `J00039` → `J00039-R1` → `J00039-R2` …; copies requirement fields (position, grade, department, recruiter, JD, questions, panel, budget, approval), `Parent_Line_ID` = original, Vacancy_Reason = Replacement, Approval = Approved, and **`TAT_Start_From` = the original's start**, so TAT continues across any number of backouts.
4. Other Active/On-hold cards (backups) move to the replacement with a history note; their scheduled interviews and candidate links move too.
5. A to-do "Replacement MRF: move the next candidate forward" is raised.

**Reinstating a candidate who backed out (v107; `apiReinstateBackout`; Head of HR and Admin, permission `withdraw_offer`; ADR-051).** When a candidate who backed out confirms they will join, the backout is reversed on the **same MRF** (button "Candidate will join after all" on the replaced position's board). It needs a reason (who confirmed, when, how). A **new expected joining date** replaces the one on the position and the card (not before the offer date, not in the past); if none is given the date on record is kept, and a new one is required when that date has passed. It is refused while the replacement MRF has a live offer holder or a joining, was itself replaced, or the candidate meanwhile holds an offer on another position. Then, under one lock: the live cards on the replacement move back to the original MRF with their interviews; the replacement is closed as "Created in error" (a lead can restore it); the original position stops being Replaced and is Offered again with this candidate and the new date (Backout_Date cleared, so the KPI no longer counts the backout; the offer still counts); the card is Active again at its stage with Risk Amber and a check-in due in two days; BGV cases are re-checked. The history keeps both "Backout" and "Backout reversed". TAT keeps counting from the original start. A retry after an interruption finishes the remaining steps.

Effects: the vacancy is counted once (Replaced excluded from open counts; the closure counts when the replacement closes); backout rate counts named backout events. When the vacancy passes from one recruiter to another before it is filled, each holder is judged for their own stretch (v183): the first from the vacancy start, later ones from the day it was assigned to them, each up to the handover. **Offer withdrawn by the company** (via Close without hiring) is *not* a backout.

**Reopening the same MRF after a backout (v191, ADR-082; off until `BACKOUT_REOPEN_FROM` is filled in).** From the date in the setting `BACKOUT_REOPEN_FROM` a backout dated on or after it does **not** raise a replacement MRF: `reopenAfterBackout_` reopens the same position under the same lock. The card is Withdrawn with its backout date and reason (the record of the backout, read by `backoutEvents_`); the line keeps its `Line_ID`, MRF number, JD and questions, panel, documents, approval, exemptions, recruiter history and `TAT_Start_From` / `Assigned_On`, so the TAT clock keeps running. Cleared on the line: `Offer_Sent` (No), `Offer_Date`, `EDOJ`, `Candidate_ID`, `Backout_Date`, the notice and BGV fields of the candidate who backed out (the fields a replacement does not copy); the status derives back to **Open** and the stored TAT is recomputed. `Backout_Count` and `Last_Backout_On` are set, and a Remarks note records the backout and what was cleared (offer date, expected joining, notice). Other live cards stay on the line. A position that was itself a replacement is reopened the same way (no `-R2`). With the setting empty, or for a backout dated before it, everything works as before (the replacement path); existing replacement chains are never converted.
- **Effects.** The TAT keeps running without the candidate's notice extension (the same as a replacement MRF today), so a position that was within its extended TAT while offered can show Overdue after the backout. BGV: `bgvEnsureCases_` cancels the cases of a candidate whose card is Withdrawn and who no longer holds the offer (the line no longer carries a `Backout_Date`), then opens cases for the next holder. To-do: *Backout: move the next candidate forward* (`backout_reopen`, due at once, critical after 72 h, keyed to the line and the backout date). Status as of a past day: the days between the offer and the backout read Offered (`reopenedOfferIv_`). Daily review, dashboard, weekly e-mail, KPI backout rate and the reassigned-positions report count the backout from the card (v190). The Pipeline shows a note with every backout of the MRF and, for the Head of HR and Admin, **Candidate will join after all**.
- **Reinstating** a candidate on a reopened position uses the same button and `apiReinstateBackout`: the card becomes Active again, the line gets its offer date and the candidate back, `Backout_Count` goes down by one and `Last_Backout_On` becomes the latest remaining backout; it is refused while another card holds the offer. The notice period was cleared at the backout: re-enter it from the Remarks note if it applies.
- **Data check** *Backout count differs from the backouts on the cards* (Admin → Data checks).

### 9.7 Switch-over check (`Reconcile.gs`, ADR-015)

Before the switch-over date, Open/Offered positions whose typed details disagree with the pipeline are listed (banner count on Positions; recruiter filter; progress counts). Issues and fixes:

| Issue code | Meaning | Fix action |
|---|---|---|
| `orphan` | Card whose candidate record was deleted | **Remove card** (history kept) |
| `offer_unlinked` | Position marked Offered but no card holds the offer | **Who holds the offer?** — pick or create (name, optional 10-digit mobile) the holder at Offer or Pre-joining with offer/acceptance/expected dates; optionally record an **earlier backout** first (creates the replacement; the holder goes on the replacement) |
| `legacy_backout` | Backout recorded the old way (position reopened) | **Convert** to a Policy 9.5 backout, or **keep as is** with a note |
| `joined_open` | Card at Joined/Onboarded but no joining date on the position | **Record joining** (closes the position) |
| `maybe_closed` | Remarks suggest closed/held | Use **Close without hiring** |

**Correcting a joining date** (`apiCorrectJoiningDate`, `correct_data`: Head of HR and admin). A recruiter's wrong date on a candidate who is Joined or Onboarded is fixed in the candidate drawer → Other actions → *Joining date wrong?* with the new date and a reason (10+ characters). The new date may not be in the future or before the offer was accepted. The same date is written to `Candidates.DOJ`, `Applications.Actual_DOJ` and `MRF.Actual_DOJ`, the position's stored TAT is recomputed, and a Stage_History row "Date corrected" keeps the old and new date and the reason; field changes are in the Audit_Log. The stage does not change and the position stays Closed. Moving to another month shows a notice (monthly joined counts and KPIs change). The drawer now shows "Joined on <date>" for joined candidates.

**Keep as is** (`apiReconcileReviewed`) needs a note and removes the position from the list. **Correct a wrong link** (`apiUnlinkApp`, `lead`): removes a card linked by mistake without recording a backout ("Linked in error"; counts for nothing in the scorecard) and returns the position to the check. As of 26 Sep the check showed *"Nothing to fix"* after the team's clean-up (a few items remain to confirm, §15).

### 9.8 Several recruiters on one position (`PosRec.gs`, `Auth.gs`; ADR-077; schema 50; v163)
- **Who is on a position.** `MRF.Recruiter` stays the position's **lead recruiter** (all TAT, KPI, task and dashboard credit still follows it in v163). Sheet `Position_Recruiters` holds a row for the lead (`Role` Lead) and for every **tagged** recruiter (`Role` Tagged), each with `Assigned_On`, `Ended_On` and `Status` Active/Ended; nothing is deleted. The Lead row follows `MRF.Recruiter` (`posRecSetLead_`, called from `apiSavePosition` and the deactivation handover); a lead change also refreshes the recruiter name on the position's active cards (this fixes the old drift of `Applications.Recruiter` after a reassignment). A user who is deactivated is taken off every tag. Up to 8 tagged recruiters; only active recruiters (`M_Recruiters`) can be tagged.
- **Who may tag.** TA Lead, Head of HR and Admin (`isLead_`), in the position drawer, section *Recruiters on this position* (`apiPosRecSet`, `apiPosRecList`, read-only list for everyone).
- **The ticket.** Each card records the recruiter who **added the candidate** in `Applications.Owner_Recruiter` (set in `ensureApp_` to the signed-in user's recruiter name; existing cards were filled from the candidate's *Sourced by*, else the position's recruiter at the time). It is never changed by reassignments or line moves. The pipeline ticket shows *name + initials*, the drawer history shows "moved by X for Y" (`Stage_History.Actor_Name`, `Acted_For`).
- **Rights (`onPosition_`, `canActCard_`, `requireOnPosition_`, `requireCardAct_`).** *On the position* = a lead, the lead recruiter, or a tagged recruiter. Anyone on the position can **add candidates, record follow-ups, record the screening and interview details, and move a card forward** (`apiMoveStage`, `apiAddToPipeline`, `apiSaveCandidate` attach, `apiAddFollowup`, `apiSaveScreening`, `apiScreeningShared`, interview calls). **Reject, hold, withdraw, backout and reactivate** (`apiSetAppStatus`, and a Technical/HR result that rejects or holds) need the card's recruiter (while still tagged), the lead recruiter or a lead. Moving back, position edits, JD, screening questions, job posts, close and resume stay with the lead recruiter and leads. A recruiter taken off the position loses access, including to cards they added. The page uses the server's answer (`line.access`, `app.can`) instead of its own name comparison.
- **Seeing it.** Pipeline page, search and alerts include positions where the user is tagged; the Positions list filter by a recruiter also matches tagged recruiters.
- **Split credit (v164; Setting `SPLIT_CREDIT_FROM`, a date, empty by default).** *Empty means every figure is credited exactly as before (the lead recruiter only).* From the date, a position that has a recruiter **tagged on or after it** is *split* (`lineSplit_`); a position with no such tag is never affected, and neither is any month before the date. On a split position:
  - **Card events** (CVs shared, screened, interviews, offers, joined, backouts, the Daily review's moves, the dashboard funnel counts) are credited to the card's recruiter (`cardCredit_`: `Owner_Recruiter` when that person is on the position, else the lead; a name that is not on the position, or blank, goes to the lead). `pipelineEvents_`, `pipelineMoves_`.
  - **Position measures** (Timely closure, M- and W-level fulfilment, offer backout, with the number of positions worked on) are also credited to **each active tagged recruiter** (`posTaggedCredits_`), counted from **their own `Assigned_On`**, and appear in their own KPI cells (items marked *tagged*). **The team row is built before those cells are added, so a position counts once in the team** and the lead's cells are exactly as before. The reconciliation for a named recruiter includes their tagged positions; the team total reconciles to the lead-only team. The offer-backout numerator is position-level (every credited person).
  - **Dashboard:** open, offered, overdue and joined-30-days per recruiter include each tagged recruiter; the overall totals count a position once. Overdue uses the position clock, as the dashboard does today.
  - **Daily funnel:** on a split position a day's typed entry is one per credited recruiter (`apiSaveFunnel`; a lead may enter for someone with `Recruiter`); the duplicate check keys on line, day and recruiter for those rows only.
  - **Tasks:** the card-level to-dos (interviews, offers, follow-ups, joining, onboarding, voice results, HOD feedback grouping) go to the card's recruiter, and the stored recruiter of an existing task follows it. Position-level to-dos stay with the lead recruiter.
  - **Caches:** a write to `Position_Recruiters` or to the setting rebuilds the scorecard, the dashboard and the day snapshots.
- **Not changed in v164 (planned v165).** Position-level to-dos per tagged recruiter and their de-duplicated team counts, a per-person TAT-overdue to-do, BGV, observation, audit and psychometric credit, Departments visibility, closures in the Daily review, per-card backout credit, and a tag-interval history (an ended tag stops earning credit for months after it ended).

## 10. Daily work

### 10.1 Daily entries (`Daily_Funnel`) — retired for recruiters in v266

**Since v266 recruiters have no Daily log page.** They log in **My day**; the menu item is gone, and an old link or bookmark lands on My day. **Leads** (TA Lead, Head of HR, Admin) keep the page, now called **Daily entries**, reached by the button of that name in Daily review (look back, correct an entry, log on a recruiter's behalf, remove duplicates). The position drawer's "Daily entries of this position" button shows for leads only. Reason: from the funnel start date every count comes from the Pipeline, so the only things still typed are the department feedback and remarks (ADR-094). The rest of this section describes the grid and entries, which are unchanged.

**Pipeline-derived feedback and remarks (v267, `pipelineDeptFeedback_`).** For days from the switch-over, per position, day and recruiter: **Yes** = a card was confirmed by the department that day; **No** = a card was rejected while waiting at Shared that day; **Pending** = shared CVs still waiting at the end of the day (strongest wins: Yes, No, Pending; a hold or withdrawal only ends the wait; a backward move undoes the later facts). Remarks = the notes on that day's card moves and status changes, each with the candidate's name. The grid pre-fills the Feedback box ("From the Pipeline") and shows the remarks under the Remarks box; the recruiter can change either, and an untouched Pipeline value is not saved as typed. The History list shows them as "Dept feedback (Pipeline)" lines. The Daily review uses the derived feedback only when none was typed, and adds the notes to the position's remarks. Stored entries, `apiSaveFunnel`, counts and KPIs are unchanged. The "Write your day note" task still needs the day note: a derived row is not a note.

- Per position per day: CVs sourced, CVs reviewed, HR 1st round, shared with dept, shortlisted by dept, interviews done, selected (whole numbers ≥ 0), HOD feedback, remarks. At least one count or a remark. Date not in the future.
- **From the switch-over date the Daily review, the Overview funnel and the Daily log list show the Pipeline's own stages as their columns (CV received, Screened, Shared with dept, Dept confirmed, Technical interview, HR interview, Documents verified, Offer released, Pre-joining, Joined, Onboarded), counted from candidate moves (ADR-015, ADR-016a).** CV received is the typed CVs sourced until the funnel start date (`PIPELINE_FUNNEL_V2`, default 1 Nov 2026, never before the switch-over) and is counted from the pipeline after it, so from then the Daily log carries only remarks and the department feedback (at least one of them is required). Typed CVs reviewed has no Pipeline stage and is no longer a funnel column (the number stays in the sheet). Days before the switch-over keep the typed columns, shown in their own table ("Before 5 Oct, typed"). Setting the funnel start date to a far-future date makes CV received typed again; nothing is deleted or rewritten.
- **One entry per position and day (v112):** saving an entry for a position and day that already has one updates that entry with the numbers sent (it never adds a second). A recruiter cannot change an entry that someone else logged (the message names who); a lead can. Admin → Data checks lists entries logged twice for one position and day, and a lead can remove the identical copies (counts zeroed, marked "[duplicate removed …]", audited; nothing is deleted); copies with different numbers are left for a person to decide.
- **Edit window (v21):** recruiters can edit only entries **they** logged, **on the day they saved them**; locked from midnight. `lead` users can always correct.
- **Log activity is a day grid:** a Recruiter picker (My positions by default, each colleague, Not assigned, All recruiters) and a Date at the top, then one row per active position with CVs sourced, CVs reviewed, Feedback from dept and Remarks; **Save** per row or **Save all changes**. An entry counts for the position's recruiter even when a lead types it (`Created_By` records who typed it).
- A "Today's tasks" strip shows the recruiter's open/critical counts and next 3 tasks.
- **One place to log (v120):** the position side panel has no Daily log tab any more (Details and Candidates only). Its button "Daily log of this position" opens the Daily log page filtered to that position (from its receipt date, at most 180 days back, to today). The page's History has a **Position** filter: with a position chosen it shows the six totals and every recruiter's entries for it (`apiListFunnel` with `lineId`); "All positions" returns to the recruiter view. **My day** uses the same day grid (fixed to the signed-in recruiter and the day being viewed) instead of the old single-entry form; the edit drawer (`dailyFormHtml`) remains the one form for changing an earlier entry.

### 10.2 My day and day notes (`Daily_Summary`)

My day (every user) shows today's activity tiles, the day grid where a recruiter logs the feedback and remarks (v266: the only place, §10.1), the to-do list (top 7, critical first, "show all"), the day note and task checklist, and what the app recorded ("Picked up from the app"). Notes can be written for **today and yesterday** only (leads: any past day; never future).

### 10.3 Daily review (leads; `DayReview.gs`)

Per recruiter for a chosen date: funnel counts (typed and, from the switch-over, **derived from moves with the named candidates behind each number**), offers, joinings, candidates added, app changes made, day note, task activity (done / chased / snoozed) and **Missed** tasks, plus positions closed without a hire.

Scorecard derivation (`pipelineEvents_` / `pipelineCredits_`, from `PIPELINE_CUTOVER`): **each column is a Pipeline stage; a card passing a stage credits it, every stage a card passes is credited, and each stage counts once per card** (on the day it was first passed). A card that jumps from Sourced to Technical therefore also counts at Screened, Shared and Dept confirmed. Technical and HR interview are separate columns. On a fast-track position only the fast-track stages count (Sourced, Shared, Confirmed, Offer, Joined, Onboarded). Backouts are counted separately. Credits go to the **position's recruiter** (the same rule in the moves list). Excluded: records made by the migration, outcomes Reconciled / Moved / Unlinked / Removed, the card created only at the switch-over check, and cards removed as *linked in error* (or at the switch-over clean-up). A backward move by a lead never counts and **cancels the credits for the stages it went back past**, even on earlier days (v35); advancing again credits them again. History is read from the switch-over date so "once per card" holds for a single day's view. Interview results and the joining date on the candidate form of a candidate linked to a position are locked for recruiters after the switch-over; a lead can correct them. "Not suitable" on the find-candidates list creates the card and rejects it in one step, so a CV that was looked at and discarded still counts as CV received. The Overview funnel counts from the switch-over only.

### 10.3a Position funnel (Positions → open a position → **Funnel** tab, v129)
Per position: **CVs received** (the Daily-log CVs sourced typed before the funnel start date plus the cards created from it, shown with that split), **candidates in the pipeline**, still active, and not progressing (rejected / on hold / withdrawn). A bar per stage of the position's route (standard, or fast-track stages only) shows how many candidates reached that stage or went beyond it, with how many are at it now. Below it each candidate is listed with the stage reached (the stage a card holds, which a rejected, held or withdrawn card keeps), status and reason, date in stage, date added, and the Tech and HR results; a row opens the candidate. Read-only; `apiPositionFunnel`, tested by E2E E5f. When more candidates are on the pipeline than CVs were logged, a note says so.

### 10.4 To-do engine (`Tasks.gs`, ADR-012)

**Principles:** tasks are **never typed**; each rule reads the pipeline/positions and creates a task for the **owning recruiter** when a policy deadline is near or past; tasks **close themselves** when the data shows the step done; the app **never sends messages** — each task carries a ready message and **Teams / Outlook deep links** the recruiter opens and sends from their own account (plus **Copy message** for WhatsApp/phone). Levels: Critical, Due, Info. Same-position tasks group on one line; one "Chase HOD feedback" task per HOD lists all waiting CVs.

**Buttons:** *I've chased* (records a chase; the task returns at the next reminder point), *Snooze* (reason required, time-limited; snoozed critical items still show in Daily review), *Done* (only for tasks the app cannot detect finishing).

**Rules** (defaults; hours from the event that starts the clock; Admin → Task rules lets leads change due/critical hours (0–720; critical ≥ due) and switch rules on/off, stored in `TASK_RULES_JSON`):

| Rule | Title | Due h | Critical h | Counts as missed | Policy |
|---|---|---|---|---|---|
| share_jd (v52) | Share the proposed JD with the department | 0 | 24 | ✓ | 8.2: JD reviewed with the department before sourcing; open positions started in the last 30 days |
| dept_reply (v52) | Chase the department: JD / questions reply | 24 | 48 | ✓ | Department validates within 24 h (the *reply time*; change it in Admin → To-do rules) |
| revise_doc (v52) | Revise with the department’s changes | 0 | 24 | ✓ | Changes requested: share the revised version |
| share_questions (v52) | Share (or re-confirm) screening questions | 0 | 24 | ✓ | Questions from the final JD, validated before posting |
| bgv_consent | Get the candidate's consent for BGV | 24 | — | | BGV tracker: nothing is checked without consent (not for carried-over cases) |
| bgv_chase | Chase the vendor: BGV update | 72 | 168 | | BGV tracker: chaser after 3 days without an update; critical past the vendor limit (7 days) |
| bgv_result | Previous-employer BGV report is needed before joining | 0 | 24 | ✓ | BGV tracker: report 2 days before joining (1 day when the offer is close to joining); due the day before |
| bgv_review | Review the BGV report and close the case | 0 | 48 | ✓ | BGV tracker: review and close within 2 days of the report |
| bgv_join (v55) | Start current-employer BGV | 0 | 48 | ✓ | Current-employer BGV within 2 days of joining; Manager+ or BGV required = Yes (never No); joinings in the last 30 days; closes when “Current employer BGV started on” is filled; missed judged by that date |
| share_cvs | Share CVs with the department | 48 | 72 | ✓ | App. A step 2: CVs within 72 h of MRF approval |
| hod_feedback | Chase HOD feedback | 24 | 48 | ✓ | App. A step 3: feedback within 24 h |
| schedule_interview | Schedule the interview | 0 | 72 | ✓ | App. A step 4: within 72 h of shortlisting |
| confirm_attendance | Confirm interview attendance | 0 | — | | Day before the interview |
| reschedule | Reschedule the interview | 0 | 0 | ✓ | Panel member unavailable |
| record_result | Record the interview result | 0 | 48 | ✓ | App. A step 6: decision within 48 h |
| psychometric | Psychometric (Mettl) test | 0 | — | ✓ | 8.7.1: Manager and above, before documents are verified (the HR interview is optional, v135) |
| release_offer | Release the offer | 24 | 72 | ✓ | App. A step 7: offer within 72 h of finalisation |
| bgv | Start background verification | 0 | 72 | ✓ | 9.1.1: BGV within 3 days of the offer (Manager+) |
| offer_acceptance | Chase offer acceptance | 72 | — | | 9.1.2: acceptance within 3 days |
| followup | Joining follow-up | 0 | — | ✓ | Check-in due; Red risk is critical |
| joining | Record the joining | 0 | 24 | ✓ | Joining day |
| onboarding | Complete onboarding (induction and buddy) | 0 | 48 | ✓ | 14.3: buddy on the day of joining |
| checkin | New-joiner check-in | 0 | — | | 14.5: 1st, 2nd, 3rd month for M levels |
| replacement_next | Replacement MRF: move the next candidate forward | 0 | 72 | ✓ | 9.5 |
| filled_cleanup | Position filled: close the remaining candidates | 0 | — | | Reject, hold or move candidates left on a filled position |
| inform_closed | Inform candidates and panel: position closed | 0 | — | | 18: keep candidates informed |
| switchover | Switch-over check: positions to fix | 0 | — | | Before the switch-over date |
| tat_overdue | Positions past TAT | 0 | — | | Recruiter clock |
| day_note | Write your day note | 0 | — | | After 5 pm when nothing is logged today |

**Missed** (Daily review): tasks that became critical before the day ended and were still open at its end, with lateness and chase count. **Recorded dates win (v34):** a step done on time but typed later (e.g. BGV initiated date) never counts as missed; a late one counts only for the days it was actually late. "Not chased" shows only on chaseable tasks.

**Who a to-do belongs to (v265, `taskOwner_`):** the card's credited recruiter, but only while that person is on the position now (its lead or an active tag); otherwise the position's current lead. Credit still counts ended tags, but a person who left cannot open or close the card, so the task must not sit with them. KPI credit is unchanged.

**Where tasks appear:** My day (own), Daily entries strip (own), position panel and Pipeline (that position), Daily review (per recruiter, leads), Overview (counts: own, or team for leads). State is kept in **Tasks** / **Task_Actions**; reconciled every 30 minutes.

**HOD contacts** address the pre-written messages. From v245 they are the HOD name and e-mail of the organogram department (Admin → Org structure → Divisions and departments; `Org_Departments.HOD_Name/HOD_Email`; Head of HR and Admin; e-mail validated). The separate Admin → HOD contacts tab was removed.

**The (i) on a to-do (v115).** Each to-do, and each item in the Missed list of the Daily review / My day summary, has a small (i). Hover, keyboard focus or a tap shows the latest 5 actions on it, newest first: chased, snoozed or done, with who, when and the note (`taskNotes_`, from `Task_Actions`, last 60 days; on a Missed item only what had been entered before the end of the reviewed day). With none it says "No comments entered yet." "I've chased" and "Done" now open an optional one-line note (200 characters) before they are recorded; the snooze reason is still required.

**Monthly summary of missed to-dos (v117; `apiMonthMissed`).** Daily review → **Month** (TA Lead, Head of HR, Admin): one table, recruiters in rows, for a chosen month (default the last completed month; up to 24 months back). **Definition:** a to-do is *missed in a month* when its rule counts (`missed: true`), it became critical in that month (IST) and it was not completed before it became critical; each to-do counts once, however many days it stayed missed. BGV start rules (`bgv`, `bgv_join`) keep the daily rule: not missed when the start date entered on the position is on or before the day it became critical. Columns: Missed; Still open at month end; Closed late; Average days late (to completion, or to the end of the month, or to now in the running month); Chased (sum of chases); the most-missed kinds; change against the month before (▲ worse, ▼ better). A recruiter's name opens the list of their missed to-dos (with the (i) notes); two CSV downloads (table, details). To-dos that became critical earlier and were still open on the 1st are noted as carried over and count in their own month. Every recruiter sees only their own figures in **My day** ("My missed to-dos this month"). Source: the `Tasks` sheet kept by `reconcileTasks_` every 30 minutes, so a to-do the system never saw is not counted; the recruiter is the one on the to-do when it was last updated.

### 10.5 Interview scheduling (`apiScheduleInterview`, `apiInterviewAction`)

From a pipeline card: round (Technical/HR), date, time, duration, mode (**Teams** or **In person**), location, panel (≥ 1). Refused if the time is more than an hour in the past or any panel member is logged unavailable (conflict text lists who and why). The recruiter then opens a pre-filled **Teams meeting / Outlook invite** from their own account (the app cannot see Teams replies). Actions: **Confirm** attendance; **Panel unavailable** (who + reason → automatic Panel_Unavailability entry + Reschedule task); **Cancel**. Closing a position cancels its scheduled interviews.

## 11. Reporting

### 11.1 Overview (all users; snapshot, §4.4)

Headline counts and TAT picture on the **Position clock**; funnel; per-recruiter figures; watch list of positions closest to/over TAT; pipeline alerts (HOD feedback > 24 h, joiners at risk, follow-ups due); task counts (own, or team for leads). Shows "Updated <time> by <name>" and a **Refresh** button.

### 11.2 KPI scorecard (`Kpi.gs`)

Financial-year grid (April–March), team or per recruiter, value + score (0–5) + drill-down to the exact records. Cached per FY.

| KPI | Definition | Score |
|---|---|---|
| **Timely closure of vacant positions** | **(Positions worked on in the month − positions that missed the TAT in the month) ÷ positions worked on × 100** (v153, owner decision; before: on time ÷ due). Worked on = any level, not filled internally, Open, Offered or Closed, recruiter clock started by the month end and not joined before the month began. A position is **due** on its recruiter-clock start + target days (KPI_Targets; default 60, all levels) + notice exemption (days above the TAT rule's grace, 30 by default, always since v151; when the offer went out within the TAT the full notice runs from the offer if that gives more time, v152) + approved recruiter exemptions + hold / approved paused days. A **miss** = it fell due in the month and joined after its due date or has not joined; it counts once, in that month (a position still open in later months is worked on there but not missed again). In the current month a position **not yet due** (not joined, due date today or later) is not counted until it joins or its due date passes (v153). The cell shows "90/95" (worked on without a miss / worked on) and "5 missed · 53 of 58 due on time"; the reconciliation lists every position worked on (v123, v124, v153) **Superseded in v166 (ADR-079): the rate is now Achieved ÷ positions worked on, and every position worked on in a month is Achieved or Missed as it stood at the month end (see the v166 changelog entry for the four cases); the due-date rules in this row still apply, the “counted once” and “not yet due” parts do not.** | 5 ≥100 %, 4 ≥95 %, 3 ≥90 %, 2 ≥85 %, 1 ≥80 %, else 0 |
| **Fulfilment of M-level positions within TAT** | **(Positions worked on in the month − positions that missed the TAT in the month) ÷ positions worked on × 100** (v157, the same basis as Timely closure; before: on time ÷ due), with the same due dates, misses and not-yet-due rule as Timely closure, for **M-level positions only** (grades M1–M7) against their own target (default 50 days, notice beyond 30 days exempt). A position counts in the month it joined if that is on or before the month it fell due, else in its due month; a position not yet due in the current month is not counted yet (v153). "N of M worked on" and the reconciliation as Timely closure (v130) **Superseded in v166 (ADR-079): the rate is now Achieved ÷ positions worked on, and every position worked on in a month is Achieved or Missed as it stood at the month end (see the v166 changelog entry for the four cases); the due-date rules in this row still apply, the “counted once” and “not yet due” parts do not.** | same bands |
| **Fulfilment of W-level positions within TAT** (v130) | The same as M-level (on time ÷ due) for **W-level positions only** (grades W1–W5), target 20 days (policy 20.1), notice beyond 30 days exempt, counted from Apr 2025 **v166 (ADR-079): now on the same basis as Timely closure, Achieved ÷ positions worked on.** | same bands |
| **Offer backout rate** | (Candidates who backed out in the month ÷ **positions worked on** in the month) × 100 (v150). A backout counts in the month of its backout date, for the position's recruiter. Positions worked on = the same count as the "N of M worked on" line of Timely closure (recruiter clock started by the month end, not joined before the month began; Open, Offered or Closed, not filled internally). Before v150: backouts ÷ offers made in the month | % only, not scored (lower is better) |
| **Mettl psychometric test** | Shortlisted **Manager+** candidates in the month without a completed or waived test | 0 → 5, 1 → 3, >1 → 0 |
| **MRF & assessment process adherence** | Observations logged against the recruiter in the month | 0→5, 1→4, 2→3, 3→2, 4→1, >4→0 |
| **Background verification compliance** | New hires (Closed, DOJ in month) where BGV is required (BGV_Required = Yes, or Auto and Manager+) **missing** previous-employer BGV **initiated within 3 days after the offer** (Policy 9.1.1), or current-employer BGV **started within 2 days of joining** (pending until the deadline passes) | 0 → 5, 1 → 2, >1 → 0 |
| **Recruitment & CV tracker accuracy** | Errors in the month's 20 % audit sample | 0 → 5, else 0 |

- **Targets:** `KPI_Targets` rows with Recruiter `*` are team defaults; a named recruiter's row overrides from its Effective_From month; Levels = All, M, W or T (a grade prefix). One list (`KPI_TAT_`) drives the three TAT KPIs, so they score, show "worked on" and reconcile the same way. A position is placed by each KPI's own target, so an M-level or W-level position counts in Timely closure (60 days) **and** in its level KPI, and can be on time in one and late in the other. When a release adds a TAT KPI, its default row is appended once to an existing `KPI_Targets` sheet (never edits a row), at the first scorecard open.
- **Editable set-up (v146, Admin → KPI targets, ADR-058):** the TAT targets (days, levels, notice exemption, team or one recruiter), the score bands of the three percentage KPIs, the count thresholds of the four compliance KPIs and the scoring start can be changed by the Head of HR and the admin (`kpi_edit`); TA Leads can look. Every change is a new version from a chosen month with a reason (10+ characters); the newest version that has started wins, a later row wins a tie, `Active = No` returns a recruiter to the team target. Each month's cell is scored by the rules of that month. A position is counted in its due month but takes the target of the month it joined (or started), so a change can also move earlier months: the preview measures exactly which results change, and a change that moves a month already reported needs a ticked confirmation (checked again on the server). Scorecard texts (subtitles, legend, "5 for 0, 3 for 1…", notice grace days) are generated from the saved rules and read exactly as before while the defaults apply.
- **Manager & above** = grades M1–M4; without a grade, judged from designation (Manager, AGM, DGM, GM, VP, President, Head, Director; excluding Assistant/Deputy/Junior Manager).
- The four **compliance KPIs** are scored only from **`KPI_CAPTURE_FROM`** (currently 2026-10). Every tracked month gets a cell for every active recruiter, so "0 misses" shows as a full score. Team rows sum numerators and denominators.

### 11.3 Compliance page

- **Observations** (lead-only entry): date, type — *Hiring started before MRF approval; MRF incomplete (JD / KRA / budget / grade); Candidate evaluation form missing; Interview panel not as per policy matrix; Offer issued without required approval; Other* — recruiter (or linked position), description, status.
- **Monthly audit** (lead): generates a random **20 %** sample of positions and candidates added or changed in the month (once per month); each item marked Correct or Error (error field required; Critical flag). Feeds tracker accuracy.
- Psychometric fields (status, date, score, report file) on candidates; BGV fields and files on positions ("Previous employer BGV **initiated** on" — relabelled in v34).

### 11.4 Weekly summary email (`Admin.gs`)

Off by default. Admin → Tools: **Send a test to me**, **Turn on/off**. Mondays 09:00, runs under the admin who turned it on. Recipients: every active Users row with a lead role plus `WEEKLY_SUMMARY_TO`. Content: open positions, offered awaiting joining, joined this month, positions past TAT (**Position clock**, most overdue first), pipeline alerts, KPI note ("Scored from …"). Uses MailApp (the one email the app sends; ADR-012 exception).

### 11.5 Data checks (Admin → Data checks; lead)

Grouped likely errors, each record clickable. **Twelve checks** (`apiDataChecks`, Admin.gs; ids in brackets): positions missing key details (`mrf_missing`); offer sent but no offer date (`offer_no_date`); joining date before offer, MRF or assigned date (`doj_order`); **joined on a day other than Monday or Thursday** (`doj_day`, Policy 2.3; the two days are fixed in the code, not a setting); candidates with a missing or invalid mobile (`mobile`); candidates sharing a mobile number or email (`dup`); selected candidates not linked to a position (`selected_unlinked`); expected joining later than offer + notice (`notice_edoj`); daily-log entries logged twice for one position and day (`daily_dup`); joined positions the KPI cannot count (`kpi_gap`); BGV not started past the start-by date (`bgv_late`, §11.8); BGV excluded from the KRA past its release date (`bgv_excl_over`, §11.8). The older checks for pipeline cards without a candidate, offer without a holder, backout recorded by reopening and remarks saying closed or on hold are not among them: the pipeline model (ADR-015) and the switch-over check (§9.7) cover those cases.

### 11.6 Change history (Admin → Change history; lead)

Audit_Log newest first (max 300 rows per view) with filters; every field change with old/new value, user and time.

### 11.7 CTC calculator (`Ctc.gs`; `ctc_use`, Admin only at launch, configurable per role from phase 4; ADR-040, ADR-041)

**Page:** Daily work → CTC calculator.
- **Download for reference (v264):** a button beside "Download CSV" and in a saved calculation. After a confirmation ("not saved, not issued, not linked to any user") it downloads `ctc-salary-structure-<date>.pdf`: English only, the typed Name / Designation / Grade, the full structure, one plain footer line, no watermark, reference number, preparer or signature. It is built in the browser; no server call and no audit row. **Every CTC PDF is one A4 page** (`ctcPdf` scales the picture to fit; letters are no longer split over two pages).
- **Target:** choose what the amount stands for (Total CTC, Gross CTC, Gross salary or Net in-hand) and type the monthly amount. The result updates as you type.
- **Details (all optional):** Name, Grade (active grades) and Designation (suggestions from the grade, free text allowed). There is no employee code.
- **Structure:** the choices from the sheet's F column, shown as plain options (Basic, PF, ESIC, NPS, Gratuity, Bonus, PLI, Mediclaim category, Meal coupon), with Stipend when Basic is "None", and the code-driven allowances under **Allowances**.
- **Result:** a status line (target met, nearest possible with the difference, or not settled), four tiles (Total CTC, Gross CTC, Gross salary, Net in-hand; the chosen basis is highlighted), the monthly and yearly structure grouped into Earnings, Deductions, Employer contribution and Other benefits, plain-language reasons for nil items, and a warning when Other allowances comes out negative. **Download CSV**. **Version history** lists every rules version with reason, remark, who and when.

**Rules as data.** A version's Config_JSON holds:
- `flags`: the choices, each with options and a default;
- `components`: id, label, section (earning / deduction / employer / annual) and kind: `input` (typed amount), `fixed` (amount, optional condition), `pct` (share of listed items), `choice` (per option: an amount, or base + % + optional cap and condition), `slab` (by gross; per-option amounts allowed, e.g. Mediclaim S/M), `balancing` (Other allowances = Gross − the other earnings);
- conditions (`when`: of gross or an item, with > ≥ < ≤), rounding (`round: 'up'` for ESIC; otherwise Excel ROUND), plain-language `explain` notes and the letter `notes` in English and Hindi.

**Order of working:** earnings (with the Gross entry) → Gross = sum of earnings → deductions → Net → employer contribution → Gross CTC → other benefits → Total CTC. Basic can be a share of the Total CTC (sheet flag 3): the engine then settles Basic and Total CTC against each other (sheet Solver blocks 1–8).

**Working back from the target** (replaces the sheet's Solver tab): gross bands start at every gross threshold in the rules (with V1: 21,000 · 21,001 · 25,001 · 41,667 · 42,001 · 50,001 · 60,001 · 66,667 · 70,001 · 80,001 · 83,334 · 90,001 · 1,00,001; cap 41,94,303). For Total CTC, Gross CTC and Gross, the highest Gross whose value does not exceed the target (highest band whose start qualifies, then binary search); for Net, the lowest Gross that gives at least the target. When rounding makes the exact target impossible, the nearest value is shown with the difference.

**One engine:** `ctcEngine_()` is self-contained; Index.html embeds its source (`ctcEngineScript_`) so the page and `apiCtcCalc` give identical figures. Checked against the workbook sample (Gross 72,080 → Total CTC 83,082), a cell-by-cell transcription of the sheet on 20,000 random structures, and brute force over every Gross for the solver.

**V1 as in the sheet:** Basic 50% of Gross / fixed 25,100 / 50% of Total CTC / none (stipend); HRA 40% of Basic; Conveyance 1,600 and Medical 1,250 when Gross > 21,000; allowances CEA, child hostel, helper, books, uniform, driver, fuel, vehicle, soft furnishing, food, mobile, LTA, PPA; PF 12% of Basic max 3,000 / 12% of Basic+HRA+Conv+Med+Other max 1,800 / 12% of Basic / 12% of Gross; ESIC 0.75% + 3.25% (rounded up) on Gross ≤ 21,000 or on Basic ≤ 21,000; Meal coupon 2,600; PT slabs 25,000 / 41,666 / 66,666 / 83,333 → 0 / 100 / 150 / 175 / 208; Mediclaim from Gross 21,000 by slab and S/M; NPS 10–70% of Basic; Gratuity 4.81% of Basic; Bonus 8.33% of Basic or Gross, or 5% of Gross CTC, only when Gross ≤ 21,000; PLI 5% of Gross CTC, 8.33% or 20% of Gross, only when Gross > 21,000. Note: the sheet's PF note says "ceiling of 1800" for option 1 but its formula caps at 3,000; V1 follows the formula.

**Hike on current pay** (candidate's pay and ask):
- **Candidate's pay** (optional; monthly or yearly figures, remembered per browser): current CTC, current Gross, current Net in-hand, and what the candidate asked for with its basis (Total CTC, Gross or Net).
- **Target → A hike on current pay**: a hike % on CTC, Gross or Net in-hand, or on **CTC and Net** together (two %; both targets are worked out and the one needing the higher CTC is the offer, so both hikes are met; the page says which one decides). The target shown is in the period entered, with the monthly figure.
- **Hike comparison** panel (under the totals, when any current figure or the ask is given): a summary line (the ask as a % on current pay, this offer's like-for-like hikes, how far the offer is from the ask); a table of Total CTC, Gross CTC, Gross and Net with current, this offer (hike % below), the structure at the ask (hike % below) and offer vs ask; and **Every combination**: each current figure against each figure of the offer and of the ask (like-for-like cells shaded; e.g. current CTC → offered Gross). **Use the ask as the target** sets the target to the ask. Hikes are (new − current) ÷ current, one decimal.
- The candidate's pay, ask and hike settings are saved with the calculation (Inputs_JSON `by`, `hike`), restored on Edit / Re-run and added to the CSV. They are not printed on the letter.

**Linking to a candidate or position** (schema 32):
- A calculation can be linked to a **candidate**, a **position (MRF line)**, or both (`CTC_Calcs` Candidate_ID, Line_ID). In the calculator, **Linked to** (under Details) is one search box over candidates and positions; picking a candidate fills the name and the candidate's position, picking a position fills the designation and grade (only where empty), and chips show the links (✕ removes one). A draft's link is saved with it; an issued calculation's link can still be added or removed (`apiCtcLink`, by its maker or someone who can see everyone's; the figures never change).
- **From the candidate's pipeline card, the candidate profile and the position drawer** (people with `ctc_use` only; others see nothing): a **CTC** block lists the calculations linked there (id, status, Total CTC and net a month, position or candidate, rules version; those for another position are marked; opening one goes to Saved calculations and opens it), **Calculate CTC** (opens the calculator with the link set and the details filled in) and **Attach a saved calculation** (your own unlinked ones). A person sees only the calculations they may see (their own, or everyone's with `ctc_view_all`).
- **Filled from the candidate's record:** name; Current CTC and Expected CTC become the hike comparison's current pay and ask **only when the text is clear** ("6.5 LPA", "12 lakh", "85000 pm", "9 pa"); a bare number is left blank and the page shows what is on file. Saved calculations show a **For** column, search and CSV include the candidate and position, and the calculation's drawer shows the link with **Remove link**.

**Saving and letters** (phase 2):
- **Save draft** stores the calculation (`apiCtcSave`; the server works it out again and refuses an unsettled structure or negative Other allowances). Changing the inputs and saving again updates the same draft; only its maker can change it.
- **Letter…** saves if needed and opens the letter preview: A4, BFCL logo and name, reference and date, Name (or a blank line), Designation and Grade when given, the structure (nil items left out) with Gross, Net in-hand, Gross CTC and Total CTC, Total CTC in words (Indian numbering, per year), the terms from the rules (PLI, Gratuity and Bonus terms only when that item is paid), signature blocks and a footer with reference, rules version and who prepared it. Language: English, Hindi or both, chosen per letter (Hindi in Noto Sans Devanagari).
- **Issue letter** (two clicks): the page draws the letter as an image (html2canvas, 2x) and makes an A4 PDF (jsPDF); the server checks it is a PDF, keeps it in Drive and locks the record (`apiCtcIssue`). The rules must still be the version it was worked out on. Drafts show a DRAFT watermark and cannot be downloaded; issued letters download as **PDF** or **image (PNG)**, and **Open issued PDF** opens the Drive copy.
- **Saved calculations** tab (`apiCtcList`): own calculations (everyone's with `ctc_view_all`), search and status filter, CSV, a note when some were made on older rules. Opening one (`apiCtcGet`) offers Letter, Edit in calculator (own draft), **Re-run on current rules** (loads the inputs with a line-by-line "before / now / change" comparison; saving makes a new calculation linked to the old one, and issuing it marks the old one Superseded) and Discard draft. Letters of older calculations use the rules version they were made on (`apiCtcVersion`).

**Changing the rules** (phase 3; **Rules** tab, `ctc_rules`, Admin and, since v192, Head of HR; the Admin gets an e-mail whenever someone else puts a version in force or cancels a scheduled one, `ctcNotifyAdmins_`):
- **Start a new version** copies the rules in force into a draft (one draft at a time; `apiCtcDraftNew`). The draft is edited on four sub-tabs:
  - **Items**, grouped by section: rename any item; fixed amounts; percentages; caps; the condition value and test (above / from / up to / below); slab limits and amounts (Mediclaim by Single/Married), add or remove slabs; option names and amounts of each choice. **Add an allowance**: a name and the monthly amounts to choose from (added before Other allowances, which keeps balancing); allowance options can be added or removed and an added allowance removed. Changed items are marked.
  - **Choices**: the names shown on the calculator, the preselected option and the note under each.
  - **Letter & terms**: company name, line under it, signatory, the candidate signature line (English, Hindi), the terms (English and Hindi, "Always" or "Only when <item> is paid"; add or remove) and the calculator's explanations.
  - **Test & put in force**: the list of changes against the rules in force (from the last save), the **test bench** (27 sample targets on Gross, Total CTC and Net with the preselected choices or those set on the Calculator tab; old and new Gross, Net, Gross CTC and Total CTC and the items that change) and the activation form.
- Problems are shown live (the engine's checks); **Save draft** (`apiCtcDraftSave`) also checks names, amounts (0 to 1 crore), option codes, terms and letter text and saves nothing if anything is wrong. The version cannot be put in force with unsaved changes or no changes.
- **Put in force** (`apiCtcActivate`): effective date today or later (never in the past), a reason (Statutory change, Company policy change, Correction, Other) and a remark of at least 10 characters. The version's Change_Summary stores every change against the version it replaces, e.g. "Conveyance › amount: 1600 → 1800", "ESIC (Deductions) › option 1 › condition: 21000 → 25000", "Added item: Shift allowance". A future-dated version shows as **Scheduled** (on the calculator badge and in Version history) and can be **cancelled** before it takes effect with a remark (`apiCtcRetire`, status Retired); a version in force is never withdrawn, only replaced by a new one. **Discard draft** keeps the row as Discarded.
- Every step is in the change history (`audit_`). Calculations keep the version they were made on; a draft made on older rules must be re-run before its letter can be issued.

**Access, preview and approval** (phase 4; **Access** tab, Admin):
- **Who can do what** (`apiCtcAccess`, `apiCtcAccessSave`): a table of five options by role (Head of HR, TA Lead, Recruiter): use the calculator; see everyone's calculations; change the structure and allowances; make letters; approve letters. Admin always has all and **changing the CTC rules is never given away**. Ticking an option also ticks "use the calculator"; unticking that clears the rest. A reason of at least 10 characters is required; every change is written to the change history (Role_Access / CTC_APPROVAL) and listed under Recent changes. Takes effect within about 5 minutes (grants are cached).
- **Without `ctc_codes`** the page shows the structure as a read-only summary and the server ignores any choices sent: the structure is the rules' preselected options, or that of the calculation being re-run. **Without `ctc_issue`** there is no Letter button (and the server refuses to issue or submit): the role can work out and save calculations and use the hike comparison.
- **Preview as a role** (Admin; the select in the header and buttons on the Access tab): the page shows what that role would see (tabs, structure panel, letter buttons, saved-list scope notes) from the role's real permissions; Save and Letter are switched off. A banner says so; Stop previewing returns.
- **Approval** (switch on the Access tab; setting CTC_APPROVAL, off at launch): with it on, a person who can make letters but not approve them sees **Submit for approval** instead of Issue (`apiCtcSubmit`: status *Pending approval*; the maker cannot change it and can **Withdraw**). Approvers see "N waiting" on the Saved calculations tab, can open any pending letter (even without see-everyone) and **Approve and issue** (their browser makes the PDF; `apiCtcReview`, Issued_By = approver, Decided_By/At) or **Return** it with a note of at least 5 characters (back to a draft showing "Returned by … : note"). The letter footer reads "Prepared by <maker> · approved by <approver>". Approval needs the rules to be the version the calculation was made on. People who can approve issue their own letters directly. Turning approval off leaves pending letters reviewable.
- Fixed: editing a draft that is a re-run now keeps its link to the original.

### 11.8 BGV tracker (`Bgv.gs`; ADR-042)

**What it is.** A page (Daily work → **BGV tracker**) for background verification of new hires. Each hire in scope has up to two cases: **Previous employer** (the earlier employers; start within 3 days after the offer, Policy 9.1.1. **A check started before the offer is flagged as a deviation** (v132): Amber “Started n days before the offer” in the tracker, a note and “n d before the offer” under the Started date, and a CSV column; a Red for another reason keeps its own text. The BGV compliance KPI is unchanged and still judges “started on or before offer + 3 days” as compliant. Report needed 2 days before joining, 1 day when the offer is less than 5 days before joining) and **Current employer** (the employer the candidate is leaving, checked only after joining; start within 2 days of joining). **The position's recruiter owns the cases**; there is no separate BGV team. TA Leads, the Head of HR and Admin see and update every case; the Head of HR / Admin (`bgv_decide`) decide on discrepancies; the Admin changes the rules; leads maintain the vendors.

**Scope** (rule): Manager and above (M1–M4), plus positions flagged "BGV required: Yes"; "No" excludes. Internal fills are not in scope. Cases open **automatically** when a card moves to Offer (previous employer) or Joined (current employer), when a position is saved, and in a sweep that runs when the tracker opens (at most every 10 minutes) and once at upgrade. The sweep also follows a change of recruiter on the position and **cancels** open cases when the candidate backs out (never-started cases also when BGV is no longer required).

**N/A, the employee hold and the experience letter (v148, ADR-060).** (1) **N/A = not tracked:** an open case with no linked candidate that is carried over from the old tracker, or was triggered before `BGV_NA_BEFORE`, shows **N/A** (the stored status is unchanged): no warning, no to-do, not in the Red/Amber/Open counts, the Overview strip, the reports or the weekly e-mail (it has its own count and filter). A case from the cut-over date on with no linked candidate stays tracked (Red) as a data problem. A lead can set N/A or Tracked on any case with a reason, or return it to automatic; a case that is pending with the employee is never N/A. (2) **With the employee:** the owner or a lead marks a case *waiting on the employee* with a reason (Consent / Documents / Experience letter / Other), a required expected date and a remark. The tracker shows "With the employee"; until the expected date no warning runs and the consent, chase, report and review to-dos are paused; when the date passes the case is Red ("expected by X, not received"). The BGV KPI is unchanged. Counts and filter "Pending with" (Recruiter / Employee / Vendor) show who holds each case. (3) **Experience letter:** on a previous-employer case *Candidate has left the organisation = Yes* with *Experience letter = Pending* (date expected required) is pending with the employee, never N/A, and cannot be waived directly; closing it as Waived needs a lead and a written reason (10+ characters). All changes are in the case timeline (kind Candidate) and the audit log.

**Statuses:** Not started → Awaiting consent → Initiated → In progress ↔ Insufficiency → Report received → Under review → Closed (or Cancelled; a closed case is reopened by a lead). Rules enforced: starting needs the **consent date** (signed form attached under Documents) and a **vendor** (or "Direct"); a report needs its date (not before the start); closing needs an **outcome** (Clear, Minor discrepancy, Major discrepancy, Unable to verify, Waived) and every check resolved; a discrepancy or unverified result also needs the **Head of HR's decision** (Previous employer: Proceed with the offer / Hold the offer / Withdraw the offer; Current employer: No action / Warning / Review of employment / Terminate employment, with a reason), recorded once the report is in; waiving is for leads. Every step is written to the case's **timeline** (BGV_Log) with notes, chasers, calls and emails.

**Checks:** Employment, Conduct and Last drawn pay on every case; Education, Identity, Address and Criminal can be added per case. Each has the employer / institute / address, the period, a status (Pending, In progress, Verified, Discrepancy, Unable to verify, Not applicable), the finding and the verification date.

**Warnings (Red / Amber / Green):** not started past the start-by date (Red; amber the day before); with the vendor: days since the start against the vendor limit (7 days; amber at 80%) and the report-needed date; report received but not closed within 2 days. Cases show a reason, e.g. "9 days since it started (limit 7)".

**Who sees what.** Everyone sees every case's **status** (and warning); the **owner, TA Leads, the Head of HR and Admin** see findings, outcome, decision, remarks, vendor and files, and only they can open the case or its files. My BGV / All cases tabs; filters; tiles (open, to start, with the vendor, to review, red, amber, closed this month); CSV. The candidate's pipeline card, the candidate profile and the position drawer show the cases' status lines. On the position form the BGV dates and files are now **read-only** (kept by the case; the start dates are mirrored to BGV_Prev_Org_Date / BGV_Current_Org_Date so the **KPI scorecard and the to-dos are unchanged**). Existing positions' BGV dates, remarks and files were carried over into cases once (marked "carried over").

**Vendors** (TA Lead, Head of HR, Admin): name, contact, checks offered, standard turnaround, contract end, active (deactivated, never deleted). **Rules** (view: leads; change: Admin, as a new version with a reason and a remark, from today or later): the numbers above (start-within days, report-before-joining days, short-gap days, vendor turnaround, chaser, review, decision, amber %, retention years / months) and the scope. Retention (reports 3 years, non-joiners 6 months) is recorded; the purge is part of a later phase.

**Monitoring** (phase 2):
- **To-dos for the position's recruiter** (Admin → To-do rules can change the hours, as for every rule; each opens the case): **bgv_consent** (consent not recorded 24 h after the offer / joining; not for carried-over cases), **bgv_chase** (no update for 3 days after the start; critical once the vendor limit of 7 days is passed; chasing the candidate when the case is in Insufficiency), **bgv_result** (previous-employer report needed by its date: due the day before, critical on the day), **bgv_review** (report received: review and close within 2 days; not shown while the Head of HR's decision is awaited). The existing `bgv` and `bgv_join` to-dos now open the case. The to-dos of the Head of HR are on the Overview.
- **Overview strip:** "N BGV results to decide" (Head of HR / Admin: discrepancies and unverified results with no decision) and "N BGV cases past a limit" (own, or all for leads); each opens the tracker filtered. The tracker shows a **Result to decide** tile and filter, and "All cases · N to decide" for those who can decide.
- **Reports** tab (TA Lead, Head of HR, Admin; `apiBgvReports`; period on the date the case opened, default 180 days): team scorecard by recruiter, by type, by month, **vendor scorecard**, open cases by department, and the discrepancies with their checks (opens the case). Columns: cases, started on time %, late, overdue and not started, average days to start, average vendor days, % within the vendor limit, average review days, previous-employer report before joining %, open, red, discrepancies. CSV for the scorecard, vendors and discrepancies.
- **Weekly email:** a BGV line (open, past a limit, awaiting the Head of HR's decision, worst recruiters). **Data check** "BGV not started past the start-by date" (`bgv_late`).
- **KPI scorecard reads the BGV cases:** the start dates come from the case (the position's fields mirror it, so scoring is **identical**; verified on mixed cases), a case a lead **waived** is not a miss, a cancelled case is ignored. The scoring (5 / 2 / 0) and who is scored (the recruiter, for starting on time) are unchanged; the other measures above are monitoring only.

**Efficiency** (phase 3; no schema change):
- **Vendor spreadsheet import** (button on the tracker; `apiBgvImport`): upload an Excel or CSV file, or paste the rows. Columns are guessed from the headings and can be changed. Each row names a case (our case number or the vendor's reference), the check, its status and optionally a remark and a date. Vendor words are mapped (completed/clear → Verified, pending, in progress, insufficient/awaiting candidate, discrepancy, unable to verify, not applicable); dates are read day-first. **Check the file** is a dry run that writes nothing; **Apply** writes, with one "Vendor update" timeline entry per case. When every check is back the case moves to Report received (or to Insufficiency); this can be switched off. Rows that are wrong can be left out with "apply the rows that are fine". Up to 120 rows at a time. Not-started, closed, cancelled and under-review cases and other recruiters' cases are refused (leads may update any).
- **Email templates** (Rules tab, versioned with the rules; Admin edits): consent request and insufficiency request to the candidate, employer verification request, vendor start and vendor chaser, with placeholders such as `{{candidate}}`, `{{position}}`, `{{case}}`, `{{start_by}}`, `{{checks}}`, `{{vendor}}`. In a case, **Email…** fills a template, the recruiter edits it and opens it in their own email app or copies it. **Nothing is sent from the CRM**; each use is noted in the case timeline.
- **Joined warning** (rule `joinWarning`, on by default): moving a card to Joined while a previous-employer case is not closed or cancelled shows the open case (and any Head of HR hold or withdraw decision) and asks to confirm; accepting records the move as usual.

**Excluded from the KRA while the former employer's release is awaited** (v158, schema 45, ADR-069; `Bgv.gs`): on a current-employer case of a joined employee the case owner (or a lead) asks for an exclusion with the departure date, the expected release date (30 to 90 days after it, default 45) and a remark of at least 10 characters (`apiBgvExclRequest`); a TA Lead, the Head of HR or the Admin approves, rejects or revokes (`apiBgvExclDecide`; reject and revoke need a reason). While approved, `bgvExcl_` treats the case as a hold until the release date: the tracker shows *Excluded from KRA*, the BGV KPI does not judge that case's current-employer start (so the recruiter is not scored a miss), and the only to-do is `bgv_release` (ask the former employer for the letter; from 5 days before the date, critical once it has passed). After the date the case turns red and the data check `bgv_excl_over` lists it; the weekly e-mail counts excluded and overdue cases. Columns on `BGV_Cases`: `Dep_On`, `Release_On`, `Excl_Status` (Requested, Approved, Rejected, Ended), `Excl_Note`, `Excl_Req_By/At`, `Excl_By/At`.

**Governance** (phase 4; schema 34 adds `Purged_On`, `Purged_By` to BGV_Cases; `BgvGov.gs`; ADR-043). Tab **Governance** (TA Lead, Head of HR, Admin):
- **Restricted Drive folders.** BGV files no longer go to the shared CV folder. A folder "BGV (restricted)" in the script owner's My Drive (setting `BGV_FOLDER_ID`) holds one sub-folder per active non-lead user (`BGV_FOLDER_MAP`). TA Leads, the Head of HR and Admin are editors of the main folder and so see everything; a recruiter is added only to their own sub-folder; link sharing is off. The nightly job (`bgvSyncFolders_`, runs as the owner) and the Admin's **Sync Drive access now** button create the folders, set the people, and **move existing BGV files into their case owner's folder** (files follow a change of owner). A recruiter who is deactivated loses access; their folder stays for the leads. Uploads go to the owner's folder; if it is not ready the upload is refused with a message (press Sync once after deploying).
- **Retention** (rules `retentionReportYears` 3, `retentionNonJoinerMonths` 6). A closed case is due 3 years after it closed; a case that was cancelled, ended in "Withdraw the offer", or whose position backed out or was replaced is due 6 months after it closed (or the back-out, if later). The tab lists what is due and what falls due in 60 days (CSV). The **Admin** selects cases, gives a reason or approval reference (10+ characters) and presses **Purge now** (confirmation; up to 40 at a time; every case must be due). A purge moves the files to the Drive bin (30 days to recover from Drive), clears the file links, and blanks the candidate name (shown as "(purged)"), remarks, decision note, the checks' employer/institute/period/finding, the timeline notes, and the old/new values of those records in the change log. The row stays with its dates, status, result and vendor, so reports and the KPI still add up. A case whose file cannot be deleted is left whole and reported. Purged cases show a note and accept no files. The candidate's own record is outside this purge.
- **Audit.** Opening a BGV file is written to the change log ("File viewed", who and which file). **Audit export** (Head of HR, Admin): the BGV timeline plus every change to cases, checks, vendors and rules for a period (up to a year; all cases or one), oldest first, as a CSV with who, when, case, candidate, recruiter, action, field, from, to. The export itself is logged.

### 11.9 Organogram (`Org.gs`; `org_manage` to import and edit, everyone signed in can view; ADR-045)
Approved against existing manpower by division, department and grade, with the division head and HOD, joined to the positions the CRM already tracks. Reports → Organogram.
- **Structure:** company → group (earlier division name) → division (head) → department (HOD). 16 divisions and 59 departments, loaded from the HR sheets (schema 36 seed). Grades: M1–M7 = M (management), W1–W5 = W (workmen and supervisory), T = trainee (`orgCategory_`).
- **Approved plan (schema 46, ADR-070):** the approved (budgeted) headcount is no longer taken from the report. It is kept by Head of HR and Admin as dated revisions (`Org_Plan_Revisions`, `Org_Plan`) in Admin → Org structure → Manpower plan: an editable grid of departments by the 13 grades (grouped by division, with subtotals, Existing and Net), or Excel download and upload. Saving makes a **draft**; **Review and activate** shows the changes by division and cell and needs a reason (5+ characters), who approved and an effective date; the old revision becomes Superseded and the Organogram reads the new one. Activation is refused if the plan in force changed after the draft was started (reload). History lists every revision with its diff and *Restore as draft*. Warnings, never blockers: plan below people in post, a department cut to 0, a move over 25%. Everyone signed in sees "Plan: revision N, effective …" on the screen; the drawer of a department gives editors *Edit plan for this department*.
- **Headcount:** from the *Approved vs Existing Manpower* report, imported in Admin → Org structure → Import (the file is read in the browser; the server checks every row; nothing is saved until Apply). The old department name in the file is mapped to a new department through `Org_Dept_Map`; the file's own "New Department Name" is only compared (a difference is a warning, the mapping wins). Each import replaces the snapshot and shows its "as on" date.
- **Per grade, before grade cover:** gross vacancy = max(0, approved − existing), gross excess = max(0, existing − approved). Net vacant = approved − existing (the report's own figure). Totals reconcile to the file.
- **Grade cover (ADR-046):** within one department and one pay band (Senior management M1–M3, Middle management M4–M5, Officers and engineers M6–M7, Trainee T, Supervisory W1–W2, Workmen W3–W5), seats filled above approved are matched to vacant seats, nearest grade first (`orgNetting_`). A matched seat is **covered by another grade**: it is not vacant and not over-strength, and it never asks for an MRF. What is left is **truly vacant** and **true over-strength**; residual vacancy − residual excess always equals approved − existing. Only residuals use warning colours; covered seats show a neutral grey-blue ↔ marker. On Report_4: gross 617 vacant and 302 excess become 410 vacant and 95 over-strength, 207 seats covered (31 filled at a higher grade, 26 at a lower).
- **Notes for upgrades (`Org_Grade_Notes`):** a seat filled at a higher grade than approved shows *Needs a note* until Head of HR or Admin records a reason, who approved it and a review date; the note shows *Noted* and turns *Review due* after its date. Downgrades need none. Notes are kept across re-imports; a note whose substitution has gone is listed as no longer applying. The **Grade mix** tab lists every substitution with filters (upgrades, downgrades, needs a note, review due) and CSV. Cost is monitored by count (seats and grade steps above approved) until a budget CTC per grade is added.
- **Check before hiring:** an open MRF in a grade whose seat another grade already covers is shown as a neutral note; another hire would create an excess.
- **Open positions:** a position counts when its status is Open, Offered or On Hold (`positionStatus_`), under the new department its `MRF.Dept` maps to, by grade. **Vacant without an MRF** = max(0, truly vacant − open MRFs) per grade. Positions in unmapped departments are listed in a warning. `MRF` is not changed.
- **Screen:** KPI row; division, search, status and category filters; tabs *Organogram* (a connected chart: company, group, division with its head, department with its HOD, as people cards with fill bars; Top-down or Left to right; zoom, fit, drag to pan; expand or collapse divisions; click a group or division to focus that branch, with a breadcrumb back; click a department for its grades and open positions), *By department* (sortable, CSV) and *Grade matrix*.
- **Admin:** import with preview; divisions and departments (head, HOD, e-mail, division, active, add); mapping with suggestions (`jdmSuggestDept_`). Names are keyed by their text (headcount, the plan and the mapping), so the structure screen does not rename them; from v243 the admin corrects a wrong name with the Rename button, which changes every stored copy in one step. From v244 this list is the only list of divisions and departments once the admin has run the switch-over (Department mapping, Switch to one list); a new division can be added on the same screen (see the 2026-09-30 release notes, v243 and v244).
- HODs here are kept separately from `M_Departments.HOD_Name/Email`, which drive task messages, until HR decides to merge them.
- **Re-import (ADR-070):** a new import refreshes **Existing** headcount only. The report's own approved numbers stay in `Org_Manpower` as "report approved" for comparison; the import dialog shows how many cells differ from the plan in force, and the plan screen offers *Draft from the report's numbers* (`apiOrgPlanRestore('report')`); it is never applied automatically. With no plan yet, the first import creates revision 1 from the report; the schema step does the same for an existing import.
- Tests: E2E group O1–O32 (§12.5), plus a local harness of the pure functions.

## 12. Administration, settings, jobs and operations

### 12.1 Admin page tabs

| Tab | Who | Contents |
|---|---|---|
| Data checks | lead | §11.5 |
| Change history | lead | §11.6 |
| Tools | lead (system actions Admin) | Back up now; Recalculate TAT (Admin); weekly email test/on/off; archive status and **Archive now**; CV parser accuracy; database/folder links |
| HOD contacts | removed in v245 | Edited under Org structure → Divisions and departments (Head of HR, Admin) |
| Hiring routes | lead | Which grades/levels use the fast-track route (default W1–W5 and T; §8.8) |
| Voice agent | `voice_agent` (Admin) | Allow calls, agent id and version, connection id, calling number, organisation and workspace id, questions variable, API key (write-only), call log (§8.7) |
| Task rules | lead | Due/critical hours and on/off per rule |
| TAT exemptions | lead (act: `tat_exempt` = Head of HR, Admin) | Awaiting the Head of HR (oldest first, Approve / Reject), notice extensions to review (Verify / Reject), register with filters and CSV, reasons editor (add, deactivate; no rename) |
| Grades & designations | lead | Grades: band, active, add a grade (code + starting TAT days). Designations: add, rename (carried to every position of that grade using the old name), move to another grade (only while unused), deactivate, note. Short forms are expanded on save (Sr → Senior, Engr → Engineer, SE → Senior Engineer). All changes audited (`apiGradeSetup`, `apiSaveGradeSetup`) |
| Org structure | `org_manage` | Import the manpower report (check first, then apply); divisions (head, active) and departments (division, HOD name and e-mail, active, add); old-to-new department mapping with suggestions (§11.9) |
| TAT rules | tat_view (edit: tat_edit) | §7.2 |
| Users | users_view (edit: users_edit) | §3.3 |
| Roles & permissions | everyone with Admin page | Read-only matrix |

### 12.2 Settings (sheet `Settings`)

| Key | Default / current | Meaning |
|---|---|---|
| `PIPELINE_CUTOVER` | 2026-10-05 | Switch-over date: pipeline-only offers/joinings/backouts; scorecard from moves |
| `PIPELINE_FUNNEL_V2` | 2026-11-01 | First day CV received (Sourced) is counted from the pipeline instead of typed (never before `PIPELINE_CUTOVER`); a far-future date reverts to typed |
| `NOTICE_GRACE_DAYS` | 30 | Default notice grace (TAT rules carry their own per level) |
| `TAT_AT_RISK_PCT` | 0.8 | Default at-risk threshold (TAT rules carry their own) |
| `KPI_CAPTURE_FROM` | '2026-10 | First month scored for psychometric, BGV, observation and audit KPIs |
| `BGV_NA_BEFORE` | 2026-11-05 (code default) | BGV records older than this date with no linked candidate are shown as not tracked |
| `FASTTRACK_LEVELS` | built-in list | Levels that follow the fast-track route (§8.8); blank = the built-in list |
| `CV_GAP_MONTHS` | 3 | Employment gap (months, 1 to 24) that the CV profile flags |
| `CTC_APPROVAL` | — | Whether CTC letters need approval (§11.7) |
| `CTC_FOLDER_ID`, `BGV_FOLDER_ID`, `BGV_FOLDER_MAP` | set by the app | Drive folders for CTC letters and BGV files (§11.8) |
| `VOICE_*` (16 keys) | see §8.7 | Voice agent settings; the API key is a Script Property, not a setting |
| `ARCHIVE_DAYS` | 180 | Candidate inactivity before archiving |
| `BACKUP_KEEP_DAYS` | 14 | Backup retention |
| `WEEKLY_SUMMARY` / `WEEKLY_SUMMARY_TO` | Off / — | Weekly email on/off and extra recipients |
| `TASK_RULES_JSON` | — | Task rule overrides |
| `CV_FOLDER_ID`, `JD_FOLDER_ID`, `CV_ARCHIVE_FOLDER_ID` | set by setup | Drive folders |

The keys `JOINING_WEEKDAYS` and `APP_NAME` that earlier versions of this table listed were never read by the code and have been removed (joining days Monday and Thursday are fixed in `Admin.gs`; the display name is not configurable). Settings are cached up to 10 minutes; Admin → Tools → Recalculate TAT applies a change immediately.

### 12.3 Script Properties

Stored as Script Properties (not in the sheet): `DB_ID`, `SCHEMA_V` (schema version reached), `SCHEMA_RETRY_AT` (set for 10 minutes after a failed schema step), `IDMAX_<table>` (highest ID ever issued, so IDs are never reused), `DASH_DIRTY_AT` and `KPI_DIRTY_AT` (data changed since the last snapshot), `ARCHIVE_VER`, `ARCHIVE_LAST_RUN`, `ARCHIVE_LAST_RESULT`, `LAST_BACKUP`, `LAST_BACKUP_AT`, `WEEKLY_TRIGGER_BY`, `WEEKLY_LAST_SENT`, `BGV_SWEEP_AT`, `JDM_VERSION`, `JDM_IMPORT`, `VOICE_API_KEY` (the Sarvam key; write-only from the Admin page), and the job-health keys `JOB_LOG` (last 20 failed job steps), `JOB_OK_nightly` and `JOB_OK_refresh` (last finished run) and `JOB_MAIL_<job>_<step>` (the day an Admin was last e-mailed about that step). The webhook receiver (`docs/voice-webhook`) keeps its own properties (the secret checked against `?key=` and the database id). Only version stamps and snapshots live in CacheService (`ver_<table>`, `dash_v1`, `daysnap2_…`, `tbl3_…`, `users_v1`). `VOICE_LISTONLY_FROM_` and `VOICE_RATINGS_FROM_` are code constants for agent versions, not properties.

**Scheduled jobs** (installed by `installTriggers`, run under the Admin's account): nightly at 01:00 (schema, backup with a check that the copy opens and has every sheet and position, BGV folders, TAT recalculation, snapshot) and every 30 minutes (schema, to-dos, candidate archive, voice results, daily-review pre-build, snapshot when data changed). Each step runs on its own: a failing step is recorded, the others still run, and the Admins are e-mailed once a day per failing step. Admin → Tools shows the last finished run of each job, whether the triggers exist, whether the last backup is older than 36 hours, and the recent failures.

### 12.4 Backups

`backupDb_` copies the database into a private **Backups** folder nightly and on demand, keeping `BACKUP_KEEP_DAYS`.

### 12.5 Release procedure

1. Change the local source; run the checks: `node --check` on the concatenated server code and on the extracted page script; **no `//`, `/*`, `*/` in App.html's script** (§4.7).
2. Run the tests (§12.6).
3. Raise `BUILD_ID` in `Config.gs` (below), commit on a branch, open a pull request and merge it. A merge that touches `*.gs`, `*.html` or `appsscript.json` starts `.github/workflows/deploy.yml`: job `check` (syntax gate on every `.gs` file and the page script, guards that the deploy steps are intact, reads the build number from `BUILD_ID`) runs at once; job `deploy` waits for the owner's approval of the `production` environment, then runs `clasp push -f`, `clasp deploy -i <deployment id> -d`, and pulls the live code back to compare it file by file with the repository. The URL never changes. Everything in the repository that is not excluded by `.claspignore` is pushed, including `E2E.gs`.
4. Approve in GitHub (Actions → the run → Review deployments) and read the run's last lines: `Build v<N> is deployed`.
5. The manual route (Apps Script editor patches with a baseline hash and checksums, Save project to Drive, Deploy → Manage deployments → Edit → New version → Deploy) is only a fallback when the workflow is unavailable; it must still raise `BUILD_ID`.
6. Update this document (§14).
7. **Propagation caution (v25 incident):** for a short time after a release Google may serve a page built against the previous version's function list. New server functions must be tolerated as missing by the page, or introduced a release before the page calls them.
- **New refusal rules (gates):** before release, list the live records the rule would refuse (for example fast-track cards at Offer without a recorded department decision) and decide what happens to them; a rule that blocks existing live work is changed or comes with a way through it (lesson from the v105 fast-track gate).
- **Release number:** set `BUILD_ID` in Config.gs to the next release number in the same pull request as the change (one new number per release; the workflow reads it, and reusing a number leaves caches and open pages on the old release, as happened for eight merges after v158 until PR #98). It is shown in the rail footer tooltip and on Admin → Tools, and the page compares its own copy with the server's: when they differ a banner asks the user to reload. Use it to answer "which version am I looking at?".
- **After each release:** Admin → Tools → Run the speed check; compare with the last numbers (SSOT §4.4) and check that the database upgrade says Finished.

### 12.6 Test assets

| Suite | Checks |
|---|---|
| End-to-end server suite (`e2e_local.js`, local Apps Script mock over a copy of live data) | 95 |
| Feature suites | edit 8, assign 17, equiv 9, snapshot 13, etag 22, tasks 35, pipeline P1 18 / P2 14 / P3 24, fix 9, close 23, BGV 9, undo 7, panel 13, archive 17, pool 17, CV API 5, CV contact 8, OCR fix 7, roles 5, users 24, **TAT rules 23** |
| CV parser sample suite | 52/52 fields |
| Browser click-through (Playwright, 48 steps) | run twice per release |
| Release-specific browser checks | e.g. v46: 8/8 |

## 13. Architecture Decision Records (ADRs)

Format: **Context → Decision → Consequences.** Status is *Accepted* unless noted. Dates are when the decision was taken (2026).

**ADR-001 — Platform: Google Apps Script + Sheets + Drive** (23 Sep)
Context: internal tool for a ~6-person TA team; data lives in an Excel workbook; users have Google accounts; no budget for hosting; an initial React/TypeScript/Supabase plan was drafted first. Decision: a single Apps Script web app, Google Sheets as the database, Drive for files, the fixed Apps Script URL as the entry point. Consequences: zero hosting cost and familiar data; subject to Apps Script quotas (6-minute execution, ~0.5–1 s per server call, `google.script.run` payload limits), no real HTTP control (see ADR-006), and sheet-level access issues (ADR-004).

**ADR-002 — The Excel tracker is the data base; one row per resource** (23 Sep)
Decision: import the workbook as-is with `Legacy_Row` references, an import report and an exceptions list; keep "one MRF line per resource" as the tracker did. Consequences: history preserved and traceable; multi-position MRFs appear as several lines sharing an MRF number.

**ADR-003 — Overview from a snapshot, never computed on load** (23 Sep)
Context: Overview read ~5 sheets and recalculated 348 positions on every visit; must not threaten the 6-minute limit. Decision: pre-computed snapshot (cache + sheet), rebuilt on Refresh, every 30 minutes when data changed, and nightly; saves only set a dirty flag. Consequences: ~1 s Overview; figures can be up to 30 minutes old (shown with "Updated … by …").

**ADR-004 — Execute as the signed-in user; Users sheet gates access** (23 Sep)
Decision: the web app runs as each user; only active Users rows get in; everyone needs editor access to the database and CV folder. Consequences: per-user identity and audit trail, and Drive files open with the user's own rights; **but users can edit the sheet directly** (risk R-1). The proper fix (run as a single owner on Google Workspace with a private database) needs a Workspace account.

**ADR-005 — Performance by measurement** (25 Sep)
Decision: after profiling in the editor, (1) replace `Utilities.formatDate` with fixed-offset IST arithmetic (ADR-007), (2) read small sheets in one trip and cache small tables for 10 minutes, (3) read only the tail of growing sheets, (4) send packed, list-only columns and refresh single rows after saves. Consequences: typical screens 1–2.5 s (from 5–21 s), behaviour unchanged.

**ADR-006 — "ETag" as a version check, memory only** (25 Sep)
Context: requested HTTP ETags; `google.script.run` exposes no headers or status codes. Decision: per-table version stamps; the page sends the stamps it has and gets `{same:true}` when nothing changed; client copies held **in memory only** (no candidate data in browser storage). Consequences: unchanged lists return in ~0.5–0.8 s and the page can re-check on every visit (fresher data); no help for "today" views. The first release (v25) broke during Google's propagation window and was rolled back; re-released as v26.

**ADR-007 — Fixed IST offset for dates** (25 Sep)
Decision: India has no daylight saving, so date formatting uses +5:30 arithmetic; other zones/patterns fall back to Google's formatter. Consequences: ~400× faster; output verified identical on 3,000 dates.

**ADR-008 — Pre-computed Daily review for past days** (25 Sep)
Decision: cache each past day's whole-team review (≤ 6 h), invalidated precisely by writes that touch that day; today always live; yesterday pre-built by the 30-minute job. Consequences: past days 1.0–1.3 s; correctness proven by equivalence tests (pre-built = fresh).

**ADR-009 — Loading skeletons** (25 Sep)
Decision: content-shaped skeletons (designed on a Claude Design canvas) shown only after ~0.25 s and kept ≥ 0.4 s; respect reduce-motion; screen-reader labels. Consequences: no flash on fast loads, no layout jump.

**ADR-010 — No comment markers in the page script** (23 Sep)
Context: Google's HTML service stripped/mangled content around `//` in the served page, breaking the app (v13). Decision: App.html's script contains no `//`, `/*`, `*/` anywhere (URLs built with `String.fromCharCode(47,47)` or escaped slashes); checked mechanically every release; the served page is compared with the source after releases. Consequences: a small coding constraint; the bug class is eliminated.

**ADR-011 — In-app file viewer** (23 Sep)
Context: Drive links opened in the browser's default Google account, which lacked access. Decision: fetch files server-side with the user's own access and render PDFs/images in the page (Word: download). Consequences: works regardless of browser account; 15 MB limit.

**ADR-012 — The app does not send messages; tasks carry ready-made messages** (25 Sep)
Context: first plan emailed HODs automatically; the user revised it: *"we don't want to mail directly from the app, but recruiter should get tasks to do."* Decision: an automatic to-do engine; each task has Teams/Outlook deep links and copyable text; the recruiter sends from their own account; misses surface in the Daily review. Only exception: the opt-in weekly summary to leads. Consequences: no Microsoft 365 app registration, no mailbox or Gmail limits; the app can't see replies, so declines are recorded with one click and "confirm attendance" tasks prevent gaps.

**ADR-013 — MRF approved / position assigned dates** (25 Sep)
Decision: add both dates; approved defaults to received (when Approved), assigned defaults to approved; recruiters set them only while blank, leads correct later; reassignment restarts the recruiter's clock (history keeps the original). Consequences: TAT reflects when the recruiter actually got the position; migrated positions fall back to the received date, so historical results didn't move. *Superseded in part by ADR-022* (two clocks).

**ADR-014 — A single JD folder** (24 Sep)
Decision: one Drive folder named "JD" inside the CV folder; files there can be attached to many positions; JDs uploaded in the app are saved there. Consequences: one place to maintain JDs; reuse across positions.

**ADR-015 — Candidate-centric pipeline is the single source; Policy 9.5 replacement MRFs; switch-over** (25–26 Sep)
Context: J00039 — candidate A backed out, B got an offer; the position form had one offer slot, the daily log held untraceable numbers, and the pipeline ran alongside. The user: *"Once we have created a candidate anywhere, that candidate will move from one place to another instead of just random numbers on the daily scorecard."* Decisions:
- A candidate is created once; attaching to a position creates a card; every move is recorded; offers/joinings/backouts live on the card; position offer fields become derived and locked.
- **Policy 9.5:** a backout closes the position as *Replaced* and raises a linked replacement MRF (`-R1`, `-R2`), **TAT counted from the original start** (user decision 25 Sep).
- One live offer per position.
- "CVs sourced" and "CVs reviewed" stay typed; everything from HR screening onward is derived from moves.
- A **switch-over date** (`PIPELINE_CUTOVER`, 5 Oct 2026) after which the rules apply; a one-time **Switch-over check** reconciles open/offered positions; closed history stays as legacy.
Consequences: figures can't disagree and every number is traceable to named candidates; recruiters' routine changes (training needed); vacancies counted once; backouts visibly consume TAT.

**ADR-016a — One funnel: the Daily review is the Pipeline's own stages, fed by pipeline events only** (formerly a second ADR-016; the number was used twice, the other ADR-016 is "IDs are never reused")
Context: the Daily review mixed typed Daily_Funnel counts and pipeline moves, under names that differed from the Pipeline board (Sourced / HR 1st round / Shortlisted by dept / Interviews / Selected). A card that skipped stages was counted only where it landed, and the funnel and the "Candidate moves" list credited different recruiters. The user: *"If the candidate is landing anywhere in the pipeline, that data should get reflected in the daily review"* and *"all the funnel headers should be similar to the Pipeline"*. Decisions:
- From the switch-over the funnel columns are the 11 Pipeline stages with the Pipeline's names; every stage a card passes is credited once per card; fast-track cards count only their route's stages.
- CV received is typed until `PIPELINE_FUNNEL_V2`, then counted from the pipeline. Earlier days are not rewritten; days before the switch-over keep the typed columns in their own table.
- CVs reviewed and Selected are not Pipeline stages and are no longer columns (typed CVs reviewed stays in the sheet; selection is the technical interview result, or the HR interview result when one is held).
- Interview results and the joining date cannot be typed on the candidate form for a candidate in a pipeline (recruiters), so every count has a move behind it.
- One recruiter credit rule for the funnel and the moves list; every number opens the candidates behind it.
Consequences: one funnel, one vocabulary, every number traceable to named candidates; counts rise where cards skip stages (intended); a CV rejected without a card is visible only if the recruiter uses "Not suitable".
Lesson (v127 Overview blank): a result that is saved between page loads (Overview snapshot, KPI cache, Day review snapshot) must carry the release number and be checked for the shape the page reads; a release that changes the shape would otherwise show zeros until the next data change. Tested by E2E E5e and a stale-snapshot browser case.
Open items: a lead's edits of the position's offer, joining and backout fields still do not write a card move; interview dates on the candidate form are still editable; Overview funnel ignores days before the switch-over; typed-vs-derived comparison for 5–30 Oct to run before the funnel start date.

**ADR-016 — IDs are never reused** (26 Sep)
Context: a test candidate row deleted directly in the sheet freed CAN-01088, which was reissued to a new person; an old card then showed the wrong name on J00039. Decision: remember the highest ID ever issued per table (Script Property, seeded from the audit log) and always issue above it. Consequences: deleting rows can no longer re-link history. Rows should still never be deleted in the sheet.

**ADR-017 — Close without hiring; On hold pauses TAT; company withdrawal is not a backout** (26 Sep)
Context: positions closed by departments stayed Open because the only route was changing Approval status. Decisions: an explicit *Close without hiring* action with outcome, date, reason, requested-by and candidate handling; after switch-over, status changes only through it; **On hold pauses TAT** (hold days excluded on resume — user's choice over restart or new MRF); a live offer can be withdrawn only by Head of HR/Admin and is recorded as *Offer withdrawn by the company*, not a backout. Consequences: every closure has a reason; TAT fair to recruiters; backout rate not polluted.

**ADR-071 — A candidate's history is never deleted and everyone who opens the candidate sees all of it** (8 Nov, user decisions; schema 47)
Context: when a card was moved to another position of the MRF, its interviews, follow-ups, screenings and voice calls followed the card and the earlier position was lost; Tech and HR results on the candidate row were overwritten at each round; a re-uploaded CV replaced the earlier file. The owner asked that interviews, screening calls and other interactions stay visible whatever happens to the card.
Decision: (1) nothing is deleted by a move, reject, hold, withdrawal, backout or unlink; `Origin_Line_ID` records the position a record was created on; results per position are read from Stage_History; earlier CVs are listed in `Candidate_CVs`. (2) *History across all positions* on the profile (`apiCandidateHistory`, read only) is shown to everyone who may open the candidate, including other positions, voice calls and, by the owner's decision, voice **transcripts and recordings** (amends the Admin-only consequence of ADR-048). (3) BGV findings, unlinked CTC calculations and Drive file contents are not shown.
Consequences: more personal data is visible to more people in one place; editing of voice results stays with the people who may review the card. Rollback: redeploy the previous version; the new columns are ignored by older code.

**ADR-072 — Voice calls are placed by named people with a daily limit, a request-and-approval route and a batch queue** (7 to 8 Nov, user decisions)
Context: only the Admin could place voice calls; recruiters wanted to call their own candidates, the provider's Do Not Disturb list could not be read by the CRM, and calling candidates one by one was slow.
Decision: (1) `voice_call` is a computed permission from `Voice_Access` (Admin always; named people with a daily limit, default 20), never by role. (2) A recruiter without access can request one call with a reason; a TA Lead, the Head of HR or the Admin approves. (3) The Do Not Disturb register `Voice_DND` is the check before every call; the provider's list is copied in on request. (4) Up to 30 candidates per batch, placed by a one-minute trigger within the calling hours and a per-minute rate, through the same code as a single call so every limit applies. (5) The command center shows calls, success rate and cost (the provider's own figure if its payload carries one, else an estimate from a per-minute setting).
Consequences: calls can now be placed by people other than the Admin, so the audit and the daily limit are the controls; a batch stops on the person's limit, lost access or three failures in a row.

**ADR-083 — The Head of HR maintains the CTC rules; access to the calculator stays with the Admin** (16 Nov, owner decision; v192)
Context: the Rules and Access tabs of the CTC calculator were both behind `ctc_rules`, Admin only. The owner asked to open them to the Head of HR. The Head of HR already holds all five grantable CTC permissions in `Role_Access` (use, see all, codes, issue, approve), so nothing is needed for those.
Decision: (1) split the permission: `ctc_rules` (draft, edit, discard, activate, retire a rule version) is built in for the Admin and the Head of HR and still cannot be granted through Access; `ctc_access_view` (open the Access tab, read only) for the same two roles; `ctc_access` (change who has what, the letter-approval switch, Preview as a role) for the Admin only. (2) Because one role can now change the rules, make letters and approve them, every activation or cancellation by someone other than an Admin is e-mailed to the active Admins (official addresses), on top of the existing safeguards: a draft with a listed set of changes, a reason and a remark, an effective date that is not in the past, a version history that is never edited, and the change log.
Consequences: no second person confirms a Head of HR rule change before it takes effect (a rule that makes the Admin confirm it was offered and not chosen); either person can continue or discard the other's open draft. Rollback: remove the two permissions from the Head of HR in `PERMS_` in a release.

**ADR-082 — After a backout the same MRF is reopened, from a cutover date; existing replacement MRFs stay as they are** (16 Nov, owner decision; groundwork in v189, the behaviour not built yet)
Context: Policy 9.5 (ADR-015) closes the MRF as Replaced and raises `-R1` (a new line with copied fields, moved cards and interviews). The owner proposes to keep the MRF and update its data. A read of the 13 Nov workbook: 439 lines, 12 replaced originals and 13 replacement lines (all one step deep, only 4 still live), 11 older lines reopened the old way; a merge of the chains would rewrite about 1,500 rows in 11 sheets and change reported months.
Decision: (1) a backout dated on or after `BACKOUT_REOPEN_FROM` reopens the same line (offer fields cleared, status Open, TAT start unchanged so the clock keeps running, the original approval carries over); (2) every backout stays on record as a dated event on the candidate's card (`backoutEvents_`), because the line's single-value fields are overwritten; (3) existing replacement chains and old reopened lines are not migrated or merged; (4) the written policy clause 9.5 needs the Head of HR's amendment before the setting is filled in.
Status: **built in v191 and switched off** (the setting is empty). Consequences: until the legacy chains age out two models run side by side; the readers of `MRF.Backout_Date` (KPI backout rate, Daily review, dashboard, weekly e-mail, reassign report, BGV) move to `backoutEvents_` first (Phase 2), the reopen path itself comes last (Phase 3). Rollback: empty the setting.

**ADR-095 — The manual CV register's S. No is a field of the candidate** (9 Dec, user decision; v268)
- Context: the manual CV register must stay in step with the app. The register's rows are numbered; the app had no such number.
- Decision: (1) `Sr_No` on the candidate, carried from the register and continued automatically for new candidates; (2) one person on several register rows is one candidate holding every number; (3) the load is an Admin tool inside the app (check first, nothing overwritten, new people created without pipeline cards), not a script that writes the sheet.
- Consequence: people matched by mobile or email; a person with no contact details cannot be matched and is created and listed for review.

**ADR-096 — A card that leaves Active ends its open interviews** (11 Dec, user decision; v272)
Rejecting, holding, withdrawing or removing a card cancels every Scheduled or Panel unavailable interview of that card, whatever its slot; held interviews and recorded results are kept; reactivating does not revive them. The Daily review lists an interview as due or booked only while its card is Active. Existing leftovers are cleared by an Admin through the Data checks (`int_orphan`), never by an automatic sweep.

**ADR-097 — Chasing the HOD regularly is not a missed to-do** (11 Dec, user decision; v273)
The department's delay is shown, not charged to the recruiter, while the recruiter chases at least daily. The to-do stays open and critical until the feedback arrives; only the Missed counts (Daily review, Month table) change, and only for `hod_feedback`.

**ADR-098 — A candidate who left the pipeline is not a psychometric KPI miss** (12 Dec, user decision; v274)
The Mettl KPI counts only candidates still in play (Active, On hold or joined). Rejected, withdrawn and removed cards are excluded from both sides of the ratio.

**ADR-099 — Basic-tested Bonus / PLI are decided on Basic before the bonus** (15 Dec, user decision; v275)
When the limit is on Basic and Basic follows Total CTC, eligibility is judged on Basic without the Basic-tested items, so the calculation always settles. The final Basic may show slightly above ₹21,000 while the bonus is paid; the calculator says so in a note.

**ADR-100 — A Total CTC target fixes Basic's CTC (sheet F3)** (15 Dec, user request to match the sheet; v276)
For a Total CTC target the calculator takes "Basic as a share of CTC" from the target itself, exactly as the Excel calculator does, and searches the Gross for it. Other target bases still derive the CTC by iteration.

**ADR-101 — A person's BGV cancel is final for that candidate and position** (21 Dec; v277)
The case sweep never re-opens a BGV case that a person cancelled for the same candidate, position and type, unless the candidate returned after a backout. System cancels do not count, so backout and "no longer required" behaviour is unchanged.

**ADR-094 — The Daily log page is retired for recruiters; department feedback and remarks come from the Pipeline** (9 Dec, user decision; v266, v267)
- Context: recruiters had to log activity in My day or the Daily log although their work happens in the Pipeline, and since the funnel start date every count was already derived from it. Only Feedback from dept and Remarks were typed.
- Decision: (1) recruiters log in My day only; leads keep the page as Daily entries from Daily review; (2) the Pipeline's history supplies the feedback (Yes/No/Pending) and the remarks, pre-filled and editable; typed values win in the grid and the Daily review; (3) no data, save routine, count or KPI changes.
- Consequence: nothing typed or stored is lost; a department that confirms by email shows on the day the card moves, and the recruiter can correct it.

**ADR-093 — Add many candidates to a pipeline: one dialog, client-driven one candidate at a time, per-row results** (29 Nov, user decision; v252 onward; plan in the project: plan-bulk-add-candidates-to-pipeline.md)
- Problem: the pipeline's Add candidate added one candidate per click, and there was no way to add many from the CV bank or to drop many CV files from a computer into a position.
- Design: the Add candidates dialog has the CV-bank tab (v252: search, tick many, keep ticks across searches, add together) and the From my computer tab (v253 and v254: many files and ZIPs, one review table, save and add in one run). The page works through the list one candidate at a time (Apps Script call limit, serial sheet writes); a failure affects one row only; Stop and Retry failed.
- Server: `apiAddManyToPipeline(lineId, ids)` (max 25 per call, one result per candidate: added, already, skipped with the reason), through `once_`. Each candidate passes the same checks as the single add (`apiAddToPipelineRun_`). Archived candidates are restored when added, as before.
- Defaults chosen: 50 CVs per batch from a computer and 100 from the bank; a row is saved without review only with a name plus a mobile or an email; a duplicate defaults to "add the existing candidate"; the source list is the existing one.

**ADR-092 — AI-suggested screening questions: drafts in the editor, checked in code, built from the JD and past confirmed sets** (29 Nov, user decision; v249)
- Feature `sqgen` ("Screening question suggestions", AiSuggestQ.gs, button "Suggest more with AI" in the question editor; needs the `ai_run` permission, the master and feature switches, the JD final).
- Input: the final JD's content, the questions already in the editor, and questions the department confirmed (Final versions) on earlier positions: the same department first (up to 12 sets, 40 questions), widened to all departments when fewer than 3 same-department sets exist. No candidate data.
- Output: up to 8 suggestions returned to the editor only. Nothing is saved until the recruiter edits and saves the set (a new version) and shares it as usual; the readiness rule (ADR-091) then applies.
- Code checks before display: valid section/type/importance; copies and light rewordings of existing questions dropped (word overlap 60%); suggestions missing the details `sqLint_` requires dropped; questions about age, gender, religion, caste, community, nationality, marital status, children, disability or health dropped; never knock-out; source tagged "AI suggestion".
- Not stored in AI_Drafts (nothing is applied by the call); usage and cost are recorded by `aiRun_` as for every AI call. House-style prompt editing is not offered for this feature.

**ADR-091 — Screening questions go to the department only when every question is ready** (29 Nov, user decision; v248)
- Problem: questions arrive from several sources (typed, uploaded, AI draft, past sets) and often lack the details the assessor needs, so the AI screening result is not ready to use and the work is redone by hand.
- Rule (`sqLint_`, Pipeline.gs): eligibility and role-fit text questions need *what is required* and *what a good answer looks like*; number questions need a minimum or a maximum; yes/no questions need *what is required*; practical (P) questions are always ready.
- `apiDocShare` refuses to share a question set that is not fully ready and names the missing items. The Head of HR (or Admin) can share anyway with a reason, recorded in the version's Note with their email. Validating the department's reply is not gated (it was already shared).
- The JD & questions panel shows "N of M questions ready" and, for the Head of HR, a reason box. `pdocClient_` returns `readiness` for each question version.
- No schema change.

**ADR-090 — One busy state for every server call, and a server replay guard for create calls** (29 Nov, user decision; v247)
- Problem: many screens gave no sign that a save was running, so people clicked again and created duplicates (positions, follow-ups, uploads).
- Client (App.html `apiCall`): the control that was clicked shows a spinner and ignores clicks until the call ends; an identical write already in flight returns the same promise; a thin progress bar shows for slow calls. Read-only and quiet calls (`apiBuildCheck`, `apiSaveDaySummary`) are exempt; `data-nobusy` opts an element out; `localStorage bfcl.spin = 0` switches it off.
- Server (Once.gs `once_`): create endpoints remember for 60 s the result of the same person, same function, same arguments, and answer a repeat with it. A repeat during a running call waits up to 30 s. Failures are not remembered. If cache or lock fails the call just runs. Updates are never wrapped.
- Wrapped: apiSavePosition (new only), apiSaveCandidate (new only), apiAddPositionLines, apiUploadCv, apiUploadDoc, apiSaveObservation, apiCtcSave (new only), apiExemptionRequest, apiAddToPipeline, apiAddFollowup, apiSaveScreeningQuestions, apiSaveJobPost (new only), apiScheduleInterview.
- E2E.gs turns the guard off for its run (it repeats calls on purpose) and checks the guard itself (Q1, Q2).
- Later phases: per-screen retrofits, retire the three local `busy` helpers, CI rule for `async` handlers calling `api(` without the shared helper.

**ADR-089 — AI Recruitment: a draft-only assistant on a shared foundation, key kept in Script Properties** (23 Nov, user decision; v232 onward)
- Goal: cut repetitive HR work while the recruiter stays in control. Every AI action returns a draft that a person reviews; the AI never writes candidate data, sends a message, shortlists, rejects, hires or moves a stage, and the CRM works the same with AI off. It changes the "no AI service" stance of ADR-018 only for opt-in, reviewed drafts; the CV parser and policy search stay rule-based.
- One entrance: `aiRun_` (Ai.gs) checks the `ai_run` permission, the master switch, the emergency stop, the per-feature switch and the key, reserves the estimated cost under the script lock (monthly budget and concurrent-request limit enforced on the server), calls the Messages API, and writes the usage row. Failures are classed (key refused, no credit, rate limit, unavailable, refusal, truncated, malformed) and shown in plain words; the provider's text is never shown. Transient failures are retried twice; a refused key or a bad request is not retried. Answers are requested as structured output and validated against a schema before use; a valid shape is still only a draft.
- The Anthropic key is stored in Script Properties only (the platform has no secret manager and no runtime-updatable vault; the Sarvam voice key is kept the same way). It is read only at call time, never put in a sheet, cache, log, audit row, job payload or reply; the browser gets the last four characters and a version id. Replacing a key makes one tiny test call with made-up text first and switches only when it succeeds; a version id stops two administrators overwriting each other. Known limit: anyone with editor access to the Apps Script project can read Script Properties, and no separate encryption key is possible on this platform.
- Permissions: `ai_credentials`, `ai_settings`, `ai_prompts` (Admin); `ai_usage` (Head of HR, Admin); `ai_bulk` (TA Lead, Head of HR, Admin); `ai_run`, `ai_review` (every role except Onboarding). They are role permissions in `PERMS_`; per-person grants are not offered. Record access (own positions) is checked by each feature when it is added.
- Release plan: v232 foundation; v233 CV extraction with field-level review; v234 candidate summary and screening sheet; Stage 2 (comparison, interview questions and feedback summary, communication drafts) and Stage 3 (bulk screen, wider reports, prompt templates) later, each after the previous one has been seen live.

**ADR-088 — UI polish by the unslop guidelines: quiet labels, nothing heavier than 600, one palette** (23 Nov, user decision; v230, v231)
- The interface was audited against the unslop guidelines by Damir Sokolovsky (@heydamir, CC BY 4.0; installed as a project plugin). Result: light slop (no emoji, hype, glows or coloured shadows; one navy and steel palette with a molten accent; one font, Barlow), so the work is a polish pass: keep the palette, font, layout, the BFCL logo mark and the printable CTC letter; fix only what the audit found. Direction: exact, calm, a little industrial; the world is a ferro-alloys plant (steel, furnace, instruments); molten orange only where it matters; the stage track is the signature.
- v230: sentence case instead of uppercase tracked labels, weights capped at 600 (headings and bold text included), the focus colour from the palette, contrast of small text and of white-on-accent raised to 4.5:1. v231 (planned): one type-size scale, one radius scale and fewer pills. The spacing grid is not part of this work (owner's choice).

**ADR-087 — An interview that has already been held can be entered: a TA Lead any date, a recruiter within 72 hours** (21 Nov, user decision; v224)
- An interview dated more than an hour in the past is no longer refused. It is saved as **Held**, marked `Historic = Yes`, with no invitation, no attendance step, no panel-clash check and no to-do, and a history line "Interview recorded after it was held" naming who entered it. A TA Lead (TA Lead, Head of HR, Admin) may enter any past date after the position's MRF was received; a recruiter only up to `HISTORIC_ENTRY_HOURS` (Settings sheet, default 72) after the interview. For a further round the result (Selected, Rejected or Hold) is entered in the same save; for a Technical or HR booking the result stays with the stage move. The 72 hours limit past-dated entries only: recording the result of a round booked earlier works as before. Applies to all three booking forms.

**ADR-086 — On a split position each credited recruiter has their own Daily log row** (21 Nov, user decision; v219)
- The Daily log lists a position under every credited recruiter, with one row per person and day (the v164 split-credit rule: the position is split from `SPLIT_CREDIT_FROM` for recruiters tagged on or after it). Counts come from the pipeline by card credit; the recruiter types remarks and department feedback. Turning split credit on is the owner's decision and also changes KPI, dashboard and Daily review for tagged positions from that date.

**ADR-085 — Further interview rounds are optional bookings with their own result** (19 Nov, user decision; v217)
- A card at Technical or HR can have any number of named further rounds. They never move the stage, are never required, and their results sit on the interview record (not on the candidate's single Technical result). Leaving a round open when the card moves on is warned about, not blocked (v218; reminders, the offer to-do hold-back and a board tag also in v218). Standard route only.

**ADR-084 — A monitor KPI for Timely closure at standard days** (17 Nov, user decision; v214)
- Beside the three grade-TAT KPIs (ADR-080) a fourth row (unscored in v214, scored from v215 on Timely closure's bands until its own are saved) judges the Timely closure positions on one configurable flat number of days (default 60). It is a pilot for comparison; whether to keep the current rules, adopt the flat days, or define M-level and W-level days per person is decided after it is seen.

**ADR-080 — KPI days come from the TAT rules per grade, for all three TAT KPIs** (12 Nov, user decision; v167)
- One number of days per KPI judged W4/W5 against 20 days although their TAT differs. The TAT rules are now the single source of days for the position's TAT bar and for the KPIs; KPI targets keep only the levels counted.

**ADR-079 — A TAT KPI gives every position a result in every month it was worked on** (12 Nov, user decision; v166; supersedes the “counted once” part of the v153 rule)
- “Counted in another month” read as excluded and was not accepted. A position is Achieved or Missed each month as it stood at the month end; an unfilled position past its TAT keeps counting as a miss until it is filled; the rule applies to all months.

**ADR-078 — Split credit is date-gated and cannot change an existing figure** (10 Nov, user decision; v164)
- Credit moves from the lead recruiter to the card's recruiter (events) and to every tagged recruiter (position measures) only for positions tagged on or after `SPLIT_CREDIT_FROM`. With the setting empty, or for a position with one recruiter, every number is what it was. The team row is built from the lead cells first so a position is never counted twice.

**ADR-077 — Several recruiters per position: one lead keeps the credit for now, any tagged recruiter can work and move cards forward, the ticket shows who added the candidate** (10 Nov, user decision; v163)
- Rights are split so that rejecting, holding or backing out a candidate stays with the card's recruiter, the lead recruiter and leads, while a colleague can keep the card moving when its recruiter is away. Credit stays with the lead recruiter in v163; the user has chosen to split it between tagged recruiters in v164.

**ADR-076 — Policy answers come only from the policy text, found by search first; the AI comes after** (9 Nov, user decision; v162)
- Policies are retrieved, not trained: the app finds the passages and shows them. v162 has no AI. When an AI answer is added (v163) it may use only the passages found, must cite them with a verbatim quote that the code checks, and must refuse when the passages do not cover the question.

**ADR-075 — Check-in calls are planned as versioned data first; a call only drafts, a person confirms** (8 Nov, user decision; v161)
- The timeline, the questions and the facts to tell are rows in `Checkin_Plan`, not code, edited by the Head of HR or the Admin as dated versions with a reason. v161 only plans and shows the dates; nothing is called. Calls will later draft a Followup for the recruiter to confirm (never set the risk or move a stage), and the plan can never contain pay or terms.

**ADR-074 — A candidate who says "do not call me again" goes on the Do Not Disturb register at once, and the register check cannot be switched off** (8 Nov, user decision; v160)
Context: a spoken "do not call me again" was filed as `not_interested`, which only made a to-do, so the next batch or call could ring the person again, and an Admin setting could switch the register check off.
Decision: when a result is recorded, the number is added to `Voice_DND` (source *Candidate opted out*) if the agent's disposition is `do_not_call` or the candidate's own transcript lines contain a do-not-call phrase; the cards show a badge and a banner with the reason; the Admin can undo it with a reason; the register is always checked before a real call.
Consequences: a wrong match blocks a candidate until the Admin undoes it; protection starts when the result is read (up to the 30-minute job), so a call placed in between can still go out; the agent needs a `do_not_call` disposition in its post-call analysis for the label path, and the transcript scan covers the gap until then.

**ADR-073 — A recorded joining date can be corrected by the Head of HR or the Admin** (7 Nov, user decision)
Context: a joining date entered wrongly could not be changed once recorded, because the card and the position are locked after joining.
Decision: permission `correct_data` (Head of HR, Admin) allows `apiCorrectJoiningDate` (§9): the date is changed on the position and the card together, with a reason, the TAT is recalculated and the change is audited.
Consequences: reported TAT and joining counts can change for the month of the corrected date; the change log shows who changed it and why.

**ADR-070 — The approved manpower plan is kept as dated revisions, separate from the imported headcount** (7 Nov, user decisions; schema 46)
Context: the approved numbers lived in `Org_Manpower` and every import replaced them, so HR could not maintain the budgeted plan in the app and a re-import would erase any change.
Decision: `Org_Plan_Revisions` and `Org_Plan` hold the plan (full copy per revision; one Active, one Draft). Existing headcount stays an imported snapshot. Editors are Head of HR and Admin (`org_manage`). Every change is a revision with reason, approver and effective date; activation is conflict-checked against the revision the draft started from. Detail is approved headcount by department and grade only; no cost or monthly phasing yet.
Consequences: a re-import never changes the plan; differences are reported and a draft can be started from the report. Each revision adds about 320 rows (an archive can follow if needed). Plan edits change grade cover and may close or open substitutions; notes that no longer apply are listed for closing, as before.

**ADR-046 — A seat filled at another grade of the same band counts as covered, not vacant; upgrades keep a note** (7 Oct, user decisions)
Context: HR often fills a vacancy by hiring in a neighbouring grade. Per grade this showed a vacancy and an over-strength at once and prompted unnecessary MRFs (Report_4: 617 gross vacant against 410 after cover).
Decision: cover is computed inside one department and one pay band, nearest grade first, and only the residual vacancy and excess use warning colours. Substitutions are shown neutrally, listed in a Grade mix monitor, and an upgrade keeps a one-line note with approver and review date (Head of HR, Admin). Monitoring is count-based; a budget CTC per grade table is left for later.
Consequences: the vacancy figures drop against the per-grade view while net vacancy (315) is unchanged; bands are a constant (`ORG_BANDS_`); notes must be reviewed by date; a hire in a covered grade is flagged as "check before hiring".

**ADR-050 — The recruiter chooses the questions before each call; the agent asks only the numbered list it is sent; a recruiter's click may complete the screening from a call** (10 Oct, user decisions)
Context: with a fixed standard section in the agent and a cap on role questions, a position with 17 or 18 confirmed questions got a few of them, and recruiters would have had to re-ask by phone. A call result that only a recruiter can re-read adds work instead of removing it.
Decision: from agent version 5 the agent has no questions of its own. The call-plan desk lists every confirmed question with a tick box, order, spoken wording and a time estimate (warning above 12 questions or 8 minutes); the CRM sends exactly the ticked questions, numbered, and the answers come back as Q1..Qn. Unticked questions stay on the recruiter's list. ADR-045a is relaxed: a call result may complete the screening only after a recruiter confirms it (next steps: ratings from the agent's post-call step, one-click confirm). First languages: M1 to M3 start in English, others in Hindi; the agent follows a candidate who switches language (language settings, per-call start language, or one agent per starting language).
Consequences: the cap on role questions no longer applies to version 5 and later; versions 4 and earlier keep the old behaviour; fatigue is handled by the warning and by one polite offer to finish when a candidate must leave.

**ADR-049 — The voice agent asks standard questions itself and the position's role-specific questions from the CRM; the CRM reads the agent's own answer lines** (10 Oct, user decision)
Context: the agent's prompt had the questions and the role ("HR Executive") written in, so every call asked HR questions; a call for another role was marked not qualified on them. The agent already extracts answers after each call into output variables.
Decision: the prompt keeps a standard set (education, total and relevant experience, current role, current and expected CTC, notice, location and relocation) and takes the role questions from a variable. The CRM sends the position's confirmed questions that are not standard topics, numbered, in priority order up to a limit (default 6), never with the required answer, pass mark or knock-out flag; the exact plan is saved on the call. `screening_answers` comes back as LABEL: answer lines (standard labels, Q1, Q2…); the CRM matches them to the confirmed questions, normalises numbers, days and yes / no, scores them with the existing scorer and shows them in a review table. The agent reports what happened on the call, not suitability.
Consequences: wording is not guaranteed (only the greeting is spoken verbatim), so coverage is checked after the call and unasked questions are left for the recruiter; this workspace allows a single prompt state only; unreadable answers are shown for the recruiter to rate, never guessed.

**ADR-048 — Voice call results come back through a separate webhook receiver that can only write one inbox sheet** (10 Oct, user decision)
Context: the provider POSTs each call's result (attempt_id, status, duration, interaction_id, final agent variables, transcript, our metadata) to a public address; the CRM web app is sign-in only and must not be opened to the public.
Decision: a separate tiny Apps Script project (`docs/voice-webhook`, deployed "Anyone") checks a secret in the address and appends one row to `Voice_Inbox`; the CRM matches rows to calls (our `call_id` in the webhook metadata, else the `attempt_id`) and records outcome, length, transcript and the agent's variables; answers fill a DRAFT screening only for variables named like a question id. Repeated deliveries are ignored.
Consequences: whoever holds the address can post a result, so the secret is rotated by changing the property; transcripts are personal data; they were Admin-only at first, and since 8 Nov 2026 (user decision, §8.9) they are shown in the candidate History to everyone who may open the candidate; the provider documents no signature, so the secret in the address is the only check.

**ADR-047 — Blue-collar (W, T) hiring uses a fast-track route that skips stages rather than removing them** (9 Oct, user decisions)
Context: for helpers and ITI trainees the multi-stage process is slow; the real process is call, send to the department, written confirmation, hiring confirmation by the onboarding team, onboarding.
Decision: reuse the 11 stages and skip the unneeded ones on fast-track positions; gate the hiring on the department's written confirmation file; short W document pack; new Onboarding role limited to the last three stages; levels configurable.
Consequences: reports, history and KPIs keep working; the fast-track time-to-hire needs its own definition (later phase).

**ADR-045 — The organogram is a separate structure mapped to the existing departments; headcount is an imported snapshot** (7 Oct, user decisions)
Context: HR defined a new structure (16 divisions, 59 departments, grades M / W / T, division heads and HODs) and an Approved vs Existing Manpower report, while positions and candidates carry the earlier 85 department names.
Decision: keep `M_Departments` and `MRF` untouched; add `Org_*` sheets and a mapping from each CRM department to a new one. Existing manpower is imported from the HR report as a dated snapshot (replace on each import), not typed in; open positions are joined live through the mapping. Everyone signed in can view; `org_manage` (Head of HR, Admin) imports and edits.
Consequences: no migration of positions; a department missing from the mapping blocks the import and shows as a warning; the snapshot ages until the next import; HODs on the organogram are not yet synchronised with the HOD contacts used for task messages. Amended v243: a wrongly entered name can be corrected by the admin; the correction rewrites every stored copy. **Superseded in part by v244:** the owner decided on one list. The admin runs a one-time switch-over that moves positions, candidates and BGV cases onto the organogram departments (this is the migration ADR-045 avoided), after which `M_Departments` is no longer read and the HOD contacts for task messages are the organogram HODs.

**ADR-045a — A voice agent places the first screening call; admin-only while it is tested; the CRM never completes the screening from a call** (8 Oct, user decision)
Context: the first screening is a phone call asking the position's confirmed questions. A voice-AI service can place it. Calling candidates sends their first name and number to an outside service (Policy §19, DPDP).
Decision: permission `voice_agent` (Admin only, never grantable); instant outbound, one call at a time, from a button on a pipeline card; the Do Not Disturb list is checked before every call and a number on it is never called; the agent is told the candidate's first name, the position, the company and the confirmed questions only (no CV, salary or other details); the API key lives in Script Properties and is never sent to a browser or written to the change log; answers come back as a **draft** screening for the recruiter to check, never a completed one and never over a completed one.
Consequences: scaffold first, then the call itself (written from the provider's own request example, the documentation host being blocked in the build session); the Do Not Disturb check and the return of results wait for their API details. Calling out needs the script's external-request permission, which makes every user re-approve the app once. How results arrive (a message from the provider, or fetched afterwards) decides whether a separate public web address is needed. Gender, location and resume highlights are not sent to the agent.

**ADR-044 — A rule-based CV profile (history, checks, skills with evidence) is kept per candidate; protected characteristics are never read** (5 Oct, user decision "start with A")
Context: the parser filled 13 form fields only. Recruiters also need the employer-by-employer history, education, certifications, languages, links, and checks for gaps and short stays, in a form that can go to Excel. An AI service was assessed again and not chosen (ADR-018; Policy §19 and DPDP).
Decision: extend the pattern-based parser; store the extracted facts as JSON per candidate (sheet Candidate_Profiles) and calculate the checks on every read, so a recruiter's correction updates them. Facts the parser is unsure of are marked "check"; absent facts are "Not Found". Date of birth, age, gender, marital status, religion, nationality and photos are never extracted or stored. The summary is written from facts only and says it is not an assessment.
Consequences: accuracy depends on CV layout (dated jobs in a clear Experience section work best; table or two-column layouts may need correcting); a recruiter reviews and saves, which marks the profile reviewed and protects it from being overwritten; matching a CV to a JD (phase A2) and an optional AI layer (option B) build on the same stored facts.

**ADR-018 — Free rule-based CV parser with browser OCR; no AI service for now** (26 Sep)
Context: a Gemini-based parser (multi-key rotation) was assessed and parked; the user asked for a lightweight parser, ideally free. Free AI tiers may use submitted data (conflict with Policy §19 and India's DPDP Act); paid AI needs billing, keys and a documented data-sharing decision. Decision: option A — text extraction in the browser (pdf.js, JSZip, Tesseract.js OCR), pattern-based parsing on the server, human review before save, and a measured pilot (30–50 CVs) before considering a hybrid "Improve with AI". Consequences: zero cost, no data leaves Google/the browser; weaker on name/company/designation for unusual layouts — measured via the accuracy report.

**ADR-019 — Scale: server-side search, archive at 180 days, talent pool** (26 Sep)
Context: 2,000–5,000 CVs expected in months; the Candidates page downloaded everything (450 KB at 1,087) and ~26 places read the full sheet. The "1,000 rows" figure was only a read-strategy switch, not a limit. Decisions: paged server search; slim cached index; archive inactive candidates (no activity for 180 days and no active/on-hold card) to a separate sheet and folder, still visible to duplicate checks, restorable; CVs can be kept without a position and suggested for positions. Consequences: normal processing unaffected by old CVs; duplicate detection covers the archive.

**ADR-020 — Daily-log edits only on the day saved** (25 Sep)
Decision: recruiters edit their own entries only on the day they saved them; leads correct later. Consequences: stable daily figures; corrections are visible and attributable.

**ADR-021 — Four roles (a fifth, Onboarding, was added with ADR-047) with named permissions; no user deletion; automatic access** (26 Sep)
Decision: Admin, Head of HR, TA Lead, Recruiter; ~60 role checks replaced with named permissions mapped in one place (`PERMS_`), tested per role; Admin → Users with automatic sharing/unsharing of the database and CV folder, guards (self, last Admin, unique and non-renamable recruiter names, reassignment on deactivation) and full audit. TA Lead edits all positions (user decision). Consequences: least privilege; role changes take effect immediately; access no longer depends on running a script by hand.

**ADR-022 — Two TAT clocks** (26 Sep)
Context: Policy 20.1 measures from MRF approval; the team measures recruiters from assignment. User decision: *keep the assigned date for recruiters and MRF approval for TA Lead and Head of HR.* Decision: every position computes a Recruiter clock (stored; recruiter views, KPIs) and a Position clock (calculated; leadership views, Overview, weekly email); leads' lists show the Position clock; the form shows both. Consequences: no argument about "whose TAT"; stored columns unchanged for compatibility.

**ADR-023 — Versioned, effective-dated TAT rules with mandatory impact preview** (26 Sep)
Context: TAT days were one number per grade applied to past and present alike; W1–W3 were 50 days against the policy's 20. User decisions: rules configurable per level and **by period** (e.g. January ≠ February); on save choose "from an effective date (past unchanged)" or "recalculate everything"; W1–W3 = 20; calendar days; notice adds only days above 30; T/T1–T4 = 20 configurable; W and T stage timings start the same as M. Decision: `TAT_Rules` sheet of versioned rows; lookup by each clock's start date; superseded rows kept; preview required before save; stored TAT recalculated on save; M_Grades mirrors today's values. Consequences: history can be preserved or deliberately restated; the W1–W3 correction as seeded restates 11 past/open results (reversible).

**ADR-024 — Panel master with aliases; unavailability as date ranges** (23 & 26 Sep)
Decision: `M_Panel_Members` seeded from interviewer names with aliases merging spelling variants; panel selection by dropdown; unavailability as full-day ranges (≤ 90 days) or part-day slots, checked when scheduling. Consequences: consistent names; leave spanning days is respected.

**ADR-025 — Recorded dates win; BGV "initiated within 3 days"** (26 Sep)
Context: J00075's BGV started on time but was typed later and showed as missed; the form and KPI required BGV *before* the offer, contradicting Policy 9.1.1. Decision: Missed lists judge by the date entered; BGV compliant if initiated ≤ offer + 3 days; field relabelled "initiated on". Consequences: KPIs match the policy.

**ADR-026 — Scorecard corrections** (26 Sep)
Decision: cards removed as *linked in error* count for nothing; a lead's backward move never counts and cancels the forward moves it undid, even on earlier days. Consequences: corrections don't inflate or double-count recruiter figures.

**ADR-027 — KPI interpretations** (23 Sep; assumptions stated to and accepted by the user)
Timely closure uses a flat **60 days** for all levels (with the notice exemption); M-level fulfilment uses **50 days**; a position is "targeted" in the month its TAT deadline falls or when filled; **Manager & above = M1–M4**; BGV "0 for <1" read as "0 for more than 1"; offer backout rate shown as % until scoring bands are given; compliance KPIs scored from `KPI_CAPTURE_FROM`.

**ADR-028 — Minimal browser storage** (25–26 Sep)
Decision: nothing personal is stored in the browser; the only `localStorage` item is the side-panel preference (`bfcl.rail`). Consequences: no candidate data left on shared PCs.

**ADR-030 — JD Master as a governed, versioned library imported from the workbook** (27 Sep)
Context: the JD Library workbook is formula-driven and person-edited; the JD engine needs one authoritative, auditable source that learns from department input. Decision: import into `JDM_*` sheets through the app (browser-side parsing, staged server import, validation with blocking errors vs warnings, library versions); sign-off and edits happen in the app with audit; re-imports preserve app-side work; Policy Appendix F experience minimums override workbook norms. Consequences: the workbook can keep evolving and be re-imported without losing sign-off; the Excel file stops being the operational source.

**ADR-031 — Each navigation renders into a fresh container** (27 Sep)
Context: a page that was still loading (e.g. the Overview's to-do strip and alerts) could write into the next page after the user navigated away. Decision: the router creates a new inner container per navigation; late writes from an abandoned page land in a detached element. Consequences: no cross-page leakage; no change to individual pages.

**ADR-032 — The Recruitment Policy supersedes the library on experience; competencies follow the framework** (27 Sep, user instruction)
Decision: experience is always at least the Appendix F minimum (designation-aware for M5), applied on display, in norms, on save and in pool suggestions, without altering the imported source text; competency requirements come only from the Skill Competency Framework, and competency-department confirmation is refused where the framework has no requirement at the grade. Consequences: JDs built in phase 2 cannot ask for less than the policy or state competencies outside the framework; 89 profiles show a raised figure; 151 unlinked and 37 cross-department skills are visible for review.

**ADR-033 — JD Maker composes, it does not invent** (27 Sep)
Context: the library is white-collar heavy and department JDs vary; a generated JD must not borrow the wrong trade's duties or state requirements below the policy. Decision: rank library profiles by department, designation and grade with a minimum evidence rule; workmen use a profile only for the same department, band and trade; duties are reused only within the same band family and flagged when re-levelled; competencies come from the framework at the position's grade; experience follows ADR-032; every gap (unmapped department, no profile, inferred qualification, HOD confirmations) is shown as a flag rather than filled silently. Consequences: some JDs (notably workmen) start as standards plus HOD-supplied duties; nothing in a generated JD is unexplained.

**ADR-043 — BGV files live in restricted per-recruiter Drive folders; retention is purged by the Admin; access and changes are auditable** (2 Oct, user decisions from the BGV plan)
Context: BGV reports hold sensitive findings and had been saved in the shared CV folder. The plan keeps reports 3 years and non-joiners' data 6 months, with findings visible only to the owner and the leads.
Decision: files sit in a folder outside the shared one with one sub-folder per recruiter, kept right by a nightly sync; due cases are purged by the Admin on request (never automatically), keeping the case row for statistics; file views and changes are logged and exported by the Head of HR and Admin.
Consequences: a new recruiter's first upload needs the sync (nightly or the button); purge is irreversible apart from the Drive bin; Drive's own owner/Workspace admin can still see files.

**ADR-042 — BGV is tracked as cases owned by the position's recruiter; the Head of HR decides discrepancies** (1 Oct, user decisions)
Context: BGV lived as two dates and two files on the position, with no status after "initiated", no vendor tracking, no result handling and no consent record. A separate BGV team was considered; the user decided there will be none and every recruiter is responsible. Decision: one case per hire and type (previous employers, current employer), opened automatically at Offer / Joined, owned by the position's recruiter, with checks, vendor and reference, consent gate, timeline, outcome, and the Head of HR's decision on discrepancies; the BFCL recruiter coordinates vendors; status visible to all, findings and files only to the owner and leads; rules (scope, deadlines, limits) versioned in BGV_Rules; the position's BGV dates mirror the cases so the KPI and to-dos are unchanged until a later phase moves them. Consequences: accountability stays with recruiters and is visible to leads; no new role; the KPI remains the recruiter's start-on-time measure; new measures are monitoring only for now.

**ADR-041 — CTC calculator access is configured per role; approval of letters is optional** (1 Oct, user decisions)
Context: the calculator starts Admin-only but must be opened to other roles without a code release, with control over what each role can do, a way to check what they will see, and an optional check before a letter leaves the building. Decision: five grantable permissions (`ctc_use`, `ctc_view_all`, `ctc_codes`, `ctc_issue`, `ctc_approve`) stored by role in `Role_Access` and merged into a user's permissions on every request (`effectivePerms_`); `ctc_rules` and the Admin role cannot be changed there; every change needs a reason and is audited; "Preview as a role" renders the page from the role's permissions without acting as that role; approval is a setting, off at launch, where makers submit and approvers issue or return with a note. Grade presets for people without `ctc_codes` were not built: they follow the rules' preselected options, and the Admin can give `ctc_codes` to a role that needs different structures. Consequences: access changes need no deployment; the first load after a grant takes up to 5 minutes to reach every user; a role granted `ctc_codes` can make any structure the rules allow.

**ADR-040 — CTC rules are versioned data run by one shared engine** (30 Sep, user decisions)
Context: salary structures were worked out in an Excel sheet with a helper Solver tab; the calculator must look professional, be used first by the admin only, and any change to the logic must record who, when, the reason and a remark, with history kept. Decision: only the "CTC Calculator" sheet is reproduced; the logic is stored as JSON versions in `CTC_Rules` (never overwritten; reason and remark required), built from a fixed set of item kinds so the admin can change rates, caps, slabs, amounts, labels and notes but not type free formulas; one self-contained engine runs on the server and is embedded in the page; Employee Code is dropped and Name, Grade and Designation are optional; access is by named permissions (`ctc_use`, `ctc_rules`, `ctc_view_all`), Admin only at launch; letter language is English, Hindi or both, chosen per letter; approval before sharing is off at launch. Consequences: figures on screen and on the server cannot differ; a new *kind* of rule needs a code release; later phases add letters, saved calculations and re-runs, the rules editor and role access settings.

**ADR-039 — TAT exemptions are requested, approved by the Head of HR, and apply per reason** (30 Sep, user decisions)
Context: the only exemption was the automatic notice extension, typed by recruiters without proof; nothing let the Head of HR grant time for causes outside the recruiter's control, and the KPI ignored on-hold days while the TAT screens excluded them. Decision: recruiters and TA Leads request extra days or a paused date range with a reason, remark and proof; the Head of HR or Admin (`tat_exempt`) approves, rejects, grants directly or revokes; each reason says whether it changes the recruiter clock and KPI and/or the position clock, copied at decision time; the notice extension stays automatic but needs proof and can be rejected; the KPI excludes hold days and applies recruiter exemptions; a closed position's exemptions lock 5 days after its closing month (Admin can still correct). Consequences: one calculation (`tatClock_`) feeds every screen and the KPI; pending, rejected, withdrawn and revoked requests have no effect; past KPI months with on-hold positions improve slightly.

**ADR-038 — A grade and a designation are separate; documents use the position's own designation** (29 Sep, v62, user decision)
Context: each grade carried one free-text label ("M6 — Engr/SE, Officer/Sr Officer") shown in the grade dropdown, and the JD printed the grade's generic description, so a JD for an HR Officer read "M6 – Officers/Engineers". One grade holds many designations. Decision: `M_Designations` holds one row per designation per grade; every position stores its own `Designation`; the position form lists only the chosen grade's designations; the JD Grade cell shows "grade – the position's designation" and never the grade's list; rules that read the title (M5 Junior Manager experience, shift questions) use designation and position title together (`lineTitle_`). Migration seeds designations by splitting the old labels and fills a position's designation only where its title names exactly one. Consequences: grades and designations are configured separately in Admin; renames flow to positions; existing JD files already saved in Drive keep their old wording until regenerated; positions whose title matched no single designation need one picked.

**ADR-037 — Screening is structured, scored the same way for everyone, and kept per candidate** (28 Sep, v53, user process)
Context: screening answers were free text with no link to the JD, no judgement and nothing the HOD could compare. Decision: questions are drafted from the final JD with requirements, importance and knock-outs; answers are rated (automatically where objective); one transparent weighted score and band; the answered sheet and CV go to the HOD together; every screening is kept with the exact question version. PDFs are built in the browser (jsPDF) so they can be tested end to end; attachments are downloaded because Outlook web links cannot carry files. Consequences: recruiters must complete a screening before Screened; HOD contacts need emails for pre-addressed mail; old free-text answers remain for earlier candidates.

**ADR-036 — JD and screening questions are versioned and validated with the department before posting** (27 Sep, v52, user process)
Context: the CRM recorded only end dates, a replaced JD file erased the proposal, and posting was possible without a validated JD or questions. Decision: every JD and question set is a version with a status and share/reply record; the confirmed dates are set only by the department's validation; all existing ways of attaching a JD create versions; posting is gated with a recorded Head of HR override; a JD revision reopens the questions and flags live posts. Consequences: full audit of what was proposed, changed and approved; recruiters can no longer type a confirmation date; the E2E and click-through tests follow the real flow.

**ADR-035 — JD library cells are written as text where Sheets could reinterpret them** (27 Sep, v50)
Context: `setValues` parses strings like typed input; experience ranges in `JDM_Grades` became dates, corrupting the Norms page, grade-norm experience in the JD Maker and the policy comparison. The test mock did not model this, so all tests passed. Decision: a single guard (`jdmSafeText_`) on every `JDM_` write path (staging, library replace, department map, bulk sign-off edits, generic insert/update) plus a read repair (`jdmUndate_`) for already-converted cells; the test mock now strips a leading apostrophe like Sheets and a dedicated test reproduces Sheets' date coercion. Consequences: library text is stored as written; other CRM sheets are unchanged (their dates are real dates).

**ADR-034 — Generated JDs are versioned app records; the Word file is built in the browser** (27 Sep)
Decision: each save creates a new version in `JDM_Drafts` with the composed content and flags, attaches the file to the position and stores it in the JD folder; library imports never touch this sheet (`JDM_NOIMPORT_`: Dept_Map, Import_Log, Drafts). The Word document is generated client-side (docx library) so the server stays within Apps Script limits. Consequences: full history of what was generated from which profile; the browser needs the CDN library on first use.

**ADR-029 — Release safety** (ongoing)
Decision: every patch is checksum-verified before and after; unchanged files are verified too; each release passes the full suites and a 48-step browser click-through twice; the served page is compared with the source; new server functions are introduced tolerant of Google's propagation window (v25 lesson). Consequences: 46 releases without data loss; one rolled-back release (v25).

**ADR-051 — A backout can be reversed by the Head of HR or Admin while the replacement MRF has no offer** (16 Oct)
Context: candidates sometimes confirm they will join after backing out; a backout closes the MRF as Replaced and raises a replacement, so the card could not be restored. Decision: a reinstatement on the same MRF, allowed only when the replacement holds no offer or joining; the replacement is removed and its cards move back; the history keeps both events and the KPI no longer counts the reversed backout. Consequence: if the replacement already has an offer, the Head of HR must resolve that first.

**ADR-069 — A BGV held up by the former employer's release is excluded from the KRA and monitored** (5 Nov, v158)
Context: a former employer releases the data (experience letter) 40 to 45 days after the employee leaves; the employee joins meanwhile, so the current-employer BGV, due within 2 days of joining, cannot be started and counted as a miss against the recruiter (Oct 26: two misses). The owner decided it must not affect the KRA but must be watched closely, approved by a TA Lead or the Head of HR, and must escalate (not count again) when the 45 days pass without the letter.
Decision: (1) New `BGV_Cases` columns (schema 45): `Dep_On`, `Release_On`, `Excl_Status` (Requested, Approved, Rejected, Ended), `Excl_Note`, `Excl_Req_By/At`, `Excl_By/At`. (2) `apiBgvExclRequest` (case owner or lead; current-employer case, open, employee joined, departure not in the future, release 30 to 90 days after it, default 45; remark of 10+ characters) and `apiBgvExclDecide` (lead only: Approve, Reject, Revoke; reject and revoke need a reason); each writes the timeline and audit. (3) `bgvExcl_`: approved exclusion of an open current-employer case; `bgvHold_` treats it as a hold until `Release_On`, so the tracker shows "Excluded from KRA", the warning is grey until the date and Red after it, the pending block lists it and the weekly e-mail counts it. (4) The BGV KPI does not judge the current-employer start of a position whose current-employer case has an approved exclusion (the previous-employer test still counts); the exclusion stands until a lead revokes it, so a check started late after the release is not a miss; the drill-down lists it as excluded with the expected date. (5) New to-do `bgv_release` for the recruiter from 5 days before `Release_On`, critical once it has passed; the other BGV to-dos of the case stay quiet. (6) Admin check "BGV excluded from the KRA past its release date" and the weekly e-mail line.
Consequences: reported BGV months change only where a lead approves an exclusion. An exclusion can hide a real miss, so it needs a lead's approval, a reason and an expected date, escalates when overdue and is visible in the drill-down and the data check. Rollback: redeploy the previous version; the new columns are ignored by older code.

**ADR-068 — M-level fulfilment on positions worked on** (5 Nov, v157)
Context: after Timely closure moved to (worked on − missed) ÷ worked on (ADR-065) the owner confirmed it worked and asked for the same logic for M-level fulfilment.
Decision: `KPI_WORKED_BASIS_` = Timely closure and M-level; `finish()` computes their % on positions worked on and returns `missed`; the screen, e-mail and preview already key on `missed`. W-level stays on joined on time ÷ due. Worked on, missed and not-yet-due mean the same as in ADR-065.
Consequences: every reported month of M-level and its score changes (it rises where positions were worked on without being due); a miss counts once, in its due month. Rollback: redeploy the previous version.

**ADR-067 — No proof is required for a notice beyond the grace** (5 Nov, v156)
Context: since v151 the notice beyond 30 days is always exempt and cannot be rejected, but saving a position with such a notice still demanded a proof document, and an Admin check listed positions without one. A user asked why an "exemption" was being requested: none is, the extension is automatic.
Decision: (1) `apiSavePosition` no longer refuses a notice beyond the grace without proof; a changed notice still clears the Head of HR's check. (2) The proof upload stays, as optional; Verify no longer needs a file. (3) The Admin check "Notice beyond the grace without proof" is removed. (4) New Admin check "Expected joining later than offer + notice" (offered position whose expected joining date is more than 14 days after offer date + notice days), which catches a wrong notice or date.
Consequences: nothing stored changes; a wrong notice value is now caught by the new check and the optional verification. Rollback: redeploy the previous version.

**ADR-066 — A joined position keeps its TAT start; a replacement inherits the original's exemptions** (5 Nov, v154)
Context: the independent review of the October Timely closure found two ways a position's allowed time could be wrong. (1) Changing the recruiter on a position that had already joined reset its assigned date to today, after the joining date, so days taken became 0 and it counted on time. (2) A replacement after a backout keeps the original TAT start (policy 9.5) but approved exemptions are stored per Line_ID, so it lost the original's exemptions and could fall due too early. Owner chose to fix both.
Decision: (1) `assignDates_` leaves Assigned_On unchanged when the position has a joining date; the position form says so. The existing data check "Joining date before offer, MRF or assigned date" already lists any position whose assigned date is after its joining date. (2) `exemptIndex_` gives each replacement the approved exemptions of its Parent_Line_ID chain (days and pauses, both clocks); the original is Replaced and not counted, so nothing is counted twice. Pending requests are not carried over.
Consequences: reported months can change for replacements whose original had approved exemptions (they get more time). Nothing stored changes. Rollback: redeploy the previous version.

**ADR-065 — Timely closure on positions worked on; a position not yet due is not a miss** (5 Nov, v153)
Context: the live scorecard showed Timely closure for October as 91.4% (53 on time of 58 due) with "53 of 95 worked on". The owner said it should be 94.73%, which is (95 − 5) ÷ 95: of the 95 positions worked on in October, 5 missed the TAT. The rule since v123 was on time ÷ due; v124 had listed the worked-on basis as an option not taken. While checking, the current month was found to count positions that are not yet due as misses (November 12/22, M-level 3/12, W-level 5/12), against the documented rule that only overdue positions are misses.
Decision: (1) Timely closure % = (worked on − missed) ÷ worked on × 100, where missed = due − on time (`finish()` in `computeKpis_`); num and den keep meaning on time and due, so the reconciliation and every reader of them still hold; the cell carries `missed`. Owner: Timely closure only; M-level and W-level stay on time ÷ due. (2) `kpiDue_` marks a placement `notDue` when nobody has joined and its due date is today or later; it is left out of num and den, kept in the worked-on count, and listed in the drill-down and a new reconciliation bucket "Not yet due" (all three TAT KPIs). (3) The reconciliation places a position that can count exactly as the scorecard does (`kpiWorkedIn_` and `kpiDue_`), so its rows add up to the worked-on count. (4) The KPI result cache also keys on today's date. (5) The screen, the weekly e-mail and the KPI targets preview show Timely closure as "94.7% (90/95 worked on)".
Consequences: every reported month of Timely closure and its score changes (it rises wherever positions were worked on without being due). A position that missed counts as a miss once, in its due month; a position still open after its due month counts as worked on without a miss in later months, as the owner's figure implies. The current month of all three TAT KPIs leaves out positions not yet due. Rollback: redeploy the previous version; nothing stored changes.

**ADR-064 — An offer within the TAT runs the notice from the offer** (5 Nov, v152)
Context: the M-level drill for October listed positions the recruiters said should not fall in October: positions offered well within the TAT whose candidates were serving a notice. Today's rule adds only the notice beyond the 30-day grace to the allowed days and counts the time from the TAT start, so an in-time offer with a long notice could still fall due before the candidate could join. The owner decided: (1) keep the month placement (a position counts in the month it falls due, or the month it joins if that is earlier); (2) judge by joining, with the notice clock running from the offer; (3) keep the TAT start order; (4) a replacement after a backout keeps the original start (policy 9.5).
Decision: (1) One pure rule, `tatAllowed_` (Tat.gs), used by both TAT clocks (`tatClock_`), the three TAT KPIs (`kpiDue_`, so also "worked on" and the reconciliation) and the client copy `tatAllowed` used by the position readout. (2) Offer deadline = TAT start + target days + approved exemption days + on-hold and paused days. An offer sent (`Offer_Sent = Yes`) on or before it makes the due date the later of today's due date and the offer date + the full `Notice_Period_Days`; otherwise today's due date. Allowed days = due − start − on-hold − paused; days taken and the result are worked out as before. (3) The rule never gives less time than today's, so no position becomes late because of it; at most it adds the grace (30 days) to today's due date for a notice above the grace, or the notice itself for a shorter one. (4) The drill-down and the position readout state the reason; `computeTat_` also returns `Notice_From_Offer` / `Pos_Notice_From_Offer` (the offer date when the rule applied). (5) Nothing stored changes shape; the stored TAT columns follow on the next save and the nightly recalculation, and the KPI cache is keyed by the build number.
Consequences: reported months change for positions offered within the TAT whose notice runs past today's due date: they move to a later month (or to their joining month) and an in-time join is now on time. An offer date entered too early would give extra time; the reason text makes it visible and the offer date is already validated. Rollback: redeploy the previous version; nothing stored is changed.

**ADR-063 — A notice beyond the grace is always exempt** (5 Nov, v151)
Context: a notice period beyond the 30-day grace is added to the allowed days (a 60-day notice adds 30: M-level 50 → 80), so the TAT is not affected by it. Two things could still switch that off: the Head of HR's "Reject extension" (the notice then counted against the recruiter) and the "Notice exemption: No" column of a KPI target row. The owner's rule: notice periods beyond 30 days are exempt and the turnaround time is unaffected, with no exceptions, for the recruiter TAT, the position TAT and all three TAT KPIs, and recalculated from the beginning.
Decision: (1) `noticeExt_` returns notice minus the grace (never below 0) whatever the status; the client's live TAT readout uses the same rule. (2) `kpiTargets_` reports every target as notice-exempt and `kpiDue_` always adds the notice; the sheet column is no longer read and the KPI targets screen has no switch (it says notice is always exempt). (3) `apiNoticeExtDecide` accepts Verify (needs the proof) and Reset (clears an old rejection) and refuses Reject; the screens show an old rejection as "no effect" with a button to clear it. (4) The Admin data check "Notice beyond the grace without proof" now also lists positions whose notice had been rejected. (5) Nothing stored is changed: the TAT and KPI figures are calculated live, so every reported month is recalculated at once (the KPI and day caches are keyed by the build number).
Consequences: figures change only for positions whose notice was rejected, or whose target row said not exempt; with the default data (all targets Yes, nothing rejected) nothing moves. The grace itself stays per TAT rule level (30 by default, TAT rules screen); this change does not alter it. Rollback: redeploy the previous version; the stored rejections and the sheet column are intact.

**ADR-062 — Offer backout rate: backouts ÷ positions worked on in the month** (5 Nov, v150)
Context: the KPI divided the backouts of a month by the offers made in the same month, which compares two different groups of positions and swings with how many offers happen to fall in the month. The owner's formula is (candidates who backed out ÷ positions worked in the month) × 100, and confirmed that the denominator is positions (not CVs), that a backout belongs to the month of its date and the position's recruiter, and that earlier months use the same definition.
Decision: the denominator is the existing, tested "positions worked on in the month" count (`kpiWorkedIn_`; the figure shown under Timely closure and reconcilable by hand with "Where are all the positions of this month?"), counted once per workable position and month in the same pass; the numerator is unchanged; the offers-made count is removed. The drill-down lists the backouts and states the denominator, with a button to the positions worked on. Still not scored.
Consequences: the figures of every month from Apr 2025 change (the KPI is not scored, so no score moves). The rate is smaller than before because the denominator is larger. A backout in a month with no position worked on shows the count and no rate. A backout is on a position that becomes Replaced, which is not counted as worked on today; the replacement position carries the vacancy. No schema change; the KPI cache is keyed by the build number, so no old figure is served. Rollback: redeploy the previous version.

**ADR-061 — A "BGV pending" block in the Daily review and My day, with the remark and expected date edited in place** (4 Nov, v149)
Context: the recruiter's Daily review showed nothing about BGV, and the only remark path (`Daily_Funnel.Remarks`) is per position per day, not per case; there was no expected date on a case.
Decision: (1) `apiBgvPendingList` returns the cases that need attention **now** (tracked, open, Red or held by the employee, including a missing experience letter): a recruiter gets their own, a TA Lead, the Head of HR and the admin get everyone's. It is read live and **not** part of the day snapshot, so a past day shows today's state and says so ("as of today"). (2) `apiBgvPendingSave` saves only the expected date and the remark (the owner or a lead), through the same writer as the case dialog (`bgvPendingApply_`): validated (a past date is refused, 300 characters), written to the case, the timeline (kind Candidate) and the audit; any other field sent is ignored. While the employee holds the case (waiting, or a pending letter) the date cannot be cleared. (3) The block is a table under the to-do in each recruiter's Daily review card and under the to-do in My day (hidden when nothing is pending), one call for all cards. (4) The Daily log, the funnel and `apiSaveFunnel` are not changed. An expected date on a case that is not held by the employee is information only; the warning pauses only when the case is marked Waiting on the employee.
Consequences: no schema change beyond v148. A past-day review shows today's pending cases, not those of that day. Rollback: redeploy the previous version.

**ADR-060 — BGV: N/A for older records, pending with the employee, experience letter** (4 Nov, v148)
Context: every BGV warning, count and to-do was booked to the position's recruiter, although the case is often waiting for the candidate; older records with no linked candidate (49 Red cases on one screen) had no way to say that nothing is known; and a candidate who had left an organisation without an experience letter could only be waived or left to look like a recruiter delay.
Decision: (1) Add ten optional columns to `BGV_Cases` (schema 44) and one Settings date `BGV_NA_BEFORE`; nothing stored is changed, blank means "as before". (2) One function per question, outside the code the unit tests extract: `bgvTrack_` (N/A or tracked), `bgvHold_` (is the employee holding it), `bgvRagFor_` (the warning the person sees; with none of the new fields it returns exactly `bgvRag_`), `bgvWith_` (who holds the case). Every reader that used `bgvRag_` (tracker, Overview strip, reports, weekly e-mail, data check, to-dos) now uses `bgvRagFor_`. (3) `apiBgvPending` (owner or lead: waiting, left the organisation, experience letter, expected date, remark) and `apiBgvTrack` (leads) are the only writers; both log to the timeline and the audit. (4) The BGV KPI and the case statuses are not touched. (5) The pause ends by itself on the expected date, so a hold cannot hide a case.
Consequences: on release every existing unlinked case older than the cut-over becomes N/A (move `BGV_NA_BEFORE` earlier to keep more tracked); linking a candidate later opens a new tracked case rather than reviving the N/A one. Position-level to-dos ("Start background verification") are quiet for lines whose case is N/A or held. The Daily review block with remark and expected date follows in v149. Rollback: redeploy the previous version; the new columns and Settings key are ignored by older code.

**ADR-059 — Screens that update late must not fail when the screen has changed; errors say where they happened** (4 Nov, v147)
Context: an Admin opened a Closed position, opened the TAT exemption form and picked a reason; the page showed "Something went wrong on this page: Uncaught TypeError: Cannot set properties of null (setting 'innerHTML')", with no line. The message is a synchronous error, so it came from an event or callback, not from an awaited call. The reason handler itself was not at fault. Reproduced here: (1) when the position re-read made at open returned a changed row, the drawer was rebuilt and the open exemption form (its fields and what was typed) was wiped, because only the position form counted as "typed in"; (2) when the Positions refresh event arrived and the table or filter row was not on the page, `renderChips` threw exactly this message. The exact path that produced the owner's banner was not observed (the stub server cannot recreate production timing); the mechanism and the class of defect are proven.
Decision: (1) A drawer is not rebuilt under an open exemption form. (2) Every screen writer that looks up an element by id and writes `innerHTML` or `textContent` (68 places) now goes through `late('#id')`, which returns the element or a throwaway one and notes it once in the console; nothing changes while the element exists. (3) `readout()` returns when the drawer is not on the page. (4) The error banner adds the page version and the first stack frame (function:line:column), and the full stack goes to the console, so a screenshot names the line. (5) A release check (README) greps for any unguarded writer; the browser test `p10stale` (drawer open with a typed exemption form while a changed row, a background refresh and a view change arrive) is part of the release run.
Consequences: a skipped update is silent on screen (one console line), so a screen can show slightly old content until its next refresh instead of failing loudly; the banner now makes any remaining error traceable. No data or server change. Rollback: redeploy the previous version.

**ADR-058 — The KPI set-up is editable in the app, as dated versions that never overwrite** (3 Nov, v146)
Context: the targets behind the KPI scorecard lived only in the `KPI_Targets` sheet (three TAT rows), the score bands and count thresholds were fixed in code, and nothing recorded who changed a target or why. The Head of HR and the admin wanted to check and update them. A change to a target can rewrite results already reported, and a position is counted in its due month but takes the target of its join month, so "from this month" can also move earlier months.
Decision: (1) An Admin tab "KPI targets" (lead: look; `kpi_edit` = Head of HR and Admin: change). (2) Every change is appended as a version with a reason: TAT rows to `KPI_Targets` (new columns Version_ID, Active, Reason, Saved_By, Saved_At), score rules to the new `KPI_Scoring` sheet; nothing is edited or deleted; `Active = No` ends a recruiter override; the scoring start (`KPI_CAPTURE_FROM`) is changed through the same flow and logged. No saved score version means today's rules in code, so there is no migration and rollback is to ignore the sheet. (3) Scoring is read per month (`kpiScoreFor_`), so earlier months keep the rules that applied then. (4) `apiKpiPreview` lays the draft over the saved rows for one call and returns the whole-team and per-recruiter cells that change, measured by recalculating the scorecard; `apiKpiSave` measures again, refuses when a reported (earlier) month would change without a confirmation, refuses a stale screen (a stamp of the saved set-up), refuses a change that changes nothing, validates every value (days 1–365, levels All/M/W/T, bands 1–6 with unique percentages and never a higher score for a lower percentage, count steps likewise, months from 2025-04 to 12 months ahead) and writes the rows, one audit row per version, drops the table cache and marks the scorecard cache dirty under one lock. (5) The scorecard's own texts are generated from the saved rules.
Consequences: the weekly e-mail picks the new rules up on its own (it calls the same calculation). A recruiter override still replaces the team target completely, including its levels (existing behaviour, stated on the screen). Offer backout stays unscored. New KPIs and renaming KPIs still need code. Rollback: redeploy the previous version; the extra columns and the sheet are ignored by older code.

**ADR-057 — Stage tabs on the candidate card: where each step was updated, for leads** (3 Nov, v145)
Context: the Administrator, the Head of HR and the TA Lead (permission `lead`) wanted to check where a candidate's CV review, sharing, department confirmation and technical review were updated, without reading the whole card or the Admin change history. The data is spread over the card, the screening, the interviews, the candidate's interview fields, `Stage_History` (every move and status change) and `Audit_Log` (one row per changed field, keyed by each record's own id). The standard-route Department confirmed step recorded only a free-text note.
Decision: (1) A read-only, lead-only `apiAppTimeline(appId)` (`Timeline.gs`) reads the card, its screening, interviews, the candidate row and the card's history, and the change history from the day the card was created (`readTableFrom_`), filtered to the four record ids of that card. Only whitelisted fields are returned per tab, so a CTC, contact or other edit on the same candidate never appears; `Answers_JSON` edits come back as per-question changes; stage and status changes come from `Stage_History` only (shown once); at most 500 audit rows are used and the screen says so. Times are formatted on the server. It writes nothing. (2) The card dialog shows, for leads only, a tab strip under the stage track (Work, CV review, Shared with dept, Dept confirmation, Technical review, All activity; the fast-track route shows only the tabs it has, named as its stages) and the stage track items become buttons that select the same tabs. The selected tab survives redraws of the card; the timeline is read once per card when a tab is first opened, kept for the session, dropped after a write, and read again with Refresh; a failed read shows its error with Try again. Recruiters see the card unchanged. (3) The Department confirmed step on the standard route now asks for the decision, the department person and the date, with the same checks and effects as the fast-track step (`deptConfirmFields_`, shared by both routes): Not suitable rejects the card, Hold puts it on hold, the result is the history outcome, the person and date are saved on the card. (4) The tabs say plainly what is not recorded: the e-mail itself, an interview result as a separate record, the department person on cards confirmed before v145, and edits made straight in Google Sheets.
Consequences: no schema change (the department columns already exist on every database where the fast-track route ran; `fastTrackSchema_` adds them otherwise). Daily review counting is unchanged: a Confirmed move still credits "Shortlisted" whatever the result, on both routes, so a *Not suitable* decision is counted as a department confirmation; whether it should be counted is an owner decision, not made here. Interview confirm, cancel and unavailable have no history row; the tabs show them from the change history. Rollback: redeploy the previous version; the department fields stay on the cards.

**ADR-056 — Fixes from the six fresh-context reviews: writes follow checks, protected text stays protected, notices are never lost** (2 Nov, v141)
Context: six independent reviewers, each with no knowledge of the project, read the code in separate areas. Each finding was re-read in the code before it was accepted; findings that are owner decisions (the sheet and Drive access design, who may read the change history, upload and restore permissions, the CSV formula guard, the Word-viewer sanitising, reconcile and reactivation rules, trigger duplication) are not part of this change and stay open in section 15.
Decision: (1) A confirmation shown just before its dialog closes or is redrawn is moved to the next open dialog or the page, so it is always seen; Escape cancels the dialog on top, not the drawer under it. (2) A saved value that is no longer in a dropdown's list (a closed position, a recruiter who left) is still offered and selected, so saving a form does not blank it. (3) A page waiting to save (My day note, Daily-log rows) saves what was typed for the day it was typed on, a refresh never redraws under unsaved grid rows, and saving one grid row leaves the other unsaved rows alone. (4) Rows returned by a write are kept on top of any whole-list check that began before the write; a check after a save never joins a request already on its way; a read that began before a write cannot be remembered or drawn over a newer board. (5) A move back is written only after every check has passed. (6) A backout re-reads the position inside the lock and, if the replacement already exists, returns it instead of raising a second one. (7) Whole-sheet rewrites (archive, restore, BGV purge) protect text that starts with a formula character again, as every other write does. (8) A waived psychometric test closes its to-do. (9) The audit sample's month is read as the same month whether Sheets kept the text or made it a date, and new rows are written as text. (10) Small cached tables, the archive index and the CTC grants are keyed by database file, and `e2eTest` brings the real database up to date before it works on the copy, so the test never leaks into or leaves behind the real app. (11) BGV rule versions are numbered from a fresh read inside the lock.
Consequences: no data is migrated. An interrupted replacement after a backout still cannot be finished by a retry (needs a design). The first run of `e2eTest` after this release also checks the real database schema.

**ADR-055 — A smooth finish: short, calm motion that never delays or hides content** (2 Nov, v140)
Context: after phases 1 and 2 pages draw at once and update in place, but they still appeared abruptly: no page entrance, the drawer slid while its backdrop popped, dialogs appeared instantly, and a background refresh rebuilt the whole page (losing the scroll position) and changed figures without any cue.
Decision: (1) A page fades and rises a few pixels in about 0.15 s when it is opened by navigation, and not when it is redrawn in the background. (2) The drawer's backdrop fades with the drawer's slide (0.22 s) and is hidden once it has faded, so it cannot block clicks. (3) A dialog opens with a 0.14 s fade; closing stays instant, so focus return, Escape and every existing `close()` flow are unchanged. (4) After a background redraw only the figures whose value changed move: tiles and funnel counts count from the old to the new value in about 0.4 s and end on the exact new value, and funnel bars change width; unchanged figures are not touched, and anything that is not a plain number or percentage changes at once. (5) A background redraw puts the screen back as it was: scroll position and the focused control. (6) Everything is off when the person's system asks for reduced motion, in CSS (`prefers-reduced-motion`) and in the script (`matchMedia`): the backdrop appears and goes at once and figures jump to their new value.
Consequences: motion is cosmetic only. Nothing waits for an animation, no figure is ever shown that is not the server's value, and the only new state is the scrim's `on` class.

**ADR-054 — Server reads: a version-stamped candidate index, a remembered history number, whole-result caches** (1 Nov, v138)
Context: the Candidates sheet is too large for the table cache, so every search read all of it, built an object for every match and only then took one page; the pipeline board and a candidate's drawer did the same; every move read the whole Stage_History sheet to find the next number; each changed field of a record was its own audit write; the KPI result was never cached once it passed 95,000 characters.
Decision: (1) `candIndex_` keeps one slim entry per candidate (row number, the fields search, filters and the board show, a lower-case search text and its digits, years of experience, expected CTC in lakh) in the script cache under the Candidates version stamp and the database file's tag, so a write gives a new stamp and a copy of the database never feeds the real one. A missing, evicted or oversize index is rebuilt from the sheet: slower, never different. Search filters and sorts the index and builds only the page asked for; the "in a pipeline" map is cached under the Applications stamp. The board (`apiPipeline`) takes candidate names from the index only when it is already in the cache, and a candidate's drawer reads one row by its row number with an id check, so a move that changes a candidate never pays to rebuild it. (2) The next Stage_History number is the highest remembered (script property) or on the last row, whichever is higher; the sheet is scanned only to seed the memory. (3) A record's changed fields are audited in one write. (4) The KPI result is stored in pieces, so it is cached at any size. (5) BGV rules join the small cached tables; the fast-track columns are checked once per run; the Overview dashboard reads only the last 30 days of the Daily log. (6) The list stamps of the funnel and the board now include the tables they also read (Candidates, Settings, Users).
Consequences: the first search after any candidate write builds the index (about one full read, as before) and later searches do not read the sheet. The index and the history number are checked by tests that run the old and new code side by side.
Not done, on purpose: the Overview alerts and to-do count caches, a slimmer position list, and row-targeted writes in `update_`. They need the real timings from the speed check to show they are worth the risk.

**ADR-053 — Pages show what they already know, then check the server; writes show only what the server returns** (1 Nov, v137)
Context: most waiting was avoidable. Every repeat visit waited for a server round trip even when the page held the data; almost every call made the next screen download the whole Positions list again; a pipeline move waited for a second request before repainting; switching position rebuilt the page; many saves reopened the whole page.
Decision: (1) A remembered result lives in the page's memory for the session only (nothing is saved in the browser). A page calls `viewData` with a key: it draws the last result at once, asks the server in the background and redraws only if the answer differs; a result under 3 seconds old is not asked for again; a local filter (recruiter in Daily review and KPI, tab in BGV) asks for nothing. A small "Updated hh:mm" line shows when the figures were read, and "newer figures are available" replaces a redraw when the person is typing. (2) Any call that is not in the fixed read-only list clears every remembered result and makes the Positions list check the server, so a function missing from the list only costs a check. (3) After a move, status change or joining-date change the server returns the board and the updated position row; the page repaints at once and patches its list from the row. If the row is missing it asks once in the background. (4) Switching position, Previous / Next and Refresh change only the board area: the last board seen for a position is drawn at once and revalidated; neighbouring positions are fetched when the browser is idle. (5) Position and candidate saves update the row in place. (6) Decisions are not shown from memory: a BGV case, an exemption request and an offer are read from the server when opened, and BGV actions reload the list from the server. (7) The Overview snapshot keeps its 30-minute rule and its "Updated" time.
Consequences: the screen can show figures up to one visit old for about a second; they are labelled. Timings of what people feel (first rows on screen, drawer data shown, move to visible change) are kept in memory and shown in Admin, Tools, "Speed in this browser"; `apiSpeedCheck` also times the search, Overview, KPI and unchanged-answer paths so releases can be compared.

**ADR-052 — W-level fulfilment KPI; "worked on" and reconciliation for every TAT KPI** (31 Oct)
Context: Timely closure alone showed "N of M worked on" and the position reconciliation; the M-level KPI scored the same way but had neither, and there was no W-level KPI although policy 20.1 gives W levels 20 days. The user asked for the same functionality on M-level and a W-level fulfilment KPI. Decisions (owner answers): W-level 20 days with notice beyond 30 days exempt; same 0–5 bands; counted from Apr 2025; worked on and reconciliation for all three. Mechanism: one list of TAT KPIs drives placement, worked on, totals and reconciliation; the W-level target is a `KPI_Targets` default row appended once to an existing sheet. Consequences: M and W positions count in Timely closure and in their level KPI by design; M-level cells with positions worked on but none due now show a dash with the worked-on line.

## 14. Changelog

All times IST. Every version was published to the same fixed deployment URL. *(inferred)* marks contents reconstructed from session notes rather than an explicit release note. Schema numbers are given where recorded. Entries that were headed "Unreleased" before v100 are part of deployment version 99 or earlier. Entries from v100 on carry their release number. The entries dated 7 and 8 Nov 2026 that follow (plan editor, joining date correction, voice screening releases, candidate history) were merged one by one without a new release number and went live together as **v159** (`BUILD_ID` 159, PR #98); their own dates are the dates they were merged.

### 2026-12-10

**v270 — Today's remark on the Candidate pipeline** (no schema change; `Api.gs`, `App.html`, `Styles.html`, `Config.gs`). A "Today's remark" box sits beside the MRF/JD/Questions/Job posted strip for the selected position, so a recruiter no longer has to open My day. It reads and writes the same Daily log (`Daily_Funnel`) entry My day uses, through the new `apiGetDayRemark` and `apiSaveDayRemark`, and changes only its `Remarks` field, never the counts or the department feedback. Same rules as My day: the position's recruiter, a recruiter tagged on it, a TA Lead or the Head of HR can edit; an entry logged by someone else shows read-only; recruiters can change an entry only on the day it was saved; a split position keeps one entry per recruiter. No stage, card or filter behaviour changed.

### 2026-12-05

**v277 — A BGV case that a person cancelled is not opened again** (no schema change; `Bgv.gs`, `Config.gs`). Report (relayed from another session): Komal Bansal, a rehired ex-employee exempt from BGV on position J000246 (M3, BGV required = Auto), got a new "Not started" case every time the team cancelled hers (cancelled six times, a seventh case opened). **Cause:** `bgvEnsureCases_` opens a case when no *non-Cancelled* case exists for the position, type and candidate, so a cancelled case counted as missing; the sweep runs whenever the BGV tracker opens or the position or card changes (no timer involved). **Fix:** before opening a case it reads the BGV history: if a person (anyone but `system`) cancelled a case for the same position, type and candidate, no new case is opened, unless the candidate came back after that cancel (a reinstated backout). Earlier cancels count from the existing log, so no data change was needed and none was made. Unchanged: system cancels (backout, BGV no longer required) still allow a fresh case; another candidate on the position gets one; the Current employer case at joining still opens. The open case BGV-00090 is left for the team to cancel once more. See ADR-101.

**v276 — CTC calculator: with a Total CTC target, Basic is taken from the target, as in the Excel sheet** (no schema change, no new rules version; `Ctc.gs`, `Config.gs`). Report (Onboarding): the app and `CTC_Structure_updated_as_on_09.12.26.xlsx` differed for Total CTC 42,001 (sheet Basic 21,001, Gross 35,513, Net 32,893, Gross CTC 38,033; app Basic 21,026, Gross 35,509, Net 32,851). **Cause:** the sheet sets Basic = ROUND(50% × the typed CTC to be) and searches the Gross for it, so Basic never moves; the app took Basic from the Total CTC *produced* by each trial Gross, and with Bonus / PLI tested on Basic that has no consistent answer near Basic ₹21,000 (about Total CTC 42,000): the structure was "unsettled" and the figures came from the fallback with a drifted Basic (v275 had not covered this case). **Fix:** when the target basis is Total CTC, `settle()` fixes Basic's CTC at the target (no iteration). The 42,001 case now equals the sheet to the rupee under both limit switches; every target 41,900–42,100 settles; settled figures elsewhere and the other target bases (Gross CTC, Gross salary, Net) are unchanged. Noted, not changed: Mediclaim was an input difference (Single in the app, none in the sheet); the sheet tests Bonus flag 2 and PLI flag 2 on Basic but Bonus flag 3 and PLI flags 1 and 3 on Gross while the app has one Gross/Basic switch for both items. See ADR-100.

**v275 — CTC calculator: "The structure did not settle" near Total CTC ₹42,000 fixed** (no schema change, no new rules version; `Ctc.gs`, `Config.gs`). Report (Onboarding): figures from about 41,962 to 42,002 gave the error; they suspected the bonus flag was tested on Gross. **Root cause (reproduced offline):** with the Bonus / PLI limit switched to **Basic** (`cfg.limit.basis`) and Basic a share of Total CTC (the default "50% of Total CTC"), the Bonus is paid when Basic ≤ ₹21,000, but paying it lifts Total CTC and so Basic above ₹21,000, which switches it off again; near the limit no consistent structure exists, `settle()` found no fixed point and the page refused to show or save. Gross-tested rules were never affected. **Fix (user decision):** when the normal loop does not settle and the limit is on Basic, each Basic-tested item is decided on the Basic worked out *before* those items; the structure is then settled with that decision fixed (`structure(..., force)`, `settleLoop`). Targets in the gap are now met exactly, and a note says "Bonus decided on Basic before it (₹x), so it is paid although Basic shows ₹y". Unchanged: Gross-tested rules and every figure that already settled (compared against the previous engine). See ADR-099.

**v274 — The Mettl KPI skips candidates whose card was rejected, withdrawn or removed** (no schema change; `Kpi.gs`, `Config.gs`). Check asked: is the psychometric to-do still triggered for withdrawn or rejected candidates? **No:** to-dos are built only from Active cards (`computeTasks_`), and an old one is resolved on the next sync. The KPI, however, read candidates by interview date and ignored the card, so a shortlisted Manager+ candidate later rejected or withdrawn without a test counted as the recruiter's miss. **Rule (user decision):** a candidate whose cards on the position are all Rejected, Withdrawn or Removed (none Active, On hold, or at Joined) is left out of the KPI numerator and denominator; reactivating the card counts them again; a candidate with no card row is counted as before. The Daily review / Month Missed counts are unchanged (the to-do was late while the card was live). See ADR-098.

**v273 — A Chase HOD feedback to-do chased within the day is not Missed** (no schema change; `Tasks.gs`, `App.html`, `Config.gs`). Report: "Chase HOD feedback ... 10 days late, chased 4×" was listed under Missed although the HOD was chased on 5, 7, 9 and 10 Dec. Cause: the to-do resolves only when the card leaves Shared, and neither `missedTasks_` nor `monthMissedCore_` looked at chases. **Rule (user decision):** for `hod_feedback` only, a to-do chased within the 24 h before the end of the reviewed day (the day itself) is not Missed that day; the monthly summary leaves it out when its last chase was within the last day of the period and shows the number as "waiting on the department". Unchased or lapsed ones stay Missed; the Missed row now shows "chased N× (last d MMM)". Other rules (offer acceptance included) and the open to-do list are unchanged. See ADR-097.

**v272 — A rejected, held, withdrawn or removed card no longer leaves a "Result due" interview behind** (no schema change; `Tasks.gs`, `Pipeline.gs`, `Reconcile.gs`, `DayReview.gs`, `Admin.gs`, `App.html`, `Config.gs`). Report: Madhav Tewary's HR interview (10 Dec, 16:00) showed **Result due** in the Daily review although the card was rejected at 18:26. **Five whys.** (1) The review lists a Scheduled interview with no result and a past end time as Result due. (2) The row was still Scheduled: nobody recorded a result and nothing cancelled it. (3) Rejecting, holding or withdrawing a card (`apiSetAppStatusRun_`, the result-driven reject/hold in the stage move, `applyRoundResult_`, removal in `Reconcile.gs`) wrote only the card and its history; interviews were cancelled only on position closure, backout replacement and reinstatement. (4) Cleanup had been added flow by flow; "a card leaves Active" was never one event. (5) Every reader trusted the interview row, the to-do list hides non-Active cards, and no data check or test enforced the rule. **Root cause:** no single place ended a card's open interviews, and no safety net existed. **Corrective:** `cancelCardInterviews_(app, why, u)` cancels every Scheduled / Panel unavailable interview of the card (past or future slot, with a note) and is called from each flow above; `dayInterviews_` ignores the Scheduled interviews of cards that are not Active (clears existing cases at once, no data change); Admin data check `int_orphan` lists the existing ones, and an Admin-only button (`apiFixOrphanInterviews`, audited) cancels them. **Preventive:** `v272_t` source scan fails if a flow sets a card Rejected / On hold / Withdrawn / Removed without calling the helper (closure and backout flows that cancel by line are listed as exempt); the data check stays as the standing detector. Reactivating a card does not revive cancelled interviews. See ADR-096.

**v271 — Daily review no longer lists positions that closed long ago** (no schema change; `DayReview.gs`, `Api.gs`, `Config.gs`). Root cause, a defect of v267: the Pipeline-derived department feedback marked **Pending** on every day from the day a CV was shared until the card was confirmed or rejected, and `dayData_` created a position row for each such day with no check that the position was still open. A card left at Shared when its position closed (joined elsewhere, closed, no vacancy) has no later history, so the closed position came back every day with "Pending" and day status Closed. Fix: Pending is counted only for days the position is Open or Offered (`statusAsOf_`); `dayData_` and the one-day list (`funnelWithPipeline_`) add no row for a position that is not open that day and has only waiting CVs. A closed position with real activity that day (a card moved, an interview, a Yes or No, remarks) still shows. No stored data changed; day snapshots are cached per build so the release cleared them. 6 checks.

**v269 — The Onboarding role can be given CTC calculator access** (no schema change; `Ctc.gs`, `App.html`, `Config.gs`). The Access tab (CTC calculator → Access) offered columns for Head of HR, TA Lead and Recruiter only, and Onboarding has no CTC permission built in, so the onboarding team could not be given the calculator. `CTC_GRANT_ROLES_` now includes Onboarding, and the Access tab and Preview as list it. Nothing is on by default: the Admin ticks the permissions (use, see all saved, codes, issue, approve) for the Onboarding column and gives a reason, as for the other roles. Who may change access (Admin only), the rules, letters and approval are unchanged.

**v268 — The S. No of the manual CV register is carried in every candidate; Admin import of the register file** (no schema version change; new `SrNo.gs`, `Db.gs`, `Archive.gs`, `Api.gs`, `CvProfile.gs`, `App.html`, `Config.gs`). New Candidates column **`Sr_No`** (text: "17", or "17, 402" when one person appears on several register rows), added lazily by `srSchema_` (`schemaOnce_`; `SCHEMA_VERSION` stays 51) to Candidates and its archive. Not in `T.CAND.editable`: only the server and Admin write it. **Next number:** a new candidate (`insert_` hook `srPrepare_`) gets the highest S. No ever seen plus one (Script Property `SR_MAX`, seeded from the sheet; never reused). **Shown:** an S. No column in Candidates, search by `#17` or `sr:17` (exact), the candidate drawer (Admin can change it: `apiSetSrNo`), and the CV-profile export. **Import (Admin → Tools → Import the CV register; `apiRegisterImport`):** the browser reads the xlsx (Candidates_Master) and a **check** (writes nothing, whole file in one call) counts exactly what the import will do; **Import** then runs in chunks of 100. Match on mobile (10 digits), then email, across live and archived candidates. A match keeps all its data: only the S. No is added and **empty fields are filled**. No match: a new candidate with the S. No, source, recruiter (as `Sourced_By`), interview dates, results and remarks; **no pipeline card**. Archived match: S. No only. A serial already on a candidate is skipped, so a run can be repeated. Values not on the app's lists (`CV_Box`, `Interview_Result`, `Source_Channel` in `M_Lists`) are kept in Notes and summarised in the check so the Admin can add them to the list first; "NA" is an empty answer; an invalid mobile or email is kept in Notes; a row without mobile and email is created and listed in the downloadable review file. Tested on the real 1,259-row file (synthetic workbook): 1,213 people, 46 repeat rows attached to the same candidate, every S. No on exactly one candidate, a re-run changes nothing, the next number is 1260, fill-blanks never overwrites, the check equals the import. 12 checks.

**v267 — Feedback from dept and Remarks are read from the Pipeline** (no schema change; `DayReview.gs`, `Api.gs`, `App.html`, `Config.gs`). After v266 the only things a recruiter still typed per position per day. New `pipelineDeptFeedback_(from, to)` reads the stage history from the switch-over: **Yes** = a card was confirmed by the department that day; **No** = a card was rejected while waiting at Shared that day; **Pending** = shared CVs still waiting at the end of the day (strongest wins: Yes, No, Pending; a hold or withdrawal only ends the wait; a backward move undoes the later facts). Remarks = the notes on that day's card moves and status changes, each with the candidate's name. The list rows (`funnelWithPipeline_`) carry `DerivedFB` and `DerivedRemarks` (Pending alone makes a row only in a one-day list, i.e. the grid). In the My day / Daily entries grid the Feedback select is pre-filled and labelled "From the Pipeline", the remarks are shown under the box; an untouched Pipeline value is not saved as typed. The History list shows them as "Dept feedback (Pipeline)" lines. The Daily review uses the derived feedback only when none was typed, and adds the notes to the position's remarks. Not changed: stored entries, `apiSaveFunnel`, counts, KPIs, days before the switch-over. The "Write your day note" task still asks for the day note: a derived row is not a note. 12 checks.

**v266 — The Daily log page is retired for recruiters** (no schema or server change; `App.html`, `Config.gs`). Since the funnel start date every count (CVs, HR R1, shared, shortlisted, interviews, selected) is derived from the Pipeline, so recruiters only still typed Feedback from dept and Remarks per position, and My day already carries that same grid. The **Daily log** menu item is removed; a recruiter's old link or bookmark to it lands on My day. Leads keep the page, renamed **Daily entries**, reached by a button in Daily review: look back at any recruiter's entries, correct them, log on a recruiter's behalf, duplicate removal. The position drawer's shortcut shows for leads only. Data, `apiSaveFunnel`, history and the Daily review are unchanged. Tested with 6 checks.

**v265 — To-dos follow who is on the position now** (no schema change; `Tasks.gs`, `Config.gs`). A recruiter could see to-dos (interview results, psychometric, joiner check-ins) on positions she was no longer on and could not close them. Cause: a task went to the card's credited recruiter (`cardCredit_`), and credit still counts ended tags and former leads, while opening a card or recording a result needs the lead or an active tag. New `taskOwner_(l, a)`: the credited recruiter keeps the task only while on the position now (lead or active tag); otherwise it goes to the position's current lead. Applies to every existing task (tasks are derived live). KPI credit is unchanged. Tested with 5 checks.

**v264 — CTC calculator: "Download for reference", and every CTC PDF on one A4 page** (no schema change, no server change; `App.html`, `Config.gs`). Until now the only download of a salary structure was the letter, which needs the right to issue letters, saves the calculation, carries a reference number, "Prepared by", a signature block and a DRAFT watermark until issued, and could be downloaded only once issued. A recruiter who only wants the figures as a reference could take only the CSV.
- **Download for reference.** A button beside "Download CSV" above the salary structure in the Calculator (available to everyone who can use the calculator, including people without letter rights; disabled while the result is unsettled or blocked and in role preview), and in the panel of a saved calculation of any status except Discarded. A confirmation first says: "This download is a reference copy. It is not saved, not issued, and not linked to you, a candidate or a position; the app keeps no record that it was made. It has no reference number or signature and is not an offer letter. Download it?" Cancel does nothing.
- **The file** (`ctcReferenceDownload`): one A4 PDF named `ctc-salary-structure-<date>.pdf`, English only, built in the browser from the figures already on the page; **no server call, no audit row, no usage count, nothing saved**, so it is associated with no user. It shows the company header with the date only, the Name, Designation and Grade typed in the Calculator (or those of the saved calculation), the full salary structure, the amount in words and the terms, and one plain footer line "Reference calculation on rules CTC-Vx, not an offer letter." It has no watermark, no reference number, no preparer, approver or issuer, no signature block and no link to a candidate or position. A saved calculation made on older rules is drawn on the rules it was made on.
- **One A4 page for every CTC PDF.** `ctcPdf` used to slice the letter picture over as many pages as it needed; with the seed rules the letter is about 1195 px high in English and 1305 px in English and Hindi against 1123 px for one page, so every letter spilled onto a second page. The picture is now scaled down (never up) to fit one page, centred (about 6% smaller in English, 14% in English and Hindi). This applies to the reference file, to the download of an issued letter and to the PDF kept in Drive when a letter is issued. The on-screen letter is unchanged.
- Not changed: the letter flow (issue, approval, Drive copy), who may issue letters, the CSV, the rules, the engine and every figure. The terms list is the rules' own text and is printed as it is, including its first-person acceptance sentence.
- Tested in Chromium with the real letter builder and the seed rules (16 checks: the letter keeps its reference, watermark, signature and preparer; the reference page has none of them and has the footer line; one page for 1195 px, 1305 px, short and exactly-A4 canvases; the confirmation text; confirm downloads one page with a file name free of any reference; cancel downloads nothing; no API call is made) and the v257 to v263 suites.

### 2026-12-05

**v263 — Expected joining date in "CVs by position"** (no schema change; `DayReview.gs`, `App.html`, `Config.gs`). In the Daily review, the line under each position in the "CVs by position" table (added in v221: MRF received, MRF approved, assigned to the recruiter) now ends with **Expected joining**, the position's `EDOJ` (the expected joining date entered with the offer); a dash when none is recorded. Each position row carries `edoj`; a day saved before this release (a cached snapshot without it) is worked out again; and `EDOJ` is now one of the position fields whose change clears the cached day snapshots, so an edited expected date shows at once on past days too. Tested on the synthetic workbook (10 server checks: the field on every row and equal to the position, with and without a date, the snapshot rules, the recruiter's own view) and 8 browser checks at 1280 and 390 px.

### 2026-12-05

**v262 — "Suggest for all questions" in the question editor** (no schema change; `AiSuggestQ.gs`, `App.html`, `Config.gs`; extends v261). The editor gets a second button next to "Suggest details for the incomplete ones": **Suggest for all questions (n)**, n being the questions that are not Practical. It also covers questions that are already complete, filling only their empty optional boxes, **Watch for** (text questions) and **Source**; typed text is never replaced.
- **Boxes asked for.** The editor works out the empty boxes of each question and sends them as `miss` (`need`, `good`, `limit`, `watch`, `source`). The incomplete-only button asks for the boxes the readiness rule needs; the new button also asks for Watch for and Source. The prompt says to fill only the listed boxes; the code takes only what was asked for (anything else in the reply is ignored), keeps the readiness rule for the asked-for boxes (need for text and yes/no, good for text, a limit for numbers), cleans and limits Watch for (200 characters), runs it through the banned-topic filter, and drops a question that returned nothing. A page that sends no `miss` (v261) is treated as before. A question with nothing to fill is not sent.
- **Long sets.** The editor sends the questions in batches of 20, one after the other, with the progress on the button ("Suggesting 21 to 35 of 35"). If a batch fails, what earlier batches filled is kept and the message says how far it got.
- **Marks.** Suggested Watch for and Source boxes are tinted; their section opens and its title carries the "AI suggested" tag, which goes when the box is edited. Nothing is saved until Save as new version, and the editor markers are not saved.
- Not changed: the sharing rule, the AI switch, permission and budget, and that the call writes nothing. No live Anthropic call has been verified.
- Tested with the AI gate stubbed: 17 server checks and 30 browser checks at 1280 and 390 px (one batch for 18 questions, two for 35 with the progress text, typed text kept, a failing second batch, button absent when the switch is off); the v257 to v261 suites still pass.

### 2026-12-05

**v261 — Knock-out on role-fit questions, and AI-suggested details for questions that are not ready** (no schema change; `AiSuggestQ.gs`, `Pipeline.gs`, `App.html`, `Styles.html`, `Config.gs`; amends ADR-092). Two requests from the question editor, after v260 made the missing details visible.
- **Knock-out on Eligibility and Role-fit.** The Knock-out tick, which only Eligibility rows had, now shows on every rated question; Practical questions cannot be knock-outs (the server keeps `ko` only when the section is not Practical, `sqNormalize_`; switching a question to Practical clears the tick). The scoring already treated any non-Practical question with `ko` rated Gap as "Not eligible" on the server and the client, so the fit percentage and bands do not change; what changes is which questions can end in "Not eligible". The client score now counts knock-outs met and total over both sections, the questions PDF counts knock-outs over both sections (the first strip cell reads "eligibility · N knock-outs in all") and shows the red number and "(knock-out)" on Role-fit rows, and the screening PDF marks them the same way. Existing sets are unchanged (their role-fit questions have `ko` false).
- **AI-suggested details (`apiAiSuggestDetails`).** For questions still missing "what is required" and "what a good answer looks like" the AI drafts both. It is the same gate as the v249 suggestions: feature `sqgen` (the "Screening question suggestions" switch, `ai_run`, budget and the usage report), final JD required, the caller must be able to edit the position. It sees the final JD's content, the questions to complete (up to 20) and, for each, the two most similar questions the department confirmed earlier (same department first) with their details; no candidate data, names or pay. The system prompt treats the request as data and bans questions about age, gender, religion, caste, community, nationality, marital status, children, disability, health and pay; fact-only questions (current or expected CTC, notice, joining date) get "recorded for comparison". Code checks (`sqdBuild_`): only questions that were asked, each once; need at most 300 and good at most 400 characters; control characters removed; text questions must have need and good, numbers a minimum or maximum, yes/no a need (the readiness rule, so a returned suggestion is never "not ready"); banned topics dropped; questions that are themselves about a banned topic are never sent. Nothing is written by the call.
- **In the editor** (JD & questions and the Pipeline question dialog), where the switch is on and the JD is final: a **Suggest** button on every incomplete question and **Suggest details for the incomplete ones (n)** above the list. Suggestions fill **only empty boxes**; what the recruiter typed is never replaced. Filled boxes are tinted and tagged "AI suggested" until edited (an edit clears the tag); the question's Source gets "AI suggestion"; the editor markers are not saved. The live counter and red marks update at once, the recruiter edits and presses Save as new version as before. A failure shows its reason and leaves the boxes alone.
- Not changed: the sharing rule and the Head of HR override, the AI switches, key handling and the price list; AI stays off by default. As with the other AI features no live Anthropic call has been verified: an Admin has to save a key and press Test connection first.
- Tested on the synthetic workbook with the AI gate replaced by a stub (the gate itself is unchanged): 25 server checks (good and bad replies, wrong or repeated indexes, banned topics, limits, nothing written, the request holds the JD and the similar confirmed questions and no candidate fields, the final-JD and position refusals, `ko` kept on E and R and dropped on P, server and client scores equal on the same answers, a role-fit knock-out making a candidate Not eligible) and 50 browser checks at 1280 and 390 px (tick on E and R only, Suggest per question and for all, only empty boxes filled, tags and their removal on edit, number and yes/no and fact questions, markers not saved, buttons absent when the switch is off, a failed request). The v257 to v260 suites still pass.

### 2026-12-05

**v260 — Completing the screening questions from the "not ready" warning** (no schema change; `App.html`, `Styles.html`, `Pipeline.gs`, `Config.gs`). The sharing rule of v248 is unchanged: a text question needs "what is required" and "what a good answer looks like", a number a minimum or maximum, a yes/no "what is required"; Practical questions are never checked; the Head of HR can still share with a recorded reason. What was missing was a way to act on the warning. A question set typed in as plain Role-fit questions (based at the plant, notice period, current CTC, expected CTC, earliest joining date, ...) showed "0 of 10 questions ready" and the same two phrases ten times, while the editor was a collapsed section further down, called the boxes something else ("Needed / meets if") and kept the good-answer box inside a second collapsed section.
- **Warning to editor.** The warning box now says it once ("All 10 need: what is required, what a good answer looks like", or the short list when the questions miss different things) and has a **Complete the questions** button that opens the Edit section (which is also open by default whenever the set is not ready), scrolls to the first incomplete question and puts the cursor in its first empty box. In the list of the current draft, every incomplete question has an **Add details** link that does the same for that question.
- **The editor uses the warning's words.** Each question shows **What is required** and, for text questions, **What a good answer looks like**, both visible; Watch for and Source stay in the collapsed part (the good-answer box moves there for number and yes/no questions). The section choice reads "Practical (not rated)" and a hint says a question that only collects a fact can be set to Practical.
- **Live readiness.** A counter above the questions ("7 of 10 questions ready") and a red edge with "Needs: ..." on each incomplete question update as you type (`sqLintClient`, the same rule as `sqLint_`, checked equal on 13 cases). Saving a new version redraws the page, so the share form shows the new version's readiness.
- **Shorter message from the server.** When every incomplete question misses the same things, `sqLintText_` says it once; the share error ends with "Open Edit the questions to complete them." The Pipeline's question dialog uses the same editor and gets the same labels and counter.
- Tested: 6 server checks (the message in four shapes, the client rule equal to the server rule, the pointer in the error) and 39 browser checks at 1280 and 390 px (labels and boxes visible, live counter and marks, Practical and number rules, the first-missing and by-number focus, the list links, save sending the typed details); the v257 to v259 suites still pass.

### 2026-12-02

**v259 — KPI scorecard split by Reporting level (phase 3 of 3)** (no schema change; `Kpi.gs`, `App.html`). The Time-to-fill KPIs now also break their positions down by Reporting level, next to the existing M-level / W-level / Trainee / other-grades split. No figure, score, target or list changes: the split only divides the counts that are already there.
- **Cell field `rl`.** For each of the four TAT KPIs (Timely closure, M-level fulfilment, W-level fulfilment, standard-days monitor) every recruiter, month and Whole team cell carries `rl = { level name: { w: worked on, n: achieved } }`, with an empty name for a position that has no level yet. It is keyed by the level's name, so it follows the configured list and any rename (the scorecard result is cached per build and per MRF table version, and a rename or bulk set already marks MRF changed).
- **Built beside `lv`** in `computeKpis_`: counted when a holder's entry is applied (a handed-over stretch is a copy of its source position, so it carries the level), added into the team cell and into tagged-recruiter cells (`kpiRlAdd_`), and **taken back for a vacancy the Whole team counts once** (the v242 rule): a position handed between recruiters is in each recruiter's own split but only once, under the final holder's entry, in the Whole team split.
- **Display.** The cell drill-down shows "By reporting level: L1 12 (9 achieved, 75%) + L2 8 (6 achieved, 75%) + ... + Not set 3 (2 achieved)" under the grade split; "Where are all the positions of this month?" shows the same line worked out from the list's own rows, so the list and the figure can be compared. Order: the configured order, other names alphabetically, then "Not set". The line is hidden when a cell has no split.
- Not added: a score or target per level.
- Tested on the synthetic workbook with a vacancy handed from one recruiter to another and a tagged recruiter: 20 checks (each cell's split adds up to its worked and achieved counts for every recruiter, month, KPI and the Whole team; a handed-over vacancy counts twice across the recruiters and once in the team; the split equals a count of the drill-down list by level for every cell; every figure, score, split and list is identical with and without levels; with no levels set each cell is one "not set" bucket; a rename and a switched-off level behave; the client line's order, rates, escaping and absence) and 6 browser checks at 1280 and 390 px; the v257 and v258 suites still pass.

**v258 — Reporting level in every position report and export (phase 2 of 3)** (no schema change; server `Kpi.gs`, `Api.gs`, `DayReview.gs`, `ReassignRpt.gs`, `Departments.gs`, `Exemptions.gs`, `Bgv.gs`, `Pipeline.gs`, `Org.gs`, `Db.gs`; `App.html`). The reporting level chosen on the position (v257) now shows wherever a position is listed or exported. The value is read from the position when the report is built, so a rename under Admin, Reporting levels appears in every report at once.
- **Rule for exports:** the new column is appended at the end, never inserted, because the tracker report and its Excel builder use fixed column positions (the date columns and the column widths). The tracker report has 45 columns; the last is "Reporting level", and the Column guide sheet explains it.
- **Where it shows.**
  - KPI drill-downs of the four time-to-fill KPIs, their screen list, CSV, Excel (Positions sheet and tracker report) and PDF (under the grade). Handed-over stretch rows and tagged-recruiter rows carry the level of their position. The BGV drill-down items carry it too.
  - Reassigned positions (screen, positions sheet of the Excel and CSV; the stints sheet is per recruiter and unchanged).
  - Department delays: the positions table and its CSV, and the waiting-on-departments list and CSV.
  - Overview watch list; Daily review and My day rows; the "check MRF approved dates" list; organogram open-position lists.
  - BGV tracker list, case header and CSV. The level is read live by position (`bgvLevel_`), not copied into `BGV_Cases`, which keeps only a snapshot of position, grade and department and would go stale after a rename.
  - TAT exemptions register (screen and CSV).
  - Pipeline alerts: a "Reporting level" column on all three tabs, in the screen and the CSV.
  - The screening PDF, the comparison PDF and the questions PDF show the level beside the grade.
- **Day review snapshots** are dropped when a position's Reporting_Level changes (it is now in the label list of `daySnapTouch_`), so a past day does not keep the old name.
- **Not changed:** KPI figures and scores (the level is only a column on the lists; the scorecard split is v259), candidate lists (they show the position name only), the AI features (the level is a reporting tag, not a hiring criterion), and the Pipeline position drop-down label.
- Tested on the synthetic workbook: 37 checks (every report builder returns the level of its position, including the handed-over and tagged rows; scorecard figures are identical with and without levels; the BGV level follows a rename without any write to the BGV sheet; the tracker report header and rows have the same width with the new column last and the date columns unchanged; the reassigned export has matching headers; each CSV ends with the new column) and the 58 v257 checks. The 42 browser checks of v257 still pass. The earlier suites were not re-run (their workbook copy is not available).


**v257 — Reporting level on every position (phase 1: the field), and several positions at once made one line (fix)** (no schema-version change; new `ReportingLevel.gs`; `Api.gs`, `Config.gs`, `Db.gs`, `Admin.gs`, `App.html`, `E2E.gs`). Owner's decisions: the field is chosen on the position form and required; existing positions stay blank until set, with a bulk-set screen; it is to appear in every position list and export (v258) and as a split on the KPI scorecard (v259); the Head of HR and the Admin manage the list.
- **The field.** `MRF.Reporting_Level` holds the level's name as text. The levels are listed in a new sheet `M_Reporting_Levels` (`Level, Active, Sort, Updated_By, Updated_At`), seeded L1, L2, W, Others. It is not the grade, not the grade band filter (M, W, T by the first letter of the grade, now labelled "M-grade / W-grade / Trainees") and not the KPI target "Levels".
- **Creating the column and the sheet without raising `SCHEMA_VERSION`** (a raise caused the v245 outage). `rlSchema_()` is a lazy guarded step (`schemaOnce_`), run by `apiSavePosition`, `apiReportingLevels` and the other admin calls, so the column appears on the first save after the deploy. Reads never create anything: before the sheet exists `rlList_()` answers the four starting levels, and a row without the column reads as blank.
- **Rules (`rlCheck_`).** A new position must have a level. An existing position that is still blank may be saved without one, so old positions stay editable; once set, a level cannot be cleared. An unknown level is refused; a level that was switched off is kept on the positions that already carry it. The value is tidied to the list's spelling.
- **Admin, Reporting levels** (Head of HR and Admin; TA Leads cannot). Rename, add, reorder and switch levels off; levels are never deleted; at least one stays active; names are unique (case and spacing ignored), up to 40 characters, no `|`, no leading `= + - @ '`. A rename rewrites the value on every position that carries it in one locked step (`renameWrite_`, a batched column write), audits one row per position, drops the MRF caches, the dashboard flag and the Day-review snapshots, and asks for confirmation first, naming the number of positions. Two levels can swap names. Below the list, a bulk-set panel groups positions that have no level by grade (or grade and department) and sets a chosen level for each group, only on blank positions, with one audit row per position.
- **Where it shows (this release).** The position form (after Department, required for a new position); the Positions list (column, filter "Reporting level" with "Not set", search); the Pipeline filter (with "Not set" and search); Admin, Data checks ("Positions without a reporting level", open, offered and on-hold). A replacement MRF created after a backout copies every sheet column not on its skip list, so it inherits the level; the Reporting level is not on that list. Several positions added at once each get the level. Other reports follow in v258 and the KPI split in v259.
- **Fix found while building this: several positions at once made one line.** Since v247 `apiAddPositionLines` saved each line by calling `apiSavePosition`, whose new replay guard (`once_`, 60 seconds, same person, function and arguments) saw N identical calls and returned the first line N times, so "Number of positions" 3 created one line and returned it three times. The end-to-end test hid it by turning the guard off. v257 saves each line directly (`apiSavePositionRun_`); the guard on the whole call remains, so a double submit of the form still writes once. **Positions added with a count above 1 between 23 Nov (v247) and this release probably exist as one line only; check recent MRFs for missing lines.**
- Tested on a synthetic workbook (the 13 Nov copy was not available): 58 server checks (lazy creation and no schema raise, required, tidy and unknown, blank old positions, never cleared, rename cascade with audit, swap, duplicates, bad names, last active, switched-off levels, bulk set, permissions for recruiter, TA Lead, Head of HR and Admin, data check, replacement inheritance, reads create nothing, the several-lines fix and the guard still protecting a double submit) and 42 browser checks at 1280 and 390 px. The v232 to v256 suites were not re-run (their test workbook is gone from the test environment); the changes touch no KPI, TAT or organogram code.

### 2026-11-29

**v256 — Editing questions from the pipeline no longer drops their details** (no schema change; `Pipeline.gs`, `App.html`, `Config.gs`). The pipeline's Screening questions dialog (Position strip, "View questions", "Edit questions") was still the old plain-text list: it showed only the question wording, and saving sent plain texts, so `apiSaveScreeningQuestions` rebuilt every question with default settings and the section, type, what is needed, limits, importance, knock-out and notes written in the structured editor were lost in the new version. Now: (1) the dialog hosts the same structured editor as JD & questions (draft from the JD and "Suggest more with AI" only when the JD is final); (2) `apiPipeline` returns `qItems`, and the read-only view shows section, type, importance, what is needed and limits; (3) server safeguard: a plain list of texts (an old page still open) keeps the full item of every question whose text is unchanged. Earlier versions are still kept in JD & questions; a set saved from the old dialog lost its details in that version only. Tested: server merge with a mock (5 checks), syntax, duplicate-name and busy-rule gates.

**v255 — UI fixes from the first UI/UX audit** (no schema change; `App.html`, `Styles.html`, `Config.gs`). (1) The selected tab of the Add candidates dialog had dark text on a dark button (a primary button used as a tab: `.tabs button[aria-selected]` set navy text over the navy fill). The dialog now uses the normal tab style, and a CSS guard keeps white text on any primary button used inside `.tabs`. (2) Nine fields had no accessible name (exemption proof, JD text, share message, day note, check subject, log entry, grievance reason, approval note): labels added. Audit method and results: all 42 button and link class combinations used in the app were rendered in six page contexts (plain, tabs, button rows, drawer actions, tables, cards) in normal, selected and disabled states and measured for text contrast; the colour tokens were checked against the white and paper backgrounds. Only the tab case failed.

**v254 — Upload CVs on the Candidates page can also add to a position (phase 4 of ADR-093)** (no schema change; `App.html`, `Config.gs`). A new optional "Also add to a position" choice (open or offered positions the user may work on). When set, Save to pool saves the candidate with that position, which creates the card in its pipeline. The batch limits (50 CVs, 10 MB, 25 per server add) are fixed values in the code; an admin setting for them was not built. Tested: syntax, duplicate-name and busy-rule gates; the save call is the one already tested in v253.

**v253 — Add many candidates from my computer to a pipeline (phases 2 and 3 of ADR-093 together)** (no schema change; `App.html`, `Config.gs`). The Add candidates dialog has a second tab, **From my computer**: choose CVs (PDF, Word, scanned PDF, JPG, PNG) or a ZIP of CVs, as many times as you like, from any folder (up to 50 per batch, 10 MB each); a source for the batch, changeable per row; each CV is read in the browser into one review table. The same file, or the same mobile / email / name, appearing twice is caught inside the batch. A duplicate of someone already in the CV bank defaults to adding the existing candidate. Rows with no name, no mobile or email, or read by OCR need review and are not saved automatically. **Save and add** then works one candidate at a time: `apiSaveCandidate` with the position (which creates the card), then the CV upload; Stop, Retry failed, and a downloadable summary. No new server call: the existing, `once_`-guarded ones are used. Tested in a browser with stubbed calls (13 checks: two file choices in one list, in-batch duplicate, review rows, duplicate to existing candidate, source and position on every save, upload, one failure not stopping the rest, retry of only the failed row, pipeline refreshed), plus syntax, duplicate-name and busy-rule gates. Phase 4 (the same engine from the Candidates page, admin limits) is still to do.

**v252 — Add many candidates from the CV bank to a pipeline** (no schema change; `Pipeline.gs`, `App.html`, `Config.gs`; ADR-093, phase 1). The pipeline's Add candidate dialog now lets you tick any number of candidates (kept across searches, optional "only with a CV"), and adds them together with a result summary (added, already in this pipeline, not added with the reason). New `apiAddManyToPipeline`. Tested: server rules with a mock (one result per candidate, a failure does not stop the rest, limits), syntax, duplicate-name and busy-rule gates.

**v251 — A backed-out candidate's BGV case is cancelled, so it no longer shows red** (no schema change; `Bgv.gs`, `Config.gs`; ADR-082, ADR-090 untouched). `bgvEnsureCases_` cancelled a case only when the position still showed a backout, or the position's current candidate was someone else. A case is now judged by its own card (its `App_ID`, else its candidate on that position): Withdrawn with a backout date means cancelled, whatever the position shows now. Cancelled cases have no Red/Amber and drop out of the open and late counts. Runs when BGV opens (at most every 10 minutes) and in the daily job, so existing red cases clear on the next sweep. Tested: syntax and duplicate-name gates; the rule was read against the backout paths (replacement, reopen, reversed backout).

**v250 — Busy state clean-up** (no schema change; `App.html`, `.github/scripts/busy-rule.js`, deploy workflow, `Config.gs`; ADR-090, phases 3 and 4). The two local `busy` wrappers in the document and JD panels now use one shared `busyRun`; a deploy gate fails the build if `google.script.run` is used anywhere except `apiCallRaw`, so no new call can bypass the spinner and the duplicate guard.

**v249 — AI-suggested screening questions** (no schema change; `AiSuggestQ.gs`, `Ai.gs`, `App.html`, `Config.gs`; ADR-092). "Suggest more with AI" in the question editor proposes up to 8 questions from the final JD and past confirmed sets of the same department; checks in code; the recruiter reviews and saves. Tested: the code checks (Node), syntax and duplicate-name gates. The Admin can switch the feature off in AI settings (`AI_FEAT_SQGEN`).

**v248 — Screening questions must be ready before they are shared** (no schema change; `Pipeline.gs`, `App.html`, `Config.gs`; ADR-091). New `sqLint_` check, "N of M questions ready" in JD & questions, sharing blocked until complete, Head of HR override with a recorded reason. Tested: lint rules (Node), syntax and duplicate-name gates.

**v247 — Busy spinner on every server call and a replay guard for create calls** (no schema change; `App.html`, `Styles.html`, `Once.gs`, `Api.gs`, `Compliance.gs`, `Ctc.gs`, `Exemptions.gs`, `Pipeline.gs`, `Tasks.gs`, `E2E.gs`, `Config.gs`; ADR-090). The clicked button shows a spinner and cannot be clicked again until the save ends; identical in-flight writes are merged; a progress bar shows for slow calls. On the server 13 create endpoints answer an identical repeat (same person, same arguments, within 60 s) with the first result instead of writing again. Tested: 15 page checks (Playwright) and 13 server checks (Node mock). After deploy the Admin should run e2eTest.

### 2026-11-14

**v186: CTC calculator, no Mediclaim deduction when ESIC is deducted.** A rules component (or option) can carry `unless` ("skip while this item's amount meets the test"). Mediclaim gets `unless: ESIC deduction > 0` when the admin ticks "Not deducted when ESIC is deducted" on the Mediclaim card of a draft; an employee covered under ESIC (the ESIC employee deduction is actually deducted) then has no Mediclaim, and the calculator explains it ("No Mediclaim deduction: the employee is covered under ESIC."). With ESIC not applicable, or above the ESIC wage test, Mediclaim follows its own rule (Gross ≥ ₹21,000) as before. Affected: Gross exactly ₹21,000 with ESIC on Gross (both were deducted), and Gross ₹21,000 to about ₹42,000 with ESIC on Basic (Mediclaim ₹35 to ₹763 stops, Net rises by it). The solver now finds the Gross where such an item switches on or off and splits its bands there. Versions without `unless` behave exactly as before, so **no live figure changes until a version with the tick is put in force**; the Test bench only shows the rule for structures with ESIC chosen, and says so. E2E I10 added.

**v185: CTC letter, Production department / Support function option.** A rules version can carry a letter choice (`dept_type`, flag marked `letter` and `required`, no preselected option) and terms tied to one of its options (`note.only`). The calculator then asks "Employee is onboarded for" (Choose… / Production department / Support function); Letter, Submit for approval and Approve are refused until it is chosen (also on the server, `ctcLetterReady_`), and the letter prints only the term set for the chosen option; terms with no condition print for everyone as before. The choice never changes an amount, and every recruiter can make it (it is exempt from the `ctc_codes` restriction). The admin turns it on in the draft's Letter & terms tab (card "Production and Support terms", then types the two terms and sets "Shown for" on any term); versions without it behave exactly as before, so **nothing changes in live letters until a version with the option is put in force**. Nothing is inferred from the department (departments are not tagged Production or Support). E2E I9 added.

**v184: CTC calculator, Bonus and Performance Linked Incentive can be decided on Basic instead of Gross (switch).** Rules versions carry a switch `limit.basis` (Gross or Basic; missing = Gross, so every existing version and the open draft behave exactly as before). On Basic, Bonus is paid only when Basic is up to the limit (₹21,000) and the Performance Linked Incentive only when Basic is above it; ESIC, Conveyance, Medical and Mediclaim stay on Gross. The solver now splits its Gross bands at the Gross where Basic crosses the limit, so the search cannot miss the jump when Basic is a share of Total CTC. The switch is on the draft's Choices tab ("Bonus and Performance Linked Incentive: which amount decides"); the Items tab conditions, the calculator hint, the explanations and "What changed" follow it. **No live figure changes with this release**: put the draft in force from a date to use Basic. With Basic at half of Gross the cut-over moves from a Gross of ₹21,000 to about ₹42,000 (a structure with no Basic counts as Basic 0). E2E I8 added.

**v183 — A recruiter who hands a vacancy over is judged for their own stretch (J00063)** (no schema change; `Kpi.gs`, `KpiAdmin.gs`, `Admin.gs`, `Users.gs`, `Pipeline.gs`, `App.html`). **Case:** J00063 (Tishar, start 21 Aug, allowed 55 days, due 15 Oct) had its offered candidate back out on 5 Oct; the replacement J00063-R1 went through several handovers (Tishar, Manish, Tishar, Manish; per the change log 19, 27 and 30 Oct). The October Excel showed J00063 as "Not counted" and J00063-R1 as within TAT for the current holder only, so the first recruiter had no impact although the TAT ran out while she held the vacancy. **RCA / 5 Why:** (1) Tishar showed no impact because J00063 was Not counted and R1 counted only for Manish from 30 Oct; (2) a Replaced line is excluded, by status as of today, from every month including those when it was live (Policy 9.5: the replacement carries the vacancy); (3) the replacement\u2019s recruiter clock restarts at every handover (v154, v179), so Aug to Oct 29 held the vacancy in nobody\u2019s KPI, and v178 / v182 only displayed the gap; (4) the engine ties one clock and one recruiter to a line, so a handover was treated as editing the line, not as ending a holder\u2019s stretch; (5) tests covered same-recruiter replacements and the reports were validated for shape, not for \u201cwho is charged when the TAT runs out after a handover\u201d. **Rule (owner choice):** each holder of an unfilled vacancy is judged for their own stretch: the first from the vacancy start (the carried original start for a chain), later ones from the day it was assigned to them (v179), each up to the next handover; while the stretch runs it is achieved until the due date passes and missed once the TAT has run out on their watch; in the month it ends by handover the days to the handover are compared with the allowed days (within = achieved, beyond = missed); a holder counts once per vacancy and month (the worst result wins); the live holder is judged as before; the Whole team is the sum of the holders, so a vacancy appears once per holder per month. Applies to every unfilled position whose lead recruiter changed (replacement chains and plain reassignments). Stretches are built from the Audit_Log `Recruiter` changes of the chain; a chain with no recorded changes, or whose last recorded holder is not the live line\u2019s recruiter, behaves as before and is listed by the new data check "Handover without a recorded recruiter change". **J00063 under the rule:** Aug and Sep achieved for Tishar (her line live), Oct missed for Tishar (stretch 21 Aug to 19 Oct, 59 of 55 days), Manish judged from his assignment. **Dark-shipped:** Settings `KPI_HANDOVER_STRETCH` (default on; Off restores v182 exactly); KPI page, "Handover rule impact" (leads): every scorecard cell the rule changes (off \u2192 on) and the stretches it adds, with the on/off switch for the Head of HR and Admin. **Reports:** new reconciliation buckets "Achieved: handed over within TAT" and "Missed: TAT ran out while with this recruiter"; the original\u2019s row moves out of "Not counted" into its first holder\u2019s list; Excel / CSV columns "Stretch from", "Stretch to", "Handed over to"; PDF group and sentence; drill-down text; a Replaced or Removed row\u2019s days and DOJ for KRA now run to its own end, not to the month end. **Prevention:** a replacement now records its holder in Position_Recruiters when created, and the bulk reassignment (user deactivated) resets Assigned_On like the position form. **Past months change** wherever a vacancy was handed over: see the impact preview before relying on the figures; rollback = switch the rule off.

### 2026-11-13

**v182 — Handed-over positions: who is charged from when is now shown** (no schema change; `Kpi.gs`, `App.html`). Rule restated (owner choice, unchanged): in the KPI, a position handed to another recruiter after the vacancy started is charged to the **current holder from the handover day** (v179), in the Whole team view as in the holder\u2019s own view (the team is the sum of the lead-credited recruiters and has no clock of its own). The days from the carried original start to the handover are charged to no recruiter, and in the months before the handover the vacancy is in nobody\u2019s KPI; the Positions and Overview screens still count from the MRF approval (the position clock). **New (reporting only, no figure changed):** each such position carries `handOn` (the handover day), `heldDays` (days before it, not charged) and `prevRec` (the previous lead when Position_Recruiters has it). Shown in the scorecard drill-down under the TAT start, with a summary line above the table; in the reconciliation dialog; as two new last columns of the Excel and CSV ("Handed over on", "Days before the handover (not charged)", explained in the Column guide); and in the support PDF (TAT start cell and a summary sentence). Positions with no handover are unchanged. Example: J00063-R1, carried start 21 Aug, handed over 30 Oct: TAT start 30 Oct, 70 days before not charged.

**v181 — KPI reports in the Whole team view: checks and a small fix** (no schema change; `App.html`). New team-level simulation suite (about 560 generated positions over 4 recruiters with replacements, handovers, not needed / no vacancy / on hold, tagged credits, holds): the team figure equals the sum of the lead-credited recruiters for every KPI and month, the team rate is worked out on the sums, each position is listed once in the team list, the team list has lead rows only (a tagged recruiter\u2019s positions appear in their own list), reconciliation rows add up to the worked-on count for the team and each recruiter, every Replaced original links to its live replacement in both views, and the calls take milliseconds at 2,000 lines. **v179 effect, measured on the simulated data (vs v178):** only handed-over replacements change; their result changes because the new holder\u2019s clock starts on the handover day, and their **worked-on count falls in the months before the handover** (a vacancy is not worked on by a recruiter whose clock has not started), so earlier team months can change, not only the latest; the time between the original start and the handover is charged to nobody in the team figure, while the Overview position clock keeps the original start. **Fixed:** the support PDF\u2019s Recruiter column now follows the selected view (Whole team shows it, one recruiter does not) instead of guessing from the data; the PDF and the Column guide state that the team list counts each position once under its lead recruiter and that a handover restarts the clock.

**v180 — Column guide matches the v179 TAT start rule** (`App.html`). The tracker Excel's Column guide described the recruiter clock start as the carried original start first; since v179 a replacement\u2019s clock starts at the later of the carried start and the assigned date (a handover restarts it). The guide text now says so. No figure changed.

**v178 — KPI reconciliation: a Replaced original names the replacement that carries it** (no schema change; `Kpi.gs`, `App.html`). A position replaced after a backout (e.g. MRF 383, J00056, J00063) showed only "Not counted" in the Excel, so it read as a position that fell out of the KPI. By Policy 9.5 (ADR-015) the replacement MRF carries the vacancy and the original TAT start and is judged there, so the original is left out to avoid counting the vacancy twice; that rule is unchanged. Each such row now says **Counted through** the replacement MRF (the whole chain when it was replaced again, ending at the live line) and that replacement's result this month (for example "Missed: past TAT, not filled"), or "Not in this list" with the reason when the replacement is outside this KPI or recruiter list. Shown in two new last columns of the Excel and the CSV (and the Column guide), under the position in the dialog list, and in the support PDF (which also counts how many Not counted rows are carried by a replacement). No KPI figure, bucket count or score changed.

**v177 — Report integrity audit of every download: gap register and the first fixes** (no schema change; `Kpi.gs`, `Pipeline.gs`, `Api.gs`, `CvProfile.gs`, `ReassignRpt.gs`, `DayReview.gs`, `Tasks.gs`, `Bgv.gs`, `BgvGov.gs`, `Admin.gs`, `App.html`). Three read-only reviews checked about 30 downloads and on-screen evidence tables column by column against their sources; each claimed defect was re-read in the code before it was accepted. **Fixed in this version:** (RP1) Reassigned positions, "Original TAT start" printed the last reassignment day: now the MRF approval date (the position clock), and an earlier recruiter's rebuilt stint is no longer dropped; (RP2) Reassigned positions, the resume day of a hold was counted as a hold day: hold ranges are [from, resume), so days on hold and working days are right; (RP3) Reassigned positions CSV fallback printed dates one day early in IST; (RP4) Department delays "Assigned" was the TAT start: relabelled "TAT start"; (RP5) the KPI reconciliation list, CSV, plain sheet and PDF showed a later joining date as "Joined" in an earlier month (new `dojIn`, "Joined by month end"; the Excel "Actual DOJ" stays the actual date); (RP6) the PDF printed an offer date where the offer had been withdrawn (now "Offer withdrawn"); (RP7) the PDF labelled Replaced and Removed rows "Closed"; (RP8) missed to-dos details were cut at 100 rows per recruiter without saying so (500, and a note row when still cut); (RP9) CV received: the total and per-recruiter "typed minus pipeline" included days after typing closed (now typing days only); (SC1) screening papers: "Screened on / by" were the last update (so sharing it changed them): now the first completion from the change log; (SC2) screening experience fell back to a column that does not exist (`Experience`): now `Total_Exp_Years`, else the years in `Relevant_Experience`; (SC3) the history screening PDF printed the raw experience cell (e.g. "1900-01-04"); (SC4) the batch e-mail said the CVs of all candidates were attached when some have none; (CV1) the CV profiles CSV showed the experience frozen at CV-parse time instead of the corrected candidate record; (CT1) CTC calculations CSV headings now say "/ month"; (BG1) retention CSV "Closed" could be the backout date: now "Case closed on", "Backout on" and the real "Case status"; (BG2) scorecard "Avg days to start" could be negative (an early start counts as 0 days); (BG3) the weekly e-mail said held cases are "not counted as past a limit" although they are once the expected date has passed, and counted excluded-from-KRA cases twice. **Open, needs an owner decision (not changed):** (D1) the KPI "BGV compliance" ignores N/A (not tracked) and waiting-on-employee status, and has fixed 3 / 2 day deadlines, no grace on the previous-employer start, and credits the position\u2019s current recruiter; (D2) Reassigned positions funnel counts are by date, so a tagged recruiter\u2019s CVs also appear in the lead\u2019s stint, and Offers / Joined / Backouts come from the line\u2019s single dates; (D3) department-delay recruiter figures credit the whole position to its current recruiter; (D4) a position now On Hold disappears from earlier months\u2019 KPI cells; (D5) exemption CSV recruiter is the current one; (D6) voice-call cost currency and minutes basis unverified, and position rows capped at 25; (D7) pipeline alerts recruiter credit versus split credit; (D8) organogram "Open MRF" counts On Hold and Offered lines; (D9) bgv-cases CSV is the newest 1500 cases; (D10) missed to-dos "Team" change on screen sums only the recruiters shown. Tests: new field-by-field and logic suites (reassign, KPI reconciliation, screening, CV received, BGV), browser checks; earlier suites unchanged.

**v176 — KPI tracker report: the MRF Receipt date was the TAT start (gap analysis, root cause, fixes)** (no schema change; `Kpi.gs`, `Admin.gs`, `App.html`). **Gap:** the Excel's "MRF Receipt date" column printed the TAT start (`tatStart_`: the carried original start, else the assigned date, else the approved date, else the received date), because the reconciliation item only carried that clock date under the name `receipt`. For a reassigned (Assigned_On resets at reassignment), replaced or later-approved position, including those later marked Not Needed, it therefore differed from the MRF's own receipt date. **Audit of all 31 columns** found 12 gaps (G1 receipt date; G2 approved, assigned and carried dates not reported; G3 stale No vacancy / Not needed dates printed on positions of another status; G4 "Position closed on" invented from a hold date or a stale date; G5 "Exemption days" mixed approved exemptions with notice; G6 tagged-recruiter TAT logic text; G7 days taken subtracted hold and pause days that fell after the month end; G8 the DOJ for KRA heading on closed-without-hire rows; G9 lead or tagged row not shown; G10 four names for the TAT start; G11 no data check; G12 no column guide). **Fixed:** items now carry `rcv` (the MRF receipt date) beside `receipt` (TAT start); the Excel's column 3 is the MRF's receipt date and the TAT start stays in its own column; six trailing columns (MRF approved on, Position assigned on, Original MRF start carried, Approved exemption days, Notice / offer extension days, Credit row); the closing date and the No vacancy / Not needed dates by the position's own status; On Hold shown in Position Status with its date; days taken in the report bounded to the review month's cut-off; a third sheet "Column guide"; labels "TAT start" everywhere (dialog, Sheet 1, CSV, PDF, which also shows "MRF received"); the CSV gets an MRF received column; new Admin data check "Position dates do not agree". No KPI figure, bucket or score changed. **Root cause:** an overloaded field name (`receipt` = TAT start) mapped to a column of the same-sounding name, and tests that compared the workbook with the items instead of the source rows. **5 Why** and the prevention (field-by-field source reconciliation test for every downloadable report column) are in the release notes of this version.

**v175 — KPI support PDF, and the drill-down tiles aligned** (no schema change; `App.html`, `Styles.html`). The Timely closure / M-level / W-level drill-down now has **Download PDF (all positions)** (also in the "Where are all the positions of this month?" dialog). It makes a landscape A4 report from the same reconciliation as the scorecard: the score, rate and counts, how the score was reached (the TAT rules in words), a summary by status, then every position grouped as **Closed: joined**, **Closed without a hire**, **Open: past TAT**, **Pending: open and within TAT** and **Not counted in this KPI**, each with MRF, position and department, grade, recruiter, status, TAT start and its basis, due date, allowed days (standard + exemptions), joining or closing date, offer and expected joining, notice, result with days taken, and the remark. It states a note if the list and the scorecard cell ever disagree. In the drill-down, the rate, achieved / worked on, missed and score tiles now sit in one even row instead of wrapping the score onto a second row. Built in the browser; nothing is stored.

**v174 — Positions closed as Not Needed or No Vacancy stay in the TAT KPIs until the day they were closed** (no schema change; `Kpi.gs`, `Admin.gs`, `App.html`). Before, a position marked Not needed / No vacancy dropped out of every month, including the months it had been worked on. Now the closing date (Not needed date, No vacancy date) acts like a joining date for the clock, without a hire: the position is worked on in every month from its TAT start through the month it was closed (not after); months before the closing month are judged as for an open position (within the TAT = achieved, past it = missed); in the closing month the days from the TAT start to the closing date, less hold and paused days, are compared with the allowed days (notice plays no part): within = **achieved**, after = **missed**. Example (start 1 Apr, 60 days, due 31 May): closed 13 Apr = April achieved, nothing after; closed 28 Jun = April and May achieved, June missed. Applies to Timely closure, M-level, W-level and the offer-backout "positions worked on". A joined position is still judged by its joining date. On Hold, Replaced, Removed, internal fills, and Not needed / No vacancy rows with no closing date are unchanged (not counted; the new Admin data check "Not needed / No vacancy without a closing date" lists the last group). The reconciliation has two new rows, "Achieved: closed without a hire within TAT" and "Missed: closed without a hire after TAT"; "N of M due on time" still means joinings only. **Reported months change** wherever such positions existed.

**v173 — Reassigned positions: "Screened" column** (`ReassignRpt.gs`, `App.html`). Each stint also shows how many candidates were screened (CV screening form completed) and the screened per working day. A screening counts once, on the day it was first completed (the first change-log entry that set it to Complete, else its creation day).

**v172 — Reports: "Reassigned positions"** (no schema change; new `ReassignRpt.gs`, `App.html`, `Styles.html`). Leads only. For every position that changed recruiter in the chosen period (default: the financial year): each recruiter's stint (from the `Position_Recruiters` records; earlier reassignments rebuilt from the Audit_Log change log and marked "change log"; a history the app never recorded is flagged "earlier recruiters not recorded", never guessed), the days with each recruiter and the days on hold, the funnel counts during the stint (CVs received, reviewed, shared with department, shortlisted, interviews, selected, offers, joined, backouts) with per-working-day rates, and the original dates across the whole replacement chain: original MRF received, original TAT start, original joining date and candidate, and the latest joiner when a replacement filled it later. The day of a reassignment belongs to the new recruiter; working days are Monday to Saturday less days on hold. Counts use the Daily log before the switch-over and the pipeline after it, as in the Daily review. Download Excel gives two sheets (Positions, Stints); a CSV of the stints is saved if the Excel library cannot load. Read-only.

**v171 — Data check "Experience stored as a date or an impossible number"** (no schema change; `Admin.gs`). Lists candidates whose `Total_Exp_Years` cell is a date, a millisecond-sized number, negative or above 70, with the years the app reads from it (via `expNumber_`), so the cells can be corrected once. Read-only.

**v170 — Experience showed as "-2208748870000 yrs" in the share message: two functions named `expYears_`** (no schema change; `Db.gs`, `Pool.gs`, `Pipeline.gs`, `CvProfile.gs`, `.github/`)

- **Cause.** Apps Script puts all `.gs` files in one global scope and the later file wins a name clash. `Pool.gs` already had `expYears_` (`Number(Total_Exp_Years)`); v168 added another in `Pipeline.gs`, so the Pool one ran everywhere and the v168 fix never reached production. A date-formatted experience cell (the number 5 shown as 4 Jan 1900) is read as a Date and `Number(Date)` is its milliseconds. The same wrong years also fed the pool search and ranking, the Archive index and the CV profile's stated-vs-counted check.
- **Fix.** One shared `expNumber_` (`Db.gs`): a Date, or a number or text of 1,000,000 or more (a millisecond date), becomes the spreadsheet day number (5 here); "6 years" and "6.5 yrs" give the number; blank, no number, negative or above 70 give nothing. `Pool.gs` `expYears_` and `CvProfile.gs` read through it; the message helper is renamed `expYearsText_` so it cannot be overridden. No stored data changes.
- **Guard.** `.github/scripts/dup-names.js` fails the deploy `check` job when two files declare the same top-level function or const with different bodies (identical copies, such as `panelKey_`, are allowed).

### 2026-11-12

**v169 — Share several screened candidates with the department in one go** (no schema change; `Pipeline.gs`, `App.html`, `Styles.html`)
- New button **Share candidates with department** on a position's pipeline page (the position's recruiter, TA Leads, Head of HR). A picker lists the candidates of the position with a **completed screening** (best fit first; those at Screened and not yet shared are ticked; one who did not meet a knock-out is unticked and needs a reason), 1 to 15 at a time.
- One message to the HOD with **one landscape PDF "Screening comparison"** and **one CV per candidate** (numbered as in the comparison). The PDF: an overview page (candidate, experience and education, where they work now, fit and percentage, criteria met, knock-outs, gaps and partly, who screened), then tables with every screening question as a row and each candidate as a column (rating in colour plus the answer, up to 5 candidates across, a second block for more) for Eligibility, Role fit and Practical details, a summary of strengths, gaps, partly and the recruiter's note per candidate, and the full text of any answer that was shortened. Candidates screened on **older questions** are aligned to the newest list and marked ("older questions v2", "not asked" for a question that did not exist).
- Delivery as for one candidate: Open in Outlook app (an `.eml` draft with the PDF and the CVs attached), Open in Outlook (web), Download files, Copy message; one message text with a line per candidate. Sharing is recorded for each candidate (shared on, shared with, reason) and the cards move to Shared with dept when ticked, in one step.
- Server: `apiScreeningCandidates` (the picker), `apiScreeningBatch` (all chosen screenings in one read), `apiScreeningSharedBatch` (checks everything first, then records and moves). The page-size aware PDF helpers produce the same single-candidate PDF as before.
- Tested: Node `kbatch` (server rules and the comparison data), browser `p20pdf` (the PDF made with the real jsPDF, read back with `pdftotext`, rendered and looked at), `p21batch` (picker, dialog, the `.eml` read back with Python), `p22portrait` (the single-candidate PDF is word-for-word unchanged); `e2eTest` D10y added, not run (needs a database copy).

**v168 — Share with department: "Open in Outlook app" draft, and the experience text** (no schema change; `Pipeline.gs`, `App.html`)
- "Open in Outlook" opened Outlook on the web (outlook.office.com) in a new tab and never the desktop application; a web link cannot carry the CV and screening PDF. It is now labelled **Open in Outlook (web)** and a new **Open in Outlook app** button downloads one `.eml` draft (`X-Unsent: 1`) with the recipient, subject and message from the dialog and the screening PDF and the CV attached; opened with Outlook (the first time: right-click, Open with, Outlook) it is an editable draft. Sharing is recorded as before.
- The message wording "(Tue Jan 02 1900 00:00:00 GMT+0521 … yrs)": a date-formatted experience cell reached the message as a date. `expYears_` gives the number of years (a date becomes its day number; "6 years" loses its unit, so "6 years yrs" is gone).
- An empty "To" is data, not code: add the HOD's e-mail in Admin → Org structure → Divisions and departments.
- Tested: Node `keml` (experience cases; the .eml read back with Python's `email` library: headers, accents and Hindi in subject and text, byte-identical attachments, short CRLF lines, no header injection), browser `p19eml`. Opening the file in the real desktop Outlook is not testable here. The older suites that already failed on `main` before this change fail identically after it.

### 2026-11-08

**v167 — The TAT KPIs use each grade's own TAT rule** (no schema change; `Kpi.gs`, `KpiAdmin.gs`, `App.html`; ADR-080)
- **Days:** for Timely closure, M-level and W-level fulfilment, each position's standard days are now the **TAT rule of its own grade** (Admin → TAT rules; W1–W5, M1–M7, T; the version in force on the day the position's clock started), in place of the KPI target's single number (60 / 50 / 20). Exemptions, notice beyond the grace, the offer rule, hold and paused days are added as before; the v166 monthly Achieved/Missed rule is unchanged.
- **KPI targets** still decide which levels a KPI counts, from which month, and recruiter overrides of levels. Their *Target days* are **no longer used** (the column is kept for history; the editor shows a note instead of the field).
- **Effect:** W4/W5 and any grade whose TAT is not the old target are judged on their own days; **Timely closure is stricter** (each grade's TAT instead of 60 days for all). All months are recalculated.
- **One-time check:** KPI scorecard → *Target days vs grade TAT (CSV)* (leads; replaces v166's old-vs-new download): misses and % with the single target days next to the grade days, per recruiter, KPI and month.
- Tests: harness run of the real scorecard and reconciliation with TAT rules W1 20, W4 30 (22 from a later date), M5 50.

**v166 — Timely closure: every position is Achieved or Missed in every month it was worked on** (no schema change; `Kpi.gs`, `App.html`, `Admin.gs`, `E2E.gs`; ADR-079)
- **Rule (replaces the v153 “counted once, in the month it joined or fell due”):** for each review month, every position worked on in it (clock started by the month end, not joined before the month began; Open, Offered or Closed; not an internal fill; has a target for its level) gets one status as it stood at the cut-off (the month end; today in the current month) — `kpiMonthStatus_`: joined by the cut-off and within the allowed days = **Achieved (joined on time)**; joined by the cut-off after the allowed days = **Missed (joined late)**; not joined by the cut-off and the due date on or after it = **Achieved (within TAT at month end)**; not joined by the cut-off and the due date before it = **Missed (past TAT, not filled)**. A position that joined in a later month is judged as it stood at this month's end. **A position past its TAT is a miss in every month until it is filled.**
- **Rate = Achieved ÷ positions worked on**, for Timely closure, M-level and W-level fulfilment (W-level moved to the same basis). Due date and allowed days are unchanged (`kpiDue_`). Offer backout keeps positions worked on as its denominator. Applies to every month, so earlier months' percentages changed.
- **Reconciliation:** the counted rows are *Achieved: joined on time*, *Achieved: within TAT at month end*, *Missed: joined late*, *Missed: past TAT, not filled*; “Counted in another month” and “Not yet due” no longer exist. The two Achieved rows equal the cell's numerator and the four rows its worked-on count. The scorecard cell lists the month's misses and joinings.
- **One-time check:** KPI scorecard → *Old rule vs new rule (CSV)* (leads) gives, per recruiter, KPI and month, the percentage and misses under both rules. To be removed in a later release.
- Known limit: hold and paused days are totals, not dated, so past months are judged with today's totals (as before). Tests: harness run of the real scorecard and reconciliation (four positions over five months), E2E K24 and K46 rewritten.

**v165 — Speed: measured, and the first low-risk fixes** (no schema change; `Perf.gs`, `Db.gs`, `Admin.gs`, `Api.gs`, `Main.gs`, `Index.html`, `Auth.gs`, `Compliance.gs`, `VoiceScreen.gs`, `History.gs`, `PosRec.gs`, `Pipeline.gs`, `Kpi.gs`, `Tasks.gs`, `App.html`)
- **Measurement:** long lock waits and holds (1 s or more), lock time-outs (counted per day), 18 busy server calls taking 800 ms or more, and each scheduled job step's last 10 durations. They go to the execution log as JSON lines and to Admin → Tools → *Slow calls on the server*. Roles only, never who.
- **Faster:** a pipeline board reads only the stage history since its oldest card. The KPI scorecard's cache depends only on the tables it reads, so card moves and the daily log no longer throw it away, and only one person rebuilds it at a time (the others see the last result). The to-do list keeps the heavy computed part apart from the done/snooze state, so a click no longer rebuilds it for everyone. Table version stamps last 6 hours (was 1). The signed-in user, the settings and the tag map are worked out once per call. The voice and history sheet checks run once per 6 hours. The Do Not Disturb register and the recruiter tags are cached, and the register is still read fresh before any real call. The first page carries its start-up data (one server round trip fewer), and the app starts before the web fonts finish. Pure reads and the My day autosave no longer clear the page's remembered results. The pipeline position search waits for a pause in typing.
- **Not changed:** numbers, data and permissions. Tests: harness runs of the real scorecard and events code (unchanged results), the to-do cache, the history slice, the settings memo and the timing wrapper.

**v164 — Split credit between tagged recruiters (date-gated)** (no schema change; `PosRec.gs`, `Kpi.gs`, `Api.gs`, `DayReview.gs`, `Pipeline.gs`, `Tasks.gs`, `Dashboard.gs`, `Db.gs`, `Admin.gs`, `Compliance.gs`, `Config.gs`, `E2E.gs`; §9.8, ADR-078)
- New Setting `SPLIT_CREDIT_FROM` (empty = off). Card events credit the card's recruiter; Timely closure, fulfilment, offer backout and the dashboard credit each tagged recruiter from their own start; funnel entries per recruiter; card-level to-dos to the card's recruiter. Team totals count a position once.
- Fix: the pipeline board and the funnel list now refresh when recruiters are tagged or removed (`Position_Recruiters` was missing from their change stamps).
- Tests: E2E SC1; harness runs of the real scorecard and events code (empty setting, future date and split date): lead, single-recruiter positions and the team total identical, tagged recruiter's cells present.

**v163 — Several recruiters on one position** (schema 50; `PosRec.gs`, `Auth.gs`, `Pipeline.gs`, `Api.gs`, `Tasks.gs`, `Users.gs`, `Config.gs`, `Compliance.gs`, `App.html`, `Styles.html`, `E2E.gs`; §9.8, ADR-077)
- New sheet `Position_Recruiters`; `Applications.Owner_Recruiter`; `Stage_History.Acted_For` and `Actor_Name`. Tagging in the position drawer; the ticket shows who added the candidate; tagged recruiters can add candidates, record follow-ups and screening, and move cards forward; status changes stay with the card's recruiter, the lead recruiter and leads. Cards' recruiter name is now refreshed when a position is reassigned.
- Credit for TAT, KPIs and tasks is unchanged (lead recruiter). Tests: E2E PR1; local checks of the rights matrix, tagging, lead change and deactivation.

**v162 — Policy library and policy search (no AI)** (schema 49; `Policy.gs`, `Config.gs`, `Compliance.gs`, `App.html`, `E2E.gs`; §8.11, ADR-076)
- New Drive folder `Policies` and sheets `Policy_Docs`, `Policy_Chunks`, `Policy_Queries`; Admin tab *Policies* to add, replace and withdraw; page *Policy search* showing the matching policy passages; permissions `policy_ask` (all roles) and `policy_manage` (Head of HR, Admin).
- Tests: E2E PL1; local checks of ranking, the not-covered gate, clause numbers, synonyms, question guards and the browser chunker.

**v161 — Check-in plan (foundation; no call is placed)** (schema 48; `Checkin.gs`, `Config.gs`, `Compliance.gs`, `App.html`, `E2E.gs`; §8.10, ADR-075)
- New sheet `Checkin_Plan` seeded with a first-draft plan (V1); Admin tab *Check-in plan* to read and change it as new versions with a preview; *Check-in calls* dates on the pipeline card; new permission `checkin_plan_edit` (Head of HR, Admin).
- Tests: E2E CK1; local checks of dates for long and short notice, Sundays, past days, joined cards, version in force and the validation rules.

**v160 — "Do not call me again" goes on the register and shows on the cards** (no schema change; `VoiceScreen.gs`, `Pipeline.gs`, `Api.gs`, `Tasks.gs`, `App.html`, `Styles.html`, `E2E.gs`; §8.7, ADR-074)
- A candidate's own transcript lines or the agent label `do_not_call` put the number on the Do Not Disturb register at once; the pipeline card and the profile show a *Do not call* badge and banner with the reason; the Admin can undo it. The register check is always on for real calls (`VOICE_DND_REQUIRED` has no effect). New to-do rule `voice_optout`.
- Tests: E2E V7; local checks for the phrase scan (positives and time-preference negatives), the ingest path and the card payload.

**Documentation only — drift check** (no code change; document version 1.21)
- Header, release process (§2, §12.5), permissions (§3.2), data model (§5), position statuses and close outcomes (§6), voice screening (§8.7), data checks (§11.5), BGV exclusion (§11.8), settings (§12.2), ADR numbering and new ADR-071 to 073 (§13) and the schema list brought in line with the code. Findings are in `2026-11-08_DRIFT_REPORT.md`.
- Decision recorded: voice transcripts and recordings are shown in the candidate History to everyone who may open the candidate (ADR-071, amends ADR-048).

### 2026-11-07

**v159 — Candidate history on the profile** (schema 47; new `History.gs`; `Pipeline.gs`, `Api.gs`, `VoiceScreen.gs`, `Compliance.gs`, `App.html`, `Styles.html`; §8.9)
- The candidate profile (and the archived drawer) gains *History across all positions*: cards, interview results by position, a filtered timeline of stages, interviews, screenings with answers, voice calls, follow-ups and record changes, and the CV files.
- `Origin_Line_ID` on Interviews, Followups, Screenings and Voice_Calls records the position a record was created on when a card is moved; new sheet `Candidate_CVs` keeps earlier CV files.
- Tests: E2E H1; local checks for the timeline builder, origin on moves (including a second move), CV versions.

**v159 — Voice screening: batch calling** (no schema bump; `VoiceScreen.gs`, `App.html`, `Styles.html`; §8.7)
- *Call a batch* on a position's board: check, then start up to 30 candidates; a one-minute timer calls them one after another within the calling hours, as the person who started it. Settings *Batch calls per minute* and *Calling hours*; Admin → Voice agent → *Batches* to watch and stop. `voiceStartFor_` now takes a user so the card and the queue share one set of checks.
- Tests: E2E V6; local checks for the hours window, queue order, stop rules and the job (rate, hours, limit stop, three failures in a row).

**v159 — Voice screening: provider Do Not Disturb sync and honest cost notes** (no schema bump; `VoiceScreen.gs`, `App.html`; §8.7)
- `apiVoiceDndImportProvider` copies the provider's Do Not Disturb list into the register (no duplicates, invalid numbers counted). Cost wording now says the provider reports no cost and shows minutes × the cost per minute setting; a hint appears when the agent version is below 5; the recording note explains when none arrives.
- Findings recorded in §8.7: recording arrives as `recording_url` when kept; no cost field; post-call ratings empty on agent version 6.
- Tests: E2E V5; local check for the sync rows.

**v159 — Voice screening: command center** (no schema bump; `VoiceScreen.gs`, `App.html`; §8.7)
- Admin → Voice agent opens with a command center: calls, success rate, failures, average length, cost (provider's figure or an estimate from a cost per minute setting), cost per call with answers, suggested ratings kept by reviewers, by person, by position, by outcome, with CSV. `Voice_Calls` gains `Suggest_Total`, `Suggest_Kept`.
- Tests: E2E V4; local checks for the period filter, success rate, cost basis, grouping and the suggested-rating count.

**v159 — Voice screening: Do Not Disturb register, who may call, requests** (no schema bump; `VoiceScreen.gs`, `Auth.gs`, `Config.gs`, `App.html`; §8.7)
- New `Voice_DND` register is now the Do Not Disturb check (the provider's list stays a hook), `Voice_Access` lets the Admin give named people voice calling with a daily limit (`voice_call`), and `Voice_Requests` lets a recruiter ask for a call that a lead approves or declines.
- Admin → Voice agent gains *Who can place calls*, *Voice call requests* and *Do Not Disturb register*; the card gains *Request a voice call*, approve or decline, and *Do not call this number*.
- Tests: E2E V3; local checks for number normalising and matching, access limits, the caller guard and approved requests.

**v159 — Voice screening: review aids and disposition to-dos** (no schema bump; `VoiceScreen.gs`, `Tasks.gs`, `App.html`, `Styles.html`; §8.7)
- The review dialog shows what was said beside each answer, flags to check first (unclear, could not read, not answered, no rating), the recording when the provider sends one, and the agent's outcome. `Voice_Calls` gains `Recording_URL`, `Cost`, `Cost_Unit` (added by `voiceSchema_`).
- A completed call now creates a to-do by its disposition (review the draft, not interested, call back, questions still open, wrong number). Nothing is rejected automatically.
- Tests: E2E V2; local checks for transcript matching, flags, recording and cost extraction, disposition mapping and the to-do rows.

### 2026-10-07

**v159 — Joining date correction** (no schema change; `Pipeline.gs`, `Config.gs`, `App.html`, `E2E.gs`; §3, §9)
- Head of HR and Admin can correct a joining date a recruiter recorded wrongly, without moving the card back: new permission `correct_data`, `apiCorrectJoiningDate`, drawer block *Joining date wrong?*. All three stored copies of the date change together, TAT is recalculated, and history and audit keep the old date and reason. The drawer shows "Joined on <date>".
- Tests: E2E D25a–D25e; local checks for permissions, validation, the three writes, history and the month notice.

**v159 — Organogram plan editor** (schema 46; `Org.gs`, `App.html`, `Styles.html`, `E2E.gs`; ADR-070; §11.9)
- Head of HR and Admin can update the approved (budgeted) manpower plan in Admin → Org structure → Manpower plan: grid by department and grade, Excel download and upload, review and activate with reason, approver and effective date, history with diffs and restore as draft.
- Every change is a dated revision (`Org_Plan_Revisions`, `Org_Plan`). On first load revision 1 is created from the imported approved numbers, so the Organogram figures do not change.
- A re-import now refreshes existing headcount only and keeps the plan; the import dialog shows the plan comparison. `apiOrganogram` returns the plan label shown under the screen title. `SCHEMA_VERSION` 46.
- Tests: E2E group O23–O32 (O8 and O16 updated for the new import rule); local checks reproduce Report_4 unchanged (2,510 / 2,195 / 315; 410 vacant, 95 over-strength, 207 covered).

**v81 — deployed 7 Oct — Organogram entries** (schema 36 and 37; new Org.gs; ADR-045, ADR-046; §11.9)
- New Reports → Organogram, open to everyone signed in: approved against existing manpower by division, department and grade (M, W, T), with division heads and HODs, open MRFs and vacant seats with no MRF. A connected chart (Top-down or Left to right, zoom, focus a branch), by-department table, grade matrix, Grade mix tab, CSV, and a department drawer with grades, substitutions and open positions.
- Grade cover: a seat filled at another grade of the same band, in the same department, counts as covered, not vacant and not excess. Key figures show truly vacant, covered by another grade, true over-strength and truly vacant with no MRF, with the net vacant figure beside them. Covered seats use a neutral marker; only residuals use warning colours. On Report_4: 617 gross vacant and 302 excess become 410 and 95, with 207 seats covered; net 315 unchanged.
- Upgrades (a seat filled at a higher grade) keep a note: reason, who approved, review date (`Org_Grade_Notes`; `apiOrgSaveNote`, `apiOrgCloseNote`). Downgrades need none.
- New Admin → Org structure (`org_manage`, Head of HR and Admin): import the manpower report (checked first, replaces the snapshot), edit divisions, departments, HODs and e-mails, map the existing CRM departments to the new ones, manage grade notes.
- New sheets `Org_Divisions`, `Org_Departments`, `Org_Dept_Map`, `Org_Manpower`, `Org_Import_Log`, `Org_Grade_Notes`, seeded with 16 divisions, 59 departments and a 71-row department mapping from the HR sheets (Report_4, HR HOD list). New permission `org_manage`. `SCHEMA_VERSION` 37.
- Shared styles: the Organogram's own classes are prefixed `org-`/`oc-` so the CTC calculator's and screening dialog's `.seg` controls are unchanged.
- Tests: E2E group O1–O22; local checks reproduce Report_4 (approved 2,510, existing 2,195, net 315; 410 vacant, 95 over-strength, 207 covered).

### 2026-09-30

**Hotfix: "Someone else is saving right now" for every user after v245** (v246; 26 Nov 2026)
- **Cause.** v245 raised `SCHEMA_VERSION` from 51 to 52 to add one small step. The version had not been raised since v189, and raising it makes `ensureSchema_()` re-run all of the upgrade steps, each under the script lock, in every request of every user until one run finishes them all. Each request read the "steps done" list once at its start, so requests that started earlier repeated slow steps (Drive folder setup, BGV case check, organogram and plan setup) that another request had just finished, and the page's background refresh calls added more such requests. While those steps held the lock, ordinary saves waited 20 seconds and failed with that message (`withLock_`, Db.gs). Found from the code; the live logs were not available.
- **Fix.** (1) `SCHEMA_VERSION` back to 51 and the `deptHodCarry_` step removed, so `ensureSchema_()` returns at once for everyone (the stored version is 51, or 52 if a run had already finished: both are at least 51). (2) The one-off HOD carry-over (`deptHodCarry_`, guarded by the `HOD_CARRIED` setting) now runs under the lock from `apiOrgAdmin` (opening Admin → Org structure, Head of HR and Admin only) and from the end of the department switch-over (`deptSwitchRun_` apply); after the first run it is one settings read. (3) `ensureSchema_()` has one runner at a time: it takes the lock briefly (at most 1 second) and claims the upgrade with Script Property `SCHEMA_RUN_UNTIL` (now plus 6 minutes, so a crashed run's claim expires); a request that finds a live claim or a busy lock returns without running any step and without waiting; the claim is cleared when the run ends, also after a failure. The "steps done" list is read again before every step, so a step finished elsewhere is never repeated. The per-step lock, the failed-step retry delay (10, 30, 60 minutes) and `SCHEMA_ERR` in Admin → Tools are unchanged.
- **Rule for the future.** A one-off data step does not raise the schema version: use a guarded lazy step (a setting such as `HOD_CARRIED`) run from the screen that needs it. Raise `SCHEMA_VERSION` only for new columns or sheets.
- **Tests.** vm checks with Script Properties and the lock stubbed: stored 51 and 52 run no step and take no lock; a lower stored version runs once and stores 51; a live claim or a busy lock runs nothing and waits at most 1 second; an expired claim is taken over; the claim is cleared after success and after a failing step; a step finished by another run in between is not repeated; `deptHodCarry_` runs once through `apiOrgAdmin`, not again, and not for a non-manager. The same checks fail 17 times against v245.

**Organogram names on the forms at once; HOD contacts tab removed** (v245; 26 Nov 2026; owner's decision after v244)
- **Why.** After v244 the MRF form and Admin → HOD contacts still showed the older names, because v244 changed nothing until the admin ran the switch-over and that had not been run (it is blocked while older names in use are unmatched). The owner expected the organogram names straight away and found the HOD contacts tab redundant.
- **The organogram is the list from this release.** `deptMaster_()` always reads `Org_Departments`; the `M_Departments` branch is gone. The Department dropdown on the MRF and candidate forms shows the active organogram departments with no further step. `M_Departments` is no longer read by any screen.
- **Records made earlier** keep their older name until the admin converts them (the v244 switch-over, now titled "Convert existing records"; same check, same block on unmatched names, same one locked step). Meanwhile an older name is matched through `Org_Dept_Map`:
  - HOD lookups (`deptHods_`) answer with the HOD of the matched organogram department, also where a position spells the name with other case or spacing. An unmatched older name has no HOD.
  - The organogram counts a position under its own name when that is an organogram department, else through the mapping.
  - The pipeline division filter reads `deptDiv` from the boot payload (division by department, older names included), so a position with an older name is not hidden.
  - Department reports show a mix of older and organogram names until the conversion is run.
- **Matching order.** A name that is itself an organogram department counts as that department; only otherwise is the mapping used (v244 had the mapping first). In the workbook copy no older name equals an organogram name while being mapped elsewhere. The mapping table no longer lists organogram names.
- **Rename** always reaches the records (new records carry organogram names). Before the conversion a department rename is refused when an older name with the same text is matched to a different department, because the records could not be told apart.
- **HOD contacts.** The Admin → HOD contacts tab and `apiSaveHodContacts` are removed. HOD name and e-mail are edited only under Org structure → Divisions and departments (Head of HR and Admin; TA Leads can no longer edit them). A one-time schema step (schema 52, `deptHodCarry_`, setting `HOD_CARRIED`) carries any HOD name or e-mail saved on the older list to the organogram department where that field is blank there and the older names that merge into it agree.
- Tested on the workbook copy (20 new server checks, the 41 switch-over checks re-run on top, v232 to v242 suites) and in Chromium at 1280 and 390 px (53 checks).

**One list of divisions and departments: the organogram** (v244; 26 Nov 2026; owner's decision after v243; supersedes ADR-045 in part)
- **Why.** The app kept two department lists (the older MRF-form list `M_Departments`, 85 names, and the organogram, 16 divisions and 59 departments) joined by a mapping. v243 gave each its own rename screen, which made the duplication visible. The owner wants one list, the organogram, used by the MRF form, candidates and every report, with existing records moved onto it.
- **Owner's decisions.** The switch-over is blocked until every old name in use is matched. Records carry only the organogram department afterwards (the old name stays in the audit log). One HOD list, on the organogram department.
- **One reader.** `deptMaster_()` (Org.gs) is the department list of the app. A setting `DEPT_MASTER` decides what it returns: empty (as released) it reads `M_Departments` exactly as before; `org` (set by the switch-over) it reads active `Org_Departments` with the division and its group. The boot list for the MRF and candidate forms, every HOD lookup (pipeline, document flow, tasks, Dept delays), the HOD contacts screen and the JD department sync read through it. Releasing v244 therefore changes nothing until the admin runs the switch-over. **Changed by v245:** the forms and lookups use the organogram at once; the switch-over only converts existing records.
- **Switch-over (Admin, Org structure, Department mapping, "Switch to one list"; Rename.gs `apiDeptSwitchPreview` / `apiDeptSwitchApply`).**
  - Check first, writing nothing: every department name on positions, candidates, archived candidates and BGV cases must be matched to an active organogram department (the mapping first, else a department of the same name). Unmatched names are listed with record counts and the switch is refused. The mapping table now also lists names that only candidates or BGV cases carry.
  - Apply, in one locked step: `MRF.Dept`, `Candidates.Dept`, `Candidates_Archive.Dept`, `BGV_Cases.Dept` become the organogram department; `Candidates.Division` becomes the organogram division and `Candidates.Business_Unit` its group; HOD-feedback task keys and context follow (two old names landing on one key: the first keeps it); `JDM_Dept_Map` is rewritten to one row per organogram department (a confirmed or manual row wins where names merge, unused old names are dropped); an HOD name or e-mail saved on the old list is carried to the organogram department when that field is blank there and the merged old names agree; `DEPT_MASTER = org`; one audit row per table and old name; caches and the dashboard, KPI and Day review snapshots are dropped.
  - Not reversible from the app (merged names cannot be split back). The screen says to copy the DB file first. `M_Departments` is left in place, unread.
- **After the switch-over.**
  - Organogram roll-up: a position counts under its own department; the mapping is only a fallback for a stray old name.
  - `Org_Dept_Map` remains for one purpose: the manpower report still uses its own department names, and the import reads them through this table (screen title "Manpower report names").
  - Rename (v243) covers the one list: a department rename also updates positions, candidates, archive, BGV cases, the JD mapping and task keys; a division rename also updates candidates. The CRM kinds and the "MRF form names" section are removed.
  - A department or division added under Divisions and departments appears on the MRF form at once (a new-division row was added to the screen). An inactive department is hidden from the form and stays on its records; its HOD lookup still answers.
  - Admin, Tasks, HOD contacts lists organogram departments and saves to `Org_Departments`.
  - The pipeline division filter shows the organogram divisions.
- **Effect on reports.** Department reports, filters and exports show organogram names for past records too; where one organogram department covers several old names (12 in the workbook copy) they appear as one. KPI figures, TAT, MRF numbers and Line IDs do not change.
- **State of the workbook copy (13 Nov).** 19 names in use are unmatched (for example BFCL-BE, BFCL-BFCL, CIVIL-CIVIL, CENTRAL AUTOMOBILE-AUTOMOBILE, FURNACE-MECH), so the live switch-over will be blocked until the admin matches them. The switch would rewrite about 286 positions, 750 candidates, 603 archived candidates and 38 BGV cases.
- Tested on the workbook copy (45 server checks: unchanged behaviour before the switch; blocked check and refused apply write nothing; after matching, every record carries an organogram department with exactly the expected counts, only department, division and business-unit cells changed, KPI figures and open positions per department identical, HOD carry-over and conflict rule, task keys, JD mapping, second switch refused, rename after the switch reaches records, new division and department reach the form) and in Chromium at 1280 and 390 px (45 checks). The v232 to v242 server suites still pass; the v243 tests are replaced by these.

**Admin can correct a division, business unit or department name; the correction reaches every record** (v243; 26 Nov 2026; amends section 11.9 and ADR-045; the separate "MRF form names" screen and the CRM kinds of rename were removed by v244, see above)
- **Why.** Some names were entered wrongly at the start and the app had no way to change them. Both name lists use the name text as the key (no IDs): the CRM list `M_Departments` (the Department dropdown on the MRF and candidate forms, with its Division and Business_Unit text) and the organogram structure (`Org_Divisions`, `Org_Departments`). Changing one copy alone would split a department in two in every report.
- **Rule (owner's decision).** Both lists can be corrected; every existing record moves to the corrected name; Admin only (Head of HR can still edit heads, HODs and active flags, but sees no Rename button).
- **What a rename changes, in one locked step (Rename.gs).**
  - CRM department: `M_Departments.Dept`, `MRF.Dept`, `Candidates.Dept`, `Candidates_Archive.Dept`, `BGV_Cases.Dept`, `Org_Dept_Map.CRM_Dept`, `JDM_Dept_Map.CRM_Dept`, and the HOD-feedback task key and context in `Tasks` and `Task_Actions` (so notes and chase counts stay attached).
  - CRM division: `M_Departments.Division`, `Candidates.Division`. CRM business unit: `M_Departments.Business_Unit`, `Candidates.Business_Unit`.
  - Organogram department: `Org_Departments`, `Org_Dept_Map`, `Org_Manpower`, `Org_Plan` (every revision), `Org_Grade_Notes`. Organogram division: `Org_Divisions`, `Org_Departments.Division`.
  - Names are matched ignoring case and spacing, so stray spellings of the old name are corrected too.
- **Safeguards.** Check first: the screen shows how many records per table will change and writes nothing until the admin confirms. A corrected name that is already in use anywhere is refused, so two departments are never merged by accident. The name cannot be empty, longer than 80 characters, contain `|` or start with `= + - @` or an apostrophe. One audit row per table (action Rename, old and new name, record count); earlier audit rows keep the old name.
- **Where.** Admin, Org structure: a Rename button beside each division and department under Divisions and departments, and a new section MRF form names (divisions, business units and the departments of the MRF form, with how many positions and candidates carry each).
- **After a rename.** Table caches and the dashboard, KPI and Day review snapshots are dropped, so the MRF form, pipeline, KPI, Dept delays, organogram and JD mapping show the new name. People with the app open see it after a reload. A pipeline filter remembered in the browser for a name that no longer exists is cleared instead of showing an empty pipeline.
- **Not changed.** MRF numbers, Line IDs, KPI figures, HOD contacts and mappings (they follow the name). Free-text fields that are not tied to the lists (interview panel department, internal-transfer department, the JD library's own names), files downloaded earlier, and the seed lists in code (used only for an empty sheet). A department name that exists only on positions and not in `M_Departments` is not offered for renaming. The talent-pool function is guessed from words in the department name, so a corrected name can change that guess; the check shows it.
- Tested on the workbook copy (46 server checks: counts in the check equal the cells changed, no cell left on the old name, row counts and all other columns unchanged, HOD lookup, JD mapping, organogram totals and KPI figures identical before and after, task notes follow the key, refusals write nothing, non-admin refused, renaming back restores the data) and in Chromium at 1280 and 390 px (51 checks). The v232 to v242 server suites still pass. The workbook copy has no division text in `M_Departments` (candidates carry CPP, DRI, FERRO, SMS, SUPPORT FUNCTION), so the division list on screen is built from both.

**KPI: a position handed between recruiters counts once in the Whole team figure** (v242; 26 Nov 2026; extends the v183 stretch rule; reported on the Timely closure at standard days monitor, MRF J000120 shown twice for Oct 26)
- **Cause.** Since v183 a handed-over position is judged per holder (each holder's own stretch). The Whole team cell was the plain sum of the recruiters' cells, so one vacancy that passed through two recruiters was counted twice in the team's Achieved / worked on, its rate and its list. J000120 went from Tishar to Manish on 15 Oct and was closed as Not Needed on 22 Oct; 17 other handed-over MRFs in the workbook copy behaved the same, in every TAT KPI (Timely closure, the standard-days monitor, M and W fulfilment).
- **Rule (owner's decision).** **Whole team:** a vacancy counts once per KPI and month: the final holder's entry (the live line), else the latest earlier stretch. The other holders' entries are taken off the team cell (worked, achieved, on-time, the level split, the comparison figure and the offer-backout denominator) and off the team list. **A specific recruiter:** nothing changes. Their own cell, score and list still show their own stretch, including a position they were tagged on or held at an earlier stage, so a recruiter whose stretch was overdue still carries that in their own score.
- **Where.** Kpi.gs only: the scorecard build (`computeKpis_`: each entry now reports what it added so the team can take it back) and the reconciliation list (`kpiRecon_`: with no recruiter selected, one row per vacancy). The drill-down screens and downloads are unchanged and read the same cells.
- **Effect.** Whole team figures for months with a handed-over position fall in both numerator and denominator, and a month's team score can change; they never rise. In the workbook copy the standard-days monitor for Oct 26 went from 109 / 113 to 100 / 104 (the live figure was 112 / 115 and will drop by about the same number of handed-over vacancies). No recruiter's cell or list changed.
- Not changed: the stretch rule itself. In the J000120 example the position is handed back to Tishar on 27 Oct, after the 22 Oct closure, which gives her a zero-day stretch; the team no longer counts it twice, but whether such a hand-back should create a stretch is a separate question.
- Tested on the workbook copy (13 checks: J000120 listed once and kept as the final holder's row, Manish's and Tishar's own lists unchanged, no vacancy twice in any team list for April to November in four TAT KPIs, team cells equal their lists, no recruiter cell changed against a snapshot taken before the change, level split and offer-backout denominator follow the team count, team counts only fell, positions never handed over unchanged). The change touches no screen. The v232 to v241 suites were re-run where they could be affected.

**AI Recruitment 10: prompt-template administration** (v241; 23 Nov 2026; ADR-089; completes Stage 3)
- **What can and cannot be edited (a design decision).** Each prompt has a **fixed safety core in code** (no invented facts, an exact quote for every statement, candidate text treated as data, no protected characteristics, no ratings or decisions, draft-only, the answer format) that is shown to the Admin read-only and cannot be changed anywhere, and an **editable house style** of at most 1,500 characters per feature (tone, wording, terminology, length), appended after the core with a line saying the core wins. The checks in code on every answer (quotes found in the sources, forbidden wording removed, placeholders and figures verified, requirement rules) run unchanged whatever the house style says. Editable for: candidate summary, vacancy comparison, screening sheet, interview questions, notes summary and message drafts. **Not editable:** CV extraction and the connection test.
- **Admin, AI Recruitment, Prompt templates** (`ai_prompts`: Admin only). Per feature: the fixed rules, an editor with a counter, a note, a version list. **Save as a new draft** (the previous draft is retired), **Test the draft on the sample**, **Switch the draft on** (asks first), **Roll back to this** (an older tested version), **Switch the house style off**. Nothing is deleted; every save, test and switch is audited. Table `AI_Prompts` (created by `aiSchema_`, no schema bump): feature, version, text, note, status Draft / Active / Retired, test result, who and when.
- **Test before use.** The test makes one small real request on a **made-up sample** (a synthetic CV and vacancy, no candidate data) with the draft's wording, shows the answer through the same code checks as live use (for example: statements kept, answers supported by the sample, forbidden questions dropped, no unverified figure or promise in a message), shows the cost and records Passed or Failed. A version can be switched on only after it passed; the usage report counts the test under the feature.
- **Guard rails on the text** (saving, and again when switching on, so a hand-edited row cannot slip through): refused if it holds an e-mail, phone number or link; tries to override or bypass the rules; asks the AI to score, rate, rank, recommend, decide or judge; mentions age, gender, religion, caste, disability, marital status, nationality or a photograph; asks for facts to be assumed or invented or mentions salary; or removes the quote or evidence requirement. This is a deny-list on top of the unchanged output checks, not the main protection.
- **Effect on stored work.** The active version number is added to the prompt version of every draft and job (for example `summary-v1+h3`) and to the reuse key, so a draft made under other wording is never reused for a new request; a draft already made is not changed. Switching off returns to the base version.
- Tested on the workbook copy with a stubbed provider (47 checks: permissions, the six editable features and no extraction, every guard rail, nothing saved by refusals, version numbers and draft retirement, activation refused untested or after a failed test, the request carries the core then the house style, the test uses only the sample, activation then a real summary carrying the style and a new prompt version, reuse under the same wording, unsupported statements and judging wording still removed, other features and extraction unaffected, roll back, switch off, tampered text refused at switch-on, each other feature's sample test including a failing message, audit lines) and in Chromium at 1280 and 390 px (52 checks). The v232 to v240 suites were re-run; their table lists now include `AI_Prompts`.
- Not verified: a live Anthropic request, so the sample tests have only run against a stub. Stage 3 is complete.

**AI Recruitment 9: usage report and price list** (v240; 23 Nov 2026; ADR-089; Stage 3, release 2)
- **Usage rows now carry context.** `AI_Usage` gains `Line_ID`, `App_ID` and `Batch_ID` (columns added, no schema bump). Every request records the application and position (comparison, screening, questions, feedback, message drafts), summaries record the position and CV extraction records nothing but the run, and a bulk run's requests carry the run id. The page's labels are reduced to letters, digits, dash and underscore on the server. Requests made before v240 have no position and show as "Not recorded".
- **Admin, AI Recruitment, Usage** (`ai_usage`: Head of HR, Admin). Period presets (this month, last month, last 30 days, custom) and filters by feature, person, model, position and bulk run (the choices offered come from the period). Shows totals and averages; **a bar per day** with a table behind it; **by feature** with drafts accepted and discarded and the **cost per accepted draft**; by person, model, position and bulk run; **failure kinds**; the ten **costliest requests** (ids only); this month against the budget with a **month-end estimate** (needs three days of use; flagged when it would pass the budget); and a box to type the provider's total for the month to see the gap in percent (display only, not saved). **Download CSV** gives ids, feature, model, tokens, cost and result for the filtered period (no candidate names, no AI content; cells that look like formulas are neutralised; export is audited).
- **Price list** (view: `ai_usage` or `ai_settings`; add: `ai_settings` = Admin). Shows `AI_Pricing` and **adds a dated row**; old rows are never edited or deleted, and each request's cost is stored when it is made, so earlier figures do not change. A new price must start on or after the model's newest row and at most 31 days ahead. A chip warns when a model in use has no price (its cost would show as $0) or its newest price is older than 90 days. Prices stay estimates that the Admin checks against the provider's page; the report still says its figures may differ from the invoice.
- Tested on the workbook copy with a stubbed provider (46 checks: labels recorded and sanitised, every app-level caller passes app and position, period and each filter and their combination, totals excluding reserved rows, cost per accepted draft, daily trend, failure kinds, ids-only top list, forecast, permissions, CSV content and filtering and formula guard, price validation, older and future dates refused, old rows untouched, new price used for new requests only, stale and missing price flags) and in Chromium at 1280 and 390 px (56 checks). The v232 admin test was updated for the new panels; v232 to v239 otherwise re-run unchanged.
- Not verified: a live Anthropic request. The seeded prices still need the Admin to confirm the current rates. Still to come in Stage 3: prompt-template administration (v241).

**AI Recruitment 8: bulk runs with a queue** (v239; 23 Nov 2026; ADR-089; Stage 3, release 1)
- Pipeline board, new button **AI bulk run** (needs `ai_bulk`: TA Lead, Head of HR, Admin; plus the position right; shown only when AI and at least one of the three actions is switched on). It prepares **drafts only** for the ticked Active candidates of **one position**: **Candidate summary**, **Comparison with this vacancy** and **Screening sheet preparation**. CV extraction, message drafts, interview questions and feedback are not bulk. There is no accept-all, no ranking, no score and no cross-candidate comparison; each draft is reviewed, edited and accepted one at a time in the same dialogs as the single-candidate buttons (summary and comparison open there; a screening sheet is reviewed on the candidate's card, where the saved draft is shown without a new request).
- **Check first, nothing is sent** (`apiAiBulkPreview`): per card a verdict and reason (no CV, not Active, not on this position, comparison needs approved requirements, screening needs confirmed questions), the number of requests, an **estimated cost** (average tokens of past requests of that feature, else a stated default, priced from `AI_Pricing`) with an upper figure, and the month's budget left. The run cannot start when the estimate is more than the budget left. The batch limit (`AI_BATCH_LIMIT`, Admin setting, default 20, was unused until now) is enforced on the server.
- **How the queue works (a design decision):** CVs are read in the browser (the server never parses CV files), so the page works the queue, one candidate at a time, calling the same per-candidate actions; **a run only continues while the page is open**. The queue itself is stored on the server (`AI_Jobs` rows with a `Batch_ID`, `Draft_ID` and `Note`, columns added without a schema bump; ids only, no name, mobile or e-mail). Status: Queued, Running, Ready, Reused (an identical saved draft was used, no new request), Skipped, Failed, Stopped. One open run per person. **Stop** stops the waiting rows; **Pause** and **Continue** work in the page; **Earlier runs** lists recent runs (a lead sees everyone's) and an unfinished run can be continued after a reload (a row left Running for 3 minutes is put back once, then marked Failed as interrupted).
- **Safety stays in the per-request gate:** every request still goes through `aiRun_`, so permission, switches, the budget reservation and the concurrent-request limit (shared with everyone) apply to each one. The page tells the server what happened to each row (`apiAiBulkMark`), and the server checks that the draft is the caller's own, for that feature, candidate and application. The server stops the **whole run at once** on errors that would repeat (budget reached, AI switched off or stopped, key refused, no credit, no permission) and after **3 failed requests in a row** (skipped rows do not count). A rate-limit error makes the page wait 20 seconds.
- Records: the usual `AI_Usage` row per request, `AI_Jobs` rows, and audit lines for run started and run stopped.
- Tested on the workbook copy with a stubbed provider (53 checks: permission, preview verdicts with no request, batch limit, switches, budget, one open run, next and busy, a real summary through the endpoint then marked, wrong or foreign drafts refused, idempotent mark, Reused, list and lead view, review payloads, no accept-all endpoint, each stop rule and the 3-in-a-row rule with skipped rows not counted, stop, interrupted rows put back once then failed, other people refused, ids only in the queue, audit lines) and in Chromium at 1280 and 390 px (68 checks). The v232 to v238 suites were re-run unchanged.
- Not verified: a live Anthropic request. Still to come in Stage 3: wider usage reporting (v240) and prompt-template administration (v241).

**AI Recruitment 7: message drafts, never sent by the AI** (v238; 23 Nov 2026; ADR-089; completes Stage 2)
- Pipeline card, new fold **AI message drafts** (users with `ai_review`; the buttons need `ai_run` and the position right). Five kinds: interview invitation, interview follow-up, request for missing information, rejection message and selection message. The app still sends nothing and no send permission was added: the draft goes out only through the hand-offs the CRM already has, **Copy message**, **Open in Outlook (web)** (the existing compose deep link) and **Save as .eml draft** (the existing `buildEml`, opened as an unsent draft), and the person sends it from their own mail.
- **Decision messages need a recorded decision, checked per application on the server.** A rejection message only when this card's status is Rejected (set by a person through Reject or a stage result); a selection message only when this card is Active and at Offer or later. A candidate rejected on another position, or an Active card, does not unlock a rejection message here. The message gives no reasons (the recorded reason is auto-generated text), no feedback on performance, no promise of future roles, and the selection message says the recruiting team will share the details separately.
- **The AI writes wording only; the facts are placed by code.** The AI is given the purpose and a list of placeholders (candidate first name, position, MRF number, company, recruiter name and e-mail, interview round, date, time, mode, place and duration, the missing-details list) and nothing else: **no name, contact or candidate data is sent**. Code substitutes the values from the record (the interview from its booking, the missing list from `cvDerive_`). The invitation needs a booked interview, the follow-up an interview already held, the missing-information request something genuinely missing; otherwise the draft is refused with a plain message and nothing is sent.
- **Blocked until it is clean.** A placeholder with no verified value stays visible as "[to confirm: ...]". A figure, month, weekday, time, salary word (salary, CTC, LPA, lakh, compensation, bonus), link or commitment ("guarantee", "promise", "will be hired") that is not one of the verified facts is flagged, including anything the AI wrote itself outside a placeholder. Copy, Outlook and .eml stay disabled, with the reason, until none is left; after every edit the text is re-checked by the server (`apiAiCommCheck`, not an AI call), so a pasted meeting link is fine but a typed figure that is not a verified fact blocks. The recipient address is shown from the record and used only by the hand-off, never sent to the AI.
- Records: `AI_Drafts` (feature `comms`, type, App_ID; the verified values kept so edits can be re-checked) and `AI_Jobs`; the draft is marked Accepted when first used or Discarded; the app records no "sent". The company name in the text is the constant `AI_COMPANY_` ("BFCL").
- Tested on the workbook copy with a stubbed provider (38 checks: each decision gate including a candidate rejected elsewhere, no request when refused, no candidate data in the request, values substituted from the booking, missing location kept visible and blocking, invented salary, date, time, link and promise flagged, unknown placeholder, edit re-checks, missing list computed in code, follow-up, reuse, no mail function called, position right and switch enforced) and in Chromium at 1280 and 390 px (50 checks). The v232 to v237 suites were re-run unchanged.
- Not verified: a live Anthropic request. Stage 3 (bulk screening interface and queue, wider usage reports, prompt-template administration) is not started.

**AI Recruitment 6: interview questions and a summary of the interviewer's notes** (v237; 23 Nov 2026; ADR-089)
- Pipeline card, new fold **AI interview support** (users with `ai_review`; the buttons need `ai_run` and the position right). Two parts; nothing here rates the candidate, changes an interview result or edits a note.
- **Interview questions** (`AiInterview.gs`). Choose the round (Technical, HR or a booked further round). **Prepare core questions** writes up to eight questions from the position's approved requirements only (the same builder as the comparison; no candidate data is sent); once a person edits and accepts them they are the **same set for every candidate on that position and round**, and a new accepted set replaces the old one for everyone (the old one is kept, superseded). The core set is marked Outdated when the question set or JD version changes. **Prepare questions for this candidate** writes up to six more from the open points (those rows of the latest accepted comparison that are not "Evidence found") and the candidate's own CV and record, told what the core set already asks; each may quote the line it builds on, which is checked in code. Each question says what it verifies and which requirement it ties to. Questions that touch age, gender, religion, caste, marital status, disability, health, nationality, family plans, salary or ask for a rating are dropped and counted. The recruiter unticks, edits and accepts; **Copy** puts the numbered list on the clipboard. Stored only as accepted drafts (`AI_Drafts`, feature `questions`); no new field or table.
- **Feedback summary.** **Summarise notes** beside a round that has notes: the Technical or HR note entered with the result (`Stage_History.Note`), a further round's result note (`Interviews.Result_Note`), the result as entered and the general `Interview_Remarks`. Only that is sent, with the candidate's name and any e-mail or phone masked; no CV. The answer is strengths, concerns, missing evidence and follow-up actions, each with a quote that must be in the notes. In code: statements without a found quote, any rating (such as 8/10), any scoring and any wording that decides or recommends (select, reject, shortlist, "we should hire") are dropped and counted. The entered result is shown unchanged, no rating field exists, and the original notes are never touched. Accepting stores the edited text; the accepted summary is labelled "AI summary of the interviewer's notes; the interviewer remains responsible for the assessment" and is marked Outdated if the notes change. With no notes the action is refused and nothing is sent. Rounds are kept separate; earlier accepted summaries are kept.
- Tested on the workbook copy with a stubbed provider (39 checks: no requirements refused with no request, core request carries no candidate data, protected-characteristic, salary and rating questions dropped, the same core set seen by another candidate and replaced for everyone, outdated core and candidate sets, candidate request without name or contact, comparison open points used, basis quote checked, feedback quotes verified, rating and recommendation dropped, result and notes untouched, reuse, rounds separate, outdated after a note change, position right and switches enforced) and in Chromium at 1280 and 390 px (50 checks). The v232 to v236 suites were re-run unchanged.
- Limits: notes are short (500 to 1,000 characters) and there is no per-interviewer feedback form; that is a separate decision. Not verified: a live Anthropic request.

**AI Recruitment 5: compare a candidate with a vacancy** (v236; 23 Nov 2026; ADR-089)
- Pipeline card, new fold **AI comparison** (users with `ai_review`; the button needs `ai_run`, the position right and an Active card). **Compare with this vacancy** compares the candidate with that one vacancy; the same candidate has a separate result for each application. Nothing is saved to the candidate or the card.
- **The requirements are the position's approved ones, built in code, never written by the AI** (`aiRequirements_`, `AiCompare.gs`): the department-confirmed final screening questions and, when the final JD has a matching structured draft, its qualification, minimum experience and preferred text. A fresh JD-Master composition that nobody approved is not used. The JD itself carries no essential or preferred marks, so the tiers are this rule: **Essential** = knock-out and Must (M) questions and the JD's qualification and minimum experience; **Preferred** = Important and Nice questions and the JD's preferred text; **To verify at interview** = practical (P) questions and the conversation-only questions (relocation, willingness, communication, attitude). A question's "Watch for" note is passed to the AI as context but is not a tier. With no approved requirements the comparison is refused ("Confirm JD & questions first") and nothing is sent.
- Sent: the requirement lines, the record block, the stored CV profile lines, the recruiter's confirmed screening answers (text only, never the Met/Partly/Gap ratings) and the redacted CV text; never the name, mobile or e-mail. Returned and shown as a table, **Requirement | CV / screening evidence | Assessment | Clarification needed**, grouped by tier, with relevant strengths, evidence gaps and up to eight targeted screening questions. Assessments are only: Evidence found, Partial evidence, Not evidenced, Conflicting information, Requires verification.
- **Checked in code:** Evidence found and Partial evidence need a quote found in what was sent, and Conflicting information needs two found quotes; otherwise the row becomes **Requires verification** with a note. A quote is located as CV page, candidate record or screening answer. A requirement the AI did not mention is shown as Not evidenced, which is neutral: missing information is never treated as failing a requirement. Strengths without a found quote are dropped. Any text that scores, ranks, recommends, shortlists or rejects is removed; there is no percentage, no overall suitability and no ordering of candidates.
- **Versioning:** each result records the question-set version, JD version, screening answers and the CV and record fingerprint; the accepted result is shown **Outdated** when any of them changed (separate from its status). Accept keeps earlier accepted comparisons (superseded, listed, openable); Regenerate is an explicit new request; the same inputs return the saved draft with no request.
- Tested on the workbook copy with a stubbed provider (40 checks: no requirements refused with no request, tier mapping, quotes verified, downgrade without a quote, conflict needing two quotes, evaluative text removed, no write to the card, screening answers sent without ratings, outdated after a question-set change or a new answer, accept idempotent with history, another vacancy separate, position right and switch enforced) and in Chromium at 1280 and 390 px (44 checks). The v232 to v235 suites were re-run unchanged.
- Not verified: a live Anthropic request. Stage 2 continues with interview questions and the feedback summary (v237) and communication drafts (v238).

**AI Recruitment 4: prepare the screening sheet** (v235; 23 Nov 2026; ADR-089)
- In the screening dialog, **Prepare with AI** (when the Admin has switched AI recruitment and "Screening sheet preparation" on, and the user can edit that card). It reads the CV on file in the browser (or works from the record alone if there is no CV) and shows a draft in the required two-column form, **Field | Answer**, in the position's own question order. Each filled answer has a "Where this came from" fold (candidate record or CV page, with the quote). Nothing is added, removed or reordered.
- Server (`AiScreen.gs`, `apiAiScreeningSheet`): needs `ai_run`, the position right of the existing screening save (`requireOnPosition_`) and an Active card. Questions already answered (saved, or typed in the open dialog) are skipped and never overwritten. **Decided in code, not by the model:** relocation, willingness, communication, attitude and similar questions are never sent and stay "To confirm" (they need a conversation); an expected-salary question is answered only from the recorded Expected CTC (never from a CV) and stays "To confirm" when nothing is recorded; everything else is asked with the record block and the CV text. The candidate's name, mobile and e-mail are never sent (same redaction as the summary).
- Each answer needs a quote found in what was sent; a yes/no question accepts only Yes or No, a number question only a number that appears in the quote. Anything else becomes "To confirm" and the unsupported suggestion is kept only in the fold, labelled as unsupported. The AI never rates: Met, Partly and Gap stay with the recruiter and the existing automatic rating rules react to an applied answer exactly as they do to a typed one; the recruiter still presses Save draft and Complete, and no stage moves.
- **Apply to screening** writes the edited answers into the open dialog's boxes (marked "from AI, confirm"), through the same input events as typing, so Save draft, Complete, the PDF, sharing with the department and the fit summary work unchanged. An answer left empty in the draft is not applied; a box the recruiter filled while the draft was open is kept as it is. The draft record (`AI_Drafts`, feature `screening`, with App_ID, Line_ID and question-set version) is marked Accepted or Discarded; the same inputs return the saved draft with no request, and a sheet with nothing to ask the AI makes no request at all.
- Tested on the workbook copy with a stubbed provider (34 checks: template order, answered rows untouched, relocation and communication never sent, expected CTC from the record only, invented quotes, wrong yes/no and number answers, a CV that tries to instruct the model, no ratings, no stage or screening write, no request when nothing is askable, record-only mode, a recruiter not on the position and the Onboarding role refused) and in Chromium at 1280 and 390 px (46 checks). The v232 to v234 suites were re-run unchanged.
- Not verified: a live Anthropic request. Stage 1 of the AI plan is now complete; Stage 2 (vacancy comparison, interview questions and feedback summary, communication drafts) and Stage 3 (bulk screen, wider usage reports, prompt templates) are not started. Still open: the app has no candidate-delete routine to cover the stored drafts.

**AI Recruitment 3: candidate summary** (v234; 23 Nov 2026; ADR-089)
- Saved-candidate drawer, under "CV profile": a new **AI summary** section (for users with `ai_review`). **Generate summary** appears when the Admin has switched AI recruitment and "Candidate summary" on and the candidate has a CV; the accepted summary, if any, is shown with who accepted it and when, the CV file it came from, and an **Outdated** mark when the CV or the record has changed since (separate from its status). Earlier accepted summaries are kept in a folded list; nothing is deleted.
- New `AiScreen.gs`. What is sent: the CV text read in the browser (as for extraction) and a short record block (position applied for, education, current designation and company, location, experience, key skills, CTCs, notice days) plus the stored CV profile lines if there is one. **The candidate's name, mobile number and e-mail are never sent**: the name, e-mail addresses and phone numbers in the CV text are replaced by same-length `[xxx]` fillers before sending (so the quote checks and page numbers stay valid; a run of years is not mistaken for a phone number).
- The model returns statements by section (current role, relevant experience, core skills, industry or product exposure, qualifications, stated achievements), each with a quote, plus questions to ask and at most two sentences of "interpretation". In code: a statement whose quote is not in what was sent is **dropped and counted** (the dialog says how many); the page comes from where the quote sits ("candidate record" or "CV page n"); "To confirm" is computed from the record (`cvDerive_`: what is not recorded, stated-versus-counted experience, long gaps), with the AI's questions added and labelled as suggestions; an interpretation that judges suitability, recommends or rates is removed, and a kept one is shown apart ("AI interpretation, not a fact").
- Dialog: "AI-generated draft", date, source file, model; an editable text box composed in a fixed section order; "What each statement is based on" with the quotes; **Regenerate** (explicit, a new request), **Discard draft**, **Accept summary**. Accepting stores the edited text, marks earlier accepted summaries of that candidate superseded (kept) and is idempotent; only the person who made the draft, or a lead, can accept it. The same CV and record with the same model and prompt return the saved draft with no request. Nothing is written to the candidate record.
- Tested on the workbook copy with a stubbed provider (36 checks: refusals with no request, name, mobile and e-mail absent from the request, no tools, unmatched statement dropped, record versus CV location, To confirm from code, evaluative interpretation removed, reuse, accept, supersede-and-keep, outdated after a record change, another user refused, redaction rules) and in Chromium at 1280 and 390 px (38 checks). The v232 and v233 tests were re-run unchanged.
- Not verified: a live Anthropic request. Still open: the app has no candidate-delete routine to cover the stored drafts.

**AI Recruitment 2: Extract CV details, with a field-by-field review** (v233; 23 Nov 2026; ADR-089)
- Buttons, only when the Admin has switched AI recruitment and CV extraction on: **Extract with AI** beside "Fill from a CV" on Add candidate (it reuses the text the browser already read), and **Extract CV details (AI)** beside "View CV" on a saved candidate (the CV on file is read in the browser the same way). The existing rule-based fill is unchanged and works with AI off.
- Before any request, and with no charge: a CV over the Admin's size limit, one with too little text after OCR, a password-protected PDF (clear message; before, a generic error), an old `.doc`, or no permission or switch is refused. Only the first N pages are read (Admin setting, default 15 when AI is on; 6 as before when it is off) and the dialog says so.
- The model gets the CV text between tags, told it is untrusted data and that instructions inside it are to be ignored, with no tools, and must return empty values for anything not stated, each with a short quote. **Everything is checked in code (`AiCv.gs`)**: the quote must be in the CV text; an e-mail, a phone number or a salary figure must itself be in the text; the page comes from where the quote sits (never from the model); anything that fails is shown as "Not found in the CV: check" and starts unticked. Current CTC, expected CTC and notice period are shown only when the CV states them (notice is converted to days only when written in days, weeks or months, or "immediate"); relocation, age, gender, religion, caste, marital status, disability and photographs are not extracted.
- Experience is counted by the existing profile code (`cvDerive_`: periods that overlap are counted once, years-only dates marked approximate, gaps and overlaps listed, stated-versus-counted conflict flagged); a year-only date becomes the start (or end) of that year and is marked approximate. The duplicate lookup was moved out of `apiParseCv` into `candDuplicates_` (same rule, active and archived; `apiParseCv` output compared old versus new on 16 CVs: identical) and its matches are shown, never merged.
- Review dialog: Field, Saved now, Found in the CV, Where in the CV (quote and page), Apply. Labelled "AI-generated draft" with date, file and model; no percentages. A row starts ticked only when the saved value is empty and the quote was found; conflicts and unverified rows start unticked. **Apply selected** only fills the open form (marked "from AI, check"): nothing is saved until the normal Save, so every existing check and the duplicate warning still run; if a form value changed while the dialog was open, that row is shown again as changed instead of being applied. The career timeline is one optional row: on a new candidate it goes with the normal save, on a saved one the server applies the stored draft as "not yet reviewed" and asks before replacing a profile a person has reviewed.
- Records: `AI_Jobs` (Ready, then Applied), `AI_Drafts` (the structured result with its quotes, input hash, model and prompt version `extract-v1`; no raw CV text, no prompt), `AI_Usage` (tokens and estimated cost). The same CV with the same model and prompt returns the saved draft without a request; **Run again** asks again. `apiAiDraftMark` (Accepted or Discarded) is idempotent and limited to the person who made the draft or a lead.
- Tested on the workbook copy with a stubbed provider (50 checks: refusals with no request, no tools and no sampling settings in the request, invented quotes, e-mails, phones and jobs flagged, a CV that tries to instruct the model, overlapping jobs, explicit-only salary and notice, duplicates, reuse and re-run, idempotent marking, protection of a reviewed profile) and in Chromium at 1280 and 390 px (62 checks; at phone width the table becomes one card per field).
- Not verified: a live Anthropic request. Known gaps: a draft made before a new candidate is saved is not linked to the new Candidate_ID; the app still has no candidate-delete routine to cover derived AI rows.

**AI Recruitment 1: connection, settings, permissions, usage and budget** (no AI feature yet; v232; 23 Nov 2026; ADR-089)
- New `Ai.gs`. Admin > **AI Recruitment** (visible to those holding `ai_credentials`, `ai_settings` or `ai_usage`): the API connection (status Not configured / Connected / Validation failed, last four characters, last updated by whom, last test, Add or Replace key, Test connection, Remove key with a confirmation that says what stops and that the key is not revoked at Anthropic), the settings (master switch, emergency stop, one switch and one model per feature, monthly budget in US dollars, warning threshold, longest answer, largest CV file, most pages, requests at once, bulk limit) and the usage view (requests, success and failure, tokens, estimated cost, budget used, average time, drafts accepted; by feature and by person).
- Sheets (created by `aiSchema_`, no schema-version bump): `AI_Usage`, `AI_Credential_Log` (who added, replaced, tested or removed, when, success, key version id; never the key), `AI_Pricing` (dated per-model prices, seeded from the Anthropic list of 3 Nov 2026; the Admin confirms current rates), `AI_Jobs` and `AI_Drafts` (created now for the features that follow). Defaults: AI off, budget US$20 a month, two requests at once, models Sonnet 5.5 (Haiku 5.5 for the connection test).
- The call uses the Messages API directly (`UrlFetchApp`, no new scope), version header `2026-10-21`, no sampling settings, structured output validated by `aiValidate_`. Page bootstrap carries `ai: { on, reason, features }` only, so later screens can show or hide buttons.
- Tested on the workbook copy with a stubbed provider (59 checks): bad key format refused; an invalid new key is not saved and the old key stays; a stale version id is refused; a valid replacement switches the key and the next call uses it; the key appears in no sheet, property copy, audit row or reply; recruiters and the Head of HR are refused every credential and settings call; off, switched-off feature, emergency stop and missing key each refuse; success, malformed answer, schema mismatch, refusal, truncated answer, 401 (not retried), no credit, 429 (retried), three 5xx (bounded) all behave; budget 0 and a too-small budget block; a live reservation counts against the concurrency limit and the budget; an abandoned reservation expires after 15 minutes. The Admin screens were rendered in Chromium at 1280 and 390 px (key field masked, cleared after save, not in the page afterwards, no overflow).
- Not verified: a live call to Anthropic. Until an Admin saves a real key and Test connection passes, nothing is claimed live.

**UI polish 1: quiet labels, weights, focus and contrast** (styles only, no behaviour, data or server change; v230; 23 Nov 2026; ADR-088)
- Sentence case instead of uppercase with wide letter spacing in 22 style rules (sidebar group labels, the "Recruitment" line under the logo, recruiter card headings, "CVs by position", screening and question-set section labels, tags and pills, the CTC calculator, BGV, organogram and report table headers); letter spacing back to 0. The printable CTC letter (`.ctl`) keeps its formal capitals.
- Nothing heavier than 600: 26 weight-700 rules became 600 and headings, bold and strong text default to 600 (`h1`-`h6`, `b`, `strong`); hierarchy comes from size and colour. The CTC letter keeps its own weights.
- The table-row focus outline and one fallback used an off-palette blue (`#2563eb`); they now use the palette's `--navy-2`, like every other focus ring.
- Contrast: `--molten` #D9480F to #C4400D and `--ok` #2B8A3E to #277A38 (the same hues, a little deeper) so white text on them and the colours as text on white reach 4.5:1 (were 4.30 and 4.37); steel-coloured text uses a new `--steel-ink` #4A6785 (5.9:1; was 4.48), steel stays for lines and fills.
- Checked with a gallery of the real classes before and after at 1440 and 390 px: no uppercase and no weight above 600 left, nothing clipped or overflowing that was not already so. The live screens were not all rendered with real data, so look at the Daily review, Positions, Pipeline, KPI scorecard and the BGV and CTC screens after the release.

**Speed, round 4: a Daily log save no longer empties the to-do list's cache** (no schema change; v229; 23 Nov 2026; ADR-005)
- Cause: the saved to-do list (used by `apiTasksForLine`, `apiMyTasks`, `apiTaskSummary`, task actions) is keyed by the version stamps of about fifteen tables, including `Daily_Summary` and `Daily_Funnel`, which change on every Daily log save and My day autosave. During working hours the whole list (about ten sheets, with every Candidates row) was rebuilt after almost every save, for whoever asked next. Only the "write your day note after 5 pm" rule reads those two tables.
- Change: `computeTasks_(part)` now has three modes: every rule (as before, used by the half-hourly reconcile), `'heavy'` (all rules but the day note) and `'daynote'` (only the day note). `allTasks_` keeps the heavy list under stamps without the two Daily log tables and adds the day note on top for each Daily-log state; a Daily log save now rebuilds only the cheap part (the day note and the done/snooze state). The one other place the heavy part read the Daily log, the "share CVs" rule, only matters for funnel rows older than the switch-over date plus 30 days; it now skips that read when the 30-day window starts after the switch-over (today it does) with the same result. New cache key prefixes (`tasksc2_`, `tasks2_`) so old and new copies never share entries during a release.
- Tested on the workbook copy: the heavy part plus the day note equals the old whole list (64 tasks at 10:00; 68 at 18:00, including 4 day notes), `computeTasks_()` unchanged, `allTasks_` output equal to v228; with a working cache a Daily log write rebuilds the heavy list 0 times (it did 1 time before) and an Applications write still rebuilds it; a day note disappears as soon as that recruiter logs something today.
- Not done (waiting for the "Biggest steps" column of the Slow calls table): reading only the Candidates columns the to-do rules use, and building the list for one position only.

**Speed, round 3: see inside slow calls, and the first safe fixes from the 23 Nov numbers** (no schema change; v228; 23 Nov 2026; ADR-005)
- Cause of the round: Admin → Tools → Slow calls on 23 Nov showed `apiTasksForLine` (average 6.0 s), `apiDaySummary` (7.0 s), `apiTaskSummary` (6.2 s), `apiMyTasks` (3.5 s), `apiMoveStage`, `apiSaveCandidate`, `apiPipeline` and `apiFetch`; lock waits 0.
- **See inside slow calls:** while a server call runs, its steps of 200 ms or more (sheet reads with their row counts, the to-do rebuild) are kept; a slow call records its three biggest steps (`_perfSteps_`, `perfNote_`, `timed_`). The Slow calls table has a new column "Biggest steps of the slowest call". Roles only, never who. The next round (v229) is chosen from this column.
- **Daily review:** `pipelineEvents_` (used by the Daily review, My day, the pipeline board, the dashboard and the reassignment report) took candidate names by reading the whole Candidates sheet; only the name is used, so it now takes it from the candidate index when that is cached (`candNamesSlim_`, the helper the board already uses, proven equal to the sheet by E2E C4), and reads the sheet only as before when the index is not cached. `dayInterviews_` (v226, v227) first picks the day's interviews from the small Interviews sheet and reads nothing else for a day with none; candidates come one row at a time from the index (`candRowFast_`). I had flagged my v226 code as the suspect; reading the code showed the full Candidates read was already there (`candNames_`) and that the interviews code shared that copy, so this round removes the read for both. Output is identical.
- **Overview to-do strip:** "missed yesterday" is cached under the Tasks, Task_Actions, MRF, Settings and Users version stamps, the date and the recruiter (`missedYesterdayCount_`), instead of being worked out on every Overview load. Counts are identical.
- Not done yet (v229, to be confirmed by the new column): stop Daily log saves emptying the to-do list's cache (Daily_Summary and Daily_Funnel are in its stamps although only two rules use them), and read only the Candidates columns the to-do rules use.
- Tested on the workbook copy: `apiDaySummary` for four days (people, funnel, interviews, position rows) and `apiTaskSummary` identical to v227 with the candidate index cached; the slow-call steps (three biggest, biggest first, small ones left out, cleared after the call); the Admin table column (browser); the missed-yesterday cache (hit, refreshed after a Tasks write, separate per recruiter).

**Further (second technical) rounds under Technical in the Daily review** (no schema change; v227; 21 Nov 2026; extends ADR-085)
- In "CVs by position" (Daily review and My day) and the funnel boxes, the Technical number still counts candidates who moved to Technical (unchanged: the funnel, scorecard and Daily log do not change). Beside it, a position with further rounds that day shows a small chip "+N further" (the Technical box of the funnel shows "+N further"). Clicking the number or the chip opens the detail dialog, which keeps its list (candidate, position, result, time) and adds below it "Further technical rounds": candidate, position and MRF, round name and panel, Held with its result, Booked, Result due or Panel unavailable, the time, and "Entered after it was held, by <name> on <date>" for a late entry. With no stage move the dialog says "No candidate moved to Technical this day." and still lists the rounds; the funnel box is clickable at count 0.
- Which rounds: the v226 rule (held or booked that day, entered late that day, result recorded that day), further rounds only; all are shown under Technical. Server: a position with a further round that day gets a row with activity (`rounds` count), so "Only positions with activity" does not hide it; a saved past day is worked out again once (`rounds227` marker). Client: `stageDetailDlg`, `furtherListHtml`, chip in `dayPositionsHtml`, `+N further` in `dayFunnelHtml`.
- Tested on the workbook copy: a further-round-only position has a row with activity and its Technical count untouched; figures for two other days identical to v226; the day marker. Browser test of the real functions: chip under the number and alone, dialog with both lists, count-0 text, funnel box, no change when there are no rounds, escaping, 1300 and 390 px.

**Interviews in the Daily review and My day** (no schema change; v226; 21 Nov 2026; extends ADR-085 and ADR-087)
- The Daily review and My day now list the interviews of the day: Technical, HR / final and further rounds. Until now an interview, including a further round or one entered after it was held, left no trace in the review (the funnel counts stage moves; "Recorded in the app" only counts candidate and position changes).
- A day shows: interviews that start that day (held, booked, "Panel unavailable"), a late entry on the day it was keyed in (with the interview's own date) as well as on the interview's day, and a result recorded that day for a round held earlier. Cancelled and rescheduled bookings are left out. Each row has time, recruiter (team list), candidate, position and MRF, round name, panel and mode, and the status: Held with its result (a further round's own result; for Technical and HR the result recorded on the candidate for that day), Booked, **Result due** (booked, its time has passed, no result yet) or Panel unavailable. A late entry says "Entered after it was held, by <name> on <date>". A heading line gives the counts.
- Where: My day, panel "Interviews" before "CVs and interviews by position"; Daily review, a team panel "Interviews" after the team funnel, and the recruiter's own list inside each recruiter's Details. Nothing is shown when there are no interviews. Each interview is credited to the card's recruiter (`cardCredit_`), so a position with several recruiters credits the one who owns the card. Server: `dayInterviews_` in `DayReview.gs` (field `interviews` on each recruiter); client: `dayInterviewsHtml`.
- Nothing else changes: funnel numbers, who and what is counted, Daily log, scorecard. A saved past day without the field is worked out again on first open.
- Tested on the workbook copy: Technical (result from the candidate), HR booked in the past (Result due), a further round with its result, a cancelled round left out, a late entry shown on the entry day and the interview day, attribution to the card's recruiter, and the funnel, work, byPosition and people figures identical to v225 for two days. Browser test of the table (counts, order, late-entry text, badges, escaping, empty state, 1300 and 390 px).

**A page left open across a release now notices it is out of date** (client plus one small call, no data or schema change; v225; 21 Nov 2026)
- Cause found after v224: the app compared its own version with the server's only when the page loaded, so a tab opened before a release kept running old screens against new server rules (an old further-round form without the result fields was refused by the v224 server check).
- New call `apiBuildCheck` (signed-in users, returns the build only). The page asks it when the tab is shown or focused again (if the last check was over 5 minutes ago), every 30 minutes while visible, and after a failed save (at most once a minute). If the versions differ, the existing "A newer version of the CRM is available" bar shows (once, sticky at the top, now saying to finish typing first). Nothing reloads by itself. Errors from the check are ignored.

**Interviews that have already been held can be entered (historical data)** (new Interviews column `Historic`; v224; 21 Nov 2026; ADR-087)
- Saving a further round (or a Technical or HR booking) dated in the past used to fail with "The interview time is in the past." Now, when the date and time are more than an hour ago, the form switches to "already held": it says so, the button reads "Save interview that was held" (or "Save round that was held"), and the further-round form asks for the result (Selected, Rejected or Hold, interviewed by, note), which is required. The entry is saved as Held with no invitation, attendance step, panel-clash check or to-do; a Technical interview entered this way also stops the "Schedule the technical interview" to-do. Rejected or Hold change the card's status (same permission and confirmation as before); Selected leaves the card where it is. History: "Interview recorded after it was held ... entered by <name>".
- Who and how far back: a TA Lead, Head of HR or Admin any date on or after the position's MRF received date; a recruiter on the position only within `HISTORIC_ENTRY_HOURS` (default 72) of the interview, otherwise "This interview was more than 72 hours ago. Ask a TA Lead to add it." The form shows the message and disables Save for a recruiter over the limit; the server enforces it. `HISTORIC_ENTRY_HOURS` is a row of the Settings sheet (not yet shown in the app) and is passed to the screen at start.
- Refactor: the result logic of `apiRecordRoundResult` is now `applyRoundResult_` (same behaviour), shared with the new entry. An entry for a held interview returns `{interviews, board}`.
- Tested on the workbook copy: recruiter 80 h ago refused, 30 h ago needs a result, with a result saved as Held/Historic with a history line and the card unchanged; a lead can enter an old date after the MRF, one before the MRF is refused; Hold puts the card on hold; a future booking is unchanged (Scheduled); the setting changes the limit. Browser test of the form for a recruiter and a lead (future, 30 h, 40 days).

**Fix: the further-round buttons on the stage track did nothing and broke the card for leads** (client only; v223; 21 Nov 2026)
- In v222 the "+ Further round" slot and the round markers shared a style class with the stage buttons that open the "where it was updated" tabs. For a TA Lead, Head of HR or Admin the tab code took over those buttons, so a click showed "Cannot read properties of undefined (reading 'l')" and hid the Work panel. The tab code now binds only the stage buttons, and ignores a tab that does not exist. Recruiters were not affected.

**Further interview rounds on the card's stage track** (client only, no schema change; v222; 21 Nov 2026; extends ADR-085)
- The card's stage track at the top now shows each further round **between Technical interview and HR interview**, as a marker with the round name and its state ("Scheduled 14 Nov", "Panel unavailable", or the result: Selected, Rejected, Hold). Cancelled rounds are left out. Markers have a dashed line (amber while open, red for Rejected or Hold) so they are not mistaken for stages; they never move the card, are not counted in "days in this stage" and do not change the stage list.
- Where a round can be added (card Active at Technical or HR, standard route, the usual people) the track shows a dotted "+ Further round / optional" slot after Technical. It opens the Interviews section with the add form, and clicking a marker opens the Interviews section at that round (with its Record result button). The existing form, result form, board tag, to-dos, warnings, KPI and TAT are unchanged.
- The track columns now follow the number of cells (they wrap on narrow screens); with no further rounds and no add slot the track looks as before.

**Daily review and My day: the three dates of a position, labelled** (no schema change; v221; 21 Nov 2026)
- In "CVs by position" the position cell used to show one unlabelled date (the MRF received date), which confused the TA team. It now shows three labelled dates under the department: **Received** (MRF received), **Approved** (MRF approved) and **Assigned** (assigned to the recruiter). A missing date shows a dash. Where the approved date was filled in automatically from the received date (`Approved_Date_Check` = Default) it is marked "(assumed)". Server: `DayReview.gs` adds `approvedOn`, `approvedAssumed`, `assignedOn` to each position row (`mrfDate` unchanged); client: `posDates` in `App.html`. No figure changes.
- A past day whose saved snapshot has no such dates is worked out again on first open, so earlier days show them too.

**Positions with several recruiters, part 2: names on the position, and the split-credit switch with a preview** (no schema change; v220; 21 Nov 2026)
- The position now shows everyone on it, the lead first and then the tagged recruiters ("Tishar, Aditya"), wherever a position is picked or listed: the Pipeline position picker, the Daily log selects, the Positions list (Recruiter column), the Add candidate and Candidate drawer position select, the move-to-position list, the close dialog and the observation position select. The Pipeline board also says "Recruiters on this position: Tishar (lead), Aditya. Everyone sees all candidates here; each card shows who added it." when a position has tagged recruiters. Helpers `lineWho` and `lineLabelWho`.
- Split credit switch in the app: Admin, KPI targets, "Positions with several recruiters: split credit" (Head of HR and Admin). It shows whether it is on and from when; "Preview what changes" for a chosen date lists each position with a tagged recruiter (lead, tagged, tagged on, split or not) and the number of scorecard cells for the current financial year that would change, per recruiter; "Switch on from this date" (enabled only for the date just previewed, with a confirmation) sets `SPLIT_CREDIT_FROM`, rebuilds the scorecard, the dashboard and the day snapshots and writes an audit line; "Switch off" clears it. Until v220 the setting was a row in the Settings sheet edited by hand, which did not trigger that rebuild. Previewing changes nothing (the figures are worked out twice in memory).
- A position is split only when a recruiter was tagged on or after the date, so for J000155 (Aditya tagged on 13 Nov) the date must be 13 Nov or earlier.
- Tested on the workbook copy: preview refused for a recruiter and a TA Lead; bad date and a date before 1 April 2025 refused; the preview for 13 Nov lists J000155 as split (lead Tishar, tagged Aditya) and says 4 scorecard cells change, all Aditya's, none in the team row; for 14 Nov nothing splits and nothing changes; **the preview's count (4) equals the real change after the date is set**; setting writes one audit line, setting the same date again changes nothing, switching off restores the position to unsplit. Browser tests of the labels (lead plus tagged, duplicates and blanks removed, no names) and of the panel (read-only for others, preview text and table, Switch on enabled only after the preview, confirmation, switch off).
- Not changed: position-level actions stay with the lead and leads; profiles and the shared pipeline were already open to tagged recruiters (checked in v219).

**Positions with several recruiters, part 1: a Daily log row per person** (no schema change; v219; 21 Nov 2026; ADR-086)
- Request: when a position is tagged to more than one recruiter, each of them can update the position's Daily log, each person's contribution is kept apart, and all of them see the profiles and the shared pipeline.
- Checked first: profiles are already open to every signed-in team member (candidate record, CV, CV profile, history, the position's funnel), and the pipeline board already shows every card of a position to everyone, each with who added it. A run as a tagged recruiter (Aditya on J000155) returned the board, the funnel, the candidate record, the profile and the history. Nothing to change there.
- Since the funnel switch (1 Nov, `PIPELINE_FUNNEL_V2`) every count in the Daily log, CVs received included, is taken from the pipeline; what a recruiter types is remarks and the department feedback. The counts follow the card: on a split position a card's events count for the recruiter who added it (`cardCredit_`, v164), so each person's day already shows their own CVs and moves.
- What was missing: the Daily log listed a position only under its lead, and with split credit off a second recruiter was refused ("An entry for this position and day already exists"). Now, **when split credit applies to a position** (setting `SPLIT_CREDIT_FROM`, from the date, for positions with a recruiter tagged on or after it): the position appears under each credited recruiter ("My positions" for a tagged recruiter includes it), each credited recruiter has their own row for the day with their own remarks and feedback, the row says "shared with <names>", the "Pipeline today" note and the existing entry are matched per person, and Save sends the person. The positions list now carries `Split` and `Credited` (name and date from which each is credited).
- A credited recruiter cannot log a day before their own tag date (message names the date). A lead can still enter for any credited recruiter. Entries before the switch date, unsplit positions and who may edit an entry (the person who saved it, on the day; a lead any time) are unchanged.
- **Owner action**: split credit is still off until `SPLIT_CREDIT_FROM` is set (a row of the Settings sheet in v219; from v220 in Admin, KPI targets, with a preview). A position is split only if a recruiter was tagged on or after that date: Aditya was tagged on J000155 on 13 Nov, so the date must be 13 Nov or earlier for it. From that date KPI, dashboard and Daily review figures for tagged positions also change (earlier months do not). The app does not set it. Part 2 (v220) adds the recruiters' names on the position wherever it is picked or listed and a preview of what the date would change.
- Tested on the workbook copy: with the switch off the positions list and the funnel list are identical to v218 and a second recruiter is refused as before; with it on from 13 Nov Aditya and Tishar each save their own row for the same position and day (updates stay on their own row, no second entry), a lead enters for Aditya, a day before his tag date is refused when the switch date is earlier, a day before the switch date is not split, only the tagged position is split, and Aditya can edit only his own row. Browser test of the grid: rows per person, "shared with", entries and pipeline notes matched per person, Save sends the person, grouping by person.

**Further interview rounds, part 2: to-dos, offer hold-back, move-on warning, board tag** (no schema change; v218; 20 Nov 2026; ADR-085)
- An open further round is a v217 round with no result yet: Scheduled, or Panel unavailable.
- To-dos: each open further round gets its own reminders, per booking, using the existing rules and settings: "Reschedule the <name> interview" (critical at once) when a panel member is unavailable; "Confirm attendance: <name> interview today / tomorrow HH:mm" with the same Teams-chat reminder as the other rounds; "Record the <name> interview result" once the round's time has passed. They clear when the round has a result or is cancelled. How the first technical and HR rounds create to-dos is unchanged.
- "Verify documents and release the offer" is held back at the Technical and HR stages while a further round is open, and comes back when the round has its result. At Documents (the card has moved on) it applies as before.
- Move-on warning: moving a card past HR to Documents verified or later with a further round open asks "A further interview (<name>) has no result yet. Move on anyway?" (Move on anyway, or Keep the card here). It warns and does not block: confirmed, the card moves and its history line adds "Moved on with a further round open: <name>". The server enforces it (the move is refused unless the request is acknowledged), the same way as the BGV-open question; the BGV question still works as before.
- Board: a small tag on the stage-board card and in the list view while a further round is open ("further round: <name>", or "2 further rounds"; the tooltip lists names and times). Hidden for a card that is not Active.
- Not changed: stage rules, who may reject or hold, KPI and TAT (a further round does not extend a position's TAT; an exemption can be requested as today), fast-track.
- Tested on the workbook copy: to-dos for all 65 open cards identical to v217 when no further round exists; with a round: offer to-do held back and returns after the result; confirm-attendance (tomorrow), reschedule (critical) and record-result to-dos appear and clear; a move past HR is refused without the acknowledgement, the card stays, and with it the card moves with the history note. Browser tests of the tag (one, several, held, rejected card, other card) and of the move flow (no question when nothing is open; Move on anyway sends the acknowledgement; Keep the card here sends nothing; BGV question and other errors unchanged).

**Further interview rounds, part 1: book and record them** (new columns on Interviews; v217; 19 Nov 2026; ADR-085)
- Request: after one interview is cleared, the interviewer may ask for another one with a different person; optional, for every profile. Explored first, then agreed: any number of rounds, named by the recruiter; warn but do not block when one is open at the move on; the result kept on the interview record; standard route only.
- Before: a booking could only be `Technical` or `HR`, booking a round again replaced it, and an interview had no result of its own (the result lived on the candidate and in the stage move). A second technical interview had nowhere to go.
- New: on a card that is Active at the Technical or HR stage on the standard route, the Interviews fold has "Add a further interview round (optional)": a round name (for example "Technical 2 - Plant Head"), date, time, mode, duration, location, panel and notes. It never changes the stage. Booking the same name again replaces that booking only; another name is a separate round. The panel-unavailable warning and the calendar invitation work as for the other rounds, with the name in the subject.
- Each further round keeps its own result: "Record result" (Selected, Rejected or Hold), interviewed by, a note, recorded by and when. Selected leaves the card as it is and does not touch the candidate's Technical result; Rejected and Hold change the card's status (same permission as any rejection: the card's recruiter, the position's recruiter or a lead) with a confirmation. A round can take a result once its start time has passed, and once.
- History: scheduling and each result add a line to the card's history ("Further round: <name> · Selected · note"). The Technical review tab lists each round with its result; the candidate history shows the round name.
- Schema: five columns added to Interviews (`Round_Label`, `Result`, `Result_On`, `Result_By`, `Result_Note`); existing rows are unchanged and read as before.
- Refused with a clear message: a fast-track position, a card not Active, a card before Technical, a name under 3 characters.
- Not in this release (part 2, v218): to-do reminders for a further round, keeping the "Release the offer" to-do back while a round is open, the warning when the card is moved on with a round open, and a tag on the board card.
- Tested on the workbook copy: book, two names side by side, same name replaces only that booking, Selected leaves stage and the Technical result unchanged, Rejected rejects at the same stage, history lines, future rounds and second results refused, refusals on fast-track, Confirmed and rejected cards; to-dos for all 65 open cards identical to v216. Browser test of the card section: shown only for a Technical or HR card on the standard route with permission; labels escaped; result form and both outcomes.

**Bring back a card rejected before its position was replaced** (no schema change; v216; 19 Nov 2026)
- Case: Prakash Kumar Rout was rejected by mistake at Technical interview on J00063-R1, and the owner asked how to move the candidate back. On an open position the card's Other actions fold has Reactivate, which restores the card at the same stage. Here the fold was missing: J00063-R1 had since been closed after another backout (Replaced), and a Replaced position is read-only. When a position is replaced only its Active and On hold cards move to the replacement, so a Rejected card stays behind on the frozen position. The existing Move-to-another-position action refuses such a card (it must be Active or On hold, and the position must not be Replaced). There was no way back.
- New action, leads only (TA Lead, Head of HR, Admin): "Bring back on <replacement>" on a Rejected or On hold card, before the Offer stage, on a Replaced position. It moves the card with its interviews, follow-ups, screening and voice calls to the live replacement (the newest position that is not itself Replaced) and makes it Active at the same stage, in one locked step, with a required reason and a confirmation. One history line reads "Brought back from J00063 to J00063-R1 (was rejected): <reason>". A repeated click changes nothing.
- Refused with a clear message: not a lead; reason under 3 characters; card Active or Withdrawn; card at Offer or later (the offer and joining dates sit on the position); position not replaced (the message says to use Reactivate); no open replacement; different hiring route; the candidate already has a card on the replacement.
- The record moves of Move-to-another-position were lifted into one shared helper (`moveCardRecords_`) so the two actions cannot drift. Checked on the workbook copy: the same move run with the old and the new code leaves every table identical.
- Rest of a Replaced board stays read-only. The banner says a lead can bring a rejected card back.
- Tested on the workbook copy: recruiter refused; short reason refused; card at Offer refused; lead brings the card back (Active, same stage, on the replacement, one history line, gone from the old position); repeat changes nothing; duplicate card refused; a rejected card on an open position is told to use Reactivate. UI rules checked: shown for a lead on Rejected or On hold cards before Offer on a Replaced board only.

**Timely closure at standard days is now scored** (no schema change; v215; 17 Nov 2026; ADR-084 addendum)
- Request: the new row from v214 had no rating; add the same option as the other TAT KPIs in Admin > KPI targets > Score bands and count thresholds.
- The KPI is scored. It appears in the Score bands table with a Change button (the same drawer, impact preview and versioned save as the others) and in the "Apply to" tick boxes. Until its own bands are saved it is scored on **Timely closure's bands of the same month**, so the two rows compare like for like; the table says "same as Timely closure until changed". Saving its own bands from a month on stops that fallback from that month; earlier months keep following Timely closure.
- Scorecard cells for the new row now show a score badge; the legend lists its bands when they differ from the others. The wording "not scored" is removed from the How calculated panel, the legend and the Standard days field.
- Nothing adds scores together in the app, so no total changes. Timely closure, M-level, W-level and all other KPIs are unchanged.
- The note on the seeded KPI-targets row in the sheet still reads "monitor KPI, not scored" (an existing row is never edited by the app); it can be reworded by hand.
- Tested on the workbook copy against v214: all 225 other cells identical; the 46 new-row cells keep their values and gain scores equal to what Timely closure's bands give for the same percentage; with its own bands saved from a month, only its later months use them; the score-band row is returned as a percentage KPI that follows Timely closure.

**New monitor KPI: Timely closure at standard days** (no schema change; v214; 17 Nov 2026; ADR-084)
- Request: measure Timely closure with a standard 60 days for every position, with the 60 configurable; M-level and W-level days may be defined per person. The owner chose the low-risk route: add one new KPI beside the existing three, leave those untouched, compare, and decide later.
- New KPI `TIMELY_STD`, "Timely closure at standard days (monitor)": the same positions, the same Achieved or Missed rule and the same conditions as Timely closure (notice beyond the grace days, the offer rule, approved exemptions, hold and paused days, the not-yet-due rule, tagged-recruiter credit, handed-over stretches), but every position is judged on **one flat number of days** from the KPI targets table, not on its grade's TAT rule. Team default 60, seeded as one new row (appended only; no existing row is edited). A recruiter row can use another number from a month onward.
- **Not scored**: it shows the percentage and the achieved and worked counts, with no score, so nothing feeds appraisals. Timely closure, M-level and W-level, their scores and every other KPI are unchanged.
- Admin, KPI targets: the new KPI has a "Standard days" field (whole number from 1 to 365, required; the other three rows still take their days from the TAT rules). Saves use the existing preview and versioning.
- Texts made true: the legend under the scorecard printed "60 days" and "50 days" for the grade-based rows, which stopped being true in v167 (ADR-080). It no longer prints them; it names the new row and its days from the targets. Row note, drill-down, reconciliation, PDF and the "How calculated" panel cover the new row.
- Whole team, same positions, grade TAT versus standard 60 (13 Nov copy): Aug 90.8% vs 93.1%, Sep 86.8% vs 94.7%, Oct 89.4% vs 96.5%, Nov 82.3% vs 90.3%. The gap is only the days basis; worked counts are equal.
- Tested on the workbook copy against v213: all 225 cells of the other KPIs identical; the new row equals the old flat-days comparison for all 46 cells and has the same worked counts as Timely closure; a 45-day recruiter row changes only that recruiter's new-KPI cells and the team total; validation rejects blank, 0 and text.

**KPI scorecard: Timely closure reconciles with M-level and W-level** (no schema change, no score change; v213; 17 Nov 2026)
- Question: October showed Timely closure 103 of 115, M-level 58 of 65 and W-level 36 of 41, and 65 + 41 is not 115. Was the grade-TAT rule (v167) applied to Timely closure only?
- Finding: no. All three rows run the same code (`computeKpis_` loop over the three TAT KPIs; `kpiDue_` takes the days from the position's own grade rule in each; the KPI target only chooses which levels count). The gap is the Trainee grades (T, T1 to T3): Timely closure counts every level, M-level and W-level match by the grade's first letter, so a Trainee position is in Timely closure and in neither of the other two. October: 115 = M 65 + W 41 + Trainee 9; achieved 103 = 58 + 36 + 9. Nothing is double counted or lost.
- Owner decision: keep Trainee positions in Timely closure only and show the split. Counting them in W-level, or a Trainee KPI row, would change scores or add a scored KPI and wait for the Head of HR.
- Change: each Timely closure cell carries a small split by level (`lv`: worked and achieved for M, W, T, other), summed the same way as the cell itself (tagged-recruiter credit, handed-over stretches). The Timely closure drill-down starts with "115 positions (103 achieved) = M-level 65 (58 achieved) + W-level 41 (36 achieved) + Trainee 9 (9 achieved)". The row says it includes Trainee positions, and the legend says Timely closure equals M + W + Trainee.
- Correction: the legend (older) and the v212 "How calculated" panel said W-level is joined on time divided by positions due. The code scores W-level on positions worked on, like the other two. Both texts now say so.
- Tested on the workbook copy: for all 46 Timely closure cells (every recruiter and the team, every month) the split adds up to the cell's worked and achieved counts, the M part equals the M-level row and the W part the W-level row; no existing cell value changed against the previous version. Copy figures: October 113 = 63 + 41 + 9, November 62 = 42 + 14 + 6.

**Audit of build 198, release 4: BGV and KPI readability** (no schema change; v212; 16 Nov 2026)
- BGV tracker: with no cases, a short explanation leads instead of ten zero tiles. It says a case opens automatically when an offer is recorded on a position that needs verification (the rules decide the grades), shows the start-within-days limit from the rules, and for a TA Lead points to the Rules tab and the vendor import. When there are cases the tiles show as before.
- KPI scorecard: the table opens with the current month in view, beside the KPI column (which stays in place); the current month heading is marked and underlined. A past financial year opens at its start. The year is still fully reachable by scrolling.
- KPI scorecard: a "How calculated" button on every KPI row opens a short panel with Formula, Counted, Not counted and one Example, for all eight KPIs. The texts restate the existing rules (the legend below the table and the row notes); no score, target or rule changed, and the long legend stays.
- `askDialog` gained a single-button form (`single`) for information panels.
- Tested in Chromium: current month fully visible right of the KPI column; the panel opens, shows only Close, Escape closes it and returns focus; all eight KPIs have a panel; BGV shows the explanation and hides the tiles with no cases, and the reverse with cases.
- This closes the audit of build 198: v209 (data), v210 (drawer focus; the menu at 200% zoom was not reproduced), v211 (filters), v212 (BGV and KPI). Not built, on request only: saved views, and a one-line explanation of Total / Gross / Net CTC.

**Audit of build 198, release 3: Candidates filters** (no schema change; v211; 16 Nov 2026)
- Finding: the Candidates page drew two rows of about 12 filter controls before the table, with no sign of which were in use and no single way to reset them.
- Change: Search, HR result, Sourced by and Archived stay in view. Has CV, Possible duplicates, Show, Function, Experience from/to, Location, Notice and Expected CTC sit behind a "More filters" button that shows how many of them are set and opens by itself when one is (so coming back to the page shows them). Every filter in use shows as a removable chip ("Location: Ranchi", "Notice up to: 30 days"); a Clear all button resets everything and returns focus to Search. The chip line is announced to screen readers. The filters were already kept in `S.candFilter`, so they survive opening a candidate and coming back. The result count stays under the table as before. No change to what the search does.
- Tested in Chromium with the real `viewCandidates` and a stub search: the panel starts closed; the button opens it; chips appear and the search receives each filter; removing a chip clears its field and its filter; Clear all empties every control; a hidden filter set earlier opens the panel on return; the Has CV chip unticks the box.

**Audit of build 198, release 2: the open drawer behaves as a dialog** (no schema change; v210; 16 Nov 2026)
- Finding: with a form drawer open (Add candidate and the others), Tab moved into the page behind it, and closing the drawer left focus nowhere. Cause: `openDrawer` only moved focus in; nothing held it there or put it back.
- Fix: while the drawer is open the page behind (menu and view) is inert; Tab and Shift+Tab wrap inside the drawer (and the CV preview pane when it is open beside it); the drawer is marked as a dialog (`role="dialog"`, `aria-modal`, named by its title); on close, focus returns to the control that opened it, or to the page area if that control is gone. Opening a second drawer from the first keeps the original opener. Escape, the backdrop and Cancel still ask before discarding edits (v199). The question dialogs are native and unchanged.
- Menu at 200% zoom: not reproduced. At 640 x 700, 640 x 360, 640 x 300 and 390 x 700 the bottom bar sits fully inside the window (56 px, bottom edge at the window edge) with the real stylesheet. Nothing was changed. If it still looks hidden live, send a screenshot with the browser window size and zoom.
- Tested in Chromium with the real drawer code: focus enters the first field, never leaves, wraps both ways, is pulled back from the page, returns to the opener, falls back to the page area when the opener is gone.

**Audit of build 198, release 1: notice period and salary read as numbers** (no schema change; v209; 16 Nov 2026)
- Finding: candidate rows showed "notice 1900-01-29d" and an expected CTC of "1900-01-05". Cause: the Notice_Days, Expected_CTC and Current_CTC cells held numbers in a Date-formatted cell, so Sheets returned dates (serial 30 is 29 Jan 1900, serial 6 is 5 Jan 1900). It is the same fault Total_Exp_Years had earlier; only that column was repaired then. On the workbook copy 21 cells are affected (17 notice, 4 expected CTC).
- Effect beyond display: `Number("1900-01-29")` is NaN, so those candidates were dropped by the "Notice up to N days" search, and `lpa_()` read the date as a wrong figure, so the expected-CTC filter and the talent-pool match score were wrong.
- Fix: `candUndate_` (Db.gs) turns such a Date back into the number on every read of Candidates (a 1900 date is the day count; a later-year date is a "6-8" style range Sheets had turned into a date, read as "6-8"). The row keeps a hidden `_dated` list. Data check `cand_numdate` lists the cells. Admin button "Write the plain values into these cells" (preview, confirmation, one audit line per cell; sets the three columns to plain text; no row deleted; second run says nothing to repair). The Candidates list shows "notice 30 days" and "expected CTC 6 LPA", or "notice: check value" when it is not a number.
- Tested on the workbook copy: reads give 30 and 6; search keeps the candidate; the repair runs once and then reports 0.

**UX audit batch 2, release 6 of 6: navigation** (no schema change; v208; 19 Nov 2026)
- Finding 8: "Reassigned positions" was cut in the full-width menu. The full menu is now 244 px wide on screens of 1400 px and more (224 px before); below 1400 px the menu still starts slim by default and keeps 224 px when expanded. Every menu item carries its full name as a tooltip when the menu is full width (the slim menu keeps its own flyout label), so a name that is still cut can be read. No label was renamed: the wider menu was enough.
- The menu keeps its own scroll bar but now shows a shadow at the top or bottom edge while there is more to scroll to, and on screens under 820 px high the rows are 36 px (were 40) and the group captions shorter, so it scrolls less. The frequent destinations (Overview, My day, Daily review, Positions, Pipeline, Candidates) stay first in the first group.
- Checked in a browser page with the real stylesheet and the real item list, using a font wider than the app's (Arial instead of Barlow, so the check is conservative): at 1280 px (224 px menu) only "Reassigned positions" was cut, at 1400 and 1920 px (244 px) none was; at 600 px high the rows were 36 px, the menu scrolled and had its four shadow layers; at 1000 px high the rows stayed 40 px; the slim menu stayed 68 px.
- This closes the second usability batch (v203 to v208): readable secondary text, Pipeline actions by route, candidate dialog with the stage first, Add candidate and stage board, Daily Review summary first, navigation.

**UX audit batch 2, release 5 of 6: Daily Review shows the summary first** (no schema change; v207; 19 Nov 2026)
- Each recruiter's card now shows, without any click: the name with a red "N missed" badge when critical to-dos were missed that day and the summary-written badge, the funnel chips, the recruiter's overview, and the to-do review (counts and the missed list, plus positions closed or put on hold). Everything else sits in one "Details" fold per recruiter: tasks (with "x of y done" in the fold's line), the work recorded in the app, the funnel bars, BGV pending and CVs by position. The fold is open when a single recruiter is picked, and the open or closed choice is kept for each recruiter while the page is on screen. The team funnel and the missed-tasks strip at the top are unchanged; no figure was removed or changed.
- Small contrast fixes on the badges used here: the "summary written" badge text is #1F6B30 (was 3.9:1) and the "no summary" badge text #8A4B08.
- Checked in a browser page with the real card template and stub data: the chips, overview, to-do counts and missed list are visible with the fold closed; tasks, funnel bars, BGV pending and CVs by position are hidden until Details is opened and visible after; the missed badge appears only on the recruiter who missed to-dos; the BGV and positions hooks used by the loaders are present for every recruiter.

**UX audit batch 2, release 4 of 6: Add candidate starts simple, and the stage board is readable** (no schema change; v206; 19 Nov 2026)
- Add candidate (and the candidate edit form): the form now opens with Candidate (name, mobile, email, education, experience, designation, CTC) and Applied for (position, department, source), in that order. Profile (talent pool), Interviews, Psychometric test and Outcome are optional groups that start closed ("optional, click to add") and open by themselves when the record already holds a value or when a CV is read into the form. Fields in a closed group are still read and saved; the pre-send check (v202) looks at them too and opens the group when one is wrong. A section marked `fold: true` in any field list gets this behaviour (`initFolds`, `openFoldsWithValues`).
- Stage board: an empty stage is now a 118 px column with its name on a horizontal line and a count of 0 (it was a 40 px vertical strip); a populated stage is at least 170 and at most 360 px wide, so one busy stage no longer stretches across the board. A "Show as a list" button switches the board to a table (candidate, stage, days in stage, added by, status and risk, in stage order); the choice is kept while the page is open and the rows open the card like the board cards do, with keyboard access from v201.
- Checked in a browser page with the real form renderer, field list and fold helpers: a new candidate shows the four groups closed and the order Candidate, Applied for, Profile, Interviews, Psychometric, Outcome; a click opens a group; a record with interview and note values opens those groups; fields in closed groups are read; a negative experience in a closed group is refused and the group opens; the empty and populated board columns are 134 and 186 px in the test layout with horizontal labels; the list view template gives one row per card in stage order with the card hooks.

**UX audit batch 2, release 3 of 6: the candidate dialog shows the stage and the next action first** (no schema change; v205; 19 Nov 2026)
- A "Now" strip under the stage tracker: the current stage, days in the stage, the next step (or "Final stage", or the status when the card is not active) and the joining-risk chip.
- Two columns instead of three. Main column (what to do now): the Next-stage form or Record screening, the Interviews fold, Papers (fast-track), Joining follow-ups, and Other actions. Side column (what is known): the screening card and answers, Documents, Offer, Onboarding, and the supporting tools.
- Supporting tools are native `<details>` folds (`appFold`, with `foldOpen` deciding the stage): Voice screening open at Sourced and Screened; Interviews open at Confirmed, Technical and HR; Background verification open at Offer, Pre-joining and Joined; CTC calculator open at Docs and Offer; Joining check-in open at Pre-joining and Joined; History closed with its count. Other actions (reject, hold, withdraw / back out, corrections, move to another position, move back) is one closed fold at the bottom of the main column, and it opens by itself when the card is not active so Reactivate is in view. The containers keep their ids, so the code that fills them is unchanged.
- Nothing was removed: the set of ids in the dialog template is identical before and after (34 of 34, checked by script); the grid has balanced tags.
- Checked in a browser page with the real fold helpers and stylesheet on a mock card: the right folds are open for Sourced, Confirmed, Technical, Docs, Offer and Prejoin; Other actions is open for an inactive card; the columns are 830 / 554 px at 1400 and one column at 900; Enter and Space toggle a fold from the keyboard; a button inside a closed fold still runs its handler.

**UX audit batch 2, release 2 of 6: Pipeline actions that match the hiring route** (no schema change; v204; 18 Nov 2026)
- Pipeline header: the actions people use every day stay visible (Find candidates, Add candidate, Call a batch, Share candidates with department). The position set-up actions (JD & questions, Choose a JD file, Create JD, Screening questions, Job posts, Position details, Close without hiring) are in one "Position" menu (`menuButton`: opens under the button, Up / Down / Home / End move, Escape closes and returns focus, Tab or a click outside closes). The buttons keep their ids and handlers, so the to-do "open the JD flow" jump still works.
- Route-aware: on a fast-track position the menu does not offer JD & questions, a JD file, Create JD, Screening questions or Job posts (the checklist already says they are not needed); Position details stays, labelled without "/ JD". In the candidate dialog a fast-track card no longer shows the "Not screened on the confirmed questions yet" prompt or the voice-screening block (unless the position has confirmed questions); a screening already recorded still shows. A lead reaches the set-up through Position details.
- Checked in a browser page with the real menu function and markup: opens on click and on ArrowDown, first item focused, arrows wrap, Home / End, Escape returns focus to the button, Enter runs the item's handler, a click outside and Tab close it; on the fast-track markup only Position details and Close without hiring are reachable by the arrows while a hidden item can still be clicked by code.

**UX audit batch 2, release 1 of 6: readable secondary text** (no schema change; v203; 18 Nov 2026)
- Source: a second usability evaluation (eight findings) shared by the owner; the owner chose all of them. Plan: v203 secondary text (this release), v204 Pipeline actions by hiring route, v205 candidate dialog with the stage first, v206 Add candidate and the stage board, v207 Daily Review compact first, v208 navigation. All client-side.
- The secondary text colour `--muted` (department names, field hints, metadata, captions; 61 rules) was #8793A3, 3.1:1 on white. It is now #5A6677: 5.8:1 on white, 5.3:1 on the page background, 5.0:1 on the grey table tint. The one hard-coded copy of the old colour (the CTC letter footer) uses the variable. Small captions that carry meaning (stage tracker, dossier strip, section labels, file captions, calculator group headings) go from 11 to 12 px. Badges and pills keep their size.
- Checked in a browser page with the real stylesheet: all 59 selectors that use the colour, sampled on the card and on the page background, are at least 5.15:1 (WCAG AA is 4.5:1), and no rule that sets this colour sits on a background below 4.5:1. The fills that stay lighter (progress bar, status dot, chart grade 4) are not text.

**Usability audit, release 4 of 4: forms are checked before they are sent** (no schema change; v202; 18 Nov 2026)
- Heuristic 5. Required fields of the shared form renderer are now marked for screen readers too (`aria-required`, "(required)" beside the asterisk). A new `validateForm` runs before the position save, the candidate save and the stage-move form (offer, joining, onboarding, confirmations): every empty required field, and every date or number the field itself rejects (not a date, too low, too high), is listed once at the top of the form with a link that jumps to the field; the fields are marked invalid until typed in; nothing is sent to the server until the list is empty. Hidden, read-only and attachment fields are skipped, and values that were accepted before (a decimal in a whole-number box) are not newly refused. The server keeps its own checks as the second line.
- Consequential actions say what they do before they do it: recording a backout (the position starts again for the next candidate), rejecting a candidate, putting one on hold (and, at Offer or Pre-joining, that the position's offer is released, v198), marking one withdrawn, and a lead's move back (the later records are cleared; for a correction, not a backout). The reason is checked first so nobody confirms and then gets an error. The red confirm button and Cancel-first focus come from v201.
- This closes the four High items of the usability audit (v199 to v202). The Medium items remain the backlog: visible TAT explanation, readable stage headings, saved searches, dashboard drill-downs, progressive disclosure, task guidance and help.
- Checked in a browser page with the real functions: required fields marked, an empty form lists all missing fields and is not sent, the summary is an alert and takes focus, each link focuses its field, typing clears the mark, readonly and hidden fields are skipped, a negative number is refused with "too low", a legacy decimal is not.

**Usability audit, release 3 of 4: one dialog style and keyboard access to lists** (no schema change; v201; 18 Nov 2026)
- Heuristics 4 and 7. All 18 browser `confirm()` and 8 `prompt()` questions (restate to-dos, purge BGV cases, remove the API key, start or stop a voice batch, Do Not Disturb, discard a draft, restore a position, reject a request, withdraw a policy and the rest) now use the app's own dialog: `askConfirm(text, opts)` and `askText(question, opts)` in `App.html`. Same wording; Escape cancels, Enter confirms, Tab stays inside the dialog, focus returns to the button that opened it; a destructive action has a red button and starts on Cancel; a question that needs a reason refuses an empty answer (and a too short one where a minimum applies) and says why. The unsaved-edit question of the drawer (v199) and the Daily numbers guard use it too.
- Lists: any table row that opens something when clicked (the pointer cursor marks it) now takes the keyboard focus and opens with Enter or Space, in every list, through one shared helper (`rowsKeyboard`); read-only rows and rows that are not clickable are left out; a visible focus outline shows the row.
- Checked in a browser page with the real functions: Enter confirms and returns focus to the opener, Escape cancels, a destructive question starts on Cancel, Tab stays inside, an empty or too short reason is refused with a message, the trimmed text is returned, cancel returns nothing, the drawer question keeps or discards the edits, a pointer row gets focus and opens with Enter and Space while a read-only row and a plain row do not.

**Usability audit, release 2 of 4: errors that stay and explain** (no schema change; v200; 17 Nov 2026)
- Heuristics 1 and 9. An error notice no longer disappears after 6 seconds: it stays until dismissed (the close button, Escape, or the next notice), is announced to screen readers as an alert, and confirmations keep their short auto-hide. New `failed(e, btn, label)` replaces the 94 places that showed `toast(e, true)` and re-enabled the button (position, candidate, interview, move stage, user, KPI, BGV, CTC and many others): the button is usable again, the message says "Nothing was saved. What you typed is still on screen." with a Retry that presses the same button, and for a timeout or connection problem it says "It may not have finished. Check the record before trying again." with no Retry (the save may have gone through). A failed page load now shows "Couldn't load this page" with the reason, "Nothing was changed" and a Retry instead of a bare message.
- Error notices elsewhere that are not tied to a button keep the old call and now also stay until dismissed.
- Checked in a browser page with the real functions: a rule error stays past 7 seconds, restores the button, Retry presses Save once, a timeout shows the caution without Retry, Escape and the close button dismiss, a confirmation still hides by itself.

**Usability audit, release 1 of 4: the drawer asks before discarding unsaved edits** (no schema change; v199; 17 Nov 2026)
- Source: a Nielsen heuristic evaluation shared by the owner (heuristics 3 and 5, High). The owner chose four fixes: unsaved-edit protection (this release, v199), errors that stay and explain (v200), one dialog style with keyboard access to lists (v201), validation before submit (v202). Medium items (visible TAT explanation, readable stage headings, saved searches, dashboard drill-downs, progressive disclosure, task guidance and help) are the backlog.
- The shared drawer now remembers whether the person typed or chose anything since it opened (trusted input or change events on its controls; search and filter boxes and controls inside `[data-nodirty]` do not count; a control removed by a redraw does not count). Closing it from the X, the backdrop, Escape or a Cancel button then asks "You have changes that are not saved. Discard them and close?"; staying keeps everything typed. Closes that follow a save call `closeDrawer()` and never ask. The question uses the browser dialog until release 3 replaces it with the app's own.
- Checked in a browser page with the real functions: no edit closes at once; a typed search box does not count; edited then Escape and Cancel keeps the drawer and the data; Discard closes; a close after a save does not ask; a reopened drawer starts clean; a redraw of a focused edited field does not leave it marked.

**A hold at Offer releases the position's offer; a Replaced MRF keeps it as the record** (no schema change; v198; 17 Nov 2026)
- Audit: a card leaves the Offer stage by a move back (clears the position's offer details), a backout (the original MRF becomes Replaced and keeps its offer, joining and backout details as the record; the -R1 MRF starts clean), a refused reject, or **On hold**. On hold changed nothing on the position: it stayed Offered with Offer sent Yes, the offer date and the candidate, and the offer-based notice kept counting.
- Fix: putting an Active card at Offer or Pre-joining On hold now clears Offer sent, offer date, joining date and the candidate on the position (the position is Open again) and cancels the held candidate's BGV cases; the card keeps its own offer date and joining date. Reactivating the card restores the position's offer details from the card, unless another candidate holds the offer meanwhile (the existing one-live-offer message). History lines say "Offer released on the position" / "Offer restored on the position". Holds at earlier stages, rejects and backouts are unchanged.
- New data check `offer_no_holder`: a position that is Offered (not internal) with no active card at Offer, Pre-joining or Joined; 0 rows on the 13 Nov copy.
- Checked by running the real server code on the workbook copy: hold at Offer gave Open with cleared fields (before: Offered with Offer sent Yes), reactivation restored the same offer date and candidate; the same at Pre-joining (joining date restored); a hold at Screened left an Offered line untouched; the check lists a hand-made drift.

**The notice period is calculated from the offer and joining dates** (no schema change; v197; 17 Nov 2026)
- Position form, Offer and joining: when Offer sent is Yes and both the offer letter date and the expected joining date are set, the notice period is filled with expected joining minus offer date and the TAT readout updates at once. It follows later date changes while it is empty or was filled this way; a value the recruiter typed (or a saved value that differs from the calculation) is left alone. The recruiter can always overwrite it. Existing records are not changed and nothing is written by the server.
- Why not locked: on the 13 Nov data the notice equals joining minus offer for 236 of 359 offers; 123 differ, and the notice sets the extra TAT days (days beyond the grace), so a forced value would change TAT.
- Checked in a browser page with the real block: empty to filled on both dates (72 days for 1 Sep to 12 Nov), follows a joining change when it matched, leaves a different saved value and a typed value alone, nothing when Offer sent is No or joining is before the offer.

**A tagged recruiter can work the candidates of the position** (no schema change; v196; 17 Nov 2026)
- Gap: the screening screen (`apiScreening`) and the file-attach rules for candidates and cards (`Compliance.gs`) used `canEditLine_` (lead recruiter and leads only), while the server routes that save a screening, share it and move a card use `onPosition_` (lead, tagged, leads). A tagged recruiter saw "Record screening" but the form was read-only, and could not attach or open a candidate's or card's papers, so could not move a candidate forward on a position that has screening questions.
- Fix: `apiScreening.canEdit`, candidate (`CAND`) and card (`APP`) file attach and open now use `onPosition_`; the Papers section of a fast-track card shows for anyone who can work the card. Position-level actions (edit the position, JD and position files, day's status, TAT exemption requests, voice requests) and reject / hold / withdraw / back out of cards the person did not add stay as before.
- Checked by running the real server code on the workbook copy: tagging Aditya on a position led by another recruiter, `apiScreening` gave `canEdit` false before and true after; attaching to a card was refused before and passes the permission check after; attaching to the position is still refused.

**The Restate button no longer looks frozen** (no schema change; v195; 16 Nov 2026)
- The v194 button stayed on "Restating…" after the call finished because the code re-enabled the button without restoring its label. The label is now restored on every exit, the result ("3 to-dos restated: ...", "Nothing to restate", or the error) stays on the page next to the button, and the Data checks list reloads after a successful run. Server code unchanged.

**Past "missed" to-dos restated, with the owner's approval** (no schema change; v194; 16 Nov 2026)
- The owner approved the dry-run list of v193. New `apiTaskRestateApply` (Admin; button "Restate to-dos wrongly counted as missed" on the `todo_stuck` data check) sets `Resolved_At` of the replacement / reopen to-dos that a forward move had already cleared before they turned critical to the time of that first forward move, with one Audit_Log line per row; running it again changes nothing.
- Rows: J00090-R1, J00056-R1, J000178-R1. On the workbook copy the monthly missed total goes from 131 to 130 for October and from 50 to 48 for November. Nothing else is touched.

**The "move the next candidate forward" to-do clears when a candidate is moved forward** (no schema change; v193; 16 Nov 2026)
- Audit: the to-dos `replacement_next` (legacy replacement MRF) and `backout_reopen` (reopened MRF, off until `BACKOUT_REOPEN_FROM` is set) were raised for every Open replacement / reopened position and cleared only when the position was offered or closed; they have no Done button. Live cases on the 13 Nov copy: J00056-R1 (backout 11 Nov, three cards moved on 12 Nov) and J000178-R1 (backout 12 Nov, two cards at Dept confirmed, interviews scheduled) still showed a critical to-do. Of the 9 such to-dos on record, 7 cleared only at offer time; 6 were counted in "Missed to-dos".
- Root cause: the rule tested the position (replacement and Open), never the movement of candidates, and had no "clears when" condition or test. 5-Why and CAPA are in the session notes of this release.
- Fix: the two rules are raised only while no card on the line has moved forward (Stage_History row with a later to-stage; a transfer `Moved` or a withdrawal does not count) since the backout (`Parent_Line_ID.Replaced_On`, or `Last_Backout_On`). New helpers `forwardMovesFrom_` (one history read per run) and `forwardedSince_`; the to-do text now reads "No candidate moved forward yet since the backout on <date>". A new backout on a reopened line has a new key and raises again.
- Past figures: `apiTaskRestatePreview` (Admin) is a dry-run list of the stored to-dos with the first forward move and the corrected missed state; nothing is changed. On the workbook copy it lists 9 rows, 3 of which stop being missed (J00090-R1, J00056-R1, J000178-R1). Stored `Resolved_At` values are restated only after the owner approves the list. New data check `todo_stuck`.
- Rule contract: a to-do rule declares `clears` (when it clears) in `taskRules_()`; a new rule needs a clearing condition and a test that performs the clearing action before it is merged.
- Checked by running the real server code in memory on the workbook copy: before, both live cases are raised; after, neither; a copy with that line's history removed raises it again (negative control); every other to-do is identical (old code against new).

**The Head of HR can open the CTC calculator's Rules tab and see its Access tab** (no schema change; v192; 16 Nov 2026; ADR-083)
- Rules: the Head of HR can draft, edit, discard, activate and cancel rule versions like the Admin (`ctc_rules`), and the Admin is e-mailed when someone else puts a version in force or cancels one. Access: the Head of HR sees the role table, the approval switch and the recent changes read only (`ctc_access_view`); only the Admin changes access and uses Preview as a role (`ctc_access`). The five grantable CTC permissions need no change: the Head of HR already holds all of them. `apiCtcAccessSave` ignores a permission a role has built in, so the Admin's Save access keeps working now that the Head of HR's list carries `ctc_rules`.
- Checked by running the real server code in memory on the 13 Nov workbook copy: as the Head of HR, `apiCtcRules` gives `canRules` and the open draft CTC-V2, the Access tab data is returned, saving access is refused, saving the draft and activating it works and sends one e-mail addressed to the Admin's official address; TA Lead and Recruiter are refused the rule and access calls; for the Admin the rules output and the five grantable permissions of every role are identical to the old code, and an Admin activation sends no e-mail. Not run: the full end-to-end suite, the screens in a browser.
- To do after the deploy: tell the owner of the open draft CTC-V2 that the Head of HR can now continue or discard it.

**After a backout the same MRF can be reopened (off until the owner sets BACKOUT_REOPEN_FROM)** (no schema change; v191; 16 Nov 2026; ADR-082, Phase 3)
- The reopen path itself: `reopenAfterBackout_` (Pipeline.gs), used by `apiSetAppStatusRun_` when a backout is dated on or after `BACKOUT_REOPEN_FROM`; reinstatement on a reopened line; BGV cases cancelled per candidate; the to-do *Backout: move the next candidate forward*; status as of a past day; the board note, the hint under the backout date and the *Candidate will join after all* button on a reopened MRF; the data check *Backout count differs from the backouts on the cards*. See §9.6.
- **Switched off.** `BACKOUT_REOPEN_FROM` stays empty until the Head of HR has signed the amended policy 9.5 and the owner announces the date; with it empty every backout takes the replacement path as before.
- Checked on the 13 Nov workbook copy by running the real server code in memory: (1) with the setting empty, one backout leaves every sheet identical, old code against new code; (2) with it set, a backout on MRF 426 (and a second one on J000140, which has 8 other active candidates) leaves the same line, no new MRF, status Open, offer fields cleared, TAT start unchanged, count 1 then 2, the board listing both backouts, the KPI backout cell +1, the BGV case cancelled, the to-do raised, a repeated call not counted twice, a past-day status of Offered between the offer and the backout; reinstating the second backout gives back the offer date and candidate, count 1, last backout the first one; (3) `computeTasks_`, `bgvEnsureCases_`, the data checks, the whole `computeKpis_` result, `dayData_` and the dashboard are unchanged with the setting empty. The full end-to-end suite was not run.
- Known effect: the clock keeps running without the notice extension, so an offered position that was At risk (126 of 138 days) reads Overdue (129 of 50) after the backout, as a replacement MRF does today.

**Backouts are read from the backout events, not from the line's own date (Phase 2 of ADR-082)** (no schema change; v190; 16 Nov 2026)
- Ships no visible change: on the 13 Nov workbook the figures are identical. The readers of `MRF.Backout_Date` now use `backoutEvents_` / `backoutsByLine_` (Pipeline.gs): the KPI backout rate (`computeKpis_`), the dashboard's 180-day backouts (`computeDashboard_`), the weekly summary e-mail's backout list, the Daily review for days before the switch-over (`dayData_`; later days already counted from the stage history), and the reassigned-positions report (a backout is now counted in the stint it falls in, so a position with two backouts counts both).
- Why: once a backout reopens the same MRF (Phase 3) the line's single `Backout_Date` is cleared, so these readers would lose the event. They already count the same today, so switching them first can be proved equal before anything changes.
- Checked on the workbook copy (old code against new code): the whole result of `computeKpis_` for FY 2026-27 (523 KB, all KPIs, backout cells included) is byte-identical; `computeDashboard_` is identical (backouts180 = 22); `dayData_` gives the same backout and funnel counts for 25 days (16 with a backout, 15 of them before the switch-over); the weekly list is the same for 9 windows (89 entries); `reassignBuild_` is identical over the 14 reassigned positions. Synthetic check: one backout gives the same result as before, two backouts on one position are counted one in each stint (before: only the last).
- Not changed, on purpose: the background-verification code (`Bgv.gs`, `BgvGov.gs`) still reads the line's `Backout_Date`; it changes per candidate together with the reopen path (Phase 3), because switching it earlier would change nothing and could not be tested on real reopened lines. The KPI cache needs no new stamp: every backout also writes the MRF line, which already invalidates it.

**Groundwork for keeping the same MRF after a backout: backout events, two columns, a setting** (schema 51; v189; 16 Nov 2026; ADR-082)
- Ships no visible change. `backoutEvents_` / `backoutEventsFrom_` (Pipeline.gs) list every dated backout: a card Withdrawn at Offer or Pre-joining with a `Backout_Date` is one event, and an older line with a `Backout_Date` that no card event matches is one more. `reopenFrom_()` reads the new setting `BACKOUT_REOPEN_FROM` (seeded empty, with a note that nothing reads it yet: leave it empty). New MRF columns `Backout_Count` and `Last_Backout_On` (blank; written only when the reopen path exists). Nothing calls the new functions yet.
- Equality gate, run on the 13 Nov workbook copy: the 23 events (12 from cards, 11 from older lines) match the line-based backout counts by month (7 groups), by day (22) and by recruiter and month (18) exactly; edge cases tested (two backouts on one line, a card at an earlier stage, a Rejected card, a card without a date, a card date that differs from its line, which shows as two events and is never dropped). E2E check A6c added.
- Next (Phase 2): move the readers of `MRF.Backout_Date` to `backoutEvents_`, with the same before/after comparison; then the reopen path (Phase 3) behind the date.

**Saves no longer read the whole sheet: `insert_` and `update_` on big sheets** (no schema change; v188; 15 Nov 2026; Release 2a of the whole-application review)
- Before: every `insert_` read the whole table (to find the highest id) and every `update_` read the whole table (to find one row), so a stage move that makes three writes read Applications, Candidates and the position in full three times, inside the shared lock. After: a sheet of more than 1,000 rows (`SMALL_SHEET_ROWS_`) is read only as its header row plus the id column; `update_` then reads just the matching row (`findRow_`), `insert_` takes the id column for the next number (`insertBase_`). A sheet of 1,000 rows or fewer is read whole as before.
- Same behaviour: the first row with the id wins (also for a duplicated id), the id is compared as text (a numeric cell matches), blank rows are skipped, the row object has the same `_row` and the same JD-library repair (`jdmUndate_`), the guard sees the row before any change, nothing is written when nothing changed, and the audit rows, `IDMAX_` property and returned record are unchanged.
- Checked: old and new code run on the same fixtures (40, 1,500 and 2,200 rows; duplicate and numeric ids, blank rows, a JD-library sheet, a guard that refuses, an id that does not exist): the sheet grid, audit rows, properties and returned records are identical. Cells read for one update on 2,200 rows of 8 columns: 17,608 before, 2,216 after (about 8 times fewer; the real sheets have 30 to 45 columns).
- Not changed: batching of the loops that save one row at a time (Release 2b), the history and Audit_Log reads, the shared status/clock helpers, the client TAT preview.

**Cleanup pass from the whole-application review: dead code, duplicates, a few cheaper reads** (no schema change; v187; 15 Nov 2026)
- Method: four read-only reviews (reuse, simplification, efficiency, altitude) over every `.gs` file and `App.html`; only changes that keep behaviour identical were applied, each checked by `node --check`, `dup-names.js` and old-versus-new runs (a copy of the live workbook for the reassigned-positions report: 14 positions, byte-identical output).
- Removed (each name appeared once, at its definition): `KPI_WORKED_BASIS_`, `VOICE_STATUSES_`, `fastDocSections_`, `orgGap_`; in the page `freshVersion`, `skNum`, `CVP_LEVEL_`, `ORG_ST`, `inForce`; the always-true voice shims `voicePlaceWritten_`, `voiceDndWritten_`, `voiceResultsWritten_`, `voiceProviderConnected_` with their unread config fields and the matching page notes (the Admin Voice panel reads the same); `FUNNEL_V2_FALLBACK` and the hard-coded `2026-10-05` fallbacks (the server always sends both dates).
- One copy instead of two: `panelKey_` (was declared in `Compliance.gs` and `Tasks.gs`), `histMs_` and a local `ms` now `ms_`, `sameName_` moved to `Auth.gs` and used where both sides were compared, `MONTHS_SHORT_`, `ymd_(new Date())`, `desigKey_`, `fillArchived_`, `panelOut_`; page: alerts CSV through `csvSave`, JD download through `saveBlob`, the local-date idiom through `ymdLocal`.
- Cheaper: the Daily log save reads only the rows from that day on (`readTableFrom_` gained a `fresh` flag, so the check inside the lock still sees a colleague's save); `lineById` in the page is a map; the to-do reconcile writes neighbouring rows in one call; the two dirty flags are one property write; the reassigned-positions report groups stint and audit rows once; the JD and pipeline refreshes ask for the position and the board together; the organogram no longer adds three window listeners on every redraw.
- Not changed: anything that would alter permissions, saved data or a figure. Found and left for a decision: `Import.gs`, `apiVoiceDndImportProvider`, `apiMyDayStatuses` (entry points with no caller), inline role checks, the client TAT preview copy, and the central `insert_`/`update_` whole-table reads (each needs its own release and tests).

**A handover on a replacement MRF restarts the recruiter's TAT clock (J00063-R1)** (no schema change; v179; 13 Nov 2026; ADR-081)
- Report: J00063-R1 (Manish, assigned 30-Oct) showed 71 days and Missed at the end of October. Audit_Log: replacement created 16-Oct for Tishar with the original's dates (assigned 21-Aug, carried start 21-Aug); handed to Manish on 19-Oct, back to Tishar on 27-Oct, to Manish on 30-Oct, each time resetting Assigned_On.
- Root cause: `tatStart_` took `TAT_Start_From` (the original MRF's start, meant for the position clock) ahead of `Assigned_On`, so every handover on a replacement was ignored and whoever held it was charged from 21-Aug. 5-Why: clock from 21-Aug \u2192 carried start overrides assignment \u2192 one field served both clocks (policy 9.5 / ADR-066) \u2192 v154 covered joined positions and same-recruiter replacements only \u2192 12 of the 13 replacements kept the same recruiter, so no test or data check met a handover.
- Fix: the recruiter clock starts at the **later** of the carried original start and the assigned date (`tatStart_`, `tatStartBasis_`); the position clock keeps the original start (`posStart_`). New replacements carry the position's own start (`posStart_` of the original, not the original recruiter's later start). The same order is mirrored in the position form's preview and the KPI "TAT start" text. Checked on a copy of the live MRF sheet (439 lines): only J00063-R1 changes (21-Aug \u2192 30-Oct, so 14 days at 13-Nov); the 12 other replacements are unchanged.
- Not changed: an earlier recruiter's time on a position is not credited to them in the KPI (as for every reassignment); the Reassigned positions report shows each stint (rebuilt from the Audit_Log where `Position_Recruiters` has only the current one: J00063-R1's 19-Oct and 27-Oct stints exist only there). Data check \u201cTAT start\u201d now also lists a replacement with no assigned date (J00040-R1, J000136-R1) and one assigned before its carried start. Stored `Days_Taken` of J00063-R1 refreshes on its next save; KPI and reports compute live.

**Deploys wait for approval** (no code change; 2 Nov 2026)
- Owner decision: a merge to `main` no longer goes live on its own. `.github/workflows/deploy.yml` now has two jobs: `check` (syntax gate, no secrets) and `deploy`, which uses the GitHub Environment `production` and waits for a required reviewer before `clasp push`, `clasp deploy -i` and the pull-and-compare verification. The Google login (`CLASPRC_JSON`) and `APPS_SCRIPT_DEPLOYMENT_ID` live in that environment, so only an approved run can read them. Setup, approval and reject steps are in the README (Releasing).

**Deploy workflow: the approval rewrite lost three fixes** (no code change; 3 Nov 2026)
- Release 144 was merged but its deploy failed at `clasp push` with `EISDIR`: the approval workflow (job check, then job deploy waiting for approval in the `production` environment) had been written from a copy older than the 2 Nov fixes, so it pointed `clasp_config_auth` at a folder, compared `.gs` with `.gs` after a pull that returns `.js`, and read the deployment list once, before Apps Script updated it. All three are back, and job check now fails if any is missing, so an older copy cannot be merged again unnoticed. The approval gate is unchanged. A re-run of the failed run would reuse the broken file; a new run on `main` is started instead.

**A BGV held up by a former employer's release can be excluded from the KRA and is monitored** (schema 45; v158; 5 Nov 2026)
- In the BGV case (current-employer check) the recruiter fills "Former employer's release": the date the employee left, the date the data is expected (default 45 days later; 40 to 45 days is the usual release) and what is pending. A TA Lead or the Head of HR approves, rejects or later revokes it. Until approved the case counts as before.
- Approved: the current-employer start is not counted against the recruiter's BGV KPI (the previous-employer check still is), the case shows "Excluded from KRA" and is grey until the expected date, then Red; the recruiter gets a to-do from 5 days before the date, critical once it has passed; the weekly e-mail and Admin data check list excluded cases past their date; the BGV drill-down names them. The case stays open and the BGV is still to be done.
- After the 45 days without the letter the position stays excluded but escalates (owner choice). It ends only when a lead revokes it.
- Tested: Node `bgvexcl` (request and decision rules, hold, warning, quiet map, to-dos, weekly counts, data check), `kbgvexcl` (the October example is a miss before approval and not after; previous-employer miss still counts; revoke restores it; no change without an exclusion), browser `p18bgvexcl`, all earlier suites; `e2eTest` K48 added (checks the columns and calls only), not run (needs a database copy).
- The two October misses are not changed by the release: each case needs its request and a lead's approval.

**M-level fulfilment is now based on the positions worked on, like Timely closure** (no schema change; v157; 5 Nov 2026)
- Owner: the same logic as Timely closure for "Fulfilment of M-level positions within TAT": **(positions worked on − missed) ÷ positions worked on**. W-level is unchanged (joined on time ÷ due). Example from the 5 Nov figures: Oct 15 on time of 20 due, 45 worked on, gives 88.9% (was 75%). **Reported months are recalculated.**
- The cell reads "88.9% · 40/45 · 5 missed · 15 of 20 due on time"; the M-level subtitle, the drill-down, the legend and the reconciliation hint state the formula.
- Tested: Node `ktimely` (M-level cells follow the formula, W-level unchanged, settled months otherwise identical), the earlier comparison suites, browser `p16timely`, `kpitest`, `p9kpiadmin`; `e2eTest` K46 extended, not run.

**No proof is needed for a notice beyond 30 days; a new data check for expected joining vs notice** (no schema change; v156; 5 Nov 2026)
- The notice beyond the grace is exempt automatically (nobody requests it): saving a position no longer asks for a proof, the upload is optional and the Head of HR can verify without a file. The Admin check "Notice beyond the grace without proof" is removed. The separate "Request or grant exemption" feature (department delay and similar reasons) is unchanged.
- New Admin check **Expected joining later than offer + notice**: an offered position whose expected joining date is more than 14 days after offer date + notice days (example: offer 30 Jul 2026, notice 63, expected joining 10 Dec 2026, 70 days later).
- Tested: Node `k156` (the check lists only the example; the old check is gone; the save asks for no proof and still resets the verification), `nxharness` updated, all earlier suites; `e2eTest` X5 changed to expect success, not run (needs a database copy).

**The KPI reconciliation downloads as an Excel workbook with the tracker's columns** (no schema change; v155; 5 Nov 2026)
- In the dialog "Where are all the positions of this month?" (Timely closure, M-level and W-level) the new button **Download Excel (2 sheets)** saves a workbook: **Positions** (the list as before) and **Tracker report**, which carries the tracker's columns in its order (MRF No., Review Month, MRF Receipt date, Position, Level, Dept, Recruiter, No.of positions/Resource, Approved, No vanacy / Not needed marked date, Offer sent, Offer letter date, EDOJ as per Offer, DOJ for KRA, Actual DOJ, Position Status, Position closed on, Notice Period, Backout, Final Remark, Standard TAT, Exemption days, Final allowed TAT, TAT logic, Days taken, TAT achieved/Missed), then Where it sits, Due by, TAT start and Counted in. Every position of the dialog is a row. The old Download CSV is unchanged.
- The TAT numbers are the app's, so they tie to the scorecard: Standard TAT = the KPI target; Final allowed TAT and Due by as the scorecard counted them (notice beyond the grace, or the notice from an in-time offer, v152, and approved exemptions); Exemption days = allowed − standard; TAT logic = where the clock started ("Assigned to DOJ", "MRF approved to DOJ", "MRF received to DOJ", "Original MRF start to DOJ"). **They can differ from the tracker**, which counts from the MRF receipt date.
- **DOJ for KRA** = the actual joining date, else the last day of the review month (today in the current month); Days taken run to it, less on-hold and paused days. TAT achieved/Missed: Achieved (on time), Missed (late or overdue), Pending (not yet due), Counted in another month, Not counted.
- If the Excel library cannot be loaded, the tracker report is saved as a CSV with a notice. No KPI figure, bucket or score changes.
- Tested: Node `krecon155` (buckets and counts identical to v154; every field; days, allowed and Achieved / Missed equal the scorecard's for 200+ positions; M-level and W-level), browser `p17recon` (two sheets, header order, values, real dates formatted d-mmm-yy, remark with commas, quotes and line break in one cell, old CSV unchanged, library-blocked fallback), all earlier suites; `e2eTest` not run (needs a database copy).

**A joined position keeps its TAT start; a replacement inherits the original's exemptions** (no schema change; v154; 5 Nov 2026)
- Changing the recruiter on a position that has already joined no longer restarts its TAT clock (it used to start after the joining date and count on time). Open positions behave as before.
- A replacement after a backout now also gets the original position's approved exemptions (days and pauses), so it no longer falls due earlier than the original. **Reported months can change** for such replacements.
- Left as is by the owner's choice: scores use the rounded percentage.
- Tested: Node `k154` (8 checks: reassigning a joined position keeps the start for a lead and a recruiter, an open one restarts, exemptions reach a replacement and a replacement of a replacement, not unrelated positions or pending requests), all earlier KPI, exemption and position suites.

**Timely closure is now based on the positions worked on; a position not yet due is not a miss** (no schema change; v153; 5 Nov 2026)
- Owner: October's Timely closure should be 94.73% = (95 worked on − 5 missed) ÷ 95. New formula, Timely closure only: **(positions worked on in the month − positions that missed the TAT in the month) ÷ positions worked on × 100**. M-level and W-level stay joined on time ÷ due.
- From the 5 Nov figures, Timely closure becomes: Apr 100, May 98.0, Jun 100, Jul 100, Aug 96.8, Sep 97.8, Oct 94.7 (was 100, 97.3, 100, 100, 92, 94.1, 91.4); scores change where a band is crossed (Aug 3 → 4, Sep 4 → 5). **Reported months are recalculated.**
- Fixed: in the current month, a position due later in the month that has not joined counted as a miss (November showed 12/22). It is now "not yet due": not counted until it joins or its due date passes, still worked on, listed in the drill-down and in the reconciliation's new "Not yet due" row. Applies to all three TAT KPIs.
- The cell reads "94.7% · 90/95 · 5 missed · 53 of 58 due on time"; the drill-down shows both figures and the formula; the reconciliation now adds up exactly to the worked-on count; the weekly e-mail and the KPI targets preview show "94.7% (90/95 worked on)". The KPI result is recalculated each new day.
- A position that misses counts once, in its due month; one still open after that counts as worked on without a miss in later months (this is what 94.73% implies).
- Tested: Node `ktimely` (22 checks: every Timely closure cell follows the formula and the scores; M-level and W-level unchanged; settled months identical to v152 apart from the Timely closure %; the October example 95/58/53 gives 94.7, v152 91.4; the current month leaves out positions not yet due, on the due date a join is on time, a month later they are misses; the reconciliation adds up to due, not yet due and worked on, also with stale dates, where v152 did not; team totals; the weekly e-mail, the preview and the daily cache), browser `p16timely` (15 checks), all earlier suites (comparisons with earlier releases now look at settled months and at Timely closure's counts); `e2eTest` K46 added, not run (needs a database copy).

**An offer within the TAT runs the notice from the offer** (no schema change; v152; 5 Nov 2026)
- Owner rules after the October M-level check: keep the month placement; judge by joining, with the notice clock running from the offer; keep the TAT start order; a replacement keeps the original start.
- New: if the offer went out on or before the offer deadline (TAT start + target + approved exemption days + on-hold and paused days), the position is due on the later of today's due date and the offer date + its notice period. Example: MRF approved 10 Jul, M-level 50 days, 90-day notice, offered 25 Aug: due 23 Nov (136 days) instead of 28 Oct (110 days), so it is no longer counted in October. A late offer, or no offer sent, keeps today's rule; no position gets less time.
- Applies to the recruiter TAT, the position TAT, Timely closure and the M-level and W-level KPIs, for every month: **reported months are recalculated** where an in-time offer's notice runs past today's due date.
- The KPI drill-down shows why: "offered 25 Aug within the TAT: 90 d notice from the offer" (and "+60 d notice" where only the notice beyond the grace applies). The position readout shows "offered 25 Aug 2026, within the TAT (50 standard), so the 90-day notice runs from the offer = 136 d". The scorecard legend states the rule.
- Docs: some dashes, arrows and quotation marks in this file and the README showed as escape codes (from earlier edits); they now show as characters.
- Tested: Node `koffer` (39 checks: the rule's cases and a 50,000-input property test that it never gives less time; both clocks against v151 on 6,000 positions, identical with no offer sent, never less time and no worse result with one; the readout's copy equals the server on all of them; the KPI unchanged without offers and, with offers, never earlier, reconciliation intact, worked-on unchanged; the October patterns: offered in time moves to November, offered late stays late in October, replacement keeps its start), browser `p15offer` (10 checks), all earlier Node and browser suites; `e2eTest` K45 added, not run (needs a database copy).

**Notice beyond 30 days is always exempt from the TAT** (no schema change; v151; 5 Nov 2026)
- Owner rule: notice periods beyond 30 days are exempt and the turnaround time is unaffected. A 60-day notice adds 30 days to the allowed time (M-level 50 → 80, Timely closure 60 → 90, W-level 20 → 50).
- This was already automatic. Two things could still switch it off and no longer can: the Head of HR's "Reject extension" (removed; Verify stays; an old rejection is shown as having no effect and can be cleared) and the "Notice exemption: No" setting of a KPI target (ignored; the KPI targets screen no longer shows it).
- Applies to the recruiter TAT, the position TAT and Timely closure, M-level and W-level fulfilment, for every month: **the figures of reported months are recalculated** (only positions whose notice had been rejected, or whose target said not exempt, change).
- The Admin data check "Notice beyond the grace without proof" also lists positions with an old rejection.
- Tested: Node `knotice` (8 checks: unchanged when nothing was rejected; a rejected notice now adds notice − 30; a "not exempt" target gives the same figures as "exempt"; the 60-day example 80 allowed, due 22 Oct for a 3 Aug start; 38 days adds 8; the old code did the opposite) and `nxharness` (7 checks on the decision API and `noticeExt_`), browser `p14notice` (6 checks), the updated unit, regression and editor tests, all earlier suites; `e2eTest` K44 added, not run (needs a database copy).

**Offer backout rate now = backouts ÷ positions worked on in the month × 100** (no schema change; v150; 5 Nov 2026)
- Owner formula: (candidates who backed out ÷ positions worked in the month) × 100. The KPI used to divide by the offers made in the month.
- The denominator is the positions-worked-on count already shown under Timely closure ("29 of 63 worked on"), so it can be checked with that row's reconciliation. The backout is counted in the month of its date against the position's recruiter, as before. The drill-down lists the backouts, states the denominator and has a button to the positions worked on. Still not scored.
- **Figures of reported months change** (Apr to Oct): the KPI is not scored, so no score moves. Expect lower rates than before.
- Tested: Node `kbackout` (9 checks: denominator equals the Timely closure worked count for every recruiter and month, numerator, rate, team total, offers no longer matter, old code fails, other KPIs identical), the old-versus-new regression for the other KPIs, browser `p13backout` (8 checks), all earlier suites; `e2eTest` K43 added, not run (needs a database copy).

**Daily review and My day: "BGV pending" with the expected date and remark edited in place** (no schema change; v149; 4 Nov 2026)
- Each recruiter's card in the Daily review (and My day, under the to-do) now lists the BGV cases that need attention: past a limit, or with the employee (including a missing experience letter), with who holds each, the reason, an **Expected by** date and a **Remark** the recruiter can change and Save in place. Leads see every recruiter's cases in that recruiter's card. The list is as of today, whichever day is on screen.
- The date and remark go onto the case, its timeline and the audit log; a past date is refused; while the employee holds a case its date cannot be cleared. The Daily log, the funnel and the existing remarks are unchanged.
- Tested: Node harness `bgvpend` (82 checks in all, 15 new for the list and the save), browser `p12pend` (15 checks), all earlier suites; `e2eTest` K41 and K42 added, not run (they need a database copy).

**BGV tracker: N/A for older records, pending with the employee, experience letter** (schema 44, new columns; v148; 4 Nov 2026)
- Older BGV records with no linked candidate (carried over, or triggered before 5 Nov 2026) now show **N/A**: no Red warning, no to-do, not counted (own count and filter "N/A, not tracked"). A lead can mark any case N/A or Tracked, with a reason.
- The recruiter can mark a case **Waiting on the employee** (consent, documents, experience letter, other) with the date it is expected and a remark. It shows as "With the employee"; the warning and the chase to-dos pause until that date and the case turns Red again if nothing has come. New counts and a "Pending with" filter (Recruiter, Employee, Vendor). The BGV KPI is unchanged.
- Previous-employer cases record "candidate has left the organisation" and "experience letter pending/received": left without a letter is pending, never N/A, and cannot be waived without a lead's written reason.
- Weekly e-mail and reports show the cases with the employee and the N/A cases apart from the Red count.
- Tested: Node harness `bgvpend` (67 checks on the N/A rule, the hold, every validation, the counts, to-dos and reports; cases with none of the new fields get exactly the old warning), the existing BGV harness and browser test unchanged, new browser run `p11bgv` (21 checks); `e2eTest` cases K37 to K40 added; not run (they need a database copy). The Daily review block with remark and expected date is release 149.

**Error "Cannot set properties of null (setting 'innerHTML')" on the position drawer: the drawer no longer rebuilds under an open exemption form, late screen writers are guarded, the banner names the line** (no schema change; v147; 4 Nov 2026)
- Report: Admin, Positions, a Closed position, TAT exemptions, "Request or grant exemption", a reason picked: a red "Something went wrong on this page" banner.
- Cause (see ADR-059): screen code that runs after a timer, an event or a server answer wrote into elements by id without checking they were still on the page, and a drawer re-read could rebuild the drawer while the exemption form was being filled. Reproduced both: the open form lost its fields, and the Positions refresh threw this exact message when its table was gone.
- Fixed: the drawer is not rebuilt while the exemption form is open; 68 late writers are guarded (`late()`); `readout()` skips when the drawer is gone; the banner now ends with the page version and function:line:column (full stack in the console, F12).
- Tested: browser `p10stale` (8 checks; three fail on the old code: the wiped form, the removed-table error and the banner detail), all earlier suites. Not observed: the owner's exact path.
- If it happens again: send the banner text (it now names the line) and what was clicked just before.

**KPI targets, score bands and count thresholds editable in Admin** (no schema change; new sheet and columns created on first use; v146; 3 Nov 2026)
- Need: the Head of HR and the admin wanted to check and update the KPI/KRA set-up. Until now the three TAT targets could only be edited in the `KPI_Targets` sheet, the score bands and count thresholds were fixed in code, and nothing recorded who changed what.
- New Admin tab **KPI targets**: the TAT targets per KPI (team target, recruiter overrides, what starts later), the score bands of Timely closure, M-level and W-level, the count thresholds of psychometric, BGV, MRF adherence and tracker accuracy, the month compliance scoring starts, and the change history (when, who, what, from which month, reason). TA Leads can look; the Head of HR and the admin can change.
- A change is **Preview impact**, then **Save as a new version**: the preview lists every result (whole team and each recruiter) that changes, before and after; Save is enabled only for exactly what was previewed; a change that moves a month already reported needs a ticked confirmation (and the server checks it again). Nothing is overwritten; each change needs a reason of 10+ characters and starts from a month you pick (a recruiter override can be ended from a month).
- Each month is scored by the rules of that month. The scorecard's subtitles and legend are generated from the saved rules and read exactly as before while the defaults apply (the number of notice grace days now comes from the setting instead of the fixed 30).
- Tested: Node harness `kadmin` (86 checks: defaults identical to the old scoring for every 0.1% and every count, permissions, every validation refusal, dated versions, override end, stale screen, confirmation rule, preview equals the saved result cell for cell, failed preview leaves nothing, audit, history) and the old-versus-new regression on 700 generated positions (identical cells); browser run (42 checks: view-only and edit modes, preview-before-save, confirmation, errors keep the form, each editor's payload, history filter, scorecard text old and new, narrow screen); all earlier suites. `e2eTest` cases K31 to K36 added; not run (they need a database copy).

**Stage tabs on the candidate card, for leads; the department's decision recorded on the standard route** (no schema change; v145; 3 Nov 2026)
- Need: the Administrator, the Head of HR and the TA Lead asked to see, on a candidate's card, where the CV review, the sharing with the department, the department confirmation and the technical review were updated.
- Under the stage track a lead now sees tabs: Work (the card as before), CV review, Shared with dept, Dept confirmation, Technical review and All activity. Each tab lists the facts (who, when, the values) and the changes newest first, with the old and new value; the stage names in the track are clickable and open the same tabs. The fast-track route shows only the tabs it has. Recruiters see no change. The timeline is read when a tab is first opened (one call per card), has a Refresh button and shows its error with Try again. Behind it: new read-only `apiAppTimeline` (`Timeline.gs`), whitelisted fields only, bounded by the card's creation date and 500 audit rows.
- The Department confirmed step on the standard route now asks for the department's decision (Suitable, Not suitable, Hold), who in the department confirmed and the date, like the fast-track step; Not suitable rejects the card and Hold puts it on hold. Cards confirmed earlier keep their note, and the tab says the person was not recorded. Daily review counting is unchanged (ADR-057 notes the open question).
- Tested: Node harnesses (33 checks on the timeline: lead only, whitelist, answer differences, bounded read, nothing written; 15 on the Confirmed step, which the old code fails), browser run (29 checks: tabs for leads only, lazy single read, track click, redraw, keyboard, errors, narrow screen, the Confirmed form, fast-track tabs), all earlier suites. `e2eTest` cases D6a, D6 and D10x added; not run (they need a database copy).

**Funnel tables fit a 1280 px screen** (no schema change; v144; 3 Nov 2026)
- Report: the "CVs by position" table (Daily review, My day) and the Daily log table needed 1,854 px whatever the screen, so on a 720p laptop (960 px available) almost half of it was off screen. Cause: each stage column was as wide as its header ("Technical interview" 156 px, "Documents verified" 157 px), 11 stage columns took about 1,280 px for numbers that need about 40 px.
- Stage columns are now 52 px wide (the three-digit number pills fit), with short headers (CVs, Screened, Shared, Confirmed, Tech, HR, Docs, Offer, Pre-join, Joined, Onboard); the full stage name is the header's tooltip and its accessible label. In the Daily review table the Department sits under the position name instead of in its own column. The team funnel tiles are narrower so all 11 stay on one row.
- The left menu now starts slim on screens narrower than 1,400 px (it was 1,100 px) when the person has not chosen; a saved choice always wins. Page padding is smaller between 861 and 1,399 px. Below 1,100 px the table scrolls sideways and the position column stays in view.
- Measured with three-digit numbers, a long department and long remarks: with the default menu both tables fit with no sideways scroll at 1280, 1366, 1536 and 1920 wide. With the menu forced open at 1280 the Daily review table still fits (984 of 984 px) and the Daily log table, which also has Date, Recruiter and Edit columns, needs about 60 px more than is available and scrolls a little. Tests: 26 browser checks; two older tests now read the full stage name from the header tooltip.

**Move a candidate to another position of the same MRF** (no schema change; v143; 2 Nov 2026)
- Need: one MRF can open several positions (several lines sharing the MRF number). When one position's candidates are all rejected and another has good candidates, a card can now move across without being added again from the start.
- In the card dialog, "Move to another position of <MRF>" lists the open or offered positions of the same MRF; a reason is required. The card keeps its stage, status, "days in stage" and history; its interviews, check-ins, screening and voice calls follow it; the candidate's linked position follows if it pointed at the source; the card takes the target position's recruiter, so its to-dos pass to them. One history row (outcome Moved) records from, to and the reason; the funnel and Daily review ignore that outcome, and each earlier stage keeps its credit to the position where it happened, so nothing counts twice.
- Rules: cards before Offer only (offer and joining dates live on the position, so Offer and later cannot move yet: record the backout); active or on-hold cards; the target must be open or offered, on the same hiring route, and must not already hold a card for the candidate; a TA Lead, the Head of HR or the admin can always move a card, a recruiter only when they own both positions. All checks run before the first write; the writes are ordered (related records, candidate, card, history) so a failed move can be repeated, and a repeated call for a card already there does nothing. Positions keep their own TAT clocks, JD, questions and posts.
- Tests: 25 Node cases (checks, order of writes, retry, permissions), 8 browser checks, E2E Z6 (to run in the editor).

**BGV to-dos take a comment** (no schema change; v142; 2 Nov 2026)
- Report: the (i) on a BGV to-do said "No comments entered yet" and there was no way to add one: BGV to-dos have no "I've chased" or Done button (they close when the step is recorded in the BGV tracker), only Open and Snooze, and the case's own Timeline note box is far down the case window.
- A BGV to-do now has an **Add a note** button (3 to 200 characters, required). The note shows in the (i) at once and, for a to-do tied to a BGV case, is also saved on the case Timeline when the person may work that case. A note does not snooze, chase or close the to-do. Notes typed straight on the Timeline do not show in the (i). Tests: 10 Node cases (old code has no such action), 11 browser checks, E2E Z5.

**Bug fixes from the fresh-context reviews** (no schema change; v141; 2 Nov 2026)
- Confirmations no longer vanish when their dialog closes; Escape no longer closes the drawer under a dialog; a candidate on a closed position keeps its linked position when saved (and no dropdown blanks a saved value that is missing from its list); My day saves a note for the day it was typed on; saving one Daily-log row keeps the other unsaved rows and a refresh does not redraw under them; leaving Candidates mid-search raises no error; a position row from a write survives a list check that began before it; a slow read cannot draw an older board over a newer one; a candidate drawer closed while loading stays closed.
- Server: archive, restore and the BGV purge keep text that starts with `=`, `+`, `@` or `-` protected; a move back writes nothing until its checks pass; a double-submitted backout returns the replacement already made; a waived psychometric test closes its to-do; the monthly audit sample is found again by its month; BGV rule versions cannot be numbered twice; the test copy's small tables and caches never reach the real app.
- Tests: Node server tests that run the old and new code side by side (archive rewrite, move back, backout, audit month, psychometric, BGV rules) with the old code failing each; 17 browser checks; all earlier suites; E2E Z1, Z3, Z4 (to run in the editor).
- Left open (owner decisions or needs a design): sheet and Drive access for every user, the change history readable by TA Leads (CTC values), upload and restore permissions, CSV formula guard, Word-viewer sanitising, reconcile and reactivation checks, interrupted-replacement recovery, duplicate triggers from a second admin, fast-track department decision gate.

**Speed and smoothness, phase 3: the smooth finish** (no schema change; v140; 2 Nov 2026)
- Page entrance, drawer and backdrop that fade together, dialog open fade, and changed figures (tiles, funnel counts and bars) that ease to their new value after a background refresh; unchanged figures stay still; the scroll position and focused control are kept; all of it off for reduced motion (ADR-055).
- Deploy workflow: the final "Verify what is live" step now waits up to 2 minutes for Apps Script to list the new version (it read the old one too early on the release 139 run, which was live but showed red).
- Release 139 went live from GitHub on 2 Nov 2026 (the speed phases, notices above dialogs and the deploy workflow).
- Tests: figure-easing cases in the Node data-layer harness (34 in all); browser checks for the entrance, backdrop fade in and out, dialog fade, the changed tile counting through in-between values and ending exactly, unchanged tiles untouched, scroll and heading position kept, entrance not replayed, reduced motion off for all of it, no sideways scroll at 390 px; all earlier suites pass.

**Release 139 joins the two lines of work** (no schema change; 1 Nov 2026)
- Speed phases 1 and 2 (built and deployed by hand as v137 and v138) and the notices-above-dialogs fix with the GitHub deploy workflow (built on `main` and also numbered v137, never live) are merged. Both used the number 137, so the merged release is 139; Phase 3 becomes 140. Nothing else changed in the merge.

**Speed and smoothness, phase 2: fewer sheet reads on the server** (no schema change; v138; 1 Nov 2026)
- Candidate search filters and sorts a cached slim index instead of reading the whole Candidates sheet, and builds only the 50 rows it returns; opening a candidate reads one row; the pipeline board takes names from the index when it is cached (ADR-054).
- A pipeline move no longer reads the whole Stage_History sheet for the next number, and a record update writes its audit rows in one call. The KPI result is cached at any size. BGV rules are cached with the small tables; the Overview dashboard reads the last 30 days of the Daily log only; the funnel and board version stamps include every table they read.
- Admin, Tools, speed check: times the candidate index built from the sheet and read from the cache.
- Tests: 600 generated searches (every filter, archive options, paging) return exactly what the old full scan returned, and deliberately broken copies of the new code are caught; the board fields equal the sheet's; six history-number cases; E2E C1 to C4, H1, K27 (to run in the editor).
- Left for later, pending the real timings: Overview alerts and to-do count caches, slimmer position list payload, row-targeted writes.

**Speed and smoothness, phase 1: measure, repeat visits, in-place updates** (no schema change; v137; 1 Nov 2026)
- Repeat visits to Overview, My day, Daily review, KPI, BGV and Candidates draw the last result at once and refresh it in the background, with an "Updated hh:mm" line (ADR-053). Daily review and KPI recruiter filters and BGV tabs use the data already on the page. Read-only calls no longer make the next screen download the Positions list again; any other call still does.
- Pipeline: a move, a status change and a joining-date change repaint from the board the server returns, which now includes the updated position row, so the second `apiGetPosition` request is gone. Switching position, Previous / Next and Refresh redraw only the board area; the filters are drawn before the board arrives; the to-do panel is asked for in the background after a change, not on every redraw; Close without hiring, Resume and Reinstate no longer reload the whole page or the whole position list.
- Candidates: the search starts at once, the position list loads beside it, pages are remembered per filter, opening a candidate asks for the candidate and the position list together, and saving updates the row in place. Position save updates the table in place and no longer reads the Overview.
- Measuring: Admin, Tools has "Speed in this browser" (count, median, slowest, first visit and repeat visit); `apiFetch` returns the server time; `apiSpeedCheck` also times the candidate search, Overview figures, to-do counts, alerts, KPI and the unchanged-answer path.
- Not yet done: the Phase 2 server work (search index, move path, board build, alerts and KPI caches) and Phase 3 motion; patching a single BGV row after an action (the list is reloaded from the server instead).
- Tests: Node data-layer harness (25 cases) plus all earlier harnesses; browser checks for repeat visits (content in under 40 ms against an 800 ms server delay), move without a position request, board-only switching, local filters, in-place saves, typing not overwritten; E2E P1 to P4.

**Releases deploy from GitHub** (no code change; 1 Nov 2026)
- v137 was merged but not live because the clasp login lived in a cloud session's container and a new session starts without it. Owner decision: the merge to `main` is the release. `.github/workflows/deploy.yml` runs a syntax gate, `clasp push -f`, `clasp deploy -i` on the existing deployment, and verifies (pull and compare, deployment shows `v<BUILD_ID>`). The Google login is the repository secret `CLASPRC_JSON`, the deployment ID the variable `APPS_SCRIPT_DEPLOYMENT_ID`; setup and re-run steps are in the README (Releasing). This replaces “keep the clasp login in the cloud session” in the standing rule; the manual `clasp` commands remain as a fallback.

**Notices (errors and confirmations) show above pop-up dialogs** (no schema change; built as v137 on `main`, ships in v139; 1 Nov 2026)
- Report: every error or confirmation landed behind the page. RCA: `toast()` wrote to one `#toast` element in the page (z-index 30), but the app's modal `<dialog>`s (opened with `showModal()`) are in the browser's top layer, which no z-index can beat, so any notice raised while a dialog was open was drawn under it (drawers, z-index 20, were not affected). 5-Why: hidden behind the dialog → page element vs top layer → one shared element built before dialogs were used → dialogs added later without re-checking the notice → no rule or test that a notice is visible from every screen.
- Fix: `toast()` parks the notice inside the top-most open dialog and returns it to the page when it hides; the element is recreated if a dialog redraw removed it. Errors stay while the pointer is over them. Rule: every notice goes through `toast()`, never a second element. Tests: 4 real-browser checks (no dialog, modal dialog, redraw of the dialog, after close) and a control showing the old behaviour is hidden; add the check to the release checklist.

**TAT counts from the MRF approved date** (schema 43; v136; 1 Nov 2026)
- Report: the KPI drill-down column "MRF date" showed the date the position's TAT starts from, which for several M-level positions was the MRF received date (J000135: 19 Sep, due 8 Nov). The start the system uses is the position assigned date, which defaults to the MRF approved date, which defaults to the received date when nobody types it. Owner decisions: the TAT counts from the MRF approved date (the approved MRF arrives with the JD); list the positions whose approved date was only defaulted so a lead can correct them.
- The start rule itself already followed the approved date. What changes: the drill-down says "TAT start" and which date it is; a lead-only list "Check MRF approved dates" corrects or confirms the dates (new column `Approved_Date_Check`); a real approved date typed on the form marks the position confirmed. Positions without a real date keep counting from the received date until a lead corrects them, so KPI numbers change only when a date is corrected. Tests: 18 Node cases for the list and the date rules, 6 for the KPI fields, 14 browser checks, E2E AD0 to AD4.

**The HR interview is optional** (no schema change; v135; 1 Nov 2026)
- Request: the HR interview after the technical interview is an extra step; the recruiter discusses with the candidate while verifying documents, so make it optional. Owner decisions: optional for every grade; "Move to Documents verified" is the main button at Technical with a smaller "Record an HR interview (optional)"; the Manager-and-above psychometric test is due before Documents verified (still a to-do, not a block).
- A card at Technical goes to Documents verified without an HR move. The funnel counts HR only for the move into it, so skipped cards no longer add to the HR column, the Overview funnel or the interviews figure (past days are recomputed, so older jumps over HR also stop counting). A card at Technical no longer gets a "schedule the HR / final interview" to-do (it keeps its to-dos if an HR interview is scheduled) and gets "Verify documents and release the offer (an HR interview is optional)" once its technical result is Selected. The stage track shows HR "not held", the position Funnel tab counts "reached HR" only for candidates who had one, and the interview round is labelled optional. The policy panel matrix says "Final (if required)" for lower grades; nothing enforces it. Tests: 21 Node cases, 10 browser checks, E2E D10a to D10d and E5b.

**CV received: typed vs pipeline report** (no schema change; v134; 1 Nov 2026)
- From 1 Nov 2026 (`PIPELINE_FUNNEL_V2`) CV received counts the cards created (candidates added to a position) instead of the number typed, so the figure can drop where CVs were received but not added as candidates. A read-only report shows how much: Daily review (leads) → "CV received: typed vs pipeline" gives, for a date range of at most 92 days (default: from 5 Oct to today), the typed CVs, the cards created, their difference and the candidates added in the app, per day and per recruiter, with the candidates behind each day's pipeline number and a CSV. Nothing is written; typing is shown as closed from the start date.
- Rollback of the switch itself needs no release: set `PIPELINE_FUNNEL_V2` in Settings to a far-future date. Tests: 14 Node cases, 9 browser checks, E2E E5g to E5j.

**Remarks at Documents verified, shown in the Daily review and the Daily log** (no schema change; v133; 31 Oct 2026)
- Request: a remarks column after Documents verified that also reflects in the daily log. The Documents verified step now has a **Remarks** box (what is pending, the exception, follow-ups): optional when every section is verified, **required (5+ characters) when a section is not verified** (conditional approval, Policy 9.3). It is saved on the card's history note.
- It shows in the Daily review (the position row's Remarks as "Documents verified, <candidate>: <remarks>", and in the list behind the Documents verified number next to the outcome) and in the Daily log list (the Remarks column of the day's row, and the same candidate list). Only a move made at the Documents verified step carries it; a card that jumps past that stage does not borrow another step's note, and after a lead's correction only the new remarks count. Tests: 7 Node cases, 4 browser checks, E2E D11b, D12b.

**BGV started before the offer is flagged** (no schema change; v132; 31 Oct 2026)
- Report: a previous-employer check (BGV-00053) had started on 15 Sep, before the offer on 31 Oct, while Policy 9.1.1 starts it within 3 days after the offer. Owner decision: flag it as a deviation; leave the BGV KPI as it is.
- The tracker shows Amber "Started n days before the offer" (a Red such as the vendor turnaround still takes precedence and keeps its text), "n d before the offer" under Started in the list and the case, a note in the case, and a CSV column. Previous-employer cases only; cancelled cases are not flagged. Tests: 17 Node cases, 11 browser checks, E2E K28.

**Two more TAT exemption reasons** (schema 42; v131; 31 Oct 2026)
- Report: the request dropdown showed four reasons; "Delay in MRF Evidence" and "Other, if any" were wanted. RCA: the list is read from the `M_Exemption_Reasons` sheet, which is seeded only when empty, and the two reasons were never in the code or the live sheet (no earlier change of ours added them).
- Both reasons: extra days, recruiter TAT and KPI and position TAT, proof required, no cap; the Head of HR still decides each request. The schema step appends them once to the live sheet by name and never edits a row, so one an admin already added or deactivated is left alone. Tests: 11 migration cases in Node, 8 browser checks, E2E X7 to X11.

**W-level fulfilment KPI, and worked on + reconciliation for the M-level KPI** (no schema change; v130; 31 Oct 2026)
- New KPI "Fulfilment of W-level positions within TAT" (20 days, W1–W5, notice beyond 30 days exempt, from Apr 2025, same bands). The M-level and W-level cells show "N of M worked on"; clicking any of the three KPIs offers "Where are all the positions of this month?" (a reconciliation per KPI that adds up to the cell; positions of other levels are left out of M and W). The legend says a W or M position also counts in Timely closure. The weekly email shows a dash, not "null%", for a cell with nothing due.
- The W-level default row is appended to the live `KPI_Targets` sheet at the first scorecard open (additive; delete the row to undo). Timely closure and M-level numbers are unchanged (checked against the old code on 700 generated positions). Tests: 37 unit and 14 comparison cases in Node, 12 browser cases, E2E A5 (8 KPIs) and K21–K26.

**Task "Open" no longer reloads the page you are on** (no schema change; v125; 28 Oct 2026)
- Report: on a position's Pipeline page, Open on “Chase the department: Screening questions v2 reply” redirected to itself. RCA: JD / question to-dos (`dept_reply`, `revise_doc`, `share_jd`, `share_questions`) opened `{type: 'pipeline'}`, and the same task list is shown on that Pipeline page, so `go('pipeline')` rebuilt the same screen. 5-Why: reload of the current page → coarse target → chosen when to-dos lived only on My day/Overview → list reused on the position page without re-checking targets → no rule that an Open target must differ from the current screen.
- Fix: those tasks now open `docflow` (JD & screening questions, where the department's reply and changes are recorded): in place when the Pipeline page of that position is showing, else navigate to it and open it. `taskTarget` decides in place vs navigate for docflow, pipeline and card targets; tasks cached before this release are mapped by rule. Rule for new to-dos: an Open target must open something other than the screen it is shown on.

**Timely closure shows how many positions were worked on** (no schema change; v124; 27 Oct 2026)
- User report after v123: September stayed 32/35 against about 100 positions worked on. The score keeps the due-month rule (an open position still inside its TAT is not a miss; scoring it as one would put every month under the 80% floor). Each Timely closure cell now carries a second line “N of M worked on”: M = positions worked on in the month (clock started by month end and not joined before month start; Open, Offered or Closed; not internal; with a target), N = those that joined in that month within the allowed days. Team cells sum the recruiters. KPI cache key `kpi4_`. The reconciliation dialog still accounts for every position. Option not taken: switching the score itself to the worked-on basis (would need new scoring bands, a Head of HR decision).

**Timely closure counts every position due in the month** (no schema change; v123; 27 Oct 2026)
- Rule change decided by the user after the v122 reconciliation: Timely closure = positions filled on time ÷ all positions that came due. A position (Open, Offered or Closed; not an internal fill; with a recruiter-clock start and a Timely closure target) counts in the month it joined if that is on or before the month it fell due (MRF/assigned date + target days + notice beyond grace + approved exemption days + hold and paused days), otherwise in its due month. On time = joined within the allowed days. Late fills and unfilled overdue positions are therefore misses in their due month; months after today are not counted. Same placement as M-level fulfilment (shared `kpiDue_`).
- **Past months change** (Apr–Oct 26 recompute from the data; the KPI cache key is now `kpi3_`). The month dialog shows Due by / Joined / Allowed / Result, and “Where are all the positions of this month?” (`kpiRecon_`) lists: on time, filled late, overdue and not joined (these three are the cell), counted in another month, no start date, no target, internal, closed without hire, replaced or removed.

**KPI reconciliation: where every position of a month sits** (no schema change; v122; 27 Oct 2026)
- RCA (user report: Timely closure Sep 26 showed 32/35 while about 100 positions were worked on): the KPI population is **positions that joined in the month** (status Closed, start date, matching KPI target); positions still Open or Offered, closed without a hire, replaced or filled internally are not in it by design, but nothing on screen said so and the month list showed only the counted 35. 5-Why: narrower population than people count → unit only in a footnote → no list of what is outside → designed for scoring, not audit → no reconciliation requirement.
- CAPA: the Timely closure month dialog has **“Where are all the positions of this month?”** (`apiKpiRecon`, `kpiRecon_`): every position worked on in the month in one of counted / joined but no start date / joined but no KPI target / joining date set but offer not marked sent / filled internally / open or offered at month end / closed without a hire / replaced or removed, with counts, lists and CSV. New Data check “Joined positions the KPI cannot count” (16 checks). Scores are unchanged.

**Official email separate from the sign-in account** (schema 41; v121; 26 Oct 2026)
- `Users.Email` stays the Google sign-in and the only key for access, sharing and audit. A new optional `Users.Official_Email` (Admin → Users → "Official email") is where correspondence goes. `mailTo_(row)` returns the official address if it is valid, else the sign-in account; every sender uses it: the Monday weekly summary (each active TA Lead, Head of HR and Admin, plus any extras in `Settings.WEEKLY_SUMMARY_TO`, de-duplicated), the summary test (to the caller's official address) and job-failure alerts to Admins. An invalid official address is refused on save. `M_Recruiters.Email` still holds the sign-in account. Rule for any future mail: resolve the address with `mailTo_` / `mailOfLogin_`, never use `Users.Email` directly.

**One Daily log: removed from the position side panel** (no schema change; v120; 26 Oct 2026)
- The side panel's Daily log tab and the My day single-entry form duplicated the Daily log page and were hard for recruiters to use. The tab is gone; a button opens the Daily log page filtered to the position, whose History gained a Position filter with totals. My day now shows the same day grid as the Daily log page. Same `apiSaveFunnel` and sheet throughout, so no data changes.

**Speed: the 30-minute to-do reconcile no longer holds the shared lock while it computes** (no schema change; v119; 26 Oct 2026)
- `reconcileTasks_` worked out the to-do list (about ten sheets) inside the shared lock, so everybody's saves waited for it. It now computes first and takes the lock only to write the changes.

**Speed, release A: database upgrade retries, speed check, Pipeline draws first** (no schema change; v118; 26 Oct 2026)
- Finding: the Pipeline page was slow every time; the job log showed a failing step of the database upgrade ("schema"). Since v104 a failed step left the upgrade unfinished and every 10 minutes one request re-ran all ~35 steps inside the shared lock, which also blocked everyone's saves.
- The upgrade now remembers the steps that succeeded (`SCHEMA_DONE_<version>`) and a retry runs only the failed ones, each under the lock on its own; the wait between automatic tries grows 10, 30, 60 minutes; a busy lock is not counted as a failure. Admin → Tools → **Speed and health check** shows the failing steps with their messages and has **Retry the database upgrade now**.
- Admin → Tools → **Run the speed check** times the sheet reads, the positions list, a pipeline board, the to-do list (first and cached), and says whether the shared lock is free (read-only, Admin only).
- The Pipeline page asks for the board of the remembered position while the positions list is still loading, and draws the board without waiting for the to-do panel.

**Monthly summary of missed to-dos, recruiter by recruiter** (no schema change; v117; 26 Oct 2026)
- Daily review gets a Day | Month switch; the Month view and the recruiter's own My day panel are described in §10.4. New `apiMonthMissed`.

**Pipeline alerts: fast-track cards in "Waiting for department"** (no schema change; v116; 26 Oct 2026)
- Fast-track cards waiting at "Sent to department" for more than 24 h stay in the alert (the department's written confirmation is the gate before the hiring is confirmed, and the chase to-do for it is kept), but they now read "Department's written confirmation (fast-track)" instead of "feedback on the shared CV" and carry a Fast-track tag. Checked: before this change nothing in the alert told fast-track from standard cards.

**To-dos: an (i) showing the notes entered** (no schema change; v115; 26 Oct 2026)
- Notes entered when a to-do is chased, snoozed or done are now visible from an (i) on the to-do lists and on the Missed list of the Daily review. An optional note can be typed when chasing or completing. See §10.4.

**Pipeline: search and filters for the position list** (no schema change; v114; 26 Oct 2026)
- Search, Recruiter, Division, Department, Status and Grade-band filters, Previous / Next, remembered filters and a candidate-name search on the Candidate pipeline page. New `apiPipelineFind`. See §9.0.

**Release number visible in the app** (no schema change; v113; 24 Oct 2026)
- `BUILD_ID` is shown in the rail footer tooltip and on Admin → Tools (page and server), and a banner asks for a reload when the page was served from another release than the server it talks to.

**Daily log: the same entry appeared twice** (no schema change; 24 Oct 2026)
- Cause: a new entry was always inserted, with no check for an existing one for the same position and day; a second click, a slow reply, a stale list, a second tab or a lead and a recruiter typing the same row each created another copy, and the counts of both were added up (3 CVs showed as 6). The grid's Save did not remember the new entry's id.
- Fix: one entry per position and day (a second save updates the first, under the lock); the grid and the Log form remember the id after saving; Admin → Data checks lists duplicates ("Daily log entries logged twice…") and leads can remove the identical copies. E2E A6 now expects 15 data checks.
- Behaviour change: a second save for the same position and day replaces the numbers instead of adding another entry.

**Fast-track: confirming the hiring blocked for a card added at a later stage** (no schema change; 24 Oct 2026)
- Audit batch 5 (v105) refused "Confirm the hiring" unless the Department confirmed step had saved the department's decision date. A candidate added to a fast-track position at a later stage (the card was created from the candidate record at HR interview, with the department's written confirmation attached) never went through that step, so the hiring could not be confirmed. The gate now accepts either the saved decision, or a card that is already past the Department confirmed step with the department's written confirmation attached (the history notes that the date was not recorded). A card before that step, or without the paper, is still refused.
- RCA (5 whys): the user saw the refusal; because the new rule required `Dept_Confirm_On`; because the rule assumed every fast-track card passes the Confirmed step; because cards can also be created at a later stage from the candidate record (`ensureApp_`, `stageFromCandidate_`) and by a lead's move; because the rule was written from the audit finding and tested on synthetic cards only, without counting how many live cards would fail it before release. CAPA: corrected gate (above); a test for a later-stage card with the paper; before a new gate ships, run it against the live cards and list who would be blocked (see §12.5 step on gates).

**Screening: a rating on a question with no readable answer is kept** (no schema change; 17 Oct 2026)
- A number or yes / no question whose answer was missing or unreadable could be given a rating on screen, but the server dropped it when saving (it kept a manual rating only where an automatic one existed), so completing the screening failed with "Rate every … (1 left)". The rating the recruiter chooses is now kept in that case too (stored as the recruiter's rating). Found with the message that now names the question; the test reproduces the old failure and passes with the fix.

**Voice review: "Rate every … (1 left)" after every row was rated** (no schema change; 17 Oct 2026)
- The screening is scored on its own saved questions, while the voice review shows the questions the call used. When those differ (the questions were edited after the call, or the saved draft was made on another version), a rated row could be dropped and the save failed with "1 left". Saving from the voice review now compares the two: it restarts the screening on the current questions when they match the call's, and otherwise says that the questions changed (and to use Continue screening).
- The "Rate every eligibility and role-fit answer" message now names the questions still unrated.

**Reinstating a backout: expected joining date and BGV** (no schema change; 16 Oct 2026)
- The expected joining date is optional in the dialog: a new date replaces the one on the position and the card; with none given the date on record is kept, but only if it is still ahead (a past date is refused). The dialog shows the date on record.
- A candidate who now holds an offer on another position cannot be reinstated until that is settled.
- BGV: the cases cancelled by the backout stay cancelled and new cases are timed from the day the candidate was reinstated, instead of from the original offer date (which would have made them overdue at once).

**Reinstate a candidate who backed out** (no schema change; ADR-051; 16 Oct 2026)
- New `apiReinstatePreview` / `apiReinstateBackout` and a "Candidate will join after all" button on a replaced position's board (Head of HR, Admin). See §9.6.

**Audit batch 6: going back a stage, error handler, tests and the error appendix** (no schema change; 16 Oct 2026)
- Moving a card back (lead): going back before Joined clears the joining date on the position, the candidate and the card; going back before Offer clears Offer sent, offer date, expected joining date and the selected candidate on the position and the dates on the card, so no report keeps counting the hire or the offer.
- Anything that fails in the browser without being caught now shows a message (once per 5 seconds) instead of failing silently.
- E2E checks added for formula-safe text, calendar-valid dates, the fast-track Offer gate and the editor-only guard.
- §17 now lists the refusal messages of the voice, fast-track, exemptions, BGV, BGV governance, organogram, CV profile, grades, departments, JD Master and KPI code.

**Audit batch 5: security hardening** (no schema change; 16 Oct 2026)
- Every cell written through the app is checked: text that a spreadsheet would run as a formula (starts with = + @, a tab or carriage return, or a minus before a letter, bracket or $) is stored as plain text. The webhook receiver does the same.
- Attaching a candidate to a position needs the right to edit that position. A job post can be changed only from the position it belongs to.
- Position form: the BGV dates and remarks of an existing position can no longer be written through it (the BGV tracker keeps them).
- Fast-track: the hiring cannot be confirmed (Offer) before the department's decision has been recorded.
- Voice results: processing runs under the lock, and a result that arrives before our call record carries the provider's id is kept for an hour instead of being discarded as "No matching call".
- Profile links are kept only as http(s) addresses.
- Not changed (needs a business decision): any signed-in user can still edit any candidate record; the Onboarding role still sees the whole pipeline; unknown role text in the Users sheet still counts as Recruiter.

**Audit batch 4: scheduled jobs and schema safety** (no schema change; 16 Oct 2026)
- Each step of the nightly and 30-minute jobs runs on its own; failures are logged (Admin → Tools) and the Admins are e-mailed once a day per failing step. Admin → Tools also shows the last run of each job, missing triggers and an old backup.
- The nightly backup checks that the copy opens, has every sheet and the same number of positions.
- The 30-minute job processes voice results that arrived (before, only when someone opened a voice screen).
- Schema upgrade steps run on their own: one failing step is logged and retried after 10 minutes instead of stopping the app; the schema version is recorded only when every step succeeded.
- `apiSaveAppDetails` (unused, and able to bypass stage checks) was removed.

**Audit batch 3: integrity of backouts, dates, closures and screens** (no schema change; 16 Oct 2026)
- A backout runs under one lock, and a retry after an interruption finishes the replacement without writing the withdrawal twice.
- Dates: the offer letter date, acceptance date and joining date cannot be in the future; acceptance and joining cannot be before the offer date; a day that does not exist (30 Feb) is refused instead of rolling into March.
- The replacement MRF no longer inherits the earlier candidate's notice period, proof or extension.
- Close without hiring: candidates moved to another position take their scheduled interviews and candidate link with them (their interview is no longer cancelled), and a candidate saved against a replaced or removed position no longer gets a card there.
- The Joiners-at-risk list, the Overview alerts and card to-dos follow the position's recruiter, not the copy on the card.
- The KPI uses the notice grace of the TAT rule, as the TAT screens do. Positions closed without a hire (Not Needed, No Vacancy, On Hold) get no Achieved or Missed result.
- Lists and to-dos refresh when the data they use changes (documents, screenings, departments, rules, BGV, exemptions, pipeline moves).

**Audit batch 2: pipeline integrity** (no schema change; 16 Oct 2026)
- Stage history rows are written under the lock (`appendHistory_`), so two moves in one second cannot share a row or an ID. `withLock_` no longer takes the lock twice in one run.
- Saving a position computes its stored TAT from the whole record (hold days, exemptions, replacement start), not only the fields on the form.
- A card cannot be Rejected at Offer or Pre-joining (record a backout instead), and nothing but a lead's move back changes a card that has Joined.
- **Expected joining date** can be changed on an Offer or Pre-joining card (`apiSetEdoj`): updates the position and the card together and writes a history line. The date cannot be before the offer date.
- Only a lead can change a position's recruiter, also through a direct call.

**Audit batch 1: editor-only functions and attachments locked down** (no schema change; 16 Oct 2026)
- `setup`, `shareWithTeam`, `installTriggers`, `nightlyJob`, `refreshDashboardJob`, `weeklySummaryJob` and `e2eTest` are reachable from a browser; each now requires the database owner or an Admin when called by a signed-in user (`requireEditorOrAdmin_`); the editor and triggers are unaffected.
- Opening an attachment (`apiGetDoc`): joining papers, offer, appointment and department-confirmation files need the position's recruiter, a lead, or (fast-track) the Onboarding role; exemption proof needs the recruiter, a lead or `tat_exempt`; legacy BGV files on a position need the recruiter or a lead. Uploading a candidate's psychometric file needs the position's recruiter or a lead.

**Joiners at risk: expected joining date follows the position** (no schema change; 16 Oct 2026)
- The Overview alert and the pipeline alert read the card's own copy of the expected joining date before the position's, and editing the date on the position never reached the card, so a mistyped or stale date (for example 11 Jul instead of 7 Nov) kept showing Red "has passed". The position's date is now authoritative (the card copy is only a fallback), and changing it on the position also updates the Offer / Pre-joining card of that position.

**Fast-track: confirming the hiring when the department paper is missing** (no schema change)
- The "Confirm the hiring" step needs the department's written confirmation, but the file field was only on the earlier step and under Papers, lower on the card, so a recruiter who had uploaded other papers could not move the card and could not see why. The Offer form now shows the missing paper as its own required field at the top (uploaded first, then the move is made), with a clear message.
- A TA Lead or the Head of HR can instead record a reason for a candidate the department confirmed before the paper step existed (stored in the stage history). A recruiter cannot.

**Voice agent: suggested ratings for descriptive answers** (no schema change; ADR-050; agent version 6, `VOICE_RATINGS_FROM_`)
- Numbers and yes / no are rated by the scorer; descriptive answers (qualification, hands-on experience, a difficult problem) have no formula. From agent version 6 the CRM sends `question_criteria` (what each numbered question requires, a good answer, a worry, knock-out; practical questions left out) and the agent's post-call step returns `screening_ratings` (Q1: Meets / Partly / Does not meet / Unclear, with a short reason). The live bot's prompt does not use the criteria variable, so it cannot coach the candidate. The result window preselects the suggestion, marks it "suggested: check it" with the reason, and counts them; a recruiter still confirms every rating. If the post-call step does not return ratings, nothing is suggested and the recruiter rates as before (fallback if needed: an AI step in the CRM, which needs the owner's approval because it sends transcript text to an AI service).
- "The whole experience is relevant" now reads as the same number of years as the total.

**Voice result review: edit, rate, complete; one count; who can see it** (no schema change; ADR-050)
- The result window is now a working screen: what the candidate said can be edited, each answer rated (Meets / Partly / Does not meet; numbers and yes / no are rated automatically), then **Save to the screening draft** or **Confirm and complete the screening** (needs every eligibility and role-fit question rated; moves the candidate to Screened). `apiVoiceReviewSave` writes through `apiSaveScreening`; earlier draft answers are kept. A screening already completed is not overwritten.
- **Who:** new permission `voice_review` (Recruiter for own positions, TA Lead, Head of HR, Admin for all). It shows the result section on the card and allows rating and completing; **placing calls, settings and fetching results stay Admin only** (`voice_agent`). A webhook result for a position the signed-in user may not handle stays in the inbox until someone who may handles it. Role matrix updated.
- **One definition of "answered"** for the card, the call-plan desk and the result window (`voiceCombined_`): a question counts when some call gave a usable answer; an unclear yes / no (for example "देख सकते हैं") stays open and is asked again; an unreadable number counts as answered and is flagged for the recruiter to correct. The call length is shown in whole seconds.

**Call-plan desk layout fix** (no schema change; `App.html`, `Styles.html`)
- The wording boxes were one-line inputs a few characters wide and the Time cell broke its row. The wording is now a full-width box that grows to the whole question, the table has fixed column widths and a sticky header, and on a phone each question stacks (tick and wording, then order and time).

**Voice agent: call-plan desk** (no schema change; ADR-050)
- New desk before a call (`apiVoicePlanDraft`, `voicePlanDesk` in App.html): every confirmed question with a tick box, up / down order, editable spoken wording, time per question and a total with a warning above 12 questions or 8 minutes; presets All, Knock-outs and must-haves, Only unanswered, None. A follow-up (earlier result exists) starts with the unanswered ticked. "Check the plan" shows what the bot is sent and any problem.
- From agent version 5 (`VOICE_LISTONLY_FROM_`) the CRM sends exactly the ticked questions, numbered, through the questions variable; answers are matched by Q number. Older versions keep the earlier behaviour (standard questions in the agent, role questions limited by "Most role questions per call").
- Agent version 5: no fixed standard section, answers as Q lines, one polite offer to finish quickly when a candidate must leave, then respect a second refusal.

**Voice agent: follow-up call for the questions still missing** (no schema change; ADR-049)
- New "Ask the remaining questions" (and "Preview the follow-up") on a card whose last call has a result: the plan is every question with no usable answer from any call, in priority order (up to 10), sent through the questions variable with `call_mode = follow_up`; the agent skips its standard questions and asks only those. Answers from all calls are combined per question (latest wins); the draft screening keeps answers already in it (earlier calls or typed by the recruiter) and only fills the empty ones. The card shows "n of m questions still without an answer".
- Agent version 3 (frozen) holds the matching prompt: finish-the-list check before closing, a clear yes / no, the missing half of a two-part question, `call_mode`, and English digit answer lines. Tested with simulated chats in full and follow-up modes before it was frozen.

**Voice agent: no half-empty calls, readable answers, coverage** (no schema change; ADR-049)
- A real call is refused when the position has role-specific questions and no questions variable is set (Admin > Voice agent); the preview says so. The call row records which variable carried the questions; the result shows "NOT sent to the bot" when none did, and "Covered x of y" from the CRM's own count (the agent's disposition is only a hint).
- The agent's answers are also read when returned as one dictionary-style string, and Hindi digits and number words (साल, महीने, दिन, पंद्रह, बीस…) are turned into numbers; an unclear yes / no ("देख सकते हैं") stays unrated for the recruiter. Transcripts fetched from the provider use the English text first.

**Voice agent: question plan and review table** (no schema change; Voice_Calls.Plan_JSON added by `voiceSchema_`; ADR-049)
- Call plan: standard topics are not sent again; the position's other confirmed questions are sent as a numbered list in priority order up to "Most role questions per call" (Admin, default 6) through the questions variable. The required answer and knock-out flag are not sent (this also fixes the earlier text that included "needed"). The preview shows how each question is asked; the plan is saved on the call.
- Results: the agent's `screening_answers` lines are parsed (also the first version's lines), matched to questions, normalised (notice to days, experience to years, yes / no), scored with `sqScore_`, and shown in a review table with the agent's own summary and disposition as hints. Unreadable answers are left for the recruiter.

**Voice call results come back** (no schema bump; `voiceSchema_` adds columns and `Voice_Inbox`; ADR-048)
- The call response's `attempt_id` is stored; our call id is sent in the webhook metadata. New `docs/voice-webhook` (receiver project and set-up steps). `voiceIngest_` records outcome, duration, transcript and the agent's variables on the call; a variable named like a question id fills a draft screening. New `apiVoiceCallDetail`; the card shows outcome and length, "View the result" and "Fetch the result". **Fetch by attempt id** (`apiVoiceFetchResult`) recovers a call whose webhook never arrived from the provider's Analytics service: `GET /analytics/v1/{org}/{workspace}/{app}/attempts` (start/end datetime required, `filter_conditions` on `attempt_id`) gives the interaction id, then `/transcripts/{interaction_id}`; the attempt id is also read from an earlier call's saved response note.

**Daily log: the day's grid replaces the form** (no schema change)
- The Log activity form is replaced by a grid: Recruiter picker and Date (today) at the top, then one row per active position with CVs sourced, CVs reviewed, Feedback from dept and Remarks typed in the row. Today's existing entry is shown in the row; a row is saved with **Save**, or all changed rows with **Save all changes** (an existing entry is updated, a new one created). Pipeline counts for the day are shown under the position. Past entries are locked as before. For dates before 5 Oct the grid also shows the typed pipeline columns.
- The history below stays for date ranges; its Edit opens the entry for its own position.

**Daily log: recruiter picker inside Log activity** (no schema change)
- A Recruiter picker sits at the top of the Log activity form: "My positions" by default (a recruiter with none of their own starts on All recruiters), each colleague, Not assigned, or All recruiters (positions grouped by recruiter). The Position list follows it, with a count, and is pre-selected when there is only one.
- The history below follows the same picker (the separate Recruiter filter at the bottom is removed; From and To stay). After saving, the recruiter and position stay selected.
- **An entry counts for the position's recruiter** when a lead or colleague types it (`apiSaveFunnel`); `Created_By` still records who typed it.

**Fast-track hiring for W and T levels** (schema 40; new `FastTrack.gs`; ADR-047; §8.8)
- New route per position (by grade or set by hand), Hiring routes admin tab, Onboarding role, department written-confirmation gate, W document pack, to-do suppression. `SCHEMA_VERSION` 40. Tests: E2E A15; local 40-case harness.

**Organogram grade cover** (schema 37; Org.gs; ADR-046; §11.9)
- A seat filled at another grade of the same band, in the same department, is covered, not vacant and not excess. Key figures now show truly vacant, covered by another grade, true over-strength, and truly vacant with no MRF; the net vacant figure stays beside them. Covered seats use a neutral marker; only residuals use warning colours.
- New Grade mix tab (substitutions with direction, grade steps, note status and review date, CSV); department drawer lists the substitutions; Admin → Org structure → Grade notes.
- New sheet `Org_Grade_Notes`; new APIs `apiOrgSaveNote`, `apiOrgCloseNote` (`org_manage`). `SCHEMA_VERSION` 37.
- Tests: E2E O16–O22; local checks reproduce Report_4 (410 vacant, 95 over-strength, 207 covered, net 315).

**Organogram** (schema 36; new Org.gs; ADR-045; §11.9)
- New Reports → Organogram: approved against existing manpower by division, department and grade (M, W, T), division heads and HODs, open MRFs and vacant seats with no MRF. Tree, by-department table and grade matrix, CSV, department drawer with open positions.
- New Admin → Org structure (`org_manage`, Head of HR and Admin): import the manpower report (checked first, replaces the snapshot), edit divisions, departments and HODs, map the existing CRM departments to the new ones.
- New sheets `Org_Divisions`, `Org_Departments`, `Org_Dept_Map`, `Org_Manpower`, `Org_Import_Log`, seeded with 16 divisions, 59 departments and a 71-row mapping from the HR sheets (Report_4, HR HOD list). New permission `org_manage`. `SCHEMA_VERSION` 36.
- Tests: E2E group O1–O15; local checks reproduce the report totals (Approved 2,510, Existing 2,195, net vacant 315).

**Voice agent form fixes** (no schema change)
- The webhook box showed `https: <div class=` : a literal `//` inside the page script is mangled by Apps Script's page handling (the reason the CDN addresses are written `https:\/\/`). Written the same way. The two tick boxes were stretched to the full width of their column (`.field input{width:100%}`) and pushed their text to the right; check boxes inside a field are now their natural size. **Rule: never write `//` inside App.html script text; write `\/\/` or build it from `String.fromCharCode(47, 47)`.**

**Voice call section always visible to the Admin** (no schema change)
- The Voice screening call section on a pipeline card was hidden when the position had no confirmed screening questions, so the Admin could not tell why it was missing. It now shows on every active card for the Admin; without confirmed questions it says so and names the steps to finish (JD final, Questions final in JD Master) instead of the buttons.

**Voice agent page: "no sheet named Voice_Calls" fixed** (schema 39)
- The Admin → Voice agent page failed with *The database has no sheet named "Voice_Calls"*: the schema step that creates it did not run (the stored schema number was already at or above the code's, most likely because another build with the same number had been deployed to the same script). The voice functions now create the call-log sheet themselves when it is missing (as the CV profile sheet already did), and the schema number is raised to 39 so the step runs once everywhere. **Rule for new sheets:** create them from a `xxxSchema_()` called both from `ensureSchema_` and from the first read, so a skipped schema step cannot break a page; and when several builds are deployed to one script, give each a different schema number.

**Voice screening call, the call itself** (no schema change; §8.7)
- The outbound call is written to the provider's request example (agent id and version, connection, calling number, candidate first name and position as variables, optional opening line, entry state, questions variable and webhook), with the exact request shown in the preview. Gender, location and resume highlights are not sent. The known agent, connection and number are the defaults. Saving the settings now validates everything before writing anything (a bad value no longer leaves half the settings changed). `script.external_request` added to `appsscript.json`: **every user re-approves the app once**. Do Not Disturb check and results are still to be connected; with Do Not Disturb required, no call is placed yet.
- Tests: 53 server cases (the request URL, header and body, id parsing, refusal and network errors with the key scrubbed, optional settings, validation before writes), browser run of the settings and preview.

**Voice screening call, scaffold** (schema 38; new `VoiceScreen.gs`; ADR-045a; §8.7; Admin only)
- Admin → Voice agent settings, an Admin-only Preview / Place the call on pipeline cards, the Do Not Disturb rule, the brief, the call log, and draft screening answers from a result. The provider connection (Do Not Disturb check and the call itself) is not written yet, so no call can be placed.
- Tests: 39 server cases (permissions, settings, key never exposed, preview, every refusal, Do Not Disturb, logging, results, draft rules), browser run of the settings page and the preview, E2E V1.

**Daily log: saving CVs sourced / reviewed fixed** (no schema change; a regression of "Daily log shows the pipeline counts")
- Editing a Daily log entry from the switch-over date was refused with "HR 1st round, shared … counted from the candidate pipeline": the list now carries the pipeline counts, the Edit form filled its hidden pipeline fields with them, and the server refused them. Now the form never carries those fields (cleared when shown, cleared when the date moves past the switch-over, and sent as 0), and the server **drops** them for entries from the switch-over date instead of refusing (a stale page cannot be blocked either). Entries before the switch-over save as before. Tests: 6 more server cases (23), browser run of the edit form and a date change.

**Daily log shows the pipeline counts** (no schema change)
- From the switch-over date (`PIPELINE_CUTOVER`, 5 Oct) the Daily log list, My day entries and a position's activity history had blank HR R1, Shared, Shortlisted, Interviews and Selected columns, because those are counted from Pipeline moves and the list showed only typed entries. `apiListFunnel` now adds the pipeline counts per day, position and recruiter (credited to the position's recruiter, backward moves by a lead cancel as in the KPI), onto the typed entry of the same day or as a "Pipeline" row of its own; old typed values in those columns are ignored from that date, so nothing is counted twice; days before the switch-over are unchanged. Counts are buttons that list the candidates behind them. Tests: 17 server cases, browser run, E2E M1.

**Screening dialog redesign** (no schema or server change; scoring unchanged)
- Cause of the broken look: the CTC calculator's `.seg` class overrode the screening rating buttons (they became a 2×2 grid). The screening now has its own `.scr-seg`; its answer boxes share the app's input style.
- Compact row (question, knock-out / must pill, "Needed", answer and Meets / Partly / Gap side by side, 5 rows per screen instead of 3 on a 1366×768 laptop); fixed header and footer with the questions filling the rest; the result names the knock-outs not met (click to jump); counts of Met / Partly / Gap / Unrated; section chips with "to rate" counts; **Next unrated**; the reason for each automatic rating ("3, needed 4+ → Gap"), "Changed by you (auto: Gap) · Undo"; Complete screening is stopped with a clear message that jumps to the first unrated question; keyboard: arrows or 1 / 2 / 3 on a rating; radio-group semantics; full-screen on phones.
- Tests: browser run at 1366, 1500, 1920, 1024 and 390 px (before and after screenshots), keyboard, undo, jump, blocked and successful completion; found and fixed a lost first click caused by the header being rebuilt on blur.

**CV profile, fixes from the first real CV** (no schema change)
- A company name with "Pvt. Ltd." was read as a sentence, so the employer under the role line was lost; a degree with an institute and dates (even with no Education heading) was read as a job; "Bachelor/Batchelor/Master of Science / Commerce / Arts / Business" are now recognised as degrees (also for the Education field); generic tools and skill sentences ("basic MS Office") are no longer listed as certificates; when the CV states far more experience than the dated jobs add up to, the warning says earlier jobs may not have been read and names the first dated job. After a build, **Show the text that was read** lets the recruiter see what the parser saw. Tests: 58 parser cases.

**CV profile, phase A1** (schema 35; new `CvProfile.gs`; ADR-044; §8.6)
- Employment timeline, education, certifications, languages, links, achievements, skills matrix with evidence, industry exposure; checks for gaps, short stays, overlaps and stated-versus-counted experience; reading confidence; facts-only summary; review and correct; Excel-ready export. No AI service; no date of birth, gender, marital status, religion, nationality or photograph is read.
- Tests: 52 parser cases on seven CV layouts (one-line, three-line, labelled, sentence, year-only, no history, OCR duplicates), 20 server cases (build, review, replace, validation, sanitising, export), browser run (build, edit, save, export; 1500 px and 390 px), E2E L1–L4.

**BGV tracker, phase 4: governance** (schema 34; new `BgvGov.gs`; ADR-043; §11.8)
- Restricted Drive folders per recruiter (nightly and on demand), retention list and Admin "Purge now", file-view logging and the audit export; Governance tab on the tracker.
- Tests: 51 server cases (folders, access, moves, removal of a user, due rules, purge incl. a file that cannot be deleted, scrubbed change log, export), browser run of the tab (Admin and lead views, 1500 px and 390 px), E2E K18–K20.

**BGV tracker, phase 3: efficiency** (no schema change; §11.8)
- Vendor spreadsheet import (dry run, then apply), email templates with a company name and placeholders (Rules tab), Email… in the case, and a confirmation when a card is moved to Joined with the previous-employer BGV still open.
- Tests: 93 server cases (dates, statuses, check names, dry-run and apply import, template and rules save, join guard), browser run (paste, CSV and xlsx import, mapping, dry run, apply with skip, email dialog, Rules editors, 1500 px and 390 px), E2E K15–K17.

**BGV tracker, phase 2: monitoring** (no schema change; §11.8)
- To-dos (consent, chaser, report before joining, review) that open the case; Overview strip and tracker tile for results to decide and cases past a limit; Reports tab (recruiter scorecard, type, month, vendor scorecard, departments, discrepancies, CSV); weekly email line; data check (14); KPI scorecard reads the BGV cases with identical scoring and treats a waived case as not a miss.
- Tests: 66 server cases (to-dos, summary, reports, weekly, data check), KPI parity test (identical scoring from fields and from cases, waived, cancelled), browser run of the Overview links, decision filter, Reports and task opening; E2E K10–K14.

**BGV tracker, phase 1: foundation** (schema 33; new `Bgv.gs`; ADR-042; §11.8)
- BGV tracker page (My BGV / All cases / Vendors / Rules), case drawer (next step with consent, vendor and report rules, checks, outcome and the Head of HR's decision, documents, timeline), cases opened automatically at Offer and Joined and carried over from the position fields, status lines on the pipeline card, candidate and position, read-only BGV fields on the position form with the start dates mirrored.
- New permission `bgv_decide` (Head of HR, Admin); sheets BGV_Cases, BGV_Checks, BGV_Log, BGV_Vendors, BGV_Rules; attachments entity BGV.
- Tests: 49 server cases (scope, due dates, carry-over, permissions, status rules, decision flow, rules), browser run of the tracker, E2E K1–K9.

**CTC calculator: link to a candidate or position** (schema 32)
- Linked-to search in the calculator; CTC block on the pipeline card, candidate profile and position drawer (ctc_use only) with Calculate CTC and Attach; name and current/expected CTC filled from the candidate when clear; For column, search and CSV; remove link. `apiCtcFor`, `apiCtcLink`; E2E I12g–I12i; 57 server cases.

**CTC calculator, phase 4: access, preview and approval** (schema 31; ADR-041)
- Access tab (Admin): five permissions by role with reasons and history; no-codes and no-letters roles; Preview as a role; optional approval of letters (submit, approve and issue, return with a note, withdraw); letter footer shows who prepared and approved; re-run link kept when a re-run draft is edited.
- `Role_Access` sheet; `CTC_Calcs` gains Submitted_By/At, Decided_By/At, Decision_Note; setting CTC_APPROVAL; `effectivePerms_`, `ctcGrants_`; `apiCtcAccess`, `apiCtcAccessSave`, `apiCtcSubmit`, `apiCtcReview`. Tests: 43 server cases (roles, enforcement, approval flow, outdated rules), browser run of the Access tab, preview, submit, return and approve; E2E I12b–I12f.

**CTC calculator: hike on current pay**
- Candidate's current CTC / Gross / Net and ask (monthly or yearly); target by a hike % on CTC, Gross, Net or CTC and Net; hike comparison panel with like-for-like and every-combination hikes for the offer and the ask; use the ask as the target; saved with the calculation; E2E I12a.

**CTC calculator, phase 3: rules editor** (schema 30, with phase 2; §11.7)
- Rules tab (Admin): draft version copied from the rules in force; edit items, amounts, percentages, caps, conditions, slabs, choices, allowances (add/remove), letter and terms; live problems; save; test bench with item-level changes; put in force from today or a later date with reason and remark; scheduled versions shown and cancellable; automatic change summary stored with each version.
- `apiCtcDraftNew`, `apiCtcDraftSave`, `apiCtcDraftDiscard`, `apiCtcActivate`, `apiCtcRetire`; `ctcCheck_`, `ctcDiff_`. Tests: 16 server cases, browser run of the editor, E2E I13–I17.

**CTC calculator, phase 2: letters, saved calculations and re-runs** (schema 30: adds `CTC_Calcs` and Updated_By/At on `CTC_Rules`; §11.7)
- Save draft, Letter preview (English / Hindi / both), Issue (PDF kept in Drive "CTC letters", record locked), PDF and PNG downloads for issued letters, Saved calculations tab with search, CSV, re-run with before/now comparison, superseding, discard.
- `CTC_Calcs` sheet; `apiCtcSave`, `apiCtcIssue`, `apiCtcDiscard`, `apiCtcList`, `apiCtcGet`, `apiCtcVersion`; `letter` block in the rules (company, headings, signatory).
- Tests: 20 server cases (drafts, ownership, locking, PDF check, supersede, outdated rules, discard, roles), full browser flow including a real PDF and PNG, E2E I8–I12.

**CTC calculator, phase 1** (schema 29; new `Ctc.gs`; ADR-040; §11.7)
- **CTC calculator page** (Daily work; `ctc_use`, Admin only): target on Total CTC / Gross CTC / Gross / Net, optional Name, Grade and Designation, structure choices and allowances, live result with status, tiles, grouped monthly/yearly structure, reasons for nil items, negative Other-allowances warning, CSV, version history.
- **CTC_Rules** sheet seeded with V1 from the "CTC Calculator" sheet (reason "Initial setup"). `apiCtcRules`, `apiCtcCalc`. New permissions `ctc_use`, `ctc_rules`, `ctc_view_all` (Admin); Roles matrix updated.
- Tests: workbook sample on all four bases, 20,000 random structures against a cell-by-cell transcription of the sheet, solver against brute force, API access by role, browser checks at 1500 px and 390 px; E2E I1–I7.

**TAT exemptions approved by the Head of HR** (schema 28; new `Exemptions.gs`; ADR-039)
- **Request** (position drawer → TAT exemptions; the position's recruiter or a lead): extra days or a paused date range (ended, not overlapping another pause), reason, remark, proof (required when the reason says so; `apiUploadDoc` entity `TEX`). **Decide** (`tat_exempt`: Head of HR, Admin): approve (proof enforced), reject or revoke with a note, or grant directly. Withdraw while pending. All audited.
- **Effect**: approved days add to Final_TAT and approved pauses come off Days_Taken for the clocks the reason names (recruiter clock + KPI and/or position clock); a paused day already on hold counts once. Drawer readout shows e.g. "50 standard + 15 notice + 10 exemption = 75 d · 6 d paused"; positions list shows an "Exempt" badge.
- **Notice extension**: a notice above the grace needs "Notice period proof" attached when it is entered or changed; the Head of HR can verify it against the proof. **v151: it can no longer be rejected**; a notice beyond the grace is always exempt and never affects the TAT (a rejection recorded earlier is kept for the record and has no effect; it can be cleared). New data check "Notice beyond the grace without proof" (13 checks).
- **KPI**: Timely closure and M-level fulfilment now exclude on-hold and approved paused days and add approved recruiter exemptions; the drill-down shows them with reasons.
- **Lock**: a closed position's exemptions can be changed until 5 days after the end of its closing month; then only the admin.
- Admin → **TAT exemptions** tab; Overview to-do strip and weekly email show exemptions awaiting the Head of HR; Roles matrix updated. The Daily_Funnel `Exemption_Days` column is legacy (from the tracker) and unused.
- Tests: calculation cases (notice kept/rejected, per-clock days, pauses clipped and not double-counted with holds, month lock), approval API cases as recruiter / other recruiter / Head of HR / Admin, KPI cases, browser checks of the drawer section and Admin tab; E2E X1–X6.

**Reports → Dept delays: department bottlenecks measured** (no schema change; new `Departments.gs`)
- New page (all users; leads see every department, a recruiter their own positions), period last 30 / 90 / 180 days or custom, from records already kept:
  - **CV feedback time**: a card's time at "Shared with department" (Stage_History) until the department confirms or the card is rejected, put on hold or withdrawn; average, median, number over the 24 h policy (Appendix A step 3); CVs waiting now with the oldest.
  - **JD / screening-question validation**: each version's shared date to the department's reply (Position_Docs); average reply, versions awaiting now.
  - **Positions: time to final JD and questions**, split into recruiter time (before sharing, revising) and department time (awaiting reply), with rounds; "only delayed" filter (over 3 days or TAT lost).
  - **Days waiting on departments** per position (overlapping waits count once), **TAT lost** = time beyond the norms (24 h CV feedback, 1 day JD / questions reply), share of the period's TAT days; per department (worst first, with HOD and past-TAT count) and per recruiter ("recruiter time lost waiting").
  - **Waiting on departments now**: every CV and JD / question version awaiting a reply, and since when.
  - Click a department to filter its positions; click a position to open it; Download CSV on every table.
- Limits: sharing logged only as daily counts (not by moving cards) cannot be timed; migrated history rows are skipped as their share time is unknown.
- E2E: D19b checks the report's shape.
**More on one screen: wider pop-ups, drawers and pipeline board** (no schema change; `App.html`, `Styles.html`)
Measured in a browser harness at 1780×900 (1366×768 in brackets), before → after:
- Candidate card (Pipeline): 1000 px wide, 1.78 screens tall → up to 1680 px (97% of the screen), **1.12** screens (2.10 → 1.71). Three columns: next step and joining follow-ups | interviews and other actions | screening, documents, offer, onboarding and history. Short form fields sit two to a row.
- Position drawer (and every side drawer): 1000 → up to 1320 px wide; a long form's sections sit side by side in two columns and each section's fields flow into two or more columns: 3.77 → **2.22** screens (4.48 → 2.64).
- Pipeline board: stages with no candidates shrink to a narrow labelled strip, so the board fits the screen: 2,190 px of columns in 1,500 px (scrolled sideways) → fits at both sizes.
- Wide pop-ups (JD & questions, JD picker, close position, job posts) 1000 → 1280 px; screening 1040 → 1320 px; share with department 720 → 920 px; screening-questions view and editor, add-a-candidate search and panel-member form 520 → 860 px.
- Overview at 1366 px: the right column no longer pushes the page 118 px sideways (grid items could not shrink below their table width).

**Overview pipeline alerts: full details and honest risk** (no schema change)
- *Joiners at risk* no longer depends only on a risk picked at a check-in: it also lists joiners whose expected joining date has passed with no joining recorded (Red), whose offer is not accepted 7 days after the letter (`OFFER_ACCEPT_RISK_DAYS_`, Amber), and whose joining is recorded on the position while the card was not moved to Joined (Amber). Each item says why. The box states how many joiners have never been checked on (risk not known).
- `pipelineAlerts_` returns every item with its detail: candidate and mobile, position, MRF, grade, department, recruiter, stage and since when, offer / acceptance / expected joining dates, last check-in (date, mode, risk, response, note, by) and number of check-ins, next check-in, what is pending and for how many days; HOD for department feedback. Sorted longest pending first.
- Overview: box titles and "View all N" open a pop-up with the three lists as tabs, recruiter filter and search, an ageing summary (never checked in / no next check-in / overdue / due today; Red / Amber; waiting over 3 days), "Open card" to the candidate in the Pipeline, and Download CSV.
- *Waiting for department feedback* is unchanged in logic: it counts cards at "Shared with department" for over 24 hours, so it fills once recruiters move cards to that stage (sharing logged only as daily counts does not appear).
- Weekly email: at-risk rows show Red/Amber with the reason; the summary line adds joiners never checked on.

### 2026-09-29

**UI speed and stability** (no schema change)
- Screens no longer re-ask the server for the positions list on every menu click: the list in memory is shown at once and checked in the background (at most every 15 s, or on the next screen after any server action); if it changed, the list is swapped and the Positions screen redraws. After a save the next load still waits for the server as before. The list is prefetched 1.5 s after the first page, and simultaneous requests share one call.
- A position drawer opened from memory re-reads that position: untouched, it redraws with the newer values; once typed in, it warns so a colleague's change is not overwritten.
- Overview: to-do counts and pipeline alerts are requested together with the dashboard, and their space is reserved, so the page no longer jumps (layout shift 0.18 → 0 in the browser harness). Daily log reserves its tasks strip; the switch-over banner and a position's open tasks are drawn from the last answer on later visits.
- Pipeline: the board and its tasks are requested together and drawn once (about 1.9 s → 0.85 s at 700 ms per server call).
- Loading placeholders appear only when a page is not ready by the next frame, with no 250 ms blank before and no 400 ms minimum after; they fade out.
- Searches wait 150–200 ms after typing (Positions, Interview panel, JD Master, departments, Users, JD picker); JD Master shows the first 150 profiles with "Show all", and its filter chips no longer reload the library from the server.
- The side menu collapses without animating the page grid (which re-laid out the whole page every frame).
- Set `localStorage['bfcl.perf'] = '1'` in the browser console to log every server call and page time.
- Server: the to-do list is cached in chunks (`cacheBigPut_`), so a list over the 100 KB single-entry limit is cached instead of being rebuilt from about ten sheets on every call; chunks are now 30,000 characters so multi-byte text cannot overflow an entry.
- Server slow-step log: sheet reads and to-do rebuilds taking 400 ms or more are written to the execution log as `[perf] …` (Apps Script → Executions).

**v62 — deployed 29 Sep — Grades and designations separated** (schema 27, ADR-038)
- New `M_Designations` sheet (one row per designation per grade) and `MRF.Designation` column; `M_Grades` gains `Active`, and its `Designations` column becomes a read-only summary. New `Grades.gs`; the v54 functions `apiGradeDesignations` / `apiSaveGradeDesignations` are replaced by `apiGradeSetup` / `apiSaveGradeSetup`.
- Migration: old grade labels split on commas and slashes with short forms expanded ("Engr/SE, Officer/Sr Officer" → Engineer, Senior Engineer, Officer, Senior Officer); each position's designation filled only when its title names exactly one designation of its grade (longest match; ties and no match left blank).
- Admin → **Grades & designations** (lead): grades (band, active, add) and designations (add, rename with carry-over to positions, move while unused, deactivate, note), filter by grade.
- Position form: grade shows grade and band only; a Designation dropdown lists the grade's designations and refreshes when the grade changes; required on new positions. Positions list shows the designation under the grade.
- JD: the Grade cell reads "M6 – Officer" (the position's designation), no longer the grade's generic description; the JD Maker header shows the same. JD Master profile view no longer shows the grade description next to a profile's grade. M5 Junior Manager experience, screening-question drafts, pool suggestions and shift detection read the designation with the title.
- Tests: E2E B1 now passes a designation; new B1a–B1d (designation saved, required on new positions, must belong to the grade, grade setup lists). Source syntax checked; Apps Script E2E to be run before deploy.

**v61 — 23:45 — Create JD save hotfix** (no schema change)
- Fixed the Create JD save/download error caused by duplicate `jmWork` IDs after the wide responsibility editor release. The responsibility editor now uses its own container and the working-conditions textarea is read safely.
- Tests: source syntax and full local harness unchanged at 91/109 because existing v58 legacy defects remain.

**v60 — 23:19 — Wider Create JD workspace** (no schema change)
- The Create JD drawer now opens as a wide workspace on desktop so dense responsibility categories and editable statement rows have more horizontal room. Other drawers keep their earlier width.
- Tests: source syntax and full local harness unchanged at 91/109 because existing v58 legacy defects remain.

**v59 — 23:12 — Dynamic Create JD responsibility editing** (no schema change)
- Create JD now uses a local working copy for responsibilities: users can add categories, add/edit/reorder/remove responsibilities and immediately download or save the generated Word JD from that working copy without database calls on every edit.
- Reusable library saves are explicit and restricted to `jd_manage`; the batch save writes app-added responsibilities into `JDM_Statements`, adds new KRA categories into `JDM_KRA_Categories`, retires removed profile responsibilities, preserves audit history and reloads the refreshed JD Master draft.
- Tests: source syntax and full local harness unchanged at 91/109 because existing v58 legacy defects remain; focused batch-responsibility API smoke passed.

### 2026-09-28

**v58 — 12:04 — Daily review cache fix** (no schema change)
- Reported: Day’s status column blank (“—”) in the Daily review. Cause: past days are cached up to 6 hours and the cache key did not include the code version, so days cached by v55 code (no status data) were still served after v56. The key now includes DAYSNAP_CODE_ (bumped on releases that change the Daily review data), and a cached day without status data is ignored and rebuilt. Checked: on real data, every row of four past days has a status.
- Tests: snapfix 3/3; all server suites; E2E 96/96.

**v57 — 11:24 — Remove a position created in error** (no schema change)
- Close without hiring gains “Created in error: remove the position”. Approval_Status becomes “Created in Error” and the derived status **Removed** (positionStatus_). Date in Not_Needed_Date, reason and requested-by in Closure_Reason / Closure_Requested_By. Nothing is deleted.
- A removed position has no TAT result (TAT ends on the removal date), is out of Overview counts, KPIs, to-dos, data checks and the switch-over list, and is treated as never existing in Day’s Status; the Daily review lists the removal for its day. Saving it or any pipeline action is refused (requireNotReplaced_ and apiSavePosition).
- Recruiters can remove their own positions only if no candidate was ever added; otherwise a TA Lead or the Head of HR must (active candidates are then closed as usual). A lead can **Restore position** (reason required, audited): Approved and Open again.
- Positions page: new “Removed” chip; “All” leaves removed positions out. Removed positions are left out of the Pipeline “Other positions” list and the observation form.
- Tests: remove 17/17; browser 8/8; all server suites; E2E 96/96; click-through 48/48; Day’s Status browser 15/15; screening 20/20.

**v56 — 11:10 — Day’s Status and internal fill** (schema 26)
- **Day’s Status** (user decisions: the Positions statuses; automatic with recruiter override; Daily review shows all open positions; configurable in Admin). New column “Day’s status” in the by-position table of the Daily review and My day. The automatic status is the position’s status as it stood on that day (statusAsOf_: replaced, internal fill, joining, closure with its date, past holds from Hold_Log, offer, approval). A recruiter (own positions, today or yesterday) or a lead can override it with any active status and a required note; the override carries forward until the automatic status changes or it is cleared (“Back to automatic”). New sheets Day_Status (overrides) and M_Day_Status (list: the 7 automatic statuses, which cannot be switched off, plus custom ones with colour, order, active, description). Admin → Day’s Status tab (leads). Daily review lists every Open or Offered position of the recruiter, including those without activity, with an “Only positions with activity” toggle. Saving an override clears the cached past days.
- **Internal fill closure.** Close without hiring gains “Filled internally (transfer / IJP)”: employee (required), employee code, transferring from, decision date, effective date (up to 60 days ahead). Stored in new MRF columns Fill_Type, Internal_Employee, Internal_Emp_Code, Internal_From_Dept, Internal_Decided_On, Internal_Effective_Date; approval stays Approved and no joining date is written, so no BGV, joining or onboarding to-dos fire. Status Offered until the effective date, then Closed; TAT ends on the effective date; excluded from the M-level fulfilment KPI. The position shows the fill with a lead-only “Undo internal fill” (reason required); a filled position cannot be closed again. The Daily review lists it as “filled internally”.
- Db text guard now covers Day_Status and treats a column named Date as a date.
- Tests: dstat 35/35; browser 15/15; all server suites; E2E 96/96; click-through 48/48; screening 20/20; JD & questions flow 20/20.

**v55 — 10:31 — Post-joining BGV to-do** (no schema change)
- Question from the user: was a to-do raised for the current-employer BGV within 2 days of joining? It was not: only the KPI scorecard checked it after the fact, and the offer-stage BGV to-do stops once the position closes at joining. New rule bgv_join (see the to-do table): created on the joining date, critical 48 h after, context shows the deadline; the Daily review counts it as missed unless the BGV date entered is on time.
- Tests: bgvj 15/15 (scope Auto / Yes / No / below Manager, 30-day window, future joining, closes on entry, missed and late-typed, Task rules edit and switch-off); all server suites; E2E 96/96. On a copy of the live data, 2 tasks appear at go-live (both critical).

**v54 — 10:06 — Grade designations configurable** (schema 25)
- New Admin → **Grades** tab (TA Lead, Head of HR, Admin): edit the designations shown next to each grade in the position form, with a live preview; band and TAT days read-only (TAT days are set in TAT rules). Changes are audited and apply to everyone on their next refresh. Server: apiGradeDesignations, apiSaveGradeDesignations (required, ≤ 200 characters).
- Schema 25 sets M6 to “Engr/SE, Officer/Sr Officer” (Recruitment Policy Appendix F) only if it still reads “Engr/SE”; an edited value is never overwritten.
- Tests: grade suite 11/11; browser 8/8 (tab, preview, save, position-form labels, recruiter has no Admin page); all server suites; E2E 96/96; screening flow 20/20; click-through 48/48.

**v53 — 00:10 — Candidate screening, fitment and sharing with the department** (schema 24)
- Structured screening questions drafted from the final JD, editor, questions PDF for the HOD; screening dialog with automatic and recruiter ratings, live fit, completion moves to Screened; answered-sheet PDF; Share with department (download files, copy message, Open in Outlook, move to Shared, reason for Not eligible); screening history on the candidate profile; fit chip on pipeline cards (§5D).
- Tests: screening server 23/23; browser full flow 20/20 (drafting, editor, both PDFs, screening, sharing with both downloads and Outlook link, history, knock-out reason); E2E 96/96 (D4 now records a screening); click-through 48/48, JD & questions 20/20, JD Maker 15/15, readiness views 12/12; all server suites.
- Live: first load after deploy ran the schema upgrade (about a minute); J000130 board shows JD v1 final and questions not written yet.

### 2026-09-27

**v52 — 22:38 — JD and screening-question validation with the department** (schema 23)
- New **JD & questions** panel on the pipeline; versioned JDs and questions with share, department reply (validated / changes requested with comments), revision rounds and history; questions only from the final JD, with suggested starter questions; posting gated (Head of HR override with reason); posts record the versions used; to-dos share_jd, dept_reply, revise_doc, share_questions; confirmed dates now set only by validation; migration of existing positions (§5C).
- Word JD (Create JD, template and sample): the competency section no longer shows the sub-headings *Specific to this role (…)* and *Required of every employee*; each level is one list (role-specific first).
- Live check: J000130 migrated to *JD v1 final 26 Sep 2026*, questions *not written yet*, posting *after the JD and questions are final*, critical to-do *Write and share screening questions*.
- Tests: workflow rules 41/41 (including migration); browser workflow 20/20; E2E 95/95 (D2 rewritten to the new flow); click-through 48/48 (U7–U10 follow the new flow); JD Maker browser 15/15; readiness views 12/12; all server suites.

**v51 — 21:47 — View MRF, JD and screening questions from the pipeline**
- Readiness bar: **View MRF** (signed MRF form), **View JD** (file, or typed text), **View questions** (read-only, with *Edit questions* for editors); available on read-only boards too. MRF step now shows the approval date and whether the signed form is attached. Subtitles wrap instead of truncating.
- Browser-only change (no server or schema change). Tests: readiness views 12/12 (owner and read-only closed board, file and text JDs); click-through 48/48; JD Maker browser 15/15. Live: J000130 shows *Approved 26 Sep 2026 · no signed form* and *View JD*.

**v50 — 21:24 — Fix: JD library experience ranges shown as dates**
- Norms showed "Sat Jan 03 2026 … yrs" for W4 (and W3–W1), and wrong policy-applied ranges for M6–M3, because Google Sheets had converted ranges such as `1-3` and `8-15` into dates on import. Library writes now store such text as text; cells already converted are read back correctly (no re-import needed). Also fixes the JD Maker's grade-norm experience for W and T grades.
- Tests: new Sheets-coercion test 10/10 (reproduces the bug, then import, read repair, JD Maker and real dates); all suites; e2e 95/95. Live: the Overview's policy line (same data) shows M6 2–6 → 4–6, M5 5–10 → 8–10, M4 8–15 → 10–15, M3 12–20 → 15–20.

**v49 — 13:39 — JD Maker (phase 2 of the JD engine)** (schema 22)
- New **Create JD** on the pipeline readiness bar and **Create JD from JD Master** on the position form: ranked library profiles with reasons, composition from the profile, band standards and framework competencies at the position's grade, policy experience, job-family qualification, review flags; the recruiter can switch profile, untick duties, add trade/additional duties, preferred experience and working conditions (§5B).
- **Download Word** in the approved compact layout; **Save to JD folder and attach** records a version in the new `JDM_Drafts` sheet (protected from library re-imports).
- Tests: JD Maker 22/22; browser 15/15 (desktop and phone layout checked); e2e 95/95; all suites; click-through 48/48. Deployment checksum-verified after save and reload.
- **Live smoke test incomplete:** the Create JD button appears on live positions, but in the automated live check the panel did not open, and the browser automation then lost connection (see K-6).

**v48 — 11:48 — Policy supersedes experience; competencies confirmed against the framework**
- Experience required = profile figure raised to Policy Appendix F (M5 split: Asst / Dy Manager 8/14, Junior Manager 6/12); shown in the list ("raised from"), profile drawer (required vs stated, superseded) and Norms (policy-applied ranges); saving a lower figure is refused; talent-pool scoring uses the same rule.
- Framework check in each profile (competencies required at the grade, safety-critical count, skill-by-skill fit); competency-department confirmation requires framework requirements at the grade (single and bulk).
- Tests: JD Master 55/55; browser 7/7; e2e 95/95; all suites; click-through 48 × 2.


**v47 — 11:22 — JD Master (phase 1 of the JD engine)** (schema 21)
- New **Setup → JD Master** page: Overview (library version, contents, sign-off progress, policy conflicts, import history), Job profiles (filters, bulk grade/department confirmation, duplicates, below-policy experience), profile drawer (norms, band responsibilities, responsibilities by KRA category, skills, competencies at grade with level definitions, sign-off and editing), Departments (CRM → framework mapping), Norms.
- **Import of the BFCL Master JD Library workbook** by the Admin, read in the browser, staged, validated and versioned; re-import keeps app sign-offs and edits.
- New permission `jd_manage` (TA Lead, Head of HR, Admin); Roles & permissions matrix extended; 11 new `JDM_*` sheets.
- Fix: pages still loading could leak content into the next page after navigating away (router now uses a fresh container per page).
- Tests: JD Master 39/39 on the real workbook; browser 19/19; e2e 95/95; all feature suites; click-through 48 × 2.


**v46 — 00:18 — TAT rules and two TAT clocks** (schema 20)
- New **Admin → TAT rules** tab: per-level rules for W1–W5, M1–M7, T, T1–T4 (standard days, notice grace, at-risk %), effective-from dating, version history, upcoming changes. Edit: Head of HR, Admin; view: TA Lead.
- Change editor: effective date, apply mode (*from date — past unchanged* / *every position*), **Preview impact required before Save**, note; save creates `V<n>`, supersedes replaced rows, syncs M_Grades, audits, recalculates stored TAT immediately.
- **Two clocks:** Recruiter TAT (from assignment; stored; recruiter views and KPIs) and Position TAT (from MRF approval; leads' lists, Overview, weekly email). Position form shows both with start dates and rule versions; browser preview mirrors the server rules.
- New sheet **TAT_Rules**, seeded V1 (all dates) with **W1–W3 corrected from 50 to 20 days** (Policy 20.1); TAT_Rules added to cached tables; bootstrap sends rules.
- Fix: saving, closing/resuming and replacing positions now store only the defined TAT columns (no audit noise from calculated fields).
- Impact: 11 of 36 W1–W3 positions change result (10 Achieved → Missed, 1 On track → Overdue).
- Tests: TAT rules 23/23; e2e 95/95; all feature suites; browser 8/8; click-through 48 × 2.

### 2026-09-26

**v45 — 23:58 — Roles, permissions and user management** (schema 19)
- Four roles (Admin, Head of HR, TA Lead, Recruiter) with named permissions; legacy "Head" and variants recognised; every check re-mapped; weekly email to lead roles; messages reworded.
- **Admin → Users** (list, add, edit, deactivate/reactivate, no delete, access status, **Fix access**) with automatic sharing of the database and CV folder; guards (self-deactivation, own Admin role, last Admin, unique recruiter names, rename blocked when referenced, reassign open positions on deactivation); M_Recruiters synced; full audit; Users gains Added/Updated columns.
- **Admin → Roles & permissions** read-only matrix.
- Tests: roles 5/5, users 24/24, browser 9, click-through 48 × 2.

**v44 — 23:24 — Layout:** blue top bar removed (full height); rail head with brand "BFCL / RECRUITMENT" and the single collapse toggle; profile (initials, name, role, email) pinned at the rail foot; menu scrolls independently; grid fix for the main view.

**v43 — 22:41 — New side panel:** one navigation definition with SVG icons and groups (Daily work, Reports, Setup); collapsible 68 px icon rail with tooltips, remembered per browser; auto-collapsed under 1,100 px; phone bottom bar. Fixed the stale menu held in the page template.

**v42 — 21:40 — CV parser fixes for low-resolution images** (a real 727 px WhatsApp CV)
- Two-pass OCR (upscaled ≈2,600 px with grayscale/contrast + native size); scanned PDF pages rendered at high resolution ×1.6.
- Better name picking (`pickName_`), job title under the name fills the designation, experience value on the line after its label, "City New Delhi" without a colon, education discipline from the same line; message shows how many fields already had a value. 43/43 fields on 8 CVs.

**v41 — 21:26 — OCR:** free in-browser OCR (Tesseract.js) for image CVs and scanned PDFs; confirmed working in Google's page sandbox.

**v40 — 21:07 — CV parser contact fixes:** Word reader replaced (mammoth → JSZip) to include headers/footers, text boxes and links; PDF reader captures email/phone links behind icons and rebuilds lines by position; parser handles "name @ gmail . com", "[at]/[dot]", run-on addresses, spaced digits, landlines; names from "NAME | email | phone" header lines.

**v39 — 20:53 — Free CV parser (Step 3)** (schema 18): *Fill from a CV* and bulk *Upload CVs*; fields marked found/check; only empty fields filled; immediate duplicate check (active + archive); `CV_Parse_Log` and Admin → Tools → CV parser accuracy for the pilot.

**v38 — 20:34 — Talent pool (Step 2)** (schema 17): candidates without a position; pool profile fields (function, skills, experience, location, expected CTC, notice); pool filters on Candidates; **Find candidates for this position** with scored, explained suggestions (Appendix F experience bands).

**v37 — 20:23 — Candidate archive and scale (Step 1)** (schema 16): server-side paged candidate search; slim cached index; archive after 180 days of inactivity (never with an active/on-hold card) to Candidates_Archive and a Drive Archive folder; duplicate checks and "Include archived" still see them; restore (manual or automatic); daily archive job; Admin archive status / run now.

**v36 — 19:15 — Panel leave as date ranges:** unavailability *Full days* (From–To, ≤ 90 days) or *Part of a day*; scheduling checks every day in the range.

**v35 — 18:42 — Scorecard corrections:** cards removed as *linked in error* count for nothing; a lead's backward move cancels the forward moves it undid, even on earlier days.

**v34 — 17:58 — BGV rule fixes:** field relabelled "Previous employer BGV initiated on" (within 3 days of the offer, Policy 9.1.1); BGV KPI compliant if initiated ≤ offer + 3 days; Missed list judged by the recorded date; "not chased" only on chaseable tasks. (J00075 no longer shown as missed.)

**v33 — 17:35 — Pipeline reform Phase 2: scorecard from candidate moves.** From the switch-over date the Daily review/scorecard columns after "CVs reviewed" are derived from Stage_History with the named candidates behind each number; the Daily log form accepts only CVs sourced/reviewed after switch-over. Switch-over check confirmed *"Nothing to fix"* on the live database.

**v32 — 17:02 — Close without hiring and On hold:** *Close without hiring* action (outcome, date, reason, requested by, per-candidate reject/hold/move), interviews cancelled, "Inform candidates and panel" task, offer withdrawal by Head of HR/Admin recorded as company withdrawal (not a backout), **Resume position** with hold days excluded from TAT (Hold_Days, Hold_Log), backlog helper for remarks suggesting closure; status changes only through these actions after switch-over.

**v31 — 16:44 — Data-integrity fixes:** leftover J00039 test card (APP-00001) removed with history; **IDs never reused** (highest-ever tracking per table); **Correct a wrong link** ("Linked in error") tool for leads.

**v30 — 09:48 — Pipeline reform Phase 3: Switch-over check** — reconciliation screen for open/offered positions (orphan cards, unlinked offers, legacy backouts, joined-but-open, remarks suggesting closure) with fix actions, recruiter filter and progress; banner on Positions; data checks for the same issues; `PIPELINE_CUTOVER` setting (5 Oct 2026). *(Phase/version mapping from session notes.)*

**v29 — 00:12 — Pipeline reform Phase 1: Policy 9.5**
- Backout at Offer/Pre-joining closes the position as **Replaced** and raises replacement MRF `-R1/-R2…` with TAT from the original start; backups, interviews and links move; backout kept under the candidate's name; backout date validation.
- Offer/joining/backout stored per candidate card; **one live offer per position**; Replaced positions read-only; **position form lock** from the switch-over date (leads can correct).
- "Replaced" status excluded from open counts; new to-do rules *Replacement MRF: move the next candidate forward* and *Position filled: close the remaining candidates*; orphan cards ignored. Suite 95/95.

### 2026-09-25

**v28 — 22:55 — To-do automation and interview scheduling:** rule-based to-do engine (Tasks, Task_Actions), self-closing tasks, Critical/Due/Info, Teams/Outlook deep links and copyable messages, I've chased / Snooze / Done; task strips on My day, Daily log, position panel and Pipeline; Missed section in Daily review; interview scheduling (Interviews sheet) with panel conflict check, confirm/unavailable/cancel (auto unavailability entry + reschedule task); Admin → HOD contacts and Task rules.

**v27 — 21:44 — Loading skeletons** across app start, Positions, Pipeline, My day, Candidates and the position panel (Claude Design canvas).

**v26 — 21:26 — Version check ("ETag equivalent")** for Positions, Candidates, Daily log and Pipeline boards; in-memory client copies; 22 tests.

**v25 — 21:16 — Version check, first attempt — rolled back.** Screens failed for users because Google briefly served pages built against the previous version's function list. Lesson recorded in §12.5.

**v24 — 20:41 — Performance Phase 3:** pre-built Daily review for past days (yesterday pre-built every 30 min); small sheets read in one trip; team list in the 10-minute cache. Daily review (past day) 1.0–1.3 s.

**v23 — 20:26 — Performance Phases 1 and 2:** fast IST date formatting, tail reads of growing sheets, packed list-only payloads, single-row refresh after saves, batched reads. Start-up 1.3–1.8 s; Positions 1.5–2.5 s; Daily log 1.7–3 s.

**v22 — 19:52 — MRF approved on / Position assigned on** with defaults, validation, lock after first entry, reassignment restart; TAT counted from the assigned date (fallbacks approved → received); readout shows the basis.

**v21 — 19:33 — Daily log edit window:** own entries editable only on the day saved; leads can correct.

**v20 — 19:22 — UI:** side panel widened to 1,000 px (≤ 94 % of screen), activity boxes in one row, remarks column in lists, CV panel layout improvements. *(details partly inferred)*

### 2026-09-24

**v19 — 12:49 — Single JD folder** ("JD" inside the CV folder): attach from the folder to one or many positions; uploads saved there; existing JDs migrated.

**v18 — 11:46 — JD confirmed on / Screening questions confirmed on** dates with ordering rules.

**v17 — 10:25 — KPI scorecard fix:** a field name refused by `google.script.run` had broken the scorecard for real users; renamed, cache reset, all read functions scanned.

**v16 — 09:22 — Candidate pipeline:** 11 stages mapping the 12-step hiring process; readiness strip (JD, screening questions, job posts; IJP < 15 working days flagged); Applications, Stage_History, Job_Posts, Followups sheets; document gate A–H with approved exception; offer/joining effects on the position; pre-joining check-ins with risk; alerts on Overview and weekly email; candidate moves in Daily review; existing linked candidates placed at their stage.

### 2026-09-23

**v15 — 23:40 — Daily recruiter summary:** My day (everyone) and Daily review (Head/Admin); Daily_Summary (note + task list).

**v14 — 23:23 — Fix: Google comment-stripping bug** in the served page (app failed to load); page script freed of comment markers; served page verified identical to source. **v13 — 23:22** — first release of this fix *(inferred)*.

**v12 — 23:11 — Weekly email summary** (Mondays 09:00, off by default, test send; adds the email permission).

**v11 — 23:05 — Admin page:** Data checks, Change history, Tools (backups — nightly, 14 days kept; Back up now); visible to Head and Admin.

**v10 — 22:47 — Panel members master:** M_Panel_Members seeded with 68 names from the CV Tracker (aliases); Technical/Final panel multi-selects on positions pre-filled from the policy panel matrix; interviewer dropdowns; "+ Add panel member".

**v9 — 22:39 — Supporting attachments:** BGV reports on positions, psychometric report on candidates; in-app viewer.

**v8 — 22:33 — Compliance data capture (Stage 3):** BGV section on positions (required Auto/Yes/No, dates); psychometric (Mettl) fields on candidates; Observations log; monthly 20 % audit tool; all seven KPIs on the scorecard; `KPI_CAPTURE_FROM`.

**v7 — 22:24 — KPI scorecard (Stage 2):** financial-year grid, team/recruiter, drill-downs: timely closure, M-level fulfilment, offer backout rate; KPI_Targets sheet.

**v6 — 22:16 — Stage 1:** Overview snapshot with Refresh and 30-minute rebuild; CV upload with the candidate form; in-app CV viewer; CV column/filter; multi-select status filter.

**v2–v5 — 23 Sep** — early deployment iterations after the MVP; no release notes were recorded.

**v1 — 23 Sep — Phase 1 MVP ("v1 - Phase 1 MVP"):** database imported from the Excel tracker (348 MRF lines, 1,087 candidates, ≈4,230 daily-log rows, panel unavailability; import report and exceptions); positions with TAT calculation and status; daily funnel log; candidates; panel availability; Overview; Users-sheet access; CV folder; nightly TAT refresh. Deployed executing as the visiting user.

### Schema versions (recorded)
47 History: `Origin_Line_ID` on Interviews, Followups, Screenings, Voice_Calls; Candidate_CVs (§8.9) · 46 Org_Plan_Revisions, Org_Plan (organogram plan editor) · 45 BGV_Cases exclusion columns (ADR-069) · 44 BGV_Cases N/A, pending-with-employee and experience-letter columns · 43 TAT counts from the MRF approved date · 42 two more TAT exemption reasons · 41 Users.Official_Email · 40 fast-track hiring: MRF.Hiring_Route, Applications dept-confirmation and appointment columns · 39 Voice_Calls sheet repaired by the self-healing `voiceSchema_` · 38 Voice_Calls (voice screening scaffold) · 37 Org_Grade_Notes (organogram grade cover) · 36 Organogram: Org_Divisions, Org_Departments, Org_Dept_Map, Org_Manpower, Org_Import_Log · 33 BGV tracker · 32 CTC_Calcs Candidate_ID, Line_ID (CTC link) · 31 Role_Access, CTC_Calcs approval columns, setting CTC_APPROVAL (CTC access and approval, unreleased) · 30 CTC_Calcs, CTC_Rules Updated_By/At (CTC letters and rules editor) · 29 CTC_Rules (CTC calculator) · 16 archive (v37) · 17 talent pool (v38) · 18 CV parse log (v39) · 19 Users audit columns (v45) · 20 TAT_Rules (v46). Earlier steps are listed in §4.8.

## 15. Open items, known risks and roadmap

### 15.1 Before the 5 Oct 2026 switch-over
- **J00039:** enter candidate B (15 Sep offer), keeping the pre-ticked backout of Bharat Kumar Rao (4 Sep); do not click "Record joining".
- **J000115:** confirm whether linking Dr Rajiv Kumar was a mistake (use *Linked in error* if so).
- **J00056:** confirm the offer to Piyush Agarwal actually went out.
- **Six BGV tasks** (383, 426, J00039, J00045, J00056, J00063): enter BGV initiation dates.
- **J000135:** remove the wrongly added Ankit Ashtikar card.
- **Recruiter guide / training deck:** predates v18; must cover the pipeline, switch-over rules, close without hiring, panel leave, archive, pool, CV reader/OCR, roles and TAT rules.
- **Decide on the W1–W3 restatement** (keep, or restore past results via TAT rules; §7.4).

### 15.2 Setup and decisions waiting on the business
- Add the **TA Lead** user; confirm Jaspal shows as Head of HR; check Admin → Users access column and use Fix access where needed.
- Turn on the **weekly email** (currently Off).
- **KPI:** per-recruiter targets; **scoring bands for offer backout rate**; confirm `KPI_CAPTURE_FROM` (2026-10).
- **HOD contacts** and **panel member emails** (for pre-addressed messages and invites); confirm ambiguous panel names.
- Fill **MRF approved/assigned dates** on open positions.
- **CV parser pilot:** 30–50 real CVs, then review the accuracy report.

### 15.3 Data clean-up (Admin → Data checks, last count)
25 joinings on days other than Monday/Thursday; 20 missing/invalid mobiles; 23 duplicate groups; test records ("AGM - TA_TEST" position, test candidate) to remove through the app.

### 15.4 Planned features (roadmap)
- **Supabase migration (planned, not started).** Move the database from Google Sheets to Supabase Postgres in phases: schema and parity checker, outbox dual-write (sheets stay the source while Supabase is verified), resumable backfill, browser-direct reads with short-lived JWTs and row-level security for sub-200 ms lists, then cut over after a soak period of about two weeks. Drive keeps the files. The `service_role` key stays server-side only. Waiting on the business: project and region (nearest existing projects are Tokyo and Singapore; none in Mumbai), approval of browser-direct reads, soak length, approval to host candidate personal data there, data volumes, and the go-ahead to start Phase 0/1.
- **Voice agent, parked items:** see the end of the current-state block in §8.7.
- **Fast-track later phases:** see §8.8.
- **JD matching (A2)** and the missing jobs for one candidate (needs the CV text) are parked.
- **JD engine phases 3–5** (phase 2, the JD Maker, delivered in v49 except suggested screening questions and standard workman profiles by trade × level): (3) JD Check — upload/paste the department's JD, statement matching against the library, gap report (missing / conflict / weaker / duplicate / new / relevance), merged proposed JD; (4) HOD confirmation loop — pre-written Teams/Outlook message, per-item decisions, versioned confirmed JD, *JD confirmed on*, to-do rule; (5) learning loop — new confirmed items to a proposals queue with duplicate check and approval into the library. Open decisions: standard workman profiles (trade × level, per Appendix F) to seed the library; confirmation strictness (block pipeline or critical to-do; recommended: sourcing may start, with a critical to-do). Decided: BFCL Word JD template (compact, no employee acceptance box; M5+ acceptance to be tracked in the CRM).
- **Phase 4 — stage timings per band** (W/T same as M initially), wired into the to-do and Missed rules (Appendix A per band).
- **Positions month filter** (From/To + choice of date field).
- **JD acceptance tracking for M5 and above** (Policy 8.2: signed within 3 working days of joining).
- Later candidates from earlier reviews: error alerts to the Admin; duplicate-merge tool; faster "today" views (running tally); offer letter from template (F05); monthly management report (PDF/Excel); phone-layout testing; data-retention and delete-on-request (DPDP); working-day calendar if rules move to working days.

### 15.5 Known risks and issues
| ID | Risk / issue | Mitigation |
|---|---|---|
| R-1 | Users have edit rights to the database sheet (execute-as-user) and can bypass app rules | Protect key sheets; audit log; long-term: Workspace, run as owner, private database |
| R-2 | No automatic alert when server calls fail | Planned error log + Admin email |
| R-3 | No retention policy / deletion on request (DPDP Act) | To define with HR; archive is a first step |
| R-4 | Background triggers and the weekly email run under the Admin's account; if that account loses access or re-authorisation lapses, jobs stop | Keep the owner account active; re-approve permissions after scope changes |
| R-5 | Browsers signed into several Google accounts may fail to open the app | Use a single-account browser profile |
| R-6 | Google propagation window right after a release (v25) | Release procedure §12.5 step 7 |
| K-1 | A replacement MRF's `TAT_Start_From` is taken from the original's **recruiter-clock** start (assigned date); the Position clock reads `TAT_Start_From` first, so a replacement's Position TAT starts at the original's assigned date rather than its approval date (usually the same day; never resets) | Candidate fix: store a separate position-clock start for replacements |
| K-2 | Pipeline forward moves may skip stages (only backward moves are restricted); the design intent was one stage at a time | Decide whether to enforce |
| K-3 | Rows deleted directly in the sheet orphan related records (IDs are no longer reused, but links break) | Never delete in the sheet; use app actions |
| K-4 | Historical (migrated) candidates aren't linked to positions and don't appear on boards | By design; add current candidates to boards |
| K-5 | JD library sign-off completed on 27 Sep (grades 204/204, competency departments 204/204, CRM department map 85/85, 10 duplicate groups resolved). Follow-ups: JD-187 reporting line; differentiate JD-193/194 duties; HOD trims JD-147 | HR follow-ups |
| K-6 | v49 live check: clicking **Create JD** on a live position did not open the panel during the automated check. On 27 Sep (v50) the same automation could not click *any* control inside the live app (e.g. the Norms tab), so this is most likely an automation limitation, not an app fault; not yet confirmed by a manual click. All local browser tests pass. | Click Create JD manually on a live position; if it does not open, capture the error and fix; roll back to v48 in Manage deployments if needed |
| K-7 | Admin can save through the server (`canEditLine_`) but the pipeline hides edit buttons unless the user is a lead or the position's recruiter | Align client and server rules |

## 16. Glossary

| Term | Meaning |
|---|---|
| **MRF** | Manpower Requisition Form (Policy 4.1). In the app, each resource on an MRF is a **position / line** (`Line_ID`). |
| **TAT** | Turnaround time from the clock start to joining (Policy 20). See Recruiter TAT / Position TAT. |
| **Recruiter TAT** | Clock from the position assigned date (stored; recruiter views, KPIs). |
| **Position TAT** | Clock from MRF approval (leadership views, Overview, weekly email). |
| **Notice exemption / grace** | Notice-period days above the grace (default 30) added to the allowed TAT. |
| **Hold days** | Days a position spent On hold, excluded from TAT after it resumes. |
| **Level / grade / band** | W1–W5 (workmen), M1–M7 (managerial/staff), T, T1–T4 (trainees); Policy Appendix F. |
| **Manager & above** | Grades M1–M4 (or equivalent designation). |
| **Pipeline / card / application** | A candidate's journey on one position; one card per candidate per position. |
| **Live offer** | A card at Offer, Pre-joining, Joined or Onboarded. |
| **Backout** | Withdrawal at Offer/Pre-joining by the candidate → Policy 9.5 replacement MRF. |
| **Replacement MRF** | New linked position (`-R1`, `-R2`) raised after a backout, TAT from the original start. |
| **Replaced** | Status of a position closed by a backout and superseded by its replacement. |
| **Switch-over / cut-over** | `PIPELINE_CUTOVER` date (5 Oct 2026) from which offers, joinings, backouts and the scorecard come only from the pipeline. |
| **Switch-over check** | One-time reconciliation screen for open/offered positions. |
| **Linked in error** | Lead correction that removes a wrongly linked card without recording a backout. |
| **Close without hiring** | Action closing a position as Not Needed / No Vacancy / On Hold with reason and candidate handling. |
| **HOD** | Head of Department. |
| **BGV** | Background verification (Policy 9.1.1). |
| **Mettl / psychometric** | Psychometric test for Manager & above (Policy 8.7.1). |
| **IJP** | Internal Job Posting, at least 15 working days (Policy 7.4). |
| **Observation** | A recorded process-adherence lapse (MRF & assessment KPI). |
| **Talent pool** | Candidates with no active or on-hold card. |
| **Snapshot** | Pre-computed result (Overview, past Daily reviews) served instead of recalculating. |
| **Version stamp** | Per-table change marker used by the version check ("ETag equivalent"). |
| **Lead** | Anyone with the `lead` permission: TA Lead, Head of HR, Admin. |

## 17. Appendix: validation and error messages

Generated mechanically from the v46 source: every message the server can show a user, by area. `{…}` marks a value filled in at run time (a name, date, count or ID). These messages are the enforced business conditions; if behaviour changes, regenerate this appendix.


### Access (`Auth.gs`)

- ACCESS: Could not read your Google account. Sign in to Google, open the app link again and approve the permission prompt.
- ACCESS: {…} is not on the recruitment team list. Ask the admin to add you in Admin → Users.
- Only the CRM admin can do this.

### Positions, daily log, candidates, CVs, panel unavailability (`Api.gs`)

- Position {…} was not found.
- Unknown list.
- Position, grade, department and MRF receipt date are required.
- Add the date the position was marked No Vacancy.
- Add the date the position was marked {…}.
- Set Offer sent to Yes before entering the actual joining date.
- This position is assigned to {…}. Only they, a TA Lead or the Head of HR can edit it.
- This position was closed after a backout and replaced by another MRF. Work on the replacement.
- Use “Close without hiring” or “Resume position” to change this status, so the reason and the candidates are handled.
- {…} is recorded from the candidate pipeline now. Move the candidate in the Pipeline instead, or ask a TA Lead or the Head of HR to correct it.
- {…} is already set to {…}. Only a TA Lead, the Head of HR or the admin can change it.
- The MRF approved date cannot be in the future.
- The position assigned date cannot be in the future.
- The MRF approved date cannot be before the MRF received date.
- The position assigned date cannot be before the MRF approved date.
- Pick the position this activity is for.
- Pick the activity date.
- The activity date cannot be in the future.
- {…} must be a whole number, 0 or more.
- From {…}, HR 1st round, shared, shortlisted, interviews and selected are counted from the candidate pipeline. Enter only CVs sourced and CVs reviewed here.
- Enter at least one count or a remark.
- You can only edit entries you logged.
- This entry was saved on {…}. Entries can be changed only on the day they are saved. Ask a TA Lead or the Head of HR to correct it.
- Candidate {…} was not found.
- Candidate name is required.
- Mobile number must have 10 digits.
- That email address does not look right.
- CV folder is not set. Ask the admin to run setup().
- Save the candidate before uploading a CV.
- Upload the CV as PDF, Word, JPG or PNG.
- No CV has been uploaded for this candidate yet.
- The CV link on this record is not a Google Drive file link.
- You do not have access to this CV file. Ask the CRM admin to run shareWithTeam.
- This CV is larger than 15 MB. Open it from Drive instead.
- Panel member and date are required.
- The last day cannot be before the first day.
- One entry can cover at most 90 days. Add another entry for a longer absence.
- The end time must be after the start time.

### Pipeline (`Pipeline.gs`)

- That pipeline record was not found. Reload the page.
- Position {…} was not found.
- This position belongs to {…}. Only they, a TA Lead or the Head of HR can change its pipeline.
- Pick a position.
- Candidate {…} was not found.
- {…} is already in this position’s pipeline.
- Unknown stage.
- This candidate is {…}. Reactivate them first.
- {…} already holds the offer for this position. Only one live offer is allowed: record their backout first (it creates the replacement MRF), or ask a TA Lead or the Head of HR.
- Only a TA Lead, the Head of HR or the admin can move a candidate back to an earlier stage.
- Add the interview date and result.
- Sections {…} are not verified. Verify them or record the approved exception (Policy 9.3).
- Add the offer letter date.
- Add the date the candidate accepted the offer.
- Add the actual joining date.
- Record the induction date and the buddy assigned.
- Unknown status.
- Give a short reason.
- {…} already holds the offer for this position, so this candidate cannot be reactivated at the offer stage.
- Add the backout date.
- The backout date cannot be in the future.
- The backout date cannot be before this candidate’s offer date ({…}).
- This position was closed after a backout and replaced by {…}. Work on the replacement.
- Date, mode and risk are required.
- Risk must be Green, Amber or Red.
- The JD confirmed date cannot be in the future.
- The screening questions confirmed date cannot be in the future.
- The JD confirmed date cannot be before the MRF received date.
- Add the JD confirmed date first; screening questions are confirmed after the JD.
- The screening questions confirmed date cannot be before the JD confirmed date.
- Add the screening questions before recording the confirmation date.
- Channel and posting date are required.

### Close without hiring / resume (`Closure.gs`)

- This position is on hold. Resume it first. / This position is closed without a hire ({…}).
- Only open or offered positions can be closed without a hire.
- Pick the outcome.
- Add the date.
- The date cannot be in the future.
- The date cannot be before the MRF was received ({…}).
- Add the reason.
- A candidate has already joined on this position, so it cannot be closed without a hire.
- A candidate holds an offer on this position. Only the Head of HR or the admin can close it (the offer is then withdrawn by the company).
- Pick a different position to move the candidate to.
- You cannot add candidates to {…}.
- {…} is not open.
- Only positions on hold can be resumed.
- Check the resume date.
- The resume date cannot be in the future.
- The resume date cannot be before the hold started ({…}).

### Switch-over check (`Reconcile.gs`)

- Candidate {…} was not found.
- Pick the candidate or type their name.
- Mobile should be 10 digits.
- Add the {…}.
- Check the {…}.
- The {…} cannot be in the future.
- Only open or offered positions can be checked here.
- The acceptance date cannot be before the offer date.
- The earlier backout must be on or before this offer date ({…}).
- The candidate who backed out and the one holding the offer must be different people.
- {…} already holds the offer on {…}.
- Only reopened (open) positions can be converted.
- Add a short note on why this position is fine as it is.
- Only a TA Lead, the Head of HR or the admin can correct a wrong link.
- Add the reason for the correction.
- Position not found.

### To-dos, interviews, HOD contacts, task rules (`Tasks.gs`)

- This task is already closed. Refresh the list.
- This task belongs to {…}.
- This task closes on its own once the step is recorded.
- Add a reason for snoozing.
- This task closes on its own once the step is recorded in the app.
- Unknown action.
- Application not found.
- Pick the interview date.
- Pick the interview time.
- Pick the interview round.
- Pick Teams or in person.
- Pick at least one panel member.
- Panel unavailable: {…}.
- The interview time is in the past.
- Interview not found.
- Pick who is unavailable.
- Add the reason.
- Only a TA Lead, the Head of HR or the admin can change these.
- Only a TA Lead, the Head of HR or the admin can change HOD contacts.
- Check the email for {…}.
- Only a TA Lead, the Head of HR or the admin can change task rules.
- Check the hours for {…}.
- Critical hours for {…} must be at least the due hours.

### Observations, audit sample, attachments, panel members (`Compliance.gs`)

- Only a TA Lead, the Head of HR or the admin can log observations.
- Date and observation type are required.
- Pick the recruiter this observation is against, or link a position.
- Only a TA Lead, the Head of HR or the admin can create the audit sample.
- Pick a month.
- A sample for {…} already exists.
- No positions or candidates were added or changed in {…}.
- Only a TA Lead, the Head of HR or the admin can record audit results.
- Result must be Correct or Error.
- Say which field was wrong.
- Unknown attachment type.
- Save the record before attaching a file.
- The documents folder is not set. Ask the admin to run setup().
- Only {…} or a TA Lead or the Head of HR can attach files to this position.
- Only {…} or a TA Lead or the Head of HR can attach files for this position.
- Attach the file as PDF, Word, JPG or PNG.
- No file is attached here yet.
- You do not have access to this file. Ask the CRM admin to run shareWithTeam.
- This file is larger than 15 MB. Open it from Drive instead.
- Panel member name is required.
- {…} is already in the panel list as {…}.
- Only a TA Lead, the Head of HR or the admin can edit panel members.

### Admin (`Admin.gs`)

- Only a TA Lead, the Head of HR or the admin can open this page.
- Only a TA Lead, the Head of HR or the admin can see the change history.
- Only a TA Lead, the Head of HR or the admin can run data checks.
- Only a TA Lead, the Head of HR or the admin can see this.

### Daily review / day notes (`DayReview.gs`)

- Pick a date.
- You cannot write a summary for a future date.
- You can update today and yesterday only. Ask a TA Lead or the Head of HR to change older days.

### Archive (`Archive.gs`)

- Only the admin can run the archive.
- Candidate {…} is not in the archive.

### Talent pool (`Pool.gs`)

- Position not found.

### JD library (`Jd.gs`)

- The documents folder is not set. Ask the admin to run setup().
- That JD file was not found. Refresh the list.
- Pick a file from the JD folder.

### Users (`Users.gs`)

- Only the Head of HR or the admin can see the team list.
- Only the admin can add or change users.
- Enter a valid email address (the Google account they sign in with).
- Enter the person’s name.
- Pick a role.
- {…} is already on the team list{…}
- {…} is not on the team list.
- You cannot deactivate yourself.
- You cannot remove your own Admin role. Ask another admin.
- This is the last active Admin. Make someone else Admin first.
- The recruiter name “{…} ” is already used by {…}. Recruiter names must be unique.
- The recruiter name “{…} ” is on {…} positions and candidates, and in the daily log and KPI history. Renaming it would split that history, so keep the name.
- Pick a different recruiter to take over the positions.
- Only the admin can change access.

### TAT rules (`TatRules.gs`)

- Only a TA Lead, the Head of HR or the admin can see the TAT rules.
- Change at least one level.
- Unknown level {…}.
- {…} : standard TAT must be a whole number of days from 1 to 365.
- {…} : notice grace must be 0 to 180 days.
- {…} : "at risk" must be between 50% and 99%.
- Pick the date the new rules take effect.
- Only the Head of HR or the admin can change TAT rules.

### CTC calculator (`Ctc.gs`)

- You do not have access to the CTC calculator.
- Only the admin can change the CTC rules.
- No CTC rules are in force yet. Ask the admin to activate a version.
- Enter a monthly target amount between ₹1 and ₹41,94,303.
- The structure did not settle, so it cannot be saved. Check the Basic choice.
- You can re-run only your own calculations.
- Only the person who made this draft can change it. / Only the person who made this draft can discard it.
- Calculation {…} is {…} and cannot be changed. Re-run it to make a new one.
- Only the person who made this calculation can issue it. / Calculation {…} is already {…}. / Calculation {…} was issued meanwhile.
- The CTC rules changed to {…} after this was saved. Re-run it on the new rules first.
- The letter PDF did not arrive. Try again. / The letter file is not a PDF.
- Version {…} is already being drafted by {…}. Continue that one or discard it first.
- The rules did not arrive. Try again. / The rules are too long to store in one cell. Remove unused options or shorten texts.
- Version {…} is {…} and can no longer be edited.
- The rules can take effect from today or a later date, not the past. / Choose the reason for the change.
- Write a remark of at least 10 characters: what changed and why. / … why the version is cancelled.
- The draft has problems: {…} / The draft is the same as {…}. Change something or discard it.
- Only a version that has not taken effect yet can be cancelled. To change rules in force, make a new version.
- (save) {item}: enter a number from 0 to 1,00,00,000. / {…}: enter the text. / {…}: keep it under {n} characters. / "{choice}": option code {…} is used twice.
- You can work out and save calculations, but you do not have access to make letters. / Only someone who approves CTC letters can do this.
- Letters need approval before they are issued. Submit it for approval. / Letters do not need approval at the moment. You can issue it yourself. / You can approve letters, so you can issue this one yourself.
- Only the person who made this calculation can submit it. / … can withdraw it. / Calculation {…} is {…} and cannot be submitted. / Calculation {…} is not waiting for approval.
- Write a note for the person who made it: what to change. / Choose Approve or Return. / Calculation {…} was changed meanwhile. Reload and try again.
- Write a reason of at least 10 characters: why access is being changed. / "{…}" cannot be given to a role here. / {role}: to use the other options the role also needs access to the calculator. / Nothing changed.
- Candidate {…} was not found. / Position {…} was not found. / Say which candidate or position.
- Only the person who made this calculation can link it. / A discarded calculation cannot be linked.
- Only a draft can be discarded. / Calculation {…} was not found. / You can open only your own calculations. / Rules version {…} was not found.
- (page) Other allowances comes out negative ({…}): the chosen allowances add up to more than this gross allows. Lower the allowances or raise the target.

### Data layer (`Db.gs`)

- The database has no sheet named "{…} ". Check the DB file.
- Invalid date "{…} ". Use the date picker.
- Someone else is saving right now. Try again in a few seconds.
- {…} was not found. It may have been deleted.

### Setup (editor only) (`Setup.gs`)

- Paste the database sheet ID into Config.gs first.
- Database is missing sheets: {…}
- Run setup() first so the CV folder exists.

### Import (editor only) (`Import.gs`)

- A database was already imported (Script Properties → DB_ID). Delete that property first to import again.

### Added in v105: the files written after v46 (generated from the source)

Messages that begin a sentence and then name a record or a value are shown with the fixed part only. A message is raised only when the action is refused; nothing is changed when it appears.

### Voice screening call (`VoiceScreen.gs`)

- You can see a voice result only for your own positions (a TA Lead or the Head of HR sees all).
- Only the CRM admin can use the voice agent while it is being tested.
- The calling number must be 8 to 15 digits, with an optional leading +.
- The agent version must be a whole number from 1 to 9999.
- The opening line is limited to 300 characters.
- The entry state name is limited to 80 characters.
- The questions variable name may use letters, digits and _ only, and must not start with a digit.
- The webhook address must start with https:// .
- The API key does not look right. Paste it exactly as the provider shows it.
- The most role-specific questions per call must be a whole number from 1 to 10.
- Tick at least one question to ask.
- This position has no final screening questions yet. Confirm them in JD & questions first.
- This candidate is
- The candidate has no valid 10-digit mobile number on file.
- The final screening questions are empty.
- The question desk needs agent version
- There is no earlier call with a result for this candidate, so there is nothing to follow up. Place a normal call first.
- Every question already has an answer from the earlier call or calls. There is nothing left to ask.
- The call was not placed:
- This number is on the Do Not Disturb list. No call was placed.
- The call could not be placed:
- The Do Not Disturb check is not connected yet.
- The API key is not set.
- Could not reach the voice provider (
- The provider refused the call (HTTP
- This call already has its result.
- The provider refused the request (HTTP
- This call has no provider attempt id, so its result cannot be fetched.
- The provider has no record of that call for the days searched. Check the agent id in the settings, and that the call is not older than the provider keeps its records.
- The screening was already completed. Reopen it from the pipeline card (Continue screening) to change it.

### Fast-track route (`FastTrack.gs`)

- Record the department’s decision: Suitable, Not suitable or Hold.
- Add the name of the person in the department who confirmed.
- Add the date of the department’s confirmation.
- The confirmation date cannot be in the future.
- Record the department’s decision first (the Department confirmed step): the hiring cannot be confirmed before the department has said the candidate is suitable.
- Attach the department’s written confirmation first (the field above “Confirm the hiring”). The hiring is confirmed only on that paper; a TA Lead or the Head of HR can record a reason instead for a candidate confirmed before this step existed.
- The date the hiring was confirmed cannot be in the future.
- The appointment letter date cannot be in the future.
- Joining documents not verified:
- Only the Head of HR or the admin can change which levels use the fast-track route.

### TAT exemptions (`Exemptions.gs`)

- This position closed and its KPI month is locked (changes were allowed until
- Only the Head of HR or the admin can decide TAT exemptions.
- Pick a reason from the list.
- Write a remark explaining the exemption.
- Enter the extra days as a whole number (1 or more).
- Enter the pause from and to dates.
- The pause cannot end before it starts.
- A pause can be requested once it has ended (the to date cannot be in the future).
- The pause is before the TAT started (
- These dates overlap exemption
- The position of this exemption was not found.
- This request is already
- Give a reason for rejecting.
- The reason "
- Choose Approve or Reject.
- Only a pending request can be withdrawn.
- Only an approved exemption can be revoked.
- Give a reason for revoking.
- Choose Verify or Reject.
- Give a reason for rejecting the notice extension.
- Attach the notice proof before verifying.
- Only a TA Lead, the Head of HR or the admin can see the exemption register.
- A reason cannot be blank.
- Max days for "
- A reason cannot be renamed (past exemptions refer to it). Deactivate it and add a new one.

### BGV tracker (`Bgv.gs`)

- This case is
- Choose a vendor from the list.
- Unknown outcome.
- Only a TA Lead or the Head of HR can waive a BGV case.
- Only a TA Lead or the Head of HR can reopen a closed case.
- Record the candidate’s consent date first. Nothing is checked without consent.
- Choose the vendor (or "Direct" if BFCL verifies without one).
- Add at least one check before starting.
- This case has no start date yet.
- The report date cannot be before the start date.
- Record the outcome first.
- This result needs the Head of HR’s decision before the case can be closed.
- Give the reason for cancelling.
- Unknown kind of entry.
- Write the note.
- Choose one of the checks:
- Unknown check status.
- Describe what was found.
- That check was not found.
- Only the Head of HR or the admin can decide on a BGV discrepancy.
- A decision is recorded once the report is in (status Report received or Under review).
- Only a discrepancy or an unverified result needs a decision. Record the outcome first.
- Choose one of the decisions.
- Write the reason for the decision (at least 10 characters).
- Only a TA Lead, the Head of HR or the admin can change the BGV vendors.
- Enter the vendor’s name.
- Standard turnaround must be 1 to 60 days.
- Enter a valid email address.
- A vendor named
- Company name for the emails: 2 to 60 characters.
- Pick the date the new rules take effect.
- The rules can take effect from today or a later date, not the past.
- Choose the reason for the change.
- Write a remark of at least 10 characters: what changed and why.
- Nothing changed.
- Only a TA Lead, the Head of HR or the admin can see the BGV reports.
- The start of the period is after its end.
- The file has no rows to import.
- Import up to 120 rows at a time (this file has
- No case number or vendor reference on this row.
- The reference matches
- No case has this number or vendor reference.
- This case belongs to
- This case has not been started yet. Start it first (consent and vendor).
- BGV open: The previous-employer background verification (

### BGV governance (`BgvGov.gs`)

- The restricted BGV folder is not ready for
- Only a TA Lead, the Head of HR or the admin can open BGV governance.
- Select the cases to purge.
- Purge up to 40 cases at a time.
- Give the reason or approval reference (at least 10 characters).
- Not past retention (or already purged):
- Only the Head of HR or the admin can export the BGV audit trail.
- Choose valid dates.
- The start date is after its end.
- Export up to one year at a time.

### Organogram (`Org.gs`)

- Only the Head of HR or the admin can import the manpower report.
- The file has more than
- Only the Head of HR or the admin can change the organisation structure.
- Keep the head name for
- Keep the HOD name for
- Check the email for
- Pick a division for
- Only the Head of HR or the admin can add grade notes.
- Pick a department from the organogram.
- Grades must be from the list (M1 to M7, T, W1 to W5).
- The approved grade and the grade it is filled at are the same.
- A grade can only cover for another grade in the same band (
- Seats must be a whole number, 1 or more.
- Keep the reason under 300 characters.
- Write a reason for filling a
- Enter who approved the higher grade.
- Pick a review date for the higher grade.
- Only the Head of HR or the admin can close grade notes.
- Only the Head of HR or the admin can change the department mapping.

### CV profile (`CvProfile.gs`)

- This profile is too large to store. Remove some of the long text.
- This profile was reviewed by
- No text could be read from this CV, so no profile was built.

### Grades and designations (`Grades.gs`)

- Pick the designation for this
- Only a TA Lead, the Head of HR or the admin can see grade settings.
- Only a TA Lead, the Head of HR or the admin can change grades and designations.
- Keep the band for
- A grade code is a letter followed by up to four letters or digits, for example M8.
- Enter the standard TAT days for
- A designation cannot be blank
- Pick a grade for "

### Departments report (`Departments.gs`)

- The start date is after the end date.

### JD Master (`JdMaster.gs`)

- Only the admin can import the JD library.
- This file is not the BFCL Master JD Library: the sheet
- This import was replaced or has expired. Start again.
- Another admin started a different import. Start again.
- Only a TA Lead, the Head of HR or the admin can change the JD library.
- Unknown confirmation.
- Nothing to confirm.
- The designation cannot be empty.
- Pick a BFCL grade.
- Pick a department from the Skill Competency Framework.
- Minimum experience must be a number of years from 0 to 40.
- The Recruitment Policy (Appendix F) sets at least
- Status must be Active, Variant or Retired.
- Say which job profile this is a variant of.
- Pick the competency department before confirming it.
- The Skill Competency Framework has no
- That item was not found. Reload the job profile.
- Keep it under 600 characters.
- Unknown status.
- This job profile already has that
- Pick the skill type.
- Pick the KRA category.
- Write the responsibility category.
- Keep category names under 120 characters.
- Write the responsibility.
- Keep responsibilities under 600 characters.
- This job profile already has that responsibility (
- Responsibility
- The JD library has not been imported yet (JD Master).
- Set the position’s grade before creating its JD.
- Library profile
