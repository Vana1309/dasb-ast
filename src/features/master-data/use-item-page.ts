"use client";

import { useCallback, useEffect, useState } from "react";
import { useResource } from "@/components/operations";
import { createClient } from "@/lib/supabase/client";
import type { Item } from "./catalog";

export const PAGE_SIZE = 12;

// Keep large item catalogs on the server. The trip picker only needs its first 50 matches.
export function useItemPage(search: string, page: number, readyOnly = false) {
  const [term, setTerm] = useState(search.trim());
  useEffect(() => {
    const id = setTimeout(() => setTerm(search.trim()), 250);
    return () => clearTimeout(id);
  }, [search]);
  const load = useCallback(async () => {
    const start = page * PAGE_SIZE;
    const { data, error, count } = await createClient()
      .rpc("search_items", { p_term: term, p_ready_only: readyOnly }, readyOnly ? {} : { count: "exact" })
      .range(start, start + (readyOnly ? 50 : PAGE_SIZE - 1));
    if (error) throw error;
    return { rows: data as Item[], count: count ?? data.length };
  }, [term, page, readyOnly]);
  const resource = useResource(load);
  const pending = term !== search.trim();
  return { ...resource, loading: resource.loading || pending, data: pending ? undefined : resource.data };
}
