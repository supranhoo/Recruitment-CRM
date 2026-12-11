/**
 * Daily recruiter summary: what each recruiter did on a given day.
 * Combines the recruiter's own note and task list (Daily_Summary), their activity
 * counts per position (Daily_Funnel), offers and joinings (MRF), candidates added,
 * and the changes they made in the app (Audit_Log).
 */
/*
 * The funnel. From the switch-over date every column of the Daily review is a stage of the Pipeline, with the Pipeline's
 * own names, counted from the stage history with the candidates behind each number. CV received (Sourced) is typed in
 * the Daily log only until the funnel start date (Settings -> PIPELINE_FUNNEL_V2) and counted from the pipeline after it.
 * Days before the switch-over keep the typed Daily-log columns, shown as they were entered.
 */
const LEGACY_DAY_STAGES = ['CV_Sourced', 'CV_Reviewed', 'HR_1st_Round', 'CV_Shared_Dept', 'Shortlisted_Dept', 'Interviews_Done', 'Selected_Final', 'Offers', 'Joined'];
function scorecardDerived_(date) { return String(date) >= cutover_(); }
/** The columns of a day's funnel: the Pipeline stages from the switch-over, the typed columns before it. */
function dayStagesFor_(date) { return scorecardDerived_(date) ? STAGES.slice() : LEGACY_DAY_STAGES.slice(); }
/** First day on which CVs received (Sourced) are counted from the pipeline (never before the switch-over). */
function funnelV2_() {
  const v = ymd_(settings_().PIPELINE_FUNNEL_V2) || String(settings_().PIPELINE_FUNNEL_V2 || '').slice(0, 10) || '2026-11-01';
  const c = cutover_();
  return v < c ? c : v;
}
/** The funnel columns counted from the pipeline on a day: every stage from the switch-over, except CV received before the funnel start date. */
function derivedMetrics_(day) {
  const d = String(day);
  if (d < cutover_()) return [];
  return d >= funnelV2_() ? STAGES.slice() : STAGES.filter(function (k) { return k !== 'Sourced'; });
}
/** The Daily-log columns still typed by the recruiter on a day. */
function typedMetrics_(day) {
  const d = String(day);
  if (d < cutover_()) return FUNNEL_METRICS.slice();
  return d >= funnelV2_() ? [] : ['CV_Sourced', 'CV_Reviewed'];
}
/**
 * Credits for one history row: [{metric, si}] where the metric is a Pipeline stage and si its index (a later backward move
 * past it cancels the credit). Moving forward credits every stage the card passes (a card jumping from Sourced to Technical
 * also counts at Screened, Shared and Dept confirmed), and a stage counts once per card. On the fast-track route only the
 * fast-track stages count. fi = index of the stage the card was at before (-1 for a new card).
 */
function pipelineCredits_(h, fast) {
  const o = String(h.Outcome || ''), to = String(h.To_Stage || ''), from = String(h.From_Stage || '');
  if (String(h.Changed_By) === 'migration' || /^(Reconciled|Moved|Unlinked|Removed)$/.test(o)) return [];
  if (o === 'Backout') return [{ metric: 'Backouts', si: -1 }];
  if (/switch-over check/i.test(String(h.Note || '')) && from === '') return [];   // a card added only to match the old records is not new activity
  const fi = STAGES.indexOf(from), ti = STAGES.indexOf(to);
  if (ti < 0 || from === to) return [];
  const out = [];
  for (let si = fi + 1; si <= ti; si++) {
    if (fast && FAST_STAGES_.indexOf(STAGES[si]) < 0) continue;
    if (STAGES[si] === 'HR' && si !== ti) continue;   // the HR interview is optional: it counts only for the move that goes into it, never for a card that jumps over it
    out.push({ metric: STAGES[si], si: si });
  }
  return out;
}
/**
 * Department feedback and remarks read from the Pipeline (v267), per day, position and recruiter, for days from the switch-over.
 * Feedback: Yes = a card was confirmed by the department that day; No = a card was rejected while it waited at Shared that day; Pending = shared
 * CVs still waiting at the end of the day. The strongest wins (Yes, then No, then Pending). Notes: the notes written on the day's card moves and
 * status changes, each prefixed with the candidate. Returns { 'day|line|recruiter': { day, line, recruiter, mrf, fb, notes: [] } }.
 */
