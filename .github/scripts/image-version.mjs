import { execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import preset from 'conventional-changelog-conventionalcommits';
import { CommitParser } from 'conventional-commits-parser';
import { stableVersion } from '../../image/resolve-version.mjs';

const baseline = '3be572917344f310aa50c36f0ff633e530b2e3c5';
const baselineVersion = '0.1.0';
// Version-affecting paths; keep in sync with .github/scripts/image-changes.sh.
const imagePaths = ['Dockerfile', '.dockerignore', 'LICENSE', 'image/'];
const parser = new CommitParser((await preset()).parser);

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function imageChanged(base, head) {
  const result = spawnSync('git', ['diff', '--quiet', base, head, '--', ...imagePaths]);
  if (result.error) throw result.error;
  if (result.status !== 0 && result.status !== 1) throw new Error('Could not compare image changes');
  return result.status === 1;
}

export function changeType(message) {
  const parsed = parser.parse(message);
  if (!message.split('\n')[0].trim() || !parsed.type || !parsed.subject?.trim()) {
    throw new Error('Expected a Conventional Commit message');
  }
  if (parsed.notes.length) return 'breaking';
  return parsed.type.toLowerCase() === 'feat' ? 'minor' : 'patch';
}

export function nextVersion(version, type) {
  let [major, minor, patch] = stableVersion(version);
  if (type === 'breaking' && major > 0n) {
    major++;
    minor = 0n;
    patch = 0n;
  } else if (type === 'breaking' || type === 'minor') {
    minor++;
    patch = 0n;
  } else if (type === 'patch') {
    patch++;
  } else {
    throw new Error(`Unknown release type: ${type}`);
  }
  return `${major}.${minor}.${patch}`;
}

export function resolveImageVersion(head) {
  const history = git('rev-list', '--first-parent', head).split('\n');
  const baselineIndex = history.indexOf(baseline);
  if (baselineIndex < 0) throw new Error('Image version baseline is not in first-parent history');
  const relevantHistory = history.slice(0, baselineIndex + 1);
  let version = baselineVersion;
  let releaseIndex = baselineIndex;
  for (const tag of git('tag', '--list', 'image-v*').split('\n').filter(Boolean)) {
    const match = /^image-v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(tag);
    if (!match) throw new Error(`Invalid image release tag: ${tag}`);
    const commit = git('rev-parse', `${tag}^{commit}`);
    const index = relevantHistory.indexOf(commit);
    if (index >= 0 && index < releaseIndex) {
      releaseIndex = index;
      version = match[1];
    } else if (index === releaseIndex && !(index === baselineIndex && match[1] === baselineVersion)) {
      throw new Error(`Multiple image release baselines at ${commit}`);
    }
  }
  let bump = null;
  const consider = (commit) => {
    // Only commits that change the image files decide the bump.
    if (!imageChanged(`${commit}^`, commit)) return;
    const type = changeType(git('show', '-s', '--format=%B', commit));
    if (type === 'breaking' || (type === 'minor' && bump !== 'breaking') || !bump) bump = type;
  };
  for (const commit of relevantHistory.slice(0, releaseIndex).reverse()) {
    const parents = git('rev-list', '--parents', '-n', '1', commit).split(/\s+/).slice(1);
    if (parents.length > 1) {
      // A merge commit records the change on main, but its "Merge pull request"
      // message is not Conventional; the branch commits it introduces are.
      for (const child of git('rev-list', '--no-merges', `${parents[0]}..${parents[1]}`).split('\n').filter(Boolean)) {
        consider(child);
      }
    } else {
      consider(commit);
    }
  }
  return bump ? nextVersion(version, bump) : version;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === 'version') {
    console.log(resolveImageVersion(process.env.HEAD_SHA || 'HEAD'));
  } else if (process.argv[2] === 'check-pr') {
    // Resolve the version the same way the release does, but against the merge
    // commit the run tested. This fails on non-conventional commits that would
    // stop version selection after merging.
    resolveImageVersion(process.env.MERGE_SHA);
    console.log('All merged commits use Conventional Commit messages.');
  } else {
    throw new Error('Expected version or check-pr');
  }
}
