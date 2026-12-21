/* ---------------- Phase 3: backups, change history, data checks ---------------- */

/** Copies the database into a private Backups folder; keeps BACKUP_KEEP_DAYS days (default 14). */
function backupDb_() {
  const file = DriveApp.getFileById(DB_SPREADSHEET_ID);
  const parents = file.getParents();
  const base = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  const it = base.getFoldersByName('BFCL Recruitment CRM - Backups');
  const folder = it.hasNext() ? it.next() : base.createFolder('BFCL Recruitment CRM - Backups');
  const name = 'DB backup ' + fmt_(new Date(), TZ, 'yyyy-MM-dd HH:mm');
  const copy = file.makeCopy(name, folder);
  // Prove the copy opens and has every sheet and the same number of positions before it counts as a backup.
  const src = ss_(), chk = SpreadsheetApp.openById(copy.getId());
  if (chk.getSheets().length !== src.getSheets().length) throw new Error('The backup copy has ' + chk.getSheets().length + ' sheets, the database has ' + src.getSheets().length + '.');
  const mrfS = src.getSheetByName(T.MRF.name), mrfC = chk.getSheetByName(T.MRF.name);
  if (!mrfC || mrfC.getLastRow() !== mrfS.getLastRow()) throw new Error('The backup copy has a different number of positions from the database.');
  const keep = Number(settings_().BACKUP_KEEP_DAYS) || 14;
  const cutoff = Date.now() - keep * 86400000;
  const files = folder.getFiles();
  let removed = 0, kept = 0;
  while (files.hasNext()) {
    const f = files.next();
    if (!/^DB backup /.test(f.getName())) continue;
    if (f.getDateCreated().getTime() < cutoff) { f.setTrashed(true); removed++; } else kept++;
  }
  PropertiesService.getScriptProperties().setProperty('LAST_BACKUP', name);
  PropertiesService.getScriptProperties().setProperty('LAST_BACKUP_AT', new Date().toISOString());
  return { name: name, kept: kept, removed: removed, folder: folder.getUrl() };
}

function apiBackupNow() {
  requireAdmin_(currentUser_());
  return backupDb_();
}

function apiAdminInfo() {
  const u = currentUser_();
  if (!isLead_(u)) throw new Error('Only a TA Lead, the Head of HR or the admin can open this page.');
  const props = PropertiesService.getScriptProperties();
  let errors = []; try { errors = JSON.parse(props.getProperty('JOB_LOG') || '[]'); } catch (e) { errors = []; }
  const bk = props.getProperty('LAST_BACKUP_AT') || '';
  const triggers = ScriptApp.getProjectTriggers().map(function (t) { return String(t.getHandlerFunction()); });
  return { lastBackup: props.getProperty('LAST_BACKUP') || '',
    backupStale: !bk || Date.now() - new Date(bk).getTime() > 36 * 3600000,
    jobs: { nightly: props.getProperty('JOB_OK_nightly') || '', refresh: props.getProperty('JOB_OK_refresh') || '' },
    triggers: { nightly: triggers.indexOf('nightlyJob') >= 0, refresh: triggers.indexOf('refreshDashboardJob') >= 0, weekly: triggers.indexOf('weeklySummaryJob') >= 0 },
    errors: errors.slice(0, 10), perf: perfSummary_() };
}

/* ---------------- Speed and health check (Admin) ---------------- */

function schemaState_() {
  const props = PropertiesService.getScriptProperties();
  let err = {}, done = []; try { err = JSON.parse(props.getProperty('SCHEMA_ERR') || '{}'); } catch (e) { err = {}; }
  try { done = JSON.parse(props.getProperty('SCHEMA_DONE_' + SCHEMA_VERSION) || '[]'); } catch (e) { done = []; }
  const retry = Number(props.getProperty('SCHEMA_RETRY_AT') || 0);
  return { version: props.getProperty('SCHEMA_V') || '', target: SCHEMA_VERSION, complete: Number(props.getProperty('SCHEMA_V')) >= Number(SCHEMA_VERSION), failures: Number(props.getProperty('SCHEMA_FAILS') || 0),
    nextTry: retry > Date.now() ? new Date(retry).toISOString() : '', steps: done.length, errors: Object.keys(err).map(function (k) { return { step: k, message: String(err[k]) }; }),
    lastMs: Number(props.getProperty('SCHEMA_LAST_MS') || 0) };
}

