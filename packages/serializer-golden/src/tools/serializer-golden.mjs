import { FixtureInputError } from '../contract.mjs';
// Tool 19: serializer-golden
// Compares synthetic Docling sample plain-text and Markdown outputs against
// explicit goldens under a declared Markdown dialect and plain-text pipe rule.
// Verifies literal pipe and punctuation preservation in plain text, escaped
// internal pipes and exact column boundaries in Markdown, and format/line findings.
//
// Schema (schemaVersion: 1):
//   document: {
//     id: string,
//     table: {
//       columns: integer >= 1,
//       headers: string[],
//       rows: string[][]
//     }
//   }
//   rules: {
//     markdownDialect: 'gfm-pipe-escaped' | 'gfm-html-entity-pipe',
//     textPipeRule: 'preserve-literal' | 'proposed-tab-delimited',
//     ruleStatus: 'confirmed' | 'proposed'
//   }
//   goldens: {text: string, markdown: string}
//   outputs: {text: string | null, markdown: string | null}

export const id = '19';
export const name = 'serializer-golden';
export const description = 'Compare synthetic Docling plain-text and Markdown table outputs against goldens under a declared dialect rule.';

const MARKDOWN_DIALECTS = new Set(['gfm-pipe-escaped', 'gfm-html-entity-pipe']);
const TEXT_PIPE_RULES = new Set(['preserve-literal', 'proposed-tab-delimited']);
const RULE_STATUSES = new Set(['confirmed', 'proposed']);

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const FORBIDDEN_RAW_KEYS = new Set([
  'rawlog', 'rawlogs', 'stdout', 'stderr', 'transcript', 'secret', 'secrets',
  'token', 'password', 'credentials', 'apikey', 'privatekey', 'cookie'
]);
const SECRET_PATTERNS = [
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bBearer\s+[A-Za-z0-9._-]{16,}/i,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/
];
const LIVE_TARGET_RE = /^(?:https?|wss?|ftp|file):\/\//i;
const ABS_PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\|\/(?:Users|home|etc|var|opt|root|tmp)\b)/;
const CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function scanObjectTree(value, path, depth = 0) {
  if (depth > 10) throw new FixtureInputError(`${path} exceeds maximum nesting depth`);
  if (typeof value === 'string') {
    if (value.length > 65536 || CONTROL_RE.test(value)) {
      throw new FixtureInputError(`${path} must be a bounded string without control characters`);
    }
    if (SECRET_PATTERNS.some((re) => re.test(value)) || LIVE_TARGET_RE.test(value) || ABS_PATH_RE.test(value)) {
      throw new FixtureInputError(`${path} contains forbidden credential, live target, or path`);
    }
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 500) throw new FixtureInputError(`${path} exceeds maximum array length`);
    for (let i = 0; i < value.length; i += 1) {
      scanObjectTree(value[i], `${path}[${i}]`, depth + 1);
    }
    return;
  }
  if (value !== null && typeof value === 'object') {
    if (!isPlainObject(value)) throw new FixtureInputError(`${path} must be a plain object`);
    const keys = Object.getOwnPropertyNames(value);
    if (keys.length > 32) throw new FixtureInputError(`${path} has too many fields`);
    for (const key of keys) {
      if (DANGEROUS_KEYS.has(key)) throw new FixtureInputError(`${path}.${key} is not permitted`);
      if (FORBIDDEN_RAW_KEYS.has(key.toLowerCase())) {
        throw new FixtureInputError(`${path}.${key} contains forbidden raw or credential field`);
      }
      scanObjectTree(value[key], `${path}.${key}`, depth + 1);
    }
  }
}

/**
 * Split a single GFM pipe-table row on unescaped '|' characters only.
 */
