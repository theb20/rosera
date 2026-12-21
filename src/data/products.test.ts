import { afterEach, describe, expect, it } from 'vitest'
import {
  getCatalogProducts,
  getDefaultShadeProduct,
  getShadeProducts,
  getSubcategory,
  interleaveProductsByBrand,
  mergeProducts,
  replaceProducts,
  type Product,
} from './products'

const importedProductReferences = [
  ['soin', 'outils-et-accessoires', 'appareil-soin-visage'],
  ['soin', 'outils-et-accessoires', 'accessoire-beaute'],
  ['soin', 'serums-et-soins-cibles', 'serum'],
  ['corps', 'intimite', 'accessoire-intime'],
  ['corps', 'coffrets-et-minis', 'coffret-corps'],
  ['corps', 'soins-cibles', 'soin-anti-poils-incarnes'],
  ['soin', 'coffrets-et-minis', 'coffret-soins'],
  ['soin', 'coffrets-et-minis', 'calendrier-de-l-avent'],
  ['corps', 'outils-et-accessoires', 'outil-massage-corps'],
] as const

describe('imported product taxonomy references', () => {
  it.each(importedProductReferences)(
    'resolves %s/%s/%s',
    (category, subcategory, type) => {
      const definition = getSubcategory(category, subcategory)

      expect(definition).toBeDefined()
      expect(definition?.types.some((item) => item.id === type)).toBe(true)
    },
  )
})

const product = (id: string, extra: Partial<Product> = {}): Product => ({
  id,
  name: id,
  brand: 'ROSERA',
  category: 'maquillage',
  subcategory: 'teint',
  type: 'fond-de-teint',
  price: 10000,
  rating: 0,
  reviews: 0,
  description: 'Produit de test.',
  tint: ['#000000', '#ffffff'],
  ...extra,
})

describe('groupes de teintes produit', () => {
  afterEach(() => replaceProducts([]))

  it('sépare les URL d’images concaténées dans un même élément', () => {
    replaceProducts([
      product('parfum', {
        images: [
          'https://cdn.example/one.jpg, https://cdn.example/two.jpg?format=auto,quality=90',
          'https://cdn.example/three.jpg',
        ],
      }),
    ])

    expect(getCatalogProducts()[0].images).toEqual([
      'https://cdn.example/one.jpg',
      'https://cdn.example/two.jpg?format=auto,quality=90',
      'https://cdn.example/three.jpg',
    ])
  })

  it('affiche la fiche parente une fois et garde chaque teinte comme produit distinct', () => {
    const parent = product('blush')
    const corail = product('blush-corail', {
      parentProductId: parent.id,
      shadeLabel: 'Corail',
      shadeColor: '#d97565',
      price: 12000,
    })
    const rose = product('blush-rose', {
      parentProductId: parent.id,
      shadeLabel: 'Rose',
      shadeColor: '#c76b82',
      price: 9000,
    })
    const independent = product('mascara')
    replaceProducts([parent, corail, rose, independent])

    expect(getCatalogProducts().map((entry) => entry.id)).toEqual(['blush', 'mascara'])
    expect(getShadeProducts(parent).map((entry) => entry.id)).toEqual([
      'blush',
      'blush-corail',
      'blush-rose',
    ])
    expect(getShadeProducts(corail).map((entry) => entry.id)).toEqual([
      'blush',
      'blush-corail',
      'blush-rose',
    ])
    expect(getDefaultShadeProduct(parent).id).toBe(rose.id)
  })

  it('fusionne la sélection d’accueil sans perdre les détails complets déjà chargés', () => {
    replaceProducts([
      product('blush', {
        description: 'Description complète.',
        images: ['https://cdn.example/main.webp', 'https://cdn.example/gallery.webp'],
        story: [{ image: '/imgs/story.webp', alt: '', text: 'Histoire complète.' }],
      }),
    ])
    mergeProducts([
      product('blush', {
        description: '',
        images: ['https://cdn.example/updated.webp'],
      }),
    ])

    expect(getCatalogProducts()[0]).toMatchObject({
      description: 'Description complète.',
      images: ['https://cdn.example/updated.webp', 'https://cdn.example/gallery.webp'],
      story: [{ text: 'Histoire complète.' }],
    })
  })
})

describe('présentation des produits par marque', () => {
  it('alterne les marques tout en préservant l’ordre de chaque marque', () => {
    const products = [
      product('ros-1', { brand: 'Rosera' }),
      product('ros-2', { brand: 'ROSERA' }),
      product('nue-1', { brand: 'Nué' }),
      product('nue-2', { brand: 'Nué' }),
      product('maison-1', { brand: 'Maison' }),
    ]

    expect(interleaveProductsByBrand(products).map((item) => item.id)).toEqual([
      'ros-1',
      'nue-1',
      'maison-1',
      'ros-2',
      'nue-2',
    ])
  })
})
