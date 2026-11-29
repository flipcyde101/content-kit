import { InputError, escapeHtml, requireArray, requireRecord, requireText } from '../src/common.mjs';

const SHA256_RE = /^[0-9a-f]{64}$/i;
const ALLOWED_INPUT_STATUSES = new Set(['pass', 'fail', 'unverified', 'unknown']);

function normalizeDigest(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return SHA256_RE.test(trimmed) ? trimmed : null;
}

function evaluateCheck(rawCheck, index, artifactSha256) {
  const rec = requireRecord(rawCheck, `checks[${index}]`);
  const name = requireText(rec.name, `checks[${index}].name`, 512).trim();
  if (!name) throw new InputError(`checks[${index}].name must not be empty.`);

  const rawStatus = requireText(rec.status, `checks[${index}].status`, 64).trim().toLowerCase();
  if (!ALLOWED_INPUT_STATUSES.has(rawStatus)) {
    throw new InputError(`checks[${index}].status must be pass, fail, or unverified.`);
  }

  const hasEvidence = rec.evidenceDigest !== undefined && rec.evidenceDigest !== null && rec.evidenceDigest !== '';
  const evidenceDigest = normalizeDigest(rec.evidenceDigest);
  const hasExpected = rec.expectedEvidenceDigest !== undefined && rec.expectedEvidenceDigest !== null && rec.expectedEvidenceDigest !== '';
  const expectedEvidenceDigest = hasExpected ? normalizeDigest(rec.expectedEvidenceDigest) : null;
  const hasArtifactRef = rec.artifactSha256 !== undefined && rec.artifactSha256 !== null && rec.artifactSha256 !== '';
  const checkArtifactSha256 = hasArtifactRef ? normalizeDigest(rec.artifactSha256) : null;

  let status = rawStatus === 'unknown' ? 'unverified' : rawStatus;
  let reason = null;

  if (status === 'unverified') {
    reason = 'reported-unverified';
  } else if (!hasEvidence) {
    status = 'unverified';
    reason = 'missing-evidence-digest';
  } else if (!evidenceDigest) {
    status = 'unverified';
    reason = 'invalid-evidence-digest';
  } else if (hasExpected && (!expectedEvidenceDigest || evidenceDigest !== expectedEvidenceDigest)) {
    status = 'unverified';
    reason = 'wrong-evidence-digest';
  } else if (hasArtifactRef && checkArtifactSha256 !== artifactSha256) {
    status = 'unverified';
    reason = 'artifact-sha256-mismatch';
  } else if (!hasArtifactRef) {
    status = 'unverified';
    reason = 'missing-artifact-sha256';
  }

  return {
    index,
    name,
    reportedStatus: rawStatus,
    status,
    verified: status !== 'unverified',
    evidenceDigest,
    artifactSha256: checkArtifactSha256,
    reason,
  };
}

function renderPlainText(artifact, verdict, counts, checks) {
  const lines = [
    `PROOF CARD: ${verdict.toUpperCase()}`,
    `Artifact: ${artifact.label}`,
    `SHA-256:  ${artifact.sha256}`,
    `Counts:   ${counts.pass} pass, ${counts.fail} fail, ${counts.unverified} unverified (${counts.total} total)`,
    'Checks:',
  ];
  if (checks.length === 0) {
    lines.push('  (none)');
  } else {
    for (const check of checks) {
      const digestPart = check.evidenceDigest ?? 'none';
      const reasonPart = check.reason ? ` (${check.reason})` : '';
      lines.push(`  [${check.status.toUpperCase()}] ${check.name} | digest=${digestPart}${reasonPart}`);
    }
  }
  return lines.join('\n');
}

function renderHtml(artifact, verdict, counts, checks) {
  const rows = checks.length
    ? checks
        .map(check => {
          const digest = check.evidenceDigest ?? 'none';
          const reason = check.reason ?? '';
          return (
            `<tr>` +
            `<td>${escapeHtml(check.name)}</td>` +
            `<td>${escapeHtml(check.status)}</td>` +
            `<td><code>${escapeHtml(digest)}</code></td>` +
            `<td>${escapeHtml(reason)}</td>` +
            `</tr>`
          );
        })
        .join('')
    : '<tr><td colspan="4">No checks supplied</td></tr>';

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<title>Proof Card: ${escapeHtml(artifact.label)}</title>`,
    '<style>',
    'body{font-family:system-ui,sans-serif;margin:24px;color:#111;background:#fff}',
    'table{border-collapse:collapse;width:100%;margin-top:12px}',
    'th,td{border:1px solid #d0d7de;padding:6px 10px;text-align:left;font-size:14px}',
    'th{background:#f6f8fa}',
    'code{font-family:ui-monospace,monospace;font-size:12px}',
    '</style>',
    '</head>',
    '<body>',
    `<h1>Proof Card: ${escapeHtml(verdict.toUpperCase())}</h1>`,
    `<p><strong>Artifact:</strong> ${escapeHtml(artifact.label)}</p>`,
    `<p><strong>SHA-256:</strong> <code>${escapeHtml(artifact.sha256)}</code></p>`,
    `<p><strong>Counts:</strong> ${counts.pass} pass, ${counts.fail} fail, ${counts.unverified} unverified (${counts.total} total)</p>`,
    '<table>',
    '<thead><tr><th>Check</th><th>Status</th><th>Evidence Digest</th><th>Note</th></tr></thead>',
    `<tbody>${rows}</tbody>`,
    '</table>',
    '</body>',
    '</html>',
  ].join('\n');
}

export function analyze(input) {
  requireRecord(input);
  const rawArtifact = requireRecord(input.artifact, 'artifact');
  const label = requireText(rawArtifact.label, 'artifact.label', 512).trim();
  if (!label) throw new InputError('artifact.label must not be empty.');

  const sha256Text = requireText(rawArtifact.sha256, 'artifact.sha256', 128).trim().toLowerCase();
  if (!SHA256_RE.test(sha256Text)) {
    throw new InputError('artifact.sha256 must be a 64-character hex digest.');
  }

  let includeHtml = true;
  if (input.includeHtml !== undefined) {
    if (typeof input.includeHtml !== 'boolean') throw new InputError('includeHtml must be a boolean.');
    includeHtml = input.includeHtml;
  }

  const rawChecks = requireArray(input.checks, 'checks', 2048);
  const artifact = { label, sha256: sha256Text };
  const checks = rawChecks.map((item, idx) => evaluateCheck(item, idx, sha256Text));

  const counts = {
    total: checks.length,
    pass: checks.filter(c => c.status === 'pass').length,
    fail: checks.filter(c => c.status === 'fail').length,
    unverified: checks.filter(c => c.status === 'unverified').length,
  };

  let verdict = 'pass';
  if (counts.fail > 0) verdict = 'fail';
  else if (counts.unverified > 0 || counts.total === 0) verdict = 'unverified';

  const plainText = renderPlainText(artifact, verdict, counts, checks);
  const html = includeHtml ? renderHtml(artifact, verdict, counts, checks) : null;

  return {
    summary: `Proof card for '${artifact.label}' (${artifact.sha256.slice(0, 12)}): ${verdict} (${counts.pass} pass, ${counts.fail} fail, ${counts.unverified} unverified).`,
    verdict,
    artifact,
    counts,
    checks,
    plainText,
    html,
  };
}
