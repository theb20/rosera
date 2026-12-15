import { formatPrice } from '../domain/config'
import { PAYMENT_METHODS } from '../domain/data/paymentMethods'
import { SHIPPING_METHODS, type CountryCode } from '../domain/data/cartConfig'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { MUTED, TD } from '../ui/tokens'

const PAYS: Record<CountryCode, string> = { ci: 'Côte d’Ivoire', fr: 'France' }

const NATURE: Record<string, string> = {
  wallet: 'Portefeuille mobile',
  card: 'Carte bancaire',
  cash: 'Espèces',
}

export default function Payments() {
  return (
    <>
      <PageHeader title="Paiements" subtitle="Moyens proposés à l’encaissement, par pays." />
      <SourceNotice source="code" fichier="src/data/paymentMethods.ts" />

      {/*
        Le point à ne pas perdre de vue : la boutique n’encaisse rien. Le
        tunnel ne demande aucun numéro de carte — par construction, pas par
        oubli — et aucune commande n’est donc payée à ce stade.
      */}
      <div className="mb-6 rounded-lg border border-filet bg-white px-5 py-4">
        <p className={MUTED}>
          <strong className="font-medium text-encre">Aucun encaissement n’a lieu.</strong> Le tunnel ne demande ni
          numéro de carte ni code : il enregistre le moyen choisi, rien de plus. Aucun service de paiement n’est
          branché, donc aucune commande n’est réglée, et le back-office ne peut afficher aucun état de paiement.
        </p>
      </div>

      <div className="flex flex-col gap-4">
        {(Object.keys(PAYMENT_METHODS) as CountryCode[]).map((pays) => (
          <Card key={pays} flush title={PAYS[pays]} subtitle={`${PAYMENT_METHODS[pays].length} moyens proposés.`}>
            <Table
              caption={`Moyens de paiement en ${PAYS[pays]}`}
              columns={['Moyen', 'Nature', 'Ce qui est annoncé', 'Frais', 'Incompatible avec']}
            >
              {PAYMENT_METHODS[pays].map((m) => (
                <Row key={m.id}>
                  <td className={TD}>
                    <span className="font-medium">{m.label}</span>
                    <span className="block text-[12px] text-ardoise">{m.id}</span>
                  </td>
                  <td className={TD}>{NATURE[m.kind] ?? m.kind}</td>
                  <td className={TD}>{m.detail}</td>
                  <td className={TD}>{m.fee === 0 ? 'Aucun' : `+ ${formatPrice(m.fee)}`}</td>
                  <td className={TD}>
                    {m.excludesShipping?.length ? (
                      <div className="flex flex-wrap gap-1.5">
                        {m.excludesShipping.map((id) => (
                          <Chip key={id} tone="alerte">
                            {SHIPPING_METHODS[pays].find((s) => s.id === id)?.label ?? id}
                          </Chip>
                        ))}
                      </div>
                    ) : (
                      <span className={MUTED}>—</span>
                    )}
                  </td>
                </Row>
              ))}
            </Table>
          </Card>
        ))}
      </div>
    </>
  )
}
