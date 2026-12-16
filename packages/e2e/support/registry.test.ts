// CI pulls nothing from Docker Hub by name (#459). Docker Hub refuses the
// hosted runners' anonymous pulls at times ("toomanyrequests: too many failed
// login attempts"), which blocked the image builds and every run of the stack
// action, here and in its consumers. Images CI starts by name come from
// ghcr.io/open-regels (copied with the same digests) or another registry; BuildKit takes its own
// image from the mirror and sends the Dockerfiles' Docker Hub pulls there.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

// An image reference pinned by digest, as the action and the smoke test write them.
const IMAGE = /(?:^|[\s=])((?:[a-z0-9.-]+\/)*[a-z0-9._-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64})/gm;
const registryOf = (ref: string) => {
  const first = ref.split('/')[0];
  return ref.includes('/') && /[.:]/.test(first) ? first : 'docker.io';
};

for (const file of ['.github/actions/lde-stack/action.yml', 'scripts/smoke-backend.sh']) {
  test(`${file} pulls no image from Docker Hub`, () => {
    const refs = [...read(file).matchAll(IMAGE)].map((m) => m[1]);
    assert.ok(refs.length > 0, `no pinned image found in ${file}`);
    for (const ref of refs) assert.notEqual(registryOf(ref), 'docker.io', `${file}: ${ref}`);
  });
}

test('both Buildx set-ups take BuildKit from the mirror and send Docker Hub pulls there', () => {
  const steps = read('.github/workflows/images.yml')
    .split(/\n(?= {6}- name: )/)
    .filter((s) => s.includes('setup-buildx-action'));
  assert.equal(steps.length, 2);
  for (const step of steps) {
    assert.match(step, /image=mirror\.gcr\.io\/moby\/buildkit:v[0-9.]+@sha256:[0-9a-f]{64}/);
    assert.match(step, /\[registry\."docker\.io"\]\s+mirrors = \["mirror\.gcr\.io"\]/);
  }
});
