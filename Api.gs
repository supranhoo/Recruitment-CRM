/**
 * Functions the web page calls through google.script.run.
 * Every one resolves the user first, so nothing is reachable without a Users-sheet entry.
 */

/** v225: the server's version, so a page left open across a release can tell it is out of date. Signed-in users only; reads no data. */
function apiBuildCheck() { currentUser_(); return { build: BUILD_ID }; }

function apiBootstrap() { return timed_('apiBootstrap', apiBootstrapRun_, arguments); }
function apiBootstrapRun_() {
  const u = currentUser_();
  ensureSchema_();
  const lists = {};
  readTable_('M_Lists').rows.forEach(function (r) { (lists[r.List] = lists[r.List] || []).push(String(r.Value)); });
  return {
    build: BUILD_ID,
    user: u,
    depts: deptMaster_().filter(function (d) { return d.active; }).map(function (d) { return { dept: d.dept, bu: d.bu, division: d.division }; }),   // v244: one list (Org.gs deptMaster_)
    deptDiv: deptDivisions_(),   // v245: division by department name, older names included, for the pipeline filters
    grades: gradesForClient_(),
    reportingLevels: rlActive_(),   // v257: the levels offered on the position form
    tatRules: (function () { const s = settings_(); return tatRulesMap_(Number(s.NOTICE_GRACE_DAYS) || 30, Number(s.TAT_AT_RISK_PCT) || 0.8); })(),
    panel: panelMembers_(false),
    historicHours: historicHours_(),
    ai: aiPublic_(u),
    recruiters: readTable_('M_Recruiters').rows.filter(function (r) { return String(r.Active) !== 'No'; }).map(function (r) { return String(r.Recruiter); }),
    lists: lists,
    dbUrl: u.role === ROLES.ADMIN ? ss_().getUrl() : '',
    cutover: cutover_(),
    funnelV2: funnelV2_(),
    archiveDays: archiveDays_()
  };
}

/* ---------------- Positions (MRF lines) ---------------- */

function listLine_(l, ctx, u) {
  const c = computeTat_(l, ctx);
  Object.keys(c).forEach(function (k) { l[k] = c[k]; });
  const o = toClient_(l);
  o._canEdit = canEditLine_(u, l);
  ctx.pr = ctx.pr || posRecMap_();
  o.Tagged = ctx.pr[String(l.Line_ID)] || [];
  o.Split = lineSplit_(l);   // v219: on a split position (v164) each credited tagged recruiter logs their own Daily log row, from the day they were tagged
  o.Credited = posTaggedCredits_(l).map(function (c) { return { name: c.name, from: c.from }; });
  const me = String(u.recruiter || '').trim().toLowerCase();
  o._tagged = !!me && o.Tagged.some(function (n) { return String(n).trim().toLowerCase() === me; });
  o.Route = routeOf_(l);
  delete o._row;
  return o;
}

function apiListPositions() { return timed_('apiListPositions', apiListPositionsRun_, arguments); }
function apiListPositionsRun_() {
  const u = currentUser_();
  const ctx = tatContext_();
  return readTable_(T.MRF.name).rows.map(function (l) { return listLine_(l, ctx, u); });
}

/** One position, computed exactly as in the list (used to refresh a single row after a change). */
function apiGetPosition(lineId) {
  const u = currentUser_();
  const l = readTable_(T.MRF.name).rows.filter(function (x) { return x.Line_ID === lineId; })[0];
  if (!l) throw new Error('Position ' + lineId + ' was not found.');
  return listLine_(l, tatContext_(), u);
}

/**
 * ETag-style fetch for the big lists and the pipeline board. The page sends the version it already has;
 * if the underlying tables have not changed, the answer is {same: true} with no data.
 * Stamps are read before the data is built, so a write during the build can only cause an extra refetch.
 */
const FETCHABLE_ = {
  apiListPositions: { tables: ['MRF', 'M_Grades', 'Settings', 'Users', 'TAT_Exemptions', 'TAT_Rules', 'Position_Recruiters'], per: 'day', packed: true },
  apiListCandidates: { tables: ['Candidates', 'Users'], per: '', packed: true },
  apiListFunnel: { tables: ['Daily_Funnel', 'Position_Recruiters', 'Users', 'Stage_History', 'Applications', 'MRF', 'Candidates', 'Settings'], per: 'day', packed: true },
  apiPipeline: { tables: ['Voice_DND', 'Position_Recruiters', 'Applications', 'Stage_History', 'Followups', 'Candidates', 'MRF', 'Job_Posts', 'Interviews', 'M_Panel_Members', 'Position_Docs', 'Screenings', 'M_Departments', 'Org_Departments', 'Org_Divisions', 'Settings', 'Users'], per: 'hour', packed: false }
};
function apiFetch(fn, args, known) { return timed_('apiFetch', apiFetchRun_, arguments); }
function apiFetchRun_(fn, args, known) {
  const t0 = Date.now(), u = currentUser_();
  const spec = FETCHABLE_[fn];
  if (!spec) throw new Error('Unknown list.');
  args = args || [];
  const now = new Date();
  const period = spec.per === 'day' ? ymd_(now) : spec.per === 'hour' ? fmt_(now, TZ, 'yyyy-MM-dd HH') : '';
  const version = [SCHEMA_VERSION, u.email, u.role, fn, JSON.stringify(args), period].concat(tableStamps_(spec.tables)).join('|');
  if (known && known === version) return { v: version, same: true, ms: Date.now() - t0 };
  const all = { apiListPositions: apiListPositions, apiListCandidates: apiListCandidates, apiListFunnel: apiListFunnel, apiPipeline: apiPipeline };
  const data = spec.packed ? apiPacked(fn, args) : all[fn].apply(null, args);
  return { v: version, data: data, ms: Date.now() - t0 };   // ms: the server's own time, so the page can tell it from the network time
}
/** One position as the Positions list has it (so a screen can patch its list from a write's reply instead of asking again), or null. */
function positionRow_(lineId) {
  try {
    const l = lineOf_(lineId);
    return l ? listLine_(l, tatContext_(), currentUser_()) : null;
  } catch (e) { return null; }
}

/**
 * Sends a big list as {cols, rows} instead of one object per row, which repeats every field name.
 * The page rebuilds the objects, so screens see exactly the same data at roughly a third of the size.
 */
function apiPacked(fn, args) {
  const allowed = { apiListPositions: apiListPositions, apiListCandidates: apiListCandidates, apiListFunnel: apiListFunnel };
  if (!allowed[fn]) throw new Error('Unknown list.');
  const list = allowed[fn].apply(null, args || []);
  const cols = [], seen = {};
  list.forEach(function (o) { Object.keys(o).forEach(function (k) { if (!seen[k]) { seen[k] = true; cols.push(k); } }); });
  return { cols: cols, rows: list.map(function (o) { return cols.map(function (k) { return o[k] === undefined ? null : o[k]; }); }) };
}