function pipelineDeptFeedback_(from, to) {
  const start = cutover_(), out = {};
  if (to < start) return out;
  const lines = {}; readTable_(T.MRF.name).rows.forEach(function (l) { lines[l.Line_ID] = l; });
  const appRow = {}, removed = {}; readTable_(T.APP.name).rows.forEach(function (a) { appRow[a.App_ID] = a; if (String(a.Status) === 'Removed') removed[a.App_ID] = true; });
  const who = function (h) { const l = lines[h.Line_ID] || {}; return String(cardCredit_(l, appRow[h.App_ID]) || h.Recruiter || ''); };
  const slot = function (day, h) {
    const k = day + '|' + h.Line_ID + '|' + who(h);
    return out[k] = out[k] || { day: day, line: String(h.Line_ID), recruiter: who(h), mrf: String((lines[h.Line_ID] || {}).MRF_No || ''), fb: '', notes: [] };
  };
  const rank = { Yes: 3, No: 2, Pending: 1 };
  const setFb = function (g, v) { if ((rank[v] || 0) > (rank[g.fb] || 0)) g.fb = v; };
  const shared = {}, closed = {}, rows = readTableFrom_(T.HIST.name, 'Changed_At', start).rows.filter(function (h) {
    const d = ymd_(h.Changed_At); return d && d >= start && d <= to && !removed[h.App_ID] && String(h.Changed_By) !== 'migration';
  }).sort(function (a, b) { return (a.Changed_At instanceof Date ? a.Changed_At.getTime() : 0) - (b.Changed_At instanceof Date ? b.Changed_At.getTime() : 0); });
  const si = function (x) { return STAGES.indexOf(String(x)); }, ci = STAGES.indexOf('Confirmed'), shi = STAGES.indexOf('Shared');
  const sys = /^(Reconciled|Moved|Unlinked|Removed)$/, skip = /switch-over check|^Added to pipeline$|^Created from existing candidate record$/i;
  const ids = {}, noted = [];
  rows.forEach(function (h) {
    const d = ymd_(h.Changed_At), app = String(h.App_ID), o = String(h.Outcome || ''), f = si(h.From_Stage), t = si(h.To_Stage);
    if (sys.test(o)) return;
    if (f >= 0 && t >= 0 && t < f) { if (t < shi) delete shared[app]; if (t < ci) delete closed[app]; return; }   // a backward move undoes the later facts
    if (t >= shi && f < shi && shared[app] === undefined) shared[app] = d;
    if (t >= ci && f < ci && f >= 0 && closed[app] === undefined) { closed[app] = { day: d, how: 'Yes', h: h }; }
    if (['Rejected', 'On hold', 'Withdrawn'].indexOf(o) >= 0 && closed[app] === undefined && f === t && t >= shi && t < ci) closed[app] = { day: d, how: o === 'Rejected' ? 'No' : 'Closed', h: h };   // turned down while waiting at Shared; a hold or withdrawal only ends the wait
    const note = String(h.Note || '').trim();
    if (d >= from && note && !skip.test(note)) { ids[h.Candidate_ID] = true; noted.push({ d: d, h: h, note: note, o: o }); }
  });
  Object.keys(closed).forEach(function (app) { const c = closed[app]; if (c.how !== 'Closed' && c.day >= from && c.day <= to) setFb(slot(c.day, c.h), c.how); });
  const names = candNamesSlim_(Object.keys(ids));
  noted.forEach(function (n) { const c = names[n.h.Candidate_ID] || {}; slot(n.d, n.h).notes.push((c.Name || n.h.Candidate_ID) + (n.o ? ' (' + n.o + ')' : '') + ': ' + n.note); });
  // Pending: shared on or before the day, and not yet confirmed or turned down by the end of that day
  const days = []; for (let d = from; d <= to; d = ymd_(new Date(parseYmd_(d).getTime() + 86400000))) days.push(d);
  Object.keys(shared).forEach(function (app) {
    const h = { Line_ID: (appRow[app] || {}).Line_ID, App_ID: app, Recruiter: (appRow[app] || {}).Recruiter };
    if (!h.Line_ID) return;
    const ln = lines[h.Line_ID]; if (!ln) return;
    days.forEach(function (d) {
      if (shared[app] > d || (closed[app] && closed[app].day <= d)) return;
      if (['Open', 'Offered'].indexOf(statusAsOf_(ln, d)) < 0) return;   // v271: a position that is closed, replaced, on hold or not needed that day is not waiting for anyone
      setFb(slot(d, h), 'Pending');
    });
  });
  Object.keys(out).forEach(function (k) { const g = out[k]; if (!g.fb && !g.notes.length) delete out[k]; });
  return out;
}

/**
 * Scorecard events between two dates (inclusive), credited to the position's recruiter (the position's current
 * recruiter, as in the Daily review and the moves list). Cards removed as linked in error (or at the switch-over clean-up) count
 * for nothing. A backward move by the head never counts, and it cancels the earlier credits it undid (even on earlier days).
 * History is read from the switch-over date so "once per card" holds even when the range is a single day.
 */
function pipelineEvents_(from, to) {
  const start = cutover_();
  const lines = {}; readTable_(T.MRF.name).rows.forEach(function (l) { lines[l.Line_ID] = l; });
  const removed = {}, appRow = {}; readTable_(T.APP.name).rows.forEach(function (a) { appRow[a.App_ID] = a; if (String(a.Status) === 'Removed') removed[a.App_ID] = true; });
  const rows = readTableFrom_(T.HIST.name, 'Changed_At', start).rows.filter(function (h) { const d = ymd_(h.Changed_At); return d && d >= start && !removed[h.App_ID]; })
    .sort(function (a, b) { return (a.Changed_At instanceof Date ? a.Changed_At.getTime() : 0) - (b.Changed_At instanceof Date ? b.Changed_At.getTime() : 0); });
  const all = [], byApp = {}, seen = {}, fastOf = {};
  const isFastLine = function (id) { return id in fastOf ? fastOf[id] : (fastOf[id] = isFast_(lines[id])); };
  rows.forEach(function (h) {
    const fi = STAGES.indexOf(String(h.From_Stage)), ti = STAGES.indexOf(String(h.To_Stage));
    const app = String(h.App_ID), mine = byApp[app] = byApp[app] || [], got = seen[app] = seen[app] || {};
    if (fi >= 0 && ti >= 0 && ti < fi) {
      mine.forEach(function (ev) { if (!ev.void && ev.si > ti) { ev.void = true; delete got[ev.metric]; } });
      return;
    }
    pipelineCredits_(h, isFastLine(h.Line_ID)).forEach(function (c) {
      if (c.metric !== 'Backouts' && got[c.metric]) return;   // once per card
      const l = lines[h.Line_ID] || {};
      const ev = { day: ymd_(h.Changed_At), metric: c.metric, si: c.si, stage: String(h.To_Stage), recruiter: String(cardCredit_(l, appRow[app]) || h.Recruiter || ''), line: String(h.Line_ID), app: app,
        cand: String(h.Candidate_ID), position: String(l.Position || ''), mrf: String(l.MRF_No || ''), dept: String(l.Dept || ''),
        grade: String(l.Grade || ''), rl: rlName_(l.Reporting_Level), outcome: String(h.Outcome || ''), time: fmt_(h.Changed_At, TZ, 'HH:mm'),
        remark: c.metric === 'Docs' && String(h.To_Stage) === 'Docs' ? String(h.Note || '').trim() : '' };   // the remarks typed when the documents were verified
      if (c.metric !== 'Backouts') got[c.metric] = true;
      all.push(ev); mine.push(ev);
    });
  });
  const live = all.filter(function (ev) { return !ev.void && ev.day >= from && ev.day <= to; });
  const cands = candNamesSlim_(live.map(function (ev) { return ev.cand; }));   // v228: only the name is used, so take it from the candidate index when it is cached instead of reading the whole Candidates sheet
  live.forEach(function (ev) { const c = cands[ev.cand] || {}; ev.name = String(c.Name || ev.cand); });
  return live;
}

function recruiterByEmail_() {
  const map = {};
  readTable_('Users').rows.forEach(function (r) {
    if (r.Email) map[String(r.Email).trim().toLowerCase()] = String(r.Recruiter_Name || r.Name).trim();
  });
  return map;
}

/**
 * v226: the interviews of a day, per recruiter: held or booked that day, entered after they were held (shown on the day they were keyed in as well), and results
 * recorded that day for a round held earlier. Technical, HR / final and further rounds. Read only; no figure of the review uses it.
 */
