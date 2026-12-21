import { mkdirSync, writeFileSync } from "node:fs";

const username = process.env.GITHUB_USERNAME || "vidde7";
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.error("GITHUB_TOKEN is required");
  process.exit(1);
}

const query = `
query($login: String!) {
  user(login: $login) {
    pullRequests { totalCount }
    issues { totalCount }
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
      nodes {
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node { name color }
          }
        }
      }
    }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
          }
        }
      }
    }
  }
}
`;

const response = await fetch("https://api.github.com/graphql", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "User-Agent": "vidde7-profile-stats",
  },
  body: JSON.stringify({ query, variables: { login: username } }),
});

if (!response.ok) {
  console.error(`GitHub API error: ${response.status} ${await response.text()}`);
  process.exit(1);
}

const payload = await response.json();
if (payload.errors) {
  console.error(JSON.stringify(payload.errors, null, 2));
  process.exit(1);
}

const user = payload.data.user;
const cc = user.contributionsCollection;
const days = cc.contributionCalendar.weeks
  .flatMap((w) => w.contributionDays)
  .sort((a, b) => a.date.localeCompare(b.date));

// Compute current streak and longest streak
let longestStreak = 0;
let running = 0;
for (const d of days) {
  if (d.contributionCount > 0) {
    running++;
    if (running > longestStreak) longestStreak = running;
  } else {
    running = 0;
  }
}

let currentStreak = 0;
for (let i = days.length - 1; i >= 0; i--) {
  const count = days[i].contributionCount;
  if (count > 0) {
    currentStreak++;
  } else if (i === days.length - 1) {
    // Allow today to have 0 contributions so far without breaking yesterday's streak
    continue;
  } else {
    break;
  }
}

const totalStars = user.repositories.nodes.reduce((sum, r) => sum + r.stargazerCount, 0);
const totalContribs = cc.contributionCalendar.totalContributions;
const totalCommits = cc.totalCommitContributions;
const totalPRs = user.pullRequests.totalCount;

// Aggregate public non-fork repo languages
const langMap = new Map();
for (const repo of user.repositories.nodes) {
  for (const edge of repo.languages.edges) {
    const name = edge.node.name;
    const prev = langMap.get(name) ?? { size: 0, color: edge.node.color || "#8b949e" };
    prev.size += edge.size;
    langMap.set(name, prev);
  }
}

const totalBytes = [...langMap.values()].reduce((s, v) => s + v.size, 0);
const topLangs = [...langMap.entries()]
  .sort((a, b) => b[1].size - a[1].size)
  .slice(0, 6)
  .map(([name, info]) => ({
    name,
    color: info.color,
    pct: totalBytes > 0 ? (info.size / totalBytes) * 100 : 0,
  }));

const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const statsSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="165" viewBox="0 0 440 165" fill="none">
  <rect x="0.5" y="0.5" width="439" height="164" rx="6" fill="#0d1117" stroke="#21262d"/>
  <text x="22" y="34" fill="#f0f6fc" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif" font-size="15" font-weight="600">${esc(username)}'s GitHub Stats</text>

  <g font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif" font-size="13">
    <text x="22" y="64" fill="#8b949e">Total Contributions (1y)</text>
    <text x="200" y="64" fill="#f0f6fc" font-weight="600" text-anchor="end">${totalContribs}</text>

    <text x="22" y="90" fill="#8b949e">Commits (1y)</text>
    <text x="200" y="90" fill="#f0f6fc" font-weight="600" text-anchor="end">${totalCommits}</text>

    <text x="22" y="116" fill="#8b949e">Pull Requests</text>
    <text x="200" y="116" fill="#f0f6fc" font-weight="600" text-anchor="end">${totalPRs}</text>

    <text x="22" y="142" fill="#8b949e">Total Stars</text>
    <text x="200" y="142" fill="#f0f6fc" font-weight="600" text-anchor="end">${totalStars}</text>
  </g>

  <line x1="226" y1="48" x2="226" y2="146" stroke="#21262d"/>

  <g font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif" text-anchor="middle">
    <circle cx="333" cy="78" r="28" fill="none" stroke="#21262d" stroke-width="4"/>
    <circle cx="333" cy="78" r="28" fill="none" stroke="#58a6ff" stroke-width="4" stroke-dasharray="176" stroke-dashoffset="${currentStreak > 0 ? 0 : 176}"/>
    <text x="333" y="84" fill="#f0f6fc" font-size="20" font-weight="700">${currentStreak}</text>
    <text x="333" y="124" fill="#58a6ff" font-size="12" font-weight="600">Current Streak</text>
    <text x="333" y="142" fill="#8b949e" font-size="11">Longest: ${longestStreak} days</text>
  </g>
</svg>
`;

// Build language stacked bar + 2-column legend
const barX = 22;
const barY = 50;
const barW = 316;
const barH = 8;
let cursor = barX;
const barSegments = topLangs
  .map((l, idx) => {
    const w = idx === topLangs.length - 1 ? Math.max(0, barX + barW - cursor) : (l.pct / 100) * barW;
    const seg = `<rect x="${cursor.toFixed(2)}" y="${barY}" width="${w.toFixed(2)}" height="${barH}" fill="${esc(l.color)}"/>`;
    cursor += w;
    return seg;
  })
  .join("\n    ");

const legendItems = topLangs
  .map((l, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = col === 0 ? 22 : 188;
    const y = 84 + row * 24;
    return `    <circle cx="${x + 5}" cy="${y - 4}" r="4.5" fill="${esc(l.color)}"/>
    <text x="${x + 16}" y="${y}" fill="#c9d1d9">${esc(l.name)}</text>
    <text x="${x + 150}" y="${y}" fill="#8b949e" text-anchor="end">${l.pct.toFixed(1)}%</text>`;
  })
  .join("\n");

const langsSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="165" viewBox="0 0 360 165" fill="none">
  <defs>
    <clipPath id="bar-clip">
      <rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="4"/>
    </clipPath>
  </defs>
  <rect x="0.5" y="0.5" width="359" height="164" rx="6" fill="#0d1117" stroke="#21262d"/>
  <text x="22" y="34" fill="#f0f6fc" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif" font-size="15" font-weight="600">Most Used Languages</text>
  <g clip-path="url(#bar-clip)">
    ${barSegments}
  </g>
  <g font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif" font-size="12">
${legendItems}
  </g>
</svg>
`;

mkdirSync("assets", { recursive: true });
writeFileSync("assets/stats.svg", statsSvg, "utf8");
writeFileSync("assets/languages.svg", langsSvg, "utf8");
console.log(
  `Generated assets/stats.svg and assets/languages.svg (${totalContribs} contribs, ${totalCommits} commits, ${totalPRs} PRs, ${currentStreak}d streak)`,
);
