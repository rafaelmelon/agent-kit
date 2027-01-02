// kit digest: one Markdown page about every GitHub project in a workspace
// folder: open pull requests, failing CI on the default branch, stale handoffs,
// worktrees whose pull request is merged and repositories with no remote, with
// full URLs (SPEC.md R10.3). It reads GitHub through the `gh`
// CLI only (read-only commands); no model is involved.
import { scan } from "./doctor.mjs";
import { gh, mergedPr } from "./worktrees.mjs";

const FAILED = new Set(["failure", "timed_out", "startup_failure"]);
const DAY = 24 * 60 * 60 * 1000;

/** What one repository shows: its open PRs and the last run on its default branch. */
export function readRepo(repo) {
  const prs = gh(["pr", "list", "--repo", repo, "--state", "open", "--limit", "50", "--json", "number,title,url,createdAt,isDraft"]);
  const branch = gh(["repo", "view", repo, "--json", "defaultBranchRef"]).defaultBranchRef?.name;
  const runs = branch ? gh(["run", "list", "--repo", repo, "--branch", branch, "--limit", "1", "--json", "conclusion,url,displayTitle"]) : [];
  return { prs, branch, run: runs[0] ?? null };
}

/** Collects the digest's data for every project folder in `folder`. */
export function collect(folder, { staleDays = 14, now = Date.now(), read = readRepo, findMerged = mergedPr } = {}) {
  const rows = scan(folder, { staleDays, now });
  const repos = [...new Set(rows.map((r) => r.repo).filter(Boolean))].sort();
  const report = { prs: [], failing: [], unreadable: [], stale: [], merged: [], noRemote: [], repos: repos.length, staleDays };
  for (const repo of repos) {
    try {
      const { prs, branch, run } = read(repo);
      for (const pr of prs) report.prs.push({ repo, ...pr, days: Math.floor((now - Date.parse(pr.createdAt)) / DAY) });
      if (run && FAILED.has(run.conclusion)) report.failing.push({ repo, branch, ...run });
    } catch {
      report.unreadable.push(repo);
    }
  }
  for (const row of rows) {
    if (row.noRemote) report.noRemote.push(row.name);
    for (const worktree of report.unreadable.includes(row.repo) ? [] : row.worktrees) {
      try {
        const pr = findMerged(row.repo, worktree);
        if (pr) report.merged.push({ repo: row.repo, path: worktree.path, number: pr.number, url: pr.url });
      } catch {
        report.unreadable.push(row.repo);
        break;
      }
    }
    if (row.handoffAge !== null && row.handoffAge > staleDays) {
      report.stale.push({ name: row.name, days: row.handoffAge, url: row.repo ? `https://github.com/${row.repo}` : null });
    }
  }
  return report;
}

/** Text safe inside Markdown link text: a title cannot close the link or start another one. */
const text = (value) => String(value ?? "").replace(/\s+/g, " ").replace(/[\\[\]]/g, "\\$&");

const section = (title, lines) => [`## ${title}`, "", ...(lines.length ? lines : ["None."]), ""];

/** The digest as Markdown. */
export function formatDigest(report, date = new Date().toISOString().slice(0, 10)) {
  const prs = report.prs.map((p) => `- [${p.repo}#${p.number} ${text(p.title)}](${p.url}): ${p.days} days old${p.isDraft ? ", draft" : ""}`);
  const failing = report.failing.map((f) => `- [${f.repo}](${f.url}): the last run on \`${f.branch}\` ${f.conclusion === "failure" ? "failed" : f.conclusion} (${text(f.displayTitle)})`);
  const stale = report.stale.map((s) => `- ${s.url ? `[${text(s.name)}](${s.url})` : text(s.name)}: handoff ${s.days} days old`);
  const lines = [
    `# Portfolio digest, ${date}`,
    "",
    `${report.repos} GitHub repositories found. Handoffs older than ${report.staleDays} days count as stale.`,
    "",
    ...section("Open pull requests", prs),
    ...section("Failing CI on the default branch", failing),
    ...section("Stale handoffs", stale),
    ...section("Worktrees already merged", report.merged.map((w) => `- ${text(w.path)}: [${w.repo}#${w.number}](${w.url}) is merged`)),
    ...section("Repositories with no remote", report.noRemote.map((name) => `- ${text(name)}: git keeps it only on this computer`)),
  ];
  if (report.unreadable.length) {
    lines.push(...section("Not readable", report.unreadable.map((r) => `- [${r}](https://github.com/${r}): \`gh\` could not read it (no access, or offline)`)));
  }
  return lines.join("\n");
}