function apiSavePosition(data) { return once_('apiSavePosition', function () { return timed_('apiSavePosition', apiSavePositionRun_, arguments); }, arguments, !(data && data.Line_ID)); }   // v247: a new position is written once; an edit always saves
function apiSavePositionRun_(data) {
  const u = currentUser_();
  rlSchema_();   // v257: the Reporting_Level column and its list exist before the first save that carries it (lazy, no schema-version raise)
  const ctx = tatContext_();
  const patch = prepare_(T.MRF, data);
  delete patch.JD_Confirmed_Date; delete patch.SQ_Confirmed_Date;
  if ('Hiring_Route' in patch) {   // blank = by grade; only a lead can set it by hand
    const hr = String(patch.Hiring_Route || '').trim();
    if (hr && FAST_ROUTES_.indexOf(hr) < 0) throw new Error('The hiring route must be Fast-track or Standard.');
    if (!isLead_(u)) delete patch.Hiring_Route; else patch.Hiring_Route = hr;
  }
  if (!patch.Position || !patch.Grade || !patch.Dept || !patch.Receipt_Date) throw new Error('Position, grade, department and MRF receipt date are required.');
  checkConfirmDates_(patch);
  const old = data.Line_ID ? readTable_(T.MRF.name).rows.filter(function (l) { return l.Line_ID === data.Line_ID; })[0] : null;
  if (old) { delete patch.BGV_Prev_Org_Date; delete patch.BGV_Current_Org_Date; delete patch.BGV_Remarks; }   // read-only on an existing position: the BGV tracker keeps them
  if (old && !isLead_(u)) delete patch.Recruiter;   // only a lead reassigns a position (the form locks it; this closes the direct call)
  checkDesignation_(patch, old);
  rlCheck_(patch, old);   // v257
  // Notice beyond the grace is always exempt (v151) and needs no proof (v156); a changed notice resets the Head of HR's optional check.
  if ('Notice_Period_Days' in patch) {
    const was = old ? Number(old.Notice_Period_Days) || 0 : 0, now = Number(patch.Notice_Period_Days) || 0;
    if (now !== was) {
      Object.assign(patch, { Notice_Ext_Status: '', Notice_Ext_Note: '', Notice_Ext_By: '', Notice_Ext_On: '' });
    }
  }
  assignDates_(patch, old, u);
  if (patch.Approval_Status === 'No Vacancy' && !patch.No_Vacancy_Date) throw new Error('Add the date the position was marked No Vacancy.');
  if ((patch.Approval_Status === 'Not Needed' || patch.Approval_Status === 'On Hold') && !patch.Not_Needed_Date) throw new Error('Add the date the position was marked ' + patch.Approval_Status + '.');
  if (patch.Actual_DOJ && String(patch.Offer_Sent).toUpperCase() !== 'YES') throw new Error('Set Offer sent to Yes before entering the actual joining date.');
  guardPipelineFields_(patch, old, u);
  Object.assign(patch, storedTat_(computeTat_(Object.assign({}, old || {}, patch), ctx)));   // the whole record, so hold days, exemptions and replacement start count
  let rec;
  if (data.Line_ID) {
    rec = update_(T.MRF, data.Line_ID, patch, u, function (old) {
      if (!canEditLine_(u, old)) throw new Error('This position is assigned to ' + old.Recruiter + '. Only they, a TA Lead or the Head of HR can edit it.');
      if (positionStatus_(old) === 'Removed') throw new Error('This position was removed because it was created in error. A TA Lead or the Head of HR can restore it.');
    });
  } else {
    if (!isLead_(u)) patch.Recruiter = u.recruiter;
    rec = insert_(T.MRF, patch, u);
  }
  const oldText = old ? String(old.JD_Text || '').trim() : '', newText = String(rec.JD_Text || '').trim();
  if (newText && newText !== oldText && 'JD_Text' in patch) pdocAddJd_(u, rec.Line_ID, { content: newText, source: 'Typed on the position form' });
  if (old && 'EDOJ' in patch && ymd_(old.EDOJ) !== ymd_(rec.EDOJ)) {   // keep the card's copy of the expected joining date in step
    readTable_(T.APP.name).rows.forEach(function (ap) {
      if (ap.Line_ID === rec.Line_ID && String(ap.Status) === 'Active' && ['Offer', 'Prejoin'].indexOf(String(ap.Stage)) >= 0 && ymd_(ap.EDOJ) !== ymd_(rec.EDOJ)) update_(T.APP, ap.App_ID, { EDOJ: rec.EDOJ || '' }, u);
    });
  }
  if (!old || String(old.Recruiter || '').trim() !== String(rec.Recruiter || '').trim()) posRecSetLead_(rec.Line_ID, rec.Recruiter, u);   // the lead row follows the position's recruiter; the cards' copy of the name is refreshed
  bgvTouchLine_(rec.Line_ID);
  const o = toClient_(lineOf_(rec.Line_ID) || rec); o._canEdit = true; o.Tagged = posRecTagged_(rec.Line_ID); delete o._row;
  return o;
}

/** Switch-over date (Settings \u2192 PIPELINE_CUTOVER): from then on offers, joinings and backouts are recorded only in the Pipeline. */
function cutover_() { return ymd_(settings_().PIPELINE_CUTOVER) || String(settings_().PIPELINE_CUTOVER || '').slice(0, 10) || '2026-10-05'; }
const PIPELINE_FIELDS_ = [['Offer_Sent', 'Offer sent'], ['Offer_Date', 'Offer letter date'], ['EDOJ', 'Expected joining date'], ['Actual_DOJ', 'Actual joining date'], ['Backout_Date', 'Backout date'], ['Candidate_ID', 'Selected candidate']];
const CAND_PIPELINE_FIELDS_ = [['Tech_Result', 'Technical result'], ['HR_Result', 'HR result'], ['DOJ', 'Joining date']];
/** After the switch-over, recruiters cannot type interview results or the joining date on the candidate form of a candidate linked to a position: the card's moves write them, and the Daily review counts those moves. */
function guardCandidatePipelineFields_(patch, old, u) {
  if (isLead_(u) || ymd_(new Date()) < cutover_()) return;
  if (!String(patch.Line_ID || (old && old.Line_ID) || '')) return;   // a candidate in the talent pool is not in the pipeline
  CAND_PIPELINE_FIELDS_.forEach(function (f) {
    if (!(f[0] in patch)) return;
    const was = old ? old[f[0]] : '', now = patch[f[0]];
    if ((ymd_(was) || String(was || '')) === (ymd_(now) || String(now || ''))) return;
    throw new Error(f[1] + ' is recorded from the candidate pipeline now. Move the candidate in the Pipeline instead, or ask a TA Lead or the Head of HR to correct it.');
  });
}
/** After the switch-over, recruiters cannot type offer, joining or backout details on the position form; the head and admin can correct them. */
function guardPipelineFields_(patch, old, u) {
  if (isLead_(u) || ymd_(new Date()) < cutover_()) return;
  if (old && positionStatus_(old) === 'Replaced') throw new Error('This position was closed after a backout and replaced by another MRF. Work on the replacement.');
  if (old && 'Approval_Status' in patch && String(patch.Approval_Status) !== String(old.Approval_Status || '')
    && (CLOSED_OUTCOMES_.indexOf(String(patch.Approval_Status)) >= 0 || CLOSED_OUTCOMES_.indexOf(String(old.Approval_Status)) >= 0)) {
    throw new Error('Use \u201cClose without hiring\u201d or \u201cResume position\u201d to change this status, so the reason and the candidates are handled.');
  }
  PIPELINE_FIELDS_.forEach(function (f) {
    if (!(f[0] in patch)) return;
    const was = old ? old[f[0]] : '', now = patch[f[0]];
    const same = f[0] === 'Offer_Sent' ? String(was || 'No').toUpperCase() === String(now || 'No').toUpperCase()
      : (ymd_(was) || String(was || '')) === (ymd_(now) || String(now || ''));
    if (!same) throw new Error(f[1] + ' is recorded from the candidate pipeline now. Move the candidate in the Pipeline instead, or ask a TA Lead or the Head of HR to correct it.');
  });
}

