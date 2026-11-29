import { FixtureInputError } from '../contract.mjs';
export const description =
  'Validate extracted table cell coordinates, spans, coverage and provenance against an expected bounded grid.';

export const usage =
  'Supply schemaVersion 1 JSON with expectedGrid {rows, cols, allowSparse?, emptySlots?} and per-cell coordinates/spans with provenance.';

const TOP_LEVEL_KEYS = new Set(['schemaVersion', 'tableId', 'expectedGrid', 'observedGrid', 'cells']);
const EXPECTED_GRID_KEYS = new Set(['rows', 'cols', 'allowSparse', 'emptySlots', 'expectedCells']);
const OBSERVED_GRID_KEYS = new Set(['rows', 'cols']);
const SLOT_KEYS = new Set(['row', 'col']);
const EXPECTED_CELL_KEYS = new Set(['id', 'row', 'col', 'rowSpan', 'colSpan']);
const CELL_KEYS = new Set(['id', 'row', 'col', 'rowSpan', 'colSpan', 'provenance', 'proofPresent']);

const MAX_GRID_DIM = 256;
const MAX_OBSERVED_INDEX = 1024;
const MAX_CELLS = 4096;
const SAFE_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const SAFE_PROVENANCE_RE = /^[A-Za-z0-9_.\-[\]:#]{1,128}$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertAllowedKeys(obj, allowed, label) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new FixtureInputError(`Unsupported field in ${label}.`);
    }
  }
}

function validateSafeId(value, label) {
  if (typeof value !== 'string' || !SAFE_ID_RE.test(value) || value.includes('..') || value.includes('://')) {
    throw new FixtureInputError(`${label} must be a safe non-empty identifier string.`);
  }
  return value;
}

function validateProvenance(value, label) {
  if (
    typeof value !== 'string' ||
    !SAFE_PROVENANCE_RE.test(value) ||
    value.includes('..') ||
    /^[A-Za-z]:/.test(value)
  ) {
    throw new FixtureInputError(`${label} must be a non-empty relative provenance path.`);
  }
  return value;
}

