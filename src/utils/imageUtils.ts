/**
 * Convert a Google Drive share link to a direct image URL.
 * Any other URL (already direct, empty) is returned unchanged.
 *
 * Drive share link formats handled:
 *   https://drive.google.com/file/d/<ID>/view?...
 *   https://drive.google.com/open?id=<ID>
 */
export function resizeImageUrl(url: string | null, size: string): string | null {
  if (!url) return null;
  return url.replace(/sz=w\d+/, `sz=${size}`);
}

/**
 * Rewrite a Supabase Storage public object URL to the render/image transform
 * endpoint so a caller can request a resized/recompressed version instead of
 * downloading the full original asset (upload-time compression already caps
 * originals at ~800px, but a 52-200px grid/list thumbnail doesn't need that
 * much). No-op for any URL that isn't a Supabase Storage public object URL —
 * resizeImageUrl above already handles the Google Drive case.
 *
 * `height` should be the proportional height for the requested `width`
 * (computed from the photo's stored aspect ratio) when the caller has it.
 * Without it, Supabase's transform leaves height at the source image's
 * original pixel count instead of scaling it down with width — silently
 * distorting the downloaded thumbnail's aspect ratio (e.g. a landscape photo
 * comes back shaped like a portrait), which then makes client-side
 * contentFit="cover" crop the wrong axis. `resize=contain` guards against
 * any server-side crop if rounding makes the height slightly off.
 */
export function resizeSupabaseImageUrl(
  url: string | null,
  width: number,
  height?: number,
  quality = 70,
): string | null {
  if (!url) return null;
  const marker = '/storage/v1/object/public/';
  const idx = url.indexOf(marker);
  if (idx === -1) return url;
  const base = url.slice(0, idx);
  const rest = url.slice(idx + marker.length);
  const heightParams = height ? `&height=${height}&resize=contain` : '';
  return `${base}/storage/v1/render/image/public/${rest}?width=${width}&quality=${quality}${heightParams}`;
}

export function normaliseImageUrl(raw: string | undefined, size = 'w400'): string | null {
  const url = (raw ?? '').trim();
  if (!url) return null;

  // Extract Drive file ID
  let match = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (!match) match = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);

  if (match?.[1]) {
    return `https://drive.google.com/thumbnail?id=${match[1]}&sz=${size}`;
  }

  return url;
}
