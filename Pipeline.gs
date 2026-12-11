/**
 * Candidate pipeline: one application per candidate per MRF position, moving through
 * the BFCL hiring steps. Every move is written to Stage_History. Moves that matter to
 * the position (offer, joining, backout) also update the MRF line so TAT and KPIs stay right.
 */
const STAGES = ['Sourced', 'Screened', 'Shared', 'Confirmed', 'Technical', 'HR', 'Docs', 'Offer', 'Prejoin', 'Joined', 'Onboarded'];
const STAGE_NAMES = { Sourced: 'CV received', Screened: 'Screened by recruiter', Shared: 'Shared with department', Confirmed: 'Dept confirmed for interview',
  Technical: 'Technical interview', HR: 'HR interview', Docs: 'Documents verified', Offer: 'Offer released', Prejoin: 'Pre-joining follow-up',
  Joined: 'Joined', Onboarded: 'Onboarded' };
const DOC_SECTIONS = [['A', 'Core joining pack'], ['B', 'Identity, age and address proof'], ['C', 'Education and technical qualification'],
  ['D', 'Employment history and compensation proof'], ['E', 'Payroll, tax, PF and ESI'], ['F', 'Medical, safety and verification'],
  ['G', 'Company declarations and acknowledgements'], ['H', 'Role-specific and operational documents']];

function pipelineSchema_() {
  addColumns_(T.MRF.name, ['JD_Text', 'JD_File', 'MRF_Form_File', 'Justification', 'Budget_CTC', 'Vacancy_Reason', 'Screening_Questions']);
  addSheet_(T.APP.name, ['App_ID', 'Candidate_ID', 'Line_ID', 'MRF_No', 'Recruiter', 'Stage', 'Status', 'Status_Reason', 'Stage_Since',
    'Screening_JSON', 'Docs_JSON', 'Docs_File', 'Offer_CTC', 'Offer_Letter_File', 'Offer_Accepted_On', 'Risk', 'Next_Followup', 'Onboard_JSON',
    'Created_By', 'Created_At', 'Updated_By', 'Updated_At']);
  addSheet_(T.HIST.name, ['Hist_ID', 'App_ID', 'Candidate_ID', 'Line_ID', 'Recruiter', 'From_Stage', 'To_Stage', 'Outcome', 'Note', 'Changed_By', 'Changed_At']);
  addSheet_(T.POST.name, ['Post_ID', 'Line_ID', 'MRF_No', 'Post_Type', 'Channel', 'Posted_On', 'Closes_On', 'Reference', 'Status', 'Notes',
    'Created_By', 'Created_At', 'Updated_By', 'Updated_At']);
  addSheet_(T.FU.name, ['FU_ID', 'App_ID', 'Candidate_ID', 'Line_ID', 'FU_Date', 'Mode', 'Response', 'Risk', 'Next_Date', 'Note', 'By', 'Created_At']);
  _tables = {};
  readTable_(T.CAND.name, true).rows.forEach(function (c) { if (c.Line_ID) ensureApp_(c, { email: 'migration', recruiter: '' }); });
}

function lineOf_(lineId) { return readTable_(T.MRF.name).rows.filter(function (l) { return l.Line_ID === lineId; })[0]; }
function appOf_(appId) {
  const a = readTable_(T.APP.name, true).rows.filter(function (r) { return r.App_ID === appId; })[0];
  if (!a) throw new Error('That pipeline record was not found. Reload the page.');
  return a;
}
function txt_(v) { return v == null ? '' : String(v).trim(); }
function stageFromCandidate_(c) {
  if (ymd_(c.DOJ)) return 'Joined';
  if (txt_(c.HR_Result)) return 'HR';
  if (txt_(c.Tech_Result)) return 'Technical';
  return 'Sourced';
}

function appendHistory_(app, from, to, outcome, note, u) {
  let n = 0;
  withLock_(function () {   // the next number and the row are written together, so two moves in one second cannot share a row
  /* The history sheet only ever grows, so the next number needs no read of it: the highest number issued is remembered
     (seeded from the sheet once) and the last row is checked in case another path added a higher one. */
  const sh = sheet_(T.HIST.name), lc = sh.getLastColumn(), last = sh.getLastRow(), props = PropertiesService.getScriptProperties();
  const headers = sh.getRange(1, 1, 1, lc).getValues()[0].map(String);
  n = histNextBase_(props.getProperty('IDMAX_Stage_History'), last > 1 && headers.indexOf('Hist_ID') >= 0 ? sh.getRange(last, headers.indexOf('Hist_ID') + 1).getValue() : '', function () {
    let m = 0; readTable_(T.HIST.name, true).rows.forEach(function (r) { const k = String(r.Hist_ID).match(/(\d+)$/); if (k) m = Math.max(m, +k[1]); }); return m;
  });
  const o = { Hist_ID: 'SH-' + String(n + 1).padStart(6, '0'), App_ID: app.App_ID, Candidate_ID: app.Candidate_ID, Line_ID: app.Line_ID,
    Recruiter: app.Recruiter, From_Stage: from, To_Stage: to, Outcome: outcome || '', Note: clean_(String(note || '').slice(0, 1000)),
    Changed_By: u.email, Changed_At: new Date(), Actor_Name: String(u.recruiter || '').trim(), Acted_For: actedFor_(app, u) };
  sh.getRange(last + 1, 1, 1, headers.length).setValues([headers.map(function (h) { return o[h] === undefined ? '' : o[h]; })]);
  dropStale_(T.HIST.name);
  const now = String(Date.now());   // a move changes the Overview counts and the KPIs
  props.setProperties({ DASH_DIRTY_AT: now, IDMAX_Stage_History: String(n + 1) });   // v165: the KPI scorecard reads neither the history nor the cards, so a move no longer makes it stale
  });
}
/** The card's recruiter when someone else moves it (a tagged colleague or a lead), else blank. */
function actedFor_(app, u) {
  const owner = String((app && app.Owner_Recruiter) || '').trim(), me = String(u.recruiter || '').trim();
  return owner && me && owner.toLowerCase() !== me.toLowerCase() ? owner : '';
}
/** The highest history number in use: the remembered one, or the last row's, whichever is higher; the full scan runs only when nothing is remembered. */
function histNextBase_(remembered, lastRowId, scan) {
  const kept = Number(remembered || 0), m = String(lastRowId || '').match(/(\d+)$/), lastN = m ? +m[1] : 0;
  return kept ? Math.max(kept, lastN) : Math.max(lastN, scan());
}

/** Creates the application for a candidate linked to a position, if there is none yet. */
function ensureApp_(cand, u) {
  const t = readTable_(T.APP.name, true);
  if (t.rows.some(function (a) { return a.Candidate_ID === cand.Candidate_ID && a.Line_ID === cand.Line_ID; })) return null;
  const line = lineOf_(cand.Line_ID);
  if (!line || ['Replaced', 'Removed'].indexOf(positionStatus_(line)) >= 0) return null;   // no cards on a position that was replaced or removed
  const stage = stageFromCandidate_(cand);
  const rejected = /reject/i.test(txt_(cand.HR_Result) || txt_(cand.Tech_Result));
  const app = insert_(T.APP, { Candidate_ID: cand.Candidate_ID, Line_ID: cand.Line_ID, MRF_No: line.MRF_No, Recruiter: line.Recruiter,
    Owner_Recruiter: String(u.recruiter || '').trim() || txt_(cand.Sourced_By) || String(line.Recruiter || ''),
    Stage: stage, Status: rejected ? 'Rejected' : 'Active', Stage_Since: new Date(), Risk: '' }, u);
  appendHistory_(app, '', stage, rejected ? 'Rejected' : '', u.email === 'migration' ? 'Created from existing candidate record' : 'Added to pipeline', u);
  return app;
}

function requireLineEdit_(u, lineId) {
  const l = lineOf_(lineId);
  if (!l) throw new Error('Position ' + lineId + ' was not found.');
  if (!canEditLine_(u, l)) throw new Error('This position belongs to ' + l.Recruiter + '. Only they, a TA Lead or the Head of HR can change its pipeline.');
  return l;
}

function appClient_(a) {
  const o = toClient_(a); delete o._row;
  ['Screening_JSON', 'Docs_JSON', 'Onboard_JSON'].forEach(function (k) { try { o[k] = JSON.parse(o[k] || '{}'); } catch (e) { o[k] = {}; } });
  return o;
}

/** Everything the pipeline board needs for one position. */
function apiPipeline(lineId) { return timed_('apiPipeline', apiPipelineRun_, arguments); }
function apiPipelineRun_(lineId) {
  currentUser_(); ensureSchema_();
  const line = lineOf_(lineId);
  if (!line) throw new Error('Pick a position.');
  const onLine = {}, lineCands = [];
  let firstDay = '', undated = false;
  readTable_(T.APP.name).rows.forEach(function (a) {
    if (a.Line_ID !== lineId) return;
    onLine[a.App_ID] = true; lineCands.push(a.Candidate_ID);
    const d = ymd_(a.Created_At); if (!d) undated = true; else if (!firstDay || d < firstDay) firstDay = d;
  });
  const cands = candNamesSlim_(lineCands);
  const hist = {};
  /* v165: a card's history cannot start before the card was created, so only the history since the board's oldest card is read
     (Stage_History only grows). A card without a creation date falls back to the whole sheet. */
  const histSrc = Object.keys(onLine).length && firstDay && !undated ? readTableFrom_(T.HIST.name, 'Changed_At', addDays_(firstDay, -1)) : readTable_(T.HIST.name);
  histSrc.rows.forEach(function (h) {
    if (!onLine[h.App_ID]) return;
    (hist[h.App_ID] = hist[h.App_ID] || []).push({ from: String(h.From_Stage), to: String(h.To_Stage), outcome: String(h.Outcome), note: String(h.Note),
      by: String(h.Changed_By), who: String(h.Actor_Name || ''), for: String(h.Acted_For || ''), at: h.Changed_At instanceof Date ? fmt_(h.Changed_At, TZ, 'd MMM yyyy, HH:mm') : '', ms: h.Changed_At instanceof Date ? h.Changed_At.getTime() : 0 });
  });
  const fus = {};
  readTable_(T.FU.name).rows.forEach(function (f) {
    if (!onLine[f.App_ID]) return;
    (fus[f.App_ID] = fus[f.App_ID] || []).push(toClient_({ date: f.FU_Date, mode: f.Mode, response: f.Response, risk: f.Risk, next: f.Next_Date, note: f.Note, by: f.By }));
  });
  const scrs = {}; readTable_(T.SCR.name).rows.forEach(function (s) { if (onLine[s.App_ID]) scrs[s.App_ID] = scrClient_(s, false); });
  let dncMap = {}; try { dncMap = voiceDncMap_(); } catch (e) { }   // the Do Not Disturb register by number: only the reason, date and who go to the page
  const me = currentUser_(), onPos = onPosition_(me, line), leadRec = canEditLine_(me, line);
  const apps = readTable_(T.APP.name).rows.filter(function (a) { return a.Line_ID === lineId; }).map(function (a) {
    const o = appClient_(a);
    o.owner = String(a.Owner_Recruiter || '').trim() || String(a.Recruiter || '');
    o.can = { work: onPos, act: canActCard_(me, line, a) };
    o.screen = scrs[a.App_ID] || null;
    const c = cands[a.Candidate_ID] || {};
    o.cand = toClient_({ id: c.Candidate_ID, name: c.Name, mobile: c.Mobile, email: c.Email, exp: c.Relevant_Experience, ctc: c.Current_CTC,
      designation: c.Current_Designation, hasCv: c.CV_File_URL ? 'Yes' : '', tech: c.Tech_Result, hr: c.HR_Result, techBy: c.Tech_Interview_By, hrBy: c.HR_Interview_By });
    const dnc = voiceDncFor_(dncMap, c.Mobile); if (dnc) o.dnc = { why: dnc.why, when: dnc.when, by: dnc.by };
    o.history = (hist[a.App_ID] || []).sort(function (x, y) { return x.ms - y.ms; });
    o.followups = fus[a.App_ID] || [];
    o.sinceMs = a.Stage_Since instanceof Date ? a.Stage_Since.getTime() : 0;
    return o;
  });
  const posts = readTable_(T.POST.name).rows.filter(function (p) { return p.Line_ID === lineId; }).map(function (p) { const o = toClient_(p); delete o._row; return o; });
  const l = toClient_(line); delete l._row;
  l.Tagged = posRecTagged_(lineId);
  l.access = { line: leadRec, work: onPos, me: String(me.recruiter || '') };
  l.Position_Status = positionStatus_(line);
  const byId = {}; readTable_(T.MRF.name).rows.forEach(function (x) { byId[x.Line_ID] = x; });
  if (line.Replaced_By && byId[line.Replaced_By]) l.replacedByMrf = String(byId[line.Replaced_By].MRF_No || line.Replaced_By);
  if (line.Parent_Line_ID && byId[line.Parent_Line_ID]) l.parentMrf = String(byId[line.Parent_Line_ID].MRF_No || line.Parent_Line_ID);
  const qs = sqTexts_(line.Screening_Questions);
  const boEv = backoutEventsFrom_([line], readTable_(T.APP.name).rows.filter(function (a) { return a.Line_ID === lineId; })).filter(function (e) { return e.source === 'card'; });
  const boNames = boEv.length ? candNamesSlim_(boEv.map(function (e) { return e.candidate; })) : {};
  return { backouts: boEv.map(function (e) { return { date: e.date, app: e.app, name: String((boNames[e.candidate] || {}).Name || e.candidate), reason: e.reason }; }), reopenFrom: reopenFrom_(),
    line: l, questions: qs, qItems: sqParse_(line.Screening_Questions), docs: pdocState_(lineId), hasFinalSq: !!sqFinalFor_(lineId), hod: hodOf_(line.Dept), apps: apps, posts: posts, stages: STAGES, names: STAGE_NAMES, docSections: isFast_(line) ? FAST_DOC_SECTIONS_ : DOC_SECTIONS, route: routeOf_(line), fastStages: FAST_STAGES_, now: Date.now(), interviews: interviewsFor_(lineId) };
}

/**
 * One position's funnel: the CVs received, the candidates on the position's pipeline, and the stage each has reached.
 * A card keeps the stage it stood at when it was rejected, put on hold or withdrawn, so its stage is the furthest it got
 * (a lead's correction moves it back and the stage follows). CVs received follows the Daily review's CV received column:
 * the Daily-log CVs sourced typed before the funnel start date, plus the cards created from it.
 */
function apiPositionFunnel(lineId) {
  const u = currentUser_(); ensureSchema_();
  const line = lineOf_(lineId);
  if (!line) throw new Error('Position ' + lineId + ' was not found.');
  const fast = isFast_(line), route = fast ? FAST_STAGES_.slice() : STAGES.slice();
  const apps = readTable_(T.APP.name).rows.filter(function (a) { return a.Line_ID === lineId && String(a.Status) !== 'Removed'; });
  const cands = candNames_(apps.map(function (a) { return a.Candidate_ID; }));
  const rows = apps.map(function (a) {
    const c = cands[a.Candidate_ID] || {};
    return { app: String(a.App_ID), id: String(a.Candidate_ID), name: String(c.Name || a.Candidate_ID), mobile: String(c.Mobile || ''),
      stage: String(a.Stage), si: STAGES.indexOf(String(a.Stage)), status: String(a.Status || 'Active'), reason: String(a.Status_Reason || ''),
      since: ymd_(a.Stage_Since), added: ymd_(a.Created_At), tech: String(c.Tech_Result || ''), hr: String(c.HR_Result || '') };
  }).sort(function (a, b) { return (b.si - a.si) || a.name.localeCompare(b.name); });
  const stages = route.map(function (st) {
    const i = STAGES.indexOf(st);
    // The HR interview is optional: it is "reached" only by a candidate who had one (an HR result, or a card standing at HR).
    return { stage: st, reached: rows.filter(function (r) { return r.si >= i && (st !== 'HR' || !!r.hr || r.stage === 'HR'); }).length,
      at: rows.filter(function (r) { return r.stage === st && r.status === 'Active'; }).length };
  });
  const v2 = funnelV2_(), today = ymd_(new Date());
  let typed = 0;
  readTable_(T.FUNNEL.name).rows.forEach(function (f) {
    if (f.Line_ID !== lineId) return;
    const d = ymd_(f.Entry_Date);
    if (d && d < v2) typed += Number(f.CV_Sourced) || 0;
  });
  let derived = 0;
  if (today >= v2) pipelineEvents_(v2, today).forEach(function (ev) { if (ev.line === lineId && ev.metric === 'Sourced') derived++; });
  const count = function (st) { return rows.filter(function (r) { return r.status === st; }).length; };
  return { line: { id: lineId, mrf: String(line.MRF_No || ''), position: String(line.Position || ''), route: fast ? 'Fast-track' : 'Standard' },
    received: { total: typed + derived, typed: typed, pipeline: derived, from: v2 },
    candidates: rows.length, active: count('Active'), rejected: count('Rejected'), onHold: count('On hold'), withdrawn: count('Withdrawn'),
    stages: stages, rows: rows };
}

function apiAddToPipeline(candidateId, lineId) { return once_('apiAddToPipeline', apiAddToPipelineRun_, arguments); }   // v247: the second click gets the first answer, not "already in the pipeline"
function apiAddToPipelineRun_(candidateId, lineId) {
  const u = currentUser_(); ensureSchema_();
  requireActiveLine_(requireOnPosition_(u, lineId));
  ensureActiveCandidate_(candidateId, u);
  const c = readTable_(T.CAND.name).rows.filter(function (r) { return r.Candidate_ID === candidateId; })[0];
  if (!c) throw new Error('Candidate ' + candidateId + ' was not found.');
  const created = ensureApp_(Object.assign({}, c, { Line_ID: lineId, HR_Result: '', Tech_Result: '', DOJ: '' }), u);
  if (!created) throw new Error(c.Name + ' is already in this position\u2019s pipeline.');
  if (!c.Line_ID) update_(T.CAND, candidateId, { Line_ID: lineId }, u);
  return appClient_(created);
}