function parseExpectedGrid(raw) {
  if (!isPlainObject(raw)) {
    throw new FixtureInputError('expectedGrid must be a plain object.');
  }
  assertAllowedKeys(raw, EXPECTED_GRID_KEYS, 'expectedGrid');

  const { rows, cols } = raw;
  if (!Number.isInteger(rows) || rows < 1 || rows > MAX_GRID_DIM) {
    throw new FixtureInputError('expectedGrid.rows must be an integer between 1 and 256.');
  }
  if (!Number.isInteger(cols) || cols < 1 || cols > MAX_GRID_DIM) {
    throw new FixtureInputError('expectedGrid.cols must be an integer between 1 and 256.');
  }
  if (raw.allowSparse !== undefined && typeof raw.allowSparse !== 'boolean') {
    throw new FixtureInputError('expectedGrid.allowSparse must be a boolean when provided.');
  }

  let emptySlotKeys = null;
  if (raw.emptySlots !== undefined) {
    if (!Array.isArray(raw.emptySlots) || raw.emptySlots.length > rows * cols) {
      throw new FixtureInputError('expectedGrid.emptySlots must be a bounded array of {row, col} objects.');
    }
    if (raw.allowSparse === false && raw.emptySlots.length > 0) {
      throw new FixtureInputError('expectedGrid.emptySlots cannot be non-empty when allowSparse is false.');
    }
    emptySlotKeys = new Set();
    for (let i = 0; i < raw.emptySlots.length; i++) {
      const slot = raw.emptySlots[i];
      if (!isPlainObject(slot)) {
        throw new FixtureInputError(`expectedGrid.emptySlots[${i}] must be a {row, col} object.`);
      }
      assertAllowedKeys(slot, SLOT_KEYS, `expectedGrid.emptySlots[${i}]`);
      if (!Number.isInteger(slot.row) || slot.row < 0 || slot.row >= rows) {
        throw new FixtureInputError(`expectedGrid.emptySlots[${i}].row must be within expectedGrid.rows.`);
      }
      if (!Number.isInteger(slot.col) || slot.col < 0 || slot.col >= cols) {
        throw new FixtureInputError(`expectedGrid.emptySlots[${i}].col must be within expectedGrid.cols.`);
      }
      const key = `${slot.row},${slot.col}`;
      if (emptySlotKeys.has(key)) {
        throw new FixtureInputError(`expectedGrid.emptySlots[${i}] duplicates an earlier slot.`);
      }
      emptySlotKeys.add(key);
    }
  }

  let expectedCells = null;
  if (raw.expectedCells !== undefined) {
    if (!Array.isArray(raw.expectedCells) || raw.expectedCells.length > rows * cols) {
      throw new FixtureInputError('expectedGrid.expectedCells must be a bounded array.');
    }
    const seenAnchors = new Set();
    expectedCells = raw.expectedCells.map((cell, i) => {
      if (!isPlainObject(cell)) {
        throw new FixtureInputError(`expectedGrid.expectedCells[${i}] must be an object.`);
      }
      assertAllowedKeys(cell, EXPECTED_CELL_KEYS, `expectedGrid.expectedCells[${i}]`);
      const id = cell.id === undefined ? null : validateSafeId(cell.id, `expectedGrid.expectedCells[${i}].id`);
      const rowSpan = cell.rowSpan ?? 1;
      const colSpan = cell.colSpan ?? 1;
      if (!Number.isInteger(cell.row) || cell.row < 0 || cell.row >= rows) {
        throw new FixtureInputError(`expectedGrid.expectedCells[${i}].row must be within expectedGrid.rows.`);
      }
      if (!Number.isInteger(cell.col) || cell.col < 0 || cell.col >= cols) {
        throw new FixtureInputError(`expectedGrid.expectedCells[${i}].col must be within expectedGrid.cols.`);
      }
      if (!Number.isInteger(rowSpan) || rowSpan < 1 || cell.row + rowSpan > rows) {
        throw new FixtureInputError(`expectedGrid.expectedCells[${i}].rowSpan must stay within expectedGrid.rows.`);
      }
      if (!Number.isInteger(colSpan) || colSpan < 1 || cell.col + colSpan > cols) {
        throw new FixtureInputError(`expectedGrid.expectedCells[${i}].colSpan must stay within expectedGrid.cols.`);
      }
      const anchor = `${cell.row},${cell.col}`;
      if (seenAnchors.has(anchor)) {
        throw new FixtureInputError(`expectedGrid.expectedCells[${i}] duplicates anchor (${anchor}).`);
      }
      seenAnchors.add(anchor);
      return { id, row: cell.row, col: cell.col, rowSpan, colSpan };
    });
  }

  const allowSparse = raw.allowSparse ?? (emptySlotKeys !== null && emptySlotKeys.size > 0);
  return { rows, cols, allowSparse, emptySlotKeys, expectedCells };
}

function parseObservedGrid(raw) {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (!isPlainObject(raw)) {
    throw new FixtureInputError('observedGrid must be a plain object or null.');
  }
  assertAllowedKeys(raw, OBSERVED_GRID_KEYS, 'observedGrid');
  if (!Number.isInteger(raw.rows) || raw.rows < 0 || raw.rows > MAX_OBSERVED_INDEX) {
    throw new FixtureInputError('observedGrid.rows must be a bounded non-negative integer.');
  }
  if (!Number.isInteger(raw.cols) || raw.cols < 0 || raw.cols > MAX_OBSERVED_INDEX) {
    throw new FixtureInputError('observedGrid.cols must be a bounded non-negative integer.');
  }
  return { rows: raw.rows, cols: raw.cols };
}