function dayInterviews_(date, get, lineById) {
  const ints = readTable_(T.INT.name).rows;
  if (!ints.length) return;
  const now = Date.now(), pick = [];
  // v228: first the interviews that belong to the day (the Interviews sheet is small); nothing else is read for a day with none
  ints.forEach(function (i) {
    const st = String(i.Status || '');
    if (['Scheduled', 'Panel unavailable', 'Held'].indexOf(st) < 0) return;
    const startDay = ymd_(i.Start), hist = String(i.Historic) === 'Yes', further = String(i.Round) === 'Further';
    const tags = [];
    if (startDay === date) tags.push('On the day');
    if (hist && ymd_(i.Created_At) === date && startDay && startDay < date) tags.push('Entered late');
    if (!hist && further && String(i.Result || '') && ymd_(i.Result_On) === date && startDay && startDay < date) tags.push('Result recorded');
    if (tags.length) pick.push({ i: i, st: st, startDay: startDay, hist: hist, further: further, tags: tags });
  });
  if (!pick.length) return;
  const apps = {}; readTable_(T.APP.name).rows.forEach(function (a) { apps[a.App_ID] = a; });
  let candAll = null; const memo = {};
  const candOf = function (id) {   // one row from the candidate index; the whole sheet only if the index is not cached
    if (memo[id] !== undefined) return memo[id];
    let c = null; try { c = candRowFast_(String(id)); } catch (e) { c = null; }
    if (!c) { if (!candAll) { candAll = {}; readTable_(T.CAND.name).rows.forEach(function (x) { candAll[x.Candidate_ID] = x; }); } c = candAll[id] || null; }
    return (memo[id] = c || {});
  };
  const byEmail = recruiterByEmail_();
  pick.forEach(function (p) {
    const i = p.i, a = apps[i.App_ID], l = lineById[i.Line_ID]; if (!a || !l) return;
    if (p.st !== 'Held' && String(a.Status) !== 'Active') return;   // v272: a card that left Active has no interview waiting for a result
    const c = candOf(a.Candidate_ID), pre = String(i.Round) === 'HR' ? 'HR' : 'Tech';
    const result = p.further ? String(i.Result || '') : (ymd_(c[pre + '_Interview_Date']) === p.startDay ? String(c[pre + '_Result'] || '') : '');
    const endMs = ms_(i.Start) + (Number(i.Duration_Min) || 60) * 60000;
    const state = (p.st === 'Held' || result) ? 'Held' : endMs < now ? 'Result due' : p.st === 'Panel unavailable' ? 'Panel unavailable' : 'Booked';
    const r = get(cardCredit_(l, a) || i.Recruiter || l.Recruiter); if (!r) return;
    if (p.further) {   // v227: the position has a row for the day, and it counts as having activity, so its Technical detail can be opened
      const g = r.byPosition[i.Line_ID] = r.byPosition[i.Line_ID] || { line: String(i.Line_ID), mrf: String(l.MRF_No || ''), position: String(l.Position || ''), dept: String(l.Dept || ''), grade: String(l.Grade || ''), rl: rlName_(l.Reporting_Level), remarks: [] };
      g.noActivity = false; g.rounds = (g.rounds || 0) + 1;
    }
    r.interviews.push({ id: String(i.Interview_ID), line: String(i.Line_ID), mrf: String(l.MRF_No || ''), position: String(l.Position || ''), dept: String(l.Dept || ''),
      name: String(c.Name || ''), round: p.further ? String(i.Round_Label || 'Further round') : String(i.Round) === 'HR' ? 'HR / final' : 'Technical', further: p.further,
      start: ms_(i.Start), startText: fmt_(i.Start, TZ, 'd MMM, HH:mm'), startDay: p.startDay, mode: String(i.Mode || ''), panel: String(i.Panel || ''), state: state, result: result,
      resultBy: String(i.Result_By || ''), note: String(i.Result_Note || ''), historic: p.hist, enteredBy: p.hist ? (byEmail[String(i.Created_By).toLowerCase()] || String(i.Created_By)) : '',
      enteredOn: p.hist ? ymd_(i.Created_At) : '', tags: p.tags });
  });
}

