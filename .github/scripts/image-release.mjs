import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { stableVersion } from '../../image/resolve-version.mjs';

const releasePattern = /^matomo-((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))-image-((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/;

export function imageVersion() {
  const version = readFileSync(new URL('../../image-version', import.meta.url), 'utf8').trim();
  stableVersion(version);
  return version;
}

export function releaseTag(matomo, image) {
  stableVersion(matomo);
  stableVersion(image);
  return `matomo-${matomo}-image-${image}`;
}

export function compatibilityLine(image) {
  stableVersion(image);
  return image.split('.').slice(0, 2).join('.');
}

export function missingVersions(versions, image, tags) {
  if (!Array.isArray(versions)) throw new Error('Expected a list of Matomo versions');
  return versions.filter(({ version }) => !tags.includes(releaseTag(version, image)));
}

function compare(left, right) {
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

export function convenienceTags(tags, matomo, image) {
  const [major, minor] = stableVersion(matomo);
  const [imageMajor, imageMinor] = stableVersion(image);
  const minorLine = compatibilityLine(image);
  const majorLine = imageMajor === 0n ? minorLine : String(imageMajor);
  const candidates = tags.flatMap((tag) => {
    const match = releasePattern.exec(tag);
    if (!match) return [];
    return [{ tag, matomo: stableVersion(match[1]), image: stableVersion(match[2]) }];
  });
  const selectors = [
    [`matomo-${major}.${minor}-image-${minorLine}`, (v) => v.matomo[0] === major && v.matomo[1] === minor && v.image[0] === imageMajor && v.image[1] === imageMinor],
    [`matomo-${major}-image-${majorLine}`, (v) => v.matomo[0] === major && v.image[0] === imageMajor && (imageMajor !== 0n || v.image[1] === imageMinor)],
  ];
  return selectors.map(([tag, matches]) => {
    const eligible = candidates.filter(matches);
    eligible.sort((a, b) => compare(b.matomo, a.matomo) || compare(b.image, a.image));
    if (!eligible.length) throw new Error(`No release available for ${tag}`);
    return { tag, source: eligible[0].tag };
  });
}

export async function changedAliases(aliases, tags, digest) {
  const result = [];
  for (const alias of aliases) {
    if (!tags.includes(alias.tag) || await digest(alias.tag) !== await digest(alias.source)) {
      result.push(alias);
    }
  }
  return result;
}

export async function registryState(repository, username, password, fetchPage = fetch) {
  if (!/^[a-z0-9]+(?:[._-]+[a-z0-9]+)*\/[a-z0-9]+(?:[._-]+[a-z0-9]+)*$/.test(repository)) {
    throw new Error(`Invalid GHCR repository: ${repository}`);
  }
  if (!username || !password) throw new Error('GHCR credentials are required');
  const scope = `repository:${repository}:pull,push`;
  const tokenUrl = `https://ghcr.io/token?scope=${encodeURIComponent(scope)}`;
  const tokenResponse = await fetchPage(tokenUrl, {
    headers: { Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` },
    signal: AbortSignal.timeout(30000),
  });
  if (!tokenResponse.ok) throw new Error(`GHCR authorization failed: HTTP ${tokenResponse.status}`);
  const { token } = await tokenResponse.json();
  if (typeof token !== 'string' || !token) throw new Error('GHCR did not return a registry token');

  const digest = async (tag) => {
    const response = await fetchPage(`https://ghcr.io/v2/${repository}/manifests/${tag}`, {
      method: 'HEAD',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: [
          'application/vnd.oci.image.index.v1+json',
          'application/vnd.docker.distribution.manifest.list.v2+json',
          'application/vnd.oci.image.manifest.v1+json',
          'application/vnd.docker.distribution.manifest.v2+json',
        ].join(', '),
      },
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`GHCR manifest lookup failed for ${tag}: HTTP ${response.status}`);
    const value = response.headers.get('docker-content-digest');
    if (!/^sha256:[a-f0-9]{64}$/.test(value ?? '')) throw new Error(`Missing GHCR manifest digest for ${tag}`);
    return value;
  };
  const tags = [];
  let url = `https://ghcr.io/v2/${repository}/tags/list?n=100`;
  let firstPage = true;
  while (url) {
    const response = await fetchPage(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30000),
    });
    if (response.status === 404 && firstPage) return { tags, digest };
    if (!response.ok) throw new Error(`GHCR tag lookup failed: HTTP ${response.status}`);
    firstPage = false;
    const data = await response.json();
    if (data.name !== repository || (data.tags !== null && !Array.isArray(data.tags))) {
      throw new Error('Invalid GHCR tag listing');
    }
    if (data.tags?.some((tag) => typeof tag !== 'string')) throw new Error('Invalid GHCR tag');
    tags.push(...(data.tags ?? []));
    const link = response.headers.get('link');
    if (!link) break;
    const next = link.match(/^<([^>]+)>;\s*rel="?next"?$/);
    if (!next) throw new Error('Invalid GHCR pagination link');
    const nextUrl = new URL(next[1], url);
    if (nextUrl.origin !== 'https://ghcr.io' || nextUrl.pathname !== `/v2/${repository}/tags/list`) {
      throw new Error('Unexpected GHCR pagination URL');
    }
    url = nextUrl.href;
  }
  return { tags, digest };
}

async function main() {
  const image = imageVersion();
  if (process.argv[2] === 'version') {
    console.log(image);
    return;
  }
  const repository = process.env.GITHUB_REPOSITORY?.toLowerCase();
  const { tags, digest } = await registryState(repository, process.env.GITHUB_ACTOR, process.env.GITHUB_TOKEN);
  if (process.argv[2] === 'plan') {
    const versions = JSON.parse(process.env.VERSIONS);
    const missing = missingVersions(versions, image, tags);
    console.log(JSON.stringify(missing));
  } else if (process.argv[2] === 'aliases') {
    const aliases = convenienceTags(tags, process.env.MATOMO_VERSION, image);
    for (const { tag, source } of await changedAliases(aliases, tags, digest)) {
      console.log(`${tag} ${source}`);
    }
  } else {
    throw new Error('Expected plan or aliases');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
