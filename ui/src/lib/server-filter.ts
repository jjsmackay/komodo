// The Server filter of the resource list pages.
//
// No `@/` imports: `node --test src/lib/server-filter.test.mjs`
// loads this file directly.

/** The resource types whose list query filters by `specific.server_ids`. */
const SERVER_QUERY_TYPES = ["Stack", "Deployment", "Repo"];

/** The resource types whose list query filters by `specific.update_available`. */
const UPDATE_AVAILABLE_QUERY_TYPES = ["Stack", "Deployment"];

/** Whether a resource list table filters by Server. */
export function serverFilterApplies(
  type: string,
  showServerQuery: boolean | undefined,
): boolean {
  return !!showServerQuery && SERVER_QUERY_TYPES.includes(type);
}

/** Whether a resource list table filters by Pending Update. */
export function updateAvailableFilterApplies(
  type: string,
  showAvailableUpdatesQuery: boolean | undefined,
): boolean {
  return (
    !!showAvailableUpdatesQuery && UPDATE_AVAILABLE_QUERY_TYPES.includes(type)
  );
}

/**
 * The `specific` of a resource list query: the selected Servers
 * (when the filter applies and any are selected), the Pending Update
 * flag (when its switch is shown), then the caller's `specific`, which
 * wins (eg. a Server page's hosted resources tab, filtering by its own
 * Server). The caller's `specific` as is when nothing is added.
 */
export function listQuerySpecific<Specific extends object>({
  type,
  showServerQuery,
  serverIds,
  showAvailableUpdatesQuery,
  filterUpdateAvailable,
  specific,
}: {
  type: string;
  showServerQuery?: boolean;
  serverIds: string[];
  showAvailableUpdatesQuery?: boolean;
  filterUpdateAvailable: boolean;
  specific?: Specific;
}):
  Specific | { server_ids?: string[]; update_available?: boolean } | undefined {
  const servers =
    serverFilterApplies(type, showServerQuery) && serverIds.length > 0;
  const updates = updateAvailableFilterApplies(type, showAvailableUpdatesQuery);
  if (!servers && !updates) return specific;
  return {
    ...(servers ? { server_ids: serverIds } : {}),
    ...(updates ? { update_available: filterUpdateAvailable } : {}),
    ...specific,
  };
}

/**
 * The selected Server ids which resolve to a Server: a deleted
 * Server's id is neither shown nor sent. All of them while `servers`
 * (the Servers the ids resolve to) is not loaded.
 */
export function knownServerIds(
  selected: string[],
  servers: { id: string }[] | undefined,
): string[] {
  if (!servers) return selected;
  const known = selected.filter((id) =>
    servers.some((server) => server.id === id),
  );
  // The same array when none are dropped, so the selection
  // stays stable (eg. for an effect) as the Servers load.
  return known.length === selected.length ? selected : known;
}

/**
 * The Server ids in the page URL's `server` search params, without
 * blanks or repeats, which only a hand edited or odd shared URL has.
 */
export function serverParamIds(values: string[]): string[] {
  return [...new Set(values.filter((value) => value))];
}
