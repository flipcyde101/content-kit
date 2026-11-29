import { FixtureInputError } from '../contract.mjs';
export const description =
  'Compare layout, serializer and chunker reading order by stable IDs against intended order.';

export const usage =
  'Supply schemaVersion 1 JSON with intendedOrder, optional grid dimensions/cells, and stages {layout, serializer, chunker}.';

const STAGE_NAMES = ['layout', 'serializer', 'chunker'];
const TOP_LEVEL_KEYS = new Set(['schemaVersion', 'documentId', 'intendedOrder', 'grid', 'stages']);
const GRID_KEYS = new Set(['rows', 'cols', 'cells']);
const STAGE_OBJECT_KEYS = new Set(['chunks']);
const MAX_ITEMS = 1024;
const MAX_DIM = 64;
const SAFE_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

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

function parseStageOrder(rawStage, stageName) {
  if (rawStage === undefined || rawStage === null) {
    return null;
  }
  if (Array.isArray(rawStage)) {
    if (rawStage.length > MAX_ITEMS) {
      throw new FixtureInputError(`stages.${stageName} exceeds maximum item count.`);
    }
    return rawStage.map((id, idx) => validateSafeId(id, `stages.${stageName}[${idx}]`));
  }
  if (isPlainObject(rawStage)) {
    assertAllowedKeys(rawStage, STAGE_OBJECT_KEYS, `stages.${stageName}`);
    if (!Array.isArray(rawStage.chunks)) {
      throw new FixtureInputError(`stages.${stageName}.chunks must be an array of ID arrays.`);
    }
    const flattened = [];
    for (let c = 0; c < rawStage.chunks.length; c++) {
      const chunk = rawStage.chunks[c];
      if (!Array.isArray(chunk)) {
        throw new FixtureInputError(`stages.${stageName}.chunks[${c}] must be an array of IDs.`);
      }
      for (let j = 0; j < chunk.length; j++) {
        if (flattened.length >= MAX_ITEMS) {
          throw new FixtureInputError(`stages.${stageName} exceeds maximum item count.`);
        }
        flattened.push(validateSafeId(chunk[j], `stages.${stageName}.chunks[${c}][${j}]`));
      }
    }
    return flattened;
  }
  throw new FixtureInputError(`stages.${stageName} must be an array of IDs, a chunks object, or null.`);
}

function parseGrid(rawGrid, intendedOrder, intendedSet) {
  if (rawGrid === undefined || rawGrid === null) {
    return null;
  }
  if (!isPlainObject(rawGrid)) {
    throw new FixtureInputError('grid must be an object when provided.');
  }
  assertAllowedKeys(rawGrid, GRID_KEYS, 'grid');
  const { rows, cols, cells } = rawGrid;
  if (!Number.isInteger(rows) || rows < 1 || rows > MAX_DIM) {
    throw new FixtureInputError('grid.rows must be a bounded positive integer.');
  }
  if (!Number.isInteger(cols) || cols < 1 || cols > MAX_DIM) {
    throw new FixtureInputError('grid.cols must be a bounded positive integer.');
  }
  if (rows * cols > MAX_ITEMS) {
    throw new FixtureInputError('grid dimensions exceed maximum item count.');
  }

  let matrix;
  if (cells === undefined) {
    if (rows * cols !== intendedOrder.length) {
      throw new FixtureInputError('grid.rows * grid.cols must match intendedOrder length when grid.cells is omitted.');
    }
    matrix = [];
    for (let r = 0; r < rows; r++) {
      matrix.push(intendedOrder.slice(r * cols, (r + 1) * cols));
    }
  } else {
    if (!Array.isArray(cells) || cells.length !== rows) {
      throw new FixtureInputError('grid.cells must have length equal to grid.rows.');
    }
    const seen = new Set();
    matrix = [];
    for (let r = 0; r < rows; r++) {
      const row = cells[r];
      if (!Array.isArray(row) || row.length !== cols) {
        throw new FixtureInputError(`grid.cells[${r}] must have length equal to grid.cols.`);
      }
      const parsedRow = [];
      for (let c = 0; c < cols; c++) {
        const id = validateSafeId(row[c], `grid.cells[${r}][${c}]`);
        if (!intendedSet.has(id) || seen.has(id)) {
          throw new FixtureInputError('grid.cells must contain the exact unique IDs from intendedOrder.');
        }
        seen.add(id);
        parsedRow.push(id);
      }
      matrix.push(parsedRow);
    }
    if (seen.size !== intendedOrder.length) {
      throw new FixtureInputError('grid.cells must cover every ID in intendedOrder.');
    }
  }

  const rowMajorOrder = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      rowMajorOrder.push(matrix[r][c]);
    }
  }
  const columnMajorOrder = [];
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      columnMajorOrder.push(matrix[r][c]);
    }
  }

  return { rows, cols, rowMajorOrder, columnMajorOrder };
}

