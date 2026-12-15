import { Link } from 'react-router-dom'
import PageHeader from '../ui/PageHeader'
import Card from '../ui/Card'
import { BTN } from '../ui/tokens'

export default function NotFound() {
  return (
    <>
      <PageHeader title="Écran introuvable" subtitle="Cette adresse ne correspond à aucune rubrique du back-office." />
      <Card>
        <Link to="/" className={BTN}>
          Revenir au tableau de bord
        </Link>
      </Card>
    </>
  )
}
