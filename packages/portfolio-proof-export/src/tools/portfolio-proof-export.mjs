import { FixtureInputError } from '../contract.mjs';
import { createHash } from 'node:crypto';

export const description =
  'Render a sanitized client-readable Markdown case study from independently verified public PR facts, with an exact role, pinned commit and honest merge state.';

export const usage =
  'Supply schemaVersion 1 JSON with entries[{repo, prNumber, pinnedCommit, link, testScope, role{name}, before, after, mergeState, verification{status, independent, receiptId, receiptSha256, verifiedCommit}}].';

const TOP_KEYS = new Set(['schemaVersion', 'contributorName', 'entries']);
const ENTRY_KEYS = new Set([
  'repo', 'prNumber', 'pinnedCommit', 'link', 'testScope', 'role', 'before', 'after', 'mergeState', 'mergeCommit', 'verification'
]);
const ROLE_KEYS = new Set(['name', 'detail']);
const VERIFICATION_KEYS = new Set(['status', 'independent', 'receiptId', 'receiptSha256', 'verifiedCommit']);

const ROLE_LABELS = {
  author: 'Author',
  'co-author': 'Co-author',
  reviewer: 'Reviewer',
  tester: 'Tester',
  maintainer: 'Maintainer'
};
const MERGE_LABELS = {
  open: 'Open (not merged)',
  merged: 'Merged',
  closed: 'Closed without merge'
};

const MAX_ENTRIES = 50;
const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/;
const OID_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} .'-]{0,79}$/u;

const UNSAFE_PATTERNS = [
  ['secret', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['secret', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})/],
  ['secret', /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/i],
  ['secret', /\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/i],
  ['local_path', /\b[A-Za-z]:[\\/]/],
  ['local_path', /\\\\[A-Za-z0-9_.$-]+\\/],
  ['local_path', /(?<![\w.:-])\/(?:Users|home|root|tmp|var|etc|mnt|private)\//],
  ['link', /\b[a-z][a-z0-9+.-]*:\/\//i],
  ['link', /\bwww\./i],
  ['private_data', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/],
  ['raw_log', /[\r\n]/],
  ['raw_log', /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/],
  ['raw_log', /\bat\s+\S+\s+\([^)]*:\d+:\d+\)/],
  ['raw_log', /Traceback \(most recent call last\)/],
  ['raw_log', /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/]
];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertAllowedKeys(obj, allowed, label) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) throw new FixtureInputError(`${label} has a field outside the export allowlist.`);
  }
}

function boundedText(value, label, max) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > max) {
    throw new FixtureInputError(`${label} must be a non-empty string of at most ${max} characters.`);
  }
  return value;
}

function unsafeKinds(text) {
  const kinds = new Set();
  for (const [kind, pattern] of UNSAFE_PATTERNS) {
    if (pattern.test(text)) kinds.add(kind);
  }
  return [...kinds].sort();
}

