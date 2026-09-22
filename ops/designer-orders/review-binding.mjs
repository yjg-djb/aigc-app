/** Fixed new proof identity. Importing this module never dispatches a review. */
import { createHash } from 'node:crypto';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const designerReview = Object.freeze({
  probeId: '69717a06-9661-4654-84f0-3d023aa994cd',
  previousProbeId: '00bcaab9-8079-455d-b817-ffe116cee3c7',
  scopeHash: '3c7e4d1958aa685771ea9b448481a43c300eb5a790f82bc6f3eee207deeee528',
  maximumCalls: 18,
  previousUsed: 13,
  unresolved: 2,
  maximumAdditionalCalls: 1,
  imageBytes: 1839859,
  imageSha256: '079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847',
});
export const designerAcceptanceId = digest({ scopeHash: designerReview.scopeHash, probeId: designerReview.probeId });

export function validateDesignerReviewTransition(before, after) {
  const refuse = () => { throw Error('DESIGNER_REVIEW_TRANSITION_REFUSED'); };
  for (const value of [before, after]) {
    if (!value || value.scopeHash !== designerReview.scopeHash || value.acceptanceId !== designerAcceptanceId
      || value.maxCalls !== 18 || value.otherCount !== 13 || value.unresolved !== 2
      || !['historySha256', 'budgetsSha256'].every(key => typeof value[key] === 'string' && /^[a-f0-9]{64}$/u.test(value[key]))) refuse();
  }
  if (before.used !== 13 || before.newState !== null || before.newAllowed !== false || before.newFresh !== false
    || after.used !== 14 || after.newState !== 'completed' || after.newAllowed !== true || after.newFresh !== true
    || before.historySha256 !== after.historySha256 || before.budgetsSha256 !== after.budgetsSha256) refuse();
  return true;
}

export function rebindDesignerLauncher(source) {
  if (typeof source !== 'string' || source.split(`const probeId = "${designerReview.previousProbeId}";`).length !== 2
    || !source.includes('environment.APP_SCHEMA_VERSION !== "0138_designer_order_intents"')
    || source.includes(designerReview.probeId)) throw Error('DESIGNER_REVIEW_LAUNCHER_REFUSED');
  return source.replace(`const probeId = "${designerReview.previousProbeId}";`, `const probeId = "${designerReview.probeId}";`);
}

// Derive source only. The host still needs its new fixed baseline, durable
// intent/receipt and explicit one-call authorization before executing this.
export function deriveDesignerReviewProbe(source) {
  const sha = createHash('sha256').update(source).digest('hex');
  if (sha !== 'a3738fbcee5ce71a2242a96ab3ffe4b3ed7b591f8e82535da9e8c4b70dfff036') {
    throw Error('DESIGNER_REVIEW_PROBE_SOURCE_REFUSED');
  }
  const replace = (before, after) => {
    if (source.split(before).length !== 2) throw Error('DESIGNER_REVIEW_PROBE_SOURCE_REFUSED');
    source = source.replace(before, after);
  };
  replace(`const probeId = '${designerReview.previousProbeId}';`, `const probeId = '${designerReview.probeId}';`);
  replace('const acceptanceId = hash(JSON.stringify({scopeHash: prior.scopeHash, probeId}));',
    `if (prior.scopeHash !== '${designerReview.scopeHash}') throw Error('REVIEW_SCOPE_CHANGED');\n  const acceptanceId = hash(JSON.stringify({scopeHash: prior.scopeHash, probeId}));\n  if (acceptanceId !== '${designerAcceptanceId}') throw Error('REVIEW_BINDING_CHANGED');`);
  return source;
}
