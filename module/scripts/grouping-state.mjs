// @ts-check

// Truesight owns reviews; Slow Insert stores current browsing preferences.
/**
 * @param {{ id?: string } | null | undefined} world
 * @param {{ id?: string } | string | null | undefined} user
 * @returns {`browseGrouping-${string}`}
 */
export const preferenceSettingKey = (world, user) => {
  const userId = typeof user === 'string' ? user : user?.id;
  return `browseGrouping-${encodeURIComponent(world?.id ?? 'unknown')}-${encodeURIComponent(userId ?? 'unknown')}`;
};

/**
 * @param {any} [value]
 * @returns {import('../../types/slow-insert.d.ts').GroupingPreferences}
 */
export function normalizeGrouping(value) {
  const saved=value?.version===2?value:{};
  const pins=Object.fromEntries(Object.entries(saved.pins??{}).filter(([key,uuid])=>key.length<500&&typeof uuid==="string"&&uuid.length<500).slice(0,5000));
  return {version:2,enabled:saved.enabled!==false,pins};
}