export function parseMarkdownTableRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|') || trimmed.length < 2) {
    return null;
  }
  const cells = [];
  let current = '';
  // Strip outer leading '|' and scan up to final trailing '|', unless that trailing '|' is escaped.
  for (let i = 1; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < trimmed.length) {
      current += ch + trimmed[i + 1];
      i += 1;
      continue;
    }
    if (ch === '|') {
      if (i === trimmed.length - 1) {
        cells.push(current.trim());
        return cells;
      }
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  // Trailing '|' was escaped, so row is malformed / unterminated.
  cells.push(current.trim());
  return { malformedTrailingPipe: true, cells };
}

function firstDiffLocation(actual, expected) {
  const actualLines = actual.split('\n');
  const expectedLines = expected.split('\n');
  const maxLines = Math.max(actualLines.length, expectedLines.length);
  for (let i = 0; i < maxLines; i += 1) {
    const a = actualLines[i];
    const b = expectedLines[i];
    if (a !== b) {
      if (a === undefined || b === undefined) {
        return { line: i + 1, column: 1 };
      }
      const minLen = Math.min(a.length, b.length);
      let col = 1;
      while (col <= minLen && a[col - 1] === b[col - 1]) col += 1;
      return { line: i + 1, column: col };
    }
  }
  return null;
}

function findLineContaining(lines, needle) {
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].includes(needle)) return i + 1;
  }
  return 1;
}

function parseDocument(doc) {
  if (!isPlainObject(doc)) throw new FixtureInputError('document must be an object');
  if (typeof doc.id !== 'string' || doc.id.trim().length === 0 || doc.id.length > 128) {
    throw new FixtureInputError('document.id must be a non-empty string');
  }
  if (!isPlainObject(doc.table)) throw new FixtureInputError('document.table must be an object');
  const columns = doc.table.columns;
  if (!Number.isInteger(columns) || columns < 1 || columns > 32) {
    throw new FixtureInputError('document.table.columns must be a positive integer');
  }
  if (!Array.isArray(doc.table.headers) || doc.table.headers.length !== columns) {
    throw new FixtureInputError('document.table.headers must match document.table.columns');
  }
  const headers = doc.table.headers.map((h, i) => {
    if (typeof h !== 'string') throw new FixtureInputError(`document.table.headers[${i}] must be a string`);
    return h;
  });
  if (!Array.isArray(doc.table.rows) || doc.table.rows.length === 0) {
    throw new FixtureInputError('document.table.rows must be a non-empty array');
  }
  const rows = doc.table.rows.map((row, rIdx) => {
    if (!Array.isArray(row) || row.length !== columns) {
      throw new FixtureInputError(`document.table.rows[${rIdx}] must have ${columns} cells`);
    }
    return row.map((cell, cIdx) => {
      if (typeof cell !== 'string') {
        throw new FixtureInputError(`document.table.rows[${rIdx}][${cIdx}] must be a string`);
      }
      return cell;
    });
  });
  return { id: doc.id, columns, headers, rows };
}

function parseRules(rules) {
  if (!isPlainObject(rules)) throw new FixtureInputError('rules must be an object');
  if (typeof rules.markdownDialect !== 'string' || !MARKDOWN_DIALECTS.has(rules.markdownDialect)) {
    throw new FixtureInputError('rules.markdownDialect must be gfm-pipe-escaped or gfm-html-entity-pipe');
  }
  if (typeof rules.textPipeRule !== 'string' || !TEXT_PIPE_RULES.has(rules.textPipeRule)) {
    throw new FixtureInputError('rules.textPipeRule must be preserve-literal or proposed-tab-delimited');
  }
  if (typeof rules.ruleStatus !== 'string' || !RULE_STATUSES.has(rules.ruleStatus)) {
    throw new FixtureInputError('rules.ruleStatus must be confirmed or proposed');
  }
  return {
    markdownDialect: rules.markdownDialect,
    textPipeRule: rules.textPipeRule,
    ruleStatus: rules.ruleStatus
  };
}

