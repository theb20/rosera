import { useQuery } from '@tanstack/react-query'
import { apiRequest } from './api'
import { queryKeys } from './queryKeys'

export function usePublicAdminConfig<T>(key: string, fallback: T): { value: T; error: string } {
  const query = useQuery({
    queryKey: queryKeys.adminConfig(key),
    queryFn: () => apiRequest<{ value: T | null }>(
      `/v1/catalog/admin-config/${encodeURIComponent(key)}`,
    ),
    staleTime: 5 * 60_000,
  })
  const cause = query.failureReason ?? query.error

  return {
    value: query.data?.value ?? fallback,
    error: cause instanceof Error ? cause.message : '',
  }
}