/** Times, on the server, the calls behind the slow pages, plus the schema state and whether the shared lock is free. Read-only. Admin only. */
function apiSpeedCheck() {
  requireAdmin_(currentUser_());
  const rows = [];
  const time = function (what, fn) {
    const t0 = Date.now(); let note = '';
    try { note = fn() || ''; } catch (e) { note = 'ERROR: ' + String(e && e.message || e).slice(0, 160); }
    rows.push({ what: what, ms: Date.now() - t0, note: String(note) });
  };
  [T.MRF, T.APP, T.HIST, T.FU, T.SCR, T.PDOC, T.POST, T.INT, T.CAND, T.TACT, T.TASK].forEach(function (d) {
    time('Read the sheet ' + d.name + ' (from the sheet, no cache)', function () { _tables = {}; const t = readTable_(d.name, true); return t.rows.length + ' rows, ' + t.headers.length + ' columns'; });
  });
  _tables = {};
  time('Positions list (apiListPositions)', function () { return apiListPositions().length + ' positions'; });
  _tables = {};
  const first = readTable_(T.MRF.name).rows.filter(function (l) { return ['Open', 'Offered'].indexOf(positionStatus_(l)) >= 0; })[0];
  if (first) time('Pipeline board of ' + String(first.MRF_No || first.Line_ID) + ' (apiPipeline)', function () { _tables = {}; return apiPipeline(first.Line_ID).apps.length + ' cards'; });
  _tables = {};
  time('Candidate index: built from the sheet (no cache)', function () { const r = readTable_(T.CAND.name, true).rows.map(candIndexEntry_); return r.length + ' entries, ' + JSON.stringify(r).length + ' characters'; });
  _tables = {};
  time('Candidate index: read from the cache', function () { const i = candIndexCached_(); return i ? i.length + ' entries' : 'not in the cache yet (the next search builds it)'; });
  _tables = {};
  /* The calls behind the screens people wait for most, timed alone so a release can be compared with the one before. */
  _tables = {};
  time('Candidates, first page of the search (apiSearchCandidates)', function () { const r = apiSearchCandidates({ q: '', page: 0, size: 50, archived: 'no' }); return r.total + ' candidates, ' + r.rows.length + ' returned'; });
  time('Candidates, search for a name (apiSearchCandidates)', function () { const r = apiSearchCandidates({ q: 'a', page: 0, size: 50, archived: 'no' }); return r.total + ' matches'; });
  _tables = {};
  time('Overview figures (apiDashboard, from its snapshot when current)', function () { const d = apiDashboard(); return 'built ' + String(d.builtAt || ''); });
  time('Overview to-do counts (apiTaskSummary)', function () { const x = apiTaskSummary(); return x.due + ' due'; });
  time('Overview alerts (apiPipelineAlerts)', function () { const x = apiPipelineAlerts(); return (x.hod || []).length + ' waiting, ' + (x.risk || []).length + ' at risk, ' + (x.due || []).length + ' follow-ups'; });
  time('KPI scorecard (apiKpi)', function () { const k = apiKpi(null, false); return JSON.stringify(k).length + ' characters in the result'; });
  time('Version check with nothing changed (apiFetch, the {same:true} path)', function () {
    const a = apiFetch('apiListPositions', [], ''); const b = apiFetch('apiListPositions', [], a.v);
    return b.same ? 'unchanged answer in ' + b.ms + ' ms' : 'ERROR: the second call returned data';
  });
  _tables = {};
  time('To-do list, first call (allTasks_)', function () { return allTasks_().length + ' to-dos'; });
  time('To-do list, second call (should come from the cache)', function () { return allTasks_().length + ' to-dos'; });
  let free = false; try { const lk = LockService.getScriptLock(); free = lk.tryLock(0); if (free) lk.releaseLock(); } catch (e) { }
  return { at: new Date().toISOString(), build: BUILD_ID, rows: rows, schema: schemaState_(), lockFree: free };
}

/** Runs the schema upgrade again now (only the steps that have not succeeded) and returns its state. Admin only. */
function apiSchemaRetry() {
  requireAdmin_(currentUser_());
  PropertiesService.getScriptProperties().deleteProperty('SCHEMA_RETRY_AT');
  const t0 = Date.now(); ensureSchema_();
  const s = schemaState_(); s.tookMs = Date.now() - t0; return s;
}

/* ---------------- Scheduled-job health ---------------- */

/** Records a failed step of a scheduled job (last 20 kept) and e-mails the Admins once per job step per day. Never throws. */
function jobLog_(job, step, err) {
  try {
    const props = PropertiesService.getScriptProperties();
    let log = []; try { log = JSON.parse(props.getProperty('JOB_LOG') || '[]'); } catch (e) { log = []; }
    const msg = String(err && err.message || err).slice(0, 300);
    log.unshift({ at: new Date().toISOString(), job: job, step: step, msg: msg });
    props.setProperty('JOB_LOG', JSON.stringify(log.slice(0, 20)));
    const day = ymd_(new Date()), key = 'JOB_MAIL_' + job + '_' + step;
    if (props.getProperty(key) === day) return;
    props.setProperty(key, day);
    const to = readTable_('Users').rows.filter(function (r) { return normRole_(r.Role) === ROLES.ADMIN && String(r.Active || 'Yes') !== 'No' && mailTo_(r); }).map(mailTo_).filter(function (e, i, all) { return all.indexOf(e) === i; });
    if (to.length && !testCopy_()) MailApp.sendEmail(to.join(','), 'BFCL Recruitment CRM: ' + job + ' job step failed (' + step + ')',
      'The ' + job + ' job step "' + step + '" failed at ' + fmt_(new Date(), TZ, 'd MMM yyyy HH:mm') + ' IST.\n\n' + msg + '\n\nOpen Admin \u2192 Tools to see the recent failures. This e-mail is sent once a day per failing step.');
  } catch (e) { console.error('jobLog_: ' + e); }
}
/** Runs one step of a scheduled job so a failure in it does not stop the rest, and is recorded. */
function runStep_(job, step, fn) {
  const t0 = Date.now();
  try { return fn(); } catch (e) { console.error(job + ' / ' + step + ': ' + e); jobLog_(job, step, e); return undefined; }
  finally { const ms = Date.now() - t0; jobTime_(job, step, ms); if (ms >= 5000) perfLog_('job', { job: job, step: step, ms: ms }); }
}
function jobDone_(job) { try { PropertiesService.getScriptProperties().setProperty('JOB_OK_' + job, new Date().toISOString()); } catch (e) { } }