/**
 * Adds several candidates from the CV bank to one position (v252, ADR-093). One result per candidate, so one bad row never stops the rest:
 * { results: [{ id, name, status: 'added' | 'already' | 'skipped', reason }], added, already, skipped }.
 * At most ADD_MANY_MAX_ per call (the page sends larger selections in chunks). Each candidate goes through the same checks as the single add.
 */
const ADD_MANY_MAX_ = 25;
function apiAddManyToPipeline(lineId, candidateIds) { return once_('apiAddManyToPipeline', apiAddManyToPipelineRun_, arguments); }
function apiAddManyToPipelineRun_(lineId, candidateIds) {
  const u = currentUser_(); ensureSchema_();
  requireActiveLine_(requireOnPosition_(u, lineId));
  const ids = [], seen = {};
  (Array.isArray(candidateIds) ? candidateIds : []).forEach(function (x) { const id = String(x || '').trim(); if (id && !seen[id]) { seen[id] = 1; ids.push(id); } });
  if (!ids.length) throw new Error('Choose at least one candidate.');
  if (ids.length > ADD_MANY_MAX_) throw new Error('Add at most ' + ADD_MANY_MAX_ + ' candidates at a time.');
  const names = {}; readTable_(T.CAND.name).rows.forEach(function (c) { names[c.Candidate_ID] = String(c.Name || ''); });
  const out = { results: [], added: 0, already: 0, skipped: 0 };
  ids.forEach(function (id) {
    const r = { id: id, name: names[id] || '', status: 'added', reason: '' };
    try { apiAddToPipelineRun_(id, lineId); out.added++; }
    catch (e) {
      const m = String(e && e.message || e).replace(/^Error:\s*/, '');
      if (/already in this position/i.test(m)) { r.status = 'already'; out.already++; } else { r.status = 'skipped'; out.skipped++; }
      r.reason = m.slice(0, 200);
    }
    out.results.push(r);
  });
  return out;
}

/**
 * The writes that take a card from one position to another (v216, lifted out of apiMoveToLine so the two actions cannot drift): its interviews,
 * follow-ups, screenings and voice calls first, then the candidate's own position when it is the old one, and the card last. `extra` is merged into
 * the card's own update (the bring-back action sets Status Active there). The caller has done every check and writes the history line.
 */
function moveCardRecords_(app, from, to, u, extra) {
  const toId = String(to.Line_ID);
  const sameApp = function (def) {
    if (!ss_().getSheetByName(def.name)) return [];
    return readTable_(def.name, true).rows.filter(function (r) { return String(r.App_ID) === String(app.App_ID) && String(r.Line_ID) !== toId; });
  };
  sameApp(T.INT).forEach(function (r) { update_(T.INT, r.Interview_ID, { Line_ID: toId, Origin_Line_ID: String(r.Origin_Line_ID || from.Line_ID) }, u); });
  sameApp(T.FU).forEach(function (r) { update_(T.FU, r.FU_ID, { Line_ID: toId, Origin_Line_ID: String(r.Origin_Line_ID || from.Line_ID) }, u); });
  sameApp(T.SCR).forEach(function (r) { update_(T.SCR, r.Screen_ID, { Line_ID: toId, Origin_Line_ID: String(r.Origin_Line_ID || from.Line_ID) }, u); });
  if (typeof VOICE_CALLS_ !== 'undefined') sameApp(VOICE_CALLS_).forEach(function (r) { update_(VOICE_CALLS_, r.Call_ID, { Line_ID: toId, Origin_Line_ID: String(r.Origin_Line_ID || from.Line_ID) }, u); });
  const cand = readTable_(T.CAND.name, true).rows.filter(function (c) { return c.Candidate_ID === app.Candidate_ID; })[0];
  if (cand && String(cand.Line_ID) === String(from.Line_ID)) update_(T.CAND, app.Candidate_ID, { Line_ID: toId }, u);
  update_(T.APP, app.App_ID, Object.assign({ Line_ID: toId, MRF_No: to.MRF_No, Recruiter: to.Recruiter }, extra || {}), u);
}

/** The live position that took over from a Replaced one: follows Replaced_By to the newest position that is not itself Replaced (null when there is none). */
function replacementTarget_(lines, line) {
  const byId = {}; lines.forEach(function (l) { byId[String(l.Line_ID)] = l; });
  let cur = line, hops = 0;
  while (cur && positionStatus_(cur) === 'Replaced' && hops++ < 10) cur = byId[String(cur.Replaced_By || '')];
  return cur && positionStatus_(cur) !== 'Replaced' && String(cur.Line_ID) !== String(line.Line_ID) ? cur : null;
}

/**
 * v216: a lead brings back a card that was rejected (or put on hold) on a position that has since been replaced after a backout. Only Active and On hold
 * cards move to the replacement when it is created, so a Rejected one stays on the frozen position; this moves it to the live replacement and makes it
 * Active at the same stage, with its interviews, follow-ups and screening. Before Offer only (no offer data on the card). One locked step; a repeated
 * call for a card that is already back changes nothing.
 */
function apiBringBack(appId, reason) {
  const u = currentUser_(); ensureSchema_();
  if (!isLead_(u)) throw new Error('Only a TA Lead or the Head of HR can bring a card back from a replaced position.');
  reason = clean_(String(reason || '')).trim();
  if (reason.length < 3) throw new Error('Give a short reason.');
  return withLock_(function () {
    const app = appOf_(appId);
    const lines = readTable_(T.MRF.name, true).rows;
    const from = lines.filter(function (l) { return l.Line_ID === app.Line_ID; })[0];
    if (!from) throw new Error('The card\u2019s position was not found.');
    if (positionStatus_(from) !== 'Replaced') {
      if (String(app.Status) === 'Active') return boardAfterWrite_(app.Line_ID);   // a repeated click: the card is already back
      throw new Error('This position is not replaced. Use Reactivate on the card instead.');
    }
    if (['Rejected', 'On hold'].indexOf(String(app.Status)) < 0) throw new Error('This card is ' + String(app.Status).toLowerCase() + '. Only a rejected or on-hold card can be brought back.');
    if (STAGES.indexOf(String(app.Stage)) >= STAGES.indexOf('Offer')) throw new Error('A card at Offer or later cannot be brought back here, because the offer and joining dates sit on the position.');
    const to = replacementTarget_(lines, from);
    if (!to) throw new Error('This position has no open replacement to bring the card back to.');
    requireActiveLine_(to);
    if (routeOf_(from) !== routeOf_(to)) throw new Error('The two positions use different hiring routes (' + routeOf_(from) + ' and ' + routeOf_(to) + '), so their stages differ.');
    const dup = readTable_(T.APP.name, true).rows.filter(function (a) { return a.Candidate_ID === app.Candidate_ID && a.Line_ID === String(to.Line_ID); })[0];
    if (dup) throw new Error('This candidate already has a card (' + String(dup.Status).toLowerCase() + ') in ' + (to.MRF_No || to.Line_ID) + ' \u00b7 ' + to.Position + '.');
    ensureActiveCandidate_(app.Candidate_ID, u);
    const was = String(app.Status);
    moveCardRecords_(app, from, to, u, { Status: 'Active', Status_Reason: '' });
    appendHistory_(Object.assign({}, app, { Line_ID: to.Line_ID, Recruiter: to.Recruiter, Status: 'Active' }), String(app.Stage), String(app.Stage), 'Active',
      'Brought back from ' + (from.MRF_No || from.Line_ID) + ' to ' + (to.MRF_No || to.Line_ID) + ' (was ' + was.toLowerCase() + '): ' + reason, u);
    bgvTouchLine_(from.Line_ID); bgvTouchLine_(to.Line_ID);
    const out = boardAfterWrite_(from.Line_ID);
    out.broughtBackTo = { line: String(to.Line_ID), mrf: String(to.MRF_No || ''), position: String(to.Position || '') };
    return out;
  });
}

/** The MRF a position belongs to, as a key that ignores case and spaces ('' when it has none). Positions of one MRF share it. */
function mrfKey_(l) { return String((l && l.MRF_No) || '').trim().toUpperCase(); }

/**
 * Moves a candidate's card to another position of the SAME MRF, keeping its stage, status and history. Used when one MRF has
 * several open positions and a candidate fits another one better (for example the first position's candidates were all rejected).
 * Only cards before the Offer stage move: from Offer on, the offer and joining fields live on the position. A lead can always move
 * a card; a recruiter only when they own both positions. Every check runs before the first write, the writes are in an order that
 * can safely be repeated (related records first, the card last), and a second call for a card that is already there does nothing.
 */
function apiMoveToLine(appId, toLineId, reason) {
  const u = currentUser_(); ensureSchema_();
  reason = clean_(String(reason || '')).trim();
  if (reason.length < 3) throw new Error('Give a short reason for the move.');
  const toId = String(toLineId || '').trim();
  if (!toId) throw new Error('Pick the position to move to.');
  return withLock_(function () {
    const app = appOf_(appId);
    if (String(app.Line_ID) === toId) return boardAfterWrite_(toId);   // already there: a repeated click or a retry
    const lines = readTable_(T.MRF.name, true).rows;
    const from = lines.filter(function (l) { return l.Line_ID === app.Line_ID; })[0], to = lines.filter(function (l) { return l.Line_ID === toId; })[0];
    if (!from) throw new Error('The card’s position was not found.');
    if (!to) throw new Error('The position to move to was not found.');
    if (!mrfKey_(from) || mrfKey_(from) !== mrfKey_(to)) throw new Error('A card can move only to another position of the same MRF (' + (from.MRF_No || 'this one') + ').');
    if (!(isLead_(u) || (canEditLine_(u, from) && canEditLine_(u, to)))) throw new Error('Moving a card between positions needs a TA Lead or the Head of HR unless you are the recruiter of both positions (' + (from.Recruiter || 'not assigned') + ' and ' + (to.Recruiter || 'not assigned') + ').');
    if (['Active', 'On hold'].indexOf(String(app.Status)) < 0) throw new Error('This card is ' + String(app.Status).toLowerCase() + '. Reactivate it first, then move it.');
    if (STAGES.indexOf(String(app.Stage)) >= STAGES.indexOf('Offer')) throw new Error('A card at Offer or later cannot be moved to another position yet, because the offer and joining dates sit on the position. Record the backout, or ask a TA Lead.');
    requireNotReplaced_(from);
    requireActiveLine_(to);
    if (routeOf_(from) !== routeOf_(to)) throw new Error('The two positions use different hiring routes (' + routeOf_(from) + ' and ' + routeOf_(to) + '), so their stages differ.');
    const dup = readTable_(T.APP.name, true).rows.filter(function (a) { return a.Candidate_ID === app.Candidate_ID && a.Line_ID === toId; })[0];
    if (dup) throw new Error('This candidate already has a card (' + String(dup.Status).toLowerCase() + ') in ' + (to.MRF_No || to.Line_ID) + ' · ' + to.Position + '.');
    // Every check has passed. Related records first, then the candidate, then the card, then the history: a retry repeats safely.
    moveCardRecords_(app, from, to, u);
    appendHistory_(Object.assign({}, app, { Line_ID: toId, Recruiter: to.Recruiter }), String(app.Stage), String(app.Stage), 'Moved',
      'Moved from ' + (from.MRF_No || from.Line_ID) + ' · ' + from.Position + ' (' + (from.Recruiter || 'not assigned') + ') to ' + (to.MRF_No || to.Line_ID) + ' · ' + to.Position + ' (' + (to.Recruiter || 'not assigned') + '): ' + reason, u);
    bgvTouchLine_(from.Line_ID); bgvTouchLine_(toId);
    const out = boardAfterWrite_(from.Line_ID);   // the board the person is looking at: the card is gone from it
    out.movedTo = { line: toId, mrf: String(to.MRF_No || ''), position: String(to.Position || '') };
    return out;
  });
}

/**
 * Moves an application to a stage. data carries the stage's details:
 * Screened {answers}, Technical/HR {date, by, result}, Docs {docs, exception}, Offer {offerDate, edoj, ctc},
 * Prejoin {acceptedOn}, Joined {doj}, Onboarded {onboard}; every stage accepts {note}.
 */
/** The board of a position after a write, with the position's own row (as the Positions list has it) so the page can update its list without a second request. */
function boardAfterWrite_(lineId) {
  const board = apiPipeline(lineId);
  board.position = positionRow_(lineId);
  return board;
}

function apiMoveStage(appId, toStage, data) { return timed_('apiMoveStage', apiMoveStageRun_, arguments); }
function apiMoveStageRun_(appId, toStage, data) {
  const u = currentUser_(); ensureSchema_();
  data = data || {};
  if (STAGES.indexOf(toStage) < 0) throw new Error('Unknown stage.');
  const app = appOf_(appId);
  const line0 = lineOf_(app.Line_ID);
  const line = canOnboardMove_(u, line0, toStage) ? line0 : requireOnPosition_(u, app.Line_ID);   // the Onboarding team may move fast-track cards to Hiring confirmed, Joined and Onboarded
  requireActiveLine_(line);
  if (String(app.Status) !== 'Active') throw new Error('This candidate is ' + String(app.Status).toLowerCase() + '. Reactivate them first.');
  const from = String(app.Stage), fi = STAGES.indexOf(from), ti = STAGES.indexOf(toStage);
  if (ti >= STAGES.indexOf('Offer') && fi < STAGES.indexOf('Offer')) {
    const holder = liveOfferHolder_(line.Line_ID, appId);
    if (holder) throw new Error(holder + ' already holds the offer for this position. Only one live offer is allowed: record their backout first (it creates the replacement MRF), or ask a TA Lead or the Head of HR.');
  }
  if (ti <= fi && !isLead_(u)) throw new Error('Only a TA Lead, the Head of HR or the admin can move a candidate back to an earlier stage.');
  let roundNote = '';
  if (ti > STAGES.indexOf('HR') && fi >= STAGES.indexOf('Technical') && fi <= STAGES.indexOf('HR')) {   // v218: leaving the interview stages with a further round still open is warned about, not blocked
    const open = furtherOpen_(readTable_(T.INT.name, true).rows.filter(function (i) { return i.App_ID === appId; }));
    if (open.length) {
      const names = open.map(function (i) { return String(i.Round_Label || 'Further round'); }).join(', ');
      if (!data.roundAck) throw new Error('Further round open: ' + (open.length === 1 ? 'A further interview (' + names + ') has' : open.length + ' further interviews (' + names + ') have') + ' no result yet.');
      roundNote = 'Moved on with a further round open: ' + names + '.';
    }
  }
  if (ti < fi) daySnapDropAll_();
  const patch = { Stage: toStage, Stage_Since: new Date() };
  const backWrites = [];   // what a move back undoes on the position and the candidate: written only after every check below has passed
  if (ti < fi) {   // moving back undoes what the later stages recorded on the position and the candidate, so nothing still counts the joining or the offer
    if (fi >= STAGES.indexOf('Joined') && ti < STAGES.indexOf('Joined')) {
      backWrites.push(function () { update_(T.MRF, line.Line_ID, { Actual_DOJ: '' }, u); update_(T.CAND, app.Candidate_ID, { DOJ: '' }, u); });
      patch.Actual_DOJ = '';
    }
    if (fi >= STAGES.indexOf('Offer') && ti < STAGES.indexOf('Offer')) {
      const mp = { Offer_Sent: 'No', Offer_Date: '', EDOJ: '' };
      if (String(line.Candidate_ID || '') === String(app.Candidate_ID)) mp.Candidate_ID = '';
      backWrites.push(function () { update_(T.MRF, line.Line_ID, mp, u); });
      patch.Offer_Date = ''; patch.EDOJ = ''; patch.Offer_Accepted_On = '';
    }
  }
  let outcome = '';
  let fastOut = null;
  if (ti > fi && isFast_(line)) { fastTrackSchema_(); fastOut = fastMove_(u, app, line, toStage, data); }   // fast-track route: its own checks and fields
  else if (ti > fi && toStage === 'Confirmed') {   // standard route: the department's decision is recorded as fields (result, who, date), not only as a note
    fastTrackSchema_();
    const dc = deptConfirmFields_(data);
    fastOut = { patch: dc.patch, outcome: dc.outcome, note: '' };
  }
  if (toStage === 'Screened') {
    const scr = scrOf_(appId);
    if (!data._fromScreening && sqFinalFor_(app.Line_ID) && !(scr && String(scr.Status) === 'Complete')) throw new Error('Record the screening first (candidate \u2192 Screening): this position has final screening questions.');
    patch.Screening_JSON = JSON.stringify(data.answers || {});
  }
  if (toStage === 'Technical' || toStage === 'HR') {
    const pre = toStage === 'Technical' ? 'Tech' : 'HR';
    if (!data.date || !data.result) throw new Error('Add the interview date and result.');
    const cp = {}; cp[pre + '_Interview_Date'] = parseYmd_(data.date); cp[pre + '_Interview_By'] = clean_(String(data.by || '')); cp[pre + '_Result'] = data.result;
    update_(T.CAND, app.Candidate_ID, cp, u);
    outcome = data.result;
    if (/reject/i.test(data.result)) { patch.Status = 'Rejected'; patch.Status_Reason = 'Not selected in ' + STAGE_NAMES[toStage].toLowerCase(); }
    if (/hold/i.test(data.result)) { patch.Status = 'On hold'; patch.Status_Reason = 'On hold after ' + STAGE_NAMES[toStage].toLowerCase(); }
    if (patch.Status) requireCardAct_(u, app);   // a result that rejects or holds the card is a status change: the card's recruiter, the position's recruiter or a lead
  }
  if (toStage === 'Docs') {
    const docs = data.docs || {};
    const open = DOC_SECTIONS.filter(function (s) { return ['Verified', 'NA'].indexOf(docs[s[0]]) < 0; });
    if (open.length && !String(data.exception || '').trim()) throw new Error('Sections ' + open.map(function (s) { return s[0]; }).join(', ') + ' are not verified. Verify them or record the approved exception (Policy 9.3).');
    if (open.length && String(data.note || '').trim().length < 5) throw new Error('Write the remarks: what is pending and who approved the exception. They show in the Daily review and the Daily log.');
    patch.Docs_JSON = JSON.stringify(docs);
    if (open.length) outcome = 'Conditional: ' + String(data.exception).slice(0, 200);
  }
  if (toStage === 'Offer') {
    if (!data.offerDate) throw new Error('Add the offer letter date.');
    if (ymd_(parseYmd_(data.offerDate)) > ymd_(new Date())) throw new Error('The offer letter date cannot be in the future.');
    patch.Offer_CTC = clean_(String(data.ctc || ''));
    patch.Offer_Date = parseYmd_(data.offerDate);
    patch.EDOJ = data.edoj ? parseYmd_(data.edoj) : (line.EDOJ || '');
    update_(T.MRF, line.Line_ID, { Offer_Sent: 'Yes', Offer_Date: parseYmd_(data.offerDate), EDOJ: data.edoj ? parseYmd_(data.edoj) : line.EDOJ,
      Candidate_ID: app.Candidate_ID }, u);
  }
  if (toStage === 'Prejoin') {
    if (!data.acceptedOn) throw new Error('Add the date the candidate accepted the offer.');
    if (ymd_(parseYmd_(data.acceptedOn)) > ymd_(new Date())) throw new Error('The acceptance date cannot be in the future.');
    const offD = ymd_(app.Offer_Date) || ymd_(line.Offer_Date);
    if (offD && ymd_(parseYmd_(data.acceptedOn)) < offD) throw new Error('The acceptance date cannot be before the offer date (' + offD + ').');
    patch.Offer_Accepted_On = parseYmd_(data.acceptedOn);
    patch.Risk = 'Green';
  }
  if (toStage === 'Joined') {
    if (!data.doj) throw new Error('Add the actual joining date.');
    if (ymd_(parseYmd_(data.doj)) > ymd_(new Date())) throw new Error('The actual joining date cannot be in the future. Record the joining on the day the candidate joins.');
    const offJ = ymd_(app.Offer_Date) || ymd_(line.Offer_Date);
    if (offJ && ymd_(parseYmd_(data.doj)) < offJ) throw new Error('The joining date cannot be before the offer date (' + offJ + ').');
    bgvJoinGuard_(app, data);
    update_(T.CAND, app.Candidate_ID, { DOJ: parseYmd_(data.doj) }, u);
    patch.Actual_DOJ = parseYmd_(data.doj);
    update_(T.MRF, line.Line_ID, { Offer_Sent: 'Yes', Actual_DOJ: parseYmd_(data.doj), Candidate_ID: app.Candidate_ID,
      Offer_Date: line.Offer_Date || parseYmd_(data.doj) }, u);
    patch.Risk = ''; patch.Next_Followup = '';
  }
  if (toStage === 'Onboarded') {
    const ob = data.onboard || {};
    if (!ob.induction || !ob.buddy) throw new Error('Record the induction date and the buddy assigned.');
    patch.Onboard_JSON = JSON.stringify(ob);
  }
  if (fastOut) { Object.keys(fastOut.patch).forEach(function (k) { patch[k] = fastOut.patch[k]; }); if (fastOut.outcome) outcome = fastOut.outcome; }
  backWrites.forEach(function (w) { w(); });   // every check has passed: now the move back is written
  update_(T.APP, appId, patch, u);
  if (patch.Status && patch.Status !== 'Active') cancelCardInterviews_(app, 'Card ' + String(patch.Status).toLowerCase(), u);   // v272
  appendHistory_(app, from, toStage, outcome, [data.note, fastOut && fastOut.note, roundNote].filter(function (x) { return x; }).join(' '), u);
  if (toStage === 'Offer' || toStage === 'Joined' || ti < fi) bgvTouchLine_(app.Line_ID);
  return boardAfterWrite_(app.Line_ID);
}


