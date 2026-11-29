import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadFixture, validateResult } from '../src/contract.mjs';
import { description, usage, evaluate } from '../src/tools/document-reading-order.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const examplePath = fileURLToPath(new URL('../examples/document-reading-order.json', import.meta.url));

const ROW_MAJOR_2X2 = ['r0c0', 'r0c1', 'r1c0', 'r1c1'];
const COL_MAJOR_2X2 = ['r0c0', 'r1c0', 'r0c1', 'r1c1'];

test('saved example fixture loads and passes via evaluator and CLI', async () => {
  assert.equal(typeof description, 'string');
  assert.equal(typeof usage, 'string');

  const fixture = await loadFixture(examplePath);
  const direct = validateResult(evaluate(fixture));
  assert.equal(direct.status, 'pass');
  assert.deepEqual(direct.findings, []);
  assert.equal(direct.details.intendedPattern, 'row-major');
  assert.equal(direct.details.earliestDivergence, null);
  assert.equal(direct.details.possibleComparisons.length, 6);

  const cliRun = spawnSync(process.execPath, ['cli.mjs', 'document-reading-order', 'examples/document-reading-order.json'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 8000,
    windowsHide: true
  });
  assert.equal(cliRun.status, 0);
  const parsed = JSON.parse(cliRun.stdout);
  assert.equal(parsed.status, 'pass');
  assert.equal(parsed.tool, 'document-reading-order');
});

test('2x2 grid pinpoints exact first stage changing row-major to column-major', () => {
  const atSerializer = evaluate({
    schemaVersion: 1,
    intendedOrder: ROW_MAJOR_2X2,
    grid: { rows: 2, cols: 2 },
    stages: {
      layout: ROW_MAJOR_2X2,
      serializer: COL_MAJOR_2X2,
      chunker: COL_MAJOR_2X2
    }
  });
  assert.equal(atSerializer.status, 'fail');
  assert.equal(atSerializer.details.earliestDivergenceKnown, true);
  assert.equal(atSerializer.details.earliestDivergence.stage, 'serializer');
  assert.equal(atSerializer.details.earliestDivergence.previousStage, 'layout');
  assert.equal(atSerializer.details.earliestDivergence.transition, 'row-major-to-column-major');
  assert.equal(atSerializer.details.earliestDivergence.firstMismatchIndex, 1);
  assert.equal(atSerializer.findings[0].code, 'ROW_TO_COLUMN_MAJOR_DIVERGENCE');
  assert.equal(atSerializer.findings[0].path, 'stages.serializer');

  const atChunker = evaluate({
    schemaVersion: 1,
    intendedOrder: ROW_MAJOR_2X2,
    grid: { rows: 2, cols: 2 },
    stages: {
      layout: ROW_MAJOR_2X2,
      serializer: ROW_MAJOR_2X2,
      chunker: COL_MAJOR_2X2
    }
  });
  assert.equal(atChunker.status, 'fail');
  assert.equal(atChunker.details.earliestDivergence.stage, 'chunker');
  assert.equal(atChunker.details.earliestDivergence.previousStage, 'serializer');
  assert.equal(atChunker.details.earliestDivergence.transition, 'row-major-to-column-major');

  const atLayoutEvenWhenChunkerMissing = evaluate({
    schemaVersion: 1,
    intendedOrder: ROW_MAJOR_2X2,
    grid: { rows: 2, cols: 2 },
    stages: {
      layout: COL_MAJOR_2X2,
      serializer: COL_MAJOR_2X2,
      chunker: null
    }
  });
  assert.equal(atLayoutEvenWhenChunkerMissing.status, 'fail');
  assert.equal(atLayoutEvenWhenChunkerMissing.details.earliestDivergenceKnown, true);
  assert.equal(atLayoutEvenWhenChunkerMissing.details.earliestDivergence.stage, 'layout');
});

test('missing intervening evidence stays unknown and lists remaining possible comparisons', () => {
  const ambiguousDivergence = evaluate({
    schemaVersion: 1,
    intendedOrder: ROW_MAJOR_2X2,
    grid: { rows: 2, cols: 2 },
    stages: {
      layout: ROW_MAJOR_2X2,
      serializer: null,
      chunker: COL_MAJOR_2X2
    }
  });
  assert.equal(ambiguousDivergence.status, 'unknown');
  assert.equal(ambiguousDivergence.details.earliestDivergenceKnown, false);
  assert.equal(ambiguousDivergence.details.earliestDivergence, null);
  assert.deepEqual(ambiguousDivergence.details.candidateDivergenceStages, ['serializer', 'chunker']);
  assert.deepEqual(
    ambiguousDivergence.details.possibleComparisons.map((c) => ({ pair: c.pair, matches: c.matches, transition: c.transition })),
    [
      { pair: 'intended->layout', matches: true, transition: 'preserved' },
      { pair: 'intended->chunker', matches: false, transition: 'row-major-to-column-major' },
      { pair: 'layout->chunker', matches: false, transition: 'row-major-to-column-major' }
    ]
  );
  assert.ok(ambiguousDivergence.findings.some((f) => f.code === 'EARLIEST_DIVERGENCE_UNKNOWN'));

  const missingMiddleNoMismatch = evaluate({
    schemaVersion: 1,
    intendedOrder: ROW_MAJOR_2X2,
    grid: { rows: 2, cols: 2 },
    stages: {
      layout: ROW_MAJOR_2X2,
      serializer: null,
      chunker: ROW_MAJOR_2X2
    }
  });
  assert.equal(missingMiddleNoMismatch.status, 'unknown');
  assert.deepEqual(missingMiddleNoMismatch.details.missingStages, ['serializer']);
  assert.equal(missingMiddleNoMismatch.details.possibleComparisons.length, 3);
});

test('item set mismatch and structural TypeError checks behave deterministically', () => {
  const droppedItem = evaluate({
    schemaVersion: 1,
    intendedOrder: ROW_MAJOR_2X2,
    stages: {
      layout: ROW_MAJOR_2X2,
      serializer: ['r0c0', 'r0c1', 'r1c0'],
      chunker: ['r0c0', 'r0c1', 'r1c0']
    }
  });
  assert.equal(droppedItem.status, 'fail');
  assert.equal(droppedItem.findings[0].code, 'STAGE_ITEM_SET_MISMATCH');
  assert.deepEqual(droppedItem.details.earliestDivergence.missingIds, ['r1c1']);

  assert.throws(() => evaluate(null), TypeError);
  assert.throws(() => evaluate({ schemaVersion: 2, intendedOrder: ['a'], stages: {} }), TypeError);
  assert.throws(() => evaluate({ schemaVersion: 1, intendedOrder: ['a', 'a'], stages: {} }), TypeError);
  assert.throws(
    () => evaluate({ schemaVersion: 1, intendedOrder: ['a', 'b'], grid: { rows: 2, cols: 2 }, stages: {} }),
    TypeError
  );
  assert.throws(
    () => evaluate({ schemaVersion: 1, intendedOrder: ['a'], stages: { unknownStage: ['a'] } }),
    TypeError
  );
});
