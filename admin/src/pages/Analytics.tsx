import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowDownRight,
  ArrowUpRight,
  Coins,
  Download,
  Filter,
  Minus,
  RotateCcw,
  ShoppingBag,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import { formatPrice } from '../domain/config'
import { CATEGORIES } from '../domain/data/products'
import type { Category } from '../domain/data/products'
import { readOrders } from '../domain/lib/orders'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Barres, BarreComposee, Courbe, type BarreH } from '../ui/charts'
import { BTN_GHOST, BTN_TEXT, MUTED, TD } from '../ui/tokens'
import { articles, chiffre, clients, meilleuresVentes, panierMoyen } from '../lib/stats'
import {
  LIBELLE_PERIODE,
  PERIODES,
  benefice,
  entonnoir,
  jourCourt,
  medianePanier,
  montantCourt,
  part,
  pourcent,
  serieJour,
  surPeriode,
  tranchesPanier,
  variation,
  type Periode,
} from '../lib/analyses'
import { ecrireMarges, lireMarges, margesParDefaut } from '../lib/marges'

/**
 * Statistiques et analyses.
 *
 * Cinq questions, dans l’ordre où un gérant se les pose : combien
 * j’encaisse, combien il m’en reste, qu’est-ce qui se vend, combien de
 * visiteurs achètent, et combien ils dépensent par commande.
 *
 * Deux de ces réponses ne sont pas dans les données :
 *
 * — Le **bénéfice** suppose un prix d’achat. Le catalogue n’en a pas. Il est
 *   donc estimé à partir d’un taux de marge par rayon, saisi ici et affiché
 *   comme hypothèse, jamais présenté comme un relevé.
 * — Le **taux de conversion** suppose une audience. Rien ne la mesure. Les
 *   étapes manquantes de l’entonnoir restent vides et nomment ce qui les
 *   remplirait, plutôt que d’afficher un pourcentage inventé.
 *
 * Cette franchise n’est pas un aveu de faiblesse : un tableau de bord qui
 * comble ses trous par des valeurs vraisemblables fait prendre de vraies
 * décisions sur de fausses bases.
 */
