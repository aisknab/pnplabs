// Purpose: validate earned-milestone updates and separately evidenced correction notices.
// Inputs: content/milestone-updates.json and the current formal publication payloads.
// Outputs: deterministic update/feed/progress bytes, current publication summaries, static evidence and correction regions.
// Invariants enforced: exact schemas, complete milestone coverage, source binding, progress safety, and escaped text.
// Assumptions not checked: the executive clarity of the reviewed plain-language prose.

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { renderProofProgressDashboard, validateProofProgressModel } from "./proof-progress-model.mjs";
import { CURRENT_SOURCE_PIN_PAGES, currentPublicationOutputs, currentSourcePinOutputs } from "./render-current-publication.mjs";
import { assertReviewedCorrectionEvidence, assertReviewedCorrectionRetained } from "./compatible-support-correction-contract.mjs";
import { FIXED_WINDOW_CORRECTION, assertReviewedFixedWindowCorrectionEvidence, assertReviewedFixedWindowCorrectionRetained } from "./fixed-window-correction-contract.mjs";
import { GROWING_WINDOW_CORRECTION, assertReviewedGrowingWindowCorrectionEvidence, assertReviewedGrowingWindowCorrectionRetained } from "./growing-window-correction-contract.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_PATH = "content/milestone-updates.json";
const STATUS_PATH = "public/pnp-status.json";
const INDEX_PATH = "public/pnp-index.json";
const PROGRESS_PATH = "public/pnp-proof-progress.json";
const INVENTORY_PATH = "public/pnp-theorem-inventory.json";
const HTML_PATH = "updates.html";
const FEED_PATH = "updates.xml";
const PROGRESS_SVG_PATH = "assets/proof-progress.svg";
const BASE_URL = "https://pnplabs.com.au";

class MilestoneUpdatesError extends Error {
  constructor(message) {
    super(message);
    this.name = "MilestoneUpdatesError";
  }
}

function fail(message) {
  throw new MilestoneUpdatesError(message);
}

function assertObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${label}: expected an object`);
}

function assertExactKeys(value, keys, label) {
  assertObject(value, label);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(`${label}: expected exact keys ${expected.join(", ")}; found ${actual.join(", ")}`);
  }
}

function assertNonEmptyString(value, label) {
  if (typeof value !== "string" || value.trim() !== value || value.length === 0) {
    fail(`${label}: expected a non-empty trimmed string`);
  }
}

function assertPlainLanguage(value, label) {
  assertNonEmptyString(value, label);
  if (/[<>`]/u.test(value)) fail(`${label}: markup and code delimiters are not allowed`);
  if (/PNP\.|encodedFormula|FormulaWidth|FormulaTokensPerClause|cursorWord|workRunExact|Builder[A-Z]|\bSep\b/u.test(value)) {
    fail(`${label}: internal technical notation belongs only in the technical dropdown`);
  }
}

function assertIdentifier(value, label) {
  if (typeof value !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value)) {
    fail(`${label}: expected a lowercase hyphenated identifier`);
  }
}

function assertSha(value, label) {
  if (typeof value !== "string" || !/^[0-9a-f]{40}$/u.test(value)) fail(`${label}: expected lowercase 40-hex`);
}

function assertSafeToken(value, label) {
  if (typeof value !== "string" || !/^[A-Za-z0-9._-]+$/u.test(value)) fail(`${label}: expected a safe token`);
}

function assertTimestamp(value, label) {
  assertNonEmptyString(value, label);
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().replace(".000Z", "Z") !== value) {
    fail(`${label}: expected a canonical RFC3339 UTC timestamp`);
  }
}

