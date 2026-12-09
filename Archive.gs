/**
 * CV bank scale and archive (Step 1).
 * Candidates with no activity for ARCHIVE_DAYS (default 180) and no active or on-hold pipeline card move to the
 * Candidates_Archive sheet, and their CV files to an Archive sub-folder. Archived candidates do not affect normal
 * processing, but duplicate checks and "Include archived" search still see them, and they can be restored.
 */
const CAND_ARCHIVE_ = 'Candidates_Archive';
const ARCHIVE_EXTRA_ = ['Archived_On', 'Archive_Reason', 'CV_Archived'];

function archiveSchema_() {
  addColumns_(T.CAND.name, ['Last_Activity']);
  const heads = sheet_(T.CAND.name).getRange(1, 1, 1, sheet_(T.CAND.name).getLastColumn()).getValues()[0].map(String);
  addSheet_(CAND_ARCHIVE_, heads.concat(ARCHIVE_EXTRA_));
  addColumns_(CAND_ARCHIVE_, heads.concat(ARCHIVE_EXTRA_));
}
function archiveDays_() { return Number(settings_().ARCHIVE_DAYS) || 180; }
function archiveVer_() { return PropertiesService.getScriptProperties().getProperty('ARCHIVE_VER') || '0'; }
function archiveBump_() { PropertiesService.getScriptProperties().setProperty('ARCHIVE_VER', String(Date.now())); }

/* ---------- big values in the script cache (split into pieces under the 100 KB limit) ---------- */
function cacheBigPut_(key, s, ttl) {
  try {
    /* 30,000 characters stays under the 100 KB-per-entry limit even if every character took 3 bytes in UTF-8. */
    const c = CacheService.getScriptCache(), size = 30000, n = Math.ceil(s.length / size), o = {};
    for (let i = 0; i < n; i++) o[key + '_' + i] = s.slice(i * size, (i + 1) * size);
    o[key + '_n'] = String(n);
    c.putAll(o, ttl || 21600);
  } catch (e) { }
}
function cacheBigGet_(key) {
  try {
    const c = CacheService.getScriptCache(), n = Number(c.get(key + '_n') || 0);
    if (!n) return null;
    const keys = []; for (let i = 0; i < n; i++) keys.push(key + '_' + i);
    const got = c.getAll(keys); let s = '';
    for (let i = 0; i < n; i++) { if (got[keys[i]] == null) return null; s += got[keys[i]]; }
    return s;
  } catch (e) { return null; }
}

/** Reads selected columns of a sheet (one call per column) as { name: [values] }. */
function readColumns_(sh, names) {
  const last = sh.getLastRow(), heads = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String), out = { _n: Math.max(0, last - 1) };
  names.forEach(function (n) {
    const ci = heads.indexOf(n);
    out[n] = ci < 0 || last < 2 ? [] : sh.getRange(2, ci + 1, last - 1, 1).getValues().map(function (r) { return r[0]; });
  });
  return out;
}

/** Slim index of the archive: enough for duplicate checks, search, names and pending CV moves. Cached per archive version. */
function archiveIndex_() {
  if (_tables.__aidx) return _tables.__aidx;
  const key = 'aidx_' + dbTag_() + '_' + archiveVer_();
  const hit = cacheBigGet_(key);
  if (hit) return (_tables.__aidx = JSON.parse(hit));
  const sh = ss_().getSheetByName(CAND_ARCHIVE_);
  if (!sh) return (_tables.__aidx = []);
  const cols = readColumns_(sh, ['Candidate_ID', 'Name', 'Mobile', 'Email', 'Position', 'Dept', 'Relevant_Experience', 'Current_Designation',
    'HR_Result', 'Sourced_By', 'CV_File_URL', 'Last_Activity', 'Archived_On', 'CV_Archived', 'Sr_No']);
  const idx = [];
  for (let i = 0; i < cols._n; i++) {
    if (!cols.Candidate_ID[i]) continue;
    idx.push({ id: String(cols.Candidate_ID[i]), name: String(cols.Name[i] || ''), mobile: normPhone_(cols.Mobile[i]), email: String(cols.Email[i] || '').toLowerCase(),
      position: String(cols.Position[i] || ''), dept: String(cols.Dept[i] || ''), exp: String(cols.Relevant_Experience[i] || ''),
      designation: String(cols.Current_Designation[i] || ''), hr: String(cols.HR_Result[i] || ''), src: String(cols.Sourced_By[i] || ''),
      sr: String(cols.Sr_No[i] || ''), cv: String(cols.CV_File_URL[i] || ''), last: ymd_(cols.Last_Activity[i]), on: ymd_(cols.Archived_On[i]), cvArch: String(cols.CV_Archived[i] || '') });
  }
  cacheBigPut_(key, JSON.stringify(idx));
  return (_tables.__aidx = idx);
}
function archivedById_(id) { return archiveIndex_().filter(function (a) { return a.id === id; })[0] || null; }

