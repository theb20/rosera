import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Check, Plus, Table2, Trash2 } from 'lucide-react'
import { formatPrice } from '../domain/config'
import { CATEGORIES, PRODUCTS, replaceProducts, type CategoryDef, type Product, type StoryBlock } from '../domain/data/products'
import { COLLECTIONS } from '../domain/data/collections'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, BTN_TEXT, INPUT, MUTED } from '../ui/tokens'
import { nombre } from '../lib/columns'
import { adminApi, chargerCouts, chargerReglagesFinance, fetchAdminProducts } from '../lib/api'
import { useAdminConfig } from '../lib/useAdminConfig'
import {
  PARITE_EUR_XOF,
  REGLAGES_FINANCE,
  coutEnFrancs,
  prixConseille,
  type ReglagesFinance,
} from '../lib/finance'

/**
 * Ajout d’un produit, à l’unité.
 *
 * Le parti pris de cet écran : la fiche telle que la verra la cliente est
 * montrée à côté du formulaire, et elle change à la frappe. Un back-office
 * qui ne montre pas ce qu’il publie oblige à aller vérifier sur le site,
 * et c’est là qu’on découvre qu’un produit gravable n’avait pas été coché.
 *
 * La fiche ne se contente pas d’afficher les champs : elle s’adapte. Des
 * teintes font apparaître le nuancier, des contenances le sélecteur de
 * format, « gravable » le champ de gravure, un prix barré le bandeau de
 * remise. C’est exactement ce que fait la boutique.
 */
interface Variante {
  id: string
  label: string
  price: string
  oldPrice: string
  stock: string
}

const ETAPES = ['Identité', 'Classement', 'Prix et stock', 'Présentation', 'Options'] as const