/** Change history from Audit_Log, newest first (max 300 rows). */
function apiAuditLog(f) {
  const u = currentUser_();
  if (!isLead_(u)) throw new Error('Only a TA Lead, the Head of HR or the admin can see the change history.');
  f = f || {};
  const q = String(f.q || '').toLowerCase().trim();
  const rows = readTableFrom_('Audit_Log', 'Timestamp', f.from || '').rows;
  const out = [];
  for (let i = rows.length - 1; i >= 0 && out.length < 300; i--) {
    const r = rows[i];
    const d = ymd_(r.Timestamp);
    if (f.from && d < f.from) continue;
    if (f.to && d > f.to) continue;
    if (f.sheet && String(r.Sheet) !== f.sheet) continue;
    if (q && [r.User, r.Record_ID, r.Field, r.Old_Value, r.New_Value].join(' ').toLowerCase().indexOf(q) < 0) continue;
    out.push({ ts: r.Timestamp instanceof Date ? fmt_(r.Timestamp, TZ, 'd MMM yyyy, HH:mm') : String(r.Timestamp),
      user: String(r.User), sheet: String(r.Sheet), id: String(r.Record_ID), action: String(r.Action), field: String(r.Field),
      oldV: String(r.Old_Value), newV: String(r.New_Value) });
  }
  return out;
}

/** Likely data-entry errors, grouped by check. */
function apiDataChecks() {
  const u = currentUser_();
  if (!isLead_(u)) throw new Error('Only a TA Lead, the Head of HR or the admin can run data checks.');
  return dataChecks_();
}