function parseCells(raw) {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (!Array.isArray(raw) || raw.length > MAX_CELLS) {
    throw new FixtureInputError('cells must be a bounded array of cell records or null.');
  }
  return raw.map((item, idx) => {
    if (!isPlainObject(item)) {
      throw new FixtureInputError(`cells[${idx}] must be a plain object.`);
    }
    assertAllowedKeys(item, CELL_KEYS, `cells[${idx}]`);
    const id = validateSafeId(item.id, `cells[${idx}].id`);
    const provenance = validateProvenance(item.provenance, `cells[${idx}].provenance`);
    const proofPresent = item.proofPresent ?? true;
    if (typeof proofPresent !== 'boolean') {
      throw new FixtureInputError(`cells[${idx}].proofPresent must be a boolean.`);
    }

    if (!proofPresent) {
      if (item.row !== undefined && item.row !== null) {
        throw new FixtureInputError(`cells[${idx}].row must be omitted or null when proofPresent is false.`);
      }
      if (item.col !== undefined && item.col !== null) {
        throw new FixtureInputError(`cells[${idx}].col must be omitted or null when proofPresent is false.`);
      }
      return { index: idx, id, provenance, proofPresent: false, row: null, col: null, rowSpan: null, colSpan: null };
    }

    if (!Number.isInteger(item.row) || item.row < 0 || item.row > MAX_OBSERVED_INDEX) {
      throw new FixtureInputError(`cells[${idx}].row must be a bounded non-negative integer.`);
    }
    if (!Number.isInteger(item.col) || item.col < 0 || item.col > MAX_OBSERVED_INDEX) {
      throw new FixtureInputError(`cells[${idx}].col must be a bounded non-negative integer.`);
    }
    const rowSpan = item.rowSpan ?? 1;
    const colSpan = item.colSpan ?? 1;
    if (!Number.isInteger(rowSpan) || rowSpan < 1 || rowSpan > MAX_GRID_DIM) {
      throw new FixtureInputError(`cells[${idx}].rowSpan must be an integer between 1 and 256.`);
    }
    if (!Number.isInteger(colSpan) || colSpan < 1 || colSpan > MAX_GRID_DIM) {
      throw new FixtureInputError(`cells[${idx}].colSpan must be an integer between 1 and 256.`);
    }

    return {
      index: idx,
      id,
      provenance,
      proofPresent: true,
      row: item.row,
      col: item.col,
      rowSpan,
      colSpan
    };
  });
}

