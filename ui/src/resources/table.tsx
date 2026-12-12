import { Group, Stack, StackProps } from "@mantine/core";
import {
  AnyResourceQuery,
  RequiredResourceComponents,
  ResourceComponents,
  ResourceTypeDependent,
  UsableResource,
} from ".";
import ResourceNotFound from "./not-found";
import ListPagination from "@/components/list-pagination";
import { LabelledSwitch, SearchInput, TableSkeleton } from "mogh_ui";
import TemplateQuerySelector from "@/components/template-query-selector";
import TagsFilter from "@/components/tags/filter";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  useDebouncedTermSearch,
  useFilterByUpdateAvailable,
  useRead,
  useSelectedResources,
  useTagsFilter,
  useTemplatesQueryBehavior,
  useCanCreate,
} from "@/lib/hooks";
import ServerShowStats from "./server/show-stats";
import ExportToml from "@/components/export-toml";
import ResourceMultiSelector from "./multi-selector";
import { useSearchParams } from "react-router-dom";
import { Types } from "komodo_client";
import {
  knownServerIds,
  listQuerySpecific,
  serverFilterApplies,
  serverParamIds,
  updateAvailableFilterApplies,
} from "@/lib/server-filter";

export interface ResourceTableProps extends StackProps {
  type: UsableResource;
  showTagsQuery?: boolean;
  showTemplateQuery?: boolean;
  showAvailableUpdatesQuery?: boolean;
  /**
   * Filter by Server (Stacks, Deployments and Repos), kept in
   * the page URL's `server` search params. For the list pages.
   */
  showServerQuery?: boolean;
  newProps?: Parameters<RequiredResourceComponents["New"]>[0];
  specific?: AnyResourceQuery["specific"];
}

