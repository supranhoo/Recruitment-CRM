/** Data-access layer: every read/write to the database sheet goes through here. */
let _tables = {};
let _ss = null;

function ss_() {
  if (!_ss) _ss = SpreadsheetApp.openById(DB_SPREADSHEET_ID);
  return _ss;
}

/** A short tag of the database file in use, so a cached copy made from the test copy of the database is never served for the real one. */
function dbTag_() { return String(_ss ? _ss.getId() : DB_SPREADSHEET_ID).slice(-8); }   // no need to open the file just to name a cache key

function sheet_(name) {
  const sh = ss_().getSheetByName(name);
  if (!sh) throw new Error('The database has no sheet named "' + name + '". Check the DB file.');
  return sh;
}

/** Small, rarely-changed tables are kept in the script cache for 10 minutes (dropped on every app write). */
const CACHED_TABLES_ = ['Voice_DND', 'Position_Recruiters', 'Settings', 'M_Grades', 'M_Designations', 'M_Reporting_Levels', 'M_Exemption_Reasons', 'TAT_Exemptions', 'TAT_Rules', 'CTC_Rules', 'M_Recruiters', 'M_Lists', 'M_Departments', 'Org_Divisions', 'Org_Departments', 'Org_Dept_Map', 'KPI_Targets', 'M_Panel_Members', 'Users', 'BGV_Rules'];
const TABLE_CACHE_SECONDS_ = 600;
function tableCacheKey_(name) { return 'tbl3_' + dbTag_() + '_' + name; }   // tagged by database file: the test copy's tables never reach the real app
function dropTableCache_(name) {
  try { CacheService.getScriptCache().removeAll(name ? [tableCacheKey_(name)] : CACHED_TABLES_.map(tableCacheKey_)); } catch (e) { }
}
function tableFromCache_(name) {
  let raw = null;
  try { raw = CacheService.getScriptCache().get(tableCacheKey_(name)); } catch (e) { return null; }
  if (!raw) return null;
  const c = JSON.parse(raw);
  const rows = c.rows.map(function (r) {
    Object.keys(r).forEach(function (k) { const v = r[k]; if (v && typeof v === 'object' && v.$d !== undefined) r[k] = new Date(v.$d); });
    return r;
  });
  const t = { headers: c.headers, rows: rows };
  Object.defineProperty(t, 'sheet', { get: function () { return sheet_(name); } });
  return t;
}
function tableToCache_(name, headers, rows) {
  try {
    const plain = rows.map(function (r) {
      const o = {};
      Object.keys(r).forEach(function (k) { const v = r[k]; o[k] = v instanceof Date ? { $d: v.getTime() } : v; });
      return o;
    });
    const s = JSON.stringify({ headers: headers, rows: plain });
    if (s.length < 95000) CacheService.getScriptCache().put(tableCacheKey_(name), s, TABLE_CACHE_SECONDS_);
  } catch (e) { }
}

function rowsFromValues_(headers, values, firstRow) {
  const rows = [];
  values.forEach(function (r, i) {
    if (!r.some(function (v) { return v !== '' && v !== null; })) return;
    const o = { _row: i + firstRow };
    headers.forEach(function (h, j) { o[h] = r[j]; });
    rows.push(o);
  });
  return rows;
}

/** Reads a whole table in one call. Rows are objects keyed by header; _row is the sheet row number. */
/**
 * JD library text guard. Google Sheets re-reads written strings the way it reads typing: "1-3" or "8-15" become dates,
 * "10%" a number, "- item" an error. Strings that Sheets could reinterpret are written with a leading apostrophe
 * (stored as plain text, read back without it). Real numbers and dates are not strings and are left alone.
 */
