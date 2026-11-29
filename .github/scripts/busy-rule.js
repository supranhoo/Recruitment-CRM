// CI rule (v250, ADR-090): every server call goes through api(), which already locks the clicked control. A handler that calls
// google.script.run directly would bypass the busy state and the duplicate guard, so it is not allowed outside the one wrapper.
const fs = require('fs');
const h = fs.readFileSync('App.html', 'utf8');
const lines = h.split('\n'), bad = [];
lines.forEach((l, i) => { if (/google\.script\.run/.test(l) && !/apiCallRaw|\/\/ busy-ok/.test(l)) bad.push(i + 1); });
const inRaw = (h.match(/function apiCallRaw[\s\S]*?\n\}/) || [''])[0];
const real = bad.filter(n => !inRaw.includes(lines[n - 1]));
if (real.length) { console.error('google.script.run used outside apiCallRaw at App.html line(s): ' + real.join(', ')); process.exit(1); }
console.log('Busy rule ok: all server calls go through api().');