/**
 * MRF approved on defaults to MRF received on; position assigned on defaults to MRF approved on.
 * Reassigning to another recruiter restarts the clock from the reassignment date.
 * Recruiters can set these dates only while blank; after that only the head or admin can change them.
 */
function assignDates_(patch, old, u) {
  const lead = isLead_(u), today = ymd_(new Date());
  const reassigned = !!(old && String(old.Recruiter || '').trim() && patch.Recruiter && String(old.Recruiter).trim() !== String(patch.Recruiter).trim());
  if (!patch.Approved_On && patch.Approval_Status === 'Approved' && patch.Receipt_Date) { patch.Approved_On = patch.Receipt_Date; patch.Approved_Date_Check = 'Default'; }   // filled in automatically: a lead checks it later
  else if (ymd_(patch.Approved_On) && ymd_(patch.Approved_On) !== ymd_(patch.Receipt_Date)) patch.Approved_Date_Check = 'Confirmed';   // a real approval date was typed
  // v154: a position that has already joined keeps its TAT start when the recruiter changes (restarting the clock after the joining date would give it a free on-time result)
  const joined = !!(ymd_(patch.Actual_DOJ) || (old && ymd_(old.Actual_DOJ)));
  if (reassigned && joined && old) patch.Assigned_On = old.Assigned_On;
  else if (reassigned && (!lead || !patch.Assigned_On || ymd_(patch.Assigned_On) === ymd_(old.Assigned_On))) patch.Assigned_On = parseYmd_(today);
  if (!patch.Assigned_On && patch.Approved_On) patch.Assigned_On = patch.Approved_On;
  if (old && !lead) {
    [['Approved_On', 'MRF approved on'], ['Assigned_On', 'Position assigned on']].forEach(function (f) {
      const was = ymd_(old[f[0]]);
      if (was && ymd_(patch[f[0]]) !== was && !(f[0] === 'Assigned_On' && reassigned)) {
        throw new Error(f[1] + ' is already set to ' + was + '. Only a TA Lead, the Head of HR or the admin can change it.');
      }
    });
  }
  const r = ymd_(patch.Receipt_Date), a = ymd_(patch.Approved_On), s = ymd_(patch.Assigned_On);
  if (a && a > today) throw new Error('The MRF approved date cannot be in the future.');
  if (s && s > today) throw new Error('The position assigned date cannot be in the future.');
  if (a && r && a < r) throw new Error('The MRF approved date cannot be before the MRF received date.');
  if (s && a && s < a) throw new Error('The position assigned date cannot be before the MRF approved date.');
}

/**
 * The TAT starts when the MRF is approved (the approved MRF arrives with the JD), not when it was received. The approved date defaults to
 * the received date when nobody types it, so an approved position whose two dates are equal and not yet confirmed may be counting from the
 * wrong day. This is the list a lead checks. A replacement position carries the start of the original MRF, so its approved date does not matter.
 */
