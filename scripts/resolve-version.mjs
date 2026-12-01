import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const matomo5Baseline = '5.14.3';

export function stableVersion(value) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(value)) {
    throw new Error(`Invalid stable Matomo version: ${JSON.stringify(value)}`);
  }
  return value.split('.').map(BigInt);
}

function compareVersions(left, right) {
  for (let i = 0; i < left.length; i++) {
    if (left[i] > right[i]) return 1;
    if (left[i] < right[i]) return -1;
  }
  return 0;
}

export function selectRelease(release, minimum) {
  const baseline = stableVersion(minimum);
  if (!release || release.draft !== false || release.prerelease !== false) {
    throw new Error('Expected a published, stable Matomo release');
  }
  const version = stableVersion(release.tag_name);
  if (compareVersions(version, baseline) < 0) throw new Error('Upstream release is older than the supported baseline');
  return release.tag_name;
}

function selectFromReleases(releases, minimum, seriesOnly) {
  const baseline = stableVersion(minimum);
  let latest;
  for (const release of releases) {
    if (release.draft !== false || release.prerelease !== false) continue;
    if (typeof release.tag_name !== 'string') throw new Error('Expected a Matomo release tag');
    const major = release.tag_name.match(/^v?([0-9]+)\./)?.[1];
    if (major === undefined || BigInt(major) < baseline[0]) continue;
    if (seriesOnly && BigInt(major) !== baseline[0]) continue;
    const version = stableVersion(release.tag_name);
    if (!latest || compareVersions(version, stableVersion(latest.tag_name)) > 0) latest = release;
  }
  if (!latest) throw new Error(`No published, stable Matomo ${seriesOnly ? `${baseline[0]} ` : ''}release found`);
  return selectRelease(latest, minimum);
}

export function selectSeriesRelease(releases, minimum) {
  return selectFromReleases(releases, minimum, true);
}

export function selectCurrentRelease(releases, minimum) {
  return selectFromReleases(releases, minimum, false);
}

async function getReleaseJson(url, token) {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`Matomo release lookup failed: HTTP ${response.status}`);
  return response.json();
}

export async function getSeriesReleases(token, fetchPage = getReleaseJson) {
  const releases = [];
  for (let page = 1; ; page++) {
    const batch = await fetchPage(`https://api.github.com/repos/matomo-org/matomo/releases?per_page=100&page=${page}`, token);
    if (!Array.isArray(batch)) throw new Error('Expected a list of Matomo releases');
    releases.push(...batch);
    if (batch.length < 100) return releases;
  }
}

async function main() {
  const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  const minimum = dockerfile.match(/^ARG MATOMO_VERSION=(.+)$/m)?.[1];
  if (stableVersion(minimum)[0] <= stableVersion(matomo5Baseline)[0]) {
    throw new Error('Current Matomo baseline must be newer than the Matomo 5 series');
  }
  const allBaselines = process.argv.includes('--all-baselines');
  const all = process.argv.includes('--all');
  if (allBaselines) {
    console.log(JSON.stringify([{ version: matomo5Baseline, current: false }, { version: minimum, current: true }]));
    return;
  }
  if (process.argv.includes('--baseline')) {
    console.log(minimum);
    return;
  }
  const token = process.env.GITHUB_TOKEN;
  if (all) {
    const releases = await getSeriesReleases(token);
    const matomo5 = selectSeriesRelease(releases, matomo5Baseline);
    const current = selectCurrentRelease(releases, minimum);
    console.log(JSON.stringify([{ version: matomo5, current: false }, { version: current, current: true }]));
  } else {
    console.log(selectRelease(await getReleaseJson('https://api.github.com/repos/matomo-org/matomo/releases/latest', token), minimum));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