function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function classifyPattern(order, intendedOrder, gridInfo) {
  if (gridInfo) {
    const distinctAxes = !arraysEqual(gridInfo.rowMajorOrder, gridInfo.columnMajorOrder);
    if (arraysEqual(order, gridInfo.rowMajorOrder)) return 'row-major';
    if (distinctAxes && arraysEqual(order, gridInfo.columnMajorOrder)) return 'column-major';
    return arraysEqual(order, intendedOrder) ? 'intended' : 'custom-order';
  }
  return arraysEqual(order, intendedOrder) ? 'intended' : 'reordered';
}

function compareOrders(fromName, fromOrder, toName, toOrder, intendedOrder, intendedSet, gridInfo) {
  const counts = new Map();
  const duplicateIds = [];
  const unexpectedIds = [];
  for (const id of toOrder) {
    const next = (counts.get(id) ?? 0) + 1;
    counts.set(id, next);
    if (next === 2) duplicateIds.push(id);
    if (!intendedSet.has(id) && next === 1) unexpectedIds.push(id);
  }
  const missingIds = intendedOrder.filter((id) => !counts.has(id));

  let firstMismatchIndex = null;
  const maxLen = Math.max(fromOrder.length, toOrder.length);
  for (let i = 0; i < maxLen; i++) {
    if (fromOrder[i] !== toOrder[i]) {
      firstMismatchIndex = i;
      break;
    }
  }

  const matches =
    firstMismatchIndex === null &&
    missingIds.length === 0 &&
    duplicateIds.length === 0 &&
    unexpectedIds.length === 0;

  const fromPattern = classifyPattern(fromOrder, intendedOrder, gridInfo);
  const toPattern = classifyPattern(toOrder, intendedOrder, gridInfo);

  let transition = 'preserved';
  if (!matches) {
    if (missingIds.length > 0 || duplicateIds.length > 0 || unexpectedIds.length > 0) {
      transition = 'item-set-mismatch';
    } else if (fromPattern === 'row-major' && toPattern === 'column-major') {
      transition = 'row-major-to-column-major';
    } else if (fromPattern === 'column-major' && toPattern === 'row-major') {
      transition = 'column-major-to-row-major';
    } else {
      transition = 'reordered';
    }
  }

  return {
    from: fromName,
    to: toName,
    matches,
    fromPattern,
    toPattern,
    transition,
    firstMismatchIndex,
    expectedId: firstMismatchIndex !== null ? (fromOrder[firstMismatchIndex] ?? null) : null,
    observedId: firstMismatchIndex !== null ? (toOrder[firstMismatchIndex] ?? null) : null,
    missingIds,
    duplicateIds,
    unexpectedIds
  };
}