function approvedDateCheck_(l) {
  if (String(l.Approval_Status || '').trim().toUpperCase() !== 'APPROVED' || ymd_(l.TAT_Start_From)) return false;
  const a = ymd_(l.Approved_On);
  return !!a && a === ymd_(l.Receipt_Date) && String(l.Approved_Date_Check || '') !== 'Confirmed';
}
/** The patch that corrects a position's approved date: the assigned date moves with it when it was the same day (or would be before it). */
function approvedDatePatch_(l, date, today) {
  const d = String(date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error('Pick the date the MRF was approved.');
  if (d > today) throw new Error('The MRF approved date cannot be in the future.');
  const r = ymd_(l.Receipt_Date);
  if (r && d < r) throw new Error('The MRF approved date cannot be before the MRF received date (' + r + ').');
  const patch = { Approved_On: parseYmd_(d), Approved_Date_Check: 'Confirmed' }, was = ymd_(l.Approved_On), asg = ymd_(l.Assigned_On);
  if (!asg || asg === was || asg < d) patch.Assigned_On = parseYmd_(d);
  return patch;
}
function approvedDateRow_(l) {
  return { id: String(l.Line_ID), mrf: String(l.MRF_No || ''), position: String(l.Position || ''), grade: String(l.Grade || ''), rl: rlName_(l.Reporting_Level), dept: String(l.Dept || ''),
    recruiter: String(l.Recruiter || ''), status: positionStatus_(l), received: ymd_(l.Receipt_Date), approved: ymd_(l.Approved_On), assigned: ymd_(l.Assigned_On),
    jdFinal: ymd_(l.JD_Confirmed_Date), start: tatStart_(l), check: String(l.Approved_Date_Check || '') };
}
/** Approved positions to check (leads). Open and Offered ones; closed ones too when asked, because correcting them moves past TAT results. */
function apiApprovedDatesToCheck(includeClosed) {
  const u = currentUser_(); ensureSchema_();
  if (!isLead_(u)) throw new Error('Only a TA Lead, the Head of HR or the admin can check the approved dates.');
  const want = includeClosed ? ['Open', 'Offered', 'Closed'] : ['Open', 'Offered'];
  const rows = readTable_(T.MRF.name).rows.filter(function (l) { return approvedDateCheck_(l) && want.indexOf(positionStatus_(l)) >= 0; })
    .map(approvedDateRow_).sort(function (a, b) { return a.received < b.received ? 1 : a.received > b.received ? -1 : a.mrf.localeCompare(b.mrf); });
  return { rows: rows, includeClosed: !!includeClosed, today: ymd_(new Date()) };
}
/** Sets the real MRF approved date of a position (leads), or confirms the date it has (date left blank). The TAT is recalculated. */
function apiSetApprovedDate(lineId, date, includeClosed) {
  const u = currentUser_(); ensureSchema_();
  if (!isLead_(u)) throw new Error('Only a TA Lead, the Head of HR or the admin can change the approved date.');
  const l = lineOf_(lineId);
  if (!l) throw new Error('Position ' + lineId + ' was not found.');
  if (String(l.Approval_Status || '').trim().toUpperCase() !== 'APPROVED') throw new Error('This position is not approved.');
  const patch = String(date || '').trim() ? approvedDatePatch_(l, date, ymd_(new Date())) : { Approved_Date_Check: 'Confirmed' };
  update_(T.MRF, lineId, patch, u);
  exemptRecalc_(lineId, u);   // stored TAT columns and the dashboards follow the new start
  daySnapDropAll_();
  return apiApprovedDatesToCheck(includeClosed);
}

/** Adds N identical lines for a multi-position MRF (the tracker keeps one row per resource). */
function apiAddPositionLines(data, count) { return once_('apiAddPositionLines', apiAddPositionLinesRun_, arguments); }   // v247
function apiAddPositionLinesRun_(data, count) {
  count = Math.min(Math.max(Number(count) || 1, 1), 50);
  const out = [];
  for (let i = 0; i < count; i++) {
    const copy = Object.assign({}, data, { Line_ID: '', No_Of_Positions: 1 });
    out.push(apiSavePositionRun_(copy));   // v257: not apiSavePosition: its replay guard (once_) saw N identical calls and returned the first line N times, so several positions made one
  }
  return out;
}

/* ---------------- Daily funnel ---------------- */

/** Recruiters can change an entry only on the day they saved it; the head and admin can always correct it. */
function canEditEntry_(u, r) {
  return isLead_(u) || (String(r.Created_By).toLowerCase() === u.email && ymd_(r.Created_At) === (u.today || (u.today = ymd_(new Date()))));
}

function apiListFunnel(filter) {
  const u = currentUser_();
  filter = filter || {};
  const from = filter.from || '', to = filter.to || '9999-12-31';
  const today = ymd_(new Date());
  const src = filter.lineId ? readTable_(T.FUNNEL.name) : readTableFrom_(T.FUNNEL.name, 'Entry_Date', from);
  const rows = src.rows.filter(function (r) {
    const d = ymd_(r.Entry_Date);
    if (filter.lineId && r.Line_ID !== filter.lineId) return false;
    if (filter.recruiter && String(r.Recruiter) !== filter.recruiter) return false;
    if (filter.mine && String(r.Created_By).toLowerCase() !== u.email) return false;
    return (!from || d >= from) && d <= to;
  }).map(function (r) { const o = toClient_(r); delete o._row; o.canEdit = canEditEntry_(u, r); return o; })
    .sort(function (a, b) { return a.Entry_Date < b.Entry_Date ? 1 : -1; });
  return funnelWithPipeline_(u, filter, from, to, rows);
}

/**
 * From the switch-over date the columns after CVs reviewed are counted from candidate moves, not typed. This adds those
 * counts (with the candidates behind them) to the list: onto the typed entry of the same day, position and recruiter, or
 * as a row of its own when nothing was typed. Old typed values in those columns are ignored from that date, as in the
 * Daily review, so nothing is counted twice. Days before the switch-over are unchanged.
 */
function funnelWithPipeline_(u, filter, from, to, rows) {
  const cut = cutover_(), today = ymd_(new Date());
  const pipedOn = function (day) { return derivedMetrics_(day); };
  const staleTyped = ['HR_1st_Round', 'CV_Shared_Dept', 'Shortlisted_Dept', 'Interviews_Done', 'Selected_Final'];
  // From the switch-over a row carries one number per Pipeline stage. CV received is the typed CVs sourced until the funnel start date.
  rows.forEach(function (o) {
    const day = String(o.Entry_Date); if (day < cut) return;
    STAGES.forEach(function (k) { o[k] = 0; });
    staleTyped.forEach(function (k) { o[k] = 0; });
    if (pipedOn(day).indexOf('Sourced') < 0) o.Sourced = Number(o.CV_Sourced) || 0;
  });
  const f0 = from && from > cut ? from : cut, upto = to > today ? today : to;
  if (upto < f0) return rows;
  const mineName = String(u.recruiter || '').trim().toLowerCase();
  const groups = {};
  pipelineEvents_(f0, upto).forEach(function (ev) {
    if (pipedOn(ev.day).indexOf(ev.metric) < 0) return;
    if (filter.lineId && ev.line !== filter.lineId) return;
    if (filter.recruiter && String(ev.recruiter) !== filter.recruiter) return;
    if (filter.mine && String(ev.recruiter).trim().toLowerCase() !== mineName) return;
    const k = ev.day + '|' + ev.line + '|' + ev.recruiter;
    const g = groups[k] = groups[k] || { day: ev.day, line: ev.line, recruiter: ev.recruiter, mrf: ev.mrf, counts: {}, people: {}, docs: [] };
    g.counts[ev.metric] = (g.counts[ev.metric] || 0) + 1;
    (g.people[ev.metric] = g.people[ev.metric] || []).push({ name: ev.name, position: ev.position, mrf: ev.mrf, outcome: ev.outcome, time: ev.time, remark: ev.remark || '' });
    if (ev.remark) g.docs.push({ name: ev.name, remark: ev.remark });
  });
  const firstOf = {};
  rows.forEach(function (o) { const k = String(o.Entry_Date) + '|' + o.Line_ID + '|' + o.Recruiter; if (!firstOf[k]) firstOf[k] = o; });
  Object.keys(groups).forEach(function (k) {
    const g = groups[k];
    let o = firstOf[k];
    if (!o) {
      o = { Entry_ID: '', Entry_Date: g.day, Line_ID: g.line, MRF_No: g.mrf, Recruiter: g.recruiter, Remarks: '', FB_From_Dept: '', derived: true, canEdit: false };
      FUNNEL_METRICS.forEach(function (m) { o[m] = 0; });
      STAGES.forEach(function (k) { o[k] = 0; });
      rows.push(o); firstOf[k] = o;
    }
    Object.keys(g.counts).forEach(function (m) { o[m] = g.counts[m]; });
    o.People = g.people;
    if (g.docs.length) o.DocRemarks = g.docs;   // the remarks typed when the documents were verified, shown in the Remarks column
  });
  // v267: the department's feedback and the remarks the Pipeline holds, shown beside (never instead of) what was typed. Pending alone makes a row only for a one-day list (the grid).
  if (f0 <= upto) {
    const single = f0 === upto;
    const df = pipelineDeptFeedback_(f0, upto);
    Object.keys(df).forEach(function (k) {
      const d = df[k];
      if (filter.lineId && d.line !== filter.lineId) return;
      if (filter.recruiter && String(d.recruiter) !== filter.recruiter) return;
      if (filter.mine && String(d.recruiter).trim().toLowerCase() !== mineName) return;
      let o = firstOf[k];
      if (!o) {
        if (d.fb === 'Pending' && !d.notes.length && !single) return;
        if (d.fb === 'Pending' && !d.notes.length && ['Open', 'Offered'].indexOf(statusAsOf_(lineOf_(d.line) || {}, d.day)) < 0) return;   // v271: no row for a closed position that only has shared CVs waiting
        o = { Entry_ID: '', Entry_Date: d.day, Line_ID: d.line, MRF_No: d.mrf, Recruiter: d.recruiter, Remarks: '', FB_From_Dept: '', derived: true, canEdit: false };
        FUNNEL_METRICS.forEach(function (m) { o[m] = 0; });
        STAGES.forEach(function (x) { o[x] = 0; });
        rows.push(o); firstOf[k] = o;
      }
      if (d.fb) o.DerivedFB = d.fb;
      if (d.notes.length) o.DerivedRemarks = d.notes;
    });
  }
  return rows.sort(function (a, b) { return a.Entry_Date < b.Entry_Date ? 1 : a.Entry_Date > b.Entry_Date ? -1 : (a.derived ? 1 : 0) - (b.derived ? 1 : 0); });
}

function apiSaveFunnel(data) { return timed_('apiSaveFunnel', apiSaveFunnelRun_, arguments); }
function apiSaveFunnelRun_(data) {
  const u = currentUser_();
  const patch = prepare_(T.FUNNEL, data);
  const line = readTable_(T.MRF.name).rows.filter(function (l) { return l.Line_ID === patch.Line_ID; })[0];
  if (!line) throw new Error('Pick the position this activity is for.');
  if (!patch.Entry_Date) throw new Error('Pick the activity date.');
  if (ymd_(patch.Entry_Date) > ymd_(new Date())) throw new Error('The activity date cannot be in the future.');
  FUNNEL_METRICS.forEach(function (m) {
    const n = Number(patch[m] || 0);
    if (isNaN(n) || n < 0 || n % 1) throw new Error(m.replace(/_/g, ' ') + ' must be a whole number, 0 or more.');
    patch[m] = n;
  });
  // From the switch-over date those columns are counted from the pipeline and cannot be typed: whatever the form sends
  // (a stale page, or the pipeline counts shown in the list) is dropped, not refused.
  const typedM = typedMetrics_(ymd_(patch.Entry_Date));
  FUNNEL_METRICS.forEach(function (m) { if (typedM.indexOf(m) < 0) patch[m] = 0; });
  if (!FUNNEL_METRICS.some(function (m) { return patch[m] > 0; }) && !patch.Remarks && !patch.FB_From_Dept) throw new Error(typedM.length ? 'Enter at least one count or a remark.' : 'Enter a remark or the department feedback. The counts come from the pipeline.');
  patch.MRF_No = line.MRF_No;
  const entryDay = ymd_(patch.Entry_Date), splitEntry = lineSplit_(line) && entryDay >= splitFrom_();
  let entryWho = '';   // v164: on a split position each credited recruiter has their own entry for the day
  if (splitEntry) {
    const names = [String(line.Recruiter || '').trim()].concat(posTaggedCredits_(line).map(function (c) { return c.name; })).filter(String);
    const want = String(isLead_(u) && data.Recruiter ? data.Recruiter : u.recruiter).trim().toLowerCase();
    entryWho = names.filter(function (n) { return n.toLowerCase() === want; })[0] || names[0] || u.recruiter;
    const cr = posTaggedCredits_(line).filter(function (c) { return c.name.toLowerCase() === entryWho.toLowerCase(); })[0];
    if (cr && cr.from && entryDay < cr.from) throw new Error(entryWho + ' was tagged on this position on ' + cr.from + ', so entries for them start from that day.');   // v219
  }
  return withLock_(function () {
  let rec;
  // One entry per position and day: a "new" entry for a position and day that already has one (a second click, a slow reply, a second tab,
  // a lead and a recruiter typing the same row) updates that entry with the numbers sent; it never adds a second one.
  let entryId = data.Entry_ID;
  if (!entryId) {
    const day = ymd_(patch.Entry_Date);
    const same = readTableFrom_(T.FUNNEL.name, 'Entry_Date', day, true).rows.filter(function (r) { return String(r.Line_ID) === String(patch.Line_ID) && ymd_(r.Entry_Date) === day && !FUNNEL_REMOVED_RE_.test(String(r.Remarks || '')) && (!splitEntry || String(r.Recruiter || '').trim().toLowerCase() === entryWho.toLowerCase()); })[0];
    if (same) {
      if (!isLead_(u) && String(same.Created_By).toLowerCase() !== u.email) throw new Error('An entry for this position and day already exists (logged by ' + String(same.Created_By) + '). Ask a TA Lead to change it.');
      entryId = same.Entry_ID;
    }
  }
  if (entryId) {
    rec = update_(T.FUNNEL, entryId, patch, u, function (old) {
      if (!isLead_(u) && String(old.Created_By).toLowerCase() !== u.email) throw new Error('You can only edit entries you logged.');
      if (!canEditEntry_(u, old)) throw new Error('This entry was saved on ' + (old.Created_At instanceof Date ? fmt_(old.Created_At, TZ, 'd MMM yyyy') : String(old.Created_At || 'an earlier day')) + '. Entries can be changed only on the day they are saved. Ask a TA Lead or the Head of HR to correct it.');
    });
  } else {
    // An entry counts for the position's recruiter, also when a lead or a colleague types it; Created_By keeps who typed it.
    patch.Recruiter = splitEntry ? entryWho : (String(line.Recruiter || '').trim() || u.recruiter);
    rec = insert_(T.FUNNEL, patch, u);
  }
  const o = toClient_(rec); delete o._row;
  return o;
  });
}
const FUNNEL_REMOVED_RE_ = /^\[duplicate removed/;

/* ---------------- Today's remark from the Pipeline (v270) ----------------
 * The same remark My day shows: one Remarks text per position, day and recruiter in the Daily log. The Pipeline writes only that
 * field, so the counts and the department feedback already on the entry are never touched. */
function dayRemarkEntry_(u, line, day) {
  const split = lineSplit_(line) && day >= splitFrom_();
  let who = '';
  if (split) {
    const names = [String(line.Recruiter || '').trim()].concat(posTaggedCredits_(line).map(function (c) { return c.name; })).filter(String);
    const want = String(u.recruiter || '').trim().toLowerCase();
    who = names.filter(function (n) { return n.toLowerCase() === want; })[0] || names[0] || u.recruiter;
  }
  const ent = readTableFrom_(T.FUNNEL.name, 'Entry_Date', day, true).rows.filter(function (r) {
    return String(r.Line_ID) === String(line.Line_ID) && ymd_(r.Entry_Date) === day && !FUNNEL_REMOVED_RE_.test(String(r.Remarks || '')) &&
      (!split || String(r.Recruiter || '').trim().toLowerCase() === who.toLowerCase());
  })[0];
  return { entry: ent || null, who: who, split: split };
}
/** Today's remark of a position: { text, by, canEdit }. Read by the Pipeline box. */
function apiGetDayRemark(lineId) {
  const u = currentUser_(); ensureSchema_();
  const line = lineOf_(lineId);
  if (!line) throw new Error('Position ' + lineId + ' was not found.');
  const day = ymd_(new Date());
  const mine = onPosition_(u, line);
  const e = dayRemarkEntry_(u, line, day).entry;
  const own = !e || isLead_(u) || (String(e.Created_By).toLowerCase() === u.email);
  return { date: day, text: e ? String(e.Remarks || '') : '', by: e ? String(e.Created_By || '') : '', canEdit: mine && own, mine: mine };
}
/** Saves today's remark of a position into the Daily log entry My day uses (only the Remarks field). */
function apiSaveDayRemark(lineId, text) {
  const u = currentUser_(); ensureSchema_();
  const line = lineOf_(lineId);
  if (!line) throw new Error('Position ' + lineId + ' was not found.');
  if (!onPosition_(u, line)) throw new Error('Only the position’s recruiter, a recruiter tagged on it, a TA Lead or the Head of HR can add its daily remark.');
  const day = ymd_(new Date());
  const remark = clean_(String(text || '')).trim().slice(0, 1000);
  return withLock_(function () {
    const f = dayRemarkEntry_(u, line, day), e = f.entry;
    if (e) {
      if (!isLead_(u) && String(e.Created_By).toLowerCase() !== u.email) throw new Error('A remark for this position and day was logged by ' + String(e.Created_By) + '. Ask a TA Lead to change it.');
      if (!canEditEntry_(u, e)) throw new Error('This entry can be changed only on the day it was saved. Ask a TA Lead or the Head of HR.');
      update_(T.FUNNEL, e.Entry_ID, { Remarks: remark }, u);
    } else {
      if (!remark) return { date: day, text: '', by: '', canEdit: true, mine: true };
      const patch = prepare_(T.FUNNEL, { Line_ID: line.Line_ID, Entry_Date: day, Remarks: remark });
      FUNNEL_METRICS.forEach(function (m) { patch[m] = 0; });
      patch.MRF_No = line.MRF_No;
      patch.Recruiter = f.split ? f.who : (String(line.Recruiter || '').trim() || u.recruiter);
      insert_(T.FUNNEL, patch, u);
    }
    return { date: day, text: remark, by: u.email, canEdit: true, mine: true };
  });
}
/** Entries logged more than once for one position and day: [{keep, extra: [entries]}], earliest first. */
function funnelDuplicates_() {
  const by = {}, lines = {}, from = splitFrom_();
  if (from) readTable_(T.MRF.name).rows.forEach(function (l) { lines[String(l.Line_ID)] = l; });
  readTable_(T.FUNNEL.name).rows.forEach(function (r) {
    if (!r.Entry_ID || FUNNEL_REMOVED_RE_.test(String(r.Remarks || ''))) return;
    const day = ymd_(r.Entry_Date), perPerson = from && day >= from && lineSplit_(lines[String(r.Line_ID)]);   // on a split position the key includes the recruiter (v164)
    const k = String(r.Line_ID) + '|' + day + (perPerson ? '|' + String(r.Recruiter || '').trim().toLowerCase() : '');
    (by[k] = by[k] || []).push(r);
  });
  const out = [];
  Object.keys(by).forEach(function (k) {
    const list = by[k]; if (list.length < 2) return;
    list.sort(function (a, b) { return (a.Created_At instanceof Date ? a.Created_At.getTime() : 0) - (b.Created_At instanceof Date ? b.Created_At.getTime() : 0) || String(a.Entry_ID).localeCompare(String(b.Entry_ID)); });
    out.push({ keep: list[0], extra: list.slice(1) });
  });
  return out;
}
function funnelSame_(a, b) {
  return FUNNEL_METRICS.every(function (m) { return (Number(a[m]) || 0) === (Number(b[m]) || 0); }) && String(a.Remarks || '').trim() === String(b.Remarks || '').trim() && String(a.FB_From_Dept || '') === String(b.FB_From_Dept || '');
}
/** A lead removes the extra copies that are identical to the first entry of the day (counts zeroed, marked, audited; nothing is deleted). Entries with different numbers are left for a person to decide. */
function apiRemoveDuplicateEntries() {
  const u = currentUser_();
  if (!isLead_(u)) throw new Error('Only a TA Lead, the Head of HR or the admin can remove duplicate entries.');
  let removed = 0, left = 0;
  funnelDuplicates_().forEach(function (g) {
    g.extra.forEach(function (e) {
      if (!funnelSame_(g.keep, e)) { left++; return; }
      const p = { Remarks: '[duplicate removed by ' + u.email + ' on ' + ymd_(new Date()) + '; same as ' + g.keep.Entry_ID + ']', FB_From_Dept: '' };
      FUNNEL_METRICS.forEach(function (m) { p[m] = 0; });
      update_(T.FUNNEL, e.Entry_ID, p, u);
      removed++;
    });
  });
  return { removed: removed, left: left };
}

/* ---------------- Candidates ---------------- */

const CAND_LIST_FIELDS = ['Candidate_ID', 'Sr_No', 'Name', 'Position', 'Dept', 'Mobile', 'Email', 'Relevant_Experience', 'Current_CTC',
  'Tech_Result', 'HR_Result', 'CV_Box', 'Sourced_By', 'Source_Channel', 'DOJ', 'Line_ID', 'Possible_Duplicate_Of', 'Created_At', 'CV_File_URL'];

function apiListCandidates() {
  currentUser_(); srSchema_();
  return readTable_(T.CAND.name).rows.map(function (r) {
    const o = {};
    CAND_LIST_FIELDS.forEach(function (k) { o[k] = r[k]; });
    return toClient_(o);
  });
}

function apiGetCandidate(id) { return timed_('apiGetCandidate', apiGetCandidateRun_, arguments); }
function apiGetCandidateRun_(id) {
  currentUser_();
  let r = candRowFast_(id);
  if (!r) r = readTable_(T.CAND.name).rows.filter(function (x) { return x.Candidate_ID === id; })[0];
  if (!r) {
    const a = archivedById_(id);
    if (a) return { Candidate_ID: a.id, Name: a.name, Mobile: a.mobile, Email: a.email, Position: a.position, Dept: a.dept, Relevant_Experience: a.exp,
      Current_Designation: a.designation, HR_Result: a.hr, Sourced_By: a.src, CV_File_URL: a.cv, Last_Activity: a.last, Archived_On: a.on, _archived: 'Yes' };
    throw new Error('Candidate ' + id + ' was not found.');
  }
  const o = toClient_(r); delete o._row;
  try { o.Exp_Years_Text = expYearsText_(r); } catch (e) { }   // v177: the experience as plain years for screening papers (a date-formatted cell is read back correctly)
  try { const d = voiceDncFor_(voiceDncMap_(), r.Mobile); if (d) o._dnc = { why: d.why, when: d.when, by: d.by }; } catch (e) { }
  return o;
}

/**
 * One candidate's sheet row, read by its row number from the cached index instead of reading the whole sheet. The id in the row is
 * checked, so a row that has moved since the index was made falls back to the full read (null here).
 */
function candRowFast_(id) {
  if (_tables[T.CAND.name]) return null;   // the sheet is already in memory in this run
  try {
    const idx = candIndexCached_(); if (!idx) return null;
    const e = idx.filter(function (x) { return x.id === id; })[0]; if (!e || !e.r) return null;
    const sh = sheet_(T.CAND.name), lc = sh.getLastColumn();
    const heads = sh.getRange(1, 1, 1, lc).getValues()[0].map(String), vals = sh.getRange(e.r, 1, 1, lc).getValues()[0];
    const o = { _row: e.r }; heads.forEach(function (h, j) { o[h] = vals[j]; });
    return String(o.Candidate_ID) === id ? o : null;
  } catch (err) { return null; }
}

function normPhone_(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.length === 12 && d.indexOf('91') === 0) d = d.slice(2);
  if (d.length === 11 && d[0] === '0') d = d.slice(1);
  return d;
}

function apiSaveCandidate(data, force) { return once_('apiSaveCandidate', function () { return timed_('apiSaveCandidate', apiSaveCandidateRun_, arguments); }, arguments, !(data && data.Candidate_ID)); }   // v247: a new candidate is written once
function apiSaveCandidateRun_(data, force) {
  const u = currentUser_();
  const patch = prepare_(T.CAND, data);
  if (!patch.Name) throw new Error('Candidate name is required.');
  if (patch.Mobile) {
    patch.Mobile = normPhone_(patch.Mobile);
    if (patch.Mobile.length !== 10) throw new Error('Mobile number must have 10 digits.');
  }
  if (patch.Email) {
    patch.Email = String(patch.Email).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(patch.Email)) throw new Error('That email address does not look right.');
  }
  if (!force) {
    const dups = readTable_(T.CAND.name).rows.filter(function (r) {
      if (r.Candidate_ID === data.Candidate_ID) return false;
      return (patch.Mobile && normPhone_(r.Mobile) === patch.Mobile) || (patch.Email && String(r.Email).toLowerCase() === patch.Email);
    }).map(function (r) { return { id: r.Candidate_ID, name: r.Name, position: r.Position, hr: r.HR_Result }; });
    archiveIndex_().forEach(function (a) {
      if (a.id === data.Candidate_ID) return;
      if ((patch.Mobile && a.mobile === patch.Mobile) || (patch.Email && a.email === patch.Email)) dups.push({ id: a.id, name: a.name, position: a.position, hr: a.hr, archived: true, last: a.last });
    });
    if (dups.length) return { duplicates: dups };
  }
  if (patch.Line_ID) {   // attaching a candidate to a position needs the right to edit that position
    const was = data.Candidate_ID ? readTable_(T.CAND.name).rows.filter(function (r) { return r.Candidate_ID === data.Candidate_ID; })[0] : null;
    if (!was || String(was.Line_ID || '') !== String(patch.Line_ID)) requireOnPosition_(u, patch.Line_ID);
  }
  guardCandidatePipelineFields_(patch, data.Candidate_ID ? readTable_(T.CAND.name).rows.filter(function (r) { return r.Candidate_ID === data.Candidate_ID; })[0] : null, u);
  const rec = data.Candidate_ID ? update_(T.CAND, data.Candidate_ID, patch, u) : insert_(T.CAND, Object.assign({ Sourced_By: u.recruiter }, patch), u);
  if (rec.Line_ID) ensureApp_(rec, u);
  if (data._parsed && typeof data._parsed === 'object') {
    const saved = {}; PARSE_FIELDS_.forEach(function (k) { saved[k] = rec[k] instanceof Date ? ymd_(rec[k]) : rec[k]; });
    logParse_(rec.Candidate_ID, data._parsed, saved, data._parseFile, data._parseChars, u);
  }
  if (data._profile && typeof data._profile === 'object') {
    try { const pr = cvProfileClean_(data._profile); if (pr.employment.length || pr.education.length || pr.skills.length) { withLock_(function () { profileWrite_(rec.Candidate_ID, pr, 'CV: ' + String(data._parseFile || 'file').slice(0, 100), false, u); }); } }
    catch (e) { console.error('CV profile save: ' + e); }
  }
  const o = toClient_(rec); delete o._row;
  return { saved: o };
}