function dayData_(date, onlyRecruiter) {
  const byEmail = recruiterByEmail_();
  const lines = readTable_(T.MRF.name).rows;
  const lineById = {};
  lines.forEach(function (l) { lineById[l.Line_ID] = l; });
  const stages = dayStagesFor_(date);
  const recs = {};
  const blank = function (name) {
    const f = {}; stages.forEach(function (k) { f[k] = 0; });
    return { recruiter: name, overview: '', tasks: [], summaryId: '', updatedAt: '', funnel: f, backouts: 0,
      byPosition: {}, work: {}, candidates: [], offers: [], joined: [], people: {}, interviews: [] };
  };
  const get = function (name) {
    name = String(name || 'Unassigned').trim() || 'Unassigned';
    if (onlyRecruiter && name.toLowerCase() !== onlyRecruiter.toLowerCase()) return null;
    return recs[name] = recs[name] || blank(name);
  };
  readTable_('M_Recruiters').rows.forEach(function (r) { if (String(r.Active) !== 'No') get(r.Recruiter); });

  const derived = scorecardDerived_(date), typedM = typedMetrics_(date), dm = derivedMetrics_(date);
  readTableFrom_(T.FUNNEL.name, 'Entry_Date', date).rows.forEach(function (e) {
    if (ymd_(e.Entry_Date) !== date) return;
    const r = get(e.Recruiter); if (!r) return;
    const l = lineById[e.Line_ID] || {};
    const g = r.byPosition[e.Line_ID] = r.byPosition[e.Line_ID] || { line: e.Line_ID, mrf: String(e.MRF_No || l.MRF_No || ''),
      position: String(l.Position || ''), dept: String(l.Dept || ''), grade: String(l.Grade || ''), rl: rlName_(l.Reporting_Level), remarks: [] };
    typedM.forEach(function (m) {
      const k = derived ? (m === 'CV_Sourced' ? 'Sourced' : '') : m;   // from the switch-over the typed CV count is the Pipeline's CV received column; typed CVs reviewed has no stage
      if (!k) return;
      const n = Number(e[m]) || 0;
      g[k] = (g[k] || 0) + n; r.funnel[k] += n;
    });
    if (e.Remarks) g.remarks.push(String(e.Remarks));
    if (e.FB_From_Dept) (g.feedback = g.feedback || []).push(String(e.FB_From_Dept));
  });

  if (derived) {
    pipelineEvents_(date, date).forEach(function (ev) {
      if (ev.metric !== 'Backouts' && dm.indexOf(ev.metric) < 0) return;   // CV received stays typed until the funnel start date
      const r = get(ev.recruiter); if (!r) return;
      (r.people[ev.metric] = r.people[ev.metric] || []).push({ name: ev.name, position: ev.position, mrf: ev.mrf, line: ev.line, app: ev.app, outcome: ev.outcome, time: ev.time, remark: ev.remark || '' });
      if (ev.metric === 'Backouts') { r.backouts++; return; }
      r.funnel[ev.metric]++;
      const g = r.byPosition[ev.line] = r.byPosition[ev.line] || { line: ev.line, mrf: ev.mrf, position: ev.position, dept: ev.dept, grade: ev.grade, remarks: [] };
      g[ev.metric] = (g[ev.metric] || 0) + 1;
      if (ev.remark) g.remarks.push('Documents verified, ' + ev.name + ': ' + ev.remark);
      const brief = { line: ev.line, mrf: ev.mrf, position: ev.position, dept: ev.dept, name: ev.name };
      if (ev.metric === 'Offer') r.offers.push(brief);
      if (ev.metric === 'Joined') r.joined.push(brief);
    });
  } else {
    lines.forEach(function (l) {
      const r = get(l.Recruiter); if (!r) return;
      const brief = { line: l.Line_ID, mrf: String(l.MRF_No), position: String(l.Position), dept: String(l.Dept) };
      if (ymd_(l.Offer_Date) === date) { r.funnel.Offers++; r.offers.push(brief); }
      if (ymd_(l.Actual_DOJ) === date) { r.funnel.Joined++; r.joined.push(brief); }
    });
    backoutEvents_(date, date).forEach(function (e) { const r = get(e.recruiter); if (r) r.backouts++; });
  }

  if (derived) {   // v267: the department's feedback and the remarks the Pipeline already holds; what a recruiter typed wins
    const df = pipelineDeptFeedback_(date, date);
    Object.keys(df).forEach(function (k) {
      const d = df[k], r = get(d.recruiter); if (!r) return;
      const l = lineById[d.line] || {};
      if (!r.byPosition[d.line] && d.fb === 'Pending' && !d.notes.length && ['Open', 'Offered'].indexOf(statusAsOf_(l, date)) < 0) return;   // v271: waiting alone never adds a position that is not open that day
      const g = r.byPosition[d.line] = r.byPosition[d.line] || { line: d.line, mrf: d.mrf, position: String(l.Position || ''), dept: String(l.Dept || ''), grade: String(l.Grade || ''), rl: rlName_(l.Reporting_Level), remarks: [] };
      if (d.fb && !(g.feedback && g.feedback.length)) { g.feedback = [d.fb]; g.feedbackFrom = 'pipeline'; }
      d.notes.forEach(function (n) { g.remarks.push(n); });
    });
  }

  readTableFrom_(T.CAND.name, 'Created_At', date).rows.forEach(function (c) {
    if (ymd_(c.Created_At) !== date || String(c.Created_By) === 'migration') return;
    const r = get(byEmail[String(c.Created_By).toLowerCase()] || c.Sourced_By); if (!r) return;
    r.candidates.push({ id: c.Candidate_ID, name: String(c.Name), position: String(c.Position || '') });
  });

  const label = function (a) {
    const s = String(a.Sheet), act = String(a.Action), f = String(a.Field), nv = String(a.New_Value);
    if (s === T.CAND.name) {
      if (act === 'Create') return 'Candidates added';
      if (f === 'CV_File_URL') return 'CVs uploaded';
      if (/Tech_Result|HR_Result/.test(f) && nv) return 'Interview results recorded';
      if (/Psychometric/.test(f)) return 'Psychometric tests updated';
      return 'Candidate records updated';
    }
    if (s === T.MRF.name) {
      if (act === 'Create') return 'MRF positions added';
      if (f === 'Offer_Sent' && nv === 'Yes') return 'Offers marked sent';
      if (f === 'Offer_Date' && nv) return 'Offer dates recorded';
      if (f === 'Actual_DOJ' && nv) return 'Joinings recorded';
      if (f === 'Backout_Date' && nv) return 'Backouts recorded';
      if (/^BGV_/.test(f)) return 'BGV details updated';
      if (/Panel/.test(f)) return 'Interview panels set';
      if (/Position_Status|Standard_TAT|Exemption_Days|Final_TAT|TAT_End_Date|Days_Taken|TAT_Result/.test(f)) return '';
      return 'Position details updated';
    }
    if (s === T.FUNNEL.name && act === 'Create') return 'Activity entries logged';
    if (s === T.PANEL.name && act === 'Create') return 'Panel unavailability logged';
    if (s === 'M_Panel_Members' && act === 'Create') return 'Panel members added';
    return '';
  };
  const seen = {};
  readTableFrom_('Audit_Log', 'Timestamp', date).rows.forEach(function (a) {
    if (ymd_(a.Timestamp) !== date) return;
    const name = byEmail[String(a.User).toLowerCase()];
    if (!name) return;
    const r = get(name); if (!r) return;
    const l = label(a); if (!l) return;
    const key = name + '|' + l + '|' + a.Record_ID;
    if (seen[key]) return;
    seen[key] = true;
    r.work[l] = (r.work[l] || 0) + 1;
  });

  readTable_('Daily_Summary').rows.forEach(function (s) {
    if (ymd_(s.Summary_Date) !== date) return;
    const r = get(s.Recruiter); if (!r) return;
    r.overview = String(s.Overview || '');
    try { r.tasks = JSON.parse(String(s.Tasks_JSON || '[]')); } catch (e) { r.tasks = []; }
    r.summaryId = String(s.Summary_ID);
    r.updatedAt = s.Updated_At instanceof Date ? fmt_(s.Updated_At, TZ, 'd MMM, HH:mm') : '';
  });

  lines.forEach(function (l) {
    if (['Open', 'Offered'].indexOf(statusAsOf_(l, date)) < 0) return;
    const r = get(l.Recruiter); if (!r) return;
    r.byPosition[l.Line_ID] = r.byPosition[l.Line_ID] || { line: l.Line_ID, mrf: String(l.MRF_No || ''), position: String(l.Position || ''), dept: String(l.Dept || ''), grade: String(l.Grade || ''), rl: rlName_(l.Reporting_Level), remarks: [], noActivity: true };
  });
  dayInterviews_(date, get, lineById);
  const dsList = dayStatusList_();
  const dsLines = []; Object.keys(recs).forEach(function (k) { Object.keys(recs[k].byPosition).forEach(function (id) { if (lineById[id]) dsLines.push(lineById[id]); }); });
  const dsMap = dayStatusMap_(dsLines, date);
  Object.keys(recs).forEach(function (k) { Object.keys(recs[k].byPosition).forEach(function (id) {
    const g = recs[k].byPosition[id]; g.day = dsMap[id] || null;
    g.mrfDate = lineById[id] ? ymd_(lineById[id].Receipt_Date) : '';
    g.approvedOn = lineById[id] ? ymd_(lineById[id].Approved_On) : '';
    g.approvedAssumed = !!lineById[id] && String(lineById[id].Approved_Date_Check || '') === 'Default';
    g.assignedOn = lineById[id] ? ymd_(lineById[id].Assigned_On) : '';
    g.edoj = lineById[id] ? ymd_(lineById[id].EDOJ) : '';   // v263: the position's expected joining date, shown with the other dates
    if (g.noActivity && stages.some(function (m) { return g[m]; })) g.noActivity = false;
  }); });
  const out = Object.keys(recs).map(function (k) {
    const r = recs[k];
    r.byPosition = Object.keys(r.byPosition).map(function (id) { return r.byPosition[id]; })
      .sort(function (a, b) { return ((a.noActivity ? 1 : 0) - (b.noActivity ? 1 : 0)) || (stages.reduce(function (n, k) { return n + (b[k] || 0); }, 0) - stages.reduce(function (n, k) { return n + (a[k] || 0); }, 0)) || String(a.position).localeCompare(String(b.position)); });
    r.dayStatusList = dsList;
    r.work = Object.keys(r.work).map(function (w) { return { label: w, count: r.work[w] }; }).sort(function (a, b) { return b.count - a.count; });
    r.active = stages.some(function (s) { return r.funnel[s] > 0; }) || r.work.length > 0 || !!r.overview || r.tasks.length > 0 || (r.interviews || []).length > 0;
    return r;
  }).filter(function (r) { return r.recruiter !== 'Unassigned' || r.active; })
    .sort(function (a, b) { return (b.active - a.active) || a.recruiter.localeCompare(b.recruiter); });

  const moves = pipelineMoves_(date);
  out.forEach(function (r) { r.moves = moves[r.recruiter] || {}; if (Object.keys(r.moves).length) r.active = true; });
  readTable_(T.MRF.name).rows.forEach(function (l) {
    const s = positionStatus_(l); if ((CLOSED_OUTCOMES_.indexOf(s) < 0 && s !== 'Removed') || !l.Closure_Reason) return;
    if (ymd_(s === 'No Vacancy' ? l.No_Vacancy_Date : l.Not_Needed_Date) !== date) return;
    const r = get(String(l.Recruiter || '')); if (!r) return;
    (r.closures = r.closures || []).push({ mrf: String(l.MRF_No || l.Line_ID), position: String(l.Position || ''), outcome: s, reason: String(l.Closure_Reason), by: String(l.Closure_Requested_By || '') });
    r.active = true;
  });
  readTable_(T.MRF.name).rows.forEach(function (l) {
    if (String(l.Fill_Type || '') !== 'Internal' || ymd_(l.Internal_Decided_On) !== date) return;
    const r = get(String(l.Recruiter || '')); if (!r) return;
    (r.closures = r.closures || []).push({ mrf: String(l.MRF_No || l.Line_ID), position: String(l.Position || ''), outcome: 'Filled internally', reason: String(l.Internal_Employee || '') + (l.Internal_Effective_Date ? ' \u00b7 effective ' + fmt_(l.Internal_Effective_Date, TZ, 'd MMM yyyy') : '') + (l.Closure_Reason ? ' \u00b7 ' + String(l.Closure_Reason) : ''), by: String(l.Closure_Requested_By || '') });
    r.active = true;
  });
  const dt = dayTasks_(date);
  out.forEach(function (r) {
    const k = r.recruiter.toLowerCase();
    r.todo = { acts: dt.acts[k] || { done: 0, chased: 0, snoozed: 0 }, missed: dt.missed[k] || [] };
    if (r.todo.missed.length || r.todo.acts.done || r.todo.acts.chased) r.active = true;
  });
  const team = {}; stages.forEach(function (k) { team[k] = out.reduce(function (s, r) { return s + r.funnel[k]; }, 0); });
  const people = {}; out.forEach(function (r) { Object.keys(r.people || {}).forEach(function (m) { people[m] = (people[m] || []).concat(r.people[m].map(function (p) { return Object.assign({ recruiter: r.recruiter }, p); })); }); });
  return { rounds227: true, date: date, stages: stages, recruiters: out, team: team, people: people, derived: derived, cutover: cutover_(), funnelV2: funnelV2_(),
    missedTotal: out.reduce(function (s, r) { return s + r.todo.missed.length; }, 0) };
}