function escaped(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function milestoneIsEarned(milestone) {
  return milestone.classification !== "not-formalized";
}

function sourceKey(source) {
  return JSON.stringify([source.commit, source.tree, source.statusCoordinate, source.publicationCoordinate]);
}

function currentUpdateSource(index) {
  return {
    commit: index.sourceProofCommitRef,
    tree: index.sourceTree,
    statusCoordinate: index.statusCoordinate,
    publicationCoordinate: index.publicSurfaceBaselineCoordinate
  };
}

function historyProgressSnapshot(progress, coordinate, label) {
  const history = progress.history?.find?.((row) => row?.asOfCoordinate === coordinate);
  if (!history) fail(`${label}: source coordinate is absent from canonical progress history`);
  return {
    modelId: progress.modelId,
    formalArtefactCoverageEarnedRows: history.formalArtefactCoverage?.earnedRows,
    formalArtefactCoverageTotalRows: history.formalArtefactCoverage?.totalRows,
    riskWeightedProofCompletionPercent: history.riskWeightedProofCompletionPercent,
    uncertaintyLowPercent: history.uncertaintyLowPercent,
    uncertaintyHighPercent: history.uncertaintyHighPercent,
    globalGatesClosed: history.globalGatesClosed,
    globalGatesAvailable: history.globalGatesAvailable
  };
}

function validateCorrectionEvidenceShape(correction) {
  const label = `correction ${correction.id} evidence`;
  assertExactKeys(correction.evidence, ["nonClaim", "theorems"], label);
  assertNonEmptyString(correction.evidence.nonClaim, `${label} nonClaim`);
  if (!Array.isArray(correction.evidence.theorems) || correction.evidence.theorems.length === 0) {
    fail(`${label}: at least one compiled theorem is required`);
  }
  const names = new Set();
  for (const theorem of correction.evidence.theorems) {
    assertExactKeys(theorem, ["name", "module", "axioms"], `${label} theorem`);
    if (typeof theorem.name !== "string" || !/^PNP\.[A-Za-z0-9_.']+$/u.test(theorem.name)
        || typeof theorem.module !== "string" || !/^PNP\.[A-Za-z0-9_.]+$/u.test(theorem.module)) {
      fail(`${label}: unsafe theorem name or module`);
    }
    if (names.has(theorem.name)) fail(`${label}: duplicate theorem ${theorem.name}`);
    names.add(theorem.name);
    if (!Array.isArray(theorem.axioms) || new Set(theorem.axioms).size !== theorem.axioms.length
        || theorem.axioms.some((axiom) => !["Classical.choice", "Quot.sound", "propext"].includes(axiom))) {
      fail(`${label}: only audited standard axiom closures are permitted`);
    }
  }
  try {
    assertReviewedCorrectionEvidence(correction);
    assertReviewedFixedWindowCorrectionEvidence(correction);
    assertReviewedGrowingWindowCorrectionEvidence(correction);
  } catch (error) { fail(error.message); }
}

function validateCorrectionEvidence(correction, status, inventory) {
  validateCorrectionEvidenceShape(correction);
  const label = `correction ${correction.id} evidence`;
  if (!status.nonClaims?.includes(correction.evidence.nonClaim)) {
    fail(`${label}: non-claim is absent from the source-bound formal status`);
  }
  for (const theorem of correction.evidence.theorems) {
    const rows = inventory.declarations?.filter((row) => row.name === theorem.name) ?? [];
    if (rows.length !== 1 || rows[0].kind !== "theorem" || rows[0].module !== theorem.module
        || JSON.stringify(rows[0].axioms) !== JSON.stringify(theorem.axioms)) {
      fail(`${label}: compiled theorem metadata mismatch for ${theorem.name}`);
    }
  }
}

function validateCorrections(data, status, index, progress, inventory, entryIds, timestampSources) {
  if (!Array.isArray(data.corrections)) fail("updates data: corrections must be an array");
  try {
    assertReviewedCorrectionRetained(data.corrections, status, inventory);
    assertReviewedFixedWindowCorrectionRetained(data.corrections, status, inventory);
    assertReviewedGrowingWindowCorrectionRetained(data.corrections, status, inventory);
  } catch (error) { fail(error.message); }
  const currentSource = currentUpdateSource(index);
  const publicationTimes = [...data.entries, ...data.corrections]
    .map((entry) => Date.parse(entry?.publishedAt)).filter(Number.isFinite);
  const latestPublicationTime = Math.max(...publicationTimes);
  // A correction-only release need not add an earned row. Older correction
  // notices are publication records too; the mandatory cross-repository audit
  // verifies their evidence against their exact original Git objects.
  const publishedSources = new Set([
    sourceKey(currentSource),
    ...data.entries.map((entry) => sourceKey(entry.source)),
    ...data.corrections.filter((entry) => Date.parse(entry?.publishedAt) < latestPublicationTime
      && entry?.source).map((entry) => sourceKey(entry.source))
  ]);
  let previousTimestamp = null;
  const corrections = data.corrections.map((correction, position) => {
    const label = `correction ${position}`;
    assertExactKeys(correction,
      ["id", "publishedAt", "title", "plainLanguage", "progressSnapshot", "source", "evidence"], label);
    assertIdentifier(correction.id, `${label} id`);
    if (entryIds.has(correction.id) || correction.id === "proof-progress-model-v0-baseline") {
      fail(`${label}: duplicate update ID ${correction.id}`);
    }
    entryIds.add(correction.id);
    assertTimestamp(correction.publishedAt, `${label} publishedAt`);
    assertPlainLanguage(correction.title, `${label} title`);
    if (!Array.isArray(correction.plainLanguage) || correction.plainLanguage.length !== 2) {
      fail(`${label}: plainLanguage must contain exactly two paragraphs`);
    }
    correction.plainLanguage.forEach((paragraph, i) => assertPlainLanguage(paragraph, `${label} plainLanguage ${i}`));
    assertExactKeys(correction.source, ["commit", "tree", "statusCoordinate", "publicationCoordinate"], `${label} source`);
    assertSha(correction.source.commit, `${label} source commit`);
    assertSha(correction.source.tree, `${label} source tree`);
    assertSafeToken(correction.source.statusCoordinate, `${label} source statusCoordinate`);
    assertSafeToken(correction.source.publicationCoordinate, `${label} source publicationCoordinate`);
    if (!publishedSources.has(sourceKey(correction.source))) {
      fail(`${label}: source binding is neither the current snapshot nor a recorded published snapshot`);
    }
    const snapshot = historyProgressSnapshot(progress, correction.source.statusCoordinate, label);
    assertExactKeys(correction.progressSnapshot, Object.keys(snapshot), `${label} progressSnapshot`);
    if (Object.keys(snapshot).some((key) => correction.progressSnapshot[key] !== snapshot[key])) {
      fail(`${label}: progressSnapshot conflicts with canonical progress history`);
    }
    const timestamp = Date.parse(correction.publishedAt);
    if (previousTimestamp !== null && timestamp > previousTimestamp) fail(`${label}: corrections must be newest first`);
    previousTimestamp = timestamp;
    const binding = JSON.stringify([correction.source.commit, correction.source.tree, correction.source.publicationCoordinate]);
    const previousBinding = timestampSources.get(correction.publishedAt);
    if (previousBinding !== undefined && previousBinding !== binding) {
      fail(`${label}: shared publication timestamp requires the same batch source`);
    }
    timestampSources.set(correction.publishedAt, binding);
    if (timestamp === latestPublicationTime && sourceKey(correction.source) !== sourceKey(currentSource)) {
      fail(`${label}: a current correction must match the current source pin`);
    }
    validateCorrectionEvidenceShape(correction);
    if (sourceKey(correction.source) === sourceKey(currentSource)) {
      validateCorrectionEvidence(correction, status, inventory);
    }
    // Historical notices retain their original evidence. The source-bound audit
    // validates it against status and inventory at the exact recorded commit.
    return { ...correction };
  });
  const latestBatch = [...data.entries, ...corrections]
    .filter((entry) => Date.parse(entry.publishedAt) === latestPublicationTime);
  if (!latestBatch.some((entry) => sourceKey(entry.source) === sourceKey(currentSource))) {
    fail("latest update: source binding does not match the current publication pin");
  }
  return corrections;
}

function orderedUpdates(model) {
  return [
    ...model.entries.map((entry) => ({ ...entry, updateKind: "milestone" })),
    ...model.corrections.map((entry) => ({ ...entry, updateKind: "correction" }))
  ].sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt)
    || (left.updateKind === right.updateKind ? 0 : left.updateKind === "correction" ? -1 : 1));
}

