export function publicationPolicyDecision(text: string, initial: "allow" | "review" | "block", requireReview: boolean, rules: readonly { term: string; match_mode: string; decision: string }[]): "allow" | "review" | "block" {
  const normalized = text.normalize("NFKC").toLowerCase();
  let decision = initial;
  for (const rule of rules) {
    const term = rule.term.normalize("NFKC").toLowerCase().trim();
    if (!term || !(rule.match_mode === "exact" ? normalized === term : normalized.includes(term))) continue;
    if (rule.decision === "block") return "block";
    if (rule.decision === "review" && decision === "allow") decision = "review";
  }
  return requireReview && decision === "allow" ? "review" : decision;
}
