export interface SopCategory {
  id: string;
  name: string;
  parentId: string | null;
  position: number;
}

export interface Sop {
  id: string;
  title: string;
  categoryId: string;
  categoryName: string;
  categoryPosition: number;
  position: number;
}

export interface SopVersion {
  id: string;
  sopId: string;
  name: string;
  content: BnBlock[];
  contentHash: string | null;
  notionPageId: string | null;
  updatedAt: string;
}

export interface SopVersionStub {
  versionId: string;
  versionName: string;
  positionLabel: string; // 'all' | 'bar' | etc.
}

// ── BlockNote inline nodes ────────────────────────────────────────────────────

export type BnInlineStyle = {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  code?: boolean;
  textColor?: string;
  backgroundColor?: string;
};

export type BnTextNode = {
  type: 'text';
  text: string;
  styles: BnInlineStyle;
};

export type BnLinkNode = {
  type: 'link';
  href: string;
  content: BnTextNode[];
};

export type BnInlineNode = BnTextNode | BnLinkNode;

export type BnTableCell = {
  type: 'tableCell';
  content: BnInlineNode[];
  props?: {
    colspan?: number;
    rowspan?: number;
    backgroundColor?: string;
    textColor?: string;
    textAlignment?: string;
    isHeader?: boolean;
  };
};

export type BnTableRow = {
  type: 'tableRow';
  cells: BnTableCell[];
};

export type BnTableContent = {
  type: 'tableContent';
  rows: BnTableRow[];
};

// A single BlockNote block
export interface BnBlock {
  id: string;
  type: string;
  props: Record<string, unknown>;
  content: BnInlineNode[] | BnTableContent | [];
  children: BnBlock[];
}

// SOP as it appears in the list — enriched with version stubs for the location
export interface SopListItem extends Sop {
  versionStubs: SopVersionStub[];
}
