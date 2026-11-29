import type { DeepPartial } from "fvtt-types/utils";
import type {
  CatalogMemberEntry,
  CatalogReadResult,
  CatalogRevisions,
  IdentifiedSource,
  PreparedSourceEnvironment,
  ReviewReason,
  RulesEdition,
  SourceEnvironment,
  SourceItemInput
} from "../../truesight/types/api-v1.d.ts";

export type { CatalogReadResult, SourceItemInput };

export type GroupingPreferences = {
  version: 2;
  enabled: boolean;
  pins: Record<string, string>;
  hidden: string[];
};

export interface SearchResultSystem {
  source?: {
    book?: unknown;
    custom?: unknown;
    rules?: unknown;
    page?: unknown;
  } | null;
  identifier?: string;
  level?: unknown;
  school?: unknown;
  activation?: { type?: unknown } | null;
  properties?: Iterable<unknown> | null;
  materials?: { cost?: unknown; consumed?: unknown } | null;
  rarity?: unknown;
  type?: { value?: unknown } | null;
  attunement?: unknown;
  details?: {
    cr?: unknown;
    type?: { value?: unknown } | null;
  } | null;
  traits?: { size?: unknown } | null;
  resources?: { legact?: { max?: unknown } | null } | null;
  [key: string]: unknown;
}

export interface SearchResultItem extends SourceItemInput {
  uuid: string;
  name?: string;
  img?: string;
  documentType: string;
  subType?: string;
  dragData?: Record<string, unknown>;
  show?: () => Promise<unknown> | unknown;
  system?: SearchResultSystem | null;
}

export interface SearchResultWrapper {
  item: SearchResultItem;
  [key: string]: unknown;
}

export type BrowseCatalogEntry =
  | (CatalogMemberEntry & { result: SearchResultWrapper })
  | {
      result: SearchResultWrapper;
      uuid: string;
      key: null;
      kind?: string | null;
      warning: ReviewReason | null;
      rules: RulesEdition | null;
      tags: string[];
      names: string[];
      srd?: boolean;
      [key: string]: unknown;
    };

export interface BrowseCatalog extends Omit<CatalogReadResult, "entries" | "groups"> {
  entries: Map<string, BrowseCatalogEntry>;
  groups: Map<string, BrowseCatalogEntry[]>;
}

export interface GroupedResultSet {
  key: string;
  kind: string | null;
  rules: RulesEdition | null;
  members: BrowseCatalogEntry[];
  representative: BrowseCatalogEntry;
  warning: ReviewReason | null;
  pinned: boolean;
}

export interface ResolvedSourceOption {
  value: string;
  label: string;
  title: string;
  section: "books" | "review";
  searchText?: string;
}

export interface ResolvedSourceDisplay extends IdentifiedSource {
  label: string;
  title: string;
  kind: "conflict" | "book" | "fallback";
  options: ResolvedSourceOption[];
  referenceIds: string[];
  keys: string[];
}

export interface QuickReferenceRecord {
  kind: string;
  book: string;
  names: readonly string[];
  classes?: readonly string[];
  category?: string | null;
  rarity?: string | null;
  attunement?: string | null;
}

export type FilterScheme = "items" | "spells" | "magic" | "monsters";

export interface CrRange {
  min: number | null;
  max: number | null;
}

export type FilterGroupValue = string[] | CrRange | null;

export interface FilterOptionDescriptor {
  value: string;
  label: string;
  data?: Record<string, unknown>;
}

export interface FilterGroupConfig {
  label: string;
  optional?: boolean;
  range?: boolean;
  options?: readonly FilterOptionDescriptor[];
}

export interface FilterState {
  version: 4;
  includeExternal: boolean;
  scheme: FilterScheme;
  profiles: Record<FilterScheme, Record<string, FilterGroupValue>>;
}

export interface FilterOptionEntry {
  value: string;
  label: string;
  title: string;
  count: number;
  section?: "books" | "review";
  searchText?: string;
  data?: Record<string, unknown>;
}

export type FilterOptionsByScheme = Partial<Record<FilterScheme, Record<string, FilterOptionEntry[]>>>;

export interface FilterItemData {
  isItem: boolean;
  spell: boolean;
  monster: boolean;
  magic: boolean;
  source: ResolvedSourceDisplay;
  sourceKey: string | undefined;
  cr: number | null;
  referenceMatched: boolean;
  values: Record<string, string[]>;
}

export interface FilterConfig {
  typeLabels?: Partial<Record<string, string>>;
  spellSchools?: Record<string, unknown>;
  activationTypes?: Record<string, unknown>;
}

export type SortDirection = "asc" | "desc";
export type SortNameOrder = "local" | "english";

export interface SortRule {
  field: string;
  direction: SortDirection;
}

export interface SortProfile {
  mode: "auto" | "manual";
  keys: SortRule[];
  nameOrder: SortNameOrder;
}

export interface SortingState {
  version: 1;
  profiles: Record<FilterScheme, SortProfile>;
}

export type BrowseWindowInstance = foundry.applications.api.ApplicationV2.Any & {
  close(
    options?: DeepPartial<foundry.applications.api.ApplicationV2.ClosingOptions> & {
      restoreFocus?: boolean;
    }
  ): Promise<unknown>;
};

export interface BrowsePosition {
  width?: number;
  height?: number;
  left?: number;
  top?: number;
}

export interface BrowseIndexAdapter {
  readonly identity: unknown;
  readonly filterConfig: FilterConfig;
  search(query: string, accept: (result: SearchResultWrapper) => boolean): SearchResultWrapper[];
  sourceEnvironment(): SlowInsertEnvironment;
}

export interface BrowseCatalogState {
  index: unknown;
  options: FilterOptionsByScheme;
  acceptRules: (result: SearchResultWrapper) => boolean;
  dataCache: WeakMap<SearchResultItem, FilterItemData>;
  environment: PreparedSlowInsertEnvironment;
  grouping: BrowseCatalog;
  revisions: CatalogRevisions | null;
}

export interface BrowsePageState {
  groups: GroupedResultSet[];
  diagnosticGroups: GroupedResultSet[];
  diagnosticsExpanded: boolean;
  environment: PreparedSlowInsertEnvironment;
  rawCount: number;
  shown: number;
  diagnosticPageSize: number;
  query: string;
  scheme: FilterScheme;
}

export interface SlowInsertEnvironment extends SourceEnvironment {
  lang?: string;
  localize?: (key: string) => string;
  referenceLookup?: (item: SearchResultItem, source: ResolvedSourceDisplay) => QuickReferenceRecord | null;
  typeLabels?: Partial<Record<string, string>>;
}

export type PreparedSlowInsertEnvironment = PreparedSourceEnvironment & SlowInsertEnvironment;