export default function ResourceTable({
  type,
  showTagsQuery,
  showTemplateQuery,
  showAvailableUpdatesQuery,
  showServerQuery,
  newProps,
  specific,
  ...stackProps
}: ResourceTableProps) {
  // Mirrors the backend create permission for this resource type.
  const canCreate = useCanCreate(type);

  // The rows picked for the batch executions belong to this table: the
  // selection is one per resource type, so the Stacks picked on /stacks
  // stayed picked in a Server's Stacks table, whose Execute menu then
  // ran on rows it doesn't show. Cleared when the table goes.
  const [, setSelected] = useSelectedResources(type);
  useEffect(() => () => setSelected([]), [setSelected]);

  const [page, setPage] = useState(0);

  const { search, setSearch, terms } = useDebouncedTermSearch({
    onUpdate: () => setPage(0),
  });

  const [filterUpdateAvailable, toggleFilterUpdateAvailable] =
    useFilterByUpdateAvailable();

  const tags = useTagsFilter();
  const [templates] = useTemplatesQueryBehavior();

  const serverFilterOn = serverFilterApplies(type, showServerQuery);
  const { serverIds, setServerIds } = useServerFilter(serverFilterOn);

  // Server side sort, passed up from the table.
  // The sort keys are resource type specific, so ignore
  // any sort captured on a previously selected type.
  const [_sort, _setSort] = useState<{
    type: UsableResource;
    sort_by?: string;
    sort_desc?: boolean;
  }>({ type });
  const sort = _sort.type === type ? _sort : { type };
  const setSort = useCallback(
    (sort: { sort_by?: string; sort_desc?: boolean }) =>
      _setSort({ type, ...sort }),
    [type],
  );

  const query: AnyResourceQuery = useMemo(
    () => ({
      terms,
      tags: showTagsQuery ? tags : undefined,
      templates: showTemplateQuery ? templates : undefined,
      specific: listQuerySpecific({
        type,
        showServerQuery,
        serverIds,
        showAvailableUpdatesQuery,
        filterUpdateAvailable,
        specific,
      }),
    }),
    [
      type,
      terms,
      showTagsQuery,
      tags,
      showTemplateQuery,
      templates,
      showAvailableUpdatesQuery,
      filterUpdateAvailable,
      showServerQuery,
      serverIds,
      specific,
    ],
  );

  const resourcesData = useRead(
    `List${type}s`,
    {
      query,
      page,
      sort_by: sort.sort_by as ResourceTypeDependent,
      sort_desc: sort.sort_desc,
    },
    {
      refetchInterval: 15_000,
      // Keep the previous rows visible while fetching after a query key
      // change (page / sort / search / filters) to prevent table flashing.
      // Must NOT keep them across a change of resource type.
      placeholderData: (prev, prevQuery) =>
        prevQuery?.queryKey[0] === `List${type}s` ? prev : undefined,
    },
  ).data;
  // A stable empty list while loading, for the table memo below.
  const resources = useMemo(() => resourcesData ?? [], [resourcesData]);

  // Set to page 0 whenever the resource type, any filter,
  // or the sort changes, otherwise the query can point past
  // the last page and come back empty.
  useEffect(() => {
    setPage(0);
  }, [
    type,
    tags,
    templates,
    filterUpdateAvailable,
    serverIds,
    sort.sort_by,
    sort.sort_desc,
  ]);

  const RC = ResourceComponents[type];

  const Table = useMemo(
    () =>
      resources && RC ? (
        <RC.Table resources={resources} onServerSort={setSort} />
      ) : (
        <TableSkeleton />
      ),
    [RC, resources, setSort],
  );

  if (!RC) {
    return <ResourceNotFound type={type} />;
  }

  return (
    <Stack {...stackProps}>
      <Group w={{ base: "100%", xs: "fit-content" }}>
        {canCreate && <RC.New {...newProps} />}
        <RC.BatchExecutions />
        <ListPagination
          page={page}
          setPage={setPage}
          count={resources.length}
        />
        <SearchInput value={search} onSearch={setSearch} />
        {showTagsQuery && <TagsFilter />}
        {serverFilterOn && (
          <ResourceMultiSelector
            type="Server"
            value={serverIds}
            onChange={setServerIds}
            byId
          />
        )}
        {updateAvailableFilterApplies(type, showAvailableUpdatesQuery) && (
          <LabelledSwitch
            label="Pending Update"
            checked={filterUpdateAvailable}
            onCheckedChange={toggleFilterUpdateAvailable}
            opacity={0.7}
            fz="sm"
          />
        )}
        {showTemplateQuery && <TemplateQuerySelector />}
        {type === "Server" && <ServerShowStats />}
        <ExportToml listQuery={{ type, query }} tags={tags} />
      </Group>

      {Table}
    </Stack>
  );
}

/**
 * The Server filter, kept in the page URL as repeated `server` search
 * params, so it survives a reload, can be shared, and is dropped on
 * moving to another list page. `serverIds` holds only the ids of
 * Servers which exist once they load ([knownServerIds]): a deleted
 * Server's id is neither shown nor sent, and leaves the URL with the
 * next change. Off (nothing read or written) unless `enabled`.
 */
function useServerFilter(enabled: boolean) {
  const [params, setParams] = useSearchParams();
  // A string, so the selection is stable across renders.
  const selectedKey = enabled
    ? serverParamIds(params.getAll("server")).join("\n")
    : "";
  const selected = useMemo(
    () => (selectedKey ? selectedKey.split("\n") : []),
    [selectedKey],
  );

  const servers = useRead(
    "ListServers",
    {
      query: {
        names: selected,
        templates: Types.TemplatesQueryBehavior.Include,
      },
      limit: selected.length,
    },
    { enabled: selected.length > 0 },
  ).data;

  const serverIds = useMemo(
    () => knownServerIds(selected, servers),
    [selected, servers],
  );

  const setServerIds = useCallback(
    (ids: string[]) =>
      setParams(
        (params) => {
          const next = new URLSearchParams(params);
          next.delete("server");
          for (const id of ids) next.append("server", id);
          return next;
        },
        // Picks don't add Back button entries.
        { replace: true },
      ),
    [setParams],
  );

  return { serverIds, setServerIds };
}