function validateUpdatesModel(data, status, index, progress, inventory) {
  assertExactKeys(data, ["kind", "version", "trackingBaseline", "entries", "corrections"], "updates data");
  if (data.kind !== "PNPLabsMilestoneUpdates4" || data.version !== 4) {
    fail("updates data: unsupported kind or version");
  }
  assertExactKeys(data.trackingBaseline, ["earnedCount", "milestoneIds"], "tracking baseline");
  if (!Number.isSafeInteger(data.trackingBaseline.earnedCount) || data.trackingBaseline.earnedCount < 0) {
    fail("tracking baseline: earnedCount must be a non-negative integer");
  }
  if (!Array.isArray(data.trackingBaseline.milestoneIds)
    || data.trackingBaseline.milestoneIds.length !== data.trackingBaseline.earnedCount) {
    fail("tracking baseline: milestoneIds must contain exactly earnedCount entries");
  }
  if (!Array.isArray(status.formalPublicationMilestones)) {
    fail("formal status: formalPublicationMilestones is missing");
  }
  if (!Array.isArray(data.entries) || data.entries.length === 0) fail("updates data: expected at least one entry");

  const milestones = new Map(status.formalPublicationMilestones.map((milestone) => [milestone.id, milestone]));
  if (milestones.size !== status.formalPublicationMilestones.length) fail("formal status: duplicate milestone IDs");
  const earnedIds = new Set(status.formalPublicationMilestones.filter(milestoneIsEarned).map((milestone) => milestone.id));
  const baselineIds = new Set();
  for (const [position, id] of data.trackingBaseline.milestoneIds.entries()) {
    assertIdentifier(id, `tracking baseline milestone ${position}`);
    if (baselineIds.has(id)) fail(`tracking baseline: duplicate milestone ${id}`);
    if (!earnedIds.has(id)) fail(`tracking baseline: ${id} is not currently earned`);
    baselineIds.add(id);
  }

  const entryIds = new Set();
  const entryMilestoneIds = new Set();
  const timestampSources = new Map();
  let previousTimestamp = null;
  let legacyProgressReached = false;
  const validatedEntries = data.entries.map((entry, position) => {
    const label = `entry ${position}`;
    const hasProgressSnapshot = Object.hasOwn(entry, "progressSnapshot");
    assertExactKeys(
      entry,
      hasProgressSnapshot
        ? ["id", "milestoneId", "publishedAt", "title", "plainLanguage", "progressSnapshot", "source"]
        : ["id", "milestoneId", "publishedAt", "title", "plainLanguage", "progressEstimatePercent", "source"],
      label
    );
    assertIdentifier(entry.id, `${label} id`);
    assertIdentifier(entry.milestoneId, `${label} milestoneId`);
    assertTimestamp(entry.publishedAt, `${label} publishedAt`);
    assertPlainLanguage(entry.title, `${label} title`);
    if (!Array.isArray(entry.plainLanguage) || entry.plainLanguage.length !== 2) {
      fail(`${label}: plainLanguage must contain exactly two paragraphs`);
    }
    entry.plainLanguage.forEach((paragraph, paragraphIndex) => {
      assertPlainLanguage(paragraph, `${label} plainLanguage ${paragraphIndex}`);
    });
    if (hasProgressSnapshot) {
      if (legacyProgressReached) fail(`${label}: tracker snapshots must precede legacy editorial entries`);
      assertExactKeys(entry.progressSnapshot, [
        "modelId",
        "formalArtefactCoverageEarnedRows",
        "formalArtefactCoverageTotalRows",
        "riskWeightedProofCompletionPercent",
        "uncertaintyLowPercent",
        "uncertaintyHighPercent",
        "globalGatesClosed",
        "globalGatesAvailable"
      ], `${label} progressSnapshot`);
      assertSafeToken(entry.progressSnapshot.modelId, `${label} progressSnapshot modelId`);
      for (const field of [
        "formalArtefactCoverageEarnedRows",
        "formalArtefactCoverageTotalRows",
        "riskWeightedProofCompletionPercent",
        "uncertaintyLowPercent",
        "uncertaintyHighPercent",
        "globalGatesClosed",
        "globalGatesAvailable"
      ]) {
        if (!Number.isSafeInteger(entry.progressSnapshot[field]) || entry.progressSnapshot[field] < 0) {
          fail(`${label} progressSnapshot ${field}: expected a non-negative integer`);
        }
      }
      if (entry.progressSnapshot.formalArtefactCoverageEarnedRows > entry.progressSnapshot.formalArtefactCoverageTotalRows) {
        fail(`${label} progressSnapshot: earned rows exceed total rows`);
      }
      if (entry.progressSnapshot.riskWeightedProofCompletionPercent > 100
          || entry.progressSnapshot.uncertaintyHighPercent > 100
          || entry.progressSnapshot.uncertaintyLowPercent > entry.progressSnapshot.riskWeightedProofCompletionPercent
          || entry.progressSnapshot.riskWeightedProofCompletionPercent > entry.progressSnapshot.uncertaintyHighPercent) {
        fail(`${label} progressSnapshot: invalid estimate or uncertainty range`);
      }
      if (entry.progressSnapshot.globalGatesClosed > entry.progressSnapshot.globalGatesAvailable) {
        fail(`${label} progressSnapshot: closed gates exceed available gates`);
      }
    } else {
      legacyProgressReached = true;
      if (!Number.isSafeInteger(entry.progressEstimatePercent)
          && entry.progressEstimatePercent !== null) {
        fail(`${label}: progressEstimatePercent must be null or an integer from 0 to 100`);
      }
      if (entry.progressEstimatePercent !== null
          && (!Number.isSafeInteger(entry.progressEstimatePercent)
          || entry.progressEstimatePercent < 0
          || entry.progressEstimatePercent > 100)) {
        fail(`${label}: progressEstimatePercent must be null or an integer from 0 to 100`);
      }
      if (entry.progressEstimatePercent === 100
          && (status.concretePublicationGate?.passed !== true
            || status.rootLeanTheoremPresent !== true
            || status.mathematicalTheoremEstablished !== true)) {
        fail(`${label}: 100 percent is forbidden while the theorem root and publication gate are not established`);
      }
    }
    assertExactKeys(
      entry.source,
      ["commit", "tree", "statusCoordinate", "publicationCoordinate"],
      `${label} source`
    );
    assertSha(entry.source.commit, `${label} source commit`);
    assertSha(entry.source.tree, `${label} source tree`);
    assertSafeToken(entry.source.statusCoordinate, `${label} source statusCoordinate`);
    assertSafeToken(entry.source.publicationCoordinate, `${label} source publicationCoordinate`);

    if (entryIds.has(entry.id)) fail(`${label}: duplicate entry ID ${entry.id}`);
    if (entryMilestoneIds.has(entry.milestoneId)) fail(`${label}: duplicate milestone update ${entry.milestoneId}`);
    const sourceBinding = JSON.stringify([entry.source.commit, entry.source.tree, entry.source.publicationCoordinate]);
    const timestampSource = timestampSources.get(entry.publishedAt);
    if (timestampSource !== undefined && timestampSource !== sourceBinding) {
      fail(`${label}: shared publication timestamp requires the same batch source`);
    }
    if (baselineIds.has(entry.milestoneId)) fail(`${label}: baseline milestone cannot be republished as a tracked update`);
    const timestamp = Date.parse(entry.publishedAt);
    if (previousTimestamp !== null && timestamp > previousTimestamp) {
      fail(`${label}: entries must be newest first`);
    }
    entryIds.add(entry.id);
    entryMilestoneIds.add(entry.milestoneId);
    timestampSources.set(entry.publishedAt, sourceBinding);
    previousTimestamp = timestamp;

    const milestone = milestones.get(entry.milestoneId);
    if (!milestone || !milestoneIsEarned(milestone)) fail(`${label}: milestone is not currently earned`);
    assertNonEmptyString(milestone.title, `${label} milestone title`);
    assertNonEmptyString(milestone.scope, `${label} milestone scope`);
    assertNonEmptyString(milestone.nonClaim, `${label} milestone nonClaim`);
    if (!Array.isArray(milestone.requiredTheorems) || milestone.requiredTheorems.length === 0) {
      fail(`${label}: milestone theorem pins are missing`);
    }
    if (hasProgressSnapshot) {
      const history = progress.history?.find?.((row) => row?.asOfCoordinate === entry.source.statusCoordinate);
      if (!history) fail(`${label}: progressSnapshot source coordinate is absent from canonical progress history`);
      if (entry.progressSnapshot.modelId !== progress.modelId
          || entry.progressSnapshot.formalArtefactCoverageEarnedRows !== history.formalArtefactCoverage?.earnedRows
          || entry.progressSnapshot.formalArtefactCoverageTotalRows !== history.formalArtefactCoverage?.totalRows
          || entry.progressSnapshot.riskWeightedProofCompletionPercent !== history.riskWeightedProofCompletionPercent
          || entry.progressSnapshot.uncertaintyLowPercent !== history.uncertaintyLowPercent
          || entry.progressSnapshot.uncertaintyHighPercent !== history.uncertaintyHighPercent
          || entry.progressSnapshot.globalGatesClosed !== history.globalGatesClosed
          || entry.progressSnapshot.globalGatesAvailable !== history.globalGatesAvailable) {
        fail(`${label}: progressSnapshot conflicts with canonical progress history`);
      }
    }
    return { ...entry, milestone };
  });

  const covered = new Set([...baselineIds, ...entryMilestoneIds]);
  const missing = [...earnedIds].filter((id) => !covered.has(id)).sort();
  const unexpected = [...covered].filter((id) => !earnedIds.has(id)).sort();
  if (missing.length > 0 || unexpected.length > 0 || covered.size !== earnedIds.size) {
    fail(`updates completeness mismatch; missing=${missing.join(",") || "none"}; unexpected=${unexpected.join(",") || "none"}`);
  }

  const orderedEntries = validatedEntries.map((entry, position) => ({
    ...entry,
    earnedOrdinal: data.trackingBaseline.earnedCount + data.entries.length - position
  }));
  const latest = orderedEntries[0];
  if (!latest.progressSnapshot) fail("latest entry: a canonical progressSnapshot is required");
  if (latest.source.commit !== index.latestEarnedMilestoneSourceCommitRef) fail("latest entry: source commit does not match the pinned latest earned milestone");
  if (latest.source.tree !== index.latestEarnedMilestoneSourceTree) fail("latest entry: source tree does not match the pinned latest earned milestone");
  if (latest.source.statusCoordinate !== index.statusCoordinate
    || latest.source.statusCoordinate !== status.coordinate) {
    fail("latest entry: status coordinate does not match current publication payloads");
  }
  if (latest.source.publicationCoordinate !== index.publicSurfaceBaselineCoordinate) {
    fail("latest entry: publication coordinate does not match pnp-index.json");
  }
  const proofProgress = validateProofProgressModel(progress, status, inventory);
  if (latest.progressSnapshot.modelId !== proofProgress.modelId
      || latest.progressSnapshot.formalArtefactCoverageEarnedRows !== proofProgress.formalArtefactCoverage.earnedRows
      || latest.progressSnapshot.formalArtefactCoverageTotalRows !== proofProgress.formalArtefactCoverage.totalRows
      || latest.progressSnapshot.riskWeightedProofCompletionPercent !== proofProgress.percent
      || latest.progressSnapshot.uncertaintyLowPercent !== proofProgress.uncertaintyLowPercent
      || latest.progressSnapshot.uncertaintyHighPercent !== proofProgress.uncertaintyHighPercent
      || latest.progressSnapshot.globalGatesClosed !== proofProgress.globalGatesClosed
      || latest.progressSnapshot.globalGatesAvailable !== proofProgress.globalGatesAvailable) {
    fail("latest entry: progressSnapshot does not match the current canonical tracker");
  }
  return {
    entries: orderedEntries,
    corrections: validateCorrections(data, status, index, progress, inventory, entryIds, timestampSources),
    earnedCount: earnedIds.size,
    proofProgress
  };
}