/** Saves a CV into the CV folder and links it to the candidate. Max ~10 MB per file. */
function apiUploadCv(candidateId, fileName, mimeType, base64) { return once_('apiUploadCv', apiUploadCvRun_, arguments); }   // v247
function apiUploadCvRun_(candidateId, fileName, mimeType, base64) {
  const u = currentUser_();
  const folderId = settings_().CV_FOLDER_ID;
  if (!folderId) throw new Error('CV folder is not set. Ask the admin to run setup().');
  const cand = readTable_(T.CAND.name).rows.filter(function (r) { return r.Candidate_ID === candidateId; })[0];
  if (!cand) throw new Error('Save the candidate before uploading a CV.');
  const allowed = ['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/jpeg', 'image/png'];
  if (allowed.indexOf(mimeType) < 0) throw new Error('Upload the CV as PDF, Word, JPG or PNG.');
  const ext = (fileName.match(/\.[a-z0-9]+$/i) || [''])[0];
  const safeName = candidateId + '_' + String(cand.Name).replace(/[^\w]+/g, '_') + '_' + fmt_(new Date(), TZ, 'yyyyMMdd') + ext;
  const blob = Utilities.newBlob(Utilities.base64Decode(base64), mimeType, safeName);
  const file = DriveApp.getFolderById(folderId).createFile(blob);
  try { histCvRecord_(u, candidateId, file.getUrl(), fileName, String(cand.CV_File_URL || ''), 'Uploaded'); } catch (e) { console.error('CV version not recorded: ' + e); }
  update_(T.CAND, candidateId, { CV_File_URL: file.getUrl() }, u);
  return file.getUrl();
}

