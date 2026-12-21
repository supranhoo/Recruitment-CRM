/* Read-only lists for the new-layout test screens (Interviews, Joining). They only read; nothing is written. */

function apiV2Interviews() {
  currentUser_(); ensureSchema_();
  const today = ymd_(new Date()), from = addDays_(today, -14), to = addDays_(today, 45);
  const mrf = {}; readTable_(T.MRF.name).rows.forEach(function (l) { mrf[l.Line_ID] = l; });
  const rows = readTable_(T.INT.name).rows.filter(function (i) { const d = ymd_(i.Start); return d && d >= from && d <= to; });
  const names = candNamesSlim_(rows.map(function (i) { return i.Candidate_ID; }));
  return { today: today, rows: rows.sort(function (a, b) { return ms_(a.Start) - ms_(b.Start); }).map(function (i) {
    const l = mrf[i.Line_ID] || {};
    return { id: String(i.Interview_ID), app: String(i.App_ID), line: String(i.Line_ID), name: String((names[i.Candidate_ID] || {}).Name || i.Candidate_ID), position: String(l.Position || ''), mrf: String(l.MRF_No || ''),
      round: String(i.Round_Label || i.Round || ''), mode: String(i.Mode || ''), day: ymd_(i.Start), time: i.Start instanceof Date ? fmt_(i.Start, TZ, 'HH:mm') : '', panel: String(i.Panel || ''),
      recruiter: String(i.Recruiter || ''), status: String(i.Status || ''), result: String(i.Result || '') };
  }) };
}

function apiV2Joining() {
  currentUser_(); ensureSchema_();
  const today = ymd_(new Date()), since = addDays_(today, -45);
  const mrf = {}; readTable_(T.MRF.name).rows.forEach(function (l) { mrf[l.Line_ID] = l; });
  const apps = readTable_(T.APP.name).rows.filter(function (a) {
    if (String(a.Status) !== 'Active') return false;
    const st = String(a.Stage);
    if (st === 'Offer' || st === 'Prejoin') return true;
    return st === 'Joined' && ymd_(a.Actual_DOJ || a.Stage_Since) >= since;
  });
  const names = candNamesSlim_(apps.map(function (a) { return a.Candidate_ID; }));
  return { today: today, rows: apps.map(function (a) {
    const l = mrf[a.Line_ID] || {};
    return { app: String(a.App_ID), line: String(a.Line_ID), name: String((names[a.Candidate_ID] || {}).Name || a.Candidate_ID), position: String(l.Position || ''), mrf: String(l.MRF_No || ''), dept: String(l.Dept || ''),
      stage: String(a.Stage), offerDate: ymd_(a.Offer_Date || l.Offer_Date), edoj: ymd_(a.EDOJ || l.EDOJ), doj: ymd_(a.Actual_DOJ || l.Actual_DOJ), recruiter: String(l.Recruiter || ''), risk: String(a.Risk || '') };
  }).sort(function (x, y) { return (x.edoj || '9') < (y.edoj || '9') ? -1 : 1; }) };
}