/** Recruiters see their own day; the head and admin can see everyone. */
function apiDaySummary(date) { return timed_('apiDaySummary', apiDaySummaryRun_, arguments); }
function apiDaySummaryRun_(date) {
  const u = currentUser_(); ensureSchema_();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('Pick a date.');
  const past = date < ymd_(new Date());
  let full = past ? daySnapGet_(date) : null;
  if (full && (full.recruiters || []).some(function (r) { return !r.dayStatusList; })) full = null;
  if (full && (full.recruiters || []).some(function (r) { return (r.byPosition || []).some(function (g) { return g.approvedOn === undefined || g.edoj === undefined; }); })) full = null;
  if (full && (full.recruiters || []).some(function (r) { return r.interviews === undefined; })) full = null;
  if (full && full.rounds227 === undefined) full = null;   // v227: a day saved before further rounds were added to the position rows is worked out again   // v226: a day saved before the interviews were added is worked out again   // v221: a day saved before the three dates were added is worked out again
  if (!full) { full = dayData_(date, ''); if (past) daySnapPut_(date, full); }
  return isLead_(u) ? full : dayForRecruiter_(full, u.recruiter);
}

/** Same result as dayData_(date, recruiter), taken from the whole-team data. */
function dayForRecruiter_(full, recruiter) {
  const want = String(recruiter || '').trim().toLowerCase();
  const recs = full.recruiters.filter(function (r) { return r.recruiter.toLowerCase() === want; });
  const team = {}; full.stages.forEach(function (k) { team[k] = recs.reduce(function (s, r) { return s + r.funnel[k]; }, 0); });
  const people = {}; recs.forEach(function (r) { Object.keys(r.people || {}).forEach(function (m) { people[m] = (people[m] || []).concat(r.people[m]); }); });
  return { date: full.date, stages: full.stages, recruiters: recs, team: team, people: people, derived: full.derived, cutover: full.cutover, funnelV2: full.funnelV2,
    missedTotal: recs.reduce(function (s, r) { return s + ((r.todo && r.todo.missed.length) || 0); }, 0) };
}

