import { execFileSync, spawnSync } from 'node:child_process';
import { stableVersion } from '../../image/resolve-version.mjs';
import { imageVersion } from './image-release.mjs';

const current = imageVersion();
const { EVENT_NAME: event, BASE_SHA: base, HEAD_SHA: head } = process.env;

if (event === 'push' || event === 'pull_request') {
  if (!base || !head) throw new Error('Both base and head commits are required');
  if (base !== '0000000000000000000000000000000000000000') {
    execFileSync('git', ['cat-file', '-e', `${base}^{commit}`]);
    const previousFile = spawnSync('git', ['cat-file', '-e', `${base}:image-version`]);
    if (previousFile.error) throw previousFile.error;
    if (previousFile.status === 0) {
      const previous = execFileSync('git', ['show', `${base}:image-version`], { encoding: 'utf8' }).trim();
      const oldParts = stableVersion(previous);
      const newParts = stableVersion(current);
      const diff = spawnSync('git', ['diff', '--quiet', base, head, '--', 'Dockerfile', '.dockerignore', 'LICENSE', 'image/']);
      if (diff.error) throw diff.error;
      if (diff.status !== 0 && diff.status !== 1) throw new Error('Could not compare image changes');
      const changed = diff.status === 1;
      let order = 0;
      for (let i = 0; i < oldParts.length && order === 0; i++) {
        if (newParts[i] !== oldParts[i]) order = newParts[i] > oldParts[i] ? 1 : -1;
      }
      if (order < 0 || (changed && order === 0)) {
        throw new Error(`Image changes require a version newer than ${previous}; found ${current}`);
      }
    } else if (previousFile.status !== 1 && previousFile.status !== 128) {
      throw new Error('Could not check the previous image version');
    }
  }
}