function dataChecks_() {
  const checks = [];
  const add = function (key, title, why, entity) { const c = { key: key, title: title, why: why, entity: entity, items: [] }; checks.push(c); return c; };
  const c1 = add('mrf_missing', 'Positions missing key details', 'MRF number, receipt date, grade, department or recruiter is blank.', 'MRF');
  const c2 = add('offer_no_date', 'Offer sent but no offer date', 'Needed for the BGV-before-offer check and backout rate.', 'MRF');
  const c3 = add('doj_order', 'Joining date before offer, MRF or assigned date', 'The dates are in the wrong order; one of them is probably mistyped.', 'MRF');
  const c4 = add('doj_day', 'Joined on a day other than Monday or Thursday', 'Policy 2.3 allows joining on Mondays and Thursdays unless Head HR approves.', 'MRF');
  const c5 = add('mobile', 'Candidates with a missing or invalid mobile number', 'Mobile should be 10 digits.', 'CAND');
  const c6 = add('dup', 'Candidates sharing a mobile number or email', 'Probably the same person entered twice.', 'CAND');
  const c7 = add('selected_unlinked', 'Selected candidates not linked to a position', 'Link them so the position shows who filled it. Only records entered through the app are checked.', 'CAND');
  const c8 = add('notice_edoj', 'Expected joining later than offer + notice', 'The expected joining date is more than 14 days after the offer date plus the notice period: the notice or the date is probably wrong.', 'MRF');
  const c9 = add('daily_dup', 'Daily log entries logged twice for one position and day', 'Their counts are added up, so the day is counted twice. Identical copies can be removed with the button; entries with different numbers need a person to decide.', 'FUNNEL');
  const c17 = add('rl_blank', 'Positions without a reporting level', 'Open, offered and on-hold positions with no reporting level. Set it on the position, or in bulk under Admin, Reporting levels.', 'MRF');
  const c14 = add('handover_history', 'Handover without a recorded recruiter change', 'The assigned date is later than the carried original start, but the change log has no recruiter change for the vacancy, so the earlier holder cannot be judged for their stretch (v183). Check the position history or correct the assigned date.', 'MRF');
  const stretchPlan = kpiStretchPlan_(readTable_(T.MRF.name).rows);
  const c10 = add('kpi_gap', 'Joined positions the KPI cannot count', 'A joining date is entered but the position is not marked Offer sent (it stays Open), or it has no start date, so it cannot be timed for Timely closure. Use KPI scorecard \u2192 month \u2192 \u201cWhere are all the positions\u201d to see them.', 'MRF');
  const c13 = add('dates_disagree', 'Position dates do not agree', 'The TAT start is before the MRF received date, the approved / assigned dates are out of order, or a No vacancy / Not needed date sits on a position with another status. The KPI reports use these dates: correct the position.', 'MRF');
  const c12 = add('closed_nodate', 'Not needed / No vacancy without a closing date', 'The date the position was marked Not needed or No vacancy is blank, so the KPI cannot count the months it was worked on. Add the date on the position.', 'MRF');
  const c15 = add('cand_numdate', 'Notice or salary stored as a date', 'The notice period, expected CTC or current CTC cell holds a date (Sheets turned the number into one). The app reads the number back, so screens and searches are right; an Admin can press the button to write the plain value into the cell and keep Sheets from changing it again.', 'CAND');
  const c11 = add('exp_cell', 'Experience stored as a date or an impossible number', 'The experience cell holds a date, a millisecond number, a negative number or more than 70 years. The app reads the years shown, but correct the cell so the candidate form and imports show it.', 'CAND');
  try {
    const lm = {}; readTable_(T.MRF.name).rows.forEach(function (l) { lm[l.Line_ID] = l; });
    funnelDuplicates_().forEach(function (g) { g.extra.forEach(function (e) { const l = lm[e.Line_ID] || {}; c9.items.push({ id: e.Entry_ID, label: String(l.MRF_No || e.Line_ID) + ' \u00b7 ' + String(l.Position || '') + ' (' + String(e.Recruiter || '') + ') \u00b7 ' + ymd_(e.Entry_Date), detail: (funnelSame_(g.keep, e) ? 'Identical to ' : 'Different numbers from ') + g.keep.Entry_ID }); }); });
  } catch (e) { }
  const weekday = function (ymd) { const p = ymd.split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay(); };
  readTable_(T.MRF.name).rows.forEach(function (l) {
    if (positionStatus_(l) === 'Removed') return;
    const label = String(l.MRF_No) + ' \u00b7 ' + l.Position + ' (' + l.Recruiter + ')';
    const miss = ['MRF_No', 'Receipt_Date', 'Grade', 'Dept', 'Recruiter'].filter(function (k) { return !l[k]; });
    if (miss.length) c1.items.push({ id: l.Line_ID, label: label, detail: 'Missing: ' + miss.join(', ').replace(/_/g, ' ') });
    if (!rlName_(l.Reporting_Level) && ORG_OPEN_.indexOf(positionStatus_(l)) >= 0) c17.items.push({ id: l.Line_ID, label: label, detail: 'No reporting level' });
    const offer = ymd_(l.Offer_Date), doj = ymd_(l.Actual_DOJ), rec = ymd_(l.Receipt_Date);
    if (String(l.Offer_Sent).toUpperCase() === 'YES' && !offer) c2.items.push({ id: l.Line_ID, label: label, detail: 'Offer sent = Yes' });
    const asg = ymd_(l.Assigned_On);
    if (doj && positionStatus_(l) === 'Open') c10.items.push({ id: l.Line_ID, label: label, detail: 'Joining date ' + doj + ' but Offer sent is not Yes' });
    else if (doj && !tatStart_(l)) c10.items.push({ id: l.Line_ID, label: label, detail: 'Joined ' + doj + ' but no start date' });
    if (doj && ((offer && doj < offer) || (rec && doj < rec) || (asg && doj < asg))) c3.items.push({ id: l.Line_ID, label: label, detail: 'MRF ' + rec + (asg ? ' \u00b7 assigned ' + asg : '') + ' \u00b7 offer ' + (offer || '\u2014') + ' \u00b7 joined ' + doj });
    { const stx = positionStatus_(l); if ((stx === 'Not Needed' || stx === 'No Vacancy') && !kpiClosedOn_(l, stx) && !ymd_(l.Actual_DOJ)) c12.items.push({ id: l.Line_ID, label: label, detail: stx + ' but no ' + (stx === 'Not Needed' ? 'Not needed' : 'No vacancy') + ' date' }); }
    { const probs = [], stx2 = positionStatus_(l), apx = ymd_(l.Approved_On), asx = ymd_(l.Assigned_On), tsx = tatStart_(l), cx = ymd_(l.TAT_Start_From);
      if (rec && tsx && tsx < rec && !cx) probs.push('TAT start ' + tsx + ' is before the MRF received date ' + rec);
      if (rec && cx && cx < rec && !String(l.Parent_Line_ID || '').trim()) probs.push('carried start ' + cx + ' on a position that is not a replacement');
      if (String(l.Parent_Line_ID || '').trim() && !asx) probs.push('a replacement with no assigned date, so a handover cannot restart the recruiter clock');
      if (cx && asx && asx < cx && String(l.Parent_Line_ID || '').trim()) probs.push('assigned ' + asx + ' is before the carried original start ' + cx);
      if (apx && asx && asx < apx) probs.push('assigned ' + asx + ' is before approved ' + apx);
      if (rec && apx && apx < rec) probs.push('approved ' + apx + ' is before received ' + rec);
      if (ymd_(l.No_Vacancy_Date) && stx2 !== 'No Vacancy') probs.push('a No vacancy date on a ' + stx2 + ' position');
      if (ymd_(l.Not_Needed_Date) && ['Not Needed', 'On Hold', 'Removed'].indexOf(stx2) < 0) probs.push('a Not needed / hold date on a ' + stx2 + ' position');
      if (probs.length) c13.items.push({ id: l.Line_ID, label: label, detail: probs.join('; ') });
      const ho = kpiHandover_(l); if (ho.handOn && !kpiHandoverOff_() && !stretchPlan.chainOf[String(l.Line_ID)]) c14.items.push({ id: l.Line_ID, label: label, detail: 'Handed over on ' + ho.handOn + ' but no recruiter change is recorded: the earlier holder is not judged' }); }
    const nd = Number(l.Notice_Period_Days) || 0, edoj = ymd_(l.EDOJ);
    if (positionStatus_(l) === 'Offered' && offer && nd > 0 && edoj) {
      const lim = addDays_(offer, nd), late = daysBetween_(lim, edoj);
      if (late > 14) c8.items.push({ id: l.Line_ID, label: label, detail: 'Offer ' + offer + ' + ' + nd + ' days notice = ' + lim + ', but expected joining is ' + edoj + ' (' + late + ' days later): check the notice period or the date' });
    }
    if (doj) { const w = weekday(doj); if (w !== 1 && w !== 4) c4.items.push({ id: l.Line_ID, label: label, detail: 'Joined ' + doj + ' (' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][w] + ')' }); }
  });
  const seen = {};
  readTable_(T.CAND.name).rows.forEach(function (c) {
    const label = c.Name + ' \u00b7 ' + (c.Position || '');
    const mob = String(c.Mobile || '').replace(/\D/g, '');
    if (mob.length !== 10) c5.items.push({ id: c.Candidate_ID, label: label, detail: c.Mobile ? 'Mobile: ' + c.Mobile : 'No mobile' });
    [mob.length === 10 ? 'm' + mob : '', c.Email ? 'e' + String(c.Email).toLowerCase() : ''].forEach(function (k) {
      if (!k) return;
      if (seen[k] && seen[k] !== c.Candidate_ID) c6.items.push({ id: c.Candidate_ID, label: label, detail: 'Same ' + (k[0] === 'm' ? 'mobile' : 'email') + ' as ' + seen[k] });
      else seen[k] = c.Candidate_ID;
    });
    if (c._dated) c15.items.push({ id: c.Candidate_ID, label: label, detail: c._dated.map(function (d) { return d.col.replace(/_/g, ' ') + ' stored as ' + d.was + '; the app reads ' + c[d.col]; }).join('; ') });
    const ev = c.Total_Exp_Years;
    if (ev != null && ev !== '') {
      const raw = ev instanceof Date ? NaN : Number(String(ev).replace(/,/g, '')), isNum = !isNaN(raw) && /^\s*-?[\d.,]+\s*$/.test(String(ev));
      if (ev instanceof Date || (isNum && (raw < 0 || raw > 70))) {
        const rd = expNumber_(ev);
        c11.items.push({ id: c.Candidate_ID, label: label, detail: 'Stored as ' + (ev instanceof Date ? ymd_(ev) : String(ev)) + '; the app reads ' + (rd == null ? 'no experience' : rd + ' years') });
      }
    }
    if (/selected/i.test(String(c.HR_Result)) && !c.Line_ID && String(c.Created_By) !== 'migration') c7.items.push({ id: c.Candidate_ID, label: label, detail: 'HR result Selected' });
  });
  const rc = {
    orphan: add('pipe_orphan', 'Pipeline cards without a candidate record', 'The candidate was deleted but the card stayed. Remove it in the Switch-over check.', 'MRF'),
    offer_unlinked: add('pipe_offer_unlinked', 'Offer on the position but no candidate holds it', 'Record who holds the offer in the Switch-over check.', 'MRF'),
    legacy_backout: add('pipe_legacy_backout', 'Backout recorded by reopening the position', 'Policy 9.5 now raises a replacement MRF. Convert or keep it in the Switch-over check.', 'MRF'),
    joined_open: add('pipe_joined_open', 'Joined in the pipeline but the position is not closed', 'Record the joining date in the Switch-over check.', 'MRF'),
    maybe_closed: add('pipe_maybe_closed', 'Remarks say closed or on hold, but the position is still open', 'Use Close without hiring on the position, or keep it as it is in the Switch-over check.', 'MRF')
  };
  reconcileScan_('', false).forEach(function (it) {
    it.issues.forEach(function (x) { rc[x.code].items.push({ id: it.line.Line_ID, label: it.line.MRF_No + ' \u00b7 ' + it.line.Position + ' (' + it.line.Recruiter + ')', detail: x.text }); });
  });
  const bl = add('bgv_late', 'BGV not started past the start-by date', 'The recruiter owns the case: open the BGV tracker, start it, or record why it is not needed.', 'MRF');
  try { bgvLateCases_().forEach(function (x) { bl.items.push(x); }); } catch (e) { }
  const bx = add('bgv_excl_over', 'BGV excluded from the KRA past its release date', 'The former employer\u2019s data was expected by now: chase it, or revoke the exclusion in the BGV tracker.', 'MRF');
  try { bgvExclOverdue_().forEach(function (x) { bx.items.push(x); }); } catch (e) { }
  const tst = add('todo_stuck', 'To-do still open although a candidate moved forward since the backout', 'The replacement / backout to-do should clear when a candidate on the MRF moves forward (v193). If it is listed, the 30-minute job has not yet resolved it, or the rule is broken.', 'MRF');
  try {
    taskRestateRows_().filter(function (r) { return !r.resolvedNow; }).forEach(function (r) { tst.items.push({ id: r.key, label: r.mrf + ' (' + r.recruiter + ')', detail: 'Backout ' + r.backout + ', first forward move ' + r.firstForward }); });
  } catch (e) { }
  const oi = add('int_orphan', 'Scheduled interviews on cards that are not active', 'A rejected, held, withdrawn or removed card should have no Scheduled interview (v272). An Admin can cancel them with the button.', 'MRF');
  try { orphanInterviews_().forEach(function (o) { oi.items.push({ id: o.i.Line_ID, label: String(o.i.Interview_ID) + ' \u00b7 ' + o.i.Round, detail: 'Card ' + String(o.app.Status).toLowerCase() + ', slot ' + ymd_(o.i.Start) }); }); } catch (e) { }
  const sto = add('offer_no_holder', 'Position shows an offer but no active candidate holds it', 'Offer sent is Yes and the joining is not recorded, yet no active card is at Offer, Pre-joining or Joined (v198). Put the card back, reactivate it, or clear the offer on the position.', 'MRF');
  try {
    const live = {}; readTable_(T.APP.name).rows.forEach(function (a) { if (String(a.Status) === 'Active' && STAGES.indexOf(String(a.Stage)) >= STAGES.indexOf('Offer')) live[String(a.Line_ID)] = true; });
    readTable_(T.MRF.name).rows.forEach(function (l) {
      if (positionStatus_(l) !== 'Offered' || String(l.Fill_Type || '') === 'Internal' || live[String(l.Line_ID)]) return;
      sto.items.push({ id: l.Line_ID, label: String(l.MRF_No) + ' \u00b7 ' + l.Position + ' (' + l.Recruiter + ')', detail: 'Offer date ' + (ymd_(l.Offer_Date) || 'not recorded') + ', candidate ' + (l.Candidate_ID || 'none') });
    });
  } catch (e) { }
  const cbc = add('backout_count', 'Backout count differs from the backouts on the cards', 'A position reopened after a backout keeps Backout_Count; it should equal the number of its cards that are Withdrawn at Offer or Pre-joining with a backout date (ADR-082). Correct the count on the position, or the card\u2019s backout date.', 'MRF');
  try {
    const mrfRows = readTable_(T.MRF.name).rows, boBy = backoutsByLine_(mrfRows.filter(function (l) { return Number(l.Backout_Count) > 0; }), readTable_(T.APP.name).rows);
    mrfRows.forEach(function (l) {
      const n = Number(l.Backout_Count) || 0; if (!n) return;
      const have = (boBy[String(l.Line_ID)] || []).filter(function (e) { return e.source === 'card'; }).length;
      if (have !== n) cbc.items.push({ id: l.Line_ID, label: String(l.MRF_No) + ' \u00b7 ' + l.Position + ' (' + l.Recruiter + ')', detail: 'Backout count ' + n + ', cards with a backout ' + have });
    });
  } catch (e) { }
  return checks.map(function (c) { c.count = c.items.length; c.items = c.items.slice(0, 200); return c; });
}

