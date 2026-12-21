# New layout test app (branch `claude/ui-v2-test-app`)

A separate copy of the app with the position-first layout. It runs in its own Apps Script project on a COPY of the database sheet. The live app, the live sheet and `main` are not touched; this branch is never merged to main (a merge to main deploys the live app).

## How it stays separate
- The new screens (`IndexV2.html`, `AppV2.html`, `StylesV2.html`) are served only when the Script Property `UI_VARIANT` is `v2` (`testCopy_()` in `Config.gs`). The live project has no such property, so it shows the classic app.
- In the test project nothing is e-mailed and no voice call is placed (`testCopy_()` guards in Admin.gs, Ctc.gs, VoiceScreen.gs).
- The test project is deployed by `.github/workflows/deploy-test.yml` (manual, branch only, refuses main and refuses the live Script ID).
- `?ui=v1` on the test URL shows the classic screens against the copy; "Open classic view" links in the new rail use it for sections not built yet.

## One-time set-up (Ankit)
1. In Google Drive make a copy of "BFCL Recruitment CRM - Database" (File > Make a copy). Keep it private. Never point the test app at the original.
2. In the other Google account: script.google.com > New project. Note its Script ID.
3. Project Settings > Script Properties: `DB_ID` = the copy's file id, `UI_VARIANT` = `v2`.
4. Deploy > New deployment > Web app (Execute as: User accessing the web app; same access as the live app). Note the Deployment ID and open the URL once to authorise.
5. GitHub > Settings > Environments > new `test-ui`: secret `CLASPRC_JSON` (clasp login with that account), variables `TEST_SCRIPT_ID`, `TEST_DEPLOYMENT_ID`.
6. Actions > "Deploy TEST app" > Run workflow on branch `claude/ui-v2-test-app`.

(Alternative without GitHub secrets: on a computer, `clasp login` with the test account, put the Script ID in a local `.clasp.json`, `git checkout claude/ui-v2-test-app`, `clasp push -f`.)

## Status
- Step 1 (this commit): shell and rail, Positions list, Position page (Candidates with stage bar, board and list, Readiness, Details, Hiring team, Funnel, Activity), candidate side card.
- Step 2: candidate profile page (tabs Overview, Screening, Interviews, Documents, Offer and joining, BGV, Files, Timeline) with an action panel (move stage, schedule interview, follow-up, hold, reject with a fixed reason list, reactivate). Actions call the same server functions as the classic screens, so all rules and errors are the server's; stages that need more detail (screening answers, department decision, document verification) point to the classic view.
- Step 3: Home (tiles and My day to-dos), Candidates (search), Interviews (upcoming and recent), Joining (offer, pre-joining, recent joiners), BGV tracker (tiles and case list), Reports and Setup (landing pages that open the classic screens). Two read-only server lists were added in `V2Api.gs` (`apiV2Interviews`, `apiV2Joining`).
- Not yet: BGV case work and the reports/setup screens in the new layout; the small additions (tags and notes, scorecards, bulk reject/hold, offer/no-show/source reports).