function cvFileId_(url) {
  const m = String(url || '').match(/\/d\/([\w-]{20,})/) || String(url || '').match(/[?&]id=([\w-]{20,})/);
  return m ? m[1] : '';
}

/**
 * Returns the candidate's CV as base64 so the app can show it inside the page.
 * The file is read with the signed-in user's own Drive access, so it works no
 * matter which Google account the browser opens Drive links with.
 */
function apiGetCv(candidateId) {
  currentUser_();
  const cand = readTable_(T.CAND.name).rows.filter(function (r) { return r.Candidate_ID === candidateId; })[0];
  if (!cand || !cand.CV_File_URL) throw new Error('No CV has been uploaded for this candidate yet.');
  const id = cvFileId_(cand.CV_File_URL);
  if (!id) throw new Error('The CV link on this record is not a Google Drive file link.');
  let file;
  try { file = DriveApp.getFileById(id); }
  catch (e) { throw new Error('You do not have access to this CV file. Ask the CRM admin to run shareWithTeam.'); }
  const blob = file.getBlob();
  if (blob.getBytes().length > 15 * 1024 * 1024) throw new Error('This CV is larger than 15 MB. Open it from Drive instead.');
  return { name: file.getName(), mime: blob.getContentType(), b64: Utilities.base64Encode(blob.getBytes()), url: file.getUrl() };
}

