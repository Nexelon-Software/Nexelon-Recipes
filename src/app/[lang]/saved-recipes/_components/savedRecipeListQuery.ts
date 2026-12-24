import type { QueryKey, UseQueryResult } from "@tanstack/react-query";

export function savedRecipeListOptions(queryKey: QueryKey, openingId: string) {
  // Keep the tRPC prefix for invalidation and isolate each opening's response.
  return {
    queryKey: [...queryKey, openingId],
    refetchOnMount: "always",
  } as const;
}

export function verifiedSavedRecipeData<T>(
  query: Pick<UseQueryResult<T>, "data" | "isFetchedAfterMount">,
) {
  // A cached result can contain names and links the viewer can no longer access.
  return query.isFetchedAfterMount ? query.data : undefined;
}
