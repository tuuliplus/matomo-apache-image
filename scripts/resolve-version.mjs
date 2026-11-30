import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function stableVersion(value) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(value)) {
    throw new Error(`Invalid stable Matomo version: ${JSON.stringify(value)}`);
  }
  return value.split('.').map(Number);
}

export function selectRelease(release, minimum) {
  const baseline = stableVersion(minimum);
  if (!release || release.draft !== false || release.prerelease !== false) {
    throw new Error('Expected a published, stable Matomo release');
  }
  const version = stableVersion(release.tag_name);
  for (let i = 0; i < version.length; i++) {
    if (version[i] > baseline[i]) return release.tag_name;
    if (version[i] < baseline[i]) throw new Error('Upstream release is older than the supported baseline');
  }
  return release.tag_name;
}

async function main() {
  const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  const minimum = dockerfile.match(/^ARG MATOMO_VERSION=(.+)$/m)?.[1];
  stableVersion(minimum);
  if (process.argv.includes('--baseline')) {
    console.log(minimum);
    return;
  }
  const token = process.env.GITHUB_TOKEN;
  const response = await fetch('https://api.github.com/repos/matomo-org/matomo/releases/latest', {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`Matomo release lookup failed: HTTP ${response.status}`);
  console.log(selectRelease(await response.json(), minimum));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
