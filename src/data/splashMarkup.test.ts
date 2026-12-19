import { describe, expect, it } from 'vitest'
import { splashHtml } from './splashMarkup'

describe('écran de chargement', () => {
  it('permet de le désactiver par URL en développement seulement', () => {
    const developmentMarkup = splashHtml(true)
    const productionMarkup = splashHtml()

    expect(developmentMarkup).toContain('new URLSearchParams(location.search).get("sans-chargement")==="1"')
    expect(developmentMarkup).toContain('if(e)e.remove();return;')
    expect(productionMarkup).not.toContain('sans-chargement')
  })
})
