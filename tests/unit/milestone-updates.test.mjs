import test from "node:test";
import { renderStatus } from "../../tools/generate-proof-progress-surfaces.mjs";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CURRENT_CORRECTION_SURFACES,
  generateMilestoneUpdates,
  parseArguments,
  renderAtomFeed,
  renderProgressSvg,
  renderUpdatesHtml,
  validateUpdatesModel as validateUpdatesModelRaw
} from "../../tools/generate-milestone-updates.mjs";
import { CURRENT_SOURCE_PIN_PAGES } from "../../tools/render-current-publication.mjs";
import { EXTENSIONLESS_REDIRECTS, PUBLIC_ROOT_PATHS, SECURITY_HEADERS } from "../../public-surface.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const CONCEPT_STOP_WORDS = new Set([
  "about", "after", "again", "against", "being", "could", "does", "every",
  "from", "has", "have", "into", "itself", "milestone", "only", "original",
  "other", "than", "that", "their", "there", "these", "this", "through",
  "under", "where", "which", "with", "without"
]);

function significantConcepts(value) {
  return [...new Set(
    value
      .replaceAll(/<[^>]*>/gu, " ")
      .replaceAll(/&[a-z0-9#]+;/giu, " ")
      .toLowerCase()
      .match(/[a-z0-9]+/gu)
      ?.filter((word) => word.length >= 5 && !CONCEPT_STOP_WORDS.has(word)) ?? []
  )];
}

function assertCanonicalConceptCoverage(actual, canonical, minimum, label) {
  const actualText = actual.toLowerCase();
  const concepts = significantConcepts(canonical);
  const present = concepts.filter((concept) => actualText.includes(concept));
  assert.ok(concepts.length > 0, `${label}: canonical record has no testable concepts`);
  assert.ok(
    present.length / concepts.length >= minimum,
    `${label}: expected at least ${Math.round(minimum * 100)}% canonical concept coverage; missing ${concepts.filter((concept) => !actualText.includes(concept)).join(", ")}`
  );
}

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(repositoryRoot, relativePath), "utf8"));
}

const canonicalProgress = await readJson("public/pnp-proof-progress.json");
const canonicalInventory = await readJson("public/pnp-theorem-inventory.json");

function validateUpdatesModel(data, status, index, progress = canonicalProgress, inventory = canonicalInventory) {
  return validateUpdatesModelRaw(data, status, index, progress, inventory);
}

async function fixtures() {
  return Promise.all([
    readJson("content/milestone-updates.json"),
    readJson("public/pnp-status.json"),
    readJson("public/pnp-index.json"),
    readJson("public/pnp-theorem-inventory.json")
  ]);
}

test("current updates cover every milestone earned after the exact 39-milestone baseline", async () => {
  const [data, status, index] = await fixtures();
  const model = validateUpdatesModel(data, status, index);
  assert.equal(data.trackingBaseline.earnedCount, 39);
  assert.equal(data.kind, "PNPLabsMilestoneUpdates4");
  assert.equal(data.version, 4);
  assert.equal(model.corrections.length, data.corrections.length);
  assert.equal(model.earnedCount, index.formalPublicationMilestoneCounts.earned);
  assert.equal(model.entries.length, model.earnedCount - data.trackingBaseline.earnedCount);
  assert.deepEqual(
    model.entries.map((entry) => entry.earnedOrdinal),
    Array.from({ length: model.entries.length }, (_, offset) => model.earnedCount - offset)
  );
  assert.deepEqual(
    model.entries.map((entry) => entry.milestone.requiredTheorems.length),
    data.entries.map((entry) => status.formalPublicationMilestones.find(
      (milestone) => milestone.id === entry.milestoneId
    ).requiredTheorems.length)
  );
  assert.equal(model.proofProgress.percent, canonicalProgress.proofCompletion.percent);
  assert.deepEqual(model.entries[0].progressSnapshot, data.entries[0].progressSnapshot);
  assert.equal(model.entries[0].id, data.entries[0].id);
  assert.equal(model.entries[0].milestone.id, data.entries[0].milestoneId);
  assert.equal(model.entries[0].source.commit, index.latestEarnedMilestoneSourceCommitRef);
  assert.equal(model.entries[0].source.tree, index.latestEarnedMilestoneSourceTree);
});

