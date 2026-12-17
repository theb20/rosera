import { Database, FileCode2, Info } from 'lucide-react'

/**
 * D’où vient la donnée de l’écran, et ce qu’on peut en faire.
 *
 * Un back-office sans serveur devient vite un décor : des boutons
 * « Enregistrer » qui ne sauvent rien, des champs qui oublient tout au
 * rechargement. Chaque écran dit donc franchement d’où il tire ce qu’il
 * montre. C’est la seule façon qu’un outil interne reste digne de foi.
 */
export type Source = 'code' | 'locale' | 'serveur' | 'absente'

const TEXTES: Record<Source, { icone: typeof Info; titre: string; detail: string }> = {
  code: {
    icone: FileCode2,
    titre: 'Lecture seule',
    detail:
      'Ces données sont écrites dans le code de la boutique. Cet écran les montre telles qu’elles sont servies ; pour les changer il faut modifier le fichier, puis redéployer.',
  },
  locale: {
    icone: Database,
    titre: 'Données de ce navigateur',
    detail:
      'Faute de serveur, ces informations vivent dans le stockage local de ce poste. Les modifications sont réelles, mais visibles d’ici seulement, et perdues si l’on vide le navigateur.',
  },
  serveur: {
    icone: Database,
    titre: 'Données du serveur',
    detail:
      'Ces informations sont lues et enregistrées par l’API ROSERA dans sa base de données partagée entre la boutique et le back-office.',
  },
  absente: {
    icone: Info,
    titre: 'En attente d’un service',
    detail:
      'Rien n’alimente encore cet écran. Il montre la forme que prendra l’information, pas l’information elle-même.',
  },
}

export default function SourceNotice({ source, fichier }: { source: Source; fichier?: string }) {
  const { icone: Icone, titre, detail } = TEXTES[source]
  return (
    <div className="mb-6 flex items-start gap-3 rounded-lg border border-filet bg-white px-5 py-4">
      <Icone size={18} className="mt-0.5 shrink-0 text-ardoise" aria-hidden="true" />
      <p className="text-[13px] leading-relaxed text-ardoise">
        <strong className="font-medium text-encre">{titre}.</strong> {detail}
        {fichier && (
          <>
            {' '}
            <code className="rounded bg-fond px-1.5 py-0.5 text-[12px] text-encre">{fichier}</code>
          </>
        )}
      </p>
    </div>
  )
}