export default function ProductNew() {
  const navigate = useNavigate()
  const { id: routeId } = useParams()
  const [searchParams] = useSearchParams()
  const isEdit = Boolean(routeId)
  const duplicateFrom = searchParams.get('duplicateFrom') ?? ''
  const isDuplicate = !isEdit && Boolean(duplicateFrom)
  const parentPrefill = searchParams.get('parentProductId') ?? ''
  const categoryConfig = useAdminConfig<CategoryDef[]>('catalog-categories', CATEGORIES)
  const [etape, setEtape] = useState(0)
  const [saving, setSaving] = useState(false)
  const [afficherErreurs, setAfficherErreurs] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [prixAchatEur, setPrixAchatEur] = useState('')
  const [erreurCout, setErreurCout] = useState('')
  const [reglagesFinance, setReglagesFinance] = useState<ReglagesFinance>(REGLAGES_FINANCE)
  const [reglagesFinanceCharges, setReglagesFinanceCharges] = useState(false)
  const [erreurReglagesFinance, setErreurReglagesFinance] = useState('')
  const [loadingProduct, setLoadingProduct] = useState(isEdit || isDuplicate)
  const [v, setV] = useState({
    id: '',
    name: '',
    brand: '',
    category: '',
    subcategory: '',
    type: '',
    collection: '',
    price: '',
    oldPrice: '',
    rating: '0',
    reviews: '0',
    volume: '',
    stock: '',
    description: '',
    seoTitle: '',
    seoDescription: '',
    parentProductId: parentPrefill,
    shadeLabel: '',
    shadeColor: '#d9a987',
    highlights: '',
    ingredients: '',
    usage: '',
    tint1: '#6b1230',
    tint2: '#d9a987',
    engravable: false,
    noPromo: false,
    isNew: true,
    isBestSeller: false,
    active: true,
  })
  const [shades, setShades] = useState<string[]>([])
  const [images, setImages] = useState('')
  const [story, setStory] = useState<StoryBlock[]>([])
  const [variantes, setVariantes] = useState<Variante[]>([])
  const [ficheARattacher, setFicheARattacher] = useState('')
  const [nomTeinteARattacher, setNomTeinteARattacher] = useState('')
  const [couleurTeinteARattacher, setCouleurTeinteARattacher] = useState('#d9a987')
  const [rattachementEnCours, setRattachementEnCours] = useState(false)
  const [erreurRattachement, setErreurRattachement] = useState('')
  const [confirmationRattachement, setConfirmationRattachement] = useState('')

  const set = (cle: keyof typeof v, valeur: string | boolean) => setV((p) => ({ ...p, [cle]: valeur }))

  useEffect(() => {
    let active = true
    void chargerReglagesFinance()
      .then(({ value }) => {
        if (!active) return
        if (value) {
          setReglagesFinance({
            ...REGLAGES_FINANCE,
            ...value,
            margeParDefaut: {
              ...REGLAGES_FINANCE.margeParDefaut,
              ...value.margeParDefaut,
            },
          })
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setErreurReglagesFinance(
            error instanceof Error ? error.message : 'Les réglages financiers n’ont pas pu être chargés.',
          )
        }
      })
      .finally(() => {
        if (active) setReglagesFinanceCharges(true)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const sourceId = routeId || duplicateFrom
    if (!sourceId) return
    let active = true
    setLoadingProduct(true)
    fetchAdminProducts()
      .then(({ items }) => {
        if (!active) return
        replaceProducts(items)
        const product = items.find((item) => item.id === sourceId)
        if (!product) {
          setLoadError('Ce produit est introuvable dans le catalogue administrateur.')
          return
        }
        const copied = !routeId
        const tint = Array.isArray(product.tint) ? product.tint : ['#6b1230', '#d9a987']
        setV({
          id: copied ? '' : product.id,
          name: copied ? `Copie de ${product.name}` : product.name,
          brand: product.brand,
          category: product.category,
          subcategory: product.subcategory,
          type: product.type,
          collection: product.collection ?? '',
          price: String(product.price),
          oldPrice: product.oldPrice === undefined ? '' : String(product.oldPrice),
          rating: copied ? '0' : String(product.rating),
          reviews: copied ? '0' : String(product.reviews),
          volume: product.volume ?? '',
          stock: copied || product.stock === undefined ? '' : String(product.stock),
          description: product.description,
          seoTitle: product.seoTitle ?? '',
          seoDescription: product.seoDescription ?? '',
          parentProductId: product.parentProductId ?? '',
          shadeLabel: copied && product.parentProductId ? '' : product.shadeLabel ?? '',
          shadeColor: copied && product.parentProductId ? '#d9a987' : product.shadeColor ?? '#d9a987',
          highlights: product.highlights?.join('; ') ?? '',
          ingredients: product.ingredients ?? '',
          usage: product.usage ?? '',
          tint1: tint[0] ?? '#6b1230',
          tint2: tint[1] ?? '#d9a987',
          engravable: Boolean(product.engravable),
          noPromo: Boolean(product.noPromo),
          isNew: Boolean(product.isNew),
          isBestSeller: Boolean(product.isBestSeller),
          active: copied ? false : product.active !== false,
        })
        setShades(product.shades ?? [])
        setImages(product.images?.join('\n') ?? '')
        setStory(product.story ?? [])
        setVariantes(
          product.variants?.map((variant) => ({
            id: variant.id,
            label: variant.label,
            price: String(variant.price),
            oldPrice: variant.oldPrice === undefined ? '' : String(variant.oldPrice),
            stock: copied || variant.stock === undefined ? '' : String(variant.stock),
          })) ?? [],
        )
      })
      .catch((error: unknown) => {
        if (active) setLoadError(error instanceof Error ? error.message : 'Le produit n’a pas pu être chargé.')
      })
      .finally(() => {
        if (active) setLoadingProduct(false)
      })
    return () => {
      active = false
    }
  }, [routeId, duplicateFrom])

  useEffect(() => {
    const sourceId = routeId || duplicateFrom
    if (!sourceId) return
    let active = true
    void chargerCouts()
      .then(({ items }) => {
        if (!active) return
        const cout = items.find((item) => item.productId === sourceId)
        if (cout?.costEur != null && cout.costEur > 0) {
          setPrixAchatEur((cout.costEur / 100).toFixed(2).replace('.', ','))
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setErreurCout(
            error instanceof Error ? error.message : 'Le prix d’achat enregistré n’a pas pu être chargé.',
          )
        }
      })
    return () => {
      active = false
    }
  }, [routeId, duplicateFrom])

  const categories = categoryConfig.value
  const rayon = categories.find((c) => c.id === v.category)
  const sous = rayon?.subcategories.find((s) => s.id === v.subcategory)

  /** L’identifiant se déduit du nom tant qu’on ne l’a pas écrit à la main. */
  const idPropose = useMemo(
    () => {
      const base = v.name
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
      if (!base) return ''
      const pris = new Set(PRODUCTS.filter((product) => product.id !== routeId).map((product) => product.id))
      let candidate = base
      for (let suffix = 2; pris.has(candidate); suffix++) candidate = `${base}-${suffix}`
      return candidate
    },
    [v.name, routeId],
  )
  const id = v.id || idPropose

  const achatRenseigne = Boolean(prixAchatEur.trim())
  const achatEuro = nombre(prixAchatEur)
  const achatCentimes = achatEuro === null ? null : Math.round(achatEuro * 100)
  const prixAchatErreur = !achatRenseigne
    ? ''
    : achatEuro === null
      ? 'Saisissez un montant valide en euros.'
      : achatEuro <= 0
        ? 'Le prix d’achat doit être supérieur à zéro.'
        : achatEuro > 100_000
          ? 'Le prix d’achat dépasse la limite de 100 000 €.'
          : ''
  const margeRayon = v.category && Object.prototype.hasOwnProperty.call(reglagesFinance.margeParDefaut, v.category)
    ? reglagesFinance.margeParDefaut[v.category as Product['category']]
    : null
  const coutConverti = achatCentimes && !prixAchatErreur
    ? coutEnFrancs(achatCentimes, reglagesFinance.fraisApproche)
    : 0
  const prixSuggere =
    reglagesFinanceCharges && coutConverti > 0 && margeRayon !== null
      ? prixConseille(coutConverti, margeRayon, reglagesFinance.arrondi)
      : 0
  const prix = Number(v.price) || prixSuggere
  const barre = Number(v.oldPrice) || 0
  const remise = barre > prix && prix > 0 ? Math.round((1 - prix / barre) * 100) : 0

  useEffect(() => {
    if (!reglagesFinanceCharges || v.price.trim() || prixSuggere <= 0) return
    setV((current) =>
      current.price.trim() ? current : { ...current, price: String(prixSuggere) },
    )
  }, [reglagesFinanceCharges, prixSuggere, v.price])

  const nomErreur = !v.name.trim() ? 'Le nom du produit est obligatoire.' : ''
  const marqueErreur = !v.brand.trim() ? 'La marque est obligatoire.' : ''
  const identifiantErreur =
    (v.id.trim() && (id.includes('/') || id.trim() !== id)) || (v.name.trim() && !id)
      ? 'Utilisez un identifiant d’URL sans espace ni barre oblique.'
      : ''
  const rayonErreur = !v.category
    ? 'Le rayon est obligatoire.'
    : !rayon
      ? 'Ce rayon n’existe pas dans la configuration.'
      : ''
  const sousRayonErreur = !rayon
    ? ''
    : !v.subcategory
      ? 'Le sous-rayon est obligatoire.'
      : !sous
        ? 'Ce sous-rayon ne correspond pas au rayon choisi.'
        : ''
  const typeErreur = !sous
    ? ''
    : !v.type
      ? 'Le type est obligatoire.'
      : !sous.types.some((type) => type.id === v.type)
        ? 'Choisissez un type proposé pour ce sous-rayon.'
        : ''
  const prixErreur = !v.price.trim() && prixSuggere <= 0
    ? 'Le prix de vente est obligatoire.'
    : v.price.trim() && (!/^\d+$/.test(v.price) || !Number.isSafeInteger(Number(v.price)))
      ? 'Saisissez un montant entier en francs CFA.'
      : v.price.trim() && Number(v.price) <= 0
        ? 'Le prix doit être supérieur à zéro.'
        : ''
  const prixBarreErreur = v.oldPrice !== ''
    ? !/^\d+$/.test(v.oldPrice) || !Number.isSafeInteger(Number(v.oldPrice))
      ? 'Le prix barré doit être un montant entier.'
      : !prixErreur && Number(v.oldPrice) <= prix
        ? 'Le prix barré doit dépasser le prix de vente.'
        : ''
    : ''
  const stockErreur = v.stock !== '' && (
    !/^\d+$/.test(v.stock) || !Number.isSafeInteger(Number(v.stock))
  )
    ? 'Le stock doit être un nombre entier positif ou nul.'
    : ''
  const parentProduct = PRODUCTS.find((product) => product.id === v.parentProductId)
  const idsAvecFichesRattachees = new Set(PRODUCTS.map((product) => product.parentProductId).filter(Boolean))
  const fichesDisponibles = PRODUCTS.filter(
    (product) =>
      !product.parentProductId &&
      product.id !== routeId &&
      !idsAvecFichesRattachees.has(product.id),
  )
  const ficheSelectionnee = fichesDisponibles.find((product) => product.id === ficheARattacher)
  const associationTeinteErreur = v.parentProductId
    ? !parentProduct
      ? 'Choisissez une fiche parente existante.'
      : !v.shadeLabel.trim()
        ? 'Le nom de la teinte est obligatoire.'
        : !/^#[0-9a-f]{6}$/i.test(v.shadeColor)
          ? 'La couleur de la teinte doit être au format HEX (#rrggbb).'
          : ''
    : v.shadeLabel.trim() || v.shadeColor !== '#d9a987'
      ? 'Associez cette teinte à une fiche produit parente.'
      : ''
  const noteErreur =
    !/^\d+(?:\.\d+)?$/.test(v.rating) || !Number.isFinite(Number(v.rating)) || Number(v.rating) > 5
      ? 'La note doit être comprise entre 0 et 5.'
      : ''
  const avisErreur = !/^\d+$/.test(v.reviews) || !Number.isSafeInteger(Number(v.reviews))
    ? 'Le nombre d’avis doit être un entier positif ou nul.'
    : ''
  const variantesInvalides =
    variantes.some(
      (variant) =>
        !variant.id.trim() ||
        !variant.label.trim() ||
        !/^\d+$/.test(variant.price) ||
        !Number.isSafeInteger(Number(variant.price)) ||
        (variant.oldPrice !== '' &&
          (!/^\d+$/.test(variant.oldPrice) || !Number.isSafeInteger(Number(variant.oldPrice)))) ||
        (variant.stock !== '' &&
          (!/^\d+$/.test(variant.stock) || !Number.isSafeInteger(Number(variant.stock)))),
    ) || new Set(variantes.map((variant) => variant.id.trim())).size !== variantes.length
  const storyIncomplet = story.some((block) => !block.image.trim() || !block.text.trim())
  const imageList = images.split(/\r?\n/).map((image) => image.trim()).filter(Boolean)

  const erreursValidation = [
    { champ: 'Nom du produit', etape: 0, message: nomErreur },
    { champ: 'Marque', etape: 0, message: marqueErreur },
    { champ: 'Identifiant d’URL', etape: 0, message: identifiantErreur },
    { champ: 'Rayon', etape: 1, message: rayonErreur },
    { champ: 'Sous-rayon', etape: 1, message: sousRayonErreur },
    { champ: 'Type', etape: 1, message: typeErreur },
    { champ: 'Prix de vente', etape: 2, message: prixErreur },
    { champ: 'Prix d’achat (€)', etape: 2, message: prixAchatErreur },
    { champ: 'Prix barré', etape: 2, message: prixBarreErreur },
    { champ: 'Stock', etape: 2, message: stockErreur },
    {
      champ: 'Contenances multiples',
      etape: 2,
      message: variantesInvalides
        ? 'Chaque contenance doit avoir un identifiant unique, un nom visible par le client et des valeurs numériques valides.'
        : '',
    },
    {
      champ: 'Images',
      etape: 3,
      message: imageList.length > 4 ? 'Un produit ne peut pas avoir plus de quatre images.' : '',
    },
    {
      champ: 'Récit illustré',
      etape: 3,
      message: storyIncomplet ? 'Chaque bloc doit contenir une image et un texte.' : '',
    },
    { champ: 'Note moyenne', etape: 4, message: noteErreur },
    { champ: 'Nombre d’avis', etape: 4, message: avisErreur },
    { champ: 'Association de la teinte', etape: 4, message: associationTeinteErreur },
  ].filter((erreur) => erreur.message)
  const manquants = erreursValidation.map((erreur) => erreur.champ)

  const publier = async () => {
    setAfficherErreurs(true)
    setSaveError('')
    if (manquants.length > 0) {
      setEtape(erreursValidation[0]?.etape ?? 0)
      return
    }
    if (loadingProduct) return
    setSaving(true)
    const product: Product & { active: boolean; collection?: string; costEur?: number } = {
      id,
      name: v.name.trim(),
      brand: v.brand.trim(),
      category: v.category as Product['category'],
      subcategory: v.subcategory,
      type: v.type,
      price: prix,
      ...(achatCentimes !== null && achatCentimes > 0 ? { costEur: achatCentimes } : {}),
      rating: Number(v.rating),
      reviews: Number(v.reviews),
      ...(barre > 0 ? { oldPrice: barre } : {}),
      ...(v.volume.trim() ? { volume: v.volume.trim() } : {}),
      ...(v.stock.trim() ? { stock: Number(v.stock) } : {}),
      description: v.description.trim(),
      ...(v.seoTitle.trim() ? { seoTitle: v.seoTitle.trim() } : {}),
      ...(v.seoDescription.trim() ? { seoDescription: v.seoDescription.trim() } : {}),
      ...(v.parentProductId ? { parentProductId: v.parentProductId } : {}),
      ...(v.parentProductId ? { shadeLabel: v.shadeLabel.trim(), shadeColor: v.shadeColor } : {}),
      ...(imageList.length ? { images: imageList } : {}),
      ...(v.highlights.trim() ? { highlights: v.highlights.split(';').map((item) => item.trim()).filter(Boolean) } : {}),
      ...(v.ingredients.trim() ? { ingredients: v.ingredients.trim() } : {}),
      ...(v.usage.trim() ? { usage: v.usage.trim() } : {}),
      ...(shades.length ? { shades } : {}),
      ...(variantes.length
        ? {
            variants: variantes.map((variant) => ({
              id: variant.id.trim(),
              label: variant.label.trim(),
              price: Number(variant.price),
              ...(variant.oldPrice !== '' ? { oldPrice: Number(variant.oldPrice) } : {}),
              ...(variant.stock !== '' ? { stock: Number(variant.stock) } : {}),
            })),
          }
        : {}),
      ...(story.length ? { story } : {}),
      tint: [v.tint1, v.tint2],
      engravable: v.engravable,
      noPromo: v.noPromo,
      isNew: v.isNew,
      isBestSeller: v.isBestSeller,
      active: v.active,
      ...(v.collection ? { collection: v.collection } : {}),
    }

    try {
      const saved = await adminApi<Product>(
        isEdit ? `/v1/catalog/products/${encodeURIComponent(id)}` : '/v1/catalog/products',
        {
        method: isEdit ? 'PUT' : 'POST',
        body: JSON.stringify(product),
        },
      )
      replaceProducts(isEdit ? PRODUCTS.map((entry) => (entry.id === saved.id ? saved : entry)) : [...PRODUCTS, saved])
      navigate(`/produits/${saved.id}`)
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Le produit n’a pas pu être enregistré.')
    } finally {
      setSaving(false)
    }
  }

  const rattacherFicheExistante = async () => {
    if (
      !routeId ||
      !ficheSelectionnee ||
      !nomTeinteARattacher.trim() ||
      !/^#[0-9a-f]{6}$/i.test(couleurTeinteARattacher)
    ) return

    setRattachementEnCours(true)
    setErreurRattachement('')
    setConfirmationRattachement('')
    try {
      const saved = await adminApi<Product>(
        `/v1/catalog/products/${encodeURIComponent(ficheSelectionnee.id)}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            ...ficheSelectionnee,
            parentProductId: routeId,
            shadeLabel: nomTeinteARattacher.trim(),
            shadeColor: couleurTeinteARattacher,
          }),
        },
      )
      replaceProducts(PRODUCTS.map((product) => (product.id === saved.id ? saved : product)))
      setFicheARattacher('')
      setNomTeinteARattacher('')
      setCouleurTeinteARattacher('#d9a987')
      setConfirmationRattachement(`${saved.name} est maintenant rattaché à cette fiche.`)
    } catch (error) {
      setErreurRattachement(error instanceof Error ? error.message : 'La fiche n’a pas pu être rattachée.')
    } finally {
      setRattachementEnCours(false)
    }
  }

  return (
    <>
      <Link to="/produits" className={`${BTN_TEXT} -ml-3 mb-2`}>
        <ArrowLeft size={16} aria-hidden="true" />
        Produits
      </Link>

      <PageHeader
        title={isEdit ? 'Modifier le produit' : isDuplicate ? 'Dupliquer un produit' : 'Nouveau produit'}
        subtitle={
          isEdit
            ? 'Modifiez les informations enregistrées au catalogue.'
            : isDuplicate
              ? 'Copie préremplie en brouillon. Le stock n’est pas renseigné, les avis sont remis à zéro et les fiches de teinte enfants ne sont pas copiées.'
              : 'La fiche se construit à droite, telle que la cliente la verra.'
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            {!isEdit && (
              <Link to="/produits/import" className={BTN_GHOST}>
                <Table2 size={15} aria-hidden="true" />
                Plutôt un import en masse
              </Link>
            )}
            <button type="button" onClick={publier} disabled={saving || loadingProduct || Boolean(loadError)} className={BTN}>
              <Check size={15} aria-hidden="true" />
              {saving
                ? 'Enregistrement…'
                : isEdit
                  ? 'Enregistrer les modifications'
                  : isDuplicate
                    ? 'Créer la copie'
                    : 'Publier'}
            </button>
          </div>
        }
      />

      {loadingProduct && <p className={`${MUTED} mb-4`} role="status">Chargement du produit…</p>}
      {categoryConfig.error && <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">Les catégories enregistrées n’ont pas pu être chargées : {categoryConfig.error}</p>}
      {loadError && (
        <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">
          Chargement impossible : {loadError}
        </p>
      )}
      {erreurReglagesFinance && (
        <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">
          Les réglages de marge n’ont pas pu être chargés : {erreurReglagesFinance}. Les valeurs par défaut sont utilisées.
        </p>
      )}
      {erreurCout && (
        <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">
          Le prix d’achat existant n’a pas pu être chargé : {erreurCout}
        </p>
      )}
      {saveError && (
        <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">
          {isEdit ? 'Modification impossible' : 'Enregistrement impossible'} : {saveError}
        </p>
      )}
      {afficherErreurs && erreursValidation.length > 0 && (
        <div role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">
          <p className="font-medium">Le produit n’a pas été enregistré. Corrigez les champs signalés :</p>
          <ul className="mt-2 list-inside list-disc">
            {erreursValidation.map((erreur) => (
              <li key={erreur.champ}>
                <button
                  type="button"
                  onClick={() => setEtape(erreur.etape)}
                  className="font-medium underline underline-offset-2"
                >
                  {erreur.champ}
                </button>
                {' — '}
                {erreur.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-[1fr_420px] gap-5 max-xl:grid-cols-1">
        <div>
          {/* Étapes. Cliquables dans les deux sens : rien n’oblige à les
              suivre dans l’ordre, et revenir en arrière ne doit rien perdre. */}
          <div className="mb-4 flex flex-wrap gap-2">
            {ETAPES.map((e, i) => (
              <button
                key={e}
                type="button"
                onClick={() => setEtape(i)}
                className={`h-8 rounded-full px-3.5 text-[13px] transition-colors ${
                  etape === i ? 'bg-noir text-white' : 'border border-filet bg-white hover:bg-fond'
                }`}
              >
                <span className={etape === i ? 'text-white/60' : 'text-ardoise'}>{i + 1}.</span> {e}
              </button>
            ))}
          </div>
          <p className={`${MUTED} mb-3`}>Les champs marqués * sont obligatoires.</p>

          <Card title={ETAPES[etape]}>
            {etape === 0 && (
              <div className="flex flex-col gap-4">
                <Champ
                  label="Nom du produit"
                  obligatoire
                  erreur={afficherErreurs ? nomErreur : ''}
                  aide="Tel qu’il apparaîtra sur la fiche et dans les listes."
                >
                  <input
                    value={v.name}
                    onChange={(e) => set('name', e.target.value)}
                    aria-invalid={afficherErreurs && Boolean(nomErreur)}
                    className={INPUT}
                  />
                </Champ>
                <Champ
                  label="Marque"
                  obligatoire
                  erreur={afficherErreurs ? marqueErreur : ''}
                  aide="Une marque inconnue sera créée au catalogue."
                >
                  <input
                    value={v.brand}
                    onChange={(e) => set('brand', e.target.value)}
                    aria-invalid={afficherErreurs && Boolean(marqueErreur)}
                    className={INPUT}
                  />
                </Champ>
                <Champ
                  label="Identifiant d’URL"
                  erreur={afficherErreurs ? identifiantErreur : ''}
                  aide={isEdit ? `Identifiant conservé pour ne pas casser l’adresse /produit/${id}.` : `Déduit du nom. L’adresse de la fiche sera /produit/${id || '…'}`}
                >
                  <input
                    value={v.id}
                    placeholder={idPropose}
                    onChange={(e) => set('id', e.target.value)}
                    disabled={isEdit}
                    aria-invalid={afficherErreurs && Boolean(identifiantErreur)}
                    className={INPUT}
                  />
                </Champ>
              </div>
            )}

            {etape === 1 && (
              <div className="flex flex-col gap-4">
                <Champ label="Rayon" obligatoire erreur={afficherErreurs ? rayonErreur : ''}>
                  <select
                    value={v.category}
                    onChange={(e) => {
                      set('category', e.target.value)
                      set('subcategory', '')
                      set('type', '')
                    }}
                    aria-invalid={afficherErreurs && Boolean(rayonErreur)}
                    className={INPUT}
                  >
                    <option value="">Choisir un rayon</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </Champ>
                <Champ
                  label="Sous-rayon"
                  obligatoire
                  erreur={afficherErreurs ? sousRayonErreur : ''}
                  aide={rayon ? undefined : 'Choisissez d’abord un rayon.'}
                >
                  <select
                    value={v.subcategory}
                    disabled={!rayon}
                    onChange={(e) => {
                      set('subcategory', e.target.value)
                      set('type', '')
                    }}
                    aria-invalid={afficherErreurs && Boolean(sousRayonErreur)}
                    className={INPUT}
                  >
                    <option value="">{rayon ? 'Choisir un sous-rayon' : '—'}</option>
                    {rayon?.subcategories.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </Champ>
                <Champ
                  label="Type"
                  obligatoire
                  erreur={afficherErreurs ? typeErreur : ''}
                  aide={sous ? undefined : 'Choisissez d’abord un sous-rayon.'}
                >
                  <select
                    value={v.type}
                    disabled={!sous}
                    onChange={(e) => set('type', e.target.value)}
                    aria-invalid={afficherErreurs && Boolean(typeErreur)}
                    className={INPUT}
                  >
                    <option value="">{sous ? 'Choisir un type' : '—'}</option>
                    {sous?.types.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </Champ>
                <Champ
                  label="Collection"
                  aide="Facultatif. Une collection met le produit en avant sur la vitrine."
                >
                  <select value={v.collection} onChange={(e) => set('collection', e.target.value)} className={INPUT}>
                    <option value="">Aucune</option>
                    {COLLECTIONS.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} — {c.year}
                      </option>
                    ))}
                  </select>
                </Champ>
              </div>
            )}

            {etape === 2 && (
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-2 gap-4">
                  <Champ label="Prix de vente" obligatoire erreur={afficherErreurs ? prixErreur : ''}>
                    <input
                      inputMode="numeric"
                      value={v.price}
                      onChange={(e) => set('price', e.target.value)}
                      aria-invalid={afficherErreurs && Boolean(prixErreur)}
                      className={INPUT}
                    />
                  </Champ>
                  <Champ
                    label="Prix barré"
                    erreur={afficherErreurs ? prixBarreErreur : ''}
                    aide="Laisser vide s’il n’y a pas de baisse."
                  >
                    <input
                      inputMode="numeric"
                      value={v.oldPrice}
                      onChange={(e) => set('oldPrice', e.target.value)}
                      aria-invalid={afficherErreurs && Boolean(prixBarreErreur)}
                      className={INPUT}
                    />
                  </Champ>
                </div>
                <div className="rounded border border-filet bg-fond/50 p-3">
                  <p className="text-[13px] font-medium text-encre">Prix d’achat et conversion en FCFA</p>
                  <p className={`${MUTED} mt-1 leading-relaxed`}>
                    Le coût reste privé au back-office. Le prix conseillé reprend le calcul de l’import en masse :
                    conversion fixe de 1 € = {PARITE_EUR_XOF.toLocaleString('fr-FR')} F, frais d’approche de{' '}
                    {reglagesFinance.fraisApproche} % et marge du rayon de{' '}
                    {margeRayon === null ? 'non configurée' : `${margeRayon} %`}, arrondis au-dessus par{' '}
                    {formatPrice(reglagesFinance.arrondi)}.
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-4 max-sm:grid-cols-1">
                    <Champ
                      label="Prix d’achat (€)"
                      erreur={afficherErreurs ? prixAchatErreur : ''}
                      aide="Saisissez les centimes avec une virgule. Vide, le coût déjà enregistré n’est pas modifié."
                    >
                      <input
                        inputMode="decimal"
                        value={prixAchatEur}
                        onChange={(event) => setPrixAchatEur(event.target.value)}
                        aria-invalid={afficherErreurs && Boolean(prixAchatErreur)}
                        className={INPUT}
                        placeholder="ex. 12,50"
                      />
                    </Champ>
                    <div className="flex flex-col justify-end">
                      {prixSuggere > 0 ? (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-filet bg-white px-3 py-2">
                          <div>
                            <p className="text-[12px] text-ardoise">Prix de vente conseillé</p>
                            <p className="text-[15px] font-medium tabular-nums text-encre">{formatPrice(prixSuggere)}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => set('price', String(prixSuggere))}
                            className={BTN_GHOST}
                          >
                            Utiliser ce prix
                          </button>
                        </div>
                      ) : (
                        <p className={`${MUTED} rounded border border-filet bg-white px-3 py-2`}>
                          {v.category && margeRayon === null
                            ? 'Aucune marge par défaut n’est configurée pour ce rayon.'
                            : 'Saisissez un prix d’achat et choisissez un rayon pour calculer le prix conseillé.'}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <Champ label="Contenance" aide="Affichée sous le nom, par exemple « 50 ml ».">
                    <input value={v.volume} onChange={(e) => set('volume', e.target.value)} className={INPUT} />
                  </Champ>
                  <Champ label="Stock" aide="Vide signifie « non renseigné », ce qui n’est pas zéro.">
                    <input
                      inputMode="numeric"
                      value={v.stock}
                      onChange={(e) => set('stock', e.target.value)}
                      aria-invalid={afficherErreurs && Boolean(stockErreur)}
                      className={INPUT}
                    />
                  </Champ>
                </div>

                <div>
                  <p className="text-[13px] font-medium text-encre">Contenances multiples</p>
                  <p className={`${MUTED} mt-1`}>
                    Chaque contenance a son prix et son stock. Son nom apparaît dans le sélecteur client et sur la
                    ligne du panier.
                  </p>
                  {afficherErreurs && variantesInvalides && (
                    <p className="mt-2 text-[12px] text-[#c5221f]" role="alert">
                      Chaque contenance doit avoir un identifiant unique, un nom visible par le client et des valeurs numériques valides.
                    </p>
                  )}
                  {variantes.length > 0 && (
                    <div className="mt-3 hidden grid-cols-[1fr_1fr_1fr_1fr_1fr_auto] gap-2 text-[11px] text-ardoise sm:grid">
                      <span>Identifiant interne</span>
                      <span>Nom de contenance (visible client)</span>
                      <span>Prix FCFA</span>
                      <span>Prix barré</span>
                      <span>Stock</span>
                      <span aria-hidden="true" />
                    </div>
                  )}
                  <ul className="mt-3 flex flex-col gap-2">
                    {variantes.map((va, i) => (
                      <li key={i} className="grid grid-cols-[1fr_1fr_1fr_1fr_1fr_auto] gap-2">
                        <input
                          value={va.id}
                          placeholder="id"
                          aria-label={`Identifiant de la contenance ${i + 1}`}
                          onChange={(e) =>
                            setVariantes((p) => p.map((x, j) => (j === i ? { ...x, id: e.target.value } : x)))
                          }
                          className={INPUT}
                        />
                        <input
                          value={va.label}
                          onChange={(e) =>
                            setVariantes((p) => p.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))
                          }
                          className={INPUT}
                          placeholder="ex. 30 ml"
                          aria-label={`Nom de contenance affiché au client ${i + 1}`}
                        />
                        <input
                          value={va.price}
                          placeholder="32000"
                          inputMode="numeric"
                          aria-label={`Prix de la contenance ${i + 1}`}
                          onChange={(e) =>
                            setVariantes((p) => p.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))
                          }
                          className={INPUT}
                        />
                        <input
                          value={va.oldPrice}
                          placeholder="Ancien prix"
                          inputMode="numeric"
                          aria-label={`Ancien prix de la contenance ${i + 1}`}
                          onChange={(e) =>
                            setVariantes((p) => p.map((x, j) => (j === i ? { ...x, oldPrice: e.target.value } : x)))
                          }
                          className={INPUT}
                        />
                        <input
                          value={va.stock}
                          placeholder="Stock"
                          inputMode="numeric"
                          aria-label={`Stock de la contenance ${i + 1}`}
                          onChange={(e) =>
                            setVariantes((p) => p.map((x, j) => (j === i ? { ...x, stock: e.target.value } : x)))
                          }
                          className={INPUT}
                        />
                        <button
                          type="button"
                          aria-label={`Retirer la contenance ${va.label || i + 1}`}
                          onClick={() => setVariantes((p) => p.filter((_, j) => j !== i))}
                          className="grid h-9 w-9 shrink-0 place-items-center rounded border border-filet text-ardoise hover:bg-fond"
                        >
                          <Trash2 size={15} />
                        </button>
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    onClick={() => setVariantes((p) => [...p, { id: `v${p.length + 1}`, label: '', price: '', oldPrice: '', stock: '' }])}
                    className={`${BTN_TEXT} mt-2 -ml-3`}
                  >
                    <Plus size={15} aria-hidden="true" />
                    Ajouter une contenance
                  </button>
                </div>
              </div>
            )}

            {etape === 3 && (
              <div className="flex flex-col gap-4">
                <Champ label="Description (facultative)" aide="Deux ou trois phrases, affichées sous le nom si renseignées.">
                  <textarea
                    value={v.description}
                    rows={4}
                    onChange={(e) => set('description', e.target.value)}
                    className={`${INPUT} h-auto py-2`}
                  />
                </Champ>
                <Champ label="Points forts" aide="Trois au plus, séparés par un point-virgule.">
                  <input value={v.highlights} onChange={(e) => set('highlights', e.target.value)} className={INPUT} />
                </Champ>
                <Champ label="Composition" aide="Liste INCI, affichée telle quelle.">
                  <textarea
                    value={v.ingredients}
                    rows={3}
                    onChange={(e) => set('ingredients', e.target.value)}
                    className={`${INPUT} h-auto py-2`}
                  />
                </Champ>
                <Champ label="Mode d’emploi">
                  <textarea
                    value={v.usage}
                    rows={2}
                    onChange={(e) => set('usage', e.target.value)}
                    className={`${INPUT} h-auto py-2`}
                  />
                </Champ>
                <Champ label="Titre SEO" aide="Titre affiché dans les résultats des moteurs de recherche.">
                  <input value={v.seoTitle} onChange={(e) => set('seoTitle', e.target.value)} className={INPUT} />
                </Champ>
                <Champ label="Description SEO" aide="Résumé de la fiche dans les résultats de recherche.">
                  <textarea
                    value={v.seoDescription}
                    rows={2}
                    onChange={(e) => set('seoDescription', e.target.value)}
                    className={`${INPUT} h-auto py-2`}
                  />
                </Champ>
                <Champ
                  label="Images (facultatives)"
                  erreur={afficherErreurs && imageList.length > 4 ? 'Un produit ne peut pas avoir plus de quatre images.' : ''}
                  aide="Jusqu’à quatre URL ou chemins d’image, un par ligne et dans l’ordre d’affichage."
                >
                  <textarea
                    value={images}
                    rows={3}
                    onChange={(e) => setImages(e.target.value)}
                    aria-invalid={imageList.length > 4}
                    className={`${INPUT} h-auto py-2`}
                  />
                  <p className={`${MUTED} mt-1`} aria-live="polite">
                    {imageList.length}/4 images
                    {imageList.length > 4 ? ' — retirez les images en trop.' : ''}
                  </p>
                  {imageList.length > 0 && (
                    <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                      {imageList.map((image, index) => (
                        <li key={`${index}-${image}`}>
                          <ApercuImage source={image} alt={`Aperçu de l’image principale ${index + 1}`} />
                        </li>
                      ))}
                    </ul>
                  )}
                </Champ>
                <div>
                  <p className="text-[13px] font-medium text-encre">Récit illustré</p>
                  <p className={`${MUTED} mt-1`}>Chaque bloc apparaît sous la fiche produit dans la boutique.</p>
                  {afficherErreurs && storyIncomplet && (
                    <p className="mt-2 text-[12px] text-[#c5221f]" role="alert">
                      Chaque bloc doit contenir une image et un texte.
                    </p>
                  )}
                  <ul className="mt-3 flex flex-col gap-3">
                    {story.map((block, i) => (
                      <li key={i} className="rounded border border-filet p-3">
                        <div className="grid grid-cols-2 gap-3">
                          <Champ label={`Image du bloc ${i + 1}`}>
                            <input
                              value={block.image}
                              onChange={(e) => setStory((items) => items.map((item, j) => j === i ? { ...item, image: e.target.value } : item))}
                              className={INPUT}
                            />
                            {block.image.trim() && (
                              <div className="mt-2 max-w-36">
                                <ApercuImage key={block.image} source={block.image.trim()} alt={`Aperçu de l’image du bloc ${i + 1}`} />
                              </div>
                            )}
                          </Champ>
                          <Champ label="Texte alternatif">
                            <input
                              value={block.alt}
                              onChange={(e) => setStory((items) => items.map((item, j) => j === i ? { ...item, alt: e.target.value } : item))}
                              className={INPUT}
                            />
                          </Champ>
                        </div>
                        <Champ label="Titre (facultatif)">
                          <input
                            value={block.title ?? ''}
                            onChange={(e) => setStory((items) => items.map((item, j) => j === i ? { ...item, title: e.target.value } : item))}
                            className={INPUT}
                          />
                        </Champ>
                        <Champ label="Texte">
                          <textarea
                            value={block.text}
                            rows={3}
                            onChange={(e) => setStory((items) => items.map((item, j) => j === i ? { ...item, text: e.target.value } : item))}
                            className={`${INPUT} h-auto py-2`}
                          />
                        </Champ>
                        <button
                          type="button"
                          onClick={() => setStory((items) => items.filter((_, j) => j !== i))}
                          className={`${BTN_TEXT} mt-2 -ml-3`}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                          Retirer ce bloc
                        </button>
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    onClick={() => setStory((items) => [...items, { image: '', alt: '', title: '', text: '' }])}
                    className={`${BTN_TEXT} mt-2 -ml-3`}
                  >
                    <Plus size={15} aria-hidden="true" />
                    Ajouter un bloc illustré
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <Champ label="Teinte 1 du visuel">
                    <input type="color" value={v.tint1} onChange={(e) => set('tint1', e.target.value)} className="h-9 w-full rounded border border-filet" />
                  </Champ>
                  <Champ label="Teinte 2 du visuel">
                    <input type="color" value={v.tint2} onChange={(e) => set('tint2', e.target.value)} className="h-9 w-full rounded border border-filet" />
                  </Champ>
                </div>
              </div>
            )}

            {etape === 4 && (
              <div className="flex flex-col gap-4">
                {([
                  ['engravable', 'Gravure offerte', 'Fait apparaître un champ de gravure sur la fiche.'],
                  ['noPromo', 'Exclu des promotions', 'Le panier le signale sur la ligne, avant le total.'],
                  ['isNew', 'Nouveauté', 'Apparaît dans le rayon « Nouveautés ».'],
                  ['isBestSeller', 'Best-seller', 'Apparaît dans « Meilleures ventes ».'],
                ] as const).map(([cle, label, aide]) => (
                  <label key={cle} className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={v[cle] as boolean}
                      onChange={(e) => set(cle, e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[#1b1b1f]"
                    />
                    <span>
                      <span className="block text-[13px] font-medium text-encre">{label}</span>
                      <span className={MUTED}>{aide}</span>
                    </span>
                  </label>
                ))}

                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    checked={v.active}
                    onChange={(e) => set('active', e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#1b1b1f]"
                  />
                  <span>
                    <span className="block text-[13px] font-medium text-encre">Produit publié</span>
                    <span className={MUTED}>Un produit non publié reste visible dans le back-office, mais pas dans la boutique.</span>
                  </span>
                </label>

                <div className="grid grid-cols-2 gap-4">
                  <Champ label="Note moyenne" erreur={afficherErreurs ? noteErreur : ''} aide="Sur 5, utilisée dans la fiche et le catalogue.">
                    <input
                      inputMode="decimal"
                      value={v.rating}
                      onChange={(e) => set('rating', e.target.value)}
                      aria-invalid={afficherErreurs && Boolean(noteErreur)}
                      className={INPUT}
                    />
                  </Champ>
                  <Champ label="Nombre d’avis" erreur={afficherErreurs ? avisErreur : ''}>
                    <input
                      inputMode="numeric"
                      value={v.reviews}
                      onChange={(e) => set('reviews', e.target.value)}
                      aria-invalid={afficherErreurs && Boolean(avisErreur)}
                      className={INPUT}
                    />
                  </Champ>
                </div>

                <div>
                  <p className="text-[13px] font-medium text-encre">Fiches produit des teintes</p>
                  <p className={`${MUTED} mt-1`}>
                    Chaque teinte vendue séparément doit avoir sa propre fiche produit. Rattache cette fiche à son
                    produit parent; son prix, son stock et ses commandes resteront indépendants. En import Excel,
                    le produit parent et ses fiches de teinte peuvent être créés dans le même lot.
                  </p>
                  <Champ
                    label="Fiche produit parente"
                    erreur={afficherErreurs ? associationTeinteErreur : ''}
                    aide="Vide pour un produit parent. Pour une teinte, sélectionne le produit auquel elle appartient."
                  >
                    <select
                      value={v.parentProductId}
                      onChange={(event) =>
                        setV((previous) => ({
                          ...previous,
                          parentProductId: event.target.value,
                          shadeLabel: event.target.value ? previous.shadeLabel : '',
                          shadeColor: event.target.value ? previous.shadeColor : '#d9a987',
                        }))
                      }
                      aria-invalid={afficherErreurs && Boolean(associationTeinteErreur)}
                      className={INPUT}
                    >
                      <option value="">Aucune — cette fiche est un produit parent</option>
                      {PRODUCTS.filter((product) => !product.parentProductId && product.id !== id).map((product) => (
                        <option key={product.id} value={product.id}>
                          {product.name} · {product.id}
                        </option>
                      ))}
                    </select>
                  </Champ>
                  {v.parentProductId && (
                    <div className="mt-3 grid grid-cols-2 gap-4">
                      <Champ label="Nom de la teinte" obligatoire>
                        <input
                          value={v.shadeLabel}
                          onChange={(event) => set('shadeLabel', event.target.value)}
                          aria-invalid={afficherErreurs && !v.shadeLabel.trim()}
                          className={INPUT}
                          placeholder="Corail"
                        />
                      </Champ>
                      <Champ label="Couleur de la teinte" obligatoire>
                        <input
                          type="color"
                          value={v.shadeColor}
                          onChange={(event) => set('shadeColor', event.target.value)}
                          aria-invalid={afficherErreurs && !/^#[0-9a-f]{6}$/i.test(v.shadeColor)}
                          className="h-9 w-full rounded border border-filet bg-white p-1"
                        />
                      </Champ>
                    </div>
                  )}
                  {!v.parentProductId && isEdit && (
                    <div className="mt-3 rounded border border-filet bg-fond p-3">
                      <p className="text-[12px] font-medium text-encre">Fiches de teinte rattachées</p>
                      {PRODUCTS.some((product) => product.parentProductId === id) ? (
                        <ul className="mt-2 flex flex-col gap-1">
                          {PRODUCTS.filter((product) => product.parentProductId === id).map((product) => (
                            <li key={product.id} className="flex items-center gap-2 text-[12px]">
                              <span
                                className="h-4 w-4 rounded-full border border-black/10"
                                style={{ background: product.shadeColor }}
                                aria-hidden="true"
                              />
                              <Link to={`/produits/${encodeURIComponent(product.id)}`} className="underline underline-offset-2">
                                {product.shadeLabel || product.name} · {product.id}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className={`${MUTED} mt-1`}>Aucune fiche de teinte n’est encore rattachée.</p>
                      )}
                      <Link
                        to={`/produits/nouveau?parentProductId=${encodeURIComponent(id)}`}
                        className={`${BTN_TEXT} mt-2 -ml-3`}
                      >
                        <Plus size={14} aria-hidden="true" />
                        Créer une fiche pour une teinte
                      </Link>
                      <div className="mt-3 border-t border-filet pt-3">
                        <p className="text-[12px] font-medium text-encre">Rattacher une fiche existante</p>
                        <div className="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(120px,160px)] items-end gap-3 max-sm:grid-cols-1">
                          <Champ label="Fiche produit">
                            <select
                              value={ficheARattacher}
                              onChange={(event) => {
                                const nextId = event.target.value
                                const nextProduct = fichesDisponibles.find((product) => product.id === nextId)
                                setFicheARattacher(nextId)
                                setNomTeinteARattacher(
                                  nextProduct?.name.split(/\s+-\s+/).at(-1)?.trim().slice(0, 80) ?? '',
                                )
                                setCouleurTeinteARattacher(nextProduct?.shadeColor ?? '#d9a987')
                                setErreurRattachement('')
                                setConfirmationRattachement('')
                              }}
                              className={INPUT}
                            >
                              <option value="">Choisir une fiche libre</option>
                              {fichesDisponibles.map((product) => (
                                <option key={product.id} value={product.id}>
                                  {product.name} · {product.id}
                                </option>
                              ))}
                            </select>
                          </Champ>
                          <Champ label="Couleur de la teinte">
                            <input
                              type="color"
                              value={couleurTeinteARattacher}
                              onChange={(event) => setCouleurTeinteARattacher(event.target.value)}
                              className="h-9 w-full rounded border border-filet bg-white p-1"
                              disabled={!ficheSelectionnee}
                            />
                          </Champ>
                        </div>
                        {ficheSelectionnee && (
                          <Champ label="Nom de la teinte" obligatoire>
                            <input
                              value={nomTeinteARattacher}
                              onChange={(event) => setNomTeinteARattacher(event.target.value)}
                              className={INPUT}
                              maxLength={80}
                            />
                          </Champ>
                        )}
                        {fichesDisponibles.length === 0 && (
                          <p className={`${MUTED} mt-2`}>Aucune fiche libre à rattacher pour le moment.</p>
                        )}
                        {erreurRattachement && (
                          <p role="alert" className="mt-2 text-[12px] text-[#c5221f]">{erreurRattachement}</p>
                        )}
                        {confirmationRattachement && (
                          <p role="status" className="mt-2 text-[12px] text-[#137333]">{confirmationRattachement}</p>
                        )}
                        <button
                          type="button"
                          onClick={() => void rattacherFicheExistante()}
                          disabled={
                            rattachementEnCours ||
                            !ficheSelectionnee ||
                            !nomTeinteARattacher.trim() ||
                            !/^#[0-9a-f]{6}$/i.test(couleurTeinteARattacher)
                          }
                          className={`${BTN} mt-3`}
                        >
                          {rattachementEnCours ? 'Rattachement…' : 'Rattacher cette fiche'}
                        </button>
                      </div>
                    </div>
                  )}
                  {shades.length > 0 && (
                    <p className="mt-3 rounded border border-[#f3d9a4] bg-[#fff8e6] px-3 py-2 text-[12px] text-[#654d1b]">
                      Cette fiche contient encore {shades.length} ancienne{shades.length > 1 ? 's' : ''} teinte
                      {shades.length > 1 ? 's' : ''} enregistrée{shades.length > 1 ? 's' : ''} comme simple couleur.
                      Crée une fiche distincte par teinte pour gérer son stock et ses ventes séparément.
                    </p>
                  )}
                </div>
              </div>
            )}
          </Card>

          {manquants.length > 0 && !afficherErreurs && (
            <p className={`${MUTED} mt-3`}>
              {/* Énumération française : virgules, puis « et » devant le
                  dernier. « le rayon, le sous-rayon » se lisait comme une
                  liste tronquée. */}
              Il manque encore{' '}
              {manquants.length === 1
                ? manquants[0]
                : `${manquants.slice(0, -1).join(', ')} et ${manquants.at(-1)}`}{' '}
              pour pouvoir publier.
            </p>
          )}
        </div>

        {/* ── Aperçu de la fiche, collant ───────────────────────────── */}
        <div className="max-xl:order-first">
          <div className="sticky top-4">
            <p className="mb-2 text-[12px] font-medium uppercase tracking-[.06em] text-ardoise">
              Aperçu de la fiche
            </p>
            <div className="overflow-hidden rounded-lg border border-filet bg-white">
              <div
                className="relative aspect-[4/5]"
                style={{ background: `linear-gradient(140deg, ${v.tint1}, ${v.tint2})` }}
              >
                {remise > 0 && (
                  <span className="absolute left-4 top-4 bg-white px-2.5 py-1 text-[11px] font-medium text-encre">
                    −{remise} %
                  </span>
                )}
                {v.isNew && (
                  <span className="absolute right-4 top-4 bg-white/90 px-2.5 py-1 text-[11px] uppercase tracking-[.1em] text-encre">
                    Nouveau
                  </span>
                )}
              </div>

              <div className="px-5 py-5">
                <p className="text-[11px] uppercase tracking-[.14em] text-ardoise">{v.brand || 'Marque'}</p>
                <h3 className="mt-1.5 text-[19px] leading-tight text-encre">{v.name || 'Nom du produit'}</h3>
                {v.volume && <p className="mt-1 text-[12px] text-ardoise">{v.volume}</p>}

                <p className="mt-3 flex items-baseline gap-2">
                  <span className="text-[18px] text-encre">{formatPrice(prix)}</span>
                  {remise > 0 && <s className="text-[13px] text-ardoise">{formatPrice(barre)}</s>}
                </p>

                {v.description && (
                  <p className="mt-3 text-[13px] leading-relaxed text-[#3c4043]">{v.description}</p>
                )}

                {v.highlights && (
                  <ul className="mt-3 flex flex-wrap gap-1.5">
                    {v.highlights
                      .split(';')
                      .map((h) => h.trim())
                      .filter(Boolean)
                      .map((h) => (
                        <li key={h}>
                          <Chip>{h}</Chip>
                        </li>
                      ))}
                  </ul>
                )}

                {/* ── Ce qui apparaît selon le produit ──────────────── */}
                {variantes.length > 0 && (
                  <div className="mt-4">
                    <p className="text-[12px] text-ardoise">Contenance</p>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {variantes.map((va, i) => (
                        <span
                          key={i}
                          className={`rounded border px-3 py-1.5 text-[12px] ${
                            i === 0 ? 'border-noir bg-noir text-white' : 'border-filet text-encre'
                          }`}
                        >
                          {va.label || '—'}
                          {va.price && ` · ${formatPrice(Number(va.price) || 0)}`}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {shades.length > 0 && (
                  <div className="mt-4">
                    <p className="text-[12px] text-ardoise">{shades.length} teintes</p>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {shades.map((s, i) => (
                        <span
                          key={i}
                          className={`h-7 w-7 rounded-full ${i === 0 ? 'ring-2 ring-noir ring-offset-2' : ''}`}
                          style={{ background: s }}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {v.engravable && (
                  <div className="mt-4 rounded border border-dashed border-filet px-3 py-2.5">
                    <p className="text-[12px] font-medium text-encre">Gravure offerte</p>
                    <div className="mt-1.5 h-8 rounded bg-fond" aria-hidden="true" />
                  </div>
                )}

                <div className="mt-5 h-11 rounded bg-noir" aria-hidden="true">
                  <p className="grid h-full place-items-center text-[12px] uppercase tracking-[.1em] text-white">
                    Ajouter au panier
                  </p>
                </div>

                {v.noPromo && (
                  <p className="mt-2 text-[11px] text-[#c5221f]">Ce produit n’accepte pas les codes de réduction.</p>
                )}
                {v.stock !== '' && Number(v.stock) <= 5 && Number(v.stock) > 0 && (
                  <p className="mt-2 text-[11px] text-[#8a6116]">Plus que {v.stock} en stock.</p>
                )}
              </div>
            </div>

            <p className={`${MUTED} mt-3 leading-relaxed`}>
              L’aperçu reprend les règles d’affichage de la boutique : un prix barré fait apparaître la remise, des
              contenances le sélecteur de format, des teintes le nuancier, « gravable » le champ de gravure.
            </p>
          </div>
        </div>
      </div>
    </>
  )
}

function ApercuImage({ source, alt }: { source: string; alt: string }) {
  const [erreur, setErreur] = useState(false)

  return (
    <figure>
      <div className="grid aspect-square place-items-center overflow-hidden rounded border border-filet bg-fond">
        {erreur ? (
          <span className="px-2 text-center text-[12px] text-ardoise">Aperçu indisponible</span>
        ) : (
          <img
            src={source}
            alt={alt}
            onError={() => setErreur(true)}
            className="h-full w-full object-contain"
          />
        )}
      </div>
      <figcaption className={`${MUTED} mt-1 truncate`} title={source}>
        {erreur ? 'Vérifiez l’URL ou le chemin de l’image.' : source}
      </figcaption>
    </figure>
  )
}

/** Un champ et son aide, pour que le formulaire se lise sans deviner. */
function Champ({
  label,
  aide,
  obligatoire = false,
  erreur,
  children,
}: {
  label: string
  aide?: string
  obligatoire?: boolean
  erreur?: string
  children: React.ReactNode
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-encre">
        {label}
        {obligatoire && <span className="ml-1 text-[#c5221f]" aria-hidden="true">*</span>}
      </span>
      {children}
      {erreur && <span className="mt-1 block text-[12px] text-[#c5221f]" role="alert">{erreur}</span>}
      {aide && <span className={`${MUTED} mt-1 block`}>{aide}</span>}
    </label>
  )
}