/**
 * A CV looked at and found not suitable for a position: the card is created at Sourced and rejected in one step, so the day
 * counts it as sourced and reviewed (a CV that was never carded would not show in the Daily review at all).
 */
function apiRejectCv(candidateId, lineId, reason) {
  const u = currentUser_(); ensureSchema_();
  if (!String(reason || '').trim()) throw new Error('Give a short reason.');
  const app = apiAddToPipeline(candidateId, lineId);
  apiSetAppStatus(app.App_ID, 'Rejected', reason, '');
  return app;
}

/**
 * Corrects the actual joining date of a candidate who is already Joined or Onboarded (Head of HR and admin, 'correct_data').
 * The same date goes to all three places that hold it (candidate, application, position), the position's stored TAT is
 * recomputed, and the stage history keeps the old and new date with the reason. The stage does not change.
 */
function apiCorrectJoiningDate(appId, newDoj, reason) {
  const u = currentUser_(); ensureSchema_();
  if (!can_(u, 'correct_data')) throw new Error('Only the Head of HR or the admin can correct a joining date.');
  const why = clean_(String(reason || '').trim());
  if (why.length < 10) throw new Error('Write the reason for the correction (at least 10 characters).');
  if (why.length > 300) throw new Error('Keep the reason under 300 characters.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(newDoj || ''))) throw new Error('Pick the corrected joining date.');
  if (String(newDoj) > ymd_(new Date())) throw new Error('The joining date cannot be in the future.');
  const app = appOf_(appId);
  if (['Joined', 'Onboarded'].indexOf(String(app.Stage)) < 0 || String(app.Status) !== 'Active') throw new Error('Only a candidate who has joined can have the joining date corrected.');
  const line = lineOf_(app.Line_ID);
  if (!line) throw new Error('The position was not found.');
  const old = ymd_(app.Actual_DOJ) || ymd_(line.Actual_DOJ);
  if (old === String(newDoj)) throw new Error('That is already the recorded joining date.');
  const floor = ymd_(app.Offer_Accepted_On) || ymd_(app.Offer_Date) || ymd_(line.Offer_Date);
  if (floor && String(newDoj) < floor) throw new Error('The joining date cannot be before the offer was accepted (' + floor + ').');
  const nd = parseYmd_(newDoj);
  update_(T.CAND, app.Candidate_ID, { DOJ: nd }, u);
  update_(T.APP, appId, { Actual_DOJ: nd }, u);
  const patch = { Actual_DOJ: nd };
  Object.assign(patch, storedTat_(computeTat_(Object.assign({}, line, { Actual_DOJ: nd }), tatContext_())));
  update_(T.MRF, line.Line_ID, patch, u);
  appendHistory_(app, String(app.Stage), String(app.Stage), 'Date corrected', 'Joining date ' + (old || 'blank') + ' to ' + newDoj + ': ' + why, u);
  daySnapDropAll_();
  bgvTouchLine_(app.Line_ID);
  const out = boardAfterWrite_(app.Line_ID), warnings = [];
  if (old && old.slice(0, 7) !== String(newDoj).slice(0, 7)) warnings.push('The joining moved to another month, so the monthly joined counts and KPIs change.');
  out.warnings = warnings;
  return out;
}

/** Rejects, holds, withdraws (backs out) or reactivates an application. */
function apiSetAppStatus(appId, status, reason, backoutDate) { return timed_('apiSetAppStatus', apiSetAppStatusRun_, arguments); }
function apiSetAppStatusRun_(appId, status, reason, backoutDate) {
  const u = currentUser_(); ensureSchema_();
  if (['Active', 'Rejected', 'On hold', 'Withdrawn'].indexOf(status) < 0) throw new Error('Unknown status.');
  const app = appOf_(appId);
  const line = requireCardAct_(u, app);
  requireNotReplaced_(line);
  if (status === 'Active') { requireActiveLine_(line); ensureActiveCandidate_(app.Candidate_ID, u); }
  if (status !== 'Active' && !String(reason || '').trim()) throw new Error('Give a short reason.');
  const stage = String(app.Stage);
  if (status === 'Active' && STAGES.indexOf(stage) >= STAGES.indexOf('Offer')) {
    const holder = liveOfferHolder_(line.Line_ID, appId);
    if (holder) throw new Error(holder + ' already holds the offer for this position, so this candidate cannot be reactivated at the offer stage.');
  }
  const backout = status === 'Withdrawn' && ['Offer', 'Prejoin'].indexOf(stage) >= 0;
  if (status !== 'Active' && STAGES.indexOf(stage) >= STAGES.indexOf('Joined')) throw new Error('This candidate has already joined. Ask a TA Lead or the Head of HR to move the card back first if the joining was recorded in error.');
  if (status === 'Rejected' && ['Offer', 'Prejoin'].indexOf(stage) >= 0) throw new Error('A candidate who holds an offer cannot be rejected here. If they backed out, use \u201cRecord backout\u201d.');
  const patch = { Status: status, Status_Reason: clean_(String(reason || '')), Risk: status === 'Active' ? app.Risk : '' };
  let when = null;
  if (backout) {
    when = backoutDate ? parseYmd_(backoutDate) : parseYmd_(ymd_(new Date()));
    if (!when || isNaN(when)) throw new Error('Add the backout date.');
    if (ymd_(when) > ymd_(new Date())) throw new Error('The backout date cannot be in the future.');
    if (app.Offer_Date && ymd_(when) < ymd_(app.Offer_Date)) throw new Error('The backout date cannot be before this candidate\u2019s offer date (' + ymd_(app.Offer_Date) + ').');
    patch.Backout_Date = when; patch.Backout_Reason = clean_(String(reason || ''));
  }
  if (!backout) {
    // v198: a candidate who holds the offer holds the position's offer details too. On hold at Offer / Pre-joining releases them (the position is Open again);
    // reactivating restores them from the card, as long as nobody else holds the offer (checked above).
    const atOffer = ['Offer', 'Prejoin'].indexOf(stage) >= 0, wasHold = String(app.Status) === 'On hold';
    const release = status === 'On hold' && atOffer && String(app.Status) === 'Active';
    const restore = status === 'Active' && atOffer && wasHold && !!ymd_(app.Offer_Date) && String(line.Offer_Sent || '').toUpperCase() !== 'YES';
    update_(T.APP, appId, patch, u);
    if (status !== 'Active') cancelCardInterviews_(app, 'Card ' + status.toLowerCase(), u);   // v272
    if (release) {
      const mp = { Offer_Sent: 'No', Offer_Date: '', EDOJ: '' };
      if (String(line.Candidate_ID || '') === String(app.Candidate_ID)) mp.Candidate_ID = '';
      update_(T.MRF, line.Line_ID, mp, u);
      bgvTouchLine_(line.Line_ID);
    } else if (restore) {
      update_(T.MRF, line.Line_ID, { Offer_Sent: 'Yes', Offer_Date: app.Offer_Date, EDOJ: app.EDOJ || line.EDOJ || '', Candidate_ID: app.Candidate_ID }, u);
      bgvTouchLine_(line.Line_ID);
    }
    appendHistory_(app, stage, stage, status, (release ? 'Offer released on the position. ' : restore ? 'Offer restored on the position. ' : '') + String(reason || ''), u);
    return boardAfterWrite_(app.Line_ID);
  }
  // One backout is one piece of work: under one lock, and a retry after an interruption finishes the replacement
  // without writing the withdrawal and its history a second time.
  const reopen = !!reopenFrom_() && ymd_(when) >= reopenFrom_();   // ADR-082: from this date a backout reopens the same MRF; before it, or with no date set, the replacement path below
  return withLock_(function () {
    const fresh = appOf_(appId), done = String(fresh.Status) === 'Withdrawn' && !!ymd_(fresh.Backout_Date);
    /* The position is read again inside the lock: a call that waited for the lock while another one finished the backout finds the replacement already there and returns it. */
    const lineNow = readTable_(T.MRF.name, true).rows.filter(function (l) { return l.Line_ID === line.Line_ID; })[0] || line;
    if (reopen) {
      if (!done) {
        update_(T.APP, appId, patch, u);
        appendHistory_(app, stage, stage, 'Backout', reason, u);
      }
      const when3 = done ? parseYmd_(ymd_(fresh.Backout_Date)) : when;
      const again = done && ymd_(lineNow.Last_Backout_On) === ymd_(when3) && String(lineNow.Offer_Sent || '').toUpperCase() !== 'YES';   // a retry after an interruption, or a second call: already reopened
      const count = again ? Number(lineNow.Backout_Count) || 1 : reopenAfterBackout_(lineNow, fresh, when3, String(reason || fresh.Backout_Reason || ''), u);
      bgvTouchLine_(lineNow.Line_ID);   // after the line is updated, so the backed-out candidate's cases are cancelled and the next holder's are opened
      const outR = apiPipeline(lineNow.Line_ID);
      outR.reopened = { line: lineNow.Line_ID, mrf: String(lineNow.MRF_No || lineNow.Line_ID), count: count, date: ymd_(when3) };
      return outR;
    }
    if (done && lineNow.Replaced_By) {
      const existing = readTable_(T.MRF.name).rows.filter(function (l) { return l.Line_ID === lineNow.Replaced_By; })[0];
      const out0 = apiPipeline(lineNow.Replaced_By);
      out0.replacement = { from: line.Line_ID, fromMrf: String(line.MRF_No || line.Line_ID), to: lineNow.Replaced_By, toMrf: String(existing ? existing.MRF_No : lineNow.Replaced_By), moved: 0 };
      return out0;
    }
    if (!done) {
      update_(T.APP, appId, patch, u);
      appendHistory_(app, stage, stage, 'Backout', reason, u);
      bgvTouchLine_(app.Line_ID);
    }
    const when2 = done ? parseYmd_(ymd_(fresh.Backout_Date)) : when;
    const repl = createReplacement_(lineNow, fresh, when2, String(reason || fresh.Backout_Reason || ''), u);
    const out = apiPipeline(repl.Line_ID);
    out.replacement = { from: line.Line_ID, fromMrf: String(line.MRF_No || line.Line_ID), to: repl.Line_ID, toMrf: String(repl.MRF_No), moved: repl._moved };
    return out;
  });
}

/** Changes the expected joining date of an offered or pre-joining candidate (position and card together); the recruiter of the position or a lead. */
function apiSetEdoj(appId, date) {
  const u = currentUser_(); ensureSchema_();
  const app = appOf_(appId);
  const line = requireLineEdit_(u, app.Line_ID);
  requireNotReplaced_(line);
  if (String(app.Status) !== 'Active' || ['Offer', 'Prejoin'].indexOf(String(app.Stage)) < 0) throw new Error('The expected joining date can be changed only while the candidate is at Offer or Pre-joining.');
  const d = parseYmd_(date);
  if (!d || isNaN(d)) throw new Error('Pick the new expected joining date.');
  const off = ymd_(app.Offer_Date) || ymd_(line.Offer_Date);
  if (off && ymd_(d) < off) throw new Error('The expected joining date cannot be before the offer date (' + off + ').');
  const was = ymd_(line.EDOJ) || ymd_(app.EDOJ);
  update_(T.MRF, line.Line_ID, { EDOJ: d }, u);
  update_(T.APP, appId, { EDOJ: d }, u);
  appendHistory_(app, String(app.Stage), String(app.Stage), 'Expected joining changed', (was ? was + ' to ' : 'set to ') + ymd_(d), u);
  return boardAfterWrite_(app.Line_ID);
}

/**
 * Finds a candidate by name, candidate id or mobile digits (4 or more) among the pipeline cards the user may see: a lead sees every
 * position, anyone else only the positions where they are the recruiter. For the Pipeline page's search box. Returns at most 15,
 * active cards first and then the most recently moved; only the last 4 digits of the mobile leave the server.
 */
function apiPipelineFind(q) {
  const u = currentUser_(); ensureSchema_();
  const words = String(q || '').toLowerCase().split(/\s+/).filter(String).slice(0, 5);
  if (!words.length || words.join('').length < 2) return [];
  const lines = {}; readTable_(T.MRF.name).rows.forEach(function (l) { lines[l.Line_ID] = l; });
  const cands = {}; readTable_(T.CAND.name).rows.forEach(function (c) { cands[c.Candidate_ID] = c; });
  const lead = isLead_(u), me = String(u.recruiter || '').trim().toLowerCase(), out = [], tagMap = posRecMap_();
  readTable_(T.APP.name).rows.forEach(function (a) {
    const c = cands[a.Candidate_ID], l = lines[a.Line_ID];
    if (!c || !l || positionStatus_(l) === 'Removed') return;
    if (!lead && String(l.Recruiter || '').trim().toLowerCase() !== me && !(tagMap[String(l.Line_ID)] || []).some(function (n) { return String(n).trim().toLowerCase() === me; })) return;
    const hay = (String(c.Name || '') + ' ' + String(c.Candidate_ID || '')).toLowerCase(), mob = String(c.Mobile || '').replace(/\D/g, '');
    const ok = words.every(function (w) { const d = w.replace(/\D/g, ''); return hay.indexOf(w) >= 0 || (d.length >= 4 && mob.indexOf(d) >= 0); });
    if (!ok) return;
    out.push({ name: String(c.Name || ''), cand: String(c.Candidate_ID), last4: mob.slice(-4), stage: STAGE_NAMES[String(a.Stage)] || String(a.Stage), status: String(a.Status),
      mrf: String(l.MRF_No || ''), position: String(l.Position || ''), dept: String(l.Dept || ''), recruiter: String(l.Recruiter || ''), line: String(l.Line_ID), app: String(a.App_ID),
      at: a.Stage_Since instanceof Date ? a.Stage_Since.getTime() : 0 });
  });
  out.sort(function (x, y) { return ((y.status === 'Active') - (x.status === 'Active')) || (y.at - x.at); });
  return out.slice(0, 15).map(function (o) { delete o.at; return o; });
}

/** Name of the candidate who holds the live offer on a position (at offer, pre-joining, joined or onboarded), if any. */
function liveOfferHolder_(lineId, exceptAppId) {
  const live = readTable_(T.APP.name).rows.filter(function (a) {
    return a.Line_ID === lineId && a.App_ID !== exceptAppId && String(a.Status) === 'Active' && STAGES.indexOf(String(a.Stage)) >= STAGES.indexOf('Offer');
  })[0];
  if (!live) return '';
  const c = readTable_(T.CAND.name).rows.filter(function (x) { return x.Candidate_ID === live.Candidate_ID; })[0];
  return c ? String(c.Name) : live.Candidate_ID;
}
function requireNotReplaced_(line) {
  if (positionStatus_(line) === 'Removed') throw new Error('This position was removed because it was created in error. A TA Lead or the Head of HR can restore it.');
  if (positionStatus_(line) === 'Replaced') {
    const to = readTable_(T.MRF.name).rows.filter(function (l) { return l.Line_ID === line.Replaced_By; })[0];
    throw new Error('This position was closed after a backout and replaced by ' + (to ? (to.MRF_No || to.Line_ID) : line.Replaced_By) + '. Work on the replacement.');
  }
}

/** Replacement MRF number: J00039 \u2192 J00039-R1 \u2192 J00039-R2. */
function replacementMrfNo_(line) {
  const base = String(line.MRF_No || line.Line_ID).trim();
  const m = base.match(/^(.*)-R(\d+)$/);
  return m ? m[1] + '-R' + (Number(m[2]) + 1) : base + '-R1';
}

/** BACKOUT_REOPEN_FROM (yyyy-mm-dd), '' when empty or not a date: from this date a backout reopens the same MRF instead of raising a replacement (v189: the setting exists, nothing reads it yet). */
function reopenFrom_() {
  const v = settings_().BACKOUT_REOPEN_FROM, d = ymd_(v instanceof Date ? v : String(v == null ? '' : v).replace(/^'/, '').trim());
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '';
}
/**
 * Every dated backout, from the candidates' cards and from older lines (v189, groundwork for keeping the same MRF after a backout).
 * A card that is Withdrawn at Offer or Pre-joining with a Backout_Date is one event; a line with a Backout_Date that no card event on
 * that line matches (backouts from before the pipeline existed) is one more. Reproduces the line-based counts month by month, and keeps
 * counting right once a line holds several backouts. Nothing reads it yet.
 */
function backoutEventsFrom_(lines, apps) {
  const byLine = {}, events = [], seen = {};
  lines.forEach(function (l) { byLine[String(l.Line_ID)] = l; });
  const ev = function (l, lineId, app, cand, day, reason, source) {
    return { line: lineId, mrf: String((l && l.MRF_No) || ''), position: String((l && l.Position) || ''), app: app, candidate: cand, date: day, reason: reason, recruiter: String((l && l.Recruiter) || ''), source: source };
  };
  apps.forEach(function (a) {
    const day = ymd_(a.Backout_Date);
    if (String(a.Status) !== 'Withdrawn' || !day || ['Offer', 'Prejoin'].indexOf(String(a.Stage)) < 0) return;
    const id = String(a.Line_ID);
    events.push(ev(byLine[id], id, String(a.App_ID || ''), String(a.Candidate_ID || ''), day, String(a.Backout_Reason || ''), 'card'));
    seen[id + '|' + day] = true;
  });
  lines.forEach(function (l) {
    const day = ymd_(l.Backout_Date), id = String(l.Line_ID);
    if (day && !seen[id + '|' + day]) events.push(ev(l, id, '', String(l.Candidate_ID || ''), day, '', 'line'));
  });
  return events.sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; });
}
/** The events of backoutEventsFrom_ grouped by line, for the readers that go line by line (v190): {Line_ID: [event, ...]}. */
function backoutsByLine_(lines, apps) {
  const by = {};
  backoutEventsFrom_(lines, apps).forEach(function (e) { (by[e.line] = by[e.line] || []).push(e); });
  return by;
}
/** backoutEventsFrom_ over the sheets, optionally within [from, to] (yyyy-mm-dd, both inclusive). */
function backoutEvents_(from, to) {
  return backoutEventsFrom_(readTable_(T.MRF.name).rows, readTable_(T.APP.name).rows).filter(function (e) { return (!from || e.date >= from) && (!to || e.date <= to); });
}

/**
 * ADR-082 (v191): after a backout dated on or after BACKOUT_REOPEN_FROM the same position is reopened instead of raising a replacement.
 * The line keeps its number, documents, approval, recruiter history and TAT start; the offer fields of the candidate who backed out are
 * cleared (the same fields a replacement does not copy), the status derives back to Open, and the other live cards stay where they are.
 * The backout itself stays on the candidate's card (backoutEvents_); the line keeps only Backout_Count and Last_Backout_On, and a
 * Remarks note with what was cleared (offer date, expected joining, notice) so a reinstatement can restore it. Called inside the lock.
 * Returns the new Backout_Count.
 */
function reopenAfterBackout_(line, app, when, reason, u) {
  const day = ymd_(when), count = (Number(line.Backout_Count) || 0) + 1;
  const cand = readTable_(T.CAND.name).rows.filter(function (c) { return c.Candidate_ID === app.Candidate_ID; })[0] || {};
  const bits = ['offer ' + (ymd_(app.Offer_Date) || ymd_(line.Offer_Date) || 'date not recorded'), 'expected joining ' + (ymd_(line.EDOJ) || ymd_(app.EDOJ) || 'not recorded')];
  if (Number(line.Notice_Period_Days)) bits.push('notice ' + Number(line.Notice_Period_Days) + ' days');
  const note = 'Backout ' + count + ' on ' + day + ': ' + String(cand.Name || app.Candidate_ID) + ' (' + bits.join(', ') + ')' + (reason ? '. ' + reason : '') + '. Position reopened.';
  const prior = String(line.Remarks || '').trim();
  const patch = { Offer_Sent: 'No', Offer_Date: '', EDOJ: '', Candidate_ID: '', Backout_Date: '', Notice_Period_Days: '', Notice_Proof_File: '', Notice_Ext_Status: '', Notice_Ext_Note: '',
    Notice_Ext_By: '', Notice_Ext_On: '', BGV_Prev_Org_Date: '', BGV_Current_Org_Date: '', BGV_Remarks: '', BGV_Prev_Org_File: '', BGV_Current_Org_File: '',
    Remarks: clean_((prior ? prior + ' | ' : '') + note), Backout_Count: count, Last_Backout_On: when };
  Object.assign(patch, storedTat_(computeTat_(Object.assign({}, line, patch), tatContext_())));
  update_(T.MRF, line.Line_ID, patch, u);
  return count;
}

/**
 * Policy 9.5: when the selected candidate backs out, the position closes as "Replaced" and a new
 * MRF is raised with a reference to the old one. Its TAT counts from the original start date.
 * Other active candidates on the old position move to the new one.
 */
function createReplacement_(line, app, when, reason, u) {
  const t = readTable_(T.MRF.name, true);
  const skip = ['Line_ID', 'MRF_No', 'Offer_Sent', 'Offer_Date', 'EDOJ', 'Actual_DOJ', 'Backout_Date', 'Candidate_ID', 'Replaced_By', 'Replaced_On',
    'Parent_Line_ID', 'TAT_Start_From', 'No_Vacancy_Date', 'Not_Needed_Date', 'Remarks', 'Position_Status', 'Standard_TAT', 'Exemption_Days', 'Final_TAT',
    'TAT_End_Date', 'Days_Taken', 'TAT_Result', 'BGV_Prev_Org_Date', 'BGV_Current_Org_Date', 'BGV_Remarks', 'BGV_Prev_Org_File', 'BGV_Current_Org_File',
    'Notice_Period_Days', 'Notice_Proof_File', 'Notice_Ext_Status', 'Notice_Ext_Note', 'Notice_Ext_By', 'Notice_Ext_On',
    'Created_By', 'Created_At', 'Updated_By', 'Updated_At', 'Reconciled_On', 'Reconciled_By', 'Reconcile_Note'];
  const obj = {};
  t.headers.forEach(function (h) { if (skip.indexOf(h) < 0 && line[h] !== undefined) obj[h] = line[h]; });
  const c = readTable_(T.CAND.name).rows.filter(function (x) { return x.Candidate_ID === app.Candidate_ID; })[0] || {};
  obj.MRF_No = replacementMrfNo_(line);
  obj.Parent_Line_ID = line.Line_ID;
  obj.TAT_Start_From = parseYmd_(posStart_(line) || tatStart_(line));   // the position's own start; the recruiter clock restarts at a handover (v179)
  obj.Approval_Status = 'Approved';
  obj.Offer_Sent = 'No';
  obj.Vacancy_Reason = 'Replacement';
  obj.Remarks = 'Replacement for ' + (line.MRF_No || line.Line_ID) + ' after ' + (c.Name || app.Candidate_ID) + ' backed out on ' + ymd_(when) + (reason ? ' (' + reason + ')' : '') + '.';
  Object.assign(obj, storedTat_(computeTat_(obj, tatContext_())));
  const repl = insert_(T.MRF, obj, u);
  try { posRecSetLead_(repl.Line_ID, repl.Recruiter, u); } catch (e) { console.error('Replacement lead row: ' + e); }   // v183: the replacement records its holder like any position, so later handovers have a history
  update_(T.MRF, line.Line_ID, { Replaced_By: repl.Line_ID, Replaced_On: when, Backout_Date: when, Candidate_ID: app.Candidate_ID }, u);
  const moved = [];
  readTable_(T.APP.name, true).rows.forEach(function (a) {
    if (a.Line_ID !== line.Line_ID || a.App_ID === app.App_ID || ['Active', 'On hold'].indexOf(String(a.Status)) < 0) return;
    update_(T.APP, a.App_ID, { Line_ID: repl.Line_ID, MRF_No: repl.MRF_No }, u);
    appendHistory_(Object.assign({}, a, { Line_ID: repl.Line_ID }), a.Stage, a.Stage, 'Moved', 'Moved to replacement ' + repl.MRF_No + ' after the backout on ' + (line.MRF_No || line.Line_ID), u);
    readTable_(T.INT.name, true).rows.forEach(function (i) { if (i.App_ID === a.App_ID && i.Status === 'Scheduled') update_(T.INT, i.Interview_ID, { Line_ID: repl.Line_ID }, u); });
    const cc = readTable_(T.CAND.name).rows.filter(function (x) { return x.Candidate_ID === a.Candidate_ID; })[0];
    if (cc && cc.Line_ID === line.Line_ID) update_(T.CAND, a.Candidate_ID, { Line_ID: repl.Line_ID }, u);
    moved.push(a.App_ID);
  });
  repl._moved = moved.length;
  return repl;
}


/* ---------------- A candidate who backed out confirms they will join (Head of HR, Admin) ---------------- */

/** What stands in the way of reinstating a backed-out card, and which live cards would move back from the replacement MRF. */
function reinstateInfo_(app) {
  const line = lineOf_(app.Line_ID), blockers = [];
  const cand = readTable_(T.CAND.name).rows.filter(function (c) { return c.Candidate_ID === app.Candidate_ID; })[0];
  const out = { line: line, repl: null, move: [], blockers: blockers, candName: cand ? String(cand.Name) : String(app.Candidate_ID), resume: false };
  if (!line) { blockers.push('The position was not found.'); return out; }
  if (String(app.Status) !== 'Withdrawn' || !ymd_(app.Backout_Date) || ['Offer', 'Prejoin'].indexOf(String(app.Stage)) < 0) {
    blockers.push('This card is not a backout at Offer or Pre-joining, so there is nothing to reverse.'); return out;
  }
  if (!String(line.Replaced_By || '').trim()) { out.resume = true; }   // the position is already open again (an interrupted reinstatement): finish it
  else {
    const repl = lineOf_(line.Replaced_By);
    if (!repl) { blockers.push('The replacement MRF was not found.'); return out; }
    out.repl = repl;
    const mrf = String(repl.MRF_No || repl.Line_ID);
    const holder = liveOfferHolder_(repl.Line_ID, '');
    if (holder) blockers.push(holder + ' already holds the offer on ' + mrf + '. Record that backout first, or ask the Head of HR to decide which candidate keeps the position.');
    if (repl.Actual_DOJ) blockers.push('A candidate has already joined on ' + mrf + ', so it cannot be removed.');
    if (String(repl.Replaced_By || '').trim()) blockers.push(mrf + ' was itself replaced after another backout.');
    out.move = readTable_(T.APP.name).rows.filter(function (a) { return a.Line_ID === repl.Line_ID && ['Active', 'On hold'].indexOf(String(a.Status)) >= 0; });
  }
  const other = liveOfferHolder_(line.Line_ID, app.App_ID);
  if (other) blockers.push(other + ' already holds the offer on ' + String(line.MRF_No || line.Line_ID) + '.');
  readTable_(T.APP.name).rows.forEach(function (a) {   // the same person may meanwhile have accepted an offer somewhere else
    if (a.Candidate_ID !== app.Candidate_ID || a.App_ID === app.App_ID || String(a.Status) !== 'Active' || STAGES.indexOf(String(a.Stage)) < STAGES.indexOf('Offer')) return;
    const ol = lineOf_(a.Line_ID);
    blockers.push(out.candName + ' now holds an offer on ' + (ol ? String(ol.MRF_No || ol.Line_ID) : a.Line_ID) + '. Settle that first.');
  });
  if (positionStatus_(Object.assign({}, line, { Replaced_By: '' })) === 'Removed') blockers.push('This position was removed. Restore it first.');
  return out;
}

function requireReinstater_(u) {
  if (!can_(u, 'withdraw_offer')) throw new Error('Only the Head of HR or the admin can reinstate a candidate who backed out.');
}

/** For the confirmation dialog: whether the reinstatement is possible and what it will do. */
function apiReinstatePreview(appId) {
  const u = currentUser_(); ensureSchema_(); requireReinstater_(u);
  const info = reinstateInfo_(appOf_(appId));
  return { allowed: info.blockers.length === 0, blockers: info.blockers, candidate: info.candName,
    mrf: info.line ? String(info.line.MRF_No || info.line.Line_ID) : '', replMrf: info.repl ? String(info.repl.MRF_No || info.repl.Line_ID) : '', moveCount: info.move.length,
    offerDate: ymd_((appOf_(appId)).Offer_Date) || (info.line ? ymd_(info.line.Offer_Date) : ''),
    edoj: info.line ? (ymd_(info.line.EDOJ) || ymd_(appOf_(appId).EDOJ)) : '', today: ymd_(new Date()) };
}

/**
 * The candidate who backed out confirms they will join: the card becomes Active again on the same MRF, the replacement MRF is
 * removed (its live cards move back) and the position is open again as Offered. The earlier backout stays in the history. Under
 * one lock; a retry after an interruption finishes the remaining steps.
 */
function apiReinstateBackout(appId, d) {
  const u = currentUser_(); ensureSchema_(); requireReinstater_(u);
  d = d || {};
  const reason = clean_(String(d.reason || '')).trim();
  if (!reason) throw new Error('Add the reason: who confirmed, when and how.');
  const given = d.edoj ? ymd_(parseYmd_(d.edoj)) : '';
  return withLock_(function () {
    const app = appOf_(appId);
    const first = lineOf_(app.Line_ID);
    if (String(app.Status) === 'Active' && first && !String(first.Replaced_By || '').trim() && !ymd_(app.Backout_Date)) return apiPipeline(app.Line_ID);   // already done
    const info = reinstateInfo_(app);
    if (info.blockers.length) throw new Error(info.blockers[0]);
    const line = info.line, off = ymd_(app.Offer_Date) || ymd_(line.Offer_Date);
    if (given && off && given < off) throw new Error('The expected joining date cannot be before the offer date (' + off + ').');
    // A new date replaces the one on record; with none given the one on record stays, but only if it is still ahead.
    const prior = ymd_(line.EDOJ) || ymd_(app.EDOJ), use = given || prior, todayS = ymd_(new Date());
    if (!use || use < todayS) throw new Error(given ? 'The expected joining date cannot be in the past.' : 'Add the new expected joining date: ' + (prior ? 'the earlier one (' + prior + ') has already passed.' : 'none is recorded.'));
    const edoj = parseYmd_(use);
    ensureActiveCandidate_(app.Candidate_ID, u);
    const mrf = String(line.MRF_No || line.Line_ID), stage = String(app.Stage);
    if (info.repl) {
      info.move.forEach(function (a) {   // the reverse of createReplacement_: live cards, their interviews and the candidate link go back
        update_(T.APP, a.App_ID, { Line_ID: line.Line_ID, MRF_No: line.MRF_No, Recruiter: line.Recruiter }, u);
        appendHistory_(Object.assign({}, a, { Line_ID: line.Line_ID }), a.Stage, a.Stage, 'Moved', 'Moved back to ' + mrf + ' because the backout was reversed', u);
        readTable_(T.INT.name, true).rows.forEach(function (i) { if (i.App_ID === a.App_ID && i.Status === 'Scheduled') update_(T.INT, i.Interview_ID, { Line_ID: line.Line_ID }, u); });
        const cc = readTable_(T.CAND.name).rows.filter(function (x) { return x.Candidate_ID === a.Candidate_ID; })[0];
        if (cc && cc.Line_ID === info.repl.Line_ID) update_(T.CAND, a.Candidate_ID, { Line_ID: line.Line_ID }, u);
      });
      const rp = { Approval_Status: 'Created in error', Closure_Reason: ('Backout reversed: ' + info.candName + ' will join ' + mrf).slice(0, 300) };
      update_(T.MRF, info.repl.Line_ID, Object.assign(rp, storedTat_(computeTat_(Object.assign({}, info.repl, rp), tatContext_()))), u);
    }
    const lp = { Replaced_By: '', Replaced_On: '', Backout_Date: '', Candidate_ID: app.Candidate_ID, Offer_Sent: 'Yes', EDOJ: edoj };
    if (Number(line.Backout_Count) > 0) {   // a position that was reopened after this backout (ADR-082): give back the offer date and take this backout off the count
      if (!ymd_(line.Offer_Date) && ymd_(app.Offer_Date)) lp.Offer_Date = app.Offer_Date;
      const left = backoutEventsFrom_([line], readTable_(T.APP.name).rows.filter(function (a) { return a.Line_ID === line.Line_ID && a.App_ID !== app.App_ID; }));
      lp.Backout_Count = Math.max(0, Number(line.Backout_Count) - 1);
      lp.Last_Backout_On = left.length ? parseYmd_(left[left.length - 1].date) : '';
    }
    update_(T.MRF, line.Line_ID, Object.assign(lp, storedTat_(computeTat_(Object.assign({}, line, lp), tatContext_()))), u);
    update_(T.APP, appId, { Status: 'Active', Status_Reason: '', Backout_Date: '', Backout_Reason: '', EDOJ: edoj, Risk: 'Amber',
      Next_Followup: parseYmd_(ymd_(new Date(Date.now() + 2 * 86400000))) }, u);
    appendHistory_(app, stage, stage, 'Backout reversed', reason, u);
    bgvTouchLine_(line.Line_ID);
    daySnapDropAll_();
    return apiPipeline(line.Line_ID);
  });
}

/** Pre-joining fail-safe: logs a check-in with the candidate and sets the risk and next check-in. */
function apiAddFollowup(appId, data) { return once_('apiAddFollowup', apiAddFollowupRun_, arguments); }   // v247
function apiAddFollowupRun_(appId, data) {
  const u = currentUser_(); ensureSchema_();
  const app = appOf_(appId);
  requireOnPosition_(u, app.Line_ID);
  if (!data.date || !data.mode || !data.risk) throw new Error('Date, mode and risk are required.');
  if (['Green', 'Amber', 'Red'].indexOf(data.risk) < 0) throw new Error('Risk must be Green, Amber or Red.');
  withLock_(function () {
    const t = readTable_(T.FU.name, true);
    let n = 0;
    t.rows.forEach(function (r) { const m = String(r.FU_ID).match(/(\d+)$/); if (m) n = Math.max(n, +m[1]); });
    const o = { FU_ID: 'FU-' + String(n + 1).padStart(5, '0'), App_ID: appId, Candidate_ID: app.Candidate_ID, Line_ID: app.Line_ID,
      FU_Date: parseYmd_(data.date), Mode: data.mode, Response: clean_(String(data.response || '')), Risk: data.risk,
      Next_Date: data.next ? parseYmd_(data.next) : '', Note: clean_(String(data.note || '').slice(0, 1000)), By: u.email, Created_At: new Date() };
    t.sheet.getRange(t.sheet.getLastRow() + 1, 1, 1, t.headers.length).setValues([t.headers.map(function (h) { return o[h] === undefined ? '' : o[h]; })]);
    dropStale_(T.FU.name);
  });
  update_(T.APP, appId, { Risk: data.risk, Next_Followup: data.next ? parseYmd_(data.next) : '' }, u);
  return apiPipeline(app.Line_ID);
}

/** MRF received on <= JD confirmed on <= screening questions confirmed on, none in the future. */
function checkConfirmDates_(rec) {
  const r = ymd_(rec.Receipt_Date), j = ymd_(rec.JD_Confirmed_Date), q = ymd_(rec.SQ_Confirmed_Date), today = ymd_(new Date());
  if (j && j > today) throw new Error('The JD confirmed date cannot be in the future.');
  if (q && q > today) throw new Error('The screening questions confirmed date cannot be in the future.');
  if (j && r && j < r) throw new Error('The JD confirmed date cannot be before the MRF received date.');
  if (q && !j) throw new Error('Add the JD confirmed date first; screening questions are confirmed after the JD.');
  if (q && q < j) throw new Error('The screening questions confirmed date cannot be before the JD confirmed date.');
}

/** Saves the screening questions and, optionally, the date the department confirmed them. */
function apiSaveScreeningQuestions(lineId, questions, confirmedOn) { return once_('apiSaveScreeningQuestions', apiSaveScreeningQuestionsRun_, arguments); }   // v247: each save makes a new version, so a repeat must not make another
function apiSaveScreeningQuestionsRun_(lineId, questions, confirmedOn) {
  const u = currentUser_(); ensureSchema_();
  const line = requireLineEdit_(u, lineId);
  if (confirmedOn) throw new Error('Record the department\u2019s confirmation in JD & questions (share the questions, then record their reply).');
  let raw = Array.isArray(questions) ? (questions.length && typeof questions[0] === 'object' ? questions : sqParse_(questions)) : (questions && questions.items) || [];
  if (!raw.length) throw new Error('Add at least one screening question.');
  if (Array.isArray(questions) && questions.length && typeof questions[0] !== 'object') {
    // v256: a plain list of question texts (the old editor, a cached page) must not wipe the details already written. A question whose text is unchanged keeps its full item (section, type, what is needed, limits, importance, knock-out, notes).
    const have = {}; sqParse_(String(line.Screening_Questions || '[]')).forEach(function (it) { have[String(it.q || '').trim().toLowerCase()] = it; });
    raw = raw.map(function (it) { return have[String(it.q || '').trim().toLowerCase()] || it; });
  }
  const items = sqNormalize_(raw);
  pdocAdd_(u, lineId, 'SQ', { content: JSON.stringify({ v: 2, items: items }), source: 'Written in the CRM' });
  const rec = lineOf_(lineId);
  return { questions: items.map(function (i) { return i.q; }), items: items, confirmed: ymd_(rec.SQ_Confirmed_Date), state: pdocState_(lineId) };
}

function apiSaveJobPost(data) { return once_('apiSaveJobPost', apiSaveJobPostRun_, arguments, !(data && data.Post_ID)); }   // v247: a new post is written once; an edit always saves
function apiSaveJobPostRun_(data) {
  const u = currentUser_(); ensureSchema_();
  const line = requireLineEdit_(u, data.Line_ID);
  if (data.Post_ID) {   // the post being changed must belong to the position the caller may edit
    const ex = readTable_(T.POST.name).rows.filter(function (r) { return String(r.Post_ID) === String(data.Post_ID); })[0];
    if (!ex) throw new Error('That job post was not found.');
    if (String(ex.Line_ID) !== String(data.Line_ID)) throw new Error('That job post belongs to another position.');
  }
  const patch = prepare_(T.POST, data);
  if (!patch.Channel || !patch.Posted_On) throw new Error('Channel and posting date are required.');
  if (patch.Post_Type === 'Internal (IJP)' && patch.Closes_On && daysBetween_(ymd_(patch.Posted_On), ymd_(patch.Closes_On)) < 21) {
    patch.Notes = String(patch.Notes || '') + (patch.Notes ? ' ' : '') + '[IJP window shorter than 15 working days]';
  }
  patch.MRF_No = line.MRF_No;
  if (!data.Post_ID) {
    const st = pdocState_(data.Line_ID);
    patch.JD_Version = st.jdFinal ? st.jdFinalVersion : (st.jdVersion || '');
    patch.SQ_Version = st.sqFinal ? st.sqFinalVersion : (st.sqVersion || '');
    if (!st.readyToPost) {
      const reason = String(data.Override_Reason || '').trim();
      if (!reason || !isHeadHr_(u)) throw new Error('Post the job only after the department has validated the JD and the screening questions (' + (st.jdFinal ? '' : 'JD not final') + (!st.jdFinal && !st.sqFinal ? ', ' : '') + (st.sqFinal ? '' : 'questions not final') + '). ' + (isHeadHr_(u) ? 'To post anyway, enter a reason.' : 'The Head of HR can post with a recorded reason.'));
      patch.Override_Reason = clean_(reason).slice(0, 500); patch.Override_By = u.email;
    }
  }
  if (!patch.Status) patch.Status = 'Live';
  const rec = data.Post_ID ? update_(T.POST, data.Post_ID, patch, u) : insert_(T.POST, patch, u);
  const o = toClient_(rec); delete o._row; return o;
}

/** Alerts across all positions: HOD feedback overdue, joiners at risk, follow-ups due, stage counts. */
/** Days after the offer letter with no acceptance before a joiner counts as at risk. */
const OFFER_ACCEPT_RISK_DAYS_ = 7;
/**
 * Pipeline alerts for the Overview and the weekly email, with the full detail the Overview's pop-up lists.
 * - hodOverdue: cards at "Shared with department" for over 24 hours (the stage time is stamped on every move).
 * - atRisk: joiners (Offer / Pre-joining) the recruiter marked Amber or Red at their last check-in, plus two facts that
 *   need no input: the expected joining date has passed without a joining, or the offer is not accepted after
 *   OFFER_ACCEPT_RISK_DAYS_ days. Each item says why it is listed.
 * - dueToday: joining follow-ups whose next check-in date has come, and pre-joining candidates with none scheduled.
 * - unassessed: joiners with no check-in ever recorded, so their risk is not known.
 */
function pipelineAlerts_(onlyRecruiter) {
  const tagMap = posRecMap_();
  const now = Date.now(), today = ymd_(new Date()), DAY = 86400000;
  const cands = {};
  readTable_(T.CAND.name).rows.forEach(function (c) { cands[c.Candidate_ID] = c; });
  const lines = {};
  readTable_(T.MRF.name).rows.forEach(function (l) { lines[l.Line_ID] = l; });
  const hods = deptHods_();
  const fus = {};
  readTable_(T.FU.name).rows.forEach(function (f) {
    const o = fus[f.App_ID] = fus[f.App_ID] || { n: 0, last: null };
    o.n++;
    const d = ymd_(f.FU_Date), at = f.Created_At instanceof Date ? f.Created_At.getTime() : 0;
    if (!o.last || d > o.last.date || (d === o.last.date && at > o.last.at)) {
      o.last = { date: d, mode: String(f.Mode || ''), response: String(f.Response || ''), risk: String(f.Risk || ''), note: String(f.Note || ''), by: String(f.By || ''), at: at };
    }
  });
  const daysFrom = function (d) { return d ? Math.round((parseYmd_(today).getTime() - parseYmd_(d).getTime()) / DAY) : null; };
  const dd = function (d) { return d ? fmt_(parseYmd_(d), TZ, 'd MMM yyyy') : ''; };
  const out = { today: today, hodOverdue: [], atRisk: [], dueToday: [], unassessed: 0, counts: {} };
  STAGES.forEach(function (s) { out.counts[s] = 0; });
  readTable_(T.APP.name).rows.forEach(function (a) {
    if (String(a.Status) !== 'Active') return;
    if (onlyRecruiter && String((lines[a.Line_ID] || {}).Recruiter || a.Recruiter).toLowerCase() !== onlyRecruiter.toLowerCase()
      && !(tagMap[String(a.Line_ID)] || []).some(function (n) { return String(n).trim().toLowerCase() === onlyRecruiter.toLowerCase(); })) return;
    out.counts[a.Stage] = (out.counts[a.Stage] || 0) + 1;
    const c = cands[a.Candidate_ID] || {}, l = lines[a.Line_ID] || {}, st = String(a.Stage);
    const since = a.Stage_Since instanceof Date ? a.Stage_Since.getTime() : 0, fu = fus[a.App_ID] || { n: 0, last: null };
    const edoj = ymd_(l.EDOJ) || ymd_(a.EDOJ), offer = ymd_(a.Offer_Date) || ymd_(l.Offer_Date), accepted = ymd_(a.Offer_Accepted_On);
    const brief = { app: a.App_ID, line: a.Line_ID, cand: String(a.Candidate_ID), name: String(c.Name || a.Candidate_ID), mobile: String(c.Mobile || ''),
      position: String(l.Position || ''), mrf: String(l.MRF_No || a.MRF_No || ''), dept: String(l.Dept || ''), grade: String(l.Grade || ''), rl: rlName_(l.Reporting_Level),
      recruiter: String(l.Recruiter || a.Recruiter), stage: st, stageName: STAGE_NAMES[st] || st, since: since ? ymd_(new Date(since)) : '',
      daysInStage: since ? Math.floor((now - since) / DAY) : null, risk: String(a.Risk || ''), next: ymd_(a.Next_Followup),
      offer: offer, accepted: accepted, edoj: edoj, edojIn: edoj ? -daysFrom(edoj) : null, fuCount: fu.n, last: fu.last };
    if (brief.last) delete brief.last.at;
    if (st === 'Shared' && since && now - since > 24 * 3600000) {
      const h = hods[String(l.Dept || '').trim()] || {};
      const fast = !!l.Line_ID && isFast_(l);   // fast-track: the department's written confirmation is what is awaited
      out.hodOverdue.push(Object.assign({}, brief, { hours: Math.round((now - since) / 3600000), hod: String(h.name || ''), hodEmail: String(h.email || ''), fast: fast,
        pending: (fast ? 'Department\u2019s written confirmation (fast-track)' : 'Department feedback on the shared CV') + (h.name ? ' from ' + h.name : '') }));
    }
    if (['Offer', 'Prejoin'].indexOf(st) < 0) return;
    if (!fu.n) out.unassessed++;
    const why = [];
    if (/Amber|Red/.test(brief.risk)) why.push('Marked ' + brief.risk + ' by the recruiter' + (fu.last ? ' at the check-in on ' + dd(fu.last.date) : ''));
    if (edoj && edoj < today && !l.Actual_DOJ) why.push('Expected joining ' + dd(edoj) + ' has passed (' + daysFrom(edoj) + ' days ago) with no joining recorded');
    if (l.Actual_DOJ) why.push('Joining ' + dd(ymd_(l.Actual_DOJ)) + ' is recorded on the position, but this card was not moved to Joined');
    if (st === 'Offer' && !accepted && offer && daysFrom(offer) >= OFFER_ACCEPT_RISK_DAYS_) why.push('Offer not accepted ' + daysFrom(offer) + ' days after the offer letter');
    if (why.length) out.atRisk.push(Object.assign({}, brief, { why: why, level: brief.risk === 'Red' || (edoj && edoj < today && !l.Actual_DOJ) ? 'Red' : 'Amber' }));
    const pend = [];
    if (brief.next && brief.next <= today) pend.push('Check-in due ' + dd(brief.next) + (brief.next < today ? ' (' + daysFrom(brief.next) + ' days overdue)' : ' (today)'));
    else if (st === 'Prejoin' && !brief.next) pend.push(fu.n ? 'No next check-in scheduled after the last one on ' + dd(fu.last.date) : 'No check-in recorded or scheduled since the offer was accepted' + (accepted ? ' on ' + dd(accepted) : ''));
    if (pend.length) out.dueToday.push(Object.assign({}, brief, { missing: !brief.next, pending: pend.join('; '),
      waitDays: brief.next ? daysFrom(brief.next) : daysFrom(fu.last ? fu.last.date : accepted || offer || (since ? ymd_(new Date(since)) : '')) }));
  });
  out.hodOverdue.sort(function (a, b) { return b.hours - a.hours; });
  out.atRisk.sort(function (a, b) { return (a.level === b.level ? 0 : a.level === 'Red' ? -1 : 1) || String(a.edoj || '9').localeCompare(String(b.edoj || '9')); });
  out.dueToday.sort(function (a, b) { return (b.waitDays || 0) - (a.waitDays || 0); });
  return out;
}

function apiPipelineAlerts() { return timed_('apiPipelineAlerts', apiPipelineAlertsRun_, arguments); }
function apiPipelineAlertsRun_() {
  const u = currentUser_(); ensureSchema_();
  return pipelineAlerts_(isLead_(u) ? '' : u.recruiter);
}

/** Candidate moves per recruiter on a date, from Stage_History (used by the daily review). */
function pipelineMoves_(date) {
  const out = {}, lines = {}, apps = {};
  readTable_(T.MRF.name).rows.forEach(function (l) { lines[l.Line_ID] = l; });
  if (splitFrom_()) readTable_(T.APP.name).rows.forEach(function (a) { apps[a.App_ID] = a; });   // card credit is only looked up when credit is split (v164)
  readTableFrom_(T.HIST.name, 'Changed_At', date).rows.forEach(function (h) {
    if (ymd_(h.Changed_At) !== date || String(h.Changed_By) === 'migration') return;
    const r = String(cardCredit_(lines[h.Line_ID] || {}, apps[h.App_ID]) || h.Recruiter || 'Unassigned').trim();   // same credit as the scorecard (pipelineEvents_)
    const o = out[r] = out[r] || {};
    const key = h.From_Stage === h.To_Stage ? String(h.Outcome || 'Status change') : String(h.To_Stage);
    o[key] = (o[key] || 0) + 1;
  });
  return out;
}

/* ---------------- JD and screening-question validation with the department (v52) ----------------
 * Every JD and every set of screening questions for a position is kept as a numbered version:
 * Draft -> Shared (with the department) -> Final, or -> Changes requested (a new version follows).
 * Questions can only be written and shared once the JD is final; a revised JD sends final questions back to Re-confirm.
 * A job is posted only with a final JD and final questions (the Head of HR can override with a recorded reason). */
const PDOC_HEADERS_ = ['Doc_ID', 'Line_ID', 'MRF_No', 'Doc_Type', 'Version', 'Status', 'Content', 'File_URL', 'Source', 'Shared_On', 'Shared_With',
  'Response_On', 'Response', 'Dept_Comments', 'Final_On', 'Note', 'Created_By', 'Created_At', 'Updated_By', 'Updated_At'];
T.PDOC = { name: 'Position_Docs', id: 'Doc_ID', prefix: 'PDV-', width: 5, dates: [], editable: [] };
const PDOC_OPEN_ = ['Draft', 'Shared', 'Re-confirm'];
let _pdocSource = '';

function pdocSchema_() {
  addSheet_(T.PDOC.name, PDOC_HEADERS_);
  addColumns_(T.POST.name, ['JD_Version', 'SQ_Version', 'Override_Reason', 'Override_By']);
  pdocMigrate_();
}
/** One-time: positions that already had a JD or questions (and confirmation dates) become version 1. */
function pdocMigrate_() {
  const t = readTable_(T.PDOC.name, true);
  const have = {}; t.rows.forEach(function (r) { have[r.Line_ID + '|' + r.Doc_Type] = true; });
  const now = new Date(), rows = [];
  let n = t.rows.reduce(function (m, r) { const k = Number(String(r.Doc_ID).replace(/\D/g, '')); return k > m ? k : m; }, 0);
  const row = function (o) {
    n++; o.Doc_ID = T.PDOC.prefix + ('00000' + n).slice(-T.PDOC.width); o.Created_By = 'migration'; o.Created_At = now;
    rows.push(PDOC_HEADERS_.map(function (h) { return o[h] === undefined ? '' : jdmSafeText_(o[h]); }));
  };
  readTable_(T.MRF.name, true).rows.forEach(function (l) {
    const jdFinal = l.JD_Confirmed_Date instanceof Date;
    if (!have[l.Line_ID + '|JD'] && (jdFinal || l.JD_File || l.JD_Text)) {
      row({ Line_ID: l.Line_ID, MRF_No: l.MRF_No, Doc_Type: 'JD', Version: 1, Status: jdFinal ? 'Final' : 'Draft', Content: String(l.JD_Text || '').slice(0, 45000),
        File_URL: String(l.JD_File || ''), Source: 'Before the validation workflow', Final_On: jdFinal ? l.JD_Confirmed_Date : '', Response: jdFinal ? 'Validated' : '',
        Response_On: jdFinal ? l.JD_Confirmed_Date : '', Note: jdFinal ? 'JD confirmed date recorded before v52' : '' });
    }
    let qs = []; try { qs = JSON.parse(String(l.Screening_Questions || '[]')); } catch (e) { qs = []; }
    if (!have[l.Line_ID + '|SQ'] && qs.length) {
      const sqFinal = jdFinal && l.SQ_Confirmed_Date instanceof Date;
      row({ Line_ID: l.Line_ID, MRF_No: l.MRF_No, Doc_Type: 'SQ', Version: 1, Status: sqFinal ? 'Final' : 'Draft', Content: JSON.stringify(qs),
        Source: 'Before the validation workflow', Final_On: sqFinal ? l.SQ_Confirmed_Date : '', Response: sqFinal ? 'Validated' : '',
        Response_On: sqFinal ? l.SQ_Confirmed_Date : '', Note: sqFinal ? 'Questions confirmed date recorded before v52' : '' });
    }
  });
  if (rows.length) t.sheet.getRange(t.sheet.getLastRow() + 1, 1, rows.length, PDOC_HEADERS_.length).setValues(rows);
  dropStale_(T.PDOC.name); _tables[T.PDOC.name] = undefined;
}
function pdocList_(lineId, type) {
  return readTable_(T.PDOC.name).rows.filter(function (r) { return String(r.Line_ID) === String(lineId) && (!type || String(r.Doc_Type) === type); })
    .sort(function (a, b) { return Number(a.Version) - Number(b.Version); });
}
function pdocFinal_(list) { return list.filter(function (r) { return String(r.Status) === 'Final'; }).slice(-1)[0] || null; }
function pdocLast_(list) { return list.length ? list[list.length - 1] : null; }
function isHeadHr_(u) { return u.role === 'Head of HR' || u.role === 'Admin'; }
function pdocById_(docId) {
  const r = readTable_(T.PDOC.name, true).rows.filter(function (x) { return String(x.Doc_ID) === String(docId); })[0];
  if (!r) throw new Error('That JD or questions version was not found. Refresh the page.');
  return r;
}
function pdocClient_(r) {
  let qs = null, items = null;
  if (String(r.Doc_Type) === 'SQ') { items = sqParse_(String(r.Content || '[]')); qs = items.map(function (i) { return i.q; }); }
  return { id: String(r.Doc_ID), type: String(r.Doc_Type), version: Number(r.Version), status: String(r.Status), content: String(r.Doc_Type) === 'SQ' ? '' : String(r.Content || ''),
    questions: qs, items: items, file: String(r.File_URL || ''), source: String(r.Source || ''), sharedOn: ymd_(r.Shared_On), sharedWith: String(r.Shared_With || ''),
    responseOn: ymd_(r.Response_On), response: String(r.Response || ''), comments: String(r.Dept_Comments || ''), finalOn: ymd_(r.Final_On), note: String(r.Note || ''),
    createdBy: String(r.Created_By || ''), createdOn: ymd_(r.Created_At), readiness: items ? sqLint_(items) : null };
}
/** Readiness summary used by the pipeline, the posting rule and the to-do engine. */
function pdocState_(lineId) {
  const jd = pdocList_(lineId, 'JD'), sq = pdocList_(lineId, 'SQ');
  const jl = pdocLast_(jd), jf = pdocFinal_(jd), sl = pdocLast_(sq), sf = pdocFinal_(sq);
  const jdFinal = !!jf && jl === jf, sqFinal = !!sf && sl === sf;
  return { jdStatus: jl ? String(jl.Status) : 'None', jdVersion: jl ? Number(jl.Version) : 0, jdFinal: jdFinal, jdFinalVersion: jdFinal ? Number(jf.Version) : 0, jdFinalOn: jdFinal ? ymd_(jf.Final_On) : '',
    jdSharedOn: jl ? ymd_(jl.Shared_On) : '', jdRounds: jd.filter(function (r) { return r.Shared_On instanceof Date; }).length,
    sqStatus: sl ? String(sl.Status) : 'None', sqVersion: sl ? Number(sl.Version) : 0, sqFinal: sqFinal, sqFinalVersion: sqFinal ? Number(sf.Version) : 0, sqFinalOn: sqFinal ? ymd_(sf.Final_On) : '',
    sqSharedOn: sl ? ymd_(sl.Shared_On) : '', sqRounds: sq.filter(function (r) { return r.Shared_On instanceof Date; }).length, sqCount: sl ? (pdocClient_(sl).questions || []).length : 0,
    readyToPost: jdFinal && sqFinal };
}
/** Adds a new draft version. A new JD version supersedes open drafts and the final JD, and sends questions back to Re-confirm. */
function pdocAdd_(u, lineId, type, d) {
  const line = lineOf_(lineId);
  if (!line) throw new Error('Position ' + lineId + ' was not found.');
  const list = pdocList_(lineId, type);
  if (type === 'SQ' && !pdocState_(lineId).jdFinal) throw new Error('Finalise the JD with the department first: screening questions are written from the final JD.');
  const last = pdocLast_(list);
  if (last && String(last.Content || '') === String(d.content || '') && String(last.File_URL || '') === String(d.file || '') && PDOC_OPEN_.indexOf(String(last.Status)) >= 0 && String(last.Status) !== 'Re-confirm') return last;
  const now = new Date();
  const wasFinal = !!pdocFinal_(list);
  withLock_(function () {
    const t = readTable_(T.PDOC.name, true);
    t.rows.filter(function (r) { return String(r.Line_ID) === String(lineId) && String(r.Doc_Type) === type && (PDOC_OPEN_.indexOf(String(r.Status)) >= 0 || String(r.Status) === 'Final'); })
      .forEach(function (r) { r.Status = 'Superseded'; r.Updated_By = u.email; r.Updated_At = now; t.sheet.getRange(r._row, 1, 1, t.headers.length).setValues([jdmRow_(T.PDOC.name, t.headers.map(function (h) { return r[h] === undefined ? '' : r[h]; }))]); });
    if (type === 'JD') {
      t.rows.filter(function (r) { return String(r.Line_ID) === String(lineId) && String(r.Doc_Type) === 'SQ'; }).sort(function (a, b) { return Number(b.Version) - Number(a.Version); }).slice(0, 1)
        .forEach(function (r) { if (['Final', 'Shared', 'Draft'].indexOf(String(r.Status)) < 0) return; r.Status = 'Re-confirm'; r.Note = 'The JD was revised (v' + (Number(last ? last.Version : 0) + 1) + '): confirm these questions again.'; r.Updated_By = u.email; r.Updated_At = now; t.sheet.getRange(r._row, 1, 1, t.headers.length).setValues([jdmRow_(T.PDOC.name, t.headers.map(function (h) { return r[h] === undefined ? '' : r[h]; }))]); });
    }
    dropStale_(T.PDOC.name);
  });
  _tables[T.PDOC.name] = undefined;
  const rec = insert_(T.PDOC, { Line_ID: String(lineId), MRF_No: String(line.MRF_No || ''), Doc_Type: type, Version: (last ? Number(last.Version) : 0) + 1, Status: 'Draft',
    Content: String(d.content || '').slice(0, 45000), File_URL: String(d.file || ''), Source: String(d.source || ''), Note: wasFinal ? 'Revision after the final version' : '' }, u);
  const patch = {};
  if (type === 'JD' && line.JD_Confirmed_Date) { patch.JD_Confirmed_Date = ''; patch.SQ_Confirmed_Date = ''; }
  if (type === 'SQ') { patch.Screening_Questions = String(d.content || '[]'); if (line.SQ_Confirmed_Date) patch.SQ_Confirmed_Date = ''; }
  if (Object.keys(patch).length) update_(T.MRF, lineId, patch, u);
  _tables[T.PDOC.name] = undefined;
  return rec;
}
function pdocAddJd_(u, lineId, d) { try { return pdocAdd_(u, lineId, 'JD', d); } finally { _pdocSource = ''; } }

function apiDocFlow(lineId) {
  const u = currentUser_(); ensureSchema_();
  const line = lineOf_(lineId);
  if (!line) throw new Error('Position ' + lineId + ' was not found.');
  const hod0 = hodOf_(line.Dept), hod = { HOD_Name: hod0.name, HOD_Email: hod0.email };
  const st = pdocState_(lineId);
  const posts = readTable_(T.POST.name).rows.filter(function (p) { return p.Line_ID === lineId; }).map(function (p) {
    return { id: String(p.Post_ID), channel: String(p.Channel), postedOn: ymd_(p.Posted_On), status: String(p.Status), jdVersion: String(p.JD_Version || ''), sqVersion: String(p.SQ_Version || ''), override: String(p.Override_Reason || '') };
  });
  const warnings = [];
  posts.filter(function (p) { return p.status !== 'Closed'; }).forEach(function (p) {
    if (st.jdFinalVersion && p.jdVersion && Number(p.jdVersion) !== st.jdFinalVersion) warnings.push(p.channel + ' post (' + p.postedOn + ') uses JD v' + p.jdVersion + '; the final JD is now v' + st.jdFinalVersion + '. Update the post.');
    if (!st.jdFinal && p.jdVersion) warnings.push(p.channel + ' post (' + p.postedOn + ') is live while the JD is being revised.');
  });
  const rules = {}; taskRules_().forEach(function (r) { rules[r.id] = r; });
  return { line: { id: String(line.Line_ID), mrf: String(line.MRF_No || ''), position: String(line.Position), dept: String(line.Dept), grade: String(line.Grade || ''), rl: rlName_(line.Reporting_Level), receipt: ymd_(line.Receipt_Date), status: positionStatus_(line) },
    jd: pdocList_(lineId, 'JD').map(pdocClient_).reverse(), sq: pdocList_(lineId, 'SQ').map(pdocClient_).reverse(), state: st, posts: posts, warnings: warnings,
    canEdit: canEditLine_(u, line), headHr: isHeadHr_(u), hod: { name: String(hod.HOD_Name || ''), email: String(hod.HOD_Email || '') },
    replyHours: rules.dept_reply ? rules.dept_reply.due : 24, suggest: st.jdFinal ? pdocSuggest_(line) : [] };
}
/** Starter screening questions from the final JD: the Create JD draft when there is one, else the policy minimums, plus the standard ones. */
function pdocSuggest_(line) {
  const out = [];
  let dr = null;
  try {
    const rows = readTable_('JDM_Drafts').rows.filter(function (r) { return String(r.Line_ID) === String(line.Line_ID); });
    if (rows.length) dr = JSON.parse(String(rows[rows.length - 1].Draft_JSON || '{}'));
  } catch (e) { dr = null; }
  const g = String(line.Grade || '').trim().toUpperCase();
  const pol = typeof jdmPolicyExp_ === 'function' ? jdmPolicyExp_(g, lineTitle_(line)) : null;
  out.push(dr && dr.qualification ? 'What is your highest qualification? This role needs: ' + dr.qualification + '.' : 'What is your highest qualification, and in which discipline?');
  const exp = dr && dr.expMin !== '' && dr.expMin != null ? dr.expMin : pol ? pol.degree : null;
  if (exp) out.push('How many years of total experience do you have? The minimum is ' + exp + ' years' + (pol && pol.iti ? ' (' + pol.iti + ' with 12th / ITI)' : '') + '.');
  if (dr && dr.expRelevant) out.push('Describe your experience relevant to this role (' + String(dr.expRelevant).slice(0, 100) + ').');
  if (dr && dr.comps) dr.comps.filter(function (c) { return !c.common && (c.crit === 'Safety-critical' || c.crit === 'Statutory'); }).slice(0, 3)
    .forEach(function (c) { out.push('Describe your hands-on experience with ' + c.name + '.'); });
  out.push('What is your current CTC and your expected CTC?');
  out.push('What is your notice period?');
  out.push('Where are you based now, and are you willing to work at our plant location?');
  return out;
}
/** A new JD version typed in the workflow panel (files come through upload, the JD folder or Create JD). */
function apiDocAddJdText(lineId, text) {
  const u = currentUser_(); ensureSchema_();
  requireLineEdit_(u, lineId);
  text = String(text || '').trim();
  if (text.length < 20) throw new Error('Type the JD (at least a few lines), or attach a file.');
  update_(T.MRF, lineId, { JD_Text: clean_(text).slice(0, 45000) }, u);
  return pdocClient_(pdocAdd_(u, lineId, 'JD', { content: text, source: 'Typed in the CRM' }));
}
function apiDocShare(docId, d) {
  const u = currentUser_(); ensureSchema_();
  const r = pdocById_(docId), line = requireLineEdit_(u, r.Line_ID);
  d = d || {};
  if (['Draft', 'Re-confirm'].indexOf(String(r.Status)) < 0) throw new Error('Only a draft (or questions to re-confirm) can be shared. ' + (String(r.Status) === 'Changes requested' ? 'Add a revised version first.' : 'This version is ' + r.Status + '.'));
  if (String(r.Doc_Type) === 'SQ' && !pdocState_(r.Line_ID).jdFinal) throw new Error('Finalise the JD with the department first: screening questions are shared after the JD is final.');
  const on = d.sharedOn ? parseYmd_(d.sharedOn) : new Date(), today = ymd_(new Date());
  if (ymd_(on) > today) throw new Error('The shared date cannot be in the future.');
  if (line.Receipt_Date instanceof Date && ymd_(on) < ymd_(line.Receipt_Date)) throw new Error('The shared date cannot be before the MRF received date.');
  if (String(r.Doc_Type) === 'SQ' && ymd_(on) < pdocState_(r.Line_ID).jdFinalOn) throw new Error('Questions cannot be shared before the JD was final (' + pdocState_(r.Line_ID).jdFinalOn + ').');
  const who = String(d.sharedWith || '').trim();
  if (!who) throw new Error('Enter who it was shared with (usually the HOD).');
  const patch = { Status: 'Shared', Shared_On: on, Shared_With: clean_(who).slice(0, 200) };
  if (String(r.Doc_Type) === 'SQ') {   // v248: questions go to the department only when every one is ready; the Head of HR can share with a recorded reason
    const lint = sqLint_(sqParse_(String(r.Content || '[]')));
    if (lint.issues.length) {
      const reason = String(d.overrideReason || '').trim();
      if (!reason || !isHeadHr_(u)) throw new Error(lint.ready + ' of ' + lint.total + ' questions are ready. ' + sqLintText_(lint) + '. Open Edit the questions to complete them.' + (isHeadHr_(u) ? ' To share anyway, enter a reason.' : ' The Head of HR can share with a recorded reason.'));
      patch.Note = clean_('Shared with ' + lint.issues.length + ' incomplete question(s); reason: ' + reason + ' (' + u.email + ')').slice(0, 500);
    }
  }
  return pdocClient_(update_(T.PDOC, docId, patch, u));
}
function apiDocRespond(docId, d) {
  const u = currentUser_(); ensureSchema_();
  const r = pdocById_(docId), line = requireLineEdit_(u, r.Line_ID);
  d = d || {};
  if (String(r.Status) !== 'Shared') throw new Error('Record the department\u2019s reply on a version that was shared with them.');
  const on = d.date ? parseYmd_(d.date) : new Date(), today = ymd_(new Date());
  if (ymd_(on) > today) throw new Error('The reply date cannot be in the future.');
  if (ymd_(on) < ymd_(r.Shared_On)) throw new Error('The reply date cannot be before the date it was shared (' + ymd_(r.Shared_On) + ').');
  const comments = clean_(String(d.comments || '').trim()).slice(0, 4000);
  if (d.response === 'Changes requested') {
    if (!comments) throw new Error('Note the changes the department asked for.');
    return pdocClient_(update_(T.PDOC, docId, { Status: 'Changes requested', Response: 'Changes requested', Response_On: on, Dept_Comments: comments }, u));
  }
  if (d.response !== 'Validated') throw new Error('Choose Validated or Changes requested.');
  if (String(r.Doc_Type) === 'SQ') {
    const st = pdocState_(r.Line_ID);
    if (!st.jdFinal) throw new Error('The JD is no longer final: finalise it before the questions.');
    if (ymd_(on) < st.jdFinalOn) throw new Error('Questions cannot be final before the JD (final on ' + st.jdFinalOn + ').');
  }
  const rec = update_(T.PDOC, docId, { Status: 'Final', Response: 'Validated', Response_On: on, Dept_Comments: comments, Final_On: on }, u);
  const patch = String(r.Doc_Type) === 'JD' ? { JD_Confirmed_Date: on } : { SQ_Confirmed_Date: on, Screening_Questions: String(r.Content || '[]') };
  if (String(r.Doc_Type) === 'JD') { if (r.File_URL) patch.JD_File = String(r.File_URL); if (r.Content) patch.JD_Text = String(r.Content); }
  update_(T.MRF, r.Line_ID, patch, u);
  return pdocClient_(rec);
}
/** The file of any JD version, for the in-app viewer. */
function apiDocFile(docId) {
  currentUser_();
  const r = pdocById_(docId), fid = cvFileId_(r.File_URL);
  if (!fid) throw new Error('This version has no file (typed JD).');
  let file;
  try { file = DriveApp.getFileById(fid); } catch (e) { throw new Error('You do not have access to this file. Ask the CRM admin to run shareWithTeam.'); }
  const blob = file.getBlob();
  if (blob.getBytes().length > 15 * 1024 * 1024) throw new Error('This file is larger than 15 MB. Open it from Drive instead.');
  return { name: file.getName(), mime: blob.getContentType(), b64: Utilities.base64Encode(blob.getBytes()), url: file.getUrl() };
}

/* ---------------- Structured screening questions, candidate screening and fitment (v53) ----------------
 * A question set is {v:2, items:[...]}; each item: id, sec (E eligibility / R role fit / P practical), theme, q, type
 * (text / number / yesno), need (what is required, shown to the candidate's assessor), min / max / partly (number rules),
 * expect ('Yes' for yes/no), imp (M / I / N), ko (knock-out: eligibility or role fit), source, good, watch.
 * Older sets (a plain list of questions) are read as role-fit text questions. */
const SQ_SECS_ = ['E', 'R', 'P'], SQ_TYPES_ = ['text', 'number', 'yesno'], SQ_IMPS_ = ['M', 'I', 'N'];
const SQ_WEIGHT_ = { M: 3, I: 2, N: 1 }, SQ_FACTOR_ = { M: 1, P: 0.5, G: 0 };
const SQ_BANDS_ = [[85, 'Strong'], [70, 'Good'], [50, 'Borderline'], [0, 'Weak']];
function sqParse_(content) {
  let v = content;
  if (typeof v === 'string') { try { v = JSON.parse(v || '[]'); } catch (e) { v = []; } }
  if (Array.isArray(v)) return v.filter(function (q) { return String(q || '').trim(); }).map(function (q, i) {
    return { id: 'R' + (i + 1), sec: 'R', theme: '', label: String(q).slice(0, 60), q: String(q), type: 'text', need: '', imp: 'I', ko: false, source: '', good: '', watch: '' };
  });
  return (v && Array.isArray(v.items)) ? v.items : [];
}
/**
 * Readiness of a question set (v248, ADR-091). A question is READY when the person who assesses the answer has what they need:
 *  - eligibility / role-fit text: "What is required" (need) and "What a good answer looks like" (good);
 *  - number: a minimum or a maximum;
 *  - yes / no: "What is required" (need);
 *  - practical (P) questions: always ready (they are not rated).
 * Returns {total, ready, issues: [{id, label, missing: [..]}]}.
 */
function sqLint_(items) {
  const issues = [];
  (items || []).forEach(function (it) {
    if (!it || it.sec === 'P') return;
    const miss = [];
    if (it.type === 'number') { if (sqNum_(it.min) === null && sqNum_(it.max) === null) miss.push('a minimum or maximum'); }
    else if (it.type === 'yesno') { if (!String(it.need || '').trim()) miss.push('what is required'); }
    else { if (!String(it.need || '').trim()) miss.push('what is required'); if (!String(it.good || '').trim()) miss.push('what a good answer looks like'); }
    if (miss.length) issues.push({ id: String(it.id || ''), label: String(it.label || it.q || '').slice(0, 60), missing: miss });
  });
  const total = (items || []).length;
  return { total: total, ready: total - issues.length, issues: issues };
}
function sqLintText_(l) {
  const iss = l.issues, first = iss.length ? iss[0].missing.join(', ') : '';
  // v260: when every incomplete question misses the same things, say so once instead of repeating it for each question
  if (iss.length > 1 && iss.every(function (i) { return i.missing.join(', ') === first; })) {
    return (iss.length > 6 ? iss.slice(0, 3).map(function (i) { return i.id; }).join(', ') + ' and ' + (iss.length - 3) + ' more' : iss.map(function (i) { return i.id; }).join(', ')) + ' each need: ' + first;
  }
  return iss.slice(0, 6).map(function (i) { return i.id + ' (' + i.missing.join(', ') + ')'; }).join('; ') + (iss.length > 6 ? ' and ' + (iss.length - 6) + ' more' : '');
}
function sqTexts_(content) { return sqParse_(content).map(function (i) { return i.q; }); }
function sqCut_(s, n) { s = String(s || '').trim(); if (s.length <= n) return s; const c = s.slice(0, n), i = c.lastIndexOf(' '); return (i > n * 0.6 ? c.slice(0, i) : c).replace(/[\s,;:.]+$/, '') + '\u2026'; }
function sqNum_(x) { if (x === '' || x === null || x === undefined) return null; const n = Number(x); return isNaN(n) ? null : n; }
/** Cleans and numbers a question set (E1…, R1…, P1…). */
function sqNormalize_(items) {
  if (!Array.isArray(items)) throw new Error('No questions were sent.');
  const out = [], cnt = { E: 0, R: 0, P: 0 };
  items.forEach(function (it) {
    const q = String(it && it.q || '').trim();
    if (!q) return;
    const sec = SQ_SECS_.indexOf(it.sec) >= 0 ? it.sec : 'R', type = SQ_TYPES_.indexOf(it.type) >= 0 ? it.type : 'text';
    cnt[sec]++;
    const o = { id: sec + cnt[sec], sec: sec, theme: sec === 'R' ? String(it.theme || '').trim().slice(0, 60) : '', label: (String(it.label || '').trim() || q.replace(/\?$/, '')).slice(0, 60), q: q.slice(0, 300), type: type,
      need: String(it.need || '').trim().slice(0, 300), imp: sec === 'P' ? '' : (SQ_IMPS_.indexOf(it.imp) >= 0 ? it.imp : 'I'), ko: sec !== 'P' && !!it.ko,   // v261: a knock-out can be an eligibility or a role-fit question; a practical question is not rated
      source: String(it.source || '').trim().slice(0, 160), good: String(it.good || '').trim().slice(0, 400), watch: String(it.watch || '').trim().slice(0, 200) };
    if (type === 'number') { o.min = sqNum_(it.min); o.max = sqNum_(it.max); o.partly = sqNum_(it.partly); }
    if (type === 'yesno') o.expect = it.expect === 'No' ? 'No' : 'Yes';
    out.push(o);
  });
  if (out.length > 30) throw new Error('Keep the screening to 30 questions or fewer.');
  if (!out.some(function (o) { return o.sec !== 'P'; })) throw new Error('Add at least one eligibility or role-fit question.');
  return out;
}
/** Automatic rating for numbers and yes / no; '' when the recruiter must rate. */
function sqAuto_(it, ans) {
  const a = String(ans == null ? '' : ans).trim();
  if (!a || it.sec === 'P') return '';
  if (it.type === 'yesno') return /^y/i.test(a) === (it.expect !== 'No') ? 'M' : 'G';
  if (it.type === 'number') {
    const v = Number(String(a).replace(/[^0-9.]/g, ''));
    if (isNaN(v) || String(a).replace(/[^0-9.]/g, '') === '') return '';
    if (it.min != null) return v >= it.min ? 'M' : 'G';
    if (it.max != null) return v <= it.max ? 'M' : (it.partly != null && v <= it.partly ? 'P' : 'G');
  }
  return '';
}
/** Scores a screening: answers {id: {a, r, o}} (o = rating set by the recruiter over the automatic one). */
function sqScore_(items, answers) {
  answers = answers || {};
  let earned = 0, max = 0, met = 0, partly = 0, gaps = 0, rated = 0, total = 0;
  const ko = [], strengths = [], gapList = [], partList = [];
  const rated_ = {};
  items.forEach(function (it) {
    if (it.sec === 'P') return;
    total++;
    const x = answers[it.id] || {}, auto = sqAuto_(it, x.a);
    const r = x.o && x.r ? x.r : (auto || (it.type === 'text' ? x.r : '') || '');
    rated_[it.id] = r;
    const w = SQ_WEIGHT_[it.imp] || 2;
    max += w;
    if (!r) return;
    rated++; earned += w * SQ_FACTOR_[r];
    const label = it.need ? it.q : it.q;
    if (r === 'M') { met++; if (it.sec === 'R' && it.imp !== 'N') strengths.push(it.id); }
    if (r === 'P') { partly++; partList.push(it.id); }
    if (r === 'G') { gaps++; gapList.push(it.id); if (it.ko) ko.push(it.id); }
  });
  const pct = max ? Math.round(100 * earned / max) : 0, complete = total > 0 && rated === total;
  const band = ko.length ? 'Not eligible' : !complete ? 'Incomplete' : SQ_BANDS_.filter(function (b) { return pct >= b[0]; })[0][1];
  return { pct: pct, band: band, met: met, partly: partly, gaps: gaps, rated: rated, total: total, complete: complete, koFailed: ko, strengths: strengths, gapList: gapList, partList: partList, ratings: rated_ };
}
/** The composed JD behind the final JD version (Create JD), or a fresh composition from the JD Master, or null. */
function sqJdSource_(line) {
  let dr = null;
  try {
    const fin = pdocFinal_(pdocList_(line.Line_ID, 'JD'));
    const rows = readTable_('JDM_Drafts').rows.filter(function (r) { return String(r.Line_ID) === String(line.Line_ID); });
    const match = fin && fin.File_URL ? rows.filter(function (r) { return String(r.File_URL) === String(fin.File_URL); }) : [];
    const use = match.length ? match[match.length - 1] : null;
    if (use) dr = JSON.parse(String(use.Draft_JSON || '{}'));
  } catch (e) { dr = null; }
  if (!dr) { try { dr = apiJdmDraftForLine(line.Line_ID, ''); } catch (e) { dr = null; } }
  return dr;
}
/** Drafts a structured question set from the final JD. */
function sqDraft_(line) {
  const g = String(line.Grade || '').trim().toUpperCase(), gk = typeof jdmGradeKey_ === 'function' ? jdmGradeKey_(g) : g;
  const dr = sqJdSource_(line) || {};
  const pol = typeof jdmPolicyExp_ === 'function' ? jdmPolicyExp_(gk, lineTitle_(line)) : null;
  const items = [];
  const E = function (o) { items.push(Object.assign({ sec: 'E', imp: 'M', ko: true }, o)); };
  const R = function (o) { items.push(Object.assign({ sec: 'R', imp: 'I', ko: false }, o)); };
  E({ label: 'Qualification', q: 'What is your highest qualification, and in which discipline?', type: 'text', need: dr.qualification || 'As required by the JD', source: dr.qualification ? 'JD qualification' : 'JD' });
  const minExp = pol ? pol.degree : (dr.expMin !== '' && dr.expMin != null ? Number(dr.expMin) : null);
  E({ label: 'Total experience', q: 'How many years of total work experience do you have?', type: 'number', min: minExp,
    need: minExp != null ? minExp + '+ years' + (pol && pol.iti ? ' (' + pol.iti + '+ with 12th / ITI)' : '') : 'As required by the JD',
    source: pol ? 'Recruitment Policy App. F (' + gk + ')' : 'Grade norm' });
  if (dr.expRelevant) {
    const m = String(dr.expRelevant).match(/(\d+(\.\d+)?)/);
    E({ label: 'Relevant experience', q: 'How many years of that experience are directly relevant to this role?', type: 'number', min: m ? Number(m[1]) : null,
      need: sqCut_(String(dr.expRelevant).replace(/^Total:\s*/i, ''), 140), source: 'JD relevant experience' });
  }
  const shiftText = [line.Position, line.Designation, dr.designation, dr.working, dr.summary].join(' ');
  if (/shift/i.test(shiftText) || /^W/.test(gk)) E({ label: 'Rotational shifts', q: 'Are you willing to work rotational shifts, including nights?', type: 'yesno', expect: 'Yes', need: 'Yes', source: 'JD: shift role' });
  E({ label: 'Based at ' + (dr.unit ? dr.unit + ' ' : '') + 'plant', q: 'Are you willing to be based at our ' + (dr.unit ? dr.unit + ' ' : '') + 'plant location?', type: 'yesno', expect: 'Yes', need: 'Yes', source: 'Position location' });
  E({ label: 'Notice period', q: 'What is your notice period (days)?', type: 'number', max: 30, partly: 60, imp: 'I', ko: false, need: 'Up to 30 days (31\u201360 partly)', source: 'Recruitment Policy 20.1 (notice over 30 days adds to TAT)' });
  let comps = [];
  const cdept = dr.compDept || (typeof jdmDeptFor_ === 'function' ? jdmDeptFor_(line.Dept) : '');
  try { if (cdept && typeof jdmCompetenciesAt_ === 'function') comps = jdmCompetenciesAt_(cdept, gk); } catch (e) { comps = []; }
  const dep = comps.filter(function (c) { return !c.common; }).sort(function (a, b) { return b.level - a.level || a.name.localeCompare(b.name); });
  const crit = dep.filter(function (c) { return /Safety|Statutory/i.test(c.crit); }).slice(0, 2);
  const tech = dep.filter(function (c) { return crit.indexOf(c) < 0; }).slice(0, 2);
  const defOf = function (c) { return String(c.def || '').replace(/^[^:]{4,50}:\s*/, '').replace(/^\w/, function (ch) { return ch.toUpperCase(); }); };
  tech.forEach(function (c) { R({ theme: 'Core technical', label: c.name, q: 'Describe your hands-on experience with ' + c.name + '.', type: 'text', imp: 'I', need: defOf(c) || 'Level ' + c.level, good: defOf(c), source: c.name + ' L' + c.level }); });
  crit.forEach(function (c) { R({ theme: 'Safety and statutory', label: c.name, q: 'Walk us through your hands-on work with ' + c.name + ', including the safety steps you follow.', type: 'text', imp: 'M', need: defOf(c) || 'Level ' + c.level, good: defOf(c),
    watch: 'Cannot describe the steps in order, or has bypassed them to save time', source: c.name + ' L' + c.level + ' (' + c.crit.toLowerCase() + ')' }); });
  const stm = [];
  (dr.groups || []).filter(function (gp) { return !/Safety|Housekeeping|5S/i.test(gp.cat); }).sort(function (a, b) { return (b.items || []).length - (a.items || []).length; })
    .forEach(function (gp) { const it = (gp.items || []).filter(function (x) { return String(x.text || '').length > 25; })[0]; if (it && stm.length < 2) stm.push([gp.cat, it.text]); });
  stm.forEach(function (s) { R({ theme: 'Key responsibilities', label: String(s[1]).split(/\s+/).slice(0, 6).join(' ').replace(/[.,;:]$/, ''), q: 'The role requires: \u201c' + String(s[1]).replace(/\.$/, '') + '.\u201d How have you done this in your work?', type: 'text', imp: 'I', need: 'Has done this regularly, with a concrete example', good: 'A specific example with scale, result and own role', source: 'JD: ' + s[0] }); });
  R({ theme: 'Problem solving and leadership', label: 'Problem solving', q: 'Describe a difficult problem you solved at work: what happened, what did you do, what changed?', type: 'text', imp: 'I', need: 'Clear cause, own action and a lasting result', good: 'Root cause, own action, result measured', watch: 'Blames others; no lasting fix', source: 'Problem Solving & Root Cause Analysis' });
  if (dr.reportees || /^M[1-6]$/.test(gk)) R({ theme: 'Problem solving and leadership', label: 'Leading a team', q: 'How many people have you led, and how do you plan their work and develop them?', type: 'text', imp: 'I', need: dr.reportees ? 'Has led a team (' + String(dr.reportees).slice(0, 60) + ')' : 'Has led a team', good: 'Team size, planning routine, training given', source: 'JD reportees / leadership' });
  const core = comps.filter(function (c) { return c.common && /Digital|ERP|MIS/i.test(c.name); })[0];
  if (core) R({ theme: 'Problem solving and leadership', label: 'Records and ERP', q: 'How do you keep records and reports (logbook, ERP / SAP or similar)?', type: 'text', imp: 'N', need: 'Regular, accurate system entries', good: 'Names the system; uses the data to plan', source: core.name + ' L' + core.level });
  [['Current CTC', 'Current CTC (fixed and variable)'], ['Expected CTC', 'Expected CTC'], ['Earliest joining', 'Earliest joining date'], ['Location', 'Current location, and reason for change'],
    ['Currently employed', 'Currently employed? If not, since when'], ['Relatives in BFCL', 'Any relatives working in BFCL? (Policy 17.2)']]
    .forEach(function (p) { items.push({ sec: 'P', label: p[0], q: p[1], type: 'text' }); });
  return sqNormalize_(items);
}
function apiSqDraft(lineId) {
  const u = currentUser_(); ensureSchema_();
  const line = requireLineEdit_(u, lineId);
  if (!pdocState_(lineId).jdFinal) throw new Error('Finalise the JD with the department first: screening questions are drafted from the final JD.');
  return sqDraft_(line);
}

const SCR_HEADERS_ = ['Screen_ID', 'App_ID', 'Line_ID', 'Candidate_ID', 'MRF_No', 'Position', 'SQ_Doc_ID', 'SQ_Version', 'JD_Version', 'Items_JSON', 'Answers_JSON', 'Note',
  'Band', 'Score_Pct', 'Met', 'Partly', 'Gaps', 'Total', 'KO_Failed', 'Status', 'Shared_On', 'Shared_With', 'Share_Reason', 'Created_By', 'Created_At', 'Updated_By', 'Updated_At'];
T.SCR = { name: 'Screenings', id: 'Screen_ID', prefix: 'SCR-', width: 5, dates: [], editable: [] };
function scrSchema_() { addSheet_(T.SCR.name, SCR_HEADERS_); }
function scrOf_(appId) { return readTable_(T.SCR.name).rows.filter(function (r) { return String(r.App_ID) === String(appId); })[0] || null; }
/** The final question version of a position (the questions candidates are screened on), or null. */
function sqFinalFor_(lineId) {
  const f = pdocFinal_(pdocList_(lineId, 'SQ')), l = pdocLast_(pdocList_(lineId, 'SQ'));
  return f && f === l ? f : null;
}
function hodOf_(dept) {
  const h = deptHods_()[String(dept || '').trim()] || {};
  return { name: String(h.name || ''), email: String(h.email || '') };
}
/**
 * v177: when and by whom a screening was completed. Updated_At / Updated_By move on every later write (sharing it with the department, a re-save),
 * so they are not the screening date: the first Audit_Log row that set Status to Complete is, else the day it was created already complete.
 */
function scrDoneIdx_(from) {
  const store = typeof _tables === 'object' && _tables ? _tables : (scrDoneIdx_.c = scrDoneIdx_.c || {}), key = '__scrdone_' + from;
  if (store[key]) return store[key];
  const m = {};
  try {
    readTableFrom_('Audit_Log', 'Timestamp', from).rows.forEach(function (a) {   // only the tail of the log from the day the screening was created
      if (String(a.Sheet) !== T.SCR.name || String(a.Field) !== 'Status' || String(a.New_Value) !== 'Complete') return;
      const id = String(a.Record_ID), t = a.Timestamp instanceof Date ? a.Timestamp.getTime() : 0;
      if (!m[id] || t < m[id].t) m[id] = { t: t, on: ymd_(a.Timestamp), by: String(a.User || '') };
    });
  } catch (e) { }
  return store[key] = m;
}
function scrDone_(s, withDetail) {
  const dn = withDetail && String(s.Status) === 'Complete' && ymd_(s.Created_At) ? scrDoneIdx_(ymd_(s.Created_At))[String(s.Screen_ID)] : null;
  if (dn) return dn;
  return String(s.Status) === 'Complete' ? { by: String(s.Created_By || s.Updated_By || ''), on: ymd_(s.Created_At || s.Updated_At) } : { by: String(s.Updated_By || s.Created_By || ''), on: ymd_(s.Updated_At || s.Created_At) };
}
function scrClient_(s, withDetail) {
  if (!s) return null;
  const o = { id: String(s.Screen_ID), appId: String(s.App_ID), lineId: String(s.Line_ID), mrf: String(s.MRF_No || ''), position: String(s.Position || ''), sqVersion: Number(s.SQ_Version) || 0, jdVersion: String(s.JD_Version || ''),
    band: String(s.Band), pct: Number(s.Score_Pct) || 0, met: Number(s.Met) || 0, partly: Number(s.Partly) || 0, gaps: Number(s.Gaps) || 0, total: Number(s.Total) || 0,
    koFailed: String(s.KO_Failed || '') ? String(s.KO_Failed).split(',') : [], status: String(s.Status), sharedOn: ymd_(s.Shared_On), sharedWith: String(s.Shared_With || ''), shareReason: String(s.Share_Reason || ''),
    by: scrDone_(s, withDetail).by, on: scrDone_(s, withDetail).on, note: String(s.Note || '') };
  if (withDetail) { try { o.items = JSON.parse(String(s.Items_JSON || '[]')); } catch (e) { o.items = []; } try { o.answers = JSON.parse(String(s.Answers_JSON || '{}')); } catch (e) { o.answers = {}; } o.result = sqScore_(o.items, o.answers); }
  return o;
}
/** Everything the screening screen needs for one candidate on one position. */
function apiScreening(appId) {
  const u = currentUser_(); ensureSchema_();
  const app = appOf_(appId), line = lineOf_(app.Line_ID);
  const cand = readTable_(T.CAND.name).rows.filter(function (c) { return c.Candidate_ID === app.Candidate_ID; })[0] || {};
  const fin = sqFinalFor_(app.Line_ID), scr = scrOf_(appId), st = pdocState_(app.Line_ID);
  const cur = scrClient_(scr, true);
  return { appId: String(appId), stage: String(app.Stage), status: String(app.Status), canEdit: onPosition_(u, line) && String(app.Status) === 'Active',
    line: { id: String(line.Line_ID), mrf: String(line.MRF_No || ''), position: String(line.Position), grade: String(line.Grade || ''), rl: rlName_(line.Reporting_Level), dept: String(line.Dept) },
    cand: { id: String(cand.Candidate_ID || ''), name: String(cand.Name || ''), designation: String(cand.Current_Designation || ''), company: String(cand.Current_Company || ''),
      exp: expYearsText_(cand), education: String(cand.Education || ''), location: String(cand.Current_Location || ''), hasCv: !!cand.CV_File_URL },
    finalItems: fin ? sqParse_(String(fin.Content)) : null, finalVersion: fin ? Number(fin.Version) : 0, jdVersion: st.jdFinal ? st.jdFinalVersion : 0,
    screening: cur, newerQuestions: !!(cur && fin && cur.sqVersion && Number(fin.Version) !== cur.sqVersion), hod: hodOf_(line.Dept), recruiter: String(line.Recruiter || '') };
}
/** Saves the screening (answers, ratings, note); complete = every scored question rated. restart = use the current final questions. */
function apiSaveScreening(appId, d) {
  const u = currentUser_(); ensureSchema_();
  d = d || {};
  const app = appOf_(appId), line = requireOnPosition_(u, app.Line_ID);
  if (String(app.Status) !== 'Active') throw new Error('This candidate is ' + String(app.Status).toLowerCase() + '. Reactivate them first.');
  const fin = sqFinalFor_(app.Line_ID), old = scrOf_(appId);
  let items, sqDoc, sqVer;
  if (old && !d.restart) { items = JSON.parse(String(old.Items_JSON || '[]')); sqDoc = String(old.SQ_Doc_ID); sqVer = Number(old.SQ_Version); }
  else {
    if (!fin) throw new Error('This position has no final screening questions yet. Confirm them with the department in JD & questions.');
    items = sqParse_(String(fin.Content)); sqDoc = String(fin.Doc_ID); sqVer = Number(fin.Version);
  }
  const answers = {};
  items.forEach(function (it) {
    const x = (d.answers || {})[it.id] || {};
    const a = clean_(String(x.a == null ? '' : x.a)).slice(0, 500), r = ['M', 'P', 'G'].indexOf(x.r) >= 0 ? x.r : '';
    const auto = sqAuto_(it, a);
    answers[it.id] = { a: a, r: it.sec === 'P' ? '' : (x.o && r ? r : (auto || (it.type === 'text' ? r : ''))), o: !!(x.o && r && r !== auto) };   // a rating given by the recruiter over the automatic one, or where the answer cannot be read or was not given
  });
  const res = sqScore_(items, answers);
  if (d.complete && !res.complete) {
    const open = items.filter(function (it) { return it.sec !== 'P' && !(res.ratings || {})[it.id]; }).map(function (it) { return '\u201c' + String(it.q || it.id).slice(0, 70) + '\u201d'; });
    throw new Error('Rate every eligibility and role-fit answer before completing (' + (res.total - res.rated) + ' left): ' + open.slice(0, 3).join('; ') + (open.length > 3 ? '; \u2026' : '') + '.');
  }
  const st = pdocState_(app.Line_ID);
  const patch = { Line_ID: String(app.Line_ID), Candidate_ID: String(app.Candidate_ID), MRF_No: String(line.MRF_No || ''), Position: String(line.Position), SQ_Doc_ID: sqDoc, SQ_Version: sqVer,
    JD_Version: st.jdFinal ? st.jdFinalVersion : '', Items_JSON: JSON.stringify(items), Answers_JSON: JSON.stringify(answers), Note: clean_(String(d.note || '')).slice(0, 1000),
    Band: res.band, Score_Pct: res.pct, Met: res.met, Partly: res.partly, Gaps: res.gaps, Total: res.total, KO_Failed: res.koFailed.join(','), Status: d.complete || (old && String(old.Status) === 'Complete' && res.complete) ? 'Complete' : 'Draft' };
  if (old && d.restart) { patch.Shared_On = ''; patch.Shared_With = ''; patch.Share_Reason = ''; }
  const rec = old ? update_(T.SCR, old.Screen_ID, patch, u) : insert_(T.SCR, Object.assign({ App_ID: String(appId) }, patch), u);
  if (patch.Status === 'Complete') {
    const map = {}; items.forEach(function (it) { map[it.q] = answers[it.id].a; });
    if (String(app.Stage) === 'Sourced') apiMoveStage(appId, 'Screened', { answers: map, note: 'Screening recorded: ' + res.band + ' (' + res.met + ' of ' + res.total + ' met)', _fromScreening: true });
    else update_(T.APP, appId, { Screening_JSON: JSON.stringify(map) }, u);
  }
  return apiScreening(appId);
}
/** Records that the CV and screening were shared with the department; optionally moves the candidate to Shared. */
function apiScreeningShared(appId, d) {
  const u = currentUser_(); ensureSchema_();
  d = d || {};
  const app = appOf_(appId); requireOnPosition_(u, app.Line_ID);
  const s = scrOf_(appId);
  if (!s || String(s.Status) !== 'Complete') throw new Error('Complete the screening before sharing it with the department.');
  const reason = clean_(String(d.reason || '').trim()).slice(0, 500);
  if (String(s.Band) === 'Not eligible' && !reason) throw new Error('This candidate did not meet a knock-out requirement. Enter the reason for sharing anyway.');
  update_(T.SCR, s.Screen_ID, { Shared_On: new Date(), Shared_With: clean_(String(d.sharedWith || '')).slice(0, 200), Share_Reason: reason }, u);
  const fi = STAGES.indexOf(String(app.Stage));
  if (d.move && fi < STAGES.indexOf('Shared')) apiMoveStage(appId, 'Shared', { note: 'Shared with ' + (d.sharedWith || 'the department') + ': CV and screening (' + s.Band + ')' + (reason ? '. Reason: ' + reason : '') });
  return apiScreening(appId);
}
/** Every screening of a candidate, newest first (candidate profile history). */
function apiCandidateScreenings(candId) {
  currentUser_(); ensureSchema_();
  return readTable_(T.SCR.name).rows.filter(function (s) { return String(s.Candidate_ID) === String(candId); })
    .sort(function (a, b) { return ms_(b.Updated_At || b.Created_At) - ms_(a.Updated_At || a.Created_At); }).map(function (s) { return scrClient_(s, true); });
}

/* ---------------- Sharing several screened candidates with the department in one go (v169) ---------------- */
const SHARE_BATCH_MAX_ = 15;
const SHARE_FIT_ORDER_ = { Strong: 0, Good: 1, Borderline: 2, Weak: 3, Incomplete: 4, 'Not eligible': 5 };
/** The candidates of a position that can be shared: active cards with a complete screening (the picker's list). */
function apiScreeningCandidates(lineId) {
  const u = currentUser_(); ensureSchema_();
  requireOnPosition_(u, lineId);
  const cands = {}; readTable_(T.CAND.name).rows.forEach(function (c) { cands[String(c.Candidate_ID)] = c; });
  const scr = {}; readTable_(T.SCR.name).rows.forEach(function (r) { scr[String(r.App_ID)] = r; });
  const rows = readTable_(T.APP.name).rows.filter(function (a) { return String(a.Line_ID) === String(lineId) && String(a.Status) === 'Active' && scr[String(a.App_ID)] && String(scr[String(a.App_ID)].Status) === 'Complete'; })
    .map(function (a) {
      const s = scr[String(a.App_ID)], c = cands[String(a.Candidate_ID)] || {};
      return { appId: String(a.App_ID), name: String(c.Name || ''), stage: String(a.Stage), band: String(s.Band), pct: Number(s.Score_Pct) || 0, met: Number(s.Met) || 0, total: Number(s.Total) || 0,
        sharedOn: ymd_(s.Shared_On), sharedWith: String(s.Shared_With || ''), hasCv: !!c.CV_File_URL, ko: String(s.Band) === 'Not eligible' };
    });
  rows.sort(function (a, b) { return (SHARE_FIT_ORDER_[a.band] == null ? 9 : SHARE_FIT_ORDER_[a.band]) - (SHARE_FIT_ORDER_[b.band] == null ? 9 : SHARE_FIT_ORDER_[b.band]) || b.pct - a.pct || a.name.localeCompare(b.name); });
  return { lineId: String(lineId), rows: rows, max: SHARE_BATCH_MAX_ };
}
/** The chosen candidates of one position with their full screenings (questions, answers, note), the department head and the final questions, in one read. */
function apiScreeningBatch(lineId, appIds) {
  const u = currentUser_(); ensureSchema_();
  const line = requireOnPosition_(u, lineId);
  const ids = shareBatchIds_(appIds);
  const cands = {}; readTable_(T.CAND.name).rows.forEach(function (c) { cands[String(c.Candidate_ID)] = c; });
  const scr = {}; readTable_(T.SCR.name).rows.forEach(function (r) { scr[String(r.App_ID)] = r; });
  const apps = {}; readTable_(T.APP.name).rows.forEach(function (a) { apps[String(a.App_ID)] = a; });
  const fin = sqFinalFor_(lineId), st = pdocState_(lineId);
  const rows = ids.map(function (id) {
    const a = apps[id];
    if (!a || String(a.Line_ID) !== String(lineId)) throw new Error('One of the candidates is not on this position. Reload the page.');
    if (String(a.Status) !== 'Active') throw new Error('One of the candidates is no longer active on this position.');
    const s = scr[id];
    if (!s || String(s.Status) !== 'Complete') throw new Error('Complete the screening of every candidate before sharing.');
    const c = cands[String(a.Candidate_ID)] || {};
    return { appId: id, stage: String(a.Stage), cand: { id: String(c.Candidate_ID || ''), name: String(c.Name || ''), designation: String(c.Current_Designation || ''), company: String(c.Current_Company || ''),
        exp: expYearsText_(c), education: String(c.Education || ''), location: String(c.Current_Location || ''), hasCv: !!c.CV_File_URL }, screening: scrClient_(s, true) };
  });
  return { line: { id: String(line.Line_ID), mrf: String(line.MRF_No || ''), position: String(line.Position), grade: String(line.Grade || ''), rl: rlName_(line.Reporting_Level), dept: String(line.Dept) }, hod: hodOf_(line.Dept),
    finalVersion: fin ? Number(fin.Version) : 0, jdVersion: st.jdFinal ? st.jdFinalVersion : 0, rows: rows, recruiter: String(line.Recruiter || ''), max: SHARE_BATCH_MAX_ };
}
/** The ids to work on: 1 to 15 distinct, as text. */
function shareBatchIds_(appIds) {
  const seen = {}, ids = [];
  (appIds || []).forEach(function (x) { const id = String(x || '').trim(); if (id && !seen[id]) { seen[id] = 1; ids.push(id); } });
  if (!ids.length) throw new Error('Choose at least one candidate.');
  if (ids.length > SHARE_BATCH_MAX_) throw new Error('Share at most ' + SHARE_BATCH_MAX_ + ' candidates at a time.');
  return ids;
}
/**
 * Records that the chosen candidates were sent to the department together, and moves their cards to Shared with dept when asked.
 * Everything is checked first (completed screening, a reason for each knock-out candidate), then written under one lock.
 * d = { sharedWith, reasons: { appId: reason }, move }.
 */
function apiScreeningSharedBatch(lineId, appIds, d) {
  const u = currentUser_(); ensureSchema_();
  d = d || {};
  requireOnPosition_(u, lineId);
  const ids = shareBatchIds_(appIds), reasons = d.reasons || {};
  return withLock_(function () {
    const plan = ids.map(function (id) {
      const app = appOf_(id);
      if (String(app.Line_ID) !== String(lineId)) throw new Error('One of the candidates is not on this position. Reload the page.');
      const s = scrOf_(id);
      if (!s || String(s.Status) !== 'Complete') throw new Error('Complete the screening of every candidate before sharing.');
      const reason = clean_(String(reasons[id] || '').trim()).slice(0, 500);
      if (String(s.Band) === 'Not eligible' && !reason) throw new Error('A candidate did not meet a knock-out requirement. Enter the reason for sharing that candidate anyway.');
      return { id: id, app: app, s: s, reason: reason };
    });
    const who = clean_(String(d.sharedWith || '')).slice(0, 200);
    plan.forEach(function (x) {
      update_(T.SCR, x.s.Screen_ID, { Shared_On: new Date(), Shared_With: who, Share_Reason: x.reason }, u);
      if (d.move && STAGES.indexOf(String(x.app.Stage)) < STAGES.indexOf('Shared')) {
        apiMoveStage(x.id, 'Shared', { note: 'Shared with ' + (who || 'the department') + ' together with ' + (plan.length - 1) + ' other candidate' + (plan.length === 2 ? '' : 's') + ': CV and screening (' + x.s.Band + ')' + (x.reason ? '. Reason: ' + x.reason : '') });
      }
    });
    return { shared: plan.length };
  });
}

/**
 * A candidate's experience as plain years for messages (v168): the number of years, without a unit. A date-formatted cell
 * (the number 3 shown as 2 Jan 1900) comes back as a Date, so it is turned back into its day number; text such as "6 years"
 * loses its unit because the screens add " yrs". Total_Exp_Years is preferred over Experience; blank stays blank.
 */
function expYearsText_(cand) {
  const n = expYears_(cand);   // Pool.gs: Total_Exp_Years (a date-formatted cell is read back as years), else the years in Relevant_Experience ("6 years", "8 months")
  return n != null ? String(n) : '';
}