function renderProgressSvg(model) {
  const percent = model.proofProgress.percent;
  const low = model.proofProgress.uncertaintyLowPercent;
  const high = model.proofProgress.uncertaintyHighPercent;
  const trackX = 72;
  const trackWidth = 816;
  const fillWidth = trackWidth * percent / 100;
  const headX = trackX + fillWidth;
  const uncertaintyX = trackX + trackWidth * low / 100;
  const uncertaintyWidth = trackWidth * (high - low) / 100;
  const gridLines = Array.from({ length: 21 }, (_, index) => {
    const x = trackX + trackWidth * index / 20;
    return `  <path d="M${x} 112v52" stroke="#101724" stroke-width="2" opacity="0.82"/>`;
  }).join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 240" width="960" height="240" role="img" aria-labelledby="proof-progress-title proof-progress-desc">\n`
    + `  <title id="proof-progress-title">Risk-weighted proof completion estimate: ${percent} percent</title>\n`
    + `  <desc id="proof-progress-desc">A conservative estimate of proof burden retired, with a current uncertainty range from ${low} to ${high} percent. It is not a probability of correctness, confidence that P equals NP, or a time estimate.</desc>\n`
    + `  <rect width="960" height="240" rx="28" fill="#101724"/>\n`
    + `  <path d="M36 52h888" stroke="#92baff" stroke-width="2" opacity="0.22"/>\n`
    + `  <text x="72" y="84" fill="#f7f9ff" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="23" font-weight="700">RISK-WEIGHTED PROOF COMPLETION</text>\n`
    + `  <rect x="${trackX}" y="112" width="${trackWidth}" height="52" rx="8" fill="#37475e"/>\n`
    + `  <rect x="${uncertaintyX}" y="106" width="${uncertaintyWidth}" height="64" rx="8" fill="#ffcb8e" opacity="0.62"/>\n`
    + `  <rect x="${trackX}" y="112" width="${fillWidth}" height="52" rx="8" fill="#59edd7"/>\n`
    + `${gridLines}\n`
    + `  <path d="M${headX} 101l11 11-11 11-11-11z" fill="#ffcb8e" stroke="#f7f9ff" stroke-width="3"/>\n`
    + `  <text x="72" y="207" fill="#59edd7" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="30" font-weight="800">${percent}% ESTIMATE</text>\n`
    + `  <text x="888" y="205" text-anchor="end" fill="#abb8ce" font-family="system-ui, sans-serif" font-size="16">uncertainty ${low}% to ${high}% · may decrease</text>\n`
    + `</svg>\n`;
}