function escapeMd(text) {
  return text
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/([\\`*_[\]<>|~#&])/g, '\\$1');
}

function parseEntry(item, i) {
  const label = `entries[${i}]`;
  if (!isPlainObject(item)) throw new FixtureInputError(`${label} must be an object.`);
  assertAllowedKeys(item, ENTRY_KEYS, label);
  if (typeof item.repo !== 'string' || !REPO_RE.test(item.repo)) {
    throw new FixtureInputError(`${label}.repo must look like owner/name.`);
  }
  if (!Number.isInteger(item.prNumber) || item.prNumber < 1 || item.prNumber > 10000000) {
    throw new FixtureInputError(`${label}.prNumber must be a positive integer.`);
  }
  if (typeof item.pinnedCommit !== 'string' || !OID_RE.test(item.pinnedCommit)) {
    throw new FixtureInputError(`${label}.pinnedCommit must be a full lowercase hex commit id.`);
  }
  const link = boundedText(item.link, `${label}.link`, 200);
  const testScope = boundedText(item.testScope, `${label}.testScope`, 200);
  const before = boundedText(item.before, `${label}.before`, 400);
  const after = boundedText(item.after, `${label}.after`, 400);

  if (!isPlainObject(item.role)) throw new FixtureInputError(`${label}.role must be a structured object with a name.`);
  assertAllowedKeys(item.role, ROLE_KEYS, `${label}.role`);
  if (typeof item.role.name !== 'string' || !Object.hasOwn(ROLE_LABELS, item.role.name)) {
    throw new FixtureInputError(`${label}.role.name must be one of ${Object.keys(ROLE_LABELS).join(', ')}.`);
  }
  const roleDetail =
    item.role.detail === undefined || item.role.detail === null
      ? null
      : boundedText(item.role.detail, `${label}.role.detail`, 200);

  if (typeof item.mergeState !== 'string' || !Object.hasOwn(MERGE_LABELS, item.mergeState)) {
    throw new FixtureInputError(`${label}.mergeState must be open, merged or closed.`);
  }
  let mergeCommit = null;
  if (item.mergeCommit !== undefined && item.mergeCommit !== null) {
    if (typeof item.mergeCommit !== 'string' || !OID_RE.test(item.mergeCommit)) {
      throw new FixtureInputError(`${label}.mergeCommit must be a full lowercase hex commit id.`);
    }
    mergeCommit = item.mergeCommit;
  }

  if (!isPlainObject(item.verification)) {
    throw new FixtureInputError(`${label}.verification must be a structured object.`);
  }
  const v = item.verification;
  assertAllowedKeys(v, VERIFICATION_KEYS, `${label}.verification`);
  if (v.status !== 'verified' && v.status !== 'pending' && v.status !== 'rejected') {
    throw new FixtureInputError(`${label}.verification.status must be verified, pending or rejected.`);
  }
  if (v.independent !== undefined && typeof v.independent !== 'boolean') {
    throw new FixtureInputError(`${label}.verification.independent must be a boolean.`);
  }
  if (v.receiptId !== undefined && (typeof v.receiptId !== 'string' || !SAFE_ID.test(v.receiptId))) {
    throw new FixtureInputError(`${label}.verification.receiptId must be a safe identifier.`);
  }
  if (v.receiptSha256 !== undefined && (typeof v.receiptSha256 !== 'string' || !SHA256_RE.test(v.receiptSha256))) {
    throw new FixtureInputError(`${label}.verification.receiptSha256 must be a lowercase hex SHA-256.`);
  }
  if (v.verifiedCommit !== undefined && (typeof v.verifiedCommit !== 'string' || !OID_RE.test(v.verifiedCommit))) {
    throw new FixtureInputError(`${label}.verification.verifiedCommit must be a full lowercase hex commit id.`);
  }
  if (v.status === 'verified') {
    for (const key of ['independent', 'receiptId', 'receiptSha256', 'verifiedCommit']) {
      if (v[key] === undefined) {
        throw new FixtureInputError(`${label}.verification.${key} is required when status is verified.`);
      }
    }
  }

  return {
    index: i,
    repo: item.repo,
    prNumber: item.prNumber,
    pinnedCommit: item.pinnedCommit,
    link,
    testScope,
    before,
    after,
    roleName: item.role.name,
    roleDetail,
    mergeState: item.mergeState,
    mergeCommit,
    verification: {
      status: v.status,
      independent: v.independent ?? null,
      receiptId: v.receiptId ?? null,
      receiptSha256: v.receiptSha256 ?? null,
      verifiedCommit: v.verifiedCommit ?? null
    }
  };
}

function renderEntry(e) {
  const prLabel = `${e.repo}#${e.prNumber}`;
  const merge = MERGE_LABELS[e.mergeState] + (e.mergeState === 'merged' && e.mergeCommit ? `, merge commit \`${e.mergeCommit}\`` : '');
  const role = ROLE_LABELS[e.roleName] + (e.roleDetail ? `: ${escapeMd(e.roleDetail)}` : '');
  const v = e.verification;
  return [
    `## ${escapeMd(prLabel)}`,
    '',
    '| Field | Value |',
    '| --- | --- |',
    `| Pull request | [${escapeMd(prLabel)}](${e.link}) |`,
    `| Pinned commit | \`${e.pinnedCommit}\` |`,
    `| Role | ${role} |`,
    `| Merge state | ${merge} |`,
    `| Test scope | ${escapeMd(e.testScope)} |`,
    `| Verification | Independently verified, receipt \`${v.receiptId}\` (sha256 \`${v.receiptSha256}\`) |`,
    '',
    `**Before:** ${escapeMd(e.before)}`,
    '',
    `**After:** ${escapeMd(e.after)}`,
    ''
  ].join('\n');
}

export function evaluate(input) {
  if (!isPlainObject(input)) throw new FixtureInputError('Input must be a plain JSON object.');
  if (input.schemaVersion !== 1) throw new FixtureInputError('schemaVersion must be 1.');
  assertAllowedKeys(input, TOP_KEYS, 'portfolio-proof-export input');
  let contributorName = null;
  if (input.contributorName !== undefined && input.contributorName !== null) {
    if (typeof input.contributorName !== 'string' || !NAME_RE.test(input.contributorName)) {
      throw new FixtureInputError('contributorName must be a short plain display name.');
    }
    contributorName = input.contributorName;
  }
  if (!Array.isArray(input.entries) || input.entries.length < 1 || input.entries.length > MAX_ENTRIES) {
    throw new FixtureInputError('entries must be a non-empty bounded array.');
  }
  const entries = input.entries.map(parseEntry);
  const seen = new Set();
  for (const e of entries) {
    const key = `${e.repo.toLowerCase()}#${e.prNumber}`;
    if (seen.has(key)) throw new FixtureInputError(`entries[${e.index}] duplicates an earlier pull request.`);
    seen.add(key);
  }

  const findings = [];
  let failing = false;
  let missing = false;
  const fail = (code, path, message) => {
    failing = true;
    findings.push({ code, path, message });
  };
  const miss = (code, path, message) => {
    missing = true;
    findings.push({ code, path, message });
  };

  const entryStates = entries.map((e) => {
    const reasons = [];
    const base = `entries[${e.index}]`;
    const v = e.verification;

    if (v.status === 'pending') {
      miss('VERIFICATION_PENDING', `${base}.verification`, 'Independent verification is not complete, so this pull request cannot be exported.');
      reasons.push('VERIFICATION_PENDING');
    } else if (v.status === 'rejected') {
      fail('VERIFICATION_REJECTED', `${base}.verification`, 'Independent verification rejected this record.');
      reasons.push('VERIFICATION_REJECTED');
    } else {
      if (v.independent !== true) {
        fail('NOT_INDEPENDENT', `${base}.verification.independent`, 'The verification is not marked independent.');
        reasons.push('NOT_INDEPENDENT');
      }
      if (v.verifiedCommit !== e.pinnedCommit) {
        fail('VERIFIED_COMMIT_MISMATCH', `${base}.verification.verifiedCommit`, 'The verified commit differs from the pinned commit.');
        reasons.push('VERIFIED_COMMIT_MISMATCH');
      }
    }

    if (e.link !== `https://github.com/${e.repo}/pull/${e.prNumber}`) {
      fail('UNSAFE_LINK', `${base}.link`, 'The link is not the canonical public GitHub pull request URL for this repo and number.');
      reasons.push('UNSAFE_LINK');
    }
    if (e.mergeCommit !== null && e.mergeState !== 'merged') {
      fail('MERGE_STATE_INCONSISTENT', `${base}.mergeCommit`, 'A merge commit is only valid for a merged pull request.');
      reasons.push('MERGE_STATE_INCONSISTENT');
    }
    for (const field of ['before', 'after', 'testScope']) {
      const kinds = unsafeKinds(e[field]);
      if (kinds.length > 0) {
        fail('UNSAFE_TEXT', `${base}.${field}`, `The ${field} text is not export safe (${kinds.join(', ')}); it was withheld.`);
        reasons.push('UNSAFE_TEXT');
      }
    }
    if (e.roleDetail !== null) {
      const kinds = unsafeKinds(e.roleDetail);
      if (kinds.length > 0) {
        fail('UNSAFE_TEXT', `${base}.role.detail`, `The role detail is not export safe (${kinds.join(', ')}); it was withheld.`);
        reasons.push('UNSAFE_TEXT');
      }
    }
    return { index: e.index, repo: e.repo, prNumber: e.prNumber, mergeState: e.mergeState, eligible: reasons.length === 0, reasons: [...new Set(reasons)] };
  });

  const status = failing ? 'fail' : missing ? 'unknown' : 'pass';
  let markdown = null;
  let markdownSha256 = null;
  if (status === 'pass') {
    const counts = { merged: 0, open: 0, closed: 0 };
    for (const e of entries) counts[e.mergeState] += 1;
    const lines = ['# Portfolio proof', ''];
    if (contributorName) lines.push(`Contributor: ${escapeMd(contributorName)}`, '');
    lines.push(
      `${entries.length} public pull request record${entries.length === 1 ? '' : 's'}: ${counts.merged} merged, ${counts.open} open, ${counts.closed} closed without merge.`,
      '',
      'Every record below was independently verified before export. No live GitHub lookup was made while building this document.',
      ''
    );
    if (counts.open > 0) lines.push('Open pull requests are shown as open and are not claimed as merged.', '');
    for (const e of entries) lines.push(renderEntry(e));
    markdown = lines.join('\n').replace(/\n+$/, '\n');
    markdownSha256 = createHash('sha256').update(markdown, 'utf8').digest('hex');
  }

  return {
    status,
    findings,
    details: {
      entryCount: entries.length,
      renderedCount: markdown === null ? 0 : entries.length,
      entries: entryStates,
      mergeStates: entries.map((e) => `${e.repo}#${e.prNumber}:${e.mergeState}`),
      markdown,
      markdownSha256,
      note: 'Markdown is produced only when every entry is independently verified and export safe. No GitHub call or publication is made.'
    }
  };
}
