import { supabase } from '../lib/supabase';

export interface CaptionContext {
  sopTitle?: string;
  heading?: string;
}

/**
 * Fire-and-forget: asks the caption-image function to generate + cache a
 * description for a just-uploaded image. Never awaited by callers — an
 * upload should never be slowed down or fail because captioning did.
 * Optional context (SOP title + nearest heading) makes the AI description
 * reflect which procedure the image actually illustrates.
 */
export function requestImageCaption(imageUrl: string, context?: CaptionContext): void {
  supabase.functions.invoke('caption-image', { body: { imageUrl, ...context } }).catch(() => {});
}

/** Read-only cache lookup — never triggers a vision call. Null if not yet captioned. */
export async function fetchImageCaption(imageUrl: string): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke<{ caption: string | null }>(
    'caption-image',
    {
      body: { imageUrl, action: 'fetch' },
    },
  );
  if (error) throw new Error(error.message);
  return data?.caption ?? null;
}

/** Admin-only: overrides the cached caption with manually-written text. */
export async function updateImageCaption(imageUrl: string, caption: string): Promise<void> {
  const { error } = await supabase.functions.invoke('caption-image', {
    body: { imageUrl, action: 'update', caption },
  });
  if (error) throw new Error(error.message);
}

/** Admin-only: forces a fresh AI description regardless of what's cached, and returns it. */
export async function regenerateImageCaption(imageUrl: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke<{ caption: string }>('caption-image', {
    body: { imageUrl, action: 'regenerate' },
  });
  if (error) throw new Error(error.message);
  if (!data?.caption) throw new Error('No caption returned');
  return data.caption;
}