function renderTechnicalDetails(entry) {
  const milestone = entry.milestone;
  return `        <details>\n`
    + `          <summary class="disclosure-summary"><span>Technical details</span><span class="disclosure-control" aria-hidden="true"><span class="disclosure-closed">Show</span><span class="disclosure-open">Hide</span><span class="disclosure-chevron">⌄</span></span></summary>\n`
    + `          <p><strong>Milestone:</strong> <code>${escaped(entry.milestoneId)}</code></p>\n`
    + `          <p><strong>Classification:</strong> ${escaped(milestone.classification)}</p>\n`
    + `          <p><strong>Verified scope:</strong> ${escaped(milestone.scope)}</p>\n`
    + `          <p><strong>Recorded milestone boundary:</strong> ${escaped(milestone.nonClaim)}</p>\n`
    + `          <p>Later milestones may close obligations described as open in this recorded boundary. See the <a href="status.html#proof-progress">current proof tracker</a> and current proof boundary for today\'s project status.</p>\n`
    + `          <p><strong>Reviewed theorem pins:</strong> ${milestone.requiredTheorems.length}</p>\n`
    + `          <p><strong>Core source:</strong> commit <code>${escaped(entry.source.commit)}</code>, tree <code>${escaped(entry.source.tree)}</code>, status <code>${escaped(entry.source.statusCoordinate)}</code>.</p>\n`
    + `          <p><strong>Publication:</strong> <code>${escaped(entry.source.publicationCoordinate)}</code>.</p>\n`
    + `          <p>Site release and live deployment identity are verified separately by the release seal and deployment provenance record.</p>\n`
    + `          <p>These coordinates and hashes establish artefact identity only; they do not establish theorem correctness.</p>\n`
    + `        </details>`;
}

function renderProgressBaselineUpdate(progress) {
  const baseline = progress.history[0];
  return `      <article class="card progress-baseline-update" id="proof-progress-model-v0-baseline" data-progress-baseline="${escaped(baseline.asOfCoordinate)}">\n`
    + `        <div class="section-label">Progress model v0 baseline</div>\n`
    + `        <h2>Separate evidence coverage from proof completion</h2>\n`
    + `        <p><strong>As of <code>${escaped(baseline.asOfCoordinate)}</code>:</strong></p>\n`
    + `        <ul><li>Formal artefact coverage: ${baseline.formalArtefactCoverage.earnedRows} / ${baseline.formalArtefactCoverage.totalRows}</li><li>Risk-weighted proof completion estimate: ${baseline.riskWeightedProofCompletionPercent}%</li><li>Uncertainty range: ${baseline.uncertaintyLowPercent}% to ${baseline.uncertaintyHighPercent}%</li><li>Global gates closed: ${baseline.globalGatesClosed} / ${baseline.globalGatesAvailable}</li></ul>\n`
    + `        <p>${escaped(baseline.rationale)}</p>\n`
    + `        <p>The earlier scoped-row percentage remains visible only as formal artefact coverage or as clearly labelled historical context. Neither metric is confidence that P=NP is true.</p>\n`
    + `        <p><a href="public/pnp-proof-progress.json">Inspect the canonical machine-readable checkpoint ledger</a>.</p>\n`
    + `      </article>`;
}

function renderCorrectionDetails(entry) {
  const evidence = entry.evidence;
  return `        <details>\n`
    + `          <summary class="disclosure-summary"><span>Technical details</span><span class="disclosure-control" aria-hidden="true"><span class="disclosure-closed">Show</span><span class="disclosure-open">Hide</span><span class="disclosure-chevron">⌄</span></span></summary>\n`
    + `          <p><strong>Update type:</strong> Correction, not an earned milestone.</p>\n`
    + `          <p><strong>Source-bound limitation:</strong> ${escaped(evidence.nonClaim)}</p>\n`
    + `          <p><strong>Compiled correction evidence:</strong></p><ul>${evidence.theorems.map((theorem) => `<li><code>${escaped(theorem.name)}</code> in <code>${escaped(theorem.module)}</code>; audited axioms: ${theorem.axioms.length ? theorem.axioms.map(escaped).join(", ") : "none"}.</li>`).join("")}</ul>\n`
    + `          <p><strong>Core source:</strong> commit <code>${escaped(entry.source.commit)}</code>, tree <code>${escaped(entry.source.tree)}</code>, status <code>${escaped(entry.source.statusCoordinate)}</code>.</p>\n`
    + `          <p><strong>Publication:</strong> <code>${escaped(entry.source.publicationCoordinate)}</code>.</p>\n`
    + `          <p>A correction does not create an earned milestone or award proof-completion credit. Any score change must come from the canonical fixed-checkpoint ledger.</p>\n`
    + `          <p>Site release and live deployment identity are verified separately by the release seal and deployment provenance record. These coordinates and hashes establish artefact identity only; they do not establish theorem correctness.</p>\n`
    + `        </details>`;
}

function renderUpdateArticle(entry) {
  const correction = entry.updateKind === "correction";
  const paragraphs = entry.plainLanguage.map((paragraph) => `        <p>${escaped(paragraph)}</p>`).join("\n");
  const progress = entry.progressSnapshot
    ? `\n        <div class="update-current-metrics" aria-label="Progress tracker snapshot at the original ${correction ? "correction" : "formal milestone"}"><strong>Tracker at ${escaped(entry.source.statusCoordinate)}</strong><ul><li>Formal artefact coverage: ${entry.progressSnapshot.formalArtefactCoverageEarnedRows} of ${entry.progressSnapshot.formalArtefactCoverageTotalRows} current scoped rows earned</li><li>Risk-weighted proof completion estimate: ${entry.progressSnapshot.riskWeightedProofCompletionPercent}%</li><li>Uncertainty range: ${entry.progressSnapshot.uncertaintyLowPercent}% to ${entry.progressSnapshot.uncertaintyHighPercent}%</li><li>Global gates closed: ${entry.progressSnapshot.globalGatesClosed} of ${entry.progressSnapshot.globalGatesAvailable}</li></ul></div>`
    : entry.progressEstimatePercent === null
      ? ""
      : `\n        <p class="update-progress"><strong>Superseded scoped-row/editorial estimate at publication:</strong> ${entry.progressEstimatePercent}%. This historical figure is not the current risk-weighted proof-completion estimate and is not a probability or confidence score.</p>`;
  const attribute = correction ? 'data-update-kind="correction"' : `data-milestone-id="${escaped(entry.milestoneId)}"`;
  const label = correction ? "Correction, not an earned milestone" : `earned milestone ${entry.earnedOrdinal}`;
  return `      <article class="card" id="${escaped(entry.id)}" ${attribute}>\n`
    + `        <div class="section-label"><time datetime="${escaped(entry.publishedAt)}">${escaped(entry.publishedAt.slice(0, 10))}</time> · ${label}</div>\n`
    + `        <h2>${escaped(entry.title)}</h2>\n`
    + `${paragraphs}${progress}\n`
    + `${correction ? renderCorrectionDetails(entry) : renderTechnicalDetails(entry)}\n`
    + `      </article>`;
}

