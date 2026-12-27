export interface ActivityPage {
  items: any[];
  hasMore: boolean;
}

export function normalizeActivityPage(data: any, offset: number, limit = 20): ActivityPage {
  const items: any[] = Array.isArray(data?.results)
    ? data.results.map((entry: any) =>
        entry.tx
          ? {
              ...entry.tx,
              nft_transfers: entry.nft_transfers || [],
              ft_transfers: entry.ft_transfers || [],
              stx_transfers: entry.stx_transfers || [],
            }
          : entry
      )
    : [];
  const total = typeof data?.total === "number" ? data.total : null;
  return { items, hasMore: total === null ? items.length === limit : offset + items.length < total };
}
