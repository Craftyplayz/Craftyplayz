// Builds stats.svg (dashboard + isometric contribution skyline) from the GitHub GraphQL API.
// Usage: GH_TOKEN=... node generate.mjs   |   node generate.mjs --sample data.json (offline render)
import { readFileSync, writeFileSync } from 'node:fs';

const QUERY = `{viewer{login name createdAt avatarUrl(size:96) pullRequests{totalCount} issues{totalCount}
  repositories(first:100,ownerAffiliations:OWNER,orderBy:{field:PUSHED_AT,direction:DESC}){totalCount
    nodes{name isPrivate isFork description primaryLanguage{name} languages(first:10){edges{size node{name color}}}}}
  contributionsCollection{totalCommitContributions contributionCalendar{totalContributions weeks{contributionDays{date contributionCount}}}}}}`;

async function fetchData() {
  const token = process.env.GH_TOKEN;
  if (!token) throw new Error('GH_TOKEN is not set');
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST', headers: { Authorization: `bearer ${token}`, 'User-Agent': 'profile-stats' },
    body: JSON.stringify({ query: QUERY }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(JSON.stringify(json.errors ?? json));
  const v = json.data.viewer, repos = v.repositories.nodes, c = v.contributionsCollection;
  // shortcut: languages and repo lists use the 100 most recently pushed repos; paginate if older repos matter
  const sizes = {}, colors = {};
  for (const r of repos) for (const e of r.languages.edges) {
    sizes[e.node.name] = (sizes[e.node.name] ?? 0) + e.size; colors[e.node.name] = e.node.color ?? '#8b949e';
  }
  // GitHub strips external images from README SVGs, so the avatar is embedded as a data URI
  const img = await fetch(v.avatarUrl);
  if (!img.ok) throw new Error(`avatar fetch failed: ${img.status}`);
  const avatar = `data:${img.headers.get('content-type') ?? 'image/png'};base64,${Buffer.from(await img.arrayBuffer()).toString('base64')}`;
  const total = Object.values(sizes).reduce((a, b) => a + b, 0);
  return {
    login: v.login, avatar, name: v.name ?? v.login, since: v.createdAt.slice(0, 10),
    prs: v.pullRequests.totalCount, issues: v.issues.totalCount, repos: v.repositories.totalCount,
    commits: c.totalCommitContributions, contribs: c.contributionCalendar.totalContributions,
    langs: Object.entries(sizes).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, s]) => [k, colors[k], Math.round(s / total * 1000) / 10]),
    days: c.contributionCalendar.weeks.flatMap(w => w.contributionDays.map(d => [d.date, d.contributionCount])),
    // only public repos are named: the image is public
    featured: repos.filter(r => r.name !== v.login && !r.isPrivate && !r.isFork && r.description && r.primaryLanguage).map(r => [r.name, r.primaryLanguage.name, r.description]),
  };
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const SANS = "-apple-system,Segoe UI,Helvetica,Arial,sans-serif";
const T = (x, y, s, a = '') => `<text x="${x}" y="${y}" font-family="${SANS}" ${a}>${esc(s)}</text>`;
const lvl = c => c == 0 ? 0 : c < 4 ? 1 : c < 10 ? 2 : c < 25 ? 3 : 4;
const shade = (hex, f) => '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * f).toString(16).padStart(2, '0')).join('');
const fmtDate = s => new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const month = s => new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });

