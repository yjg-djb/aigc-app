/** Loading plan (user-approved 2026-11-09): a work opened from the feed, a profile or search shows its cover, title
 * and author at once while its detail is read. Public presentation only (what the lists already show); never
 * metrics, viewer state or private fields. In memory only, bounded, never persisted. */
export type ContentPreview = { readonly title: string; readonly coverUrl: string | null; readonly kind: string; readonly authorName: string };

const LIMIT = 300;
const previews = new Map<string, ContentPreview>();

export function rememberContentPreview(content: { readonly id: string; readonly title: string; readonly coverUrl: string | null; readonly kind: string; readonly author: { readonly name: string } }) {
  if (!content.id || !content.title) return;
  previews.delete(content.id);
  previews.set(content.id, { title: content.title, coverUrl: content.coverUrl, kind: content.kind, authorName: content.author.name });
  while (previews.size > LIMIT) previews.delete(previews.keys().next().value!);
}

export function contentPreview(id: string): ContentPreview | null {
  return previews.get(id) ?? null;
}

/** Tests only. */
export function clearContentPreviews() { previews.clear(); }