// Editorial research notes are outside the formal milestone and correction feed.
function renderDecemberResearchNotes(progress) {
  const snapshot = historyProgressSnapshot(progress, "PNP-FORMAL-RECONSTRUCTION-STATUS-2026-10-18-284", "December research note");
  const snapshotHtml = `        <div class="update-current-metrics"><strong>Formal record at the time of this note (M284, unchanged)</strong>
          <ul>
            <li>Formal artefact coverage: ${snapshot.formalArtefactCoverageEarnedRows} of ${snapshot.formalArtefactCoverageTotalRows} current scoped publication rows earned</li>
            <li>Risk-weighted proof completion estimate: ${snapshot.riskWeightedProofCompletionPercent}%</li>
            <li>Uncertainty range: ${snapshot.uncertaintyLowPercent}% to ${snapshot.uncertaintyHighPercent}%</li>
            <li>Global gates closed: ${snapshot.globalGatesClosed} of ${snapshot.globalGatesAvailable}</li>
          </ul>
        </div>`;
  return `    <section class="section compact" id="research-2026-12-22" aria-labelledby="pairs-title">
      <div class="card">
        <div class="section-label"><time datetime="2026-12-22">22 December 2026</time> · PNP Labs research note, not an earned milestone</div>
        <h2 id="pairs-title">What checking every pair can miss</h2>
        <p>Can two systems look identical whenever we compare two readings, yet behave differently when we look at three? In a simplified model of a branching network, we found an example where they do. In one system, two readings determine the third. In the other, the third remains uncertain.</p>
        <figure class="lights-example">
          <figcaption>Imagine two panels with three lights each. On either panel, pick any two lights. The chance that both are on is one in four.</figcaption>
          <div>
            <p><strong>Panel A</strong>All eight on/off patterns are equally likely.<span>All three on: 1 in 8</span></p>
            <p><strong>Panel B</strong>Four patterns are possible, each equally likely: all off or exactly two on.<span>All three on: never</span></p>
          </div>
        </figure>
        <p>If the first two lights are on, the third must be off on Panel B. On Panel A it could go either way. The lights are an illustration: even perfect information about every pair can miss a rule linking all three.</p>
        <h3>What we tested</h3>
        <p>Since the <a href="#research-2026-12-16">16 December note</a>, we tested whether separate observations could all fit one explanation. We found cases where each check passed on its own, but the checks needed incompatible explanations. We also distinguished a prediction made before a new question arrives from one chosen after seeing it.</p>
        <p>We compared small examples by computer and used Lean, a proof checker, to verify individual counting and probability arguments. Those checks cover specific statements under stated assumptions. They do not show that every possible algorithm faces the same limits.</p>
        <h3>Why the automated run ended</h3>
        <p>OpenAI’s Codex assistant ended this automated run. It declined to continue work on a general solver under its safety rules, citing potential risks to cryptography. That decision tells us nothing about how close the project is to a solution. This is PNP Labs’ account of the session, not a statement from OpenAI.</p>
        <p><strong>Neither P = NP nor P ≠ NP has been established by this project.</strong> The <a href="status.html#proof-progress">formal tracker</a> measures the proposed route to P = NP. This work did not close a checkpoint on that route.</p>
${snapshotHtml}
      </div>
    </section>
    <section class="section compact" id="research-2026-12-16" aria-labelledby="research-title">
      <div class="card">
        <div class="section-label"><time datetime="2026-12-16">16 December 2026</time> · Research note, not an earned milestone</div>
        <h2 id="research-title">When a whole group of switches can act like one</h2>
        <p>Imagine a light that starts off and flips every time it receives a signal. One signal turns it on. A second turns it off again. So finding two routes to the light does not tell you which switches to use.</p>
        <p><strong>What we found:</strong> Sometimes a group of switches has many wires leading out, but all those wires carry the same yes-or-no information. When all the signals that matter line up this way, a single switch can stand in for the whole group. We can shrink the problem without changing the answer.</p>
        <p>That lets us do more than check a proposed answer. In the kind of network we studied, we can find a working set without trying every combination. We try removing one switch at a time. If a solution is still possible, we leave that switch out. If the network has a solution, the switches left at the end give us one.</p>
        <p><strong>Why this matters for P versus NP:</strong> A central question is whether every problem whose answers are easy to check is also easy to solve. Here the links work both ways, and no switch connects to itself. We have not shown how to handle every problem this way. Neither P = NP nor P ≠ NP follows from these results.</p>
        <p><a href="https://github.com/aisknab/pnplabs/blob/main/docs/research-2026-12-16.md">Read the argument, worked examples and limits</a> · <a href="status.html#proof-progress">See the formal proof tracker</a></p>
${snapshotHtml}
      </div>
    </section>`;
}

function renderUpdatesHtml(model) {
  const articles = orderedUpdates(model).map(renderUpdateArticle).join("\n\n");

  return `<!DOCTYPE html>\n<html lang="en-AU">\n<head>\n`
    + `  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n`
    + `  <title>PNP Labs | milestone updates</title>\n`
    + `  <meta name="description" content="PNP Labs research notes, machine-checked milestones and corrections. Read what each result establishes and what remains open.">\n`
    + `  <link rel="canonical" href="${BASE_URL}/updates.html">\n`
    + `  <link rel="alternate" type="application/atom+xml" title="PNP Labs milestone updates" href="${BASE_URL}/updates.xml">\n`
    + `  <meta name="theme-color" content="#080c14">\n`
    + `  <link rel="icon" href="assets/pnp-labs-mark.svg" type="image/svg+xml">\n`
    + `  <link rel="apple-touch-icon" href="assets/apple-touch-icon.png">\n`
    + `  <link rel="manifest" href="assets/site.webmanifest">\n`
    + `  <link rel="stylesheet" href="assets/styles.min.css">\n  <link rel="stylesheet" href="assets/lab.css">\n  <script type="module" src="assets/guide.js"></script>\n</head>\n<body>\n`
    + `  <a class="skip-link" href="#main">Skip to content</a>\n`
    + `  <header class="site-header"><div class="nav-wrap">\n`
    + `    <a class="brand" href="index.html" aria-label="PNP Labs home"><span class="brand-mark"><img src="assets/pnp-labs-mark.svg" alt="" width="52" height="52"></span><span class="brand-text"><strong>PNP Labs</strong><span>formal reconstruction</span></span></a>\n`
    + `    <nav id="nav" class="nav-links" data-nav aria-label="Main navigation"><a href="index.html">Overview</a><a href="index.html#guide">Proof guide</a><a class="active" aria-current="page" href="updates.html">Updates</a><a href="faq.html">FAQ</a><a href="status.html">Formal status</a><a href="review.html">Technical review</a></nav>\n`
    + `    <div class="header-cta"><a class="btn secondary small" href="review.html#contact">Contact</a></div>\n`
    + `    <button class="menu-btn" data-menu type="button" aria-expanded="false" aria-controls="nav">Menu</button>\n`
    + `  </div></header>\n`
    + `  <main id="main">\n`
    + `    <section class="page-hero updates-hero"><span class="eyebrow">Research journal</span><h1>Research notes, milestones and corrections</h1>\n`
    + `      <p class="lede">Research notes explain what we tried and where the evidence stops. The archive records formal milestones and corrections.</p><a class="jump-link" href="#history">Browse the archive ↓</a>\n`
    + `      <p class="small">Milestones first published in one batch share a publication timestamp. Each retains its original formal-history coordinate and progress snapshot; the cited source is the batch's reviewed proof snapshot. Corrections are labelled separately and do not count as earned milestones.</p>\n`
    + `      <details class="subscribe"><summary>Subscribe by RSS or Atom</summary><div class="feed-box" aria-labelledby="feed-heading"><div><strong id="feed-heading">Use an RSS or Atom reader</strong><p>Your reader checks this address for new milestones. No email address or PNP Labs account is needed.</p><code id="feed-url">https://pnplabs.com.au/updates.xml</code></div><button class="btn secondary" type="button" data-copy="#feed-url">Copy feed address</button></div>\n`
    + `      <div class="hero-actions"><a class="btn primary" href="updates.xml" type="application/atom+xml">Open the update feed</a><a class="btn secondary" href="status.html">View formal status</a></div></details>\n`
    + `    </section>\n`
    + `${renderDecemberResearchNotes(model.proofProgress)}\n`
    + `    <details class="context-panel"><summary>See the current proof tracker</summary><section class="section compact proof-progress-section" aria-labelledby="proof-progress-heading">\n${renderProofProgressDashboard(model.proofProgress)}\n    </section></details>\n`
    + `    <section class="section compact" id="history" aria-label="Progress and milestone update history"><div class="faq-list">\n${renderProgressBaselineUpdate(model.proofProgress)}\n\n${articles}\n    </div></section>\n`
    + `  </main>\n`
    + `  <footer class="site-footer"><div class="footer-wrap"><div><a class="brand" href="index.html"><span class="brand-text"><strong>PNP Labs</strong><span>formal reconstruction in progress</span></span></a><p>The repository does not currently establish P = NP.</p></div><nav class="footer-links" aria-label="Footer"><a href="index.html">Overview</a><a href="updates.html">Updates</a><a href="faq.html">FAQ</a><a href="status.html">Formal status</a><a href="review.html">Technical review</a><a href="updates.xml" type="application/atom+xml">RSS/Atom feed</a><a href="review.html#contact">Contact</a></nav></div></footer>\n`
    + `  <script src="assets/main.js" defer></script>\n</body>\n</html>\n`;
}

