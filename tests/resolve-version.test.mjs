import assert from 'node:assert/strict';
import test from 'node:test';
import { getSeriesReleases, selectCurrentRelease, selectRelease, selectSeriesRelease } from '../scripts/resolve-version.mjs';

const release = (tag_name) => ({ tag_name, draft: false, prerelease: false });

test('accepts the baseline and numerically newer stable releases', () => {
  for (const version of ['6.0.0', '6.0.1', '6.10.0', '7.0.0']) {
    assert.equal(selectRelease(release(version), '6.0.0'), version);
  }
  assert.equal(selectRelease(release('6.10.0'), '6.9.0'), '6.10.0');
});

test('rejects older releases, prereleases and untrusted version strings', () => {
  for (const version of ['5.9.0', '6.0.0-beta1', 'v6.0.0', '6.0.01', '6.0.0\nbad', null]) {
    assert.throws(() => selectRelease(release(version), '6.0.0'));
  }
  assert.throws(() => selectRelease(release('6.9.0'), '6.10.0'));
  assert.throws(() => selectRelease({ ...release('6.0.1'), prerelease: true }, '6.0.0'));
  assert.throws(() => selectRelease({ ...release('6.0.1'), draft: true }, '6.0.0'));
  assert.throws(() => selectRelease({}, '6.0.0'));
});

test('selects the numerically newest stable release in the requested series', () => {
  const releases = [
    release('6.0.0'),
    release('5.9.0'),
    { ...release('5.99.0'), prerelease: true },
    release('5.14.3'),
    { ...release('5.100.0'), draft: true },
    release('5.14.10'),
    release('4.99.0'),
  ];
  assert.equal(selectSeriesRelease(releases, '5.14.3'), '5.14.10');
  assert.equal(selectSeriesRelease([release('5.9007199254740993.0'), release('5.9007199254740992.0')], '5.14.3'), '5.9007199254740993.0');
});

test('fails when the series is missing, older than the baseline, or malformed', () => {
  assert.throws(() => selectSeriesRelease([release('6.0.0')], '5.14.3'));
  assert.throws(() => selectSeriesRelease([release('5.14.2')], '5.14.3'));
  assert.throws(() => selectSeriesRelease([release('5.14.3\nbad')], '5.14.3'));
});

test('a later Matomo 5 backport cannot replace the current major', () => {
  const releases = [release('5.15.0'), release('6.0.0'), release('6.1.0'), release('5.14.3')];
  assert.equal(selectSeriesRelease(releases, '5.14.3'), '5.15.0');
  assert.equal(selectCurrentRelease(releases, '6.0.0'), '6.1.0');
  assert.equal(selectCurrentRelease([...releases, release('7.0.0')], '6.0.0'), '7.0.0');
  assert.throws(() => selectCurrentRelease([release('5.15.0')], '6.0.0'));
  assert.throws(() => selectCurrentRelease([...releases, release('v6.2.0')], '6.0.0'));
});

test('fetches every release page and propagates lookup failures', async () => {
  const urls = [];
  const releases = await getSeriesReleases('token', async (url, token) => {
    urls.push(url);
    assert.equal(token, 'token');
    return urls.length === 1 ? Array(100).fill(release('6.0.0')) : [release('5.14.3')];
  });
  assert.equal(urls.length, 2);
  assert.match(urls[1], /page=2$/);
  assert.equal(selectSeriesRelease(releases, '5.14.3'), '5.14.3');
  await assert.rejects(getSeriesReleases('', async () => { throw new Error('lookup failed'); }), /lookup failed/);
  await assert.rejects(getSeriesReleases('', async () => ({})), /Expected a list/);
});
