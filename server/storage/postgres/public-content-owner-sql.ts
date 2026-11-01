/** One public-read rule across feed, cached recommendations, creator pages, search and history.
 * A scheduled deletion is reversible, so visibility returns if the owner explicitly cancels it. */
function alias(value: string): string {
  if (!/^[a-z_][a-z0-9_]*$/u.test(value)) throw Error("PUBLIC_CONTENT_SQL_ALIAS_INVALID");
  return value;
}
export function publicProfileVisibleSql(profile: string): string { return `${alias(profile)}.account_status='active'`; }
export function publicContentOwnerSql(content: string): string {
  return `exists(select 1 from public.profiles visible_owner where visible_owner.id=${alias(content)}.user_id and ${publicProfileVisibleSql("visible_owner")})`;
}
