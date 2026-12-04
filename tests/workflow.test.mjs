import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { changedAliases, convenienceTags, missingVersions, registryState, releaseTag } from '../.github/scripts/image-release.mjs';

const script = fileURLToPath(new URL('../.github/scripts/image-changes.sh', import.meta.url));

test('published image pulls authenticate with the workflow token before pulling', () => {
  const workflow = readFileSync(new URL('../.github/workflows/image.yaml', import.meta.url), 'utf8');
  const testJob = workflow.split('\n  test:\n')[1].split('\n  publish:\n')[0];
  const steps = testJob.split('\n      - ');
  const pullIndex = steps.findIndex((step) => step.startsWith('name: Pull published image\n'));
  const loginIndex = steps.findIndex((step) => step.startsWith('uses: &login docker/login-action@'));
  assert.ok(loginIndex > 0 && loginIndex < pullIndex, 'GHCR login must precede the published image pull');
  const login = steps[loginIndex];
  assert.match(login, /if: needs\.changes\.outputs\.build != 'true' \|\| \(github\.event_name != 'pull_request' && github\.ref == 'refs\/heads\/main'\)/);
  assert.match(login, /registry: ghcr\.io/);
  assert.match(login, /username: \$\{\{ github\.actor \}\}/);
  assert.match(login, /password: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
  assert.match(testJob, /packages: write/);
  const push = steps.find((step) => step.startsWith('name: Push tested architecture image\n'));
  assert.match(push, /if: needs\.changes\.outputs\.build == 'true' && github\.event_name != 'pull_request' && github\.ref == 'refs\/heads\/main'/);
});

test('workflow builds only missing releases and publishes exact tags before aliases', () => {
  const workflow = readFileSync(new URL('../.github/workflows/image.yaml', import.meta.url), 'utf8');
  const testJob = workflow.split('\n  test:\n')[1].split('\n  publish:\n')[0];
  const pull = testJob.split('\n      - ').find((step) => step.startsWith('name: Pull published image\n'));
  assert.match(pull, /tag="matomo-\$\{VERSION%%\.\*\}-image-\$line"/);
  assert.match(workflow, /build_versions="\$\(VERSIONS="\$versions" node \.github\/scripts\/image-release\.mjs plan\)"/);
  assert.match(testJob, /if: needs\.version\.outputs\.has_build == 'true'/);
  const publish = workflow.split('\n  publish:\n')[1];
  assert.match(publish, /if \[ "\$missing" != '\[\]' \]; then/);
  assert.ok(publish.indexOf('node .github/scripts/image-release.mjs plan') < publish.indexOf('--tag "$IMAGE:$release"'));
  assert.ok(publish.indexOf('--tag "$IMAGE:$release"') < publish.indexOf('node .github/scripts/image-release.mjs aliases'));
});

test('only missing Matomo and image combinations need builds', () => {
  const versions = [{ version: '5.14.3', current: false }, { version: '6.0.1', current: true }];
  const tags = [releaseTag('5.14.3', '0.1.0'), releaseTag('6.0.0', '0.1.0')];
  assert.deepEqual(missingVersions(versions, '0.1.0', tags), [versions[1]]);
  assert.deepEqual(missingVersions(versions, '0.1.1', tags), versions);
  assert.deepEqual(missingVersions(versions, '0.1.0', [...tags, releaseTag('6.0.1', '0.1.0')]), []);
  assert.throws(() => releaseTag('6.0.1-alpha', '0.1.0'));
});

test('aliases select newest Matomo release and image patch within their compatibility line', () => {
  const tags = [
    'matomo-6.0.9-image-0.1.9',
    'matomo-6.0.10-image-0.1.0',
    'matomo-6.0.10-image-0.1.2',
    'matomo-6.1.0-image-0.1.0',
    'matomo-6.1.0-image-0.2.0',
    'matomo-6.99.0-image-0.1.0-build-1-1-amd64',
  ];
  assert.deepEqual(convenienceTags(tags, '6.0.10', '0.1.0'), [
    { tag: 'matomo-6.0-image-0.1', source: 'matomo-6.0.10-image-0.1.2' },
    { tag: 'matomo-6-image-0.1', source: 'matomo-6.1.0-image-0.1.0' },
  ]);
  assert.throws(() => convenienceTags(tags, '7.0.0', '0.1.0'), /No release available/);
});

test('stable image major tags can advance across minor versions', () => {
  const tags = [
    'matomo-6.0.1-image-1.2.0',
    'matomo-6.0.2-image-1.2.1',
    'matomo-6.1.0-image-1.3.0',
    'matomo-6.2.0-image-2.0.0',
  ];
  assert.deepEqual(convenienceTags(tags, '6.0.1', '1.2.0'), [
    { tag: 'matomo-6.0-image-1.2', source: 'matomo-6.0.2-image-1.2.1' },
    { tag: 'matomo-6-image-1', source: 'matomo-6.1.0-image-1.3.0' },
  ]);
});

test('only missing or outdated convenience tags are updated', async () => {
  const aliases = [
    { tag: 'current', source: 'release' },
    { tag: 'old', source: 'release' },
    { tag: 'missing', source: 'release' },
  ];
  const digests = { current: 'new', old: 'old', release: 'new' };
  assert.deepEqual(await changedAliases(aliases, ['current', 'old', 'release'], async (tag) => digests[tag]), aliases.slice(1));
  assert.deepEqual(await changedAliases([aliases[0]], ['current', 'release'], async (tag) => digests[tag]), []);
  await assert.rejects(changedAliases([aliases[0]], ['current', 'release'], async () => { throw new Error('registry failed'); }), /registry failed/);
});

test('registry lookup paginates and fails explicitly on authorization and lookup errors', async () => {
  const calls = [];
  const fetchPage = async (url) => {
    calls.push(url);
    if (calls.length === 1) return new Response(JSON.stringify({ token: 'test-token' }));
    if (calls.length === 2) {
      return new Response(JSON.stringify({ name: 'owner/image', tags: ['first'] }), {
        headers: { link: '</v2/owner/image/tags/list?n=100&last=first>; rel="next"' },
      });
    }
    return new Response(JSON.stringify({ name: 'owner/image', tags: ['second'] }));
  };
  assert.deepEqual((await registryState('owner/image', 'actor', 'password', fetchPage)).tags, ['first', 'second']);
  assert.equal(calls.length, 3);
  await assert.rejects(registryState('owner/image', 'actor', 'password', async () => new Response('', { status: 403 })), /authorization failed/);
  let missingCount = 0;
  const missing = await registryState('owner/image', 'actor', 'password', async () => {
    if (++missingCount === 1) return new Response(JSON.stringify({ token: 'test-token' }));
    return new Response('', { status: 404 });
  });
  assert.deepEqual(missing.tags, []);
  let count = 0;
  await assert.rejects(registryState('owner/image', 'actor', 'password', async () => {
    if (++count === 1) return new Response(JSON.stringify({ token: 'test-token' }));
    return new Response('', { status: 401 });
  }), /tag lookup failed/);
});

test('registry manifest lookup requires a valid digest', async () => {
  let count = 0;
  const digest = `sha256:${'a'.repeat(64)}`;
  const registry = await registryState('owner/image', 'actor', 'password', async (_url, options) => {
    count++;
    if (count === 1) return new Response(JSON.stringify({ token: 'test-token' }));
    if (count === 2) return new Response(JSON.stringify({ name: 'owner/image', tags: ['release'] }));
    assert.equal(options.method, 'HEAD');
    return new Response(null, { headers: { 'docker-content-digest': digest } });
  });
  assert.equal(await registry.digest('release'), digest);
  const invalid = await registryState('owner/image', 'actor', 'password', async (url) => {
    if (url.includes('/token?')) return new Response(JSON.stringify({ token: 'test-token' }));
    if (url.includes('/tags/')) return new Response(JSON.stringify({ name: 'owner/image', tags: ['release'] }));
    return new Response(null);
  });
  await assert.rejects(invalid.digest('release'), /Missing GHCR manifest digest/);
});

test('publication never recreates an existing release and can repair its aliases', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'matomo-publish-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const workflow = readFileSync(new URL('../.github/workflows/image.yaml', import.meta.url), 'utf8');
  const step = workflow.split('      - name: Publish manifests only after both architectures pass\n')[1];
  const script = step.split('        run: |\n')[1].split('\n').map((line) => line.replace(/^          /, '')).join('\n');
  writeFileSync(join(dir, 'node'), `#!/bin/sh
case "$2" in
  plan) printf '%s\\n' "$MISSING" ;;
  aliases) printf '%s\\n' 'matomo-6-image-0.1 matomo-6.0.1-image-0.1.0' ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
  writeFileSync(join(dir, 'docker'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$CALLS"\n', { mode: 0o755 });
  const run = (missing) => {
    const calls = join(dir, 'calls');
    writeFileSync(calls, '');
    execFileSync('bash', ['-e', '-c', script], {
      cwd: dir,
      env: {
        ...process.env, PATH: `${dir}:${process.env.PATH}`, CALLS: calls, MISSING: missing,
        IMAGE: 'ghcr.io/owner/image', VERSION: '6.0.1', IMAGE_VERSION: '0.1.0',
        GITHUB_RUN_NUMBER: '10', GITHUB_RUN_ATTEMPT: '1',
      },
    });
    return readFileSync(calls, 'utf8');
  };
  const existing = run('[]');
  assert.doesNotMatch(existing, /create --tag ghcr\.io\/owner\/image:matomo-6\.0\.1-image-0\.1\.0 /);
  assert.match(existing, /create --tag ghcr\.io\/owner\/image:matomo-6-image-0\.1 ghcr\.io\/owner\/image:matomo-6\.0\.1-image-0\.1\.0/);
  const fresh = run('[{"version":"6.0.1"}]');
  assert.match(fresh, /create --tag ghcr\.io\/owner\/image:matomo-6\.0\.1-image-0\.1\.0 .*build-10-1-amd64 .*build-10-1-arm64/);
});

test('image code changes require an image version increase', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'matomo-version-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  for (const path of ['.github/scripts/check-image-version.mjs', '.github/scripts/image-release.mjs', 'image/resolve-version.mjs']) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    copyFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), join(dir, path));
  }
  git('init', '-q');
  git('config', 'user.name', 'Workflow test');
  git('config', 'user.email', 'workflow-test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'image-version'), '0.1.0\n');
  writeFileSync(join(dir, 'Dockerfile'), 'initial\n');
  git('add', '.');
  git('commit', '-qm', 'initial');
  const base = git('rev-parse', 'HEAD');
  writeFileSync(join(dir, 'Dockerfile'), 'changed\n');
  git('add', 'Dockerfile');
  git('commit', '-qm', 'image change');
  const changed = git('rev-parse', 'HEAD');
  const check = (head) => spawnSync('node', [join(dir, '.github/scripts/check-image-version.mjs')], {
    cwd: dir,
    env: { ...process.env, EVENT_NAME: 'pull_request', BASE_SHA: base, HEAD_SHA: head },
  });
  assert.notEqual(check(changed).status, 0);
  writeFileSync(join(dir, 'image-version'), '0.1.1\n');
  git('add', 'image-version');
  git('commit', '-qm', 'bump image version');
  assert.equal(check(git('rev-parse', 'HEAD')).status, 0);
});

test('change detection distinguishes image, test, example and unrelated changes', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'matomo-workflow-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.name', 'Workflow test');
  git('config', 'user.email', 'workflow-test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  const commit = (path, content) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
    git('add', path);
    git('commit', '-qm', path);
    return git('rev-parse', 'HEAD');
  };
  const check = (base, head, expected, event = 'push') => {
    const output = join(dir, 'output');
    writeFileSync(output, '');
    execFileSync('sh', [script], {
      cwd: dir,
      env: { ...process.env, EVENT_NAME: event, BASE_SHA: base, HEAD_SHA: head, GITHUB_OUTPUT: output },
    });
    assert.equal(readFileSync(output, 'utf8'), expected);
  };
  const none = 'build=false\ntest=false\n';
  const tests = 'build=false\ntest=true\n';
  const build = 'build=true\ntest=true\n';

  let base = commit('README.md', 'initial');
  for (const [path, expected] of [
    ['README.md', none],
    ['tests/image.sh', tests],
    ['example/compose.example.yaml', tests],
    ['image/config.php', build],
    ['Dockerfile', build],
    ['LICENSE', build],
    ['.dockerignore', build],
    ['.github/workflows/image.yaml', build],
    ['.github/scripts/image-changes.sh', build],
    ['image-version', build],
    ['.github/scripts/image-release.mjs', build],
  ]) {
    const head = commit(path, 'changed');
    check(base, head, expected);
    check(base, head, expected, 'pull_request');
    base = head;
  }

  const beforeMultipleCommits = base;
  commit('image/config.php', 'changed again');
  let head = commit('README.md', 'changed again');
  check(beforeMultipleCommits, head, build);
  check(head, head, none);
  git('rm', '-q', 'image/config.php');
  git('commit', '-qm', 'delete image file');
  const afterDeletion = git('rev-parse', 'HEAD');
  check(head, afterDeletion, build);
  head = afterDeletion;
  check('0000000000000000000000000000000000000000', head, build);
  check('', head, build, 'schedule');
  check('', head, build, 'workflow_dispatch');

  const failed = spawnSync('sh', [script], {
    cwd: dir,
    env: { ...process.env, EVENT_NAME: 'push', BASE_SHA: 'missing', HEAD_SHA: head, GITHUB_OUTPUT: join(dir, 'output') },
  });
  assert.notEqual(failed.status, 0);
});
