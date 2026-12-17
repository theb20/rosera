import FeatureModule from './FeatureModule'
import ContentSettings from './ContentSettings'
import AbandonedCartsPage from './AbandonedCarts'

export function ServiceClient() {
  return (
    <FeatureModule
      title="Service client"
      subtitle="Demandes clients et réclamations : suivi des tickets et de leur statut."
      priority="Priorité élevée"
      features={['Tickets de support', 'Réclamations', 'Notes de traitement']}
      workflow={['nouveau', 'en-cours', 'resolu', 'clos']}
      resource="tickets"
      statuses={['nouveau', 'en-cours', 'resolu', 'clos']}
      limitation="Les demandes envoyées depuis la boutique sont persistées et génèrent une notification interne. Les notes de suivi sont historisées dans le back-office, mais ne sont pas transmises au client; aucun fournisseur e-mail ni attribution de responsable n’est configuré."
    />
  )
}

export function Retours() {
  return (
    <FeatureModule
      title="Retours & remboursements"
      subtitle="Demandes de retour, validation du retour et suivi des litiges."
      priority="Priorité élevée"
      features={['Demandes de retour', 'Motifs et notes', 'Suivi des litiges']}
      workflow={['nouveau', 'analyse', 'retour-autorise', 'colis-recu', 'litige', 'refuse']}
      resource="returns"
      statuses={['nouveau', 'analyse', 'retour-autorise', 'colis-recu', 'litige', 'refuse']}
      limitation="Les clients peuvent déposer une demande après livraison avec le jeton privé de leur commande; elle est historisée et notifiée en interne. Aucun remboursement n’est exécuté ni marqué comme payé : une passerelle de paiement n’est pas configurée."
    />
  )
}

export function Marketing() {
  return (
    <FeatureModule
      title="Marketing & communication"
      subtitle="Brouillons de campagnes marketing."
      priority="Priorité élevée"
      features={['Brouillons de campagne']}
      workflow={['brouillon', 'en-preparation', 'archive']}
      resource="campaigns"
      statuses={['brouillon', 'en-preparation', 'archive']}
      limitation="Les brouillons sont persistés. Envoi d’e-mails, newsletter, relance de paniers, segmentation et suivi de performance ne sont pas configurés."
    />
  )
}

export function Fournisseurs() {
  return (
    <>
      <FeatureModule
        title="Fournisseurs"
        subtitle="Registre des fournisseurs et coordonnées de contact."
        features={['Fiches fournisseurs', 'Coordonnées et notes', 'Statut actif/inactif']}
        workflow={['actif', 'inactif']}
        resource="suppliers"
        statuses={['actif', 'inactif']}
        limitation="Le registre est partagé avec le service opérations. Aucun envoi de commande au fournisseur n’est configuré."
      />
      <div className="mt-10">
        <FeatureModule
          title="Commandes fournisseurs"
          subtitle="Articles commandés, réceptions partielles et mise à jour des stocks."
          features={['Commandes fournisseurs', 'Réceptions de marchandises', 'Historique des achats']}
          workflow={['brouillon', 'transmis', 'confirme', 'partiellement-recu', 'recu']}
          resource="purchase-orders"
          statuses={['brouillon', 'transmis', 'confirme', 'partiellement-recu', 'recu', 'annule']}
          limitation="Les réceptions modifient le stock et sont historisées. Aucun envoi de commande ni calcul de coût fournisseur n’est configuré."
        />
      </div>
    </>
  )
}

export function Utilisateurs() {
  return (
    <FeatureModule
      title="Utilisateurs & permissions"
      subtitle="Comptes administrateurs, employés, rôles et traçabilité des accès."
      features={['Comptes administrateurs', 'Gestion des employés', 'Rôles et permissions', 'Historique des connexions', 'Journal des activités']}
      workflow={['Créer un compte', 'Attribuer un rôle', 'Définir les permissions', 'Suivre les connexions', 'Auditer les actions']}
      source="service-identites"
    />
  )
}

export function Personnalisation() {
  return <ContentSettings />
}

export function PaniersAbandonnes() {
  return <AbandonedCartsPage />
}

export function Integrations() {
  return (
    <FeatureModule
      title="Intégrations"
      subtitle="API, services externes et connecteurs du back-office."
      features={['API', 'Services externes', 'Webhooks', 'Clés d’intégration', 'Journal des appels']}
      source="service-integrations"
    />
  )
}

