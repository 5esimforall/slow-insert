/**
 * Minimal Foundry configuration augmentations for Slow Insert.
 * Core Foundry globals and types are provided by `fvtt-types`.
 */

import type {
  CatalogRevisions,
  CatalogStatusState,
  DomainChangeEvent,
  PublicationInput,
  TruesightApi,
} from "../../truesight/types/api-v1.d.ts";
import type {
  GroupingPreferences,
  SearchResultWrapper,
} from "./slow-insert.d.ts";

export interface SlowInsertApi {
  open: () => void;
  close: () => void;
  toggle: () => void;
  registerPublications: (providerId: string, records: readonly PublicationInput[]) => () => boolean;
  unregisterPublications: (providerId: string) => boolean;
}

export interface TruesightChangedEvent extends DomainChangeEvent {
  reason?: string;
  status?: CatalogStatusState | string;
  revisions?: CatalogRevisions;
}

export interface QuickInsertApi {
  hasIndex?: boolean;
  searchLib?: { index?: unknown };
  search: (
    query: string,
    filter?: (result: SearchResultWrapper) => boolean,
    maxResults?: number,
  ) => SearchResultWrapper[];
  forceIndex: () => Promise<void>;
}

declare module "fvtt-types/configuration" {
  interface ModuleConfig {
    "slow-insert": {
      api?: SlowInsertApi;
    };
    truesight: {
      api?: TruesightApi;
    };
    "cold-fish": {
      api?: unknown;
    };
    "quick-insert": Record<string, never>;
  }

  interface RequiredModules {
    "slow-insert": true;
  }

  interface SettingConfig {
    "slow-insert.rulesDisplay": "system" | "5e" | "5r";
    "slow-insert.searchInWindow": boolean;
    "slow-insert.query": string;
    "slow-insert.filters": Record<string, unknown>;
    "slow-insert.sorting": Record<string, unknown>;
    "slow-insert.browsePosition": Record<string, unknown>;
    "slow-insert.filterExpansion": Record<string, Record<string, boolean>>;
    "slow-insert.collapseDiagnostics": boolean;
    [key: `slow-insert.browseGrouping-${string}`]: GroupingPreferences;
    "quick-insert.gmOnly": boolean;
    "quick-insert.automaticIndexing": number;
    "quick-insert.embeddedIndexing": boolean;
    "dnd5e.rulesVersion": string;
  }

  namespace Hooks {
    interface HookConfig {
      "QuickInsert:IndexCompleted": () => void;
      truesightChanged: (change: TruesightChangedEvent) => void;
      slowInsertPreferencesChanged: (preferences: GroupingPreferences) => void;
      slowInsertDiagnosticsChanged: (enabled: boolean) => void;
    }
  }
}

declare global {
  var dnd5e: { registry?: { spellLists?: {
    forSpell(uuid: string): Iterable<{ metadata: {type?: string; identifier?: string} }>;
  } } } | undefined;
  var QuickInsert: QuickInsertApi | undefined;

  interface CONFIG {
    DND5E?: {
      spellSchools?: Record<string, unknown>;
      abilityActivationTypes?: Record<string, unknown>;
      sourceBooks?: Record<string, string>;
    };
  }

  namespace CONFIG {
    interface UI {
      slowinsert: {
        new (...args: never): foundry.applications.sidebar.AbstractSidebarTab.Any & {
          panel?: import("../module/scripts/panel.mjs").SlowInsertPanel | null;
        };
      };
    }
  }
}
