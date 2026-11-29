import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadFixture, validateResult } from '../src/contract.mjs';
import { description, usage, evaluate } from '../src/tools/portfolio-proof-export.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const examplePath = fileURLToPath(new URL('../examples/portfolio-proof-export.json', import.meta.url));

const COMMIT = 'abcdef0123456789abcdef0123456789abcdef01';

function entry(overrides = {}) {
  return {
    repo: 'acme/widgets',
    prNumber: 12,
    pinnedCommit: COMMIT,
    link: 'https://github.com/acme/widgets/pull/12',
    testScope: 'Unit tests for the widget parser.',
    role: { name: 'author' },
    before: 'Parser crashed on empty input.',
    after: 'Parser returns an empty list.',
    mergeState: 'open',
    verification: {
      status: 'verified',
      independent: true,
      receiptId: 'receipt-1',
      receiptSha256: 'a'.repeat(64),
      verifiedCommit: COMMIT
    },
    ...overrides
  };
}

function run(entries, extra = {}) {
  return evaluate({ schemaVersion: 1, entries, ...extra });
}

test('description and usage are single line strings', () => {
  assert.equal(typeof description, 'string');
  assert.equal(typeof usage, 'string');
  assert.ok(!description.includes('\n') && !usage.includes('\n'));
});

test('saved example loads and renders verified merged and open records via evaluator and CLI', async () => {
  const fixture = await loadFixture(examplePath);
  const result = validateResult(evaluate(fixture));
  assert.equal(result.status, 'pass');
  assert.deepEqual(result.findings, []);
  assert.equal(result.details.renderedCount, 2);
  const md = result.details.markdown;
  assert.ok(md.startsWith('# Portfolio proof\n'));
  assert.ok(md.includes('Contributor: Sam Example'));
  assert.ok(md.includes('2 public pull request records: 1 merged, 1 open, 0 closed without merge.'));
  assert.ok(md.includes('| Merge state | Merged, merge commit `9f8e7d6c5b4a39281706f5e4d3c2b1a098765432` |'));
  assert.ok(md.includes('| Merge state | Open (not merged) |'));
  assert.ok(md.includes('[example-org/config-loader\\#7](https://github.com/example-org/config-loader/pull/7)'));
  assert.equal(result.details.markdownSha256.length, 64);

  const cli = spawnSync(process.execPath, ['cli.mjs', 'portfolio-proof-export', 'examples/portfolio-proof-export.json'], {
    cwd: root, encoding: 'utf8', timeout: 8000, windowsHide: true
  });
  assert.equal(cli.status, 0);
  assert.equal(JSON.parse(cli.stdout).status, 'pass');
});

test('an open pull request renders as open and never as merged', () => {
  const r = run([entry()]);
  assert.equal(r.status, 'pass');
  const md = r.details.markdown;
  assert.ok(md.includes('| Merge state | Open (not merged) |'));
  assert.ok(md.includes('Open pull requests are shown as open and are not claimed as merged.'));
  assert.ok(!md.includes('| Merge state | Merged'));
  assert.deepEqual(r.details.mergeStates, ['acme/widgets#12:open']);
});

test('merged without a merge commit and closed states render exactly', () => {
  const merged = run([entry({ mergeState: 'merged' })]);
  assert.ok(merged.details.markdown.includes('| Merge state | Merged |'));
  const closed = run([entry({ mergeState: 'closed' })]);
  assert.ok(closed.details.markdown.includes('| Merge state | Closed without merge |'));
  assert.ok(!closed.details.markdown.includes('Open pull requests are shown'));
});

test('output is deterministic and contains no em or en dash', () => {
  const a = run([entry({ before: 'Crashed \u2014 badly \u2013 often.' })]);
  const b = run([entry({ before: 'Crashed \u2014 badly \u2013 often.' })]);
  assert.equal(a.details.markdown, b.details.markdown);
  assert.equal(a.details.markdownSha256, b.details.markdownSha256);
  assert.ok(!/[\u2013\u2014]/.test(a.details.markdown));
});

test('pending verification is unknown and produces no markdown', () => {
  const r = run([entry({ verification: { status: 'pending' } })]);
  assert.equal(r.status, 'unknown');
  assert.equal(r.findings[0].code, 'VERIFICATION_PENDING');
  assert.equal(r.details.markdown, null);
  assert.equal(r.details.renderedCount, 0);
  assert.equal(r.details.entries[0].eligible, false);
});

test('rejected, non independent and mismatched verification fail', () => {
  const rejected = run([entry({ verification: { status: 'rejected' } })]);
  assert.equal(rejected.status, 'fail');
  assert.equal(rejected.findings[0].code, 'VERIFICATION_REJECTED');

  const notIndependent = run([entry({ verification: { ...entry().verification, independent: false } })]);
  assert.equal(notIndependent.status, 'fail');
  assert.equal(notIndependent.findings[0].code, 'NOT_INDEPENDENT');

  const mismatch = run([entry({ verification: { ...entry().verification, verifiedCommit: 'b'.repeat(40) } })]);
  assert.equal(mismatch.status, 'fail');
  assert.equal(mismatch.findings[0].code, 'VERIFIED_COMMIT_MISMATCH');
  assert.equal(mismatch.details.markdown, null);
});