/** Adds the archived candidates among `ids` that are still missing from `out` (the archive index holds a name, mobile and e-mail for each). */
function fillArchived_(out, want, ids) {
  if (ids.some(function (id) { return !out[id]; })) {
    archiveIndex_().forEach(function (a) { if (want[a.id] && !out[a.id]) out[a.id] = { Candidate_ID: a.id, Name: a.name, Mobile: a.mobile, Email: a.email, _archived: true }; });
  }
  return out;
}
/** Candidate names for a set of IDs, falling back to the archive for archived candidates. */
function candNames_(ids) {
  const out = {}, want = {};
  ids.forEach(function (id) { want[id] = true; });
  readTable_(T.CAND.name).rows.forEach(function (c) { if (want[c.Candidate_ID]) out[c.Candidate_ID] = c; });
  return fillArchived_(out, want, ids);
}

/**
 * Like candNames_ for the pipeline board: the fields the board shows, taken from the candidate index when it is in the cache.
 * With no index at hand it reads the sheet as before (a write to Candidates drops the index; a search builds it again), so a move
 * that changes the candidate never pays for rebuilding it.
 */
function candNamesSlim_(ids) {
  if (!ids.length) return {};
  const idx = candIndexCached_();
  if (!idx) return candNames_(ids);
  const out = {}, want = {};
  ids.forEach(function (id) { want[id] = true; });
  idx.forEach(function (e) { if (want[e.id]) out[e.id] = e.o; });
  return fillArchived_(out, want, ids);
}

/* ---------- last activity ---------- */
function candLastActivity_(c, apps, today) {
  const ds = [];
  ['Tech_Interview_Date', 'HR_Interview_Date', 'DOJ', 'Psychometric_Date'].forEach(function (k) { const d = ymd_(c[k]); if (d && d <= today) ds.push(d); });
  if (String(c.Created_By) !== 'migration' && c.Created_At) ds.push(ymd_(c.Created_At));
  if (c.Updated_By && String(c.Updated_By) !== 'migration' && c.Updated_At) ds.push(ymd_(c.Updated_At));
  (apps || []).forEach(function (a) {
    if (String(a.Created_By) !== 'migration' && a.Created_At) ds.push(ymd_(a.Created_At));
    if (a.Updated_By && String(a.Updated_By) !== 'migration' && a.Updated_At) ds.push(ymd_(a.Updated_At));
  });
  const real = ds.filter(function (d) { return d && d <= today; }).sort();
  return real.length ? real[real.length - 1] : (ymd_(c.Created_At) || today);
}

/* ---------- archive run ---------- */
/**
 * Moves inactive candidates to the archive. Safe order: rows are appended to the archive first, then the main
 * sheet is compacted in place (keepers written over the top, the tail cleared), so a failure can never lose a row.
 */