/* ---------------- Panel availability ---------------- */

function apiListPanel() {
  currentUser_(); ensureSchema_();
  return readTable_(T.PANEL.name).rows.map(function (r) {
    const o = toClient_(r); delete o._row;
    o.Kind = panelKind_(r); o.To_Date = ymd_(r.To_Date) || o.Date;
    o.Days = o.Kind === 'Full days' && o.Date ? daysBetween_(o.Date, o.To_Date) + 1 : 1;
    return o;
  }).sort(function (a, b) { return a.Date < b.Date ? 1 : -1; });
}

/** Full days (leave, one or more days) or part of a day (a time slot). Older entries with a time are part of a day. */
function panelKind_(r) { return String(r.Kind || '') || ((r.From_Time || r.To_Time) ? 'Part of a day' : 'Full days'); }
function hhmm_(v) { if (v instanceof Date) return fmt_(v, TZ, 'HH:mm'); const m = String(v || '').match(/(\d{1,2}):(\d{2})/); return m ? ('0' + m[1]).slice(-2) + ':' + m[2] : ''; }

function apiSavePanel(data) {
  const u = currentUser_(); ensureSchema_();
  const patch = prepare_(T.PANEL, data);
  if (!patch.Panel_Member || !patch.Date) throw new Error('Panel member and date are required.');
  patch.Kind = data.Kind === 'Part of a day' ? 'Part of a day' : 'Full days';
  if (patch.Kind === 'Full days') {
    if (!patch.To_Date) patch.To_Date = patch.Date;
    if (ymd_(patch.To_Date) < ymd_(patch.Date)) throw new Error('The last day cannot be before the first day.');
    if (daysBetween_(ymd_(patch.Date), ymd_(patch.To_Date)) > 90) throw new Error('One entry can cover at most 90 days. Add another entry for a longer absence.');
    patch.From_Time = ''; patch.To_Time = '';
  } else {
    patch.To_Date = patch.Date;
    const f = hhmm_(patch.From_Time), t = hhmm_(patch.To_Time);
    if (f && t && t <= f) throw new Error('The end time must be after the start time.');
  }
  const rec = data.Entry_ID ? update_(T.PANEL, data.Entry_ID, patch, u) : insert_(T.PANEL, patch, u);
  const o = toClient_(rec); delete o._row; return o;
}

/**
 * Panel members who are logged as unavailable on a date (and, for part-day entries, at an overlapping time).
 * names: panel member names; start/end: 'HH:mm' (optional).
 */
function panelConflicts_(names, date, start, end) {
  const want = {}; names.forEach(function (n) { want[panelKey_(n)] = n; });
  const out = [];
  readTable_(T.PANEL.name).rows.forEach(function (r) {
    if (String(r.Availability_Status || 'Unavailable') !== 'Unavailable') return;
    const who = want[panelKey_(r.Panel_Member)]; if (!who) return;
    const from = ymd_(r.Date), to = ymd_(r.To_Date) || from, kind = panelKind_(r);
    if (!from || date < from || date > to) return;
    if (kind === 'Part of a day' && start) {
      const f = hhmm_(r.From_Time), t = hhmm_(r.To_Time);
      if (f && t && !(start < t && (end || start) > f)) return;
    }
    out.push({ member: who, from: from, to: to, kind: kind, time: kind === 'Part of a day' ? (hhmm_(r.From_Time) + (r.To_Time ? '\u2013' + hhmm_(r.To_Time) : '')) : '', reason: String(r.Reason || '') });
  });
  return out;
}
function panelConflictText_(c) {
  const d = function (x) { return fmt_(parseYmd_(x), TZ, 'd MMM'); };
  return c.member + ' is unavailable ' + (c.kind === 'Full days' ? (c.from === c.to ? 'on ' + d(c.from) : 'from ' + d(c.from) + ' to ' + d(c.to)) : 'on ' + d(c.from) + (c.time ? ' (' + c.time + ')' : '')) + (c.reason ? ': ' + c.reason : '');
}

