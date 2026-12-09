/**
 * v268: the S. No of the manual CV register, carried in every candidate record, and the Admin import of the register file.
 *
 * Sr_No is text: "17", or "17, 402" when one person appears on several rows of the register. New candidates get the next number
 * (after the highest ever seen, never reused). The column is added lazily (no schema version change) and is not in T.CAND.editable,
 * so only the server (new candidates, the import) and the Admin tool write it.
 */
const SR_PROP_ = 'SR_MAX';

/** Adds Sr_No to Candidates and its archive. Cheap: runs once per release per six hours. */
function srSchema_() {
  schemaOnce_('srNo', function () {
    withLock_(function () {
      addColumns_(T.CAND.name, ['Sr_No']);
      if (ss_().getSheetByName(CAND_ARCHIVE_)) addColumns_(CAND_ARCHIVE_, ['Sr_No']);
      dropStale_(T.CAND.name);
    });
  });
}

/** The numbers inside a Sr_No cell: "17, 402" -> [17, 402]. */
function srNumbers_(s) {
  const out = [];
  String(s == null ? '' : s).split(/[,;\s]+/).forEach(function (x) { if (/^\d+$/.test(x)) out.push(Number(x)); });
  return out;
}
function srText_(nums) {
  const seen = {}, u = [];
  nums.forEach(function (n) { if (n && !seen[n]) { seen[n] = true; u.push(n); } });
  return u.sort(function (a, b) { return a - b; }).join(', ');
}

/** The highest S. No on any candidate, live or archived (reads the one column of each sheet). */
function srSeed_() {
  let max = 0;
  [T.CAND.name, CAND_ARCHIVE_].forEach(function (name) {
    const sh = ss_().getSheetByName(name); if (!sh) return;
    const c = readColumns_(sh, ['Sr_No']).Sr_No;
    c.forEach(function (v) { srNumbers_(v).forEach(function (n) { if (n > max) max = n; }); });
  });
  return max;
}
/** Takes the next S. No (call inside the lock). */
function srNext_() {
  const props = PropertiesService.getScriptProperties();
  let cur = Number(props.getProperty(SR_PROP_) || 0);
  if (!cur) cur = srSeed_();
  const n = cur + 1;
  props.setProperty(SR_PROP_, String(n));
  return n;
}
/** Raises the remembered maximum to at least n (the import carries the register's own numbers). */
function srRaise_(n) {
  const props = PropertiesService.getScriptProperties();
  const cur = Number(props.getProperty(SR_PROP_) || 0) || srSeed_();
  if (n > cur) props.setProperty(SR_PROP_, String(n)); else if (!props.getProperty(SR_PROP_)) props.setProperty(SR_PROP_, String(cur));
}
/** Called by insert_ for a new candidate: gives it the next S. No unless one was set. */
function srPrepare_(obj) {
  srSchema_();
  if (String(obj.Sr_No == null ? '' : obj.Sr_No).trim()) return;
  obj.Sr_No = String(srNext_());
}

/* ---------------- The register import ---------------- */
const SR_MAP_ = [
  ['Position', 'Position'], ['Candidates Name', 'Name'], ['Education', 'Education'], ['Relevant Experience', 'Relevant_Experience'],
  ['Current CTC', 'Current_CTC'], ['Current Designation', 'Current_Designation'], ['Offered Designation', 'Offered_Designation'],
  ['Department', 'Dept'], ['Business Unit', 'Business_Unit'], ['Division', 'Division'],
  ['Tech Interview By (Name)', 'Tech_Interview_By'], ['HR Interview By (Name)', 'HR_Interview_By'], ['REMARKS', 'Interview_Remarks']];
const SR_DATES_ = [['Date of Tech Interview', 'Tech_Interview_Date'], ['Date of HR Interview', 'HR_Interview_Date']];
const SR_LISTS_ = [['CV Remarks (S/H/R/B)', 'CV_Box', 'CV_Box', 'CV remark'], ['Rejected/Selected/Hold/PENDING', 'Tech_Result', 'Interview_Result', 'Technical result'],
  ['Rejected/Selected/NA/NI', 'HR_Result', 'Interview_Result', 'HR result'], ['Source', 'Source_Channel', 'Source_Channel', 'Source']];

function srKey_(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, ''); }
function srGet_(row, name) {
  const want = srKey_(name);
  const ks = Object.keys(row);
  for (let i = 0; i < ks.length; i++) if (srKey_(ks[i]) === want) return row[ks[i]];
  return '';
}
function srClean_(v) { return v == null ? '' : String(v).replace(/\s+/g, ' ').trim(); }
function srDate_(v) {
  if (v instanceof Date) return v;
  const s = srClean_(v); if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (!m) return '';
  const d = parseYmd_(m[1] + '-' + m[2] + '-' + m[3]);
  return d && !isNaN(d) ? d : '';
}
/** The allowed values of a list in M_Lists. */
function srListValues_(list) {
  const out = [];
  readTable_('M_Lists').rows.forEach(function (r) { if (String(r.List) === list) out.push(String(r.Value)); });
  return out;
}
function srPick_(values, v) {
  const k = srKey_(v); if (!k) return '';
  for (let i = 0; i < values.length; i++) if (srKey_(values[i]) === k) return values[i];
  return null;   // not on the list
}