export function evaluate(input) {
  if (!isPlainObject(input)) {
    throw new FixtureInputError('Input must be a plain JSON object.');
  }
  if (input.schemaVersion !== 1) {
    throw new FixtureInputError('schemaVersion must be 1.');
  }
  assertAllowedKeys(input, TOP_LEVEL_KEYS, 'document-reading-order input');

  const documentId =
    input.documentId === undefined ? null : validateSafeId(input.documentId, 'documentId');

  if (!Array.isArray(input.intendedOrder) || input.intendedOrder.length === 0 || input.intendedOrder.length > MAX_ITEMS) {
    throw new FixtureInputError('intendedOrder must be a non-empty array of unique item IDs.');
  }
  const intendedSet = new Set();
  const intendedOrder = input.intendedOrder.map((id, idx) => {
    const safe = validateSafeId(id, `intendedOrder[${idx}]`);
    if (intendedSet.has(safe)) {
      throw new FixtureInputError('intendedOrder must not contain duplicate item IDs.');
    }
    intendedSet.add(safe);
    return safe;
  });

  const gridInfo = parseGrid(input.grid, intendedOrder, intendedSet);

  if (!isPlainObject(input.stages)) {
    throw new FixtureInputError('stages must be an object containing layout, serializer or chunker entries.');
  }
  assertAllowedKeys(input.stages, new Set(STAGE_NAMES), 'stages');

  const stageOrders = {};
  const presentStages = [];
  const missingStages = [];
  for (const stage of STAGE_NAMES) {
    const parsed = parseStageOrder(input.stages[stage], stage);
    stageOrders[stage] = parsed;
    if (parsed === null) {
      missingStages.push(stage);
    } else {
      presentStages.push(stage);
    }
  }

  const orderedSources = [
    ['intended', intendedOrder],
    ...presentStages.map((stage) => [stage, stageOrders[stage]])
  ];
  const possibleComparisons = [];
  for (let i = 0; i < orderedSources.length; i++) {
    for (let j = i + 1; j < orderedSources.length; j++) {
      const [fromName, fromOrder] = orderedSources[i];
      const [toName, toOrder] = orderedSources[j];
      const cmp = compareOrders(fromName, fromOrder, toName, toOrder, intendedOrder, intendedSet, gridInfo);
      possibleComparisons.push({
        pair: `${fromName}->${toName}`,
        from: cmp.from,
        to: cmp.to,
        matches: cmp.matches,
        transition: cmp.transition,
        firstMismatchIndex: cmp.firstMismatchIndex,
        expectedId: cmp.expectedId,
        observedId: cmp.observedId
      });
    }
  }

  const findings = [];
  const stageSummaries = {};
  let earliestDivergence = null;
  let earliestDivergenceKnown = false;
  let candidateDivergenceStages = [];
  let definiteFailure = false;

  let lastPresentName = 'intended';
  let lastPresentOrder = intendedOrder;
  const missingSinceLastMatch = [];
  let divergenceHandled = false;

  for (const stage of STAGE_NAMES) {
    const currentOrder = stageOrders[stage];
    if (currentOrder === null) {
      stageSummaries[stage] = {
        present: false,
        pattern: null,
        matchesIntended: null
      };
      if (!divergenceHandled) {
        missingSinceLastMatch.push(stage);
      }
      findings.push({
        code: 'MISSING_STAGE_EVIDENCE',
        path: `stages.${stage}`,
        message: `Captured item order for ${stage} is absent.`
      });
      continue;
    }

    const vsIntended = compareOrders(
      'intended',
      intendedOrder,
      stage,
      currentOrder,
      intendedOrder,
      intendedSet,
      gridInfo
    );
    const vsPrevious = compareOrders(
      lastPresentName,
      lastPresentOrder,
      stage,
      currentOrder,
      intendedOrder,
      intendedSet,
      gridInfo
    );

    stageSummaries[stage] = {
      present: true,
      itemCount: currentOrder.length,
      pattern: vsIntended.toPattern,
      matchesIntended: vsIntended.matches,
      transitionFromPreviousPresent: vsPrevious.transition
    };

    if (!vsIntended.matches && !divergenceHandled) {
      divergenceHandled = true;
      if (missingSinceLastMatch.length === 0) {
        definiteFailure = true;
        earliestDivergenceKnown = true;
        earliestDivergence = {
          stage,
          previousStage: lastPresentName,
          transition: vsPrevious.transition,
          firstMismatchIndex: vsPrevious.firstMismatchIndex,
          expectedId: vsPrevious.expectedId,
          observedId: vsPrevious.observedId,
          missingIds: vsIntended.missingIds,
          duplicateIds: vsIntended.duplicateIds,
          unexpectedIds: vsIntended.unexpectedIds
        };

        if (vsPrevious.transition === 'row-major-to-column-major') {
          findings.push({
            code: 'ROW_TO_COLUMN_MAJOR_DIVERGENCE',
            path: `stages.${stage}`,
            message: `Stage ${stage} is the first stage changing row-major order to column-major at index ${vsPrevious.firstMismatchIndex} (expected ${vsPrevious.expectedId}, observed ${vsPrevious.observedId}).`
          });
        } else if (vsPrevious.transition === 'item-set-mismatch') {
          findings.push({
            code: 'STAGE_ITEM_SET_MISMATCH',
            path: `stages.${stage}`,
            message: `Stage ${stage} alters the captured item ID set relative to ${lastPresentName}.`
          });
        } else {
          findings.push({
            code: 'STAGE_ORDER_DIVERGENCE',
            path: `stages.${stage}`,
            message: `Stage ${stage} is the first stage diverging from ${lastPresentName} order at index ${vsPrevious.firstMismatchIndex} (expected ${vsPrevious.expectedId}, observed ${vsPrevious.observedId}).`
          });
        }
      } else {
        earliestDivergenceKnown = false;
        candidateDivergenceStages = [...missingSinceLastMatch, stage];
        const remainingPairs = possibleComparisons.map((c) => c.pair).join(', ');
        findings.push({
          code: 'EARLIEST_DIVERGENCE_UNKNOWN',
          path: `stages.${stage}`,
          message: `Order diverges by ${stage}, but missing intervening stage evidence (${missingSinceLastMatch.join(', ')}) prevents identifying the earliest diverging stage. Remaining comparisons: ${remainingPairs}.`
        });
      }
    }

    lastPresentName = stage;
    lastPresentOrder = currentOrder;
  }

  let status;
  if (definiteFailure) {
    status = 'fail';
  } else if (missingStages.length > 0) {
    status = 'unknown';
  } else {
    status = 'pass';
    earliestDivergenceKnown = true;
  }

  return {
    status,
    findings,
    details: {
      documentId,
      intendedPattern: classifyPattern(intendedOrder, intendedOrder, gridInfo),
      grid: gridInfo ? { rows: gridInfo.rows, cols: gridInfo.cols } : null,
      presentStages,
      missingStages,
      earliestDivergenceKnown,
      earliestDivergence,
      candidateDivergenceStages,
      stageSummaries,
      possibleComparisons
    }
  };
}