export default function Analytics() {
  const toutes = useMemo(() => readOrders(), [])
  const encaissementNonConfigure = toutes.some((order) => order.paymentStatus === 'not_configured')
  const [jours, setJours] = useState<Periode>(30)
  const [marges, setMarges] = useState<Record<Category, number>>(() => lireMarges())

  const majMarge = (rayon: Category, valeur: number) => {
    const suite = { ...marges, [rayon]: valeur }
    setMarges(suite)
    ecrireMarges(suite)
  }

  const courantes = useMemo(() => surPeriode(toutes, jours), [toutes, jours])
  const precedentes = useMemo(() => surPeriode(toutes, jours, jours), [toutes, jours])

  const serie = useMemo(() => serieJour(toutes, jours), [toutes, jours])
  const serieAvant = useMemo(() => serieJour(toutes, jours, jours), [toutes, jours])

  const ca = chiffre(courantes)
  const caAvant = chiffre(precedentes)
  const moyen = panierMoyen(courantes)
  const moyenAvant = panierMoyen(precedentes)
  const mediane = medianePanier(courantes)

  const compte = benefice(courantes, marges)
  const compteAvant = benefice(precedentes, marges)
  const tunnel = entonnoir(courantes)
  const ventes = meilleuresVentes(courantes, 8)
  const tranches = tranchesPanier(courantes)
  const totalTranches = tranches.reduce((s, t) => s + t.commandes, 0)

  /** Les deux séries alignées rang à rang : J-29 de la période face à J-29 de la précédente. */
  const points = serie.map((p, i) => ({
    label: jourCourt(p.date),
    valeur: p.montant,
    reference: serieAvant[i]?.montant ?? 0,
    detail: `${p.commandes} commande${p.commandes === 1 ? '' : 's'}`,
  }))

  const classement: BarreH[] = ventes.map((v) => ({
    cle: v.productId,
    texte: v.name,
    label: (
      <Link to={`/produits/${v.productId}`} className="underline-offset-4 hover:underline">
        {v.name}
      </Link>
    ),
    valeur: v.qty,
    mesure: `${v.qty} vendu${v.qty === 1 ? '' : 's'}`,
    note: formatPrice(v.revenu),
  }))

  /** Export réel : le gérant retravaille la série dans son tableur. */
  const exporter = () => {
    const lignes = [
      ['Jour', 'Chiffre d’affaires', 'Commandes'],
      ...serie.map((p) => [p.jour, String(p.montant), String(p.commandes)]),
    ]
    // Point-virgule et BOM : sans eux, Excel francophone met tout dans une
    // colonne et abîme les accents.
    const csv = '﻿' + lignes.map((l) => l.join(';')).join('\r\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `rosera-ventes-${jours}j.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <>
      <PageHeader
        title="Statistiques et analyses"
        subtitle="Ce que la boutique a encaissé, ce qui se vend, et ce qu’il reste à mesurer."
      />
      <SourceNotice source="serveur" />
      {encaissementNonConfigure && (
        <p role="status" className="mb-6 rounded-lg border border-[#e5d7b4] bg-[#fffaf0] px-5 py-4 text-[13px] leading-relaxed text-ardoise">
          Aucun prestataire de paiement n’est configuré. Les demandes de commande ne constituent pas des ventes
          encaissées; le chiffre d’affaires et le panier moyen réalisés ne peuvent pas encore être calculés.
        </p>
      )}

      {/* Les filtres en une rangée, au-dessus de tout : ils valent pour
          l’écran entier, pas pour la carte qui les porterait. */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-filet bg-white px-5 py-3">
        <div className="flex items-center gap-3">
          <Filter size={16} className="text-ardoise" aria-hidden="true" />
          <span className="text-[13px] text-ardoise">Période</span>
          <div className="flex rounded border border-filet p-0.5" role="group" aria-label="Durée observée">
            {PERIODES.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setJours(p)}
                aria-pressed={jours === p}
                className={`h-7 rounded px-3 text-[13px] transition-colors ${
                  jours === p ? 'bg-noir font-medium text-white' : 'text-encre hover:bg-fond'
                }`}
              >
                {LIBELLE_PERIODE[p]}
              </button>
            ))}
          </div>
        </div>
        <p className={MUTED}>
          {courantes.length} commande{courantes.length === 1 ? '' : 's'} sur la période, comparées aux {jours} jours
          précédents.
        </p>
      </div>

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile
          label="Chiffre d’affaires"
          value={formatPrice(ca)}
          hint={<Delta valeur={variation(ca, caAvant)} vide={`${formatPrice(caAvant)} sur la période précédente`} />}
          icon={<TrendingUp size={18} />}
        />
        <StatTile
          label="Bénéfice brut estimé"
          value={formatPrice(Math.round(compte.beneficeBrut))}
          hint={
            <Delta
              valeur={variation(compte.beneficeBrut, compteAvant.beneficeBrut)}
              vide={compte.tauxGlobal === null ? 'Aucune vente sur la période' : `${part(compte.tauxGlobal)} du chiffre articles`}
            />
          }
          icon={<Coins size={18} />}
        />
        <StatTile
          label="Panier moyen"
          value={moyen === null ? '—' : formatPrice(Math.round(moyen))}
          hint={
            moyen === null ? (
              'Aucune commande encaissée'
            ) : (
              <Delta
                valeur={moyenAvant === null ? null : variation(moyen, moyenAvant)}
                vide={mediane === null ? '' : `Médiane ${formatPrice(Math.round(mediane))}`}
              />
            )
          }
          icon={<Wallet size={18} />}
        />
        <StatTile
          label="Taux de conversion"
          value="—"
          hint="Non mesurable : l’audience n’est pas relevée"
          icon={<ShoppingBag size={18} />}
        />
      </div>

      <div className="mt-6">
        <Card
          title="Évolution des ventes"
          subtitle={`Chiffre d’affaires par jour, commandes annulées exclues. Comparaison : les ${jours} jours précédents.`}
          action={
            <button type="button" onClick={exporter} className={BTN_GHOST} disabled={serie.every((p) => p.montant === 0)}>
              <Download size={15} aria-hidden="true" />
              Exporter
            </button>
          }
        >
          <Courbe
            points={points}
            format={(v) => formatPrice(Math.round(v))}
            formatAxe={montantCourt}
            titreSerie={`${jours} derniers jours`}
            titreComparaison={`${jours} jours précédents`}
          />
          <Donnees
            legende="Chiffre d’affaires par jour"
            colonnes={['Jour', 'Chiffre d’affaires', 'Commandes', 'Période précédente']}
            lignes={serie.map((p, i) => [
              jourCourt(p.date),
              formatPrice(p.montant),
              String(p.commandes),
              formatPrice(serieAvant[i]?.montant ?? 0),
            ])}
          />
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-5 gap-4 max-xl:grid-cols-1">
        <Card
          className="col-span-3 max-xl:col-span-1"
          title="Chiffre d’affaires et bénéfices"
          subtitle="Décomposition de la période, du chiffre encaissé à la marge estimée."
        >
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <p className="text-[26px] leading-none text-encre">{formatPrice(Math.round(compte.beneficeBrut))}</p>
            <p className={MUTED}>
              de marge estimée sur {formatPrice(compte.caArticles)} d’articles
              {compte.tauxGlobal !== null && <> — soit {part(compte.tauxGlobal)}</>}
            </p>
          </div>

          <div className="mt-4">
            <BarreComposee
              total={compte.caArticles}
              segments={[
                { cle: 'marge', label: 'Marge estimée', valeur: Math.max(compte.beneficeBrut, 0) },
                { cle: 'cout', label: 'Coût marchandise estimé', valeur: compte.coutMarchandise, hachure: true },
              ]}
            />
            <div className="mt-2 flex flex-wrap gap-5 text-[12px] text-ardoise">
              <span className="inline-flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-sm bg-noir" aria-hidden="true" />
                Marge estimée {formatPrice(Math.round(Math.max(compte.beneficeBrut, 0)))}
              </span>
              <span className="inline-flex items-center gap-2">
                <span
                  className="h-2.5 w-2.5 rounded-sm bg-fond"
                  style={{ backgroundImage: 'repeating-linear-gradient(45deg, #dadce0 0 2px, transparent 2px 4px)' }}
                  aria-hidden="true"
                />
                Coût marchandise {formatPrice(Math.round(compte.coutMarchandise))}
              </span>
            </div>
          </div>

          <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-2 border-t border-filet-clair pt-4 text-[13px] max-sm:grid-cols-1">
            <Poste label="Articles vendus" valeur={formatPrice(compte.caArticles)} />
            <Poste label="Remises accordées" valeur={compte.remises ? `− ${formatPrice(compte.remises)}` : '—'} />
            <Poste label="Livraison facturée" valeur={formatPrice(compte.livraison)} />
            <Poste label="Frais de paiement" valeur={formatPrice(compte.frais)} />
            <Poste label="Total encaissé" valeur={formatPrice(compte.caTotal)} fort />
            <Poste
              label="Coût marchandise estimé"
              valeur={`− ${formatPrice(Math.round(compte.coutMarchandise))}`}
            />
          </dl>

          <p className="mt-4 rounded border border-filet bg-fond px-4 py-3 text-[12px] leading-relaxed text-ardoise">
            <strong className="font-medium text-encre">Le bénéfice est une estimation.</strong> Le catalogue ne porte
            pas de prix d’achat : la marge ci-dessus applique les taux saisis plus bas, rayon par rayon, aux lignes
            réellement vendues. Les remises sont retranchées de la marge ; la livraison et les frais de paiement sont
            laissés à part, faute de connaître leur coût réel.
            {compte.lignesOrphelines > 0 && (
              <>
                {' '}
                {compte.lignesOrphelines} ligne{compte.lignesOrphelines === 1 ? '' : 's'} renvoie
                {compte.lignesOrphelines === 1 ? '' : 'nt'} à un produit retiré du catalogue : sa marge n’est pas comptée.
              </>
            )}
          </p>
        </Card>

        <Card
          className="col-span-2 max-xl:col-span-1"
          title="Taux de marge par rayon"
          subtitle="Hypothèses de travail, modifiables."
          action={
            <button
              type="button"
              className={BTN_TEXT}
              onClick={() => {
                const d = margesParDefaut()
                setMarges(d)
                ecrireMarges(d)
              }}
            >
              <RotateCcw size={15} aria-hidden="true" />
              Réinitialiser
            </button>
          }
        >
          <ul className="flex flex-col gap-4">
            {CATEGORIES.map((c) => {
              const ligne = compte.parRayon.find((r) => r.category === c.id)
              return (
                <li key={c.id}>
                  <div className="flex items-baseline justify-between gap-3">
                    <label htmlFor={`marge-${c.id}`} className="text-[13px] text-encre">
                      {c.label}
                    </label>
                    <span className="text-[13px] tabular-nums text-ardoise">{marges[c.id]} %</span>
                  </div>
                  <input
                    id={`marge-${c.id}`}
                    type="range"
                    min={0}
                    max={95}
                    step={1}
                    value={marges[c.id]}
                    onChange={(e) => majMarge(c.id, Number(e.target.value))}
                    className="mt-2 w-full accent-noir"
                  />
                  <p className="mt-1 text-[11px] text-ardoise">
                    {ligne
                      ? `${formatPrice(ligne.ca)} vendus · ${formatPrice(Math.round(ligne.marge))} de marge`
                      : 'Aucune vente sur la période'}
                  </p>
                </li>
              )
            })}
          </ul>
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-4 max-xl:grid-cols-1">
        <Card title="Produits les plus vendus" subtitle="Unités vendues sur la période, d’après les lignes de commande.">
          {classement.length === 0 ? (
            <p className={MUTED}>Aucune vente sur la période retenue.</p>
          ) : (
            <>
              <Barres items={classement} />
              <Donnees
                legende="Produits les plus vendus"
                colonnes={['Produit', 'Unités', 'Chiffre']}
                lignes={ventes.map((v) => [v.name, String(v.qty), formatPrice(v.revenu)])}
              />
            </>
          )}
        </Card>

        <Card title="Répartition des paniers" subtitle="Combien de commandes dans chaque tranche de montant.">
          {totalTranches === 0 ? (
            <p className={MUTED}>Aucune commande encaissée sur la période.</p>
          ) : (
            <Barres
              items={tranches.map((t) => ({
                cle: t.label,
                texte: t.label,
                label: t.label,
                valeur: t.commandes,
                mesure: `${t.commandes} commande${t.commandes === 1 ? '' : 's'}`,
                note: part((t.commandes / totalTranches) * 100),
              }))}
            />
          )}
          <dl className="mt-5 grid grid-cols-3 gap-4 border-t border-filet-clair pt-4 text-[13px] max-sm:grid-cols-1">
            <Poste label="Panier moyen" valeur={moyen === null ? '—' : formatPrice(Math.round(moyen))} />
            <Poste label="Médiane" valeur={mediane === null ? '—' : formatPrice(Math.round(mediane))} />
            <Poste label="Articles vendus" valeur={String(articles(courantes))} />
          </dl>
          <p className="mt-3 text-[12px] leading-relaxed text-ardoise">
            Moyenne et médiane sont données ensemble : sur de petits volumes, une seule commande de coffret suffit à
            tirer la moyenne, et l’écart entre les deux le dit tout de suite.
          </p>
        </Card>
      </div>

      <div className="mt-6">
        <Card
          title="Taux de conversion"
          subtitle="Du visiteur à la commande confirmée."
        >
          <ol className="flex flex-col gap-3">
            {tunnel.etapes.map((e) => {
              const base = tunnel.etapes.find((x) => x.valeur !== null)?.valeur ?? 1
              const connu = e.valeur !== null
              return (
                <li key={e.cle} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1">
                  <div className="col-span-2 flex items-baseline justify-between gap-3">
                    <span className={`text-[13px] ${connu ? 'text-encre' : 'text-ardoise'}`}>{e.label}</span>
                    <span className={`text-[13px] tabular-nums ${connu ? 'text-encre' : 'text-ardoise'}`}>
                      {connu ? e.valeur : 'non mesuré'}
                    </span>
                  </div>
                  <div className="col-span-2 h-2 rounded-full bg-fond">
                    {connu ? (
                      <div
                        className="h-2 rounded-full bg-noir"
                        style={{ width: `${Math.max(((e.valeur as number) / Math.max(base, 1)) * 100, 2)}%` }}
                      />
                    ) : (
                      // Un rail rayé plutôt qu’une barre à zéro : zéro
                      // visiteur et un visiteur non compté ne sont pas la
                      // même information.
                      <div
                        className="h-2 w-full rounded-full"
                        style={{ backgroundImage: 'repeating-linear-gradient(45deg, #dadce0 0 4px, transparent 4px 8px)' }}
                      />
                    )}
                  </div>
                  {e.attendu && <p className="col-span-2 text-[11px] leading-relaxed text-ardoise">{e.attendu}</p>}
                </li>
              )
            })}
          </ol>
          <p className="mt-5 rounded border border-filet bg-fond px-4 py-3 text-[12px] leading-relaxed text-ardoise">
            <strong className="font-medium text-encre">Aucun taux n’est affiché, et c’est volontaire.</strong> Un taux
            de conversion est un rapport entre des commandes et une audience. L’audience n’est pas relevée : la boutique
            appelle bien <code className="rounded bg-white px-1.5 py-0.5 text-encre">track()</code>, mais cette fonction
            ne transmet rien et respecte d’abord le refus de mesure d’audience de la cliente. Tant qu’un service ne la
            remplit pas, un pourcentage ici serait une invention. Les deux dernières étapes, elles, sont comptées : sur
            la période, {tunnel.etapes[3].valeur} commande{tunnel.etapes[3].valeur === 1 ? '' : 's'} passée
            {tunnel.etapes[3].valeur === 1 ? '' : 's'}, {tunnel.etapes[4].valeur} confirmée
            {tunnel.etapes[4].valeur === 1 ? '' : 's'}.
          </p>
        </Card>
      </div>

      <div className="mt-6">
        <Card flush title="Clients de la période" subtitle="Déduits des commandes : une adresse, une personne.">
          <Table caption="Clients ayant commandé sur la période" columns={['Client', 'Commandes', 'Total', 'Panier moyen']}>
            {clients(courantes).length === 0 ? (
              <EmptyRow colSpan={4}>Personne n’a commandé sur la période retenue.</EmptyRow>
            ) : (
              clients(courantes)
                .slice(0, 8)
                .map((c) => (
                  <Row key={c.email}>
                    <td className={TD}>
                      <span className="block font-medium text-encre">{c.nom || '—'}</span>
                      <span className="block text-[12px] text-ardoise">{c.email}</span>
                    </td>
                    <td className={TD}>{c.commandes.length}</td>
                    <td className={TD}>{formatPrice(c.total)}</td>
                    <td className={TD}>{formatPrice(Math.round(c.total / c.commandes.length))}</td>
                  </Row>
                ))
            )}
          </Table>
        </Card>
      </div>
    </>
  )
}