function jdmSafeText_(v) {
  if (typeof v !== 'string' || !v || v.charAt(0) === "'") return v;
  return /^[-(.$\u20B9\d]|^(true|false)$|^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s.,\/-]*\d/i.test(v) ? "'" + v : v;
}
function jdmRow_(name, row) { return /^(JDM_|Org_|Position_Docs$|Screenings$|Day_Status$)/.test(name) ? row.map(jdmSafeText_) : row; }
/** Repairs JD library cells that Sheets had already turned into dates (e.g. "1-3" stored as 3 Jan): read back as the original "M-D" text. */
function jdmUndate_(name, headers, rows) {
  if (!/^(JDM_|Org_|Position_Docs$|Screenings$|Day_Status$)/.test(name)) return;
  const cols = headers.filter(function (h) { return !/(_On|_At)$|^Date$/.test(h); });
  rows.forEach(function (o) {
    cols.forEach(function (h) {
      const v = o[h];
      if (!(v instanceof Date)) return;
      const p = ymd_(v).split('-');
      o[h] = Number(p[1]) + '-' + Number(p[2]);
    });
  });
}

/**
 * Candidate number columns (v209). Notice_Days, Expected_CTC and Current_CTC hold small numbers. When the cell format is Date, Sheets gives
 * them back as dates ("30" as 29 Jan 1900, "6" as 5 Jan 1900), the way Total_Exp_Years once did. The value is read back as the number it
 * was (a 1900 date is the day count; a date in a later year is a "6-8" style range Sheets turned into a date and is read as "6-8").
 * The row keeps a hidden list of the columns it repaired (_dated), which the data check and the repair read.
 */
const CAND_NUM_COLS_ = ['Notice_Days', 'Expected_CTC', 'Current_CTC'];
function candCellFix_(v) {
  if (!(v instanceof Date) || isNaN(v)) return v;
  const p = ymd_(v).split('-').map(Number);
  if (p[0] < 1910) return Math.round((Date.UTC(p[0], p[1] - 1, p[2]) - Date.UTC(1899, 11, 30)) / 86400000);
  return p[1] + '-' + p[2];
}
function candUndate_(name, headers, rows) {
  if (name !== 'Candidates') return;
  const cols = CAND_NUM_COLS_.filter(function (h) { return headers.indexOf(h) >= 0; });
  if (!cols.length) return;
  rows.forEach(function (o) {
    cols.forEach(function (h) {
      const v = o[h];
      if (!(v instanceof Date)) return;
      if (!o._dated) Object.defineProperty(o, '_dated', { value: [], enumerable: false });
      o._dated.push({ col: h, was: ymd_(v) });
      o[h] = candCellFix_(v);
    });
  });
}

function readTable_(name, fresh) {
  if (_tables[name] && !fresh) return _tables[name];
  const cacheable = CACHED_TABLES_.indexOf(name) >= 0;
  if (cacheable && !fresh) { const c = tableFromCache_(name); if (c) return (_tables[name] = c); }
  const t0 = Date.now(), sh = sheet_(name);
  const values = sh.getDataRange().getValues();
  const headers = values.shift().map(String);
  const rows = rowsFromValues_(headers, values, 2);
  jdmUndate_(name, headers, rows); candUndate_(name, headers, rows);
  if (cacheable) tableToCache_(name, headers, rows);
  perfNote_('read ' + name, t0, rows.length + ' rows');
  return (_tables[name] = { headers: headers, rows: rows, sheet: sh });
}
/**
 * Slow-step log: anything over PERF_LOG_MS_ is written to the execution log (Apps Script editor → Executions, or
 * Cloud Logging), so the slowest sheet reads and computations can be found from real use rather than guessed.
 */
const PERF_LOG_MS_ = 400;
var _perfSteps_ = null;   // v228: while a server call runs (timed_), its steps of 200 ms or more are kept, so the slow-call table can say what took the time
function perfNote_(what, t0, extra) {
  const ms = Date.now() - t0;
  if (_perfSteps_ && ms >= 200 && _perfSteps_.length < 40) _perfSteps_.push({ w: what, ms: ms, x: extra ? String(extra) : '' });
  if (ms >= PERF_LOG_MS_) console.log('[perf] ' + what + ' ' + ms + ' ms' + (extra ? ' (' + extra + ')' : ''));
}

/**
 * Reads only the tail of an append-only table, starting at the first row whose dateField is on or after `from`.
 * Every earlier row has an older (or empty) date, so callers that filter by date get exactly the same rows.
 * Used for the growing sheets (daily activity, change history, stage history, candidates) so they stay fast.
 */