test("the December note is research only and preserves its original proof snapshot", async () => {
  const [data, status, index] = await fixtures();
  const model = validateUpdatesModel(data, status, index);
  const id = "research-2026-12-16";
  const coordinate = "PNP-FORMAL-RECONSTRUCTION-STATUS-2026-10-18-284";
  const row = model.proofProgress.history.find((entry) => entry.asOfCoordinate === coordinate);
  const html = renderUpdatesHtml(model);
  const start = html.indexOf(`id="${id}"`);
  assert.ok(start > 0 && start === html.lastIndexOf(`id="${id}"`));
  const note = html.slice(start, html.indexOf("</section>", start));
  assert.match(note, /Research note, not an earned milestone/u);
  assert.match(note, /one switch|single switch/u);
  assert.match(note, /links work both ways/u);
  assert.match(note, /Neither P = NP nor P ≠ NP follows/u);
  assert.doesNotMatch(note, /data-milestone-id|data-update-kind|earned milestone \d/u);
  assert.ok(!renderAtomFeed(model).includes(id));
  assert.ok(!model.entries.some((entry) => entry.id === id));
  assert.ok(note.includes(`Formal artefact coverage: ${row.formalArtefactCoverage.earnedRows} of ${row.formalArtefactCoverage.totalRows}`));
  assert.ok(note.includes(`Risk-weighted proof completion estimate: ${row.riskWeightedProofCompletionPercent}%`));
  assert.ok(note.includes(`Uncertainty range: ${row.uncertaintyLowPercent}% to ${row.uncertaintyHighPercent}%`));
  assert.ok(note.includes(`Global gates closed: ${row.globalGatesClosed} of ${row.globalGatesAvailable}`));
  const doc = `docs/${id}.md`;
  assert.ok(note.includes(`https://github.com/aisknab/pnplabs/blob/main/${doc}`));
  assert.match(await readFile(path.join(repositoryRoot, doc), "utf8"), /Scope and evidence/u);
  assert.ok((await readFile(path.join(repositoryRoot, "index.html"), "utf8")).includes(`href="updates.html#${id}"`));
  model.proofProgress.history = model.proofProgress.history.filter((entry) => entry !== row);
  assert.throws(() => renderUpdatesHtml(model), /December research note: source coordinate is absent/u);
});

test("the 22 December account is a project report, not an endorsement or a proof result", async () => {
  const [data, status, index] = await fixtures();
  const model = validateUpdatesModel(data, status, index);
  const id = "research-2026-12-22";
  const row = model.proofProgress.history.find((entry) => entry.asOfCoordinate === "PNP-FORMAL-RECONSTRUCTION-STATUS-2026-10-18-284");
  const html = renderUpdatesHtml(model);
  const start = html.indexOf(`id="${id}"`);
  assert.ok(start > 0 && start === html.lastIndexOf(`id="${id}"`));
  assert.ok(start < html.indexOf('id="research-2026-12-16"'));
  const note = html.slice(start, html.indexOf("</section>", start));
  assert.match(note, /PNP Labs research note, not an earned milestone/u);
  assert.match(note, /All three on: 1 in 8/u);
  assert.match(note, /All three on: never/u);
  assert.match(note, /OpenAI’s Codex assistant ended this automated run/u);
  assert.match(note, /under its safety rules, citing potential risks to cryptography/u);
  assert.match(note, /not a statement from OpenAI/u);
  assert.match(note, /nothing about how close the project is/u);
  assert.match(note, /Neither P = NP nor P ≠ NP has been established/u);
  assert.doesNotMatch(note, /data-milestone-id|data-update-kind|OpenAI (?:blocked|confirmed|certified|endorsed)/iu);
  assert.ok(!renderAtomFeed(model).includes(id));
  assert.ok(![...model.entries, ...model.corrections].some((entry) => entry.id === id));
  assert.ok(note.includes(`Formal artefact coverage: ${row.formalArtefactCoverage.earnedRows} of ${row.formalArtefactCoverage.totalRows}`));
  assert.ok(note.includes(`Risk-weighted proof completion estimate: ${row.riskWeightedProofCompletionPercent}%`));
  assert.ok(note.includes(`Uncertainty range: ${row.uncertaintyLowPercent}% to ${row.uncertaintyHighPercent}%`));
  assert.ok(note.includes(`Global gates closed: ${row.globalGatesClosed} of ${row.globalGatesAvailable}`));
  const home = await readFile(path.join(repositoryRoot, "index.html"), "utf8");
  assert.ok(home.includes(`href="updates.html#${id}"`));
});