test('questionable links fail and are never rendered', () => {
  const links = [
    'https://evil.example/acme/widgets/pull/12',
    'http://github.com/acme/widgets/pull/12',
    'https://github.com/acme/widgets/pull/13',
    'https://github.com/acme/widgets/pull/12?token=abc',
    'https://user:pw@github.com/acme/widgets/pull/12',
    'https://github.com/acme/widgets/pull/12/files',
    'javascript:alert(1)'
  ];
  for (const link of links) {
    const r = run([entry({ link })]);
    assert.equal(r.status, 'fail', link);
    assert.equal(r.findings[0].code, 'UNSAFE_LINK');
    assert.equal(r.details.markdown, null);
    assert.ok(!JSON.stringify(r).includes('evil.example'));
  }
});

test('unsafe summaries fail and their content is never echoed', () => {
  const samples = {
    secret: 'Rotated token=sk_live_supersecretvalue1234 in the config.',
    secret2: 'Used ghp_' + 'Z'.repeat(30) + ' for access.',
    path: 'Ran from C:\\Users\\someone\\work\\repo and fixed it.',
    path2: 'Edited /home/dev/project/file.js.',
    link: 'See https://internal.example/ticket/1 for context.',
    email: 'Reported by person@example.com earlier.',
    log: 'Output:\nline one\nline two',
    log2: '2026-11-26T10:00:00 ERROR something broke',
    log3: 'Error at run (file.js:10:5) happened.'
  };
  for (const [name, text] of Object.entries(samples)) {
    for (const field of ['before', 'after', 'testScope']) {
      const r = run([entry({ [field]: text })]);
      assert.equal(r.status, 'fail', `${name}/${field}`);
      assert.equal(r.findings[0].code, 'UNSAFE_TEXT');
      assert.equal(r.findings[0].path, `entries[0].${field}`);
      assert.equal(r.details.markdown, null);
      const serialized = JSON.stringify(r);
      assert.ok(!serialized.includes('supersecretvalue'));
      assert.ok(!serialized.includes('someone'));
      assert.ok(!serialized.includes('internal.example'));
      assert.ok(!serialized.includes('person@'));
    }
  }
  const detail = run([entry({ role: { name: 'author', detail: 'See https://x.example/a' } })]);
  assert.equal(detail.findings[0].path, 'entries[0].role.detail');
});

test('markdown metacharacters in summaries are escaped', () => {
  const r = run([entry({ before: 'Uses *bold* and _under_ and [label] and <b>tag</b> | pipe', testScope: 'a|b' })]);
  assert.equal(r.status, 'pass');
  const md = r.details.markdown;
  assert.ok(md.includes('\\*bold\\*'));
  assert.ok(md.includes('\\[label\\]'));
  assert.ok(md.includes('\\<b\\>tag\\</b\\>'));
  assert.ok(md.includes('\\| pipe'));
  assert.ok(md.includes('| Test scope | a\\|b |'));
});

test('merge commit on an unmerged pull request is inconsistent', () => {
  const r = run([entry({ mergeCommit: 'c'.repeat(40) })]);
  assert.equal(r.status, 'fail');
  assert.equal(r.findings[0].code, 'MERGE_STATE_INCONSISTENT');
});

test('a failing entry blocks the whole export even when another entry is fine', () => {
  const r = run([entry(), entry({ prNumber: 13, link: 'https://github.com/acme/widgets/pull/13', verification: { status: 'rejected' } })]);
  assert.equal(r.status, 'fail');
  assert.equal(r.details.markdown, null);
  assert.equal(r.details.entries[0].eligible, true);
  assert.equal(r.details.entries[1].eligible, false);
});

test('structural violations throw field-specific TypeError', () => {
  const mutate = (fn) => {
    const e = entry();
    fn(e);
    return [e];
  };
  assert.throws(() => run([entry()], { extra: 1 }), /allowlist/);
  assert.throws(() => run([]), /entries/);
  assert.throws(() => run(mutate((e) => { e.privateNotes = 'x'; })), /allowlist/);
  assert.throws(() => run(mutate((e) => { e.repo = 'not a repo'; })), /repo/);
  assert.throws(() => run(mutate((e) => { e.prNumber = 0; })), /prNumber/);
  assert.throws(() => run(mutate((e) => { e.pinnedCommit = 'main'; })), /pinnedCommit/);
  assert.throws(() => run(mutate((e) => { e.role = 'author'; })), /role must be a structured object/);
  assert.throws(() => run(mutate((e) => { delete e.role; })), /role/);
  assert.throws(() => run(mutate((e) => { e.role = { name: 'ceo' }; })), /role\.name/);
  assert.throws(() => run(mutate((e) => { e.mergeState = 'draft'; })), /mergeState/);
  assert.throws(() => run(mutate((e) => { delete e.verification; })), /verification/);
  assert.throws(() => run(mutate((e) => { delete e.verification.receiptId; })), /receiptId is required/);
  assert.throws(() => run(mutate((e) => { delete e.verification.receiptSha256; })), /receiptSha256 is required/);
  assert.throws(() => run(mutate((e) => { e.verification.status = 'done'; })), /verification\.status/);
  assert.throws(() => run(mutate((e) => { e.mergeCommit = 'xyz'; })), /mergeCommit/);
  assert.throws(() => run(mutate((e) => { e.before = ''; })), /before/);
  assert.throws(() => run([entry(), entry()]), /duplicates/);
  assert.throws(() => run([entry()], { contributorName: 'Bad <name>' }), /contributorName/);
});