export function render(D) {
  const W = 800, H = 545, days = D.days, weeks = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  const active = days.filter(d => d[1]).length;
  const busiest = days.reduce((a, d) => d[1] > a[1] ? d : a, days[0]);
  let streak = 0, cur = 0; for (const d of days) { cur = d[1] ? cur + 1 : 0; streak = Math.max(streak, cur); }
  const sinceLabel = new Date(D.since + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

  let b = `<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="10" fill="#0d1117" stroke="#30363d"/>`;
  // header
  b += D.avatar
    ? `<clipPath id="avc"><circle cx="46" cy="44" r="24"/></clipPath><image href="${D.avatar}" x="22" y="20" width="48" height="48" clip-path="url(#avc)"/><circle cx="46" cy="44" r="24" fill="none" stroke="#30363d"/>`
    : `<circle cx="46" cy="44" r="24" fill="url(#av)"/>` + T(46, 52, D.name[0].toUpperCase(), `fill="#fff" font-size="22" font-weight="800" text-anchor="middle"`);
  b += T(82, 40, D.name, `fill="#e6edf3" font-size="20" font-weight="700"`) + T(82, 60, `@${D.login} · craftyplayz.com · on GitHub since ${sinceLabel}`, `fill="#8b949e" font-size="12"`);
  // KPI tiles
  const tw = (W - 40 - 4 * 12) / 5;
  [[D.contribs, 'contributions'], [D.commits, 'public commits'], [D.repos, 'repositories'], [D.prs, 'pull requests'], [`${streak} days`, 'best streak']].forEach((s, i) => {
    const x = 20 + i * (tw + 12);
    b += `<rect x="${x}" y="84" width="${tw}" height="66" rx="8" fill="#161b22" stroke="#30363d"/>` + T(x + 14, 116, s[0], `fill="#e6edf3" font-size="24" font-weight="700"`) + T(x + 14, 136, s[1], `fill="#8b949e" font-size="11"`);
  });
  // isometric skyline: week i runs right-down, weekday j runs left-down
  const a = 12, bb = 4, ox = 124, oy = 275, pal = ['#1c2430', '#0e4429', '#006d32', '#26a641', '#39d353'];
  b += T(20, 184, 'Contribution skyline', `fill="#e6edf3" font-size="13" font-weight="600"`) + T(20, 202, `${active} active days · best day ${busiest[1]} on ${fmtDate(busiest[0])}`, `fill="#8b949e" font-size="11"`);
  const cells = []; weeks.forEach((w, i) => w.forEach((d, j) => cells.push([i, j, d])));
  cells.sort((p, q) => (p[0] + p[1]) - (q[0] + q[1]) || p[0] - q[0]);
  // floor: a raised slab with grid lines, drawn before the bars so they stand on it
  const n = weeks.length, P = (i, j) => [ox + (i - j) * a, oy + (i + j) * bb], dz = 6;
  const [tp, rt, bt, lf] = [P(0, 0), P(n, 0), P(n, 7), P(0, 7)];
  b += `<polygon points="${lf} ${bt} ${bt[0]},${bt[1] + dz} ${lf[0]},${lf[1] + dz}" fill="#161b22"/><polygon points="${bt} ${rt} ${rt[0]},${rt[1] + dz} ${bt[0]},${bt[1] + dz}" fill="#10151c"/>`;
  b += `<polygon points="${tp} ${rt} ${bt} ${lf}" fill="#141a22" stroke="#30363d"/><g stroke="#283039" stroke-width=".8">`;
  for (let i = 1; i < n; i++) b += `<line x1="${P(i, 0)[0]}" y1="${P(i, 0)[1]}" x2="${P(i, 7)[0]}" y2="${P(i, 7)[1]}"/>`;
  for (let j = 1; j < 7; j++) b += `<line x1="${P(0, j)[0]}" y1="${P(0, j)[1]}" x2="${P(n, j)[0]}" y2="${P(n, j)[1]}"/>`;
  b += '</g>';
  for (const [i, j, d] of cells) {
    const x = ox + (i - j) * a, y = oy + (i + j) * bb, h = d[1] ? 3 + Math.sqrt(d[1]) * 7 : 0, c = pal[lvl(d[1])];
    if (h) b += `<polygon points="${x - a},${y + bb - h} ${x},${y + 2 * bb - h} ${x},${y + 2 * bb} ${x - a},${y + bb}" fill="${shade(c, .75)}"/><polygon points="${x},${y + 2 * bb - h} ${x + a},${y + bb - h} ${x + a},${y + bb} ${x},${y + 2 * bb}" fill="${shade(c, .55)}"/>`;
    if (h) b += `<polygon points="${x},${y - h} ${x + a},${y + bb - h} ${x},${y + 2 * bb - h} ${x - a},${y + bb - h}" fill="${c}"><title>${d[0]}: ${d[1]}</title></polygon>`;
  }
  // month labels along the front edge (Saturday row)
  let pm = '';
  weeks.forEach((w, i) => { const m = month(w[0][0]); if (m !== pm && i < weeks.length - 2) { pm = m; const x = ox + (i - 6) * a, y = oy + (i + 6) * bb + 2 * bb + 14; b += `<text x="${x}" y="${y}" font-family="${SANS}" fill="#6e7681" font-size="10" transform="rotate(18.4 ${x} ${y})">${m}</text>`; } });
  // languages (top-right, empty space above the skyline)
  const lx = 470, tot = D.langs.reduce((s, l) => s + l[2], 0);
  b += T(lx, 184, 'Languages', `fill="#e6edf3" font-size="13" font-weight="600"`);
  let cx = lx; for (const l of D.langs) { const lw = l[2] / tot * 310; b += `<rect x="${cx.toFixed(1)}" y="194" width="${lw.toFixed(1)}" height="8" fill="${l[1]}"/>`; cx += lw; }
  D.langs.forEach((l, i) => { const x = lx + (i % 2) * 160, y = 224 + Math.floor(i / 2) * 20; b += `<circle cx="${x + 5}" cy="${y - 4}" r="5" fill="${l[1]}"/>` + T(x + 16, y, `${l[0]} ${l[2]}%`, `fill="#c9d1d9" font-size="12"`); });
  // recently shipped (bottom-left, empty space below the skyline)
  b += T(20, 440, 'Recently shipped', `fill="#e6edf3" font-size="13" font-weight="600"`);
  D.featured.slice(0, 3).forEach((f, i) => { const y = 464 + i * 28; b += T(20, y, f[0], `fill="#58a6ff" font-size="13" font-weight="600"`) + T(20, y + 14, f[2].length > 50 ? f[2].slice(0, 48) + '…' : f[2], `fill="#8b949e" font-size="11"`); });

  const defs = `<linearGradient id="av" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#39d353"/><stop offset="1" stop-color="#1f6feb"/></linearGradient>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs}</defs>${b}</svg>`;
}

const i = process.argv.indexOf('--sample');
const data = i > 0 ? JSON.parse(readFileSync(process.argv[i + 1], 'utf8')) : await fetchData();
const out = render(data);
if (!out.startsWith('<svg') || !out.includes(String(data.contribs))) throw new Error('render produced no usable SVG');
writeFileSync('stats.svg', out);
console.log(`stats.svg written: ${data.contribs} contributions, ${data.days.length} days`);