function archiveCandidates_(u, limit) {
  ensureSchema_();
  archiveSchema_();
  limit = limit || 800;
  const days = archiveDays_(), today = ymd_(new Date()), cut = ymd_(new Date(Date.now() - days * 86400000));
  const res = withLock_(function () {
    const t = readTable_(T.CAND.name, true);
    const appsBy = {};
    readTable_(T.APP.name, true).rows.forEach(function (a) { (appsBy[a.Candidate_ID] = appsBy[a.Candidate_ID] || []).push(a); });
    const keep = [], move = [];
    let protectedN = 0;
    t.rows.forEach(function (c) {
      const apps = appsBy[c.Candidate_ID] || [];
      c.Last_Activity = parseYmd_(candLastActivity_(c, apps, today));
      const live = apps.some(function (a) { return ['Active', 'On hold'].indexOf(String(a.Status)) >= 0; });
      if (live) protectedN++;
      if (!live && ymd_(c.Last_Activity) < cut && move.length < limit) move.push(c); else keep.push(c);
    });
    const sh = t.sheet, heads = t.headers, n = heads.length;
    if (move.length) {
      const ash = sheet_(CAND_ARCHIVE_);
      const aheads = ash.getRange(1, 1, 1, ash.getLastColumn()).getValues()[0].map(String);
      const now = new Date();
      const arows = move.map(function (c) {
        return aheads.map(function (h) {
          if (h === 'Archived_On') return now;
          if (h === 'Archive_Reason') return 'No activity since ' + ymd_(c.Last_Activity) + ' (' + days + '-day rule)';
          if (h === 'CV_Archived') return c.CV_File_URL ? '' : 'No CV';
          return c[h] === undefined ? '' : plainCell_(c[h]);   // text read back without its protective apostrophe is protected again, so it cannot become a formula
        });
      });
      ash.getRange(ash.getLastRow() + 1, 1, arows.length, aheads.length).setValues(arows);
    }
    const out = keep.map(function (c) { return heads.map(function (h) { return c[h] === undefined ? '' : plainCell_(c[h]); }); });
    const last = sh.getLastRow();
    if (out.length) sh.getRange(2, 1, out.length, n).setValues(out);
    if (last - 1 > out.length) sh.getRange(out.length + 2, 1, last - 1 - out.length, n).clearContent();
    if (move.length) archiveBump_();
    dropStale_(T.CAND.name);
    return { archived: move.length, kept: keep.length, protectedByPipeline: protectedN, cutOff: cut, ids: move.map(function (c) { return c.Candidate_ID; }) };
  });
  if (res.archived) audit_(u || { email: 'system' }, T.CAND.name, 'archive', 'Archive', 'candidates', '', res.archived + ' archived (no activity since before ' + res.cutOff + ')');
  res.cvPending = moveArchivedCvs_(60).pending;
  delete res.ids;
  return res;
}

function cvArchiveFolder_() {
  const s = settings_();
  if (s.CV_ARCHIVE_FOLDER_ID) { try { return DriveApp.getFolderById(s.CV_ARCHIVE_FOLDER_ID); } catch (e) { } }
  const parent = DriveApp.getFolderById(s.CV_FOLDER_ID);
  const it = parent.getFoldersByName('Archive');
  const f = it.hasNext() ? it.next() : parent.createFolder('Archive');
  setSetting_('CV_ARCHIVE_FOLDER_ID', f.getId(), 'Sub-folder of the CV folder for archived candidates');
  return f;
}

/** Moves CV files of archived candidates into the Archive sub-folder, a batch at a time. Links keep working. */
function moveArchivedCvs_(max) {
  const pending = archiveIndex_().filter(function (a) { return a.cv && !a.cvArch; });
  if (!pending.length || !settings_().CV_FOLDER_ID) return { moved: 0, pending: 0 };
  const main = settings_().CV_FOLDER_ID;
  let folder; try { folder = cvArchiveFolder_(); } catch (e) { return { moved: 0, pending: pending.length }; }
  let moved = 0;
  const status = {};
  pending.slice(0, max || 60).forEach(function (a) {
    try {
      const f = DriveApp.getFileById(cvFileId_(a.cv));
      let inMain = false; const ps = f.getParents(); while (ps.hasNext()) if (ps.next().getId() === main) inMain = true;
      if (inMain) { f.moveTo(folder); status[a.id] = 'Yes'; moved++; } else status[a.id] = 'Skipped: not in the CV folder';
    } catch (e) { status[a.id] = 'Skipped: ' + String(e.message || e).slice(0, 80); }
  });
  // Row numbers are looked up inside the lock, so a restore running at the same time cannot shift them.
  withLock_(function () {
    const ash = sheet_(CAND_ARCHIVE_), cols = readColumns_(ash, ['Candidate_ID']);
    const heads = ash.getRange(1, 1, 1, ash.getLastColumn()).getValues()[0].map(String), ci = heads.indexOf('CV_Archived') + 1;
    cols.Candidate_ID.forEach(function (id, i) { if (status[String(id)]) ash.getRange(i + 2, ci).setValue(status[String(id)]); });
  });
  if (moved || pending.length) archiveBump_();
  return { moved: moved, pending: Math.max(0, pending.length - (max || 60)) };
}

