import { describe, expect, it } from 'vitest'

import { freshIds, titleWith } from './notify'

describe('request alerts', () => {
  it('puts the count in front of the title, and nothing when there is none', () => {
    expect(titleWith(2, 'Huar')).toBe('(2) Huar')
    expect(titleWith(0, 'Huar')).toBe('Huar')
  })

  it('notifies a request once, however often the page refreshes', () => {
    const seen = new Set<string>()
    expect(freshIds(['a', 'b'], seen)).toEqual(['a', 'b'])
    expect(freshIds(['a', 'b'], seen)).toEqual([])
    expect(freshIds(['c', 'a'], seen)).toEqual(['c'])
  })
})