/* ---------------- Dashboard ---------------- */

/** Full dashboard calculation. Called only by the snapshot builder in Dashboard.gs, never on page load. */
function computeDashboard_() {
  const ctx = tatContext_();
  const lines = readTable_(T.MRF.name).rows.map(function (l) { return orgTat_(Object.assign({}, l, computeTat_(l, ctx))); });
  const today = ctx.today, monthKey = today.slice(0, 7);
  const since30 = fmt_(new Date(Date.now() - 30 * 86400000), TZ, 'yyyy-MM-dd');
  const since180 = fmt_(new Date(Date.now() - 180 * 86400000), TZ, 'yyyy-MM-dd');

  const k = { open: 0, offered: 0, overdue: 0, atRisk: 0, joinedMonth: 0, achieved180: 0, closed180: 0, backouts180: 0 };
  const byRec = {}, boByLine = backoutsByLine_(lines, readTable_(T.APP.name).rows);
  lines.forEach(function (l) {
    const s = l.Position_Status, r = String(l.Recruiter || 'Unassigned');
    const b = byRec[r] = byRec[r] || { recruiter: r, open: 0, offered: 0, overdue: 0, joined30: 0, cv30: 0, interviews30: 0, selected30: 0 };
    if (s === 'Open') { k.open++; b.open++; }
    if (s === 'Offered') { k.offered++; b.offered++; }
    if (l.TAT_Result === 'Overdue') { k.overdue++; b.overdue++; }
    if (l.TAT_Result === 'At risk') k.atRisk++;
    const doj = ymd_(l.Actual_DOJ);
    if (doj && doj.slice(0, 7) === monthKey) k.joinedMonth++;
    if (doj && doj >= since30) b.joined30++;
    const end = ymd_(l.TAT_End_Date);
    if (s === 'Closed' && end >= since180) { k.closed180++; if (l.TAT_Result === 'Achieved') k.achieved180++; }
    (boByLine[String(l.Line_ID)] || []).forEach(function (e) { if (e.date >= since180) k.backouts180++; });
    posTaggedCredits_(l).forEach(function (cr) {   // split credit (v164): a tagged recruiter's own view; the totals above count the position once
      const tb = byRec[cr.name] = byRec[cr.name] || { recruiter: cr.name, open: 0, offered: 0, overdue: 0, joined30: 0, cv30: 0, interviews30: 0, selected30: 0 };
      if (s === 'Open') tb.open++;
      if (s === 'Offered') tb.offered++;
      if (l.TAT_Result === 'Overdue') tb.overdue++;
      if (doj && doj >= since30) tb.joined30++;
    });
  });

  const funnel = {}; STAGES.forEach(function (k) { funnel[k] = 0; });   // the Pipeline stages, from the switch-over
  const cut = cutover_(), todayYmd = ymd_(new Date());
  readTableFrom_(T.FUNNEL.name, 'Entry_Date', since30).rows.forEach(function (f) {   // only the last 30 days are read, not the whole log
    const day = ymd_(f.Entry_Date);
    if (day < since30) return;
    const typedM = typedMetrics_(day);
    if (day >= cut && typedM.indexOf('CV_Sourced') >= 0) funnel.Sourced += Number(f.CV_Sourced) || 0;   // typed CVs sourced until the funnel start date
    const b = byRec[String(f.Recruiter)];
    if (b) {
      if (typedM.indexOf('CV_Sourced') >= 0) b.cv30 += Number(f.CV_Sourced) || 0;
      if (typedM.indexOf('Interviews_Done') >= 0) b.interviews30 += Number(f.Interviews_Done) || 0;
      if (typedM.indexOf('Selected_Final') >= 0) b.selected30 += Number(f.Selected_Final) || 0;
    }
  });
  if (todayYmd >= cut) {
    pipelineEvents_(since30 > cut ? since30 : cut, todayYmd).forEach(function (ev) {
      if (derivedMetrics_(ev.day).indexOf(ev.metric) < 0) return;   // CVs sourced / reviewed stay typed before the funnel start date
      if (funnel[ev.metric] !== undefined) funnel[ev.metric]++;
      const b = byRec[ev.recruiter];
      if (b && ev.metric === 'Sourced') b.cv30++;
      if (b && (ev.metric === 'Technical' || ev.metric === 'HR')) b.interviews30++;
    });
  }

  const watch = lines.filter(function (l) { return l.Position_Status === 'Open' || l.Position_Status === 'Offered'; })
    .map(function (l) {
      return toClient_({ Line_ID: l.Line_ID, MRF_No: l.MRF_No, Position: l.Position, Grade: l.Grade, Reporting_Level: l.Reporting_Level, Dept: l.Dept, Recruiter: l.Recruiter,
        Position_Status: l.Position_Status, Days_Taken: l.Days_Taken, Final_TAT: l.Final_TAT, TAT_Result: l.TAT_Result, EDOJ: l.EDOJ });
    })
    .sort(function (a, b) { return (b.Days_Taken / b.Final_TAT) - (a.Days_Taken / a.Final_TAT); });

  return {
    kpi: k,
    tatPct: k.closed180 ? Math.round(100 * k.achieved180 / k.closed180) : null,
    funnel: funnel,
    recruiters: Object.keys(byRec).map(function (r) { return byRec[r]; })
      .filter(function (b) { return b.open + b.offered + b.joined30 + b.cv30 > 0; })
      .sort(function (a, b) { return (b.open + b.offered) - (a.open + a.offered); }),
    watch: watch.slice(0, 12)
  };
}

/* ---------------- Admin ---------------- */

/** Rewrites stored TAT columns for every line (also runs nightly). */
function apiRecomputeAll() {
  requireAdmin_(currentUser_());
  dropTableCache_(); _tables = {};
  if (typeof daySnapDropAll_ === 'function') daySnapDropAll_();
  return recomputeAllTat_();
}

function recomputeAllTat_() {
  return withLock_(function () {
    const t = readTable_(T.MRF.name, true);
    const ctx = tatContext_();
    const cols = ['Position_Status', 'Standard_TAT', 'Exemption_Days', 'Final_TAT', 'TAT_End_Date', 'Days_Taken', 'TAT_Result'];
    const idx = cols.map(function (c) { return t.headers.indexOf(c); });
    const first = Math.min.apply(null, idx), last = Math.max.apply(null, idx);
    const range = t.sheet.getRange(2, first + 1, t.sheet.getLastRow() - 1, last - first + 1);
    const block = range.getValues();
    const byRow = {};
    t.rows.forEach(function (l) { byRow[l._row] = l; });
    block.forEach(function (rowVals, i) {
      const l = byRow[i + 2]; if (!l) return;
      const c = computeTat_(l, ctx);
      cols.forEach(function (col, j) { rowVals[idx[j] - first] = c[col]; });
    });
    range.setValues(block);
    dropStale_(T.MRF.name);
    return t.rows.length;
  });
}

/** Nightly job installed by setup(): keeps TAT columns in the sheet current for anyone reading it directly. */
function nightlyJob() {
  requireEditorOrAdmin_();
  runStep_('nightly', 'schema', function () { ensureSchema_(); });
  runStep_('nightly', 'backup', function () { backupDb_(); });
  runStep_('nightly', 'bgv folders', function () { bgvSyncFolders_(); });
  runStep_('nightly', 'recalculate TAT', function () { recomputeAllTat_(); });
  _tables = {};
  runStep_('nightly', 'dashboard snapshot', function () { buildSnapshot_('nightly refresh'); });
  jobDone_('nightly');
}
