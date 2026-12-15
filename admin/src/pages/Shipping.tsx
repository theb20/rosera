import { SHOP, formatPrice } from '../domain/config'
import { SHIPPING_METHODS, type CountryCode } from '../domain/data/cartConfig'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { MUTED, TD } from '../ui/tokens'

const PAYS: Record<CountryCode, string> = { ci: 'Côte d’Ivoire', fr: 'France' }

export default function Shipping() {
  return (
    <>
      <PageHeader
        title="Livraison"
        subtitle={`Modes, délais et tarifs. Livraison offerte dès ${formatPrice(SHOP.freeShippingFrom)} d’achat.`}
      />
      <SourceNotice source="code" fichier="src/data/cartConfig.ts" />

      <div className="flex flex-col gap-4">
        {(Object.keys(SHIPPING_METHODS) as CountryCode[]).map((pays) => (
          <Card
            key={pays}
            flush
            title={PAYS[pays]}
            subtitle={`${SHIPPING_METHODS[pays].length} modes proposés à l’encaissement.`}
          >
            <Table
              caption={`Modes de livraison en ${PAYS[pays]}`}
              columns={['Mode', 'Précision affichée', 'Fenêtre', 'Tarif', 'Particularité']}
            >
              {SHIPPING_METHODS[pays].map((m) => (
                <Row key={m.id}>
                  <td className={TD}>
                    <span className="font-medium">{m.label}</span>
                    <span className="block text-[12px] text-ardoise">{m.id}</span>
                  </td>
                  <td className={TD}>{m.detail}</td>
                  <td className={TD}>
                    {m.delay[0] === m.delay[1]
                      ? `${m.delay[0]} jour ouvré`
                      : `${m.delay[0]} à ${m.delay[1]} jours ouvrés`}
                  </td>
                  <td className={TD}>{m.price === 0 ? 'Gratuit' : formatPrice(m.price)}</td>
                  <td className={TD}>
                    <div className="flex flex-wrap gap-1.5">
                      {m.pickup && <Chip>Retrait, sans adresse</Chip>}
                      {m.alwaysPaid && <Chip tone="alerte">Hors livraison offerte</Chip>}
                      {!m.pickup && !m.alwaysPaid && <span className={MUTED}>—</span>}
                    </div>
                  </td>
                </Row>
              ))}
            </Table>
          </Card>
        ))}
      </div>

      <div className="mt-4 rounded-lg border border-filet bg-white px-5 py-4">
        <p className={MUTED}>
          <strong className="font-medium text-encre">Les délais sont annoncés, pas suivis.</strong> Aucun transporteur
          n’est branché : la boutique affiche la fenêtre déclarée ci-dessus et ne reçoit ni numéro de suivi ni preuve de
          remise. Le statut « expédiée » d’une commande est donc posé à la main.
        </p>
      </div>
    </>
  )
}
