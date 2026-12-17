import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Coins, Layers, Wallet } from 'lucide-react'
import { formatPrice } from '../domain/config'
import { PRODUCTS, replaceProducts, type Category, type Product } from '../domain/data/products'
import {
  chargerCouts,
  chargerReglagesFinance,
  enregistrerReglagesFinance,
  fetchAdminProducts,
} from '../lib/api'
import {
  PARITE_EUR_XOF,
  portefeuille,
  prixConseille,
  REGLAGES_FINANCE,
  tauxRetenu,
  type Cout,
  type ReglagesFinance,
} from '../lib/finance'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { BTN, INPUT, MUTED, TD } from '../ui/tokens'

const LABEL_RAYON: Record<Category, string> = {
  parfum: 'Parfum',
  maquillage: 'Maquillage',
  soin: 'Soin',
  corps: 'Corps',
  cheveux: 'Cheveux',
  homme: 'Homme',
}

const euros = (centimes: number) =>
  new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(centimes / 100)

const pourcent = (valeur: number | null) => (valeur === null ? '—' : `${valeur.toFixed(1)} %`)

/**
 * Portefeuille : ce que le stock a coûté, ce qu’il peut rapporter.
 *
 * L’écran ne promet que du théorique, et il l’écrit : la valeur d’un stock
 * dépend de ce qui se vendra réellement, et un invendu ne vaut pas son prix
 * affiché. Ce qu’on lit ici répond à une question précise — *si tout partait
 * au prix du catalogue, que resterait-il ?* — et sert surtout à repérer ce
 * qui se vend trop près du prix d’achat.
 *
 * Les références dont le prix d’achat manque ne sont comptées nulle part :
 * les faire entrer à zéro gonflerait la marge d’un chiffre inventé. Elles
 * sont listées à part, pour être complétées.
 */