/*
 * Pre-computed daily review for past days. Past days rarely change, so the whole-team result is kept
 * (up to 6 hours) and rebuilt only when a write touches that day: a daily-log entry or day note for it,
 * or a position's offer / joining / backout date moving to or from it. Reassignments and team-list
 * changes clear every day. Today is always computed live.
 */
function daySnapVer_() {
  const c = CacheService.getScriptCache();
  let v = c.get('daysnap_ver');
  if (!v) { v = String(Date.now()); c.put('daysnap_ver', v, 21600); }
  return v;
}
/** The release number is part of the key, so a release never serves days cached by older code. */
function daySnapKey_(date) { return 'daysnap_b' + BUILD_ID + '_' + daySnapVer_() + '_' + date; }
function daySnapGet_(date) {
  try { const s = CacheService.getScriptCache().get(daySnapKey_(date)); return s ? JSON.parse(s) : null; } catch (e) { return null; }
}
function daySnapPut_(date, data) {
  try { const s = JSON.stringify(data); if (s.length < 95000) CacheService.getScriptCache().put(daySnapKey_(date), s, 21600); } catch (e) { }
}
function daySnapDropAll_() {
  try { CacheService.getScriptCache().put('daysnap_ver', String(Date.now()), 21600); } catch (e) { }
}
function daySnapTouch_(table, changes, created, rec) {
  try {
    if (table === 'Users' || table === 'M_Recruiters' || table === 'Position_Recruiters') return daySnapDropAll_();
    const own = table === T.FUNNEL.name ? 'Entry_Date' : table === 'Daily_Summary' ? 'Summary_Date' : table === T.CAND.name ? 'Created_At' : '';
    const moving = table === T.MRF.name ? ['Offer_Date', 'Actual_DOJ', 'Backout_Date'] : [];
    const labels = table === T.MRF.name ? ['Recruiter', 'Position', 'Dept', 'Grade', 'Reporting_Level', 'EDOJ', 'MRF_No', 'Approval_Status', 'BGV_Prev_Org_Date', 'BGV_Required'] : [];
    if (!own && !moving.length) return;
    const dates = {};
    const src = created || rec;
    if (own && src && ymd_(src[own])) dates[ymd_(src[own])] = true;
    (changes || []).forEach(function (c) {
      if (labels.indexOf(c[0]) >= 0) dates.ALL = true;
      if (moving.indexOf(c[0]) >= 0 || c[0] === own) { if (c[1]) dates[String(c[1]).slice(0, 10)] = true; if (c[2]) dates[String(c[2]).slice(0, 10)] = true; }
    });
    if (created) moving.forEach(function (f) { const d = ymd_(created[f]); if (d) dates[d] = true; });
    if (dates.ALL) return daySnapDropAll_();
    const keys = Object.keys(dates).map(daySnapKey_);
    if (keys.length) CacheService.getScriptCache().removeAll(keys);
  } catch (e) { }
}

/**
 * CV received, typed in the Daily log versus the cards created, per day and per recruiter, so the owner can see what the switch of CV
 * received to the pipeline (PIPELINE_FUNNEL_V2) changes. Read only. A typed number above the cards means CVs were received that were
 * not added as candidates; from the start date nothing is typed any more.
 */