const SMALL_SHEET_ROWS_ = 1000;
function readTableFrom_(name, dateField, from, fresh) {
  if (!from) return readTable_(name, fresh);
  if (_tables[name] && !fresh) return _tables[name];
  const key = name + '|' + dateField + '|' + from;
  if (_tables[key] && !fresh) return _tables[key];
  const sh = sheet_(name);
  const last = sh.getLastRow(), lc = sh.getLastColumn();
  if (last < SMALL_SHEET_ROWS_) return readTable_(name, fresh);
  const headers = sh.getRange(1, 1, 1, lc).getValues()[0].map(String);
  const ci = headers.indexOf(dateField);
  if (ci < 0) return readTable_(name, fresh);
  const col = sh.getRange(2, ci + 1, last - 1, 1).getValues();
  let first = -1;
  for (let i = 0; i < col.length; i++) { const v = col[i][0]; if (v && ymd_(v) >= from) { first = i; break; } }
  if (first < 0) return (_tables[key] = { headers: headers, rows: [], sheet: sh });
  const t0 = Date.now(), values = sh.getRange(first + 2, 1, last - 1 - first, lc).getValues();
  perfNote_('read ' + name + ' from ' + from, t0, values.length + ' rows');
  return (_tables[key] = { headers: headers, rows: rowsFromValues_(headers, values, first + 2), sheet: sh });
}

/**
 * Fast date formatting. Utilities.formatDate costs ~0.8 ms per call, which made list pages take 5-15 s.
 * India has no daylight saving, so IST is a fixed +5:30 offset and plain arithmetic gives identical results.
 * Any other time zone, or an unexpected pattern character, falls back to Utilities.formatDate.
 */
const IST_OFFSET_MS = 19800000;
const MONTHS_SHORT_ = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG_ = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS_LONG_ = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function fmt_(date, tz, pattern) {
  if (tz !== 'Asia/Kolkata' || !(date instanceof Date) || isNaN(date) || /[^yMdHmE\s,:.-]/.test(pattern)) return Utilities.formatDate(date, tz, pattern);
  const x = new Date(date.getTime() + IST_OFFSET_MS);
  const p2 = function (n) { return n < 10 ? '0' + n : String(n); };
  const Y = x.getUTCFullYear(), M = x.getUTCMonth(), D = x.getUTCDate();
  return pattern.replace(/yyyy|MMMM|MMM|MM|dd|d|HH|mm|EEEE/g, function (t) {
    switch (t) {
      case 'yyyy': return String(Y);
      case 'MMMM': return MONTHS_LONG_[M];
      case 'MMM': return MONTHS_SHORT_[M];
      case 'MM': return p2(M + 1);
      case 'dd': return p2(D);
      case 'd': return String(D);
      case 'HH': return p2(x.getUTCHours());
      case 'mm': return p2(x.getUTCMinutes());
      default: return DAYS_LONG_[x.getUTCDay()];
    }
  });
}

/** yyyy-MM-dd in IST. */
function ymd_(v) {
  if (!v) return '';
  if (v instanceof Date) {
    if (isNaN(v)) return '';
    return TZ === 'Asia/Kolkata' ? new Date(v.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10) : Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  }
  return String(v).slice(0, 10);
}

/**
 * Years of experience as a number from whatever a sheet cell holds (v170). A date-formatted cell (the number 5 shown as 4 Jan 1900)
 * is read back as a Date, and Number(Date) is its epoch milliseconds (-2208748870000); both are turned back into the spreadsheet day
 * number. A number or numeric text of 1,000,000 or more is such a millisecond value. "6 years", "6.5 yrs" and "6" give the number;
 * blank, text without a number, a negative value or more than 70 years give null. Every reader of Total_Exp_Years uses this.
 */