export default function Portfolio() {
  const [produits, setProduits] = useState<Product[]>(PRODUCTS)
  const [couts, setCouts] = useState<Map<string, Cout>>(() => new Map())
  const [reglages, setReglages] = useState<ReglagesFinance>(REGLAGES_FINANCE)
  const [brouillon, setBrouillon] = useState<ReglagesFinance>(REGLAGES_FINANCE)
  const [chargement, setChargement] = useState(true)
  const [erreur, setErreur] = useState('')
  const [notice, setNotice] = useState('')
  const [enregistrement, setEnregistrement] = useState(false)

  useEffect(() => {
    void (async () => {
      try {
        const [catalogue, listeCouts, listeReglages] = await Promise.all([
          fetchAdminProducts(),
          chargerCouts(),
          chargerReglagesFinance(),
        ])
        replaceProducts(catalogue.items)
        setProduits(catalogue.items)
        setCouts(new Map(listeCouts.items.map((cout) => [cout.productId, cout])))
        if (listeReglages.value) {
          const complets = { ...REGLAGES_FINANCE, ...listeReglages.value }
          setReglages(complets)
          setBrouillon(complets)
        }
      } catch (cause) {
        // Un 404 ici ne veut pas dire « rien à montrer » mais « le service
        // catalogue ne connaît pas encore cette route » : le binaire en cours
        // d'exécution date d'avant. Le dire évite de chercher ailleurs.
        const statut = (cause as { status?: number } | null)?.status
        setErreur(
          statut === 404
            ? 'Le service catalogue ne répond pas encore sur /v1/catalog/costs. Arrêtez puis relancez le backend (./play.sh) pour qu’il prenne la nouvelle version.'
            : cause instanceof Error
              ? cause.message
              : 'Le portefeuille n’a pas pu être chargé.',
        )
      } finally {
        setChargement(false)
      }
    })()
  }, [])

  const vue = useMemo(() => portefeuille(produits, couts, reglages), [produits, couts, reglages])

  const enregistrer = async (e: FormEvent) => {
    e.preventDefault()
    setEnregistrement(true)
    setErreur('')
    setNotice('')
    try {
      await enregistrerReglagesFinance(brouillon)
      setReglages(brouillon)
      setNotice('Réglages enregistrés. Les prix conseillés en tiennent compte.')
    } catch (cause) {
      setErreur(cause instanceof Error ? cause.message : 'Les réglages n’ont pas pu être enregistrés.')
    } finally {
      setEnregistrement(false)
    }
  }

  const champMarge = (rayon: Category) => (
    <label key={rayon} className="flex items-center justify-between gap-3">
      <span className="text-[13px] text-encre">{LABEL_RAYON[rayon]}</span>
      <span className="flex items-center gap-1.5">
        <input
          type="number"
          min={0}
          max={99}
          step={1}
          value={brouillon.margeParDefaut[rayon]}
          onChange={(e) =>
            setBrouillon((b) => ({
              ...b,
              margeParDefaut: { ...b.margeParDefaut, [rayon]: Number(e.target.value) },
            }))
          }
          className={`${INPUT} w-20 text-right tabular-nums`}
        />
        <span className={MUTED}>%</span>
      </span>
    </label>
  )

  return (
    <>
      <PageHeader
        title="Portefeuille"
        subtitle="Ce que le stock a coûté, ce qu’il vaut au catalogue, et la marge qui sépare les deux."
      />

      <SourceNotice
        source="serveur"
        fichier="API /v1/catalog/costs · SQLite"
      />

      {erreur && (
        <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">
          {erreur}
        </p>
      )}

      <div className="mb-4 grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile
          label="Valeur d’achat du stock"
          value={chargement ? '—' : formatPrice(vue.valeurAchat)}
          hint={`${vue.unites} unité${vue.unites === 1 ? '' : 's'} au prix payé, frais d’approche compris`}
          icon={<Wallet size={16} />}
        />
        <StatTile
          label="Valeur au catalogue"
          value={chargement ? '—' : formatPrice(vue.valeurVente)}
          hint="Si tout partait au prix affiché, sans remise"
          icon={<Layers size={16} />}
        />
        <StatTile
          label="Marge théorique"
          value={chargement ? '—' : formatPrice(vue.margeTheorique)}
          hint={vue.tauxMoyen === null ? 'Aucun stock chiffrable' : `${pourcent(vue.tauxMoyen)} du prix de vente`}
          icon={<Coins size={16} />}
        />
        <StatTile
          label="Références non chiffrées"
          value={chargement ? '—' : vue.sansCout.length}
          hint={
            vue.sansCout.length === 0
              ? 'Tout le catalogue porte un prix d’achat'
              : 'Hors de tous les totaux ci-dessus'
          }
          icon={<AlertTriangle size={16} />}
        />
      </div>

      {vue.aPerte.length > 0 && (
        <p className="mb-4 flex items-start gap-2 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            {vue.aPerte.length} référence{vue.aPerte.length === 1 ? '' : 's'} se vend
            {vue.aPerte.length === 1 ? '' : 'ent'} à son prix d’achat ou en dessous :{' '}
            {vue.aPerte.map((l) => l.produit.name).join(', ')}.
          </span>
        </p>
      )}

      <div className="mb-4 grid grid-cols-[1fr_380px] gap-4 max-xl:grid-cols-1">
        <Card
          flush
          title="Par rayon"
          subtitle="La marge théorique est l’écart entre les deux valeurs, pas un encaissement."
        >
          <Table
            caption="Valeur du stock par rayon"
            columns={['Rayon', 'Unités', 'Valeur d’achat', 'Valeur au catalogue', 'Marge théorique', 'Taux']}
          >
            {vue.parRayon.length === 0 ? (
              <EmptyRow colSpan={6}>
                {chargement ? 'Chargement…' : 'Aucune référence ne porte encore de prix d’achat.'}
              </EmptyRow>
            ) : (
              vue.parRayon.map((rayon) => (
                <Row key={rayon.category}>
                  <td className={TD}>{LABEL_RAYON[rayon.category]}</td>
                  <td className={`${TD} tabular-nums`}>{rayon.unites}</td>
                  <td className={`${TD} tabular-nums`}>{formatPrice(rayon.valeurAchat)}</td>
                  <td className={`${TD} tabular-nums`}>{formatPrice(rayon.valeurVente)}</td>
                  <td className={`${TD} tabular-nums`}>{formatPrice(rayon.margeTheorique)}</td>
                  <td className={`${TD} tabular-nums`}>
                    {pourcent(rayon.valeurVente > 0 ? (rayon.margeTheorique / rayon.valeurVente) * 100 : null)}
                  </td>
                </Row>
              ))
            )}
          </Table>
        </Card>

        <Card title="Règle de marge et de change">
          <form onSubmit={enregistrer}>
            <p className={`${MUTED} leading-relaxed`}>
              1 € = {PARITE_EUR_XOF.toLocaleString('fr-FR')} F CFA. Cette parité est fixe depuis 1999 : il
              n’y a pas de cours à rafraîchir, et aucun risque de change sur vos achats en euros.
            </p>

            <label className="mt-4 flex items-center justify-between gap-3">
              <span className="text-[13px] text-encre">Frais d’approche</span>
              <span className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  max={200}
                  step={0.5}
                  value={brouillon.fraisApproche}
                  onChange={(e) => setBrouillon((b) => ({ ...b, fraisApproche: Number(e.target.value) }))}
                  className={`${INPUT} w-20 text-right tabular-nums`}
                />
                <span className={MUTED}>%</span>
              </span>
            </label>
            <p className={`${MUTED} mt-1 leading-relaxed`}>
              Transport, douane et frais bancaires, ajoutés au prix facturé par le fournisseur.
            </p>

            <p className="mt-5 text-[13px] font-medium text-encre">Marge visée par rayon</p>
            <p className={`${MUTED} mt-1 mb-3 leading-relaxed`}>
              En pourcentage du prix de vente. Un produit peut porter la sienne dans la grille d’import.
            </p>
            <div className="flex flex-col gap-2.5">
              {(Object.keys(LABEL_RAYON) as Category[]).map(champMarge)}
            </div>

            <label className="mt-5 flex items-center justify-between gap-3">
              <span className="text-[13px] text-encre">Arrondir les prix conseillés à</span>
              <span className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  step={100}
                  value={brouillon.arrondi}
                  onChange={(e) => setBrouillon((b) => ({ ...b, arrondi: Number(e.target.value) }))}
                  className={`${INPUT} w-24 text-right tabular-nums`}
                />
                <span className={MUTED}>F</span>
              </span>
            </label>
            <p className={`${MUTED} mt-1 leading-relaxed`}>
              Vers le haut : arrondir au plus proche ferait passer la moitié des références sous la marge
              visée.
            </p>

            <button type="submit" disabled={enregistrement} className={`${BTN} mt-5 w-full justify-center`}>
              {enregistrement ? 'Enregistrement…' : 'Enregistrer les réglages'}
            </button>
            {notice && <p className="mt-3 text-[13px] text-[#137333]">{notice}</p>}
          </form>
        </Card>
      </div>

      <Card
        flush
        className="mb-4"
        title={`Détail par référence (${vue.lignes.length})`}
        subtitle="Le prix conseillé applique la marge visée au prix d’achat converti. Il n’écrase jamais un prix saisi."
      >
        <Table
          caption="Valeur et marge par référence"
          columns={['Produit', 'Prix d’achat', 'Coût en francs', 'Prix de vente', 'Conseillé', 'Marge', 'Stock', 'Valeur']}
        >
          {vue.lignes.length === 0 ? (
            <EmptyRow colSpan={8}>
              {chargement
                ? 'Chargement…'
                : 'Aucun prix d’achat saisi. Renseignez la colonne « Prix d’achat (€) » dans l’import en masse.'}
            </EmptyRow>
          ) : (
            vue.lignes.map((ligne) => {
              const cout = couts.get(ligne.produit.id)
              const taux = tauxRetenu(ligne.produit, cout, reglages)
              const conseille = prixConseille(ligne.coutUnitaire, taux, reglages.arrondi)
              const sousConseil = ligne.prix < conseille
              return (
                <Row key={ligne.produit.id}>
                  <td className={TD}>
                    <Link to={`/produits/${ligne.produit.id}`} className="hover:underline">
                      {ligne.produit.name}
                    </Link>
                    <span className={`${MUTED} ml-2`}>{ligne.produit.brand}</span>
                  </td>
                  <td className={`${TD} tabular-nums`}>{euros(cout?.costEur ?? 0)}</td>
                  <td className={`${TD} tabular-nums`}>{formatPrice(ligne.coutUnitaire)}</td>
                  <td className={`${TD} tabular-nums`}>{formatPrice(ligne.prix)}</td>
                  <td className={`${TD} tabular-nums`}>
                    {formatPrice(conseille)}
                    {sousConseil && (
                      <span className="ml-2 text-[12px] text-[#8c1d18]">sous la marge visée</span>
                    )}
                  </td>
                  <td className={`${TD} tabular-nums`}>{pourcent(ligne.marge)}</td>
                  <td className={`${TD} tabular-nums`}>
                    {ligne.stockConnu ? ligne.unites : <span className={MUTED}>non renseigné</span>}
                  </td>
                  <td className={`${TD} tabular-nums`}>
                    {ligne.stockConnu ? formatPrice(ligne.valeurAchat) : '—'}
                  </td>
                </Row>
              )
            })
          )}
        </Table>
      </Card>

      {vue.sansCout.length > 0 && (
        <Card
          flush
          title={`Sans prix d’achat (${vue.sansCout.length})`}
          subtitle="Volontairement exclues des totaux : les compter à zéro ferait apparaître une marge de 100 %."
        >
          <Table caption="Références sans prix d’achat" columns={['Produit', 'Marque', 'Prix de vente', 'Stock']}>
            {vue.sansCout.map((produit) => (
              <Row key={produit.id}>
                <td className={TD}>
                  <Link to={`/produits/${produit.id}`} className="hover:underline">
                    {produit.name}
                  </Link>
                </td>
                <td className={TD}>{produit.brand}</td>
                <td className={`${TD} tabular-nums`}>{formatPrice(produit.price)}</td>
                <td className={`${TD} tabular-nums`}>
                  {produit.stock === undefined ? <span className={MUTED}>non renseigné</span> : produit.stock}
                </td>
              </Row>
            ))}
          </Table>
        </Card>
      )}

      {vue.sansStock.length > 0 && (
        <p className={`${MUTED} mt-4 leading-relaxed`}>
          {vue.sansStock.length} référence{vue.sansStock.length === 1 ? '' : 's'} porte
          {vue.sansStock.length === 1 ? '' : 'nt'} un prix d’achat mais aucun stock renseigné :{' '}
          {vue.sansStock.map((p) => p.name).join(', ')}. Leur marge est calculée, leur valeur en stock
          compte pour zéro — un stock inconnu n’est pas un stock vide.
        </p>
      )}

      <p className={`${MUTED} mt-4 leading-relaxed`}>
        Les contenances multiples sont comptées une à une. Leur prix d’achat n’étant pas saisi
        séparément, il est réparti au prorata du prix de vente : un 100 ml y pèse donc plus qu’un
        50 ml, ce qui reste une approximation.
      </p>
    </>
  )
}
