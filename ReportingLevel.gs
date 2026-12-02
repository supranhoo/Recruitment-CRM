/**
 * Reporting level of a position (v257).
 *
 * Each MRF position carries a Reporting Level (L1, L2, W, Others to start with) chosen on the position form. The list of levels is kept in the
 * small sheet M_Reporting_Levels (Level, Active, Sort ...) and is changed by the Head of HR or the admin under Admin, Reporting levels: a level can
 * be renamed, added, reordered or switched off. Nothing is deleted. A rename rewrites the value on every position that carries it in one locked
 * step, so reports always show the current names.
 *
 * Not to be confused with Grade (a pay level such as M4), the grade band filter (M, W, T by the first letter of the grade) or the KPI target
 * "Levels" (All, M, W, T). Reporting level is a separate, manually chosen value.
 *
 * Creating the column and the sheet: SCHEMA_VERSION is NOT raised (a raise re-runs every upgrade step for every user, v245). rlSchema_ is a lazy,
 * guarded step run by the calls that write the field. A position row without the column simply reads as blank.
 */
const RL_SHEET_ = 'M_Reporting_Levels', RL_COLS_ = ['Level', 'Active', 'Sort', 'Updated_By', 'Updated_At'], RL_DEFAULT_ = ['L1', 'L2', 'W', 'Others'], RL_MAX_LEN_ = 40;

function rlKey_(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toUpperCase(); }
function rlName_(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }

/** Adds the Reporting_Level column to MRF and creates and seeds the list sheet. Run once per release per six hours; safe to run again. */
function rlSchema_() {
  schemaOnce_('reportingLevel', function () {
    withLock_(function () {
      const fresh = !ss_().getSheetByName(RL_SHEET_);
      addSheet_(RL_SHEET_, RL_COLS_);
      if (fresh || readTable_(RL_SHEET_, true).rows.length === 0) {
        const rows = RL_DEFAULT_.map(function (n, i) { return [n, 'Yes', i + 1, '', '']; });
        sheet_(RL_SHEET_).getRange(2, 1, rows.length, RL_COLS_.length).setValues(rows);
      }
      addColumns_(T.MRF.name, ['Reporting_Level']);
      dropStale_(RL_SHEET_); dropStale_(T.MRF.name);
    });
  });
}
/** The levels in order: [{level, active, sort}]. Before the sheet exists the starting four are answered, so a read never needs the sheet. */
function rlList_() {
  if (!ss_().getSheetByName(RL_SHEET_)) return RL_DEFAULT_.map(function (n, i) { return { level: n, active: true, sort: i + 1 }; });
  return readTable_(RL_SHEET_).rows.filter(function (r) { return rlName_(r.Level); }).map(function (r, i) {
    return { level: rlName_(r.Level), active: String(r.Active || 'Yes') !== 'No', sort: Number(r.Sort) || i + 1 };
  }).sort(function (a, b) { return a.sort - b.sort; });
}
/** For the forms: the active level names. */
function rlActive_() { return rlList_().filter(function (l) { return l.active; }).map(function (l) { return l.level; }); }

/**
 * Checks and tidies the level on a position save (model: checkDesignation_). A new position must have one; an existing position that is still
 * blank may stay blank until someone sets it, but a level once set cannot be cleared; an unknown level is refused; a level that was switched off
 * is kept on the positions that already carry it.
 */
function rlCheck_(patch, old) {
  const had = old ? rlName_(old.Reporting_Level) : '';
  if (!('Reporting_Level' in patch)) { if (!old) throw new Error('Pick the reporting level for this position.'); return; }
  const v = rlName_(patch.Reporting_Level);
  if (!v) {
    if (had) throw new Error('The reporting level of this position cannot be cleared. Pick another level.');
    if (!old) throw new Error('Pick the reporting level for this position.');
    patch.Reporting_Level = ''; return;
  }
  const hit = rlList_().filter(function (l) { return l.active && rlKey_(l.level) === rlKey_(v); })[0];
  if (hit) { patch.Reporting_Level = hit.level; return; }
  if (had && rlKey_(had) === rlKey_(v)) { patch.Reporting_Level = had; return; }
  throw new Error('"' + v + '" is not a reporting level. Pick one from the list, or ask the Head of HR to add it under Admin, Reporting levels.');
}
function rlManage_() {
  const u = currentUser_();
  if (!isHeadHr_(u)) throw new Error('Only the Head of HR or the admin can change the reporting levels.');
  return u;
}
/** Positions by level key, and how many positions have no level. Removed positions are ignored. */
function rlCounts_() {
  const by = {}; let blank = 0;
  readTable_(T.MRF.name).rows.forEach(function (l) {
    if (positionStatus_(l) === 'Removed') return;
    const k = rlKey_(l.Reporting_Level);
    if (!k) blank++; else by[k] = (by[k] || 0) + 1;
  });
  return { by: by, blank: blank };
}