test("HTML puts two plain-language paragraphs before one collapsed source-derived technical dropdown", async () => {
  const [data, status, index] = await fixtures();
  const model = validateUpdatesModel(data, status, index);
  const html = renderUpdatesHtml(model);
  const escapeExpected = (value) => value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const articleStart = html.indexOf(`id="${data.entries[0].id}"`);
  const article = html.slice(articleStart, html.indexOf("</article>", articleStart));
  const firstPlain = article.indexOf(escapeExpected(data.entries[0].plainLanguage[0]));
  const secondPlain = article.indexOf(escapeExpected(data.entries[0].plainLanguage[1]));
  const details = article.indexOf("<details>");
  assert.ok(firstPlain > 0 && secondPlain > firstPlain && details > secondPlain);
  assert.match(html, /<details>\s*<summary class="disclosure-summary"><span>Technical details<\/span>/u);
  assert.doesNotMatch(html, /<details\s+open/u);
  assert.ok(html.includes(escapeExpected(model.entries[0].milestone.scope)));
  assert.ok(html.includes(escapeExpected(model.entries[0].milestone.nonClaim)));
  assert.match(html, new RegExp(`Reviewed theorem pins:<\\/strong> ${model.entries[0].milestone.requiredTheorems.length}`, 'u'));
  assert.match(html, /Risk-weighted proof completion estimate/u);
  assert.match(html, new RegExp(`<progress[^>]+max="100"[^>]+value="${model.proofProgress.percent}"`, 'u'));
  assert.match(html, /This is not confidence that P=NP is true, a probability of success, or a time estimate/u);
  const coverageHeading = html.indexOf("Formal artefact coverage");
  const coverageCount = html.indexOf(`${model.proofProgress.formalArtefactCoverage.earnedRows} of ${model.proofProgress.formalArtefactCoverage.totalRows}`, coverageHeading);
  assert.ok(coverageHeading > 0 && coverageCount > coverageHeading);
  assert.match(html, /assets\/proof-progress\.svg/u);
  assert.match(html, /release seal and deployment provenance record/u);
  assert.doesNotMatch(html, /<form\b|<script[^>]+https?:\/\//iu);
});

test("recorded milestone boundaries are contextualized without rewriting historical evidence", async () => {
  const [data, status, index] = await fixtures();
  const historyBefore = JSON.stringify(data);
  const evidenceBefore = JSON.stringify(status.formalPublicationMilestones);
  const model = validateUpdatesModel(data, status, index);
  const entry = model.entries.find((row) => row.milestoneId === "concrete-cook-levin-complete-builder");
  assert.ok(entry, "the historical complete-builder entry must remain present");
  const hardness = canonicalProgress.tracks.flatMap((track) => track.checkpoints)
    .find((checkpoint) => checkpoint.id === "reductions-concrete-np-hardness");
  assert.equal(hardness.status, "earned");
  assert.match(entry.milestone.nonClaim, /NP-hardness or NP-completeness transport remains to be published/u);
  const escapeExpected = (value) => value
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
  const html = renderUpdatesHtml(model);
  const start = html.indexOf('id="' + entry.id + '"');
  assert.ok(start >= 0);
  const article = html.slice(start, html.indexOf("</article>", start));
  assert.match(article, /<strong>Recorded milestone boundary:<\/strong>/u);
  assert.ok(article.includes(escapeExpected(entry.milestone.nonClaim)));
  assert.match(article, /Later milestones may close obligations described as open in this recorded boundary/u);
  assert.match(article, /href="status.html#proof-progress">current proof tracker<\/a>/u);
  const current = renderStatus(model.proofProgress);
  assert.match(current, /<p data-formal-ledger-context>/u);
  assert.match(current, /Later results may close obligations described as open in older rows/u);
  assert.match(current, /The tracker above and current proof boundary describe today's project status/u);
  assert.equal(JSON.stringify(data), historyBefore);
  assert.equal(JSON.stringify(status.formalPublicationMilestones), evidenceBefore);
});

test("Atom output has stable IDs, canonical timestamps, escaped text, and no duplicated technical prose", async () => {
  const [data, status, index] = await fixtures();
  const model = validateUpdatesModel(data, status, index);
  const feed = renderAtomFeed(model);
  assert.match(feed, /<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom">/u);
  assert.match(feed, /<link rel="self" type="application\/atom\+xml" href="https:\/\/pnplabs\.com\.au\/updates\.xml"\/>/u);
  assert.ok(feed.includes(`<published>${data.entries[0].publishedAt}</published>`));
  assert.ok(feed.includes(`updates.html#${data.entries[0].id}`));
  assert.ok(feed.includes("Read the technical details on PNPLabs."));
  const firstLegacyEstimate = data.entries.find((entry) => Number.isSafeInteger(entry.progressEstimatePercent)).progressEstimatePercent;
  assert.match(feed, new RegExp(`Superseded scoped-row\/editorial estimate at publication: ${firstLegacyEstimate} percent`, 'u'));
  assert.match(feed, /data-superseded-progress-estimate-percent=&quot;54&quot;/u);
  assert.match(feed, new RegExp(`Risk-weighted proof completion estimate: ${model.proofProgress.percent}%`, 'u'));
  assert.ok(!feed.includes(model.entries[0].milestone.scope));

  const escapedModel = structuredClone(model);
  escapedModel.entries[0].title = "Research & development";
  assert.match(renderAtomFeed(escapedModel), /Research &amp; development/u);
});

test("progress SVG is deterministic, accessible, themed, and free of active content", async () => {
  const [data, status, index] = await fixtures();
  const svg = renderProgressSvg(validateUpdatesModel(data, status, index));
  assert.match(svg, /role="img" aria-labelledby="proof-progress-title proof-progress-desc"/u);
  assert.match(svg, new RegExp(`Risk-weighted proof completion estimate: ${canonicalProgress.proofCompletion.percent} percent`, 'u'));
  assert.match(svg, /#101724/u);
  assert.match(svg, /#59edd7/u);
  assert.match(svg, new RegExp(`${canonicalProgress.proofCompletion.percent}% ESTIMATE`, 'u'));
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/u);
  assert.doesNotMatch(
    svg.replace('xmlns="http://www.w3.org/2000/svg"', ''),
    /<script\b|https?:\/\/|xlink:href|foreignObject/iu
  );
});

test("progress validation rejects missing, hostile, out-of-range, and history-conflicting tracker snapshots", async () => {
  const [data, status, index] = await fixtures();

  const missing = structuredClone(data);
  delete missing.entries[0].progressSnapshot;
  assert.throws(() => validateUpdatesModel(missing, status, index), /expected exact keys/u);

  for (const value of [-1, 101, 30.5, "30", "<script>alert(1)<\/script>"]) {
    const invalid = structuredClone(data);
    invalid.entries[0].progressSnapshot.riskWeightedProofCompletionPercent = value;
    assert.throws(() => validateUpdatesModel(invalid, status, index), /non-negative integer|invalid estimate/u);
  }

  const historyConflict = structuredClone(data);
  historyConflict.entries[0].progressSnapshot.formalArtefactCoverageEarnedRows -= 1;
  assert.throws(() => validateUpdatesModel(historyConflict, status, index), /conflicts with canonical progress history/u);

  const missingHistory = structuredClone(canonicalProgress);
  missingHistory.history = missingHistory.history.slice(0, -1);
  assert.throws(() => validateUpdatesModel(data, status, index, missingHistory), /source coordinate is absent from canonical progress history/u);

  const snapshotAfterLegacy = structuredClone(data);
  const firstLegacyIndex = snapshotAfterLegacy.entries.findIndex(
    (entry) => Object.hasOwn(entry, "progressEstimatePercent")
  );
  assert.ok(firstLegacyIndex >= 0 && firstLegacyIndex + 1 < snapshotAfterLegacy.entries.length);
  snapshotAfterLegacy.entries[firstLegacyIndex + 1].progressSnapshot = structuredClone(
    snapshotAfterLegacy.entries[0].progressSnapshot
  );
  delete snapshotAfterLegacy.entries[firstLegacyIndex + 1].progressEstimatePercent;
  assert.throws(() => validateUpdatesModel(snapshotAfterLegacy, status, index), /tracker snapshots must precede legacy editorial entries/u);
});

test("superseded historical estimates remain accurate and may decrease between milestones", async () => {
  const [data, status, index] = await fixtures();
  const olderTracked = structuredClone(data);
  const legacyIndex = olderTracked.entries.findIndex(
    (entry) => Object.hasOwn(entry, "progressEstimatePercent")
  );
  assert.ok(legacyIndex >= 0);
  olderTracked.entries[legacyIndex].progressEstimatePercent = 35;
  const model = validateUpdatesModel(olderTracked, status, index);
  assert.deepEqual(model.entries[0].progressSnapshot, data.entries[0].progressSnapshot);
  assert.equal(model.entries[legacyIndex].progressEstimatePercent, 35);
});

test("validation fails closed when an earned milestone has no update", async () => {
  const [data, status, index] = await fixtures();
  const mutated = structuredClone(status);
  mutated.formalPublicationMilestones.push({
    classification: "formalized-foundation-only",
    id: "unpublished-new-milestone",
    title: "Unpublished milestone",
    scope: "Exact test scope.",
    nonClaim: "No broader claim.",
    requiredTheorems: ["Example.theorem"]
  });
  assert.throws(() => validateUpdatesModel(data, mutated, index), /updates completeness mismatch.*unpublished-new-milestone/u);
});

test("validation rejects duplicates, source drift, unsafe prose, and schema extensions", async () => {
  const [data, status, index] = await fixtures();

  const duplicate = structuredClone(data);
  duplicate.entries[1].id = duplicate.entries[0].id;
  assert.throws(() => validateUpdatesModel(duplicate, status, index), /duplicate entry ID/u);

  const sourceDrift = structuredClone(data);
  sourceDrift.entries[0].source.commit = "a".repeat(40);
  // Isolate the current source-pin boundary from shared batch timestamps.
  sourceDrift.entries[0].publishedAt = new Date(Date.parse(sourceDrift.entries[0].publishedAt) + 1000).toISOString().replace(".000Z", "Z");
  assert.throws(() => validateUpdatesModel(sourceDrift, status, index), /source commit does not match/u);

  const unsafe = structuredClone(data);
  unsafe.entries[0].plainLanguage[0] = "Run `BuilderUnsafe` now.";
  assert.throws(() => validateUpdatesModel(unsafe, status, index), /markup and code delimiters/u);

  const extended = structuredClone(data);
  extended.entries[0].technicalSummary = "independently maintained drift";
  assert.throws(() => validateUpdatesModel(extended, status, index), /expected exact keys/u);

  const circularSiteIdentity = structuredClone(data);
  circularSiteIdentity.entries[0].source.sitePublicationCommit = "a".repeat(40);
  assert.throws(() => validateUpdatesModel(circularSiteIdentity, status, index), /expected exact keys/u);

  const circularDeploymentIdentity = structuredClone(data);
  circularDeploymentIdentity.entries[0].source.deploymentId = "future-release";
  assert.throws(() => validateUpdatesModel(circularDeploymentIdentity, status, index), /expected exact keys/u);
});

test("technical text follows the canonical status record instead of an editorial copy", async () => {
  const [data, status, index] = await fixtures();
  const original = renderUpdatesHtml(validateUpdatesModel(data, status, index));
  const mutatedStatus = structuredClone(status);
  const milestone = mutatedStatus.formalPublicationMilestones.find((entry) => entry.id === data.entries[0].milestoneId);
  milestone.scope = "Mutated canonical scope for test.";
  const mutated = renderUpdatesHtml(validateUpdatesModel(data, mutatedStatus, index));
  assert.notEqual(mutated, original);
  assert.ok(mutated.includes("Mutated canonical scope for test."));
});

test("checked generation rejects stale public HTML or XML bytes", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "pnplabs-updates-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "content"));
  await mkdir(path.join(root, "public"));
  await mkdir(path.join(root, "assets"));
  for (const relativePath of [
    "content/milestone-updates.json",
    "public/pnp-status.json",
    "public/pnp-index.json",
    "public/pnp-proof-progress.json",
    "public/pnp-theorem-inventory.json", "assets/main.js",
    ...new Set([...CURRENT_CORRECTION_SURFACES.map(([file]) => file), ...CURRENT_SOURCE_PIN_PAGES])
  ]) {
    let bytes = await readFile(path.join(repositoryRoot, relativePath));
    const surface = CURRENT_CORRECTION_SURFACES.find(([file]) => file === relativePath);
    if (surface) {
      let text = bytes.toString("utf8");
      for (const region of surface[2]) {
        const start = "<!-- CURRENT_CORRECTIONS:" + region + ":START -->";
        if (!text.includes(start)) text += "\n" + start + "\n<!-- CURRENT_CORRECTIONS:" + region + ":END -->\n";
      }
      bytes = Buffer.from(text);
    }
    await mkdir(path.dirname(path.join(root, relativePath)), { recursive: true });
    await writeFile(path.join(root, relativePath), bytes);
  }
  await generateMilestoneUpdates({ root, write: true });
  await generateMilestoneUpdates({ root, write: false });
  await writeFile(path.join(root, "updates.html"), "stale\n");
  await assert.rejects(generateMilestoneUpdates({ root, write: false }), /generated bytes are stale/u);

  await generateMilestoneUpdates({ root, write: true });
  await writeFile(path.join(root, "assets/proof-progress.svg"), "<svg>stale<\/svg>\n");
  await assert.rejects(generateMilestoneUpdates({ root, write: false }), /proof-progress\.svg.*stale/u);

  await generateMilestoneUpdates({ root, write: true });
  const currentPage = path.join(root, "index.html");
  const current = await readFile(currentPage, "utf8");
  await writeFile(currentPage, current.replace("<!-- CURRENT_CORRECTIONS:SUMMARY:START -->",
    "<!-- CURRENT_CORRECTIONS:SUMMARY:START -->\nstale correction prose"));
  await assert.rejects(generateMilestoneUpdates({ root, write: false }), /index\.html.*generated bytes are stale/u);

  await generateMilestoneUpdates({ root, write: true });
  const verifyPage = path.join(root, "verify.html");
  const verify = await readFile(verifyPage, "utf8");
  await writeFile(verifyPage, verify.replace(/git checkout [0-9a-f]{40}/u, "git checkout " + "0".repeat(40)));
  await assert.rejects(generateMilestoneUpdates({ root, write: false }), /verify\.html.*generated bytes are stale/u);
});

test("the checked-in page and feed are exact generated outputs", async () => {
  const [data] = await fixtures();
  const result = await generateMilestoneUpdates({ write: false });
  assert.equal(result.entries.length, data.entries.length);
});

test("updates are discoverable from every public HTML page and the locked-down static surface", async () => {
  const htmlPaths = PUBLIC_ROOT_PATHS.filter((relativePath) => relativePath.endsWith(".html"));
  for (const relativePath of htmlPaths) {
    const html = await readFile(path.join(repositoryRoot, relativePath), "utf8");
    assert.match(html, /<link rel="alternate" type="application\/atom\+xml" title="PNP Labs milestone updates" href="https:\/\/pnplabs\.com\.au\/updates\.xml">/u, relativePath);
    const expectedNavigation = [
      'href="index.html">Overview</a>',
      'href="updates.html">Updates</a>',
      'href="faq.html">FAQ</a>',
      'href="status.html">Formal status</a>',
      'href="review.html">Technical review</a>',
    ];
    let previousPosition = -1;
    for (const fragment of expectedNavigation) {
      const position = html.indexOf(fragment);
      assert.ok(position > previousPosition, `${relativePath}: missing or misordered ${fragment}`);
      previousPosition = position;
    }
    assert.match(html, /href="review\.html#contact">Contact<\/a>/u, relativePath);
  }
  assert.ok(PUBLIC_ROOT_PATHS.includes("updates.html"));
  assert.ok(PUBLIC_ROOT_PATHS.includes("updates.xml"));
  assert.equal(EXTENSIONLESS_REDIRECTS["/updates"], "/updates.html");
  assert.match(SECURITY_HEADERS["Content-Security-Policy"], /default-src 'self'/u);
  assert.doesNotMatch(SECURITY_HEADERS["Content-Security-Policy"], /https?:\/\//u);
  assert.match(await readFile(path.join(repositoryRoot, "sitemap.xml"), "utf8"), /https:\/\/pnplabs\.com\.au\/updates\.html/u);
  const home = await readFile(path.join(repositoryRoot, "index.html"), "utf8");
  assert.match(home, />Inspect the tracker<\/a>/u);
  assert.match(home, /class="proof-tape-graphic" role="img"/u);
  assert.doesNotMatch(home, /assets\/proof-progress\.svg/u);
  assert.match(
    await readFile(path.join(repositoryRoot, "assets/proof-progress.svg"), "utf8"),
    new RegExp(`${canonicalProgress.proofCompletion.percent}% ESTIMATE`, 'u')
  );
});

test("FAQ explains the superseded ratio and current fixed-weight boundary", async () => {
  const [data, status, index, inventory] = await fixtures();
  const progress = canonicalProgress.proofCompletion;
  const coverage = canonicalProgress.formalArtefactCoverage;
  const latestMilestone = status.formalPublicationMilestones.find(
    (milestone) => milestone.id === data.entries[0].milestoneId
  );
  const faq = await readFile(path.join(repositoryRoot, "faq.html"), "utf8");
  assert.match(faq, new RegExp(`Why did the progress figure change from 98% to about ${progress.percent}%\\?`, 'u'));
  assert.match(faq, /narrower scoped-row\/editorial measure/u);
  assert.match(faq, new RegExp(`${coverage.earnedRows} of ${coverage.totalRows} scoped publication rows earned`, 'u'));
  assert.match(faq, new RegExp(`uncertainty range of ${progress.uncertaintyLowPercent}% to ${progress.uncertaintyHighPercent}%`, 'u'));
  assert.match(faq, /five large proof blockers/u);
  assert.equal(index.formalPublicationMilestoneCounts.earned, coverage.earnedRows);
  assert.equal(index.formalPublicationMilestoneCounts.total, coverage.totalRows);
  assert.equal(latestMilestone.earned, true);
  assert.ok(latestMilestone.requiredTheorems.length > 0);
  for (const theorem of latestMilestone.requiredTheorems) {
    assert.ok(inventory.milestoneCandidates.some((candidate) => candidate.name === theorem), theorem);
  }
  assertCanonicalConceptCoverage(faq, latestMilestone.scope, 0.75, "FAQ latest scope");
  assertCanonicalConceptCoverage(faq, latestMilestone.nonClaim, 0.75, "FAQ latest non-claim");
  assertCanonicalConceptCoverage(faq, data.entries[0].plainLanguage.join(" "), 0.70, "FAQ latest update");
  assert.match(faq, /P = NP/u);
});

test("CLI accepts only generate mode or read-only check mode", () => {
  assert.deepEqual(parseArguments([]), { write: true });
  assert.deepEqual(parseArguments(["--check"]), { write: false });
  assert.throws(() => parseArguments(["--write"]), /usage/u);
});

test("batched publication permits a shared timestamp only for one exact source", async () => {
  const [data, status, index] = await fixtures();
  const batch = structuredClone(data);
  const first = batch.entries[0];
  const second = batch.entries[1];
  second.publishedAt = first.publishedAt;
  for (const field of ["commit", "tree", "publicationCoordinate"]) second.source[field] = first.source[field];
  const model = validateUpdatesModel(batch, status, index);
  assert.equal(model.entries[0].publishedAt, model.entries[1].publishedAt);
  assert.notEqual(model.entries[0].source.statusCoordinate, model.entries[1].source.statusCoordinate);
  assert.deepEqual(model.entries[1].progressSnapshot, second.progressSnapshot);
  assert.match(renderUpdatesHtml(model), /Milestones first published in one batch share a publication timestamp/u);
  assert.match(renderUpdatesHtml(model), /snapshot at the original formal milestone/u);
  for (const field of ["commit", "tree", "publicationCoordinate"]) {
    const drift = structuredClone(batch);
    drift.entries[1].source[field] = field === "publicationCoordinate" ? "DIFFERENT-PUBLICATION" : "b".repeat(40);
    assert.throws(() => validateUpdatesModel(drift, status, index), /shared publication timestamp requires the same batch source/u);
  }
});

test("timestamp order is chronological with canonical fractional seconds", async () => {
  const [data, status, index] = await fixtures();
  const ordered = structuredClone(data);
  const latestTime = Math.max(...[...ordered.entries, ...ordered.corrections]
    .map((row) => Date.parse(row.publishedAt)));
  const wholeSecond = Math.ceil(latestTime / 1000) * 1000 + 1000;
  ordered.entries[0].publishedAt = new Date(wholeSecond + 1).toISOString();
  ordered.entries[1].publishedAt = new Date(wholeSecond).toISOString().replace(".000Z", "Z");
  // Chronology is the tested boundary. Keep any correction-only current source
  // newer than the synthetic earned dates instead of making an old source current.
  const currentCorrection = ordered.corrections.find((row) =>
    row.source.commit === index.sourceProofCommitRef && row.source.tree === index.sourceTree);
  if (currentCorrection) {
    currentCorrection.publishedAt = new Date(wholeSecond + 1000).toISOString().replace(".000Z", "Z");
    ordered.corrections.sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));
  }
  validateUpdatesModel(ordered, status, index);
  const reversed = structuredClone(ordered);
  [reversed.entries[0].publishedAt, reversed.entries[1].publishedAt] =
    [reversed.entries[1].publishedAt, reversed.entries[0].publishedAt];
  assert.throws(() => validateUpdatesModel(reversed, status, index), /entries must be newest first/u);
  ordered.entries[0].publishedAt = new Date(wholeSecond).toISOString();
  assert.throws(() => validateUpdatesModel(ordered, status, index), /canonical RFC3339 UTC timestamp/u);
});