/** Once a day, from the 30-minute background job. CV moves continue on later runs until done. */
function archiveDaily_() {
  const p = PropertiesService.getScriptProperties(), today = ymd_(new Date());
  if (p.getProperty('ARCHIVE_LAST_RUN') === today) { moveArchivedCvs_(60); return; }
  const res = archiveCandidates_({ email: 'system' }, 800);
  p.setProperty('ARCHIVE_LAST_RUN', today);
  p.setProperty('ARCHIVE_LAST_RESULT', JSON.stringify(Object.assign({ at: fmt_(new Date(), TZ, 'd MMM yyyy, HH:mm') }, res)));
}

function apiArchiveNow() {
  const u = currentUser_();
  if (!can_(u, 'system')) throw new Error('Only the admin can run the archive.');
  const res = archiveCandidates_(u, 800);
  PropertiesService.getScriptProperties().setProperty('ARCHIVE_LAST_RESULT', JSON.stringify(Object.assign({ at: fmt_(new Date(), TZ, 'd MMM yyyy, HH:mm') }, res)));
  res.archiveTotal = archiveIndex_().length;
  return res;
}
function apiArchiveStatus() {
  currentUser_();
  let last = null; try { last = JSON.parse(PropertiesService.getScriptProperties().getProperty('ARCHIVE_LAST_RESULT') || 'null'); } catch (e) { }
  return { days: archiveDays_(), last: last, archiveTotal: archiveIndex_().length, active: readColumns_(sheet_(T.CAND.name), [])._n };
}

/* ---------- restore ---------- */
function restoreCandidate_(id, u) {
  const res = withLock_(function () {
    const ash = sheet_(CAND_ARCHIVE_);
    const aheads = ash.getRange(1, 1, 1, ash.getLastColumn()).getValues()[0].map(String);
    const ids = readColumns_(ash, ['Candidate_ID']).Candidate_ID;
    const i = ids.map(String).indexOf(id);
    if (i < 0) return null;
    const row = ash.getRange(i + 2, 1, 1, aheads.length).getValues()[0];
    const o = {}; aheads.forEach(function (h, j) { o[h] = row[j]; });
    const sh = sheet_(T.CAND.name), heads = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
    const now = new Date();
    o.Last_Activity = now; o.Updated_By = u.email; o.Updated_At = now;
    sh.getRange(sh.getLastRow() + 1, 1, 1, heads.length).setValues([heads.map(function (h) { return o[h] === undefined ? '' : plainCell_(o[h]); })]);
    ash.deleteRow(i + 2);
    archiveBump_(); dropStale_(T.CAND.name);
    return o;
  });
  if (!res) return null;
  audit_(u, T.CAND.name, id, 'Restore', 'archive', '', 'Restored from the archive');
  if (String(res.CV_Archived) === 'Yes' && res.CV_File_URL) {
    try { DriveApp.getFileById(cvFileId_(res.CV_File_URL)).moveTo(DriveApp.getFolderById(settings_().CV_FOLDER_ID)); } catch (e) { }
  }
  return res;
}
function apiRestoreCandidate(id) {
  const u = currentUser_(); ensureSchema_();
  const r = restoreCandidate_(String(id || ''), u);
  if (!r) throw new Error('Candidate ' + id + ' is not in the archive.');
  _tables = {};
  return apiGetCandidate(id);
}
/** Brings an archived candidate back automatically when they are used again (added to a pipeline, reactivated, linked). */
function ensureActiveCandidate_(id, u) {
  if (!id) return;
  if (readTable_(T.CAND.name).rows.some(function (c) { return c.Candidate_ID === id; })) return;
  if (archivedById_(id)) { restoreCandidate_(id, u); _tables = {}; }
}