/* ---------------- Weekly email summary ---------------- */

function setSetting_(key, value, note) {
  const s = readTable_('Settings', true);
  const row = s.rows.filter(function (r) { return r.Key === key; })[0];
  if (row) s.sheet.getRange(row._row, 2).setValue(value);
  else s.sheet.appendRow([key, value, note || '']);
  dropStale_('Settings');
  if (key === 'SPLIT_CREDIT_FROM') {   // who is credited changes: rebuild the scorecard, the dashboard and the day snapshots (v164)
    const now = String(Date.now());
    try { PropertiesService.getScriptProperties().setProperties({ KPI_DIRTY_AT: now, DASH_DIRTY_AT: now }); daySnapDropAll_(); } catch (e) { }
  }
}

function summaryRecipients_() {
  const extra = String(settings_().WEEKLY_SUMMARY_TO || '').split(/[,;\s]+/).filter(function (e) { return /@/.test(e); });
  const leads = readTable_('Users').rows.filter(function (r) {
    return String(r.Active || 'Yes') !== 'No' && (PERMS_[normRole_(r.Role)] || []).indexOf('lead') >= 0 && mailTo_(r);
  }).map(mailTo_);
  return leads.concat(extra).filter(function (e, i, all) { return all.indexOf(e) === i; });
}

