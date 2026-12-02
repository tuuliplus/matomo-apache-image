import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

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
