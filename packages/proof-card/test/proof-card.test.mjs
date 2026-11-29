import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../tools/proof-card.mjs';
import { InputError } from '../src/common.mjs';

const ARTIFACT_SHA = 'a'.repeat(64);
const DIGEST_1 = 'b'.repeat(64);
const DIGEST_2 = 'c'.repeat(64);
const OTHER_SHA = 'd'.repeat(64);

test('wrong or absent evidence digest and mismatched artifactSha256 yield unverified', () => {
  const result = analyze({
    artifact: { label: 'build/app.tgz', sha256: ARTIFACT_SHA },
    checks: [
      { name: 'unit-tests', status: 'pass', evidenceDigest: DIGEST_1, artifactSha256: ARTIFACT_SHA },
      { name: 'lint', status: 'pass' },
      { name: 'typecheck', status: 'pass', evidenceDigest: 'not-a-sha256' },
      { name: 'smoke', status: 'fail', evidenceDigest: DIGEST_2, artifactSha256: OTHER_SHA },
    ],
  });

  assert.equal(result.verdict, 'unverified');
  assert.deepEqual(result.counts, { total: 4, pass: 1, fail: 0, unverified: 3 });
  assert.equal(result.checks[0].status, 'pass');
  assert.equal(result.checks[1].status, 'unverified');
  assert.equal(result.checks[1].reason, 'missing-evidence-digest');
  assert.equal(result.checks[2].status, 'unverified');
  assert.equal(result.checks[2].reason, 'invalid-evidence-digest');
  assert.equal(result.checks[3].status, 'unverified');
  assert.equal(result.checks[3].reason, 'artifact-sha256-mismatch');
  assert.ok(result.plainText.includes('PROOF CARD: UNVERIFIED'));
});

test('checks without artifact binding are unverified by default', () => {
  const result = analyze({
    artifact: { label: 'dist/cli.mjs', sha256: ARTIFACT_SHA },
    includeHtml: false,
    checks: [
      { name: 'unit', status: 'pass', evidenceDigest: DIGEST_1 },
      { name: 'integration', status: 'fail', evidenceDigest: DIGEST_2, artifactSha256: ARTIFACT_SHA },
    ],
  });

  assert.equal(result.verdict, 'fail');
  assert.equal(result.html, null);
  assert.equal(result.checks[0].status, 'unverified');
  assert.equal(result.checks[0].reason, 'missing-artifact-sha256');
  assert.equal(result.checks[1].status, 'fail');
});

test('HTML metacharacters appear escaped as text in standalone HTML', () => {
  const label = '<note>example</note> & \'demo\'';
  const checkName = '<caption>check</caption> & "check"';
  const result = analyze({
    artifact: { label, sha256: ARTIFACT_SHA },
    checks: [{ name: checkName, status: 'pass', evidenceDigest: DIGEST_1, artifactSha256: ARTIFACT_SHA }],
  });

  assert.equal(result.verdict, 'pass');
  assert.equal(typeof result.html, 'string');
  assert.ok(result.html.startsWith('<!DOCTYPE html>'));
  assert.ok(!result.html.includes('<note>'));
  assert.ok(!result.html.includes('<caption>check'));
  assert.ok(result.html.includes('&lt;note&gt;example&lt;/note&gt; &amp; &#39;demo&#39;'));
  assert.ok(result.html.includes('&lt;caption&gt;check&lt;/caption&gt; &amp; &quot;check&quot;'));
  assert.ok(result.plainText.includes(label));
  assert.ok(result.plainText.includes(checkName));
});

test('malformed proof-card inputs throw InputError', () => {
  assert.throws(() => analyze(null), InputError);
  assert.throws(() => analyze({ artifact: { label: '', sha256: ARTIFACT_SHA }, checks: [] }), InputError);
  assert.throws(() => analyze({ artifact: { label: 'ok', sha256: 'short' }, checks: [] }), InputError);
  assert.throws(() => analyze({ artifact: { label: 'ok', sha256: ARTIFACT_SHA }, checks: [{ name: 'x', status: 'bogus' }] }), InputError);
});
