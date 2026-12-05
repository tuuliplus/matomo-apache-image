import { execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import preset from 'conventional-changelog-conventionalcommits';
import { CommitParser } from 'conventional-commits-parser';
import { stableVersion } from '../../image/resolve-version.mjs';

const baseline = '3be572917344f310aa50c36f0ff633e530b2e3c5';
const baselineVersion = '0.1.0';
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
    throw new Error('Image changes require a Conventional Commit message');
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
  for (const commit of relevantHistory.slice(0, releaseIndex).reverse()) {
    if (!imageChanged(`${commit}^`, commit)) continue;
    const type = changeType(git('show', '-s', '--format=%B', commit));
    if (type === 'breaking' || (type === 'minor' && bump !== 'breaking') || !bump) bump = type;
  }
  return bump ? nextVersion(version, bump) : version;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === 'check-pr') {
    if (!process.env.BASE_SHA || !process.env.HEAD_SHA) throw new Error('Both PR commits are required');
    if (imageChanged(process.env.BASE_SHA, process.env.HEAD_SHA)) {
      changeType(`${process.env.PR_TITLE ?? ''}\n\n${process.env.PR_BODY ?? ''}`);
    }
  } else if (process.argv[2] === 'version') {
    console.log(resolveImageVersion(process.env.HEAD_SHA || 'HEAD'));
  } else {
    throw new Error('Expected check-pr or version');
  }
}
