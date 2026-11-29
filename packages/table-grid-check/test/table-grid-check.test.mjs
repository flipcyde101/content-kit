import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadFixture, validateResult } from '../src/contract.mjs';
import { description, usage, evaluate } from '../src/tools/table-grid-check.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const examplePath = fileURLToPath(new URL('../examples/table-grid-check.json', import.meta.url));

test('saved merged-and-sparse example fixture passes via evaluator and CLI', async () => {
  assert.equal(typeof description, 'string');
  assert.equal(typeof usage, 'string');

  const fixture = await loadFixture(examplePath);
  const direct = validateResult(evaluate(fixture));
  assert.equal(direct.status, 'pass');
  assert.deepEqual(direct.findings, []);
  assert.equal(direct.details.absenceOfCellProofPreventsPass, true);
  assert.equal(direct.details.verdictBlockedByMissingCellProof, false);
  assert.equal(direct.details.mergedCellCount, 2);
  assert.equal(direct.details.coveredSlotCount, 8);

  const cliRun = spawnSync(process.execPath, ['cli.mjs', 'table-grid-check', 'examples/table-grid-check.json'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 8000,
    windowsHide: true
  });
  assert.equal(cliRun.status, 0);
  const parsed = JSON.parse(cliRun.stdout);
  assert.equal(parsed.status, 'pass');
  assert.equal(parsed.tool, 'table-grid-check');
});

test('phantom columns, duplicate cells and conflicting span coverage fail with per-cell provenance', () => {
  const phantomAndOverlap = evaluate({
    schemaVersion: 1,
    expectedGrid: { rows: 2, cols: 2 },
    observedGrid: { rows: 2, cols: 3 },
    cells: [
      { id: 'c00', row: 0, col: 0, rowSpan: 1, colSpan: 2, provenance: 'tbl[0].raw[0]' },
      { id: 'c01-conflict', row: 0, col: 1, rowSpan: 2, colSpan: 1, provenance: 'tbl[0].raw[1]' },
      { id: 'c10', row: 1, col: 0, rowSpan: 1, colSpan: 1, provenance: 'tbl[0].raw[2]' },
      { id: 'c10-dup', row: 1, col: 0, rowSpan: 1, colSpan: 1, provenance: 'tbl[0].raw[3]' },
      { id: 'c-phantom', row: 0, col: 2, rowSpan: 1, colSpan: 1, provenance: 'tbl[0].raw[4]' }
    ]
  });

  assert.equal(phantomAndOverlap.status, 'fail');
  const codes = new Set(phantomAndOverlap.findings.map((f) => f.code));
  assert.ok(codes.has('PHANTOM_COLUMN'));
  assert.ok(codes.has('CONFLICTING_COVERAGE'));
  assert.ok(codes.has('DUPLICATE_CELL'));

  assert.equal(phantomAndOverlap.details.failingCells.length, 5);
  for (const failing of phantomAndOverlap.details.failingCells) {
    assert.equal(typeof failing.provenance, 'string');
    assert.ok(failing.provenance.startsWith('tbl[0].raw['));
    assert.ok(failing.codes.length > 0);
  }
});

test('absence of cell proof prevents pass and yields unknown unless definite failure exists', () => {
  const missingCells = evaluate({
    schemaVersion: 1,
    expectedGrid: { rows: 2, cols: 2 },
    observedGrid: { rows: 2, cols: 2 },
    cells: null
  });
  assert.equal(missingCells.status, 'unknown');
  assert.equal(missingCells.details.absenceOfCellProofPreventsPass, true);
  assert.equal(missingCells.details.verdictBlockedByMissingCellProof, true);
  assert.equal(missingCells.details.cellProofStatus, 'missing');
  assert.equal(missingCells.findings[0].code, 'MISSING_CELL_PROOF');

  const partialProof = evaluate({
    schemaVersion: 1,
    expectedGrid: { rows: 1, cols: 2 },
    cells: [
      { id: 'c0', row: 0, col: 0, provenance: 'tbl[0].c[0]' },
      { id: 'c1', proofPresent: false, provenance: 'tbl[0].c[1]' }
    ]
  });
  assert.equal(partialProof.status, 'unknown');
  assert.equal(partialProof.details.verdictBlockedByMissingCellProof, true);

  const missingCellsWithPhantomHeader = evaluate({
    schemaVersion: 1,
    expectedGrid: { rows: 2, cols: 2 },
    observedGrid: { rows: 2, cols: 4 },
    cells: null
  });
  assert.equal(missingCellsWithPhantomHeader.status, 'fail');
  assert.equal(missingCellsWithPhantomHeader.details.absenceOfCellProofPreventsPass, true);
});

test('dense uncovered slot fails and invalid structural inputs throw TypeError', () => {
  const denseGap = evaluate({
    schemaVersion: 1,
    expectedGrid: { rows: 2, cols: 2, allowSparse: false },
    cells: [
      { id: 'c00', row: 0, col: 0, provenance: 'tbl[0].c[0]' },
      { id: 'c01', row: 0, col: 1, provenance: 'tbl[0].c[1]' },
      { id: 'c10', row: 1, col: 0, provenance: 'tbl[0].c[2]' }
    ]
  });
  assert.equal(denseGap.status, 'fail');
  assert.equal(denseGap.findings[0].code, 'UNCOVERED_GRID_SLOTS');

  assert.throws(() => evaluate({ schemaVersion: 1, expectedGrid: { rows: 0, cols: 2 }, cells: [] }), TypeError);
  assert.throws(
    () =>
      evaluate({
        schemaVersion: 1,
        expectedGrid: { rows: 1, cols: 1 },
        cells: [{ id: 'c0', row: 0, col: 0, provenance: 'C:/unverified/path' }]
      }),
    TypeError
  );
  assert.throws(
    () =>
      evaluate({
        schemaVersion: 1,
        expectedGrid: { rows: 1, cols: 1 },
        cells: [{ id: 'c0', row: -1, col: 0, provenance: 'tbl[0].c[0]' }]
      }),
    TypeError
  );
});