function apiWeeklyStatus() {
  const u = currentUser_();
  if (!isLead_(u)) throw new Error('Only a TA Lead, the Head of HR or the admin can see this.');
  const p = PropertiesService.getScriptProperties();
  return { on: String(settings_().WEEKLY_SUMMARY || 'Off') === 'On', by: p.getProperty('WEEKLY_TRIGGER_BY') || '',
    lastSent: p.getProperty('WEEKLY_LAST_SENT') || '', to: summaryRecipients_() };
}

/** Turns the Monday 9:00 summary on or off. The schedule runs under the admin who turns it on. */
function apiSetWeekly(on) {
  const u = currentUser_(); requireAdmin_(u);
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'weeklySummaryJob') ScriptApp.deleteTrigger(t); });
  if (on) ScriptApp.newTrigger('weeklySummaryJob').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(9).create();
  setSetting_('WEEKLY_SUMMARY', on ? 'On' : 'Off', 'Monday 9:00 email to Admin, Head of HR and TA Lead users (and WEEKLY_SUMMARY_TO)');
  PropertiesService.getScriptProperties().setProperty('WEEKLY_TRIGGER_BY', on ? u.email : '');
  return apiWeeklyStatus();
}

function apiSendSummaryTest() {
  const u = currentUser_(); requireAdmin_(u);
  const to = mailOfLogin_(u.email);
  sendSummary_([to], true);
  return 'Sent to ' + to;
}

function weeklySummaryJob() {
  requireEditorOrAdmin_();
  if (String(settings_().WEEKLY_SUMMARY || 'Off') !== 'On') return;
  const to = summaryRecipients_();
  if (to.length) sendSummary_(to, false);
}

