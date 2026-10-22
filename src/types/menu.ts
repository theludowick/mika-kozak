import { z } from 'zod';
import type { BnBlock } from './sop';

// ── Raw CSV row schema (kept for tests / legacy reference) ──────────────────

export const MenuRowSchema = z.object({
  id: z.string().optional(),
  related: z.string().optional(),
  category: z.string().optional(),
  'sub-category': z.string().optional(),
  name: z.string().optional(),
  location: z.string().optional(),
  e_ingredients: z.string().optional(),
  r_ingredients: z.string().optional(),
  e_description: z.string().optional(),
  r_description: z.string().optional(),
  e_presentation: z.string().optional(),
  r_presentation: z.string().optional(),
  e_takeout: z.string().optional(),
  r_takeout: z.string().optional(),
  e_facts: z.string().optional(),
  r_facts: z.string().optional(),
  image: z.string().optional(),
});

export type MenuRow = z.infer<typeof MenuRowSchema>;

// ── Location types ──────────────────────────────────────────────────────────

export type EateryLocationCode = 'VD' | 'NW';
export type RestaurantLocationCode = 'LG' | 'GT' | 'NT';
export type LocationCode = EateryLocationCode | RestaurantLocationCode;

export const EATERY_LOCATIONS: EateryLocationCode[] = ['VD', 'NW'];
export const RESTAURANT_LOCATIONS: RestaurantLocationCode[] = ['LG', 'GT', 'NT'];
export const ALL_LOCATIONS: LocationCode[] = [...EATERY_LOCATIONS, ...RESTAURANT_LOCATIONS];

export const LOCATION_NAMES: Record<LocationCode, string> = {
  GT: 'Gastown',
  NW: 'New West',
  VD: 'Victoria Drive',
  LG: 'Langley',
  NT: 'North Vancouver',
};

// ── Photo ───────────────────────────────────────────────────────────────────

export interface MenuItemPhoto {
  id: string;
  imageUrl: string;
  locations: LocationCode[];
  note: string | null;
  sortOrder: number;
  /** Natural pixel dimensions, captured at upload time — null for photos uploaded before this existed */
  width: number | null;
  height: number | null;
}

// ── Parsed menu item ────────────────────────────────────────────────────────

export interface MenuItemFields {
  ingredients: BnBlock[];
  description: BnBlock[];
  presentation: BnBlock[];
  takeout: BnBlock[];
  facts: BnBlock[];
  upsell: BnBlock[];
}

// Per-location field overrides; any subset of MenuItemFields plus optional relatedIds
export type MenuItemOverrides = Partial<
  Record<LocationCode, Partial<MenuItemFields & { relatedIds: string[] }>>
>;

export interface MenuItem {
  /** Supabase UUID — used for navigation and DB references */
  id: string;
  /** Original CSV id column value — used to resolve related items */
  csvId: string;
  relatedIds: string[];
  name: string;
  category: string;
  subCategory: string;
  locations: LocationCode[];
  /** Thumbnail: first uploaded photo URL, or legacy CSV image URL */
  imageUrl: string | null;
  /** All uploaded photos for this item, ordered by sort_order */
  photos: MenuItemPhoto[];
  fields: MenuItemFields; // base values shared across locations
  overrides: MenuItemOverrides; // per-location field overrides
  /** Plain-text mirror of fields.ingredients (base only), for search */
  ingredientsText: string;
}

export function resolveField(
  item: MenuItem,
  location: LocationCode,
  field: keyof MenuItemFields,
): BnBlock[] {
  return item.overrides[location]?.[field] ?? item.fields[field];
}

export function resolveRelatedIds(item: MenuItem, location: LocationCode): string[] {
  return item.overrides[location]?.relatedIds ?? item.relatedIds;
}

// ── Category (DB-managed ordering) ──────────────────────────────────────────

export interface Category {
  id: string;
  name: string;
  sortOrder: number;
}

// ── Filter state ────────────────────────────────────────────────────────────

export interface MenuFilters {
  search: string;
  category: string;
  subCategory: string;
}