/** Variation par rapport à la période précédente, avec sa direction. */
function Delta({ valeur, vide }: { valeur: number | null; vide: string }) {
  if (valeur === null) return <>{vide}</>
  const Icone = valeur > 0 ? ArrowUpRight : valeur < 0 ? ArrowDownRight : Minus
  return (
    <span className="inline-flex items-center gap-1">
      <Icone size={13} aria-hidden="true" />
      {pourcent(valeur)}{' '}
      <span className="text-[#80868b]">vs période précédente</span>
    </span>
  )
}

function Poste({ label, valeur, fort = false }: { label: string; valeur: string; fort?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${fort ? 'border-t border-filet-clair pt-2' : ''}`}>
      <dt className="text-ardoise">{label}</dt>
      <dd className={`tabular-nums ${fort ? 'font-medium text-encre' : 'text-encre'}`}>{valeur}</dd>
    </div>
  )
}

/**
 * La version tabulaire du graphique voisin.
 *
 * Repliée par défaut : elle n’encombre pas, et reste accessible au clavier,
 * au lecteur d’écran et à l’impression. Un graphique sans sa table est
 * illisible pour qui ne distingue pas les nuances ou ne voit rien.
 */
function Donnees({ legende, colonnes, lignes }: { legende: string; colonnes: string[]; lignes: string[][] }) {
  return (
    <details className="mt-4 border-t border-filet-clair pt-3">
      <summary className="cursor-pointer text-[12px] text-ardoise hover:text-encre">Voir les données</summary>
      <div className="mt-3 max-h-64 overflow-auto">
        <table className="w-full text-[12px]">
          <caption className="sr-only">{legende}</caption>
          <thead>
            <tr>
              {colonnes.map((c) => (
                <th key={c} scope="col" className="border-b border-filet-clair px-2 py-1.5 text-left font-medium text-ardoise">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lignes.map((l) => (
              <tr key={l.join('|')}>
                {l.map((v, i) => (
                  <td key={i} className="border-b border-filet-clair px-2 py-1.5 text-encre">
                    {v}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}