/* ---------- search ---------- */
const CAND_SEARCH_FIELDS_ = ['Candidate_ID', 'Name', 'Position', 'Dept', 'Mobile', 'Email', 'Relevant_Experience', 'Current_Designation', 'Current_CTC',
  'Tech_Result', 'HR_Result', 'Sourced_By', 'CV_File_URL', 'Possible_Duplicate_Of', 'Line_ID', 'Education', 'Last_Activity', 'Sr_No',
  'Function_Area', 'Key_Skills', 'Total_Exp_Years', 'Current_Location', 'Expected_CTC', 'Notice_Days'];
/* ---------- candidate index (Phase 2 speed work) ----------
 * The Candidates sheet is too large for the table cache, so every search used to read all of it and build an object for every
 * match before taking one page. The index keeps, per candidate, only what search, filters and the pipeline board need, in the script
 * cache under the table's version stamp (every write to Candidates gives a new stamp, so a changed candidate is never served from an
 * old index). If the cache is empty, evicted or too large, it is rebuilt from the sheet: slower, never different. */
const CAND_INDEX_FIELDS_ = CAND_SEARCH_FIELDS_.concat(['Tech_Interview_By', 'HR_Interview_By']);
const CAND_INDEX_MAX_CHARS_ = 4000000;
const CAND_HAY_FIELDS_ = ['Name', 'Mobile', 'Email', 'Position', 'Candidate_ID', 'Current_Designation', 'Education', 'Dept', 'Key_Skills', 'Function_Area', 'Current_Location'];
function candIndexEntry_(c) {
  const o = {}; CAND_INDEX_FIELDS_.forEach(function (k) { o[k] = c[k]; });
  const hay = CAND_HAY_FIELDS_.map(function (k) { return c[k]; }).join(' ').toLowerCase();
  return { r: c._row, id: String(c.Candidate_ID), o: toClient_(o), h: hay, d: hay.replace(/\D/g, ''), x: expYears_(c), l: lpa_(c.Expected_CTC) };
}
function candIndexKey_() { return 'cidx_' + dbTag_() + '_' + tableStamps_([T.CAND.name])[0]; }
/** The index from this run's memory or the cache, or null (it is not built here). */
function candIndexCached_() {
  if (_tables.__cidx) return _tables.__cidx;
  const hit = cacheBigGet_(candIndexKey_());
  if (!hit) return null;
  try { return (_tables.__cidx = JSON.parse(hit)); } catch (e) { return null; }
}
function candIndex_() {
  const have = candIndexCached_();
  if (have) return have;
  const key = candIndexKey_();   // read before the sheet, so a write during the build only makes the next call rebuild
  const idx = readTable_(T.CAND.name).rows.map(candIndexEntry_);
  const s = JSON.stringify(idx);
  if (s.length < CAND_INDEX_MAX_CHARS_) cacheBigPut_(key, s, 1500);
  return (_tables.__cidx = idx);
}
/** Candidate ids in a live pipeline (Active or On hold), kept in the cache under the Applications stamp. */
function liveMap_() {
  if (_tables.__live) return _tables.__live;
  const key = 'live_' + dbTag_() + '_' + tableStamps_([T.APP.name])[0], hit = cacheBigGet_(key), live = {};
  if (hit) { try { JSON.parse(hit).forEach(function (id) { live[id] = true; }); return (_tables.__live = live); } catch (e) { } }
  const l = liveCands_();
  cacheBigPut_(key, JSON.stringify(Object.keys(l)), 1500);
  return (_tables.__live = l);
}
/** The words of a search must each match somewhere in `hay` (lower case), or, from 4 digits, in its digits only. */
function candWordsMatch_(words, hay, digits) {
  return words.every(function (w) { const d = w.replace(/\D/g, ''); return hay.indexOf(w) >= 0 || (d.length >= 4 && digits.indexOf(d) >= 0); });
}
/**
 * The matching rows of a search over an index (and the archive index), as {id, make()} so only the page asked for is built.
 * Pure: takes the indexes and the live map, so it can be tested against the full scan.
 */
