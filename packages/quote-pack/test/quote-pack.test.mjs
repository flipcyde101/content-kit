import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../tools/quote-pack.mjs';
import { InputError } from '../src/common.mjs';

test('quote missing from newer source revision is flagged instead of silently reattached', () => {
  const result = analyze({
    sources: [
      {
        id: 'handbook',
        version: 'v1',
        sections: [{ id: 'slo', text: 'Line one.\nRecovery target is 60 minutes.' }],
      },
      {
        id: 'handbook',
        version: 'v2',
        sections: [{ id: 'slo', text: 'Line one.\nRecovery target is 15 minutes.' }],
      },
    ],
    quotes: [
      { source: 'handbook', version: 'v2', section: 'slo', text: 'Recovery target is 15 minutes.' },
      { source: 'handbook', version: 'v2', section: 'slo', text: 'Recovery target is 60 minutes.' },
    ],
  });

  assert.equal(result.allValid, false);
  assert.equal(result.counts.verified, 1);
  assert.equal(result.counts.flagged, 1);

  assert.equal(result.results[0].valid, true);
  assert.equal(result.results[0].citation, 'handbook@v2#slo:L2');

  assert.equal(result.results[1].valid, false);
  assert.equal(result.results[1].status, 'quote-not-found');
  assert.equal(result.results[1].citation, null);
  assert.deepEqual(result.results[1].otherMatchingVersions, ['v1']);
});

test('missing source, version, and section remain distinct failure statuses', () => {
  const result = analyze({
    sources: [{ id: 'doc', version: '1.0', sections: [{ id: 'intro', text: 'Exact text.' }] }],
    quotes: [
      { source: 'unknown', version: '1.0', section: 'intro', text: 'Exact text.' },
      { source: 'doc', version: '2.0', section: 'intro', text: 'Exact text.' },
      { source: 'doc', version: '1.0', section: 'outro', text: 'Exact text.' },
    ],
  });
  assert.deepEqual(result.results.map(r => r.status), ['missing-source', 'missing-version', 'missing-section']);
});

test('duplicate source revisions or empty quote text throw InputError', () => {
  assert.throws(() => analyze({
    sources: [
      { id: 'doc', version: '1', sections: [] },
      { id: 'doc', version: '1', sections: [] },
    ],
    quotes: [],
  }), InputError);
  assert.throws(() => analyze({
    sources: [],
    quotes: [{ source: 'a', version: '1', section: 's', text: '' }],
  }), InputError);
});