/** The admin screen's data. */
function apiReportingLevels() {
  rlManage_(); ensureSchema_(); rlSchema_();
  const c = rlCounts_();
  return { levels: rlList_().map(function (l) { return { level: l.level, active: l.active, n: c.by[rlKey_(l.level)] || 0 }; }), blank: c.blank,
    other: Object.keys(c.by).filter(function (k) { return !rlList_().some(function (l) { return rlKey_(l.level) === k; }); }).length };
}

/**
 * Saves the list. list = [{level (the current name; '' for a new row), name (the name wanted), active}] in the order wanted.
 * A changed name is rewritten on every position that carries the old one, in the same locked step.
 */
function apiSaveReportingLevels(list) {
  const u = rlManage_(); ensureSchema_(); rlSchema_();
  list = Array.isArray(list) ? list : [];
  return withLock_(function () {
    const t = readTable_(RL_SHEET_, true), have = {};
    t.rows.forEach(function (r) { have[rlKey_(r.Level)] = r; });
    const final = [], seen = {}, renames = {}, now = new Date(), audit = [];
    list.forEach(function (x) {
      const cur = rlName_(x.level), name = rlName_(x.name != null ? x.name : x.level);
      if (!name) { if (cur) throw new Error('A level needs a name. To stop using "' + cur + '", switch it off instead.'); return; }
      if (name.length > RL_MAX_LEN_) throw new Error('Keep "' + name.slice(0, 20) + '..." under ' + RL_MAX_LEN_ + ' characters.');
      if (/[|\n\r\t]/.test(name) || /^[=+@'-]/.test(name)) throw new Error('A level name cannot contain | or start with = + - @ or an apostrophe.');
      if (seen[rlKey_(name)]) throw new Error('"' + name + '" is listed twice. Two levels cannot share a name.');
      seen[rlKey_(name)] = true;
      const row = cur ? have[rlKey_(cur)] : null;
      if (cur && !row) throw new Error('"' + cur + '" is no longer in the list. Reload and try again.');
      final.push({ level: name, was: row ? rlName_(row.Level) : '', active: x.active !== false });
      if (row && rlName_(row.Level) !== name) renames[rlKey_(row.Level)] = name;
    });
    Object.keys(have).forEach(function (k) { if (!final.some(function (f) { return rlKey_(f.was) === k; })) throw new Error('"' + rlName_(have[k].Level) + '" cannot be removed. Switch it off instead.'); });
    if (!final.some(function (f) { return f.active; })) throw new Error('At least one reporting level must stay active.');
    // a name taken by another level's rename target is fine only when that level is itself renamed away (a swap); otherwise the unique check above stands.
    let moved = 0;
    const m = readTable_(T.MRF.name, true), ci = m.headers.indexOf('Reporting_Level');
    if (Object.keys(renames).length && ci >= 0) {
      const cells = {};
      m.rows.forEach(function (l) { const to = renames[rlKey_(l.Reporting_Level)]; if (to && String(l.Reporting_Level) !== to) { cells[l._row] = to; audit.push([now, u.email, T.MRF.name, String(l.Line_ID), 'Update', 'Reporting_Level', clean_(l.Reporting_Level), to]); moved++; } });
      if (moved) renameWrite_(m.sheet, ci + 1, cells);
    }
    const rows = final.map(function (f, i) {
      const old = f.was ? have[rlKey_(f.was)] : null, wasActive = old ? String(old.Active || 'Yes') !== 'No' : null;
      const changed = !old || f.level !== f.was || f.active !== wasActive || Number(old.Sort) !== i + 1;
      if (!old) audit.push([now, u.email, RL_SHEET_, f.level, 'Create', 'Level', '', f.level]);
      else if (f.level !== f.was) audit.push([now, u.email, RL_SHEET_, f.was, 'Rename', 'Level', f.was, f.level]);
      if (old && f.active !== wasActive) audit.push([now, u.email, RL_SHEET_, f.level, 'Update', 'Active', wasActive ? 'Yes' : 'No', f.active ? 'Yes' : 'No']);
      return [f.level, f.active ? 'Yes' : 'No', i + 1, changed ? u.email : (old ? old.Updated_By : ''), changed ? now : (old ? old.Updated_At : '')];
    });
    const sh = t.sheet, last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, RL_COLS_.length).clearContent();
    sh.getRange(2, 1, rows.length, RL_COLS_.length).setValues(rows.map(function (r) { return r.map(jdmSafeText_); }));
    if (audit.length) { const a = sheet_('Audit_Log'); a.getRange(a.getLastRow() + 1, 1, audit.length, 8).setValues(audit); }
    dropStale_(RL_SHEET_);
    if (moved) { dropStale_(T.MRF.name); markDashDirty_(T.MRF.name); daySnapDropAll_(); }
    const out = apiReportingLevels(); out.renamed = moved; return out;
  });
}

/** Positions with no level, grouped by grade and department, for the bulk set. */
function apiReportingLevelBlank() {
  rlManage_(); ensureSchema_(); rlSchema_();
  const g = {};
  readTable_(T.MRF.name).rows.forEach(function (l) {
    if (positionStatus_(l) === 'Removed' || rlName_(l.Reporting_Level)) return;
    const gr = String(l.Grade || '').trim(), d = String(l.Dept || '').trim(), k = gr + '|' + d;
    (g[k] = g[k] || { grade: gr, dept: d, n: 0 }).n++;
  });
  return { groups: Object.keys(g).map(function (k) { return g[k]; }).sort(function (a, b) { return a.grade < b.grade ? -1 : a.grade > b.grade ? 1 : a.dept < b.dept ? -1 : 1; }) };
}
/** assignments = [{grade, dept ('' = any department), level}]. Only positions with no level are set; each position takes the first assignment that matches. */
function apiReportingLevelBulkSet(assignments) {
  const u = rlManage_(); ensureSchema_(); rlSchema_();
  const list = rlList_(), act = {}; list.forEach(function (l) { if (l.active) act[rlKey_(l.level)] = l.level; });
  const as = (Array.isArray(assignments) ? assignments : []).map(function (a) {
    const lv = act[rlKey_(a.level)]; if (!lv) throw new Error('"' + rlName_(a.level) + '" is not an active reporting level.');
    return { grade: String(a.grade || '').trim().toUpperCase(), dept: orgKey_(a.dept), level: lv };
  });
  return withLock_(function () {
    const m = readTable_(T.MRF.name, true), ci = m.headers.indexOf('Reporting_Level');
    if (ci < 0) throw new Error('The reporting level column is not on the sheet yet. Reload and try again.');
    const cells = {}, audit = [], now = new Date(); let n = 0;
    m.rows.forEach(function (l) {
      if (positionStatus_(l) === 'Removed' || rlName_(l.Reporting_Level)) return;
      const gr = String(l.Grade || '').trim().toUpperCase(), dk = orgKey_(l.Dept);
      const a = as.filter(function (x) { return x.grade === gr && (!x.dept || x.dept === dk); })[0];
      if (!a) return;
      cells[l._row] = a.level; n++;
      audit.push([now, u.email, T.MRF.name, String(l.Line_ID), 'Update', 'Reporting_Level', '', a.level]);
    });
    if (n) {
      renameWrite_(m.sheet, ci + 1, cells);
      const sh = sheet_('Audit_Log'); sh.getRange(sh.getLastRow() + 1, 1, audit.length, 8).setValues(audit);
      dropStale_(T.MRF.name); markDashDirty_(T.MRF.name); daySnapDropAll_();
    }
    return { set: n, left: apiReportingLevelBlank().groups.reduce(function (s, g) { return s + g.n; }, 0) };
  });
}