/**
 * Imports rows of the CV register. rows: objects keyed by the register's column names (the browser reads the xlsx). dryRun: count only.
 * Match: mobile, then email, across live and archived candidates. A match gets the S. No added and its empty fields filled (nothing is
 * overwritten). No match: a new candidate with the S. No (no pipeline card). A serial already on a candidate is skipped, so a run can be repeated.
 * Admin only. Returns { counts, issues: [{sr, name, kind, detail}] } for these rows.
 */
function apiRegisterImport(rows, dryRun) {
  const u = currentUser_(); requireAdmin_(u); ensureSchema_(); srSchema_();
  rows = (rows || []).slice(0, dryRun ? 3000 : 300);   // a check writes nothing, so it can take the whole file in one go and count repeats exactly as the import will
  const lists = {}; SR_LISTS_.forEach(function (x) { if (!lists[x[2]]) lists[x[2]] = srListValues_(x[2]); });
  const recruiters = readTable_('M_Recruiters').rows.map(function (r) { return String(r.Recruiter || ''); }).filter(String);
  const cand = readTable_(T.CAND.name).rows;
  const byMob = {}, byMail = {}, have = {}, byId = {};
  cand.forEach(function (c) {
    byId[c.Candidate_ID] = c;
    const m = normPhone_(c.Mobile), e = String(c.Email || '').toLowerCase();
    if (m && !byMob[m]) byMob[m] = c.Candidate_ID;
    if (e && !byMail[e]) byMail[e] = c.Candidate_ID;
    srNumbers_(c.Sr_No).forEach(function (n) { have[n] = c.Candidate_ID; });
  });
  const arch = {}, aMob = {}, aMail = {};
  archiveIndex_().forEach(function (a) {
    arch[a.id] = a; if (a.mobile && !aMob[a.mobile]) aMob[a.mobile] = a.id; if (a.email && !aMail[a.email]) aMail[a.email] = a.id;
  });
  const archSr = {};
  const asheet = ss_().getSheetByName(CAND_ARCHIVE_);
  if (asheet) { const c = readColumns_(asheet, ['Candidate_ID', 'Sr_No']); c.Candidate_ID.forEach(function (id, i) { srNumbers_(c.Sr_No[i]).forEach(function (n) { have[n] = String(id); archSr[String(id)] = String(c.Sr_No[i] || ''); }); }); }

  const counts = { rows: rows.length, updated: 0, filled: 0, created: 0, repeats: 0, alreadyLoaded: 0, archivedMatched: 0, noContact: 0, noSerial: 0, notOnList: 0, failed: 0 };
  const unlisted = {}, issues = [], note = function (sr, name, kind, detail) { if (issues.length < 400) issues.push({ sr: sr, name: name, kind: kind, detail: detail }); };
  let top = 0;

  rows.forEach(function (row) {
    const sr = Number(srClean_(srGet_(row, 'S. No')));
    const name = srClean_(srGet_(row, 'Candidates Name'));
    try {
      if (!sr) { counts.noSerial++; note('', name, 'No S. No', 'The row has no serial number and was skipped.'); return; }
      if (!name) { counts.failed++; note(sr, '', 'No name', 'The row has no candidate name and was skipped.'); return; }
      if (sr > top) top = sr;
      if (have[sr]) { counts.alreadyLoaded++; return; }
      let mob = normPhone_(srClean_(srGet_(row, 'Mobile No.'))), mail = srClean_(srGet_(row, 'Mail ID')).toLowerCase();
      if (mob && mob.length !== 10) { note(sr, name, 'Mobile not valid', 'Kept in Notes: ' + mob); mob = ''; }
      if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) { note(sr, name, 'Email not valid', 'Kept in Notes: ' + mail); mail = ''; }
      const notes = [];
      if (srClean_(srGet_(row, 'Mobile No.')) && !mob) notes.push('Mobile in the register: ' + srClean_(srGet_(row, 'Mobile No.')));
      if (srClean_(srGet_(row, 'Mail ID')) && !mail) notes.push('Email in the register: ' + srClean_(srGet_(row, 'Mail ID')));
      const f = {};
      SR_MAP_.forEach(function (m) { const v = srClean_(srGet_(row, m[0])); if (v) f[m[1]] = v; });
      SR_DATES_.forEach(function (m) { const d = srDate_(srGet_(row, m[0])); if (d) f[m[1]] = d; });
      SR_LISTS_.forEach(function (m) {
        const raw = srClean_(srGet_(row, m[0])); if (!raw) return;
        if (/^(na|n\/a|-)$/i.test(raw)) return;   // "not applicable" is an empty answer
        const p = srPick_(lists[m[2]], raw);
        if (p) f[m[1]] = p; else { counts.notOnList++; notes.push(m[3] + ' in the register: ' + raw); const g = unlisted[m[3]] = unlisted[m[3]] || {}; g[raw] = (g[raw] || 0) + 1; }
      });
      const rec = srClean_(srGet_(row, 'Recruiter Name'));
      if (rec) { const hit = recruiters.filter(function (r) { return srKey_(r) === srKey_(rec); })[0]; f.Sourced_By = hit || rec; }
      const cons = srClean_(srGet_(row, 'Consultant Name')); if (cons) notes.push('Consultant: ' + cons);
      if (mob) f.Mobile = mob; if (mail) f.Email = mail;

      let id = (mob && byMob[mob]) || (mail && byMail[mail]) || '', archId = '';
      if (!id) archId = (mob && aMob[mob]) || (mail && aMail[mail]) || '';
      if (id) {   // a person already in the app: add the S. No and fill what is empty
        const c = byId[id], patch = {};
        patch.Sr_No = srText_(srNumbers_(c.Sr_No).concat([sr]));
        let filled = 0;
        Object.keys(f).forEach(function (k) {
          if (k === 'Sr_No') return;
          if (String(c[k] == null ? '' : c[k]).trim() === '') { patch[k] = f[k]; filled++; }
        });
        if (notes.length && String(c.Notes || '').indexOf('S. No ' + sr) < 0) { patch.Notes = (String(c.Notes || '') ? String(c.Notes) + '\n' : '') + 'S. No ' + sr + ': ' + notes.join('; '); }
        if (srNumbers_(c.Sr_No).length) counts.repeats++;
        counts.updated++; counts.filled += filled;
        if (!dryRun) { const r = update_(T.CAND, id, patch, u); byId[id] = Object.assign({}, c, r, patch); }
        else byId[id] = Object.assign({}, c, patch);
        have[sr] = id;
      } else if (archId) {   // an archived candidate: only the S. No is recorded
        counts.archivedMatched++; have[sr] = archId;
        if (!dryRun) srArchiveSet_(archId, srText_(srNumbers_(archSr[archId]).concat([sr])));
        archSr[archId] = srText_(srNumbers_(archSr[archId]).concat([sr]));
      } else {   // not in the app: a new candidate, no pipeline card
        if (!mob && !mail) { counts.noContact++; note(sr, name, 'No mobile or email', 'Created without contact details; it cannot be matched to a duplicate.'); }
        counts.created++;
        const obj = Object.assign({ Sr_No: String(sr), Source_Channel: '', Sourced_By: u.recruiter }, f);
        obj.Notes = ['Loaded from the CV register, S. No ' + sr].concat(notes).join('; ');
        let created = { Candidate_ID: 'NEW' };
        if (!dryRun) created = insert_(T.CAND, obj, u);
        const cid = String(created.Candidate_ID);
        byId[cid] = Object.assign({}, obj, created);
        if (mob) byMob[mob] = byMob[mob] || cid; if (mail) byMail[mail] = byMail[mail] || cid;
        have[sr] = cid;
      }
    } catch (e) { counts.failed++; note(sr, name, 'Failed', String(e && e.message || e)); }
  });
  if (!dryRun && top) { withLock_(function () { srRaise_(top); }); }
  return { dryRun: !!dryRun, counts: counts, issues: issues, unlisted: unlisted };
}

/** Records the S. No on an archived candidate's row. */
function srArchiveSet_(id, text) {
  const sh = ss_().getSheetByName(CAND_ARCHIVE_); if (!sh) return;
  const heads = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String), ci = heads.indexOf('Candidate_ID') + 1, si = heads.indexOf('Sr_No') + 1;
  if (!ci || !si || sh.getLastRow() < 2) return;
  const ids = sh.getRange(2, ci, sh.getLastRow() - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) { sh.getRange(i + 2, si).setNumberFormat('@').setValue(text); archiveBump_(); return; }
}

/** Admin: sets the S. No of one candidate ("17" or "17, 402"). */
function apiSetSrNo(candidateId, text) {
  const u = currentUser_(); requireAdmin_(u); ensureSchema_(); srSchema_();
  const nums = srNumbers_(text);
  if (!nums.length) throw new Error('Type one or more numbers, for example 17 or 17, 402.');
  const out = srText_(nums);
  const rec = update_(T.CAND, String(candidateId), { Sr_No: out }, u);
  withLock_(function () { srRaise_(Math.max.apply(null, nums)); });
  return { Sr_No: String(rec.Sr_No == null ? out : rec.Sr_No) };
}
