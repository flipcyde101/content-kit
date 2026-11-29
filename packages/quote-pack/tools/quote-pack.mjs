import { InputError, requireArray, requireRecord, requireText } from '../src/common.mjs';

function countOccurrences(haystack, needle) {
  let count = 0;
  let pos = 0;
  while (true) {
    const found = haystack.indexOf(needle, pos);
    if (found === -1) break;
    count += 1;
    pos = found + Math.max(1, needle.length);
  }
  return count;
}

function lineNumberAt(text, offset) {
  let line = 1;
  for (let i = 0; i < offset; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

export function analyze(input) {
  requireRecord(input);
  const rawSources = requireArray(input.sources, 'sources', 2048);
  const rawQuotes = requireArray(input.quotes, 'quotes', 2048);

  const sourceByVersionKey = new Map();
  const versionsBySourceId = new Map();

  for (let i = 0; i < rawSources.length; i += 1) {
    const src = requireRecord(rawSources[i], `sources[${i}]`);
    const id = requireText(src.id, `sources[${i}].id`, 256);
    const version = requireText(src.version, `sources[${i}].version`, 256);
    if (!id.trim() || !version.trim()) {
      throw new InputError(`sources[${i}] must have non-empty id and version.`);
    }
    const compositeKey = `${id}\0${version}`;
    if (sourceByVersionKey.has(compositeKey)) {
      throw new InputError(`Duplicate source '${id}' at version '${version}'.`);
    }

    const rawSections = requireArray(src.sections, `sources[${i}].sections`, 2048);
    const sections = new Map();
    for (let s = 0; s < rawSections.length; s += 1) {
      const sec = requireRecord(rawSections[s], `sources[${i}].sections[${s}]`);
      const secId = requireText(sec.id, `sources[${i}].sections[${s}].id`, 256);
      if (!secId.trim()) {
        throw new InputError(`sources[${i}].sections[${s}].id must not be empty.`);
      }
      if (sections.has(secId)) {
        throw new InputError(`Duplicate section '${secId}' in '${id}@${version}'.`);
      }
      const text = requireText(sec.text, `sources[${i}].sections[${s}].text`);
      sections.set(secId, text);
    }

    const record = { id, version, sections };
    sourceByVersionKey.set(compositeKey, record);
    const list = versionsBySourceId.get(id) ?? [];
    list.push(record);
    versionsBySourceId.set(id, list);
  }

  const results = rawQuotes.map((item, idx) => {
    const q = requireRecord(item, `quotes[${idx}]`);
    const source = requireText(q.source, `quotes[${idx}].source`, 256);
    const version = requireText(q.version, `quotes[${idx}].version`, 256);
    const section = requireText(q.section, `quotes[${idx}].section`, 256);
    const text = requireText(q.text, `quotes[${idx}].text`);
    if (!source.trim() || !version.trim() || !section.trim() || !text) {
      throw new InputError(`quotes[${idx}] requires non-empty source, version, section, and text.`);
    }

    const sourceVersions = versionsBySourceId.get(source);
    if (!sourceVersions) {
      return {
        index: idx,
        valid: false,
        status: 'missing-source',
        source,
        version,
        section,
        text,
        citation: null,
        otherMatchingVersions: [],
      };
    }

    const exactSource = sourceByVersionKey.get(`${source}\0${version}`);
    const otherMatchingVersions = sourceVersions
      .filter(candidate => candidate.version !== version && candidate.sections.get(section)?.includes(text))
      .map(candidate => candidate.version);

    if (!exactSource) {
      return {
        index: idx,
        valid: false,
        status: 'missing-version',
        source,
        version,
        section,
        text,
        citation: null,
        otherMatchingVersions,
      };
    }

    if (!exactSource.sections.has(section)) {
      return {
        index: idx,
        valid: false,
        status: 'missing-section',
        source,
        version,
        section,
        text,
        citation: null,
        otherMatchingVersions,
      };
    }

    const sectionText = exactSource.sections.get(section);
    const startOffset = sectionText.indexOf(text);
    if (startOffset === -1) {
      return {
        index: idx,
        valid: false,
        status: 'quote-not-found',
        source,
        version,
        section,
        text,
        citation: null,
        otherMatchingVersions,
      };
    }

    const line = lineNumberAt(sectionText, startOffset);
    const occurrences = countOccurrences(sectionText, text);
    const citation = `${source}@${version}#${section}:L${line}`;

    return {
      index: idx,
      valid: true,
      status: 'verified',
      source,
      version,
      section,
      text,
      startOffset,
      endOffset: startOffset + text.length,
      line,
      occurrences,
      citation,
      otherMatchingVersions,
    };
  });

  const verifiedCount = results.filter(r => r.valid).length;
  const failedCount = results.length - verifiedCount;

  return {
    summary: failedCount === 0
      ? `Validated ${results.length} quotation(s): all verified with exact versioned citations.`
      : `Validated ${results.length} quotation(s): ${verifiedCount} verified, ${failedCount} flagged.`,
    allValid: failedCount === 0,
    counts: {
      total: results.length,
      verified: verifiedCount,
      flagged: failedCount,
    },
    citations: results.filter(r => r.valid).map(r => r.citation),
    results,
  };
}
