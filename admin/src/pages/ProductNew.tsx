import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Check, Plus, Table2, Trash2 } from 'lucide-react'
import { formatPrice } from '../domain/config'
import { CATEGORIES } from '../domain/data/products'
import { COLLECTIONS } from '../domain/data/collections'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, BTN_TEXT, INPUT, MUTED } from '../ui/tokens'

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
}

const ETAPES = ['Identité', 'Classement', 'Prix et stock', 'Présentation', 'Options'] as const

export default function ProductNew() {
  const [etape, setEtape] = useState(0)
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
    volume: '',
    stock: '',
    description: '',
    highlights: '',
    ingredients: '',
    usage: '',
    tint1: '#6b1230',
    tint2: '#d9a987',
    engravable: false,
    noPromo: false,
    isNew: true,
    isBestSeller: false,
  })
  const [shades, setShades] = useState<string[]>([])
  const [variantes, setVariantes] = useState<Variante[]>([])

  const set = (cle: keyof typeof v, valeur: string | boolean) => setV((p) => ({ ...p, [cle]: valeur }))

  const rayon = CATEGORIES.find((c) => c.id === v.category)
  const sous = rayon?.subcategories.find((s) => s.id === v.subcategory)

  /** L’identifiant se déduit du nom tant qu’on ne l’a pas écrit à la main. */
  const idPropose = useMemo(
    () =>
      v.name
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, ''),
    [v.name],
  )
  const id = v.id || idPropose

  const prix = Number(v.price) || 0
  const barre = Number(v.oldPrice) || 0
  const remise = barre > prix && prix > 0 ? Math.round((1 - prix / barre) * 100) : 0

  const manquants = [
    !v.name && 'le nom',
    !v.brand && 'la marque',
    !v.category && 'le rayon',
    !v.subcategory && 'le sous-rayon',
    !prix && 'le prix',
    v.description.trim().length < 20 && 'une description d’au moins vingt caractères',
  ].filter(Boolean) as string[]

  return (
    <>
      <Link to="/produits" className={`${BTN_TEXT} -ml-3 mb-2`}>
        <ArrowLeft size={16} aria-hidden="true" />
        Produits
      </Link>

      <PageHeader
        title="Nouveau produit"
        subtitle="La fiche se construit à droite, telle que la cliente la verra."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/produits/import" className={BTN_GHOST}>
              <Table2 size={15} aria-hidden="true" />
              Plutôt un import en masse
            </Link>
            <button type="button" disabled={manquants.length > 0} className={BTN}>
              <Check size={15} aria-hidden="true" />
              Publier
            </button>
          </div>
        }
      />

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

          <Card title={ETAPES[etape]}>
            {etape === 0 && (
              <div className="flex flex-col gap-4">
                <Champ label="Nom du produit" aide="Tel qu’il apparaîtra sur la fiche et dans les listes.">
                  <input value={v.name} onChange={(e) => set('name', e.target.value)} className={INPUT} />
                </Champ>
                <Champ label="Marque" aide="Une marque inconnue sera créée au catalogue.">
                  <input value={v.brand} onChange={(e) => set('brand', e.target.value)} className={INPUT} />
                </Champ>
                <Champ
                  label="Identifiant d’URL"
                  aide={`Déduit du nom. L’adresse de la fiche sera /produit/${id || '…'}`}
                >
                  <input
                    value={v.id}
                    placeholder={idPropose}
                    onChange={(e) => set('id', e.target.value)}
                    className={INPUT}
                  />
                </Champ>
              </div>
            )}

            {etape === 1 && (
              <div className="flex flex-col gap-4">
                <Champ label="Rayon">
                  <select
                    value={v.category}
                    onChange={(e) => {
                      set('category', e.target.value)
                      set('subcategory', '')
                      set('type', '')
                    }}
                    className={INPUT}
                  >
                    <option value="">Choisir un rayon</option>
                    {CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </Champ>
                <Champ label="Sous-rayon" aide={rayon ? undefined : 'Choisissez d’abord un rayon.'}>
                  <select
                    value={v.subcategory}
                    disabled={!rayon}
                    onChange={(e) => {
                      set('subcategory', e.target.value)
                      set('type', '')
                    }}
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
                <Champ label="Type" aide={sous ? undefined : 'Choisissez d’abord un sous-rayon.'}>
                  <select
                    value={v.type}
                    disabled={!sous}
                    onChange={(e) => set('type', e.target.value)}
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
                  <Champ label="Prix de vente">
                    <input
                      inputMode="numeric"
                      value={v.price}
                      onChange={(e) => set('price', e.target.value)}
                      className={INPUT}
                    />
                  </Champ>
                  <Champ label="Prix barré" aide="Laisser vide s’il n’y a pas de baisse.">
                    <input
                      inputMode="numeric"
                      value={v.oldPrice}
                      onChange={(e) => set('oldPrice', e.target.value)}
                      className={INPUT}
                    />
                  </Champ>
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
                      className={INPUT}
                    />
                  </Champ>
                </div>

                <div>
                  <p className="text-[13px] font-medium text-encre">Contenances multiples</p>
                  <p className={`${MUTED} mt-1`}>
                    Dès qu’il y en a deux, c’est la contenance qui est mise au panier, et la fiche affiche un
                    sélecteur.
                  </p>
                  <ul className="mt-3 flex flex-col gap-2">
                    {variantes.map((va, i) => (
                      <li key={i} className="flex gap-2">
                        <input
                          value={va.label}
                          placeholder="30 ml"
                          onChange={(e) =>
                            setVariantes((p) => p.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))
                          }
                          className={INPUT}
                        />
                        <input
                          value={va.price}
                          placeholder="32000"
                          inputMode="numeric"
                          onChange={(e) =>
                            setVariantes((p) => p.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))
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
                    onClick={() => setVariantes((p) => [...p, { id: `v${p.length + 1}`, label: '', price: '' }])}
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
                <Champ label="Description" aide="Deux ou trois phrases, lues juste sous le nom.">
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

                <div>
                  <p className="text-[13px] font-medium text-encre">Teintes proposées</p>
                  <p className={`${MUTED} mt-1`}>
                    Dès qu’il y en a une, la fiche affiche un nuancier et la teinte choisie part au panier.
                  </p>
                  <ul className="mt-3 flex flex-wrap gap-2">
                    {shades.map((s, i) => (
                      <li key={i} className="flex items-center gap-1.5 rounded bg-fond px-2 py-1">
                        <input
                          type="color"
                          value={s}
                          onChange={(e) => setShades((p) => p.map((x, j) => (j === i ? e.target.value : x)))}
                          className="h-5 w-5 rounded border-0 bg-transparent p-0"
                          aria-label={`Teinte ${i + 1}`}
                        />
                        <button
                          type="button"
                          onClick={() => setShades((p) => p.filter((_, j) => j !== i))}
                          aria-label={`Retirer la teinte ${i + 1}`}
                          className="text-[12px] text-ardoise hover:text-encre"
                        >
                          ×
                        </button>
                      </li>
                    ))}
                    <li>
                      <button
                        type="button"
                        onClick={() => setShades((p) => [...p, '#d9a987'])}
                        className={`${BTN_TEXT} h-7`}
                      >
                        <Plus size={14} aria-hidden="true" />
                        Teinte
                      </button>
                    </li>
                  </ul>
                </div>
              </div>
            )}
          </Card>

          {manquants.length > 0 && (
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

/** Un champ et son aide, pour que le formulaire se lise sans deviner. */
function Champ({ label, aide, children }: { label: string; aide?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-encre">{label}</span>
      {children}
      {aide && <span className={`${MUTED} mt-1 block`}>{aide}</span>}
    </label>
  )
}
