import { describe, expect, it } from 'vitest'
import { beginLoadingRequest, getActiveRequests, subscribeToLoading } from './loading'

describe('global loading state', () => {
  it('reste actif tant que toutes les requêtes ne sont pas terminées', () => {
    const observed: number[] = []
    const unsubscribe = subscribeToLoading(() => observed.push(getActiveRequests()))
    const finishFirst = beginLoadingRequest()
    const finishSecond = beginLoadingRequest()

    finishFirst()
    finishFirst()
    expect(getActiveRequests()).toBe(1)

    finishSecond()
    expect(getActiveRequests()).toBe(0)
    expect(observed).toEqual([1, 2, 1, 0])
    unsubscribe()
  })

})
