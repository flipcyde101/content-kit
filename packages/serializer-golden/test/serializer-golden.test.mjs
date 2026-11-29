import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate } from '../src/tools/serializer-golden.mjs';

const fixture = () => JSON.parse(readFileSync(new URL('../examples/serializer-golden.json', import.meta.url), 'utf8'));
const has = (result, code) => result.findings.some(finding => finding.code === code);
test('synthetic text and Markdown match separate goldens under the declared dialect', () => {
  const input = fixture();
  const output = evaluate(input);
  assert.equal(output.status, 'pass');
  assert.equal(input.rules.ruleStatus, 'proposed');
  assert.ok(input.outputs.text.includes('a | b'));
  assert.ok(input.outputs.text.includes('fallback (x, y)!'));
  assert.ok(input.outputs.markdown.includes('a \\| b'));
});
test('losing the Markdown escape creates a wrong column boundary', () => {
  const input = fixture();
  input.outputs.markdown = input.outputs.markdown.replace('a \\| b', 'a | b');
  const output = evaluate(input);
  assert.equal(output.status, 'fail');
  assert.ok(has(output, 'MARKDOWN_COLUMN_BOUNDARY_MISMATCH'));
});
test('escaping a literal text pipe fails while missing Markdown stays unknown', () => {
  const input = fixture();
  input.outputs.text = input.outputs.text.replace('a | b', 'a \\| b');
  const broken = evaluate(input);
  assert.equal(broken.status, 'fail');
  assert.ok(has(broken, 'TEXT_LITERAL_PIPE_ESCAPED'));

  const missing = fixture();
  missing.outputs.markdown = null;
  assert.equal(evaluate(missing).status, 'unknown');
});