function sendSummary_(to, test) {
  const snap = buildSnapshot_('weekly summary');
  const fy = kpiCurrentFy_();
  const k = computeKpis_(fy);
  const month = fmt_(new Date(), TZ, 'yyyy-MM');
  const team = k.data.TEAM_TOTAL || {};
  const since = fmt_(new Date(Date.now() - 7 * 86400000), TZ, 'yyyy-MM-dd');
  const lines = readTable_(T.MRF.name).rows;
  const wk = { joined: [], offers: 0, backouts: [] };
  lines.forEach(function (l) {
    const doj = ymd_(l.Actual_DOJ), off = ymd_(l.Offer_Date);
    if (doj >= since) wk.joined.push(l);
    if (off >= since) wk.offers++;
  });
  backoutEventsFrom_(lines, readTable_(T.APP.name).rows).forEach(function (e) { if (e.date >= since) wk.backouts.push({ Position: e.position, Recruiter: e.recruiter }); });
  const ctx = tatContext_();
  const overdue = lines.map(function (l) { return orgTat_(Object.assign({}, l, computeTat_(l, ctx))); })
    .filter(function (l) { return l.TAT_Result === 'Overdue'; })
    .sort(function (a, b) { return (b.Days_Taken - b.Final_TAT) - (a.Days_Taken - a.Final_TAT); });
  const issues = dataChecks_().reduce(function (s, c) { return s + c.count; }, 0);
  const pa = pipelineAlerts_('');
  const bgvW = (function () { try { return bgvWeekly_(); } catch (e) { return null; } })();
  const texPending = ss_().getSheetByName(T.TEX.name) ? readTable_(T.TEX.name).rows.filter(function (x) { return String(x.Status) === 'Pending'; }).length : 0;
  const esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  const url = ScriptApp.getService().getUrl();
  const kp = snap.kpi;
  const card = function (v, l, alert) { return '<td style="padding:10px 14px;border:1px solid #D9DFE7;background:#fff"><div style="font-size:22px;font-weight:600;color:' + (alert ? '#D9480F' : '#18222F') + '">' + v + '</div><div style="font-size:12px;color:#4A5668">' + l + '</div></td>'; };
  const kpiRow = function (key) {
    const c = team[key] && team[key][month];
    const def = k.defs[key];
    let val = def.count && month < k.captureFrom ? 'Scored from ' + k.captureFrom : '\u2014';
    if (c) val = def.count ? (c.pending ? c.pending + ' to check' : c.num + ' ' + def.unit) : (c.pct == null ? '\u2014' : c.missed != null ? c.pct + '% (' + (c.worked - c.missed) + '/' + c.worked + ' achieved)' : c.pct + '% (' + c.num + '/' + c.den + ')');
    const sc = c && c.score != null ? c.score + ' / 5' : '';
    return '<tr><td style="padding:6px 10px;border-bottom:1px solid #E9EDF2">' + esc(def.name) + '</td><td style="padding:6px 10px;border-bottom:1px solid #E9EDF2">' + esc(val) + '</td><td style="padding:6px 10px;border-bottom:1px solid #E9EDF2;font-weight:600">' + sc + '</td></tr>';
  };
  const rowsOverdue = overdue.slice(0, 15).map(function (l) {
    return '<tr><td style="padding:6px 10px;border-bottom:1px solid #E9EDF2">' + esc(l.MRF_No) + ' \u00b7 ' + esc(l.Position) + '<div style="color:#8793A3;font-size:12px">' + esc(l.Grade) + ' \u00b7 ' + esc(l.Dept) + '</div></td><td style="padding:6px 10px;border-bottom:1px solid #E9EDF2">' + esc(l.Recruiter) + '</td><td style="padding:6px 10px;border-bottom:1px solid #E9EDF2;color:#D9480F;font-weight:600">' + l.Days_Taken + ' / ' + l.Final_TAT + ' days</td></tr>';
  }).join('');
  const html = '<div style="font-family:Arial,Helvetica,sans-serif;color:#18222F;max-width:680px">'
    + (test ? '<p style="background:#FFF4E6;padding:8px 12px;border-radius:4px">Test copy \u2014 only you received this.</p>' : '')
    + '<h2 style="margin:0 0 4px;color:#1F3A5F">BFCL recruitment \u2014 weekly summary</h2>'
    + '<p style="margin:0 0 14px;color:#4A5668">' + fmt_(new Date(), TZ, 'EEEE d MMMM yyyy') + '</p>'
    + '<table cellspacing="0" style="border-collapse:collapse;margin-bottom:18px"><tr>' + card(kp.open, 'Open positions') + card(kp.offered, 'Offered, awaiting joining') + card(kp.overdue, 'Past TAT', kp.overdue > 0) + card(kp.atRisk, 'At risk') + card(kp.joinedMonth, 'Joined this month') + '</tr></table>'
    + '<h3 style="margin:0 0 6px">Last 7 days</h3><p style="margin:0 0 16px">' + wk.joined.length + ' joined \u00b7 ' + wk.offers + ' offers made \u00b7 ' + wk.backouts.length + ' backouts'
    + (wk.backouts.length ? ' (' + wk.backouts.map(function (l) { return esc(l.Position) + ', ' + esc(l.Recruiter); }).join('; ') + ')' : '') + '</p>'
    + '<h3 style="margin:0 0 6px">KPIs this month (whole team)</h3><table cellspacing="0" style="border-collapse:collapse;width:100%;margin-bottom:18px;font-size:14px">'
    + Object.keys(k.defs).map(kpiRow).join('') + '</table>'
    + '<h3 style="margin:0 0 6px">Positions past TAT' + (overdue.length > 15 ? ' (15 of ' + overdue.length + ')' : '') + '</h3>'
    + (overdue.length ? '<table cellspacing="0" style="border-collapse:collapse;width:100%;margin-bottom:18px;font-size:14px">' + rowsOverdue + '</table>' : '<p>None \u2014 every open position is within TAT.</p>')
    + '<h3 style="margin:0 0 6px">Pipeline alerts</h3><p style="margin:0 0 6px">' + pa.hodOverdue.length + ' candidates waiting more than 24 hours for department feedback \u00b7 ' + pa.atRisk.length + ' joiners at risk \u00b7 ' + pa.dueToday.length + ' joining follow-ups due' + (pa.unassessed ? ' \u00b7 ' + pa.unassessed + ' joiners never checked on' : '') + '</p>'
    + (bgvW && (bgvW.open || bgvW.decide) ? '<p style="margin:0 0 16px"><b>Background verification:</b> ' + bgvW.open + ' open case' + (bgvW.open === 1 ? '' : 's') + ' \u00b7 <span style="color:' + (bgvW.red ? '#D9480F' : '#18222F') + '">' + bgvW.red + ' past a limit</span> \u00b7 ' + bgvW.decide + ' awaiting the Head of HR\u2019s decision' + (bgvW.withEmp ? ' \u00b7 ' + bgvW.withEmp + ' with the employee (counted as past a limit only once the expected date has passed)' : '') + (bgvW.excl ? ' \u00b7 <span style="color:' + (bgvW.exclOver ? '#D9480F' : '#18222F') + '">' + bgvW.excl + ' excluded from the KRA awaiting a former employer\u2019s release' + (bgvW.exclOver ? ' (' + bgvW.exclOver + ' past the expected date)' : '') + '</span>' : '') + (bgvW.na ? ' \u00b7 ' + bgvW.na + ' older records not tracked (N/A)' : '')
      + (bgvW.byRecruiter.length ? '<br><span style="color:#8793A3;font-size:13px">Past a limit: ' + bgvW.byRecruiter.map(function (x) { return esc(x.recruiter) + ' ' + x.red; }).join(' \u00b7 ') + '</span>' : '') + ' (BGV tracker).</p>' : '')
    + (texPending ? '<p style="margin:0 0 16px"><b>' + texPending + ' TAT exemption' + (texPending === 1 ? '' : 's') + ' awaiting the Head of HR\u2019s decision</b> (Admin \u2192 TAT exemptions).</p>' : '')
    + (pa.atRisk.length ? '<table cellspacing="0" style="border-collapse:collapse;width:100%;margin-bottom:18px;font-size:14px">' + pa.atRisk.slice(0, 15).map(function (x) {
      return '<tr><td style="padding:6px 10px;border-bottom:1px solid #E9EDF2">' + esc(x.name) + '<div style="color:#8793A3;font-size:12px">' + esc(x.position) + ' \u00b7 ' + esc(x.why.join('; ')) + '</div></td><td style="padding:6px 10px;border-bottom:1px solid #E9EDF2">' + esc(x.recruiter) + '</td><td style="padding:6px 10px;border-bottom:1px solid #E9EDF2;font-weight:600;color:' + (x.level === 'Red' ? '#C92A2A' : '#B35C00') + '">' + esc(x.level) + '</td></tr>';
    }).join('') + '</table>' : '<p style="margin:0 0 18px"></p>')
    + '<p style="margin:0 0 18px">' + (issues ? issues + ' records flagged in Admin \u2192 Data checks.' : 'No data-check issues.') + '</p>'
    + (url ? '<p><a href="' + url + '" style="background:#1F3A5F;color:#fff;padding:10px 16px;border-radius:4px;text-decoration:none">Open the recruitment CRM</a></p>' : '')
    + '<p style="color:#8793A3;font-size:12px;margin-top:20px">Sent automatically every Monday. The admin can turn it off in Admin \u2192 Tools.</p></div>';
  if (testCopy_()) return;   // test project: nothing is mailed
  MailApp.sendEmail({ to: to.join(','), subject: (test ? '[Test] ' : '') + 'BFCL recruitment weekly summary \u00b7 ' + fmt_(new Date(), TZ, 'd MMM yyyy'),
    htmlBody: html, name: 'BFCL Recruitment CRM' });
  if (!test) PropertiesService.getScriptProperties().setProperty('WEEKLY_LAST_SENT', fmt_(new Date(), TZ, 'd MMM yyyy, HH:mm') + ' to ' + to.join(', '));
}

