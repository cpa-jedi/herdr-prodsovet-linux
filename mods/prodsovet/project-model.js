// SPDX-License-Identifier: Apache-2.0
// Stable checkout identities, independent of terminal cwd, names and agent status.
import { isWindowsPath, native, samePath, within } from "./filesystem.js";
// Keep display paths intact; only identity keys fold Windows case/separators.
export const pathKey = (on, path) => JSON.stringify([on ?? null, isWindowsPath(path) ? native(path).toLowerCase() : path]);
export const leaf = path => path?.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || "/";
// A tab opened below its checkout root keeps that folder; any other stands for the checkout.
export const inSubfolder = (cwd, root) => Boolean(cwd && root && within(cwd, root) && !samePath(cwd, root));
export const tabFolder = (cwd, root) => inSubfolder(cwd, root) ? cwd : root || cwd;
// Git prints Windows folders as C:/x/y; Herdr reports them as C:\x\y. Use one form.
const gitPath = path => native(path);

export function checkoutBranch(space, root, spacePanes) {
  // A shell can cd away from the stable project root. Prefer a pane still
  // in this checkout; the space branch describes its first terminal.
  const first = spacePanes.find(p => p.terminal && p.cwd);
  return spacePanes.find(p => p.branch && p.cwd && root && within(p.cwd, root))?.branch
    || ((!first || (root && within(first.cwd, root))) ? space.branch : null) || null;
}

export async function inspectCheckout(exec, cwd, on, previous) {
  const git = args => exec("git", args, { cwd, on, timeout: 8000 });
  try {
    const [top, common] = await Promise.all([
      git(["rev-parse", "--path-format=absolute", "--show-toplevel"]),
      git(["rev-parse", "--path-format=absolute", "--git-common-dir"]),
    ]);
    if (top.code || common.code) {
      if (/not a git repository|не найден git репозиторий|не является репозиторием git/i.test(top.stderr || common.stderr)) return { cwd, on, kind: "folder" };
      if (!common.code) {
        const bare = await git(["rev-parse", "--is-bare-repository"]);
        if (!bare.code && bare.stdout.trim() === "true") {
          const repo = gitPath(common.stdout.trimEnd());
          const sep = isWindowsPath(repo) ? "\\" : "/";
          const main = (isWindowsPath(repo) ? repo.toLowerCase() : repo).endsWith(`${sep}.git`) ? (repo.slice(0, -5) || "/") : repo;
          return { cwd, on, root: repo, repo, main, kind: "git", bare: true, linked: false };
        }
      }
      return { ...previous, cwd, on, unavailable: true };
    }
    const root = gitPath(top.stdout.trimEnd()), repo = gitPath(common.stdout.trimEnd());
    const sep = isWindowsPath(root) ? "\\" : "/";
    const main = (isWindowsPath(repo) ? repo.toLowerCase() : repo).endsWith(`${sep}.git`) ? (repo.slice(0, -5) || "/") : repo;
    const own = root.endsWith(sep) ? `${root}.git` : `${root}${sep}.git`;
    return { cwd, on, root, repo, main, kind: "git", linked: !samePath(repo, own) };
  } catch {
    return { ...previous, cwd, on, unavailable: true };
  }
}

export function projectGroups(entries) {
  const projects = new Map();
  for (const e of entries) {
    const m = e.meta ?? {}, machine = e.space.machine ?? null;
    const key = pathKey(machine, m.repo || e.cwd);
    let group = projects.get(key);
    if (!group) {
      group = { key, machine, name: m.repo ? leaf(m.main) : e.label, main: m.main, checkouts: [] };
      projects.set(key, group);
    }
    const root = m.root || e.cwd;
    let checkout = group.checkouts.find(c => samePath(c.root, root));
    if (!checkout) {
      checkout = { key: pathKey(machine, root), root, meta: m, branch: null, spaces: [], subfolders: new Map(), members: [] };
      group.checkouts.push(checkout);
    }
    checkout.branch ||= e.branch ?? null;
    checkout.spaces.push(e.space);
    if (inSubfolder(e.cwd, m.root)) checkout.subfolders.set(e.space.id, e.label);
    checkout.members.push(...e.members);
  }
  for (const p of projects.values()) {
    p.checkouts.sort((a, b) => Number(Boolean(a.meta.linked)) - Number(Boolean(b.meta.linked)));
    const main = p.checkouts.find(c => c.meta.repo && !c.meta.linked);
    const custom = main?.spaces.find(s => !main.subfolders.has(s.id) && s.named && typeof s.name === "string" && s.name.trim())?.name;
    if (custom) p.name = custom;
    for (const c of p.checkouts) c.members.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }
  return [...projects.values()];
}