function cvCompare_(from, to) {
  const v2 = funnelV2_(), byEmail = recruiterByEmail_(), days = {}, recs = {};
  const day = function (d) { return days[d] = days[d] || { day: d, typed: 0, cards: 0, added: 0, people: [] }; };
  const rec = function (r) { r = String(r || 'Unassigned').trim() || 'Unassigned'; return recs[r] = recs[r] || { recruiter: r, typed: 0, cards: 0, added: 0, cardsOpen: 0 }; };
  readTableFrom_(T.FUNNEL.name, 'Entry_Date', from).rows.forEach(function (e) {
    const d = ymd_(e.Entry_Date), n = Number(e.CV_Sourced) || 0;
    if (!d || d < from || d > to || !n) return;
    day(d).typed += n; rec(e.Recruiter).typed += n;
  });
  pipelineEvents_(from, to).forEach(function (ev) {
    if (ev.metric !== 'Sourced') return;
    const o = day(ev.day); o.cards++; rec(ev.recruiter).cards++; if (ev.day < v2) rec(ev.recruiter).cardsOpen++;   // typed is compared with cards only on days typing was still open
    o.people.push({ name: ev.name, position: ev.position, mrf: ev.mrf, recruiter: String(ev.recruiter || ''), time: ev.time });
  });
  readTableFrom_(T.CAND.name, 'Created_At', from).rows.forEach(function (c) {
    const d = ymd_(c.Created_At);
    if (!d || d < from || d > to || String(c.Created_By) === 'migration') return;
    day(d).added++; rec(byEmail[String(c.Created_By).toLowerCase()] || c.Sourced_By).added++;
  });
  const rows = Object.keys(days).sort().map(function (d) { const o = days[d]; o.diff = o.typed - o.cards; o.typingOpen = d < v2; return o; });
  const tot = function (list) { return list.reduce(function (s, o) { return { typed: s.typed + o.typed, cards: s.cards + o.cards, added: s.added + o.added }; }, { typed: 0, cards: 0, added: 0 }); };
  const t = tot(rows); t.diff = rows.filter(function (o) { return o.typingOpen; }).reduce(function (s2, o) { return s2 + o.diff; }, 0);
  const recRows = Object.keys(recs).map(function (r) { const o = recs[r]; o.diff = o.typed - o.cardsOpen; return o; })
    .filter(function (o) { return o.typed || o.cards || o.added; }).sort(function (a, b) { return a.recruiter.localeCompare(b.recruiter); });
  return { from: from, to: to, funnelV2: v2, days: rows, recruiters: recRows, totals: t };
}
/** The CV received comparison for a range (default: the switch-over date to today, at most 92 days). Leads only. */
function apiCvReceivedCompare(from, to) {
  const u = currentUser_(); ensureSchema_();
  if (!isLead_(u)) throw new Error('Only a TA Lead, the Head of HR or the admin can open this report.');
  const today = ymd_(new Date());
  from = String(from || cutover_()); to = String(to || today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error('Pick the dates.');
  if (to > today) to = today;
  if (from > to) throw new Error('The start date is after the end date.');
  if (daysBetween_(from, to) > 91) throw new Error('Pick at most 92 days.');
  return cvCompare_(from, to);
}

/** Saves a recruiter's day note and task list. Recruiters can update today and yesterday. */
function apiSaveDaySummary(data) {
  const u = currentUser_(); ensureSchema_();
  const date = String(data.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Pick a date.');
  const today = ymd_(new Date());
  if (date > today) throw new Error('You cannot write a summary for a future date.');
  const yesterday = fmt_(new Date(Date.now() - 86400000), TZ, 'yyyy-MM-dd');
  if (!isLead_(u) && date < yesterday) throw new Error('You can update today and yesterday only. Ask a TA Lead or the Head of HR to change older days.');
  const recruiter = isLead_(u) && data.recruiter ? String(data.recruiter) : u.recruiter;
  const tasks = (Array.isArray(data.tasks) ? data.tasks : []).slice(0, 40).map(function (t) {
    return { t: String(t.t || '').slice(0, 200), d: !!t.d };
  }).filter(function (t) { return t.t.trim(); });
  const patch = { Summary_Date: parseYmd_(date), Recruiter: recruiter, Overview: clean_(String(data.overview || '').slice(0, 3000)),
    Tasks_JSON: JSON.stringify(tasks) };
  const existing = readTable_('Daily_Summary', true).rows.filter(function (s) {
    return ymd_(s.Summary_Date) === date && String(s.Recruiter).toLowerCase() === recruiter.toLowerCase();
  })[0];
  const rec = existing ? update_(T.DAY, existing.Summary_ID, patch, u) : insert_(T.DAY, patch, u);
  return { summaryId: String(rec.Summary_ID), savedAt: fmt_(new Date(), TZ, 'HH:mm') };
}

/* ---------------- Day's Status (v56) ----------------
 * Each position's status on a given day: worked out automatically from the position (the Positions statuses),
 * which the recruiter can override with any active status from the list (Admin → Day's Status) and a note.
 * An override carries forward until the automatic status changes or the override is cleared. */
const DSTAT_SYSTEM_ = [['Open', 'blue'], ['Offered', 'orange'], ['Closed', 'green'], ['Replaced', 'purple'], ['On Hold', 'grey'], ['Not Needed', 'red'], ['No Vacancy', 'red']];
const DSTAT_COLOURS_ = ['blue', 'orange', 'green', 'purple', 'grey', 'red', 'teal', 'amber'];
T.DSTAT = { name: 'Day_Status', id: 'Day_Status_ID', prefix: 'DS-', width: 6, dates: [], editable: [] };
function dayStatusSchema_() {
  addSheet_('M_Day_Status', ['Status', 'Colour', 'Kind', 'Active', 'Sort', 'Description']);
  addSheet_(T.DSTAT.name, ['Day_Status_ID', 'Date', 'Line_ID', 'Status', 'Auto_Status', 'Note', 'Set_By', 'Set_At']);
  addColumns_(T.MRF.name, ['Fill_Type', 'Internal_Employee', 'Internal_Emp_Code', 'Internal_From_Dept', 'Internal_Decided_On', 'Internal_Effective_Date']);
  const t = readTable_('M_Day_Status', true);
  const have = {}; t.rows.forEach(function (r) { have[String(r.Status)] = true; });
  const add = DSTAT_SYSTEM_.filter(function (s) { return !have[s[0]]; }).map(function (s, i) { return [s[0], s[1], 'Automatic', 'Yes', t.rows.length + i + 1, 'Worked out from the position']; });
  if (add.length) t.sheet.getRange(t.sheet.getLastRow() + 1, 1, add.length, 6).setValues(add);
  dropStale_('M_Day_Status');
}
function dayStatusList_() {
  return readTable_('M_Day_Status').rows.map(function (r) {
    return { status: String(r.Status), colour: DSTAT_COLOURS_.indexOf(String(r.Colour)) >= 0 ? String(r.Colour) : 'grey', kind: String(r.Kind) === 'Automatic' ? 'Automatic' : 'Manual',
      active: String(r.Active) !== 'No', sort: Number(r.Sort) || 99, description: String(r.Description || '') };
  }).sort(function (a, b) { return a.sort - b.sort; });
}
/** A position's status as it stood on a date (today: the live status). '' = not yet received / approved. */
/** The stretches when a reopened position had an offer out (ADR-082): {Line_ID: [[offer date, backout date], ...]} from the backed-out cards, built once per run. */
let _offerIv_ = null;
function reopenedOfferIv_() {
  if (_offerIv_) return _offerIv_;
  const iv = {};
  readTable_(T.APP.name).rows.forEach(function (a) {
    const off = ymd_(a.Offer_Date), bo = ymd_(a.Backout_Date);
    if (String(a.Status) === 'Withdrawn' && off && bo && ['Offer', 'Prejoin'].indexOf(String(a.Stage)) >= 0) (iv[String(a.Line_ID)] = iv[String(a.Line_ID)] || []).push([off, bo]);
  });
  return (_offerIv_ = iv);
}
function statusAsOf_(l, d) {
  if (String(l.Approval_Status || '').trim().toUpperCase() === 'CREATED IN ERROR') return '';
  if (d >= ymd_(new Date())) return positionStatus_(l);
  const y = function (v) { return v instanceof Date ? ymd_(v) : ''; };
  const rep = y(l.Replaced_On); if (rep && rep <= d) return 'Replaced';
  if (String(l.Fill_Type || '') === 'Internal') { const e = y(l.Internal_Effective_Date), dc = y(l.Internal_Decided_On); if (e && e <= d) return 'Closed'; if (dc && dc <= d) return 'Offered'; }
  const doj = y(l.Actual_DOJ); if (doj && doj <= d) return 'Closed';
  const a = String(l.Approval_Status || '').trim().toUpperCase();
  const cl = a === 'NO VACANCY' ? y(l.No_Vacancy_Date) : (a === 'NOT NEEDED' || a === 'ON HOLD') ? y(l.Not_Needed_Date) : '';
  if (cl && cl <= d) return a === 'NO VACANCY' ? 'No Vacancy' : a === 'NOT NEEDED' ? 'Not Needed' : 'On Hold';
  const re = /(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/g; let m; const log = String(l.Hold_Log || '');
  while ((m = re.exec(log))) { if (d >= m[1] && d < m[2]) return 'On Hold'; }
  const start = y(l.Approved_On) || y(l.Receipt_Date);
  if (!start || start > d) return '';
  const sent = String(l.Offer_Sent).toUpperCase() === 'YES', off = y(l.Offer_Date);
  if (sent && off && off <= d) return 'Offered';
  if (sent && !off && !doj && positionStatus_(l) === 'Offered') return 'Offered';
  if (Number(l.Backout_Count) > 0 && (reopenedOfferIv_()[String(l.Line_ID)] || []).some(function (r) { return r[0] <= d && d < r[1]; })) return 'Offered';   // a reopened position had its offer cleared: the days between that offer and the backout were Offered
  return 'Open';
}
/** Day's status for many lines on one date: {lineId: {auto, status, override, note, by, since, colour}}. */
function dayStatusMap_(lines, d) {
  const list = dayStatusList_(), colour = {}, active = {};
  list.forEach(function (s) { colour[s.status] = s.colour; active[s.status] = s.active; });
  const ov = {};
  readTable_(T.DSTAT.name).rows.forEach(function (r) {
    const dt = ymd_(r.Date); if (!dt || dt > d) return;
    const cur = ov[r.Line_ID]; if (!cur || dt > cur._d || (dt === cur._d && ms_(r.Set_At) > ms_(cur.Set_At))) ov[r.Line_ID] = Object.assign({ _d: dt }, r);
  });
  const out = {};
  lines.forEach(function (l) {
    const auto = statusAsOf_(l, d), o = ov[l.Line_ID];
    const use = o && String(o.Status) && String(o.Auto_Status) === auto && active[String(o.Status)] && String(o.Status) !== auto;
    const st = use ? String(o.Status) : auto;
    out[l.Line_ID] = { auto: auto, status: st, override: !!use, note: use ? String(o.Note || '') : '', by: use ? String(o.Set_By || '') : '', since: use ? o._d : '', colour: colour[st] || 'grey' };
  });
  return out;
}
function apiDayStatusConfig() { currentUser_(); ensureSchema_(); return dayStatusList_(); }
function apiSaveDayStatusConfig(list) {
  const u = currentUser_(); ensureSchema_();
  if (!isLead_(u)) throw new Error('Only a TA Lead, the Head of HR or the admin can change the Day\u2019s Status list.');
  withLock_(function () {
    const t = readTable_('M_Day_Status', true), h = t.headers, col = function (k) { return h.indexOf(k) + 1; };
    const byName = {}; t.rows.forEach(function (r) { byName[String(r.Status).toLowerCase()] = r; });
    const adds = [];
    (list || []).forEach(function (x, i) {
      const name = clean_(String(x.status || '')).replace(/\s+/g, ' ').trim(), colourV = DSTAT_COLOURS_.indexOf(String(x.colour)) >= 0 ? String(x.colour) : 'grey';
      const desc = clean_(String(x.description || '')).trim().slice(0, 200), sort = i + 1;
      if (!name) throw new Error('Every status needs a name.');
      if (name.length > 40) throw new Error('Keep status names under 40 characters (' + name.slice(0, 20) + '\u2026).');
      const r = byName[name.toLowerCase()];
      if (r) {
        const sys = String(r.Kind) === 'Automatic';
        const act = sys ? 'Yes' : (x.active === false ? 'No' : 'Yes');
        const before = [String(r.Colour), String(r.Active), String(r.Description || ''), Number(r.Sort)].join('|');
        if (before !== [colourV, act, desc, sort].join('|')) {
          t.sheet.getRange(r._row, col('Colour')).setValue(colourV); t.sheet.getRange(r._row, col('Active')).setValue(act);
          t.sheet.getRange(r._row, col('Description')).setValue(jdmSafeText_(desc)); t.sheet.getRange(r._row, col('Sort')).setValue(sort);
          audit_(u, 'M_Day_Status', name, 'Update', 'Status', before, [colourV, act, desc, sort].join('|'));
        }
      } else {
        if (!x.isNew) return;
        adds.push([jdmSafeText_(name), colourV, 'Manual', x.active === false ? 'No' : 'Yes', sort, jdmSafeText_(desc)]);
        byName[name.toLowerCase()] = { Status: name };
        audit_(u, 'M_Day_Status', name, 'Create', 'Status', '', name);
      }
    });
    if (adds.length) t.sheet.getRange(t.sheet.getLastRow() + 1, 1, adds.length, 6).setValues(adds);
    dropStale_('M_Day_Status');
  });
  daySnapDropAll_();
  return dayStatusList_();
}
/** Sets (or clears, with status '') the day's status of a position for a date (default today). */
function apiSetDayStatus(lineId, status, note, date) {
  const u = currentUser_(); ensureSchema_();
  const line = lineOf_(lineId);
  if (!line) throw new Error('Position ' + lineId + ' was not found.');
  if (!canEditLine_(u, line)) throw new Error('Only the position\u2019s recruiter, a TA Lead or the Head of HR can set its day\u2019s status.');
  const today = ymd_(new Date()), d = date || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d > today) throw new Error('Pick today or an earlier date.');
  if (!isLead_(u) && d < addDays_(today, -1)) throw new Error('Recruiters can set the status for today and yesterday; ask a lead for older days.');
  const auto = statusAsOf_(line, d);
  status = String(status || '').trim(); note = clean_(String(note || '')).trim().slice(0, 300);
  if (status && status !== auto) {
    const s = dayStatusList_().filter(function (x) { return x.status === status; })[0];
    if (!s || !s.active) throw new Error('Pick a status from the list.');
    if (!note) throw new Error('Add a short note explaining the status.');
  }
  withLock_(function () {
    const t = readTable_(T.DSTAT.name, true);
    const ex = t.rows.filter(function (r) { return String(r.Line_ID) === String(lineId) && ymd_(r.Date) === d; })[0];
    const row = { Date: parseYmd_(d), Line_ID: String(lineId), Status: status === auto ? '' : status, Auto_Status: auto, Note: note, Set_By: u.email, Set_At: new Date() };
    if (ex) update_(T.DSTAT, ex.Day_Status_ID, row, u); else insert_(T.DSTAT, row, u);
  });
  daySnapDropAll_();
  return dayStatusMap_([line], d)[lineId];
}
/** My day: the recruiter's open positions with today's status. */
function apiMyDayStatuses(who) {
  const u = currentUser_(); ensureSchema_();
  const rec = isLead_(u) && who ? String(who) : u.recruiter;
  const today = ymd_(new Date());
  const lines = readTable_(T.MRF.name).rows.filter(function (l) { return sameName_(l.Recruiter, rec) && ['Open', 'Offered'].indexOf(positionStatus_(l)) >= 0; });
  const map = dayStatusMap_(lines, today);
  return { date: today, list: dayStatusList_(), rows: lines.map(function (l) { return Object.assign({ line: String(l.Line_ID), mrf: String(l.MRF_No || ''), position: String(l.Position || ''), dept: String(l.Dept || ''), grade: String(l.Grade || ''), rl: rlName_(l.Reporting_Level) }, map[l.Line_ID]); })
    .sort(function (a, b) { return a.position.localeCompare(b.position); }) };
}