function expNumber_(v) {
  if (v == null || v === '') return null;
  const day0 = Date.UTC(1899, 11, 30);
  let n;
  if (v instanceof Date) {
    if (isNaN(v)) return null;
    n = Math.round((Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()) - day0) / 86400000);
  } else {
    const m = String(v).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    if (!m) return null;
    n = Number(m[0]);
    if (Math.abs(n) >= 1e6) n = Math.round((n - day0) / 86400000);
  }
  return isNaN(n) || n < 0 || n > 70 ? null : n;
}

/** Converts Dates to yyyy-MM-dd strings so objects can cross google.script.run. */
function toClient_(o) {
  const out = {};
  Object.keys(o).forEach(function (k) {
    const v = o[k];
    if (v instanceof Date) out[k] = ymd_(v);
    else out[k] = v === null ? '' : v;
  });
  return out;
}

function parseYmd_(s) {
  if (!s) return '';
  if (s instanceof Date) return s;
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) throw new Error('Invalid date "' + s + '". Use the date picker.');
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) throw new Error('Invalid date "' + s + '". That day does not exist in the calendar.');
  return d;
}

/** Blocks formula injection: text starting with = + @ is stored as plain text. */
function clean_(v) {
  if (typeof v !== 'string') return v;
  v = v.trim();
  return FORMULA_START_.test(v) ? "'" + v : v;
}
/** Text a spreadsheet would run as a formula: starts with = + @, a minus before a letter, bracket or $, or a tab / carriage return. */
const FORMULA_START_ = /^(?:[=+@\t\r]|-(?=[A-Za-z(@$]))/;
/** Last line of defence for every write: any string that would be read as a formula is stored as plain text. */
function plainCell_(v) { return typeof v === 'string' && FORMULA_START_.test(v) ? "'" + v : v; }

/**
 * Next ID for a table. IDs are never reused: besides the rows now in the sheet, the highest number ever
 * issued is remembered (script property IDMAX_<table>), so deleting a row cannot free its number for a new
 * record. The first time, that memory is seeded from the change history, which keeps every ID ever created.
 */
function nextId_(def, rows) {
  let max = 0;
  rows.forEach(function (r) {
    const m = String(r[def.id] || '').match(/(\d+)$/);
    if (m) max = Math.max(max, Number(m[1]));
  });
  const props = PropertiesService.getScriptProperties(), key = 'IDMAX_' + def.name;
  let issued = Number(props.getProperty(key) || 0);
  if (!issued) issued = historyMaxId_(def);
  const n = Math.max(max, issued) + 1;
  props.setProperty(key, String(n));
  return def.prefix + String(n).padStart(def.width, '0');
}
function historyMaxId_(def) {
  if (!def.prefix) return 0;
  const re = new RegExp('^' + def.prefix.replace(/[-]/g, '\\-') + '(\\d+)$');
  let max = 0;
  try {
    readTable_('Audit_Log').rows.forEach(function (a) {
      if (String(a.Sheet) !== def.name) return;
      const m = String(a.Record_ID || '').match(re);
      if (m) max = Math.max(max, Number(m[1]));
    });
  } catch (e) { }
  return max;
}

/*
 * Version stamps. Every write to a table (through insert_, update_ or dropStale_) gives it a new stamp.
 * The page keeps its last copy of a list with the stamps it was built from; if they have not changed,
 * the server answers "same" instead of re-reading and re-sending the data (an ETag-style check).
 * A lost stamp simply gets a new value, which makes the page fetch fresh data: never stale, only slower.
 */
const VERSION_TTL_ = 21600;   // v165: 6 hours (was 1); a lost stamp only means one extra rebuild
function stampKey_(name) { return 'ver_' + name; }
function tableStamps_(names) {
  const c = CacheService.getScriptCache();
  const keys = names.map(stampKey_);
  let got = {};
  try { got = c.getAll(keys) || {}; } catch (e) { got = {}; }
  const missing = {};
  const out = names.map(function (n, i) {
    let v = got[keys[i]];
    if (!v) { v = Date.now().toString(36) + Math.random().toString(36).slice(2, 8); missing[keys[i]] = v; }
    return v;
  });
  if (Object.keys(missing).length) { try { c.putAll(missing, VERSION_TTL_); } catch (e) { } }
  return out;
}
function bumpStamp_(name) {
  try { CacheService.getScriptCache().put(stampKey_(name), Date.now().toString(36) + Math.random().toString(36).slice(2, 8), VERSION_TTL_); } catch (e) { }
}

/** Forgets in-memory and cached copies of a table after a write. */
function dropStale_(name) {
  bumpStamp_(name);
  if (name === T.MRF.name) _tables.__rlByLine = null;   // v258: the BGV lookup of reporting levels
  if (name === T.CAND.name) _tables.__cidx = null;   // derived views of a table are dropped with it
  if (name === T.APP.name) _tables.__live = null;
  if (name === 'Position_Recruiters' || name === 'Settings') _tables.__posrec = null;   // the split-credit view (v164)
  if (name === 'Position_Recruiters') _tables.__prmap = null;
  if (name === 'Settings') _tables.__settings = null;
  Object.keys(_tables).forEach(function (k) { if (k === name || k.indexOf(name + '|') === 0) _tables[k] = null; });
  if (CACHED_TABLES_.indexOf(name) >= 0) dropTableCache_(name);
}

var _lockDepth_ = 0;
function withLock_(fn) {
  if (_lockDepth_ > 0) return fn();   // already inside the lock in this run: do not take it twice
  const lock = LockService.getScriptLock(), t0 = Date.now();
  if (!lock.tryLock(20000)) {
    try { const k = 'LOCK_TIMEOUTS_' + ymd_(new Date()), p = PropertiesService.getScriptProperties(); p.setProperty(k, String(Number(p.getProperty(k) || 0) + 1)); } catch (e) { }
    perfLog_('lock', { timeout: true, waitMs: Date.now() - t0 });
    throw new Error('Someone else is saving right now. Try again in a few seconds.');
  }
  const t1 = Date.now();
  _lockDepth_++;
  try { return fn(); } finally {
    _lockDepth_--; lock.releaseLock();
    const wait = t1 - t0, hold = Date.now() - t1;   // v165: long waits and long holds are logged so the slow saves can be found
    if (wait >= 1000 || hold >= 1000) perfLog_('lock', { waitMs: wait, holdMs: hold });
  }
}

/** Normalises client input: only editable fields, dates parsed, text cleaned. */
function prepare_(def, data) {
  const out = {};
  def.editable.forEach(function (k) {
    if (!(k in data)) return;
    let v = data[k];
    if (def.dates.indexOf(k) >= 0) v = v ? parseYmd_(v) : '';
    else if (typeof v === 'string') v = clean_(v);
    out[k] = v;
  });
  return out;
}

/**
 * What insert_ needs from a table: its sheet, its headers and the rows the next id is worked out from. A big sheet is not read in
 * full for that (v188): only the id column, as pseudo rows. A small sheet is read whole, as before.
 */
function insertBase_(def) {
  const sh = sheet_(def.name), last = sh.getLastRow();
  if (last <= SMALL_SHEET_ROWS_) { const t = readTable_(def.name, true); return { sheet: t.sheet, headers: t.headers, rows: t.rows }; }
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String), ci = headers.lastIndexOf(def.id);
  const rows = ci < 0 ? [] : sh.getRange(2, ci + 1, last - 1, 1).getValues().map(function (v) { const o = {}; o[def.id] = v[0]; return o; });
  return { sheet: sh, headers: headers, rows: rows };
}
/**
 * The first row whose id column equals `id`, as the row object readTable_ would give (same _row, same JD-library repair), plus the
 * sheet and headers. A big sheet is not read in full for it (v188): the id column finds the row, then only that row is read.
 * rec is null when no row matches.
 */