export function evaluate(input) {
  if (!isPlainObject(input)) throw new FixtureInputError('input must be a plain object');
  if (input.schemaVersion !== 1) throw new FixtureInputError('schemaVersion must be 1');
  scanObjectTree(input, 'input');

  const doc = parseDocument(input.document);
  const rules = parseRules(input.rules);

  if (!isPlainObject(input.goldens)) throw new FixtureInputError('goldens must be an object');
  if (typeof input.goldens.text !== 'string') throw new FixtureInputError('goldens.text must be a string');
  if (typeof input.goldens.markdown !== 'string') throw new FixtureInputError('goldens.markdown must be a string');

  if (!isPlainObject(input.outputs)) throw new FixtureInputError('outputs must be an object');
  if (input.outputs.text !== null && typeof input.outputs.text !== 'string') {
    throw new FixtureInputError('outputs.text must be a string or null');
  }
  if (input.outputs.markdown !== null && typeof input.outputs.markdown !== 'string') {
    throw new FixtureInputError('outputs.markdown must be a string or null');
  }

  const findings = [];
  let hasDefiniteFailure = false;
  let hasUnknown = false;

  const pipeCells = [];
  for (let r = 0; r < doc.rows.length; r += 1) {
    for (let c = 0; c < doc.columns; c += 1) {
      const val = doc.rows[r][c];
      if (val.includes('|')) {
        pipeCells.push({ rowIndex: r, colIndex: c, value: val });
      }
    }
  }

  // Validate plain-text output.
  let textMatched = null;
  if (input.outputs.text === null) {
    hasUnknown = true;
    findings.push({
      code: 'MISSING_TEXT_OUTPUT',
      path: 'outputs.text',
      message: 'Synthetic Docling plain-text output was not supplied.'
    });
  } else {
    const outText = input.outputs.text;
    const outTextLines = outText.split('\n');

    for (const cell of pipeCells) {
      const escapedVariant = cell.value.replace(/\|/g, '\\|');
      if (!cell.value.includes('\\|') && outText.includes(escapedVariant)) {
        hasDefiniteFailure = true;
        const line = findLineContaining(outTextLines, escapedVariant);
        findings.push({
          code: 'TEXT_LITERAL_PIPE_ESCAPED',
          path: `outputs.text:line:${line}`,
          message: `Plain-text output escaped a literal cell pipe at line ${line}.`
        });
      } else if (!outText.includes(cell.value)) {
        hasDefiniteFailure = true;
        const diffLoc = firstDiffLocation(outText, input.goldens.text);
        const line = diffLoc ? diffLoc.line : 1;
        findings.push({
          code: 'TEXT_LITERAL_CELL_ALTERED',
          path: `outputs.text:line:${line}`,
          message: `Plain-text output lost literal cell pipes or punctuation at line ${line}.`
        });
      }
    }

    if (rules.textPipeRule === 'proposed-tab-delimited') {
      for (let i = 0; i < outTextLines.length; i += 1) {
        if (outTextLines[i].length > 0 && outTextLines[i].split('\t').length !== doc.columns) {
          hasDefiniteFailure = true;
          findings.push({
            code: 'TEXT_RULE_COLUMN_MISMATCH',
            path: `outputs.text:line:${i + 1}`,
            message: `Plain-text line ${i + 1} does not match proposed-tab-delimited ${doc.columns}-column layout.`
          });
          break;
        }
      }
    }

    const textDiff = firstDiffLocation(outText, input.goldens.text);
    if (textDiff !== null) {
      hasDefiniteFailure = true;
      textMatched = false;
      findings.push({
        code: 'TEXT_GOLDEN_MISMATCH',
        path: `outputs.text:line:${textDiff.line}`,
        message: `Plain-text output differs from golden at line ${textDiff.line}, column ${textDiff.column}.`
      });
    } else {
      textMatched = true;
    }
  }

  // Validate Markdown output.
  let markdownMatched = null;
  let markdownColumnBoundariesValid = null;
  if (input.outputs.markdown === null) {
    hasUnknown = true;
    findings.push({
      code: 'MISSING_MARKDOWN_OUTPUT',
      path: 'outputs.markdown',
      message: 'Synthetic Docling Markdown output was not supplied.'
    });
  } else {
    const outMd = input.outputs.markdown;
    const mdLines = outMd.split('\n').filter((line) => line.length > 0);
    markdownColumnBoundariesValid = true;

    const expectedTableLines = doc.rows.length + 2; // header + separator + data rows
    if (mdLines.length !== expectedTableLines) {
      markdownColumnBoundariesValid = false;
      hasDefiniteFailure = true;
      findings.push({
        code: 'MARKDOWN_ROW_COUNT_MISMATCH',
        path: `outputs.markdown:line:${Math.min(mdLines.length, expectedTableLines) || 1}`,
        message: `Markdown table has ${mdLines.length} non-empty lines instead of expected ${expectedTableLines}.`
      });
    }

    const parsedDataRows = [];
    for (let i = 0; i < mdLines.length; i += 1) {
      const parsed = parseMarkdownTableRow(mdLines[i]);
      if (parsed === null || (!Array.isArray(parsed) && parsed.malformedTrailingPipe)) {
        markdownColumnBoundariesValid = false;
        hasDefiniteFailure = true;
        findings.push({
          code: 'MARKDOWN_TABLE_SYNTAX_INVALID',
          path: `outputs.markdown:line:${i + 1}`,
          message: `Markdown line ${i + 1} is not a valid pipe-delimited table row.`
        });
        continue;
      }
      if (parsed.length !== doc.columns) {
        markdownColumnBoundariesValid = false;
        hasDefiniteFailure = true;
        findings.push({
          code: 'MARKDOWN_COLUMN_BOUNDARY_MISMATCH',
          path: `outputs.markdown:line:${i + 1}`,
          message: `Markdown table row at line ${i + 1} has ${parsed.length} columns instead of expected ${doc.columns}.`
        });
      }
      if (i >= 2) {
        parsedDataRows.push({ lineNumber: i + 1, cells: parsed });
      }
    }

    for (const cell of pipeCells) {
      const rowEntry = parsedDataRows[cell.rowIndex];
      if (!rowEntry || rowEntry.cells.length !== doc.columns) continue;
      const renderedCell = rowEntry.cells[cell.colIndex];
      const expectedToken = rules.markdownDialect === 'gfm-pipe-escaped'
        ? cell.value.replace(/\|/g, '\\|')
        : cell.value.replace(/\|/g, '&#124;');
      if (renderedCell !== expectedToken) {
        hasDefiniteFailure = true;
        findings.push({
          code: 'MARKDOWN_INTERNAL_PIPE_MISMATCH',
          path: `outputs.markdown:line:${rowEntry.lineNumber}`,
          message: `Markdown cell at line ${rowEntry.lineNumber} does not encode internal pipe per ${rules.markdownDialect}.`
        });
      }
    }

    const mdDiff = firstDiffLocation(outMd, input.goldens.markdown);
    if (mdDiff !== null) {
      hasDefiniteFailure = true;
      markdownMatched = false;
      findings.push({
        code: 'MARKDOWN_GOLDEN_MISMATCH',
        path: `outputs.markdown:line:${mdDiff.line}`,
        message: `Markdown output differs from golden at line ${mdDiff.line}, column ${mdDiff.column}.`
      });
    } else {
      markdownMatched = true;
    }
  }

  const status = hasDefiniteFailure ? 'fail' : hasUnknown ? 'unknown' : 'pass';

  return {
    status,
    findings,
    details: {
      documentId: doc.id,
      expectedColumns: doc.columns,
      pipeCellCount: pipeCells.length,
      markdownDialect: rules.markdownDialect,
      textPipeRule: rules.textPipeRule,
      ruleStatus: rules.ruleStatus,
      textMatched,
      markdownMatched,
      markdownColumnBoundariesValid,
      doclingRunnerExecuted: false
    }
  };
}