function candSearchHits_(f, idx, arch, live) {
  /* v268: "#17" or "sr:17" finds the candidate whose S. No (the manual register's number) is 17 exactly; other words search as before. */
  const all = String(f.q || '').toLowerCase().split(/\s+/).filter(String), srWords = [];
  const words = all.filter(function (w) { const m = w.match(/^(?:#|sr:?)(\d+)$/); if (m) { srWords.push(Number(m[1])); return false; } return true; });
  const profile = poolFiltering_(f), hits = [];
  if (f.archived !== 'only') {
    idx.forEach(function (e) {
      const o = e.o;
      if (f.line && o.Line_ID !== f.line) return;
      if (profile && !poolMatchCore_(o, e.x, function () { return e.l; }, f, live)) return;
      if (f.hr && o.HR_Result !== f.hr) return;
      if (f.src && o.Sourced_By !== f.src) return;
      if (f.dup && !o.Possible_Duplicate_Of) return;
      if (f.cv && !o.CV_File_URL) return;
      if (srWords.length && !srWords.every(function (n) { return srNumbers_(o.Sr_No).indexOf(n) >= 0; })) return;
      if (words.length && !candWordsMatch_(words, e.h, e.d)) return;
      hits.push({ id: e.id, make: function () { const co = {}; CAND_SEARCH_FIELDS_.forEach(function (k) { co[k] = o[k]; }); co._exp = e.x; co._inPipeline = live[o.Candidate_ID] ? 'Yes' : ''; return co; } });
    });
  }
  if (f.archived === 'include' || f.archived === 'only') {
    arch.forEach(function (a) {
      if (f.line || f.dup || profile) return;
      if (f.hr && a.hr !== f.hr) return;
      if (f.src && a.src !== f.src) return;
      if (f.cv && !a.cv) return;
      if (srWords.length && !srWords.every(function (n) { return srNumbers_(a.sr).indexOf(n) >= 0; })) return;
      if (words.length && !match_(words, [a.name, a.mobile, a.email, a.position, a.id, a.designation, a.dept].join(' '))) return;
      hits.push({ id: a.id, make: function () { return { Candidate_ID: a.id, Name: a.name, Position: a.position, Dept: a.dept, Mobile: a.mobile, Email: a.email, Relevant_Experience: a.exp,
        Current_Designation: a.designation, HR_Result: a.hr, Sourced_By: a.src, CV_File_URL: a.cv, Last_Activity: a.last, Archived_On: a.on, Sr_No: a.sr, _archived: 'Yes' }; } });
    });
  }
  return hits;
}
function match_(words, hay) { hay = hay.toLowerCase(); return candWordsMatch_(words, hay, hay.replace(/\D/g, '')); }
/**
 * Server-side candidate search, one page at a time. f = { q, hr, src, dup, cv, line, archived: 'no'|'include'|'only', page, size }.
 * Every word typed must match somewhere (name, mobile, email, position, ID, designation, education, department).
 */
function apiSearchCandidates(f) { return timed_('apiSearchCandidates', apiSearchCandidatesRun_, arguments); }
function apiSearchCandidatesRun_(f) {
  currentUser_(); ensureSchema_(); srSchema_();
  f = f || {};
  const size = Math.min(Math.max(Number(f.size) || 50, 1), 200), page = Math.max(0, Number(f.page) || 0);
  const idx = f.archived === 'only' ? [] : candIndex_(), arch = (f.archived === 'include' || f.archived === 'only') ? archiveIndex_() : [];
  const hits = candSearchHits_(f, idx, arch, liveMap_());
  hits.sort(function (a, b) { return String(b.id).localeCompare(String(a.id)); });
  return { total: hits.length, page: page, size: size, rows: hits.slice(page * size, (page + 1) * size).map(function (h) { return h.make(); }) };
}