function findRow_(def, id) {
  const sh = sheet_(def.name), last = sh.getLastRow();
  if (last <= SMALL_SHEET_ROWS_) {
    const t = readTable_(def.name, true);
    return { sheet: t.sheet, headers: t.headers, rec: t.rows.filter(function (r) { return String(r[def.id]) === String(id); })[0] || null };
  }
  const lc = sh.getLastColumn(), headers = sh.getRange(1, 1, 1, lc).getValues()[0].map(String), ci = headers.lastIndexOf(def.id), want = String(id);
  if (ci >= 0) {
    const col = sh.getRange(2, ci + 1, last - 1, 1).getValues();
    for (let i = 0; i < col.length; i++) {
      if (String(col[i][0]) !== want) continue;
      const rows = rowsFromValues_(headers, sh.getRange(i + 2, 1, 1, lc).getValues(), i + 2);
      jdmUndate_(def.name, headers, rows); candUndate_(def.name, headers, rows);
      return { sheet: sh, headers: headers, rec: rows[0] || null };
    }
  }
  return { sheet: sh, headers: headers, rec: null };
}

function insert_(def, obj, user) {
  return withLock_(function () {
    if (def.name === T.CAND.name) srPrepare_(obj);   // v268: a new candidate gets the next S. No of the manual register
    const t = insertBase_(def);
    const now = new Date();
    obj[def.id] = nextId_(def, t.rows);
    if (t.headers.indexOf('Created_By') >= 0) { obj.Created_By = user.email; obj.Created_At = now; }
    if (t.headers.indexOf('Updated_By') >= 0) { obj.Updated_By = user.email; obj.Updated_At = now; }
    const row = jdmRow_(def.name, t.headers.map(function (h) { return obj[h] === undefined ? '' : plainCell_(obj[h]); }));
    t.sheet.getRange(t.sheet.getLastRow() + 1, 1, 1, row.length).setValues([row]);
    audit_(user, def.name, obj[def.id], 'Create', '', '', '');
    markDashDirty_(def.name);
    dropStale_(def.name);
    if (typeof daySnapTouch_ === 'function') daySnapTouch_(def.name, null, obj);
    return obj;
  });
}