function renderAtomFeed(model) {
  const updates = orderedUpdates(model);
  const updated = updates[0].publishedAt;
  const entries = updates.map((entry) => {
    const url = `${BASE_URL}/updates.html#${entry.id}`;
    const progressText = entry.progressSnapshot
      ? ` Tracker at publication: formal artefact coverage ${entry.progressSnapshot.formalArtefactCoverageEarnedRows} of ${entry.progressSnapshot.formalArtefactCoverageTotalRows}; risk-weighted proof completion estimate ${entry.progressSnapshot.riskWeightedProofCompletionPercent} percent; uncertainty range ${entry.progressSnapshot.uncertaintyLowPercent} to ${entry.progressSnapshot.uncertaintyHighPercent} percent; global gates closed ${entry.progressSnapshot.globalGatesClosed} of ${entry.progressSnapshot.globalGatesAvailable}.`
      : entry.progressEstimatePercent === null
        ? ""
        : ` Superseded scoped-row/editorial estimate at publication: ${entry.progressEstimatePercent} percent; this historical figure is not current risk-weighted proof completion, a probability, or a confidence score.`;
    const correctionLabel = entry.updateKind === "correction" ? "Correction, not an earned milestone. " : "";
    const summary = `${correctionLabel}${entry.plainLanguage.join(" ")}${progressText}`;
    const progressContent = entry.progressSnapshot
      ? `<p data-proof-progress-model="${escaped(entry.progressSnapshot.modelId)}">Formal artefact coverage: ${entry.progressSnapshot.formalArtefactCoverageEarnedRows} of ${entry.progressSnapshot.formalArtefactCoverageTotalRows} current scoped rows earned. Risk-weighted proof completion estimate: ${entry.progressSnapshot.riskWeightedProofCompletionPercent}%. Uncertainty range: ${entry.progressSnapshot.uncertaintyLowPercent}% to ${entry.progressSnapshot.uncertaintyHighPercent}%. Global gates closed: ${entry.progressSnapshot.globalGatesClosed} of ${entry.progressSnapshot.globalGatesAvailable}.</p>`
      : entry.progressEstimatePercent === null
        ? ""
        : `<p data-superseded-progress-estimate-percent="${entry.progressEstimatePercent}">Superseded scoped-row/editorial estimate at publication: ${entry.progressEstimatePercent}%. This historical figure is not current risk-weighted proof completion, a probability, or a confidence score.</p>`;
    const content = `${correctionLabel ? "<p>"+escaped(correctionLabel.trim())+"</p>" : ""}${entry.plainLanguage.map((paragraph) => `<p>${escaped(paragraph)}</p>`).join("")}${progressContent}<p><a href="${url}">Read the technical details on PNPLabs.</a></p>`;
    return `  <entry>\n`
      + (entry.updateKind === "correction" ? `    <category term="correction"/>\n` : "")
      + `    <id>${escaped(url)}</id>\n`
      + `    <title>${escaped(entry.title)}</title>\n`
      + `    <link rel="alternate" href="${escaped(url)}"/>\n`
      + `    <published>${escaped(entry.publishedAt)}</published>\n`
      + `    <updated>${escaped(entry.publishedAt)}</updated>\n`
      + `    <summary type="text">${escaped(summary)}</summary>\n`
      + `    <content type="html">${escaped(content)}</content>\n`
      + `  </entry>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n`
    + `<feed xmlns="http://www.w3.org/2005/Atom">\n`
    + `  <id>${BASE_URL}/updates.html</id>\n`
    + `  <title>PNP Labs milestone updates</title>\n`
    + `  <subtitle>Plain-language updates with source-bound technical details for earned formal milestones and separately labelled corrections.</subtitle>\n`
    + `  <link rel="self" type="application/atom+xml" href="${BASE_URL}/updates.xml"/>\n`
    + `  <link rel="alternate" type="text/html" href="${BASE_URL}/updates.html"/>\n`
    + `  <updated>${escaped(updated)}</updated>\n`
    + `  <author><name>PNP Labs</name></author>\n`
    + `${entries}\n</feed>\n`;
}

const CURRENT_CORRECTION_SURFACES = Object.freeze([
  ["index.html", "html", ["SUMMARY", "BOTTOM_LINE"]],
  ["status.html", "html", ["SUMMARY"]],
  ["faq.html", "html", ["SUMMARY"]],
  ["paper.html", "html", ["SUMMARY"]],
  ["architecture.html", "html", ["SUMMARY"]],
  ["README.md", "markdown", ["SUMMARY"]],
  ...[
    "activated_claim_wording", "audit_questions", "one_command_verify_upload",
    "proof_pipeline", "reproducibility", "reviewer_guide", "source_checker_map", "trust_model"
  ].map((name) => ["docs/" + name + ".md", "markdown", ["SUMMARY"]])
].map(([file, format, regions]) => Object.freeze([file, format, Object.freeze(regions)])));

function escapedMarkdown(value) {
  return value.replaceAll("&", "&amp;")
    .replace(/([\\\x60*_[\]<>~])/gu, (character) => "\\" + character)
    .replace(/\r\n?|\n/gu, " ");
}

// The model is validated before rendering. Current summaries retain every
// recorded correction and link to its original source-bound update.
function renderCurrentCorrections(model, { format = "html", updatesPath = "updates.html" } = {}) {
  if (!["html", "markdown"].includes(format)) fail("unsupported correction summary format");
  if (!["updates.html", "../updates.html"].includes(updatesPath)) fail("unsupported correction summary link");
  return model.corrections.map((entry) => {
    const label = "Correction, not an earned milestone";
    const credit = "This correction adds no earned positive publication row or fixed checkpoint credit.";
    if (format === "markdown") {
      return "### " + escapedMarkdown(entry.title) + "\n\n"
        + label + ". Published " + entry.publishedAt.slice(0, 10) + ".\n\n"
        + entry.plainLanguage.map(escapedMarkdown).join("\n\n") + "\n\n"
        + credit + "\n\n"
        + "[Read the verified correction and its limits](" + updatesPath + "#" + entry.id + ").";
    }
    return '<div data-progress-correction="' + escaped(entry.id) + '">'
      + '<div class="section-label">' + label + ' · <time datetime="'
      + escaped(entry.publishedAt) + '">' + escaped(entry.publishedAt.slice(0, 10)) + "</time></div>"
      + "<h3>" + escaped(entry.title) + "</h3>"
      + entry.plainLanguage.map((paragraph) => "<p>" + escaped(paragraph) + "</p>").join("")
      + "<p>" + credit + ' <a href="' + updatesPath + "#" + escaped(entry.id)
      + '">Read the verified correction and its limits</a>.</p></div>';
  }).join("\n\n");
}

function currentCorrectionOutputs(model, sources) {
  const required = model.corrections.some((entry) =>
    entry.id === FIXED_WINDOW_CORRECTION.id || entry.id === GROWING_WINDOW_CORRECTION.id);
  const outputs = new Map();
  for (const [relativePath, format, regions] of CURRENT_CORRECTION_SURFACES) {
    const actual = sources.get(relativePath);
    if (actual === undefined) {
      if (required) fail(relativePath + ": missing current correction surface");
      continue;
    }
    let expected = actual, marked = false;
    const rendered = renderCurrentCorrections(model, {
      format, updatesPath: path.posix.relative(path.posix.dirname(relativePath), "updates.html")
    });
    for (const region of regions) {
      const start = "<!-- CURRENT_CORRECTIONS:" + region + ":START -->";
      const end = "<!-- CURRENT_CORRECTIONS:" + region + ":END -->";
      const startAt = expected.indexOf(start), endAt = expected.indexOf(end);
      if (!required && startAt === -1 && endAt === -1) continue;
      if (startAt === -1 || endAt < startAt) fail(relativePath + ": missing or misordered " + region + " correction markers");
      if (expected.indexOf(start, startAt + start.length) !== -1
          || expected.indexOf(end, endAt + end.length) !== -1) {
        fail(relativePath + ": duplicate " + region + " correction markers");
      }
      expected = expected.slice(0, startAt) + start + "\n" + rendered + "\n"
        + expected.slice(endAt);
      marked = true;
    }
    if (marked) outputs.set(relativePath, expected);
  }
  return outputs;
}

async function readJson(root, relativePath) {
  try {
    return JSON.parse(await readFile(path.join(root, relativePath), "utf8"));
  } catch (error) {
    fail(`${relativePath}: ${error.message}`);
  }
}

async function generateMilestoneUpdates({ root = repositoryRoot, write = false } = {}) {
  const [data, status, index, progress, inventory] = await Promise.all([
    readJson(root, DATA_PATH),
    readJson(root, STATUS_PATH),
    readJson(root, INDEX_PATH),
    readJson(root, PROGRESS_PATH),
    readJson(root, INVENTORY_PATH)
  ]);
  const model = validateUpdatesModel(data, status, index, progress, inventory);
  const outputs = new Map([
    [HTML_PATH, renderUpdatesHtml(model)],
    [FEED_PATH, renderAtomFeed(model)],
    [PROGRESS_SVG_PATH, renderProgressSvg(model)]
  ]);
  const sourcePaths = [...new Set([...CURRENT_CORRECTION_SURFACES.map(([file]) => file), ...CURRENT_SOURCE_PIN_PAGES])];
  const sources = new Map(await Promise.all(sourcePaths.map(async (relativePath) => {
    try {
      return [relativePath, await readFile(path.join(root, relativePath), "utf8")];
    } catch (error) {
      if (error.code === "ENOENT") return [relativePath, undefined];
      fail(relativePath + ": cannot read current publication surface (" + error.code + ")");
    }
  })));
  sources.set("assets/main.js", await readFile(path.join(root, "assets/main.js"), "utf8"));
  for (const [relativePath, expected] of currentPublicationOutputs(model, sources, { status, index, progress, inventory })) {
    sources.set(relativePath, expected);
    outputs.set(relativePath, expected);
  }
  for (const [relativePath, expected] of currentSourcePinOutputs(sources, index)) {
    sources.set(relativePath, expected);
    outputs.set(relativePath, expected);
  }
  for (const [relativePath, expected] of currentCorrectionOutputs(model, sources)) {
    outputs.set(relativePath, expected);
  }
  for (const [relativePath, expected] of outputs) {
    const target = path.join(root, relativePath);
    if (write) {
      await writeFile(target, expected);
    } else {
      let actual;
      try {
        actual = await readFile(target, "utf8");
      } catch (error) {
        fail(`${relativePath}: generated output is missing: ${error.message}`);
      }
      if (actual !== expected) fail(`${relativePath}: generated bytes are stale; run npm run updates:generate`);
    }
  }
  return { ...model, outputs };
}

function parseArguments(argv) {
  if (argv.length === 0) return { write: true };
  if (argv.length === 1 && argv[0] === "--check") return { write: false };
  fail("usage: node tools/generate-milestone-updates.mjs [--check]");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await generateMilestoneUpdates(parseArguments(process.argv.slice(2)));
    process.stdout.write(`milestone-updates-valid: ${result.entries.length} milestone updates and ${result.corrections.length} corrections covering ${result.earnedCount} earned milestones\n`);
  } catch (error) {
    process.stderr.write(`${error.name}: ${error.message}\n`);
    process.exitCode = 1;
  }
}

export {
  CURRENT_CORRECTION_SURFACES,
  MilestoneUpdatesError,
  currentCorrectionOutputs,
  renderCurrentCorrections,
  generateMilestoneUpdates,
  parseArguments,
  renderAtomFeed,
  renderProgressSvg,
  renderUpdatesHtml,
  validateCorrectionEvidence,
  validateUpdatesModel
};