/**
 * Repairs the candidate number cells that Sheets turned into dates (v209). Admin only. Preview first (nothing changes); apply writes the plain
 * value into each such cell as text and sets the three columns to plain text so Sheets cannot turn them into dates again. One audit line per
 * cell; no row is deleted or moved; running it again changes nothing.
 */
function candNumRepairRows_() {
  const t = readTable_(T.CAND.name, true), out = [];
  t.rows.forEach(function (c) { (c._dated || []).forEach(function (d) { out.push({ id: c.Candidate_ID, name: c.Name, col: d.col, was: d.was, now: String(c[d.col]), row: c._row }); }); });
  return { table: t, rows: out };
}
function apiCandNumRepairPreview() {
  const u = currentUser_();
  if (!can_(u, 'system')) throw new Error('Only the admin can see this list.');
  const r = candNumRepairRows_();
  return { rows: r.rows.map(function (x) { return { id: x.id, name: x.name, col: x.col, was: x.was, now: x.now }; }), note: 'Dry run: nothing is changed.' };
}
function apiCandNumRepairApply() {
  const u = currentUser_();
  if (!can_(u, 'system')) throw new Error('Only the admin can repair these cells.');
  return withLock_(function () {
    const r = candNumRepairRows_();
    if (!r.rows.length) return { repaired: 0 };
    const sh = r.table.sheet, heads = r.table.headers, last = Math.max(2, sh.getMaxRows());
    CAND_NUM_COLS_.forEach(function (h) { const ci = heads.indexOf(h) + 1; if (ci > 0) sh.getRange(2, ci, last - 1, 1).setNumberFormat('@'); });
    r.rows.forEach(function (x) {
      sh.getRange(x.row, heads.indexOf(x.col) + 1).setValue(x.now);
      audit_(u, T.CAND.name, x.id, 'Update', x.col, x.was + ' (stored as a date)', x.now + ' (restored as plain text; v209)');
    });
    dropStale_(T.CAND.name);
    return { repaired: r.rows.length };
  });
}