function update_(def, id, patch, user, guard) {
  return withLock_(function () {
    const t = findRow_(def, id), rec = t.rec;
    if (!rec) throw new Error(def.id + ' ' + id + ' was not found. It may have been deleted.');
    if (guard) guard(rec);
    const changes = [];
    Object.keys(patch).forEach(function (k) {
      const before = rec[k] instanceof Date ? ymd_(rec[k]) : String(rec[k] == null ? '' : rec[k]);
      const after = patch[k] instanceof Date ? ymd_(patch[k]) : String(patch[k] == null ? '' : patch[k]);
      if (before !== after) { changes.push([k, before, after]); rec[k] = patch[k]; }
    });
    if (!changes.length) return rec;
    if (t.headers.indexOf('Updated_By') >= 0) { rec.Updated_By = user.email; rec.Updated_At = new Date(); }
    const row = jdmRow_(def.name, t.headers.map(function (h) { return rec[h] === undefined ? '' : plainCell_(rec[h]); }));
    t.sheet.getRange(rec._row, 1, 1, row.length).setValues([row]);
    auditMany_(user, def.name, id, 'Update', changes);
    if (typeof daySnapTouch_ === 'function') daySnapTouch_(def.name, changes, null, rec);
    markDashDirty_(def.name);
    dropStale_(def.name);
    return rec;
  });
}

function audit_(user, sheetName, id, action, field, oldV, newV) {
  const sh = sheet_('Audit_Log');
  sh.getRange(sh.getLastRow() + 1, 1, 1, 8)
    .setValues([[new Date(), user.email, sheetName, id, action, field, clean_(oldV), clean_(newV)]]);
}

/** Writes one audit row per changed field in a single call (audit_ once per field cost one sheet write each). */
function auditMany_(user, sheetName, id, action, changes) {
  if (!changes.length) return;
  const sh = sheet_('Audit_Log'), now = new Date();
  const rows = changes.map(function (c) { return [now, user.email, sheetName, id, action, c[0], clean_(c[1]), clean_(c[2])]; });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, 8).setValues(rows);
}

function settings_() {
  if (_tables.__settings) return Object.assign({}, _tables.__settings);   // v165: built once per run (a copy, so a caller cannot change it)
  const map = {};
  readTable_('Settings').rows.forEach(function (r) { map[r.Key] = r.Value; });
  _tables.__settings = map;
  return Object.assign({}, map);
}