export function evaluate(input) {
  if (!isPlainObject(input)) {
    throw new FixtureInputError('Input must be a plain JSON object.');
  }
  if (input.schemaVersion !== 1) {
    throw new FixtureInputError('schemaVersion must be 1.');
  }
  assertAllowedKeys(input, TOP_LEVEL_KEYS, 'table-grid-check input');

  const tableId = input.tableId === undefined ? null : validateSafeId(input.tableId, 'tableId');
  const expectedGrid = parseExpectedGrid(input.expectedGrid);
  const observedGrid = parseObservedGrid(input.observedGrid);
  const cells = parseCells(input.cells);

  const findings = [];
  const failingCellMap = new Map();
  let definiteFailure = false;
  let missingCellProof = false;

  function failCell(cell, code, reason) {
    definiteFailure = true;
    const fixturePath = `cells[${cell.index}]`;
    let record = failingCellMap.get(cell.index);
    if (!record) {
      record = {
        cellIndex: cell.index,
        id: cell.id,
        fixturePath,
        provenance: cell.provenance,
        codes: []
      };
      failingCellMap.set(cell.index, record);
    }
    if (!record.codes.includes(code)) {
      record.codes.push(code);
    }
    findings.push({
      code,
      path: fixturePath,
      message: `${reason} (cell ${cell.id}, provenance ${cell.provenance}).`
    });
  }

  if (observedGrid !== null) {
    if (observedGrid.cols > expectedGrid.cols) {
      definiteFailure = true;
      findings.push({
        code: 'PHANTOM_COLUMN',
        path: 'observedGrid.cols',
        message: `Observed column count ${observedGrid.cols} exceeds expected ${expectedGrid.cols}.`
      });
    } else if (observedGrid.cols < expectedGrid.cols) {
      definiteFailure = true;
      findings.push({
        code: 'COLUMN_COUNT_MISMATCH',
        path: 'observedGrid.cols',
        message: `Observed column count ${observedGrid.cols} is smaller than expected ${expectedGrid.cols}.`
      });
    }
    if (observedGrid.rows !== expectedGrid.rows) {
      definiteFailure = true;
      findings.push({
        code: 'ROW_COUNT_MISMATCH',
        path: 'observedGrid.rows',
        message: `Observed row count ${observedGrid.rows} does not match expected ${expectedGrid.rows}.`
      });
    }
  }

  const totalSlots = expectedGrid.rows * expectedGrid.cols;
  let coveredSlotCount = 0;
  let mergedCellCount = 0;
  const conflictingSlots = [];
  const uncoveredSlots = [];
  let cellProofStatus = 'complete';

  if (cells === null) {
    missingCellProof = true;
    cellProofStatus = 'missing';
    findings.push({
      code: 'MISSING_CELL_PROOF',
      path: 'cells',
      message: 'Per-cell coordinate and span proof is absent; absence of cell proof prevents pass.'
    });
  } else if (
    cells.length === 0 &&
    expectedGrid.allowSparse &&
    (expectedGrid.emptySlotKeys === null || expectedGrid.emptySlotKeys.size < totalSlots)
  ) {
    missingCellProof = true;
    cellProofStatus = 'missing';
    findings.push({
      code: 'MISSING_CELL_PROOF',
      path: 'cells',
      message: 'Cell list is empty without full empty-slot proof; absence of cell proof prevents pass.'
    });
  } else {
    const coverage = Array.from({ length: expectedGrid.rows }, () =>
      Array.from({ length: expectedGrid.cols }, () => [])
    );
    const seenIds = new Map();
    const seenAnchors = new Map();

    for (const cell of cells) {
      const priorById = seenIds.get(cell.id);
      if (priorById !== undefined) {
        failCell(priorById, 'DUPLICATE_CELL_ID', `Duplicate cell ID ${cell.id}`);
        failCell(cell, 'DUPLICATE_CELL_ID', `Duplicate cell ID ${cell.id}`);
      } else {
        seenIds.set(cell.id, cell);
      }

      if (!cell.proofPresent) {
        missingCellProof = true;
        cellProofStatus = 'partial';
        findings.push({
          code: 'MISSING_CELL_PROOF',
          path: `cells[${cell.index}]`,
          message: `Coordinate proof is absent for cell ${cell.id} (provenance ${cell.provenance}); absence of cell proof prevents pass.`
        });
        continue;
      }

      if (cell.rowSpan > 1 || cell.colSpan > 1) {
        mergedCellCount++;
      }

      const anchorKey = `${cell.row},${cell.col}`;
      const priorAtAnchor = seenAnchors.get(anchorKey);
      if (priorAtAnchor !== undefined) {
        failCell(priorAtAnchor, 'DUPLICATE_CELL', `Duplicate cell anchored at (${cell.row}, ${cell.col})`);
        failCell(cell, 'DUPLICATE_CELL', `Duplicate cell anchored at (${cell.row}, ${cell.col})`);
      } else {
        seenAnchors.set(anchorKey, cell);
      }

      if (cell.col >= expectedGrid.cols || cell.col + cell.colSpan > expectedGrid.cols) {
        failCell(
          cell,
          'PHANTOM_COLUMN',
          `Cell column span [${cell.col}..${cell.col + cell.colSpan - 1}] exceeds expected column bound 0..${expectedGrid.cols - 1}`
        );
      }
      if (cell.row >= expectedGrid.rows || cell.row + cell.rowSpan > expectedGrid.rows) {
        failCell(
          cell,
          'ROW_OUT_OF_BOUNDS',
          `Cell row span [${cell.row}..${cell.row + cell.rowSpan - 1}] exceeds expected row bound 0..${expectedGrid.rows - 1}`
        );
      }

      const rEnd = Math.min(expectedGrid.rows, cell.row + cell.rowSpan);
      const cEnd = Math.min(expectedGrid.cols, cell.col + cell.colSpan);
      for (let r = cell.row; r < rEnd; r++) {
        for (let c = cell.col; c < cEnd; c++) {
          coverage[r][c].push(cell);
        }
      }
    }

    for (let r = 0; r < expectedGrid.rows; r++) {
      for (let c = 0; c < expectedGrid.cols; c++) {
        const occupants = coverage[r][c];
        const slotKey = `${r},${c}`;
        if (occupants.length > 0) {
          coveredSlotCount++;
        }
        if (occupants.length > 1) {
          conflictingSlots.push({
            row: r,
            col: c,
            cellIds: occupants.map((o) => o.id),
            provenances: occupants.map((o) => o.provenance)
          });
          for (const occupant of occupants) {
            failCell(occupant, 'CONFLICTING_COVERAGE', `Conflicting span coverage at grid slot (${r}, ${c})`);
          }
        }
        if (expectedGrid.emptySlotKeys !== null && expectedGrid.emptySlotKeys.has(slotKey) && occupants.length > 0) {
          for (const occupant of occupants) {
            failCell(
              occupant,
              'UNEXPECTED_SPARSE_FILL',
              `Cell covers declared sparse empty slot (${r}, ${c})`
            );
          }
        }
        if (occupants.length === 0) {
          const allowedEmpty =
            expectedGrid.emptySlotKeys !== null
              ? expectedGrid.emptySlotKeys.has(slotKey)
              : expectedGrid.allowSparse;
          if (!allowedEmpty) {
            uncoveredSlots.push({ row: r, col: c });
          }
        }
      }
    }

    if (uncoveredSlots.length > 0 && !missingCellProof) {
      definiteFailure = true;
      const first = uncoveredSlots[0];
      findings.push({
        code: 'UNCOVERED_GRID_SLOTS',
        path: 'expectedGrid',
        message: `${uncoveredSlots.length} expected grid slot(s) lack cell coverage, starting at (${first.row}, ${first.col}).`
      });
    }

    if (expectedGrid.expectedCells !== null && !missingCellProof) {
      for (let i = 0; i < expectedGrid.expectedCells.length; i++) {
        const exp = expectedGrid.expectedCells[i];
        const match = seenAnchors.get(`${exp.row},${exp.col}`);
        if (!match) {
          definiteFailure = true;
          findings.push({
            code: 'MISSING_EXPECTED_CELL',
            path: `expectedGrid.expectedCells[${i}]`,
            message: `Expected cell at (${exp.row}, ${exp.col}) was not extracted.`
          });
        } else if (
          match.rowSpan !== exp.rowSpan ||
          match.colSpan !== exp.colSpan ||
          (exp.id !== null && match.id !== exp.id)
        ) {
          failCell(
            match,
            'CELL_SPAN_MISMATCH',
            `Extracted cell at (${exp.row}, ${exp.col}) has span ${match.rowSpan}x${match.colSpan} instead of expected ${exp.rowSpan}x${exp.colSpan}`
          );
        }
      }
    }
  }

  const failingCells = [...failingCellMap.values()].sort((a, b) => a.cellIndex - b.cellIndex);
  let status;
  if (definiteFailure) {
    status = 'fail';
  } else if (missingCellProof) {
    status = 'unknown';
  } else {
    status = 'pass';
  }

  return {
    status,
    findings,
    details: {
      tableId,
      expectedGrid: {
        rows: expectedGrid.rows,
        cols: expectedGrid.cols,
        allowSparse: expectedGrid.allowSparse
      },
      observedGrid,
      cellProofStatus,
      absenceOfCellProofPreventsPass: true,
      verdictBlockedByMissingCellProof: !definiteFailure && missingCellProof,
      totalSlots,
      coveredSlotCount,
      mergedCellCount,
      conflictingSlots,
      uncoveredSlotCount: uncoveredSlots.length,
      failingCells
    }
  };
}
