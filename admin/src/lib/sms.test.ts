import { describe, expect, it } from 'vitest'
import {
  apercu,
  compterSegments,
  etatPagination,
  ETATS_SMS,
  FILTRES_SMS,
  masquerNumero,
  messageErreurReseau,
  messageErreurSms,
  quand,
  requeteSms,
  resumeSegments,
  resumeSonde,
  verifierSaisieNumero,
  type StatutPasserelle,
} from './sms'

/**
 * Les règles d’affichage de la rubrique SMS.
 *
 * Ce qui est vérifié ici est précisément ce qui coûte de l’argent ou induit
 * en erreur quand ça casse : le comptage des segments, la traduction des
 * codes d’erreur, les bornes de pagination, et le fait qu’un numéro complet
 * ne fuite pas dans un affichage.
 */

describe('comptage des segments', () => {
  it('compte comme le fournisseur facture', () => {
    expect(compterSegments('')).toMatchObject({ segments: 0, unicode: false })
    expect(compterSegments('Bonjour')).toMatchObject({ segments: 1, unicode: false })
    expect(compterSegments('a'.repeat(160))).toMatchObject({ segments: 1, unicode: false })
    expect(compterSegments('a'.repeat(161))).toMatchObject({ segments: 2, unicode: false })
    expect(compterSegments('a'.repeat(306))).toMatchObject({ segments: 2, unicode: false })
    expect(compterSegments('a'.repeat(307))).toMatchObject({ segments: 3, unicode: false })
  })

  /**
   * L’alphabet GSM 03.38 contient « é », « è » et « à », mais pas « ê », « œ »
   * ni le « ç » minuscule. La distinction est contre-intuitive et coûteuse :
   * c’est pourquoi elle est figée ici plutôt que laissée à l’intuition.
   */
  it('distingue les accents de l’alphabet GSM de ceux qui n’y sont pas', () => {
    expect(compterSegments('é').unicode).toBe(false)
    expect(compterSegments('è').unicode).toBe(false)
    expect(compterSegments('à').unicode).toBe(false)
    expect(compterSegments('ê').unicode).toBe(true)
    expect(compterSegments('ç').unicode).toBe(true)
    expect(compterSegments('œ').unicode).toBe(true)
  })

  it('bascule en UCS-2 au premier caractère hors alphabet, et triple la facture', () => {
    // La bascule est brutale et invisible à la saisie : c’est la raison d’être
    // de l’affichage du coût avant l’envoi.
    expect(compterSegments('a'.repeat(160)).segments).toBe(1)
    expect(compterSegments(`${'a'.repeat(159)}ê`).segments).toBe(3)
  })

  it('compte les unités UCS-2, emoji hors plan de base compris', () => {
    expect(compterSegments('ê'.repeat(70))).toMatchObject({ segments: 1, unicode: true })
    expect(compterSegments('ê'.repeat(71))).toMatchObject({ segments: 2, unicode: true })
    // Un emoji occupe deux unités de 16 bits : 35 emoji remplissent un segment.
    expect(compterSegments('💄'.repeat(35))).toMatchObject({ segments: 1, unicode: true })
    expect(compterSegments('💄'.repeat(36))).toMatchObject({ segments: 2, unicode: true })
  })

  it('compte double les caractères de la table d’échappement', () => {
    // « € » occupe deux positions sans faire basculer en UCS-2.
    expect(compterSegments('€'.repeat(80))).toMatchObject({ segments: 1, unicode: false })
    expect(compterSegments('€'.repeat(81))).toMatchObject({ segments: 2, unicode: false })
  })

  it('annonce le coût en SMS facturés, pas en segments', () => {
    // « 2 segments » ne veut rien dire pour qui n’administre pas de
    // passerelle ; « facturé comme 2 SMS », si.
    const court = resumeSegments('Bonjour', 4)
    expect(court.texte).toContain('1 SMS facturé')
    expect(court.avertissement).toBe(false)
    expect(court.bloquant).toBe(false)

    const long = resumeSegments('a'.repeat(200), 4)
    expect(long.texte).toContain('2 SMS facturés')
    expect(long.avertissement).toBe(true)
    expect(long.bloquant).toBe(false)

    const trop = resumeSegments('a'.repeat(1000), 4)
    expect(trop.bloquant).toBe(true)
  })

  it('prévient quand les accents réduisent la capacité', () => {
    expect(resumeSegments('Prête pour la fête', 4).texte).toContain('70 caractères par SMS')
    expect(resumeSegments('Pret pour la fete', 4).texte).not.toContain('70 caractères par SMS')
  })
})

describe('saisie du numéro', () => {
  it('accepte les formes nationale et internationale', () => {
    for (const saisie of [
      '0712345678',
      '07 12 34 56 78',
      '+225 07 12 34 56 78',
      '(+225) 07-12-34-56-78',
      '00225 0712345678',
    ]) {
      expect(verifierSaisieNumero(saisie), saisie).toBe('')
    }
  })

  it('refuse ce qui n’est manifestement pas un numéro, et dit quoi corriger', () => {
    expect(verifierSaisieNumero('')).toContain('Indiquez')
    expect(verifierSaisieNumero('   ')).toContain('Indiquez')
    expect(verifierSaisieNumero('appeler Awa')).toContain('chiffres')
    expect(verifierSaisieNumero('07 12')).toContain('incomplet')
    expect(verifierSaisieNumero('0712345678901234567')).toContain('15 chiffres')
  })

  /**
   * Le masque garde l’indicatif et les deux derniers chiffres, et rien
   * d’autre : un écran de back-office se projette en réunion et se
   * photographie.
   */
  it('masque le corps du numéro', () => {
    const masque = masquerNumero('+225 07 12 34 56 78')
    expect(masque).not.toContain('1234')
    expect(masque.startsWith('+225')).toBe(true)
    expect(masque.endsWith('78')).toBe(true)
    expect(masquerNumero('')).toBe('')
  })
})

describe('traduction des erreurs', () => {
  /**
   * Chaque code dit OÙ corriger, et c’est tout l’intérêt d’avoir des codes
   * distincts plutôt qu’un « échec » unique.
   */
  it('oriente vers le bon endroit selon le code', () => {
    expect(messageErreurSms('identifiants-invalides')).toContain('variables du service')
    expect(messageErreurSms('aucune-route')).toContain('fournisseur SMPP')
    expect(messageErreurSms('credit-insuffisant')).toContain('crédit')
    expect(messageErreurSms('delai-depasse')).toContain('peut-être parti')
  })

  it('ne rend jamais une phrase vide', () => {
    // Un écran qui annonce une erreur sans la dire laisse la personne devant
    // un bouton qui « ne marche pas ».
    expect(messageErreurSms(undefined).length).toBeGreaterThan(10)
    expect(messageErreurSms('code-inconnu').length).toBeGreaterThan(10)
    expect(messageErreurSms('code-inconnu', 'détail du serveur')).toBe('détail du serveur')
  })

  it('distingue les pannes réseau des refus d’autorisation', () => {
    const expiree = Object.assign(new Error('unauthorized'), { status: 401 })
    expect(messageErreurReseau(expiree, 'contexte')).toContain('session')

    const refus = Object.assign(new Error('forbidden'), { status: 403 })
    expect(messageErreurReseau(refus, 'contexte')).toContain('accès')

    const cadence = Object.assign(new Error('too many'), { status: 429 })
    expect(messageErreurReseau(cadence, 'contexte')).toContain('Trop d’envois')

    // Une panne réseau n’a ni message ni statut : le contexte doit rester.
    expect(messageErreurReseau(null, 'L’envoi n’a pas abouti.')).toContain('L’envoi n’a pas abouti.')
  })
})

describe('requête de liste', () => {
  /**
   * Les filtres vides sont omis plutôt qu’envoyés à blanc : le serveur refuse
   * un `statut` qu’il ne connaît pas, et une chaîne vide n’est pas un statut.
   */
  it('omet les filtres vides', () => {
    expect(requeteSms()).toBe('/v1/admin/sms/messages?limit=25&offset=0')
    expect(requeteSms({ statut: '', nature: '', recherche: '  ' })).toBe(
      '/v1/admin/sms/messages?limit=25&offset=0',
    )
  })

  it('transmet les filtres renseignés et élague la recherche', () => {
    const requete = requeteSms({
      statut: 'echoue',
      nature: 'manuel',
      recherche: '  colis  ',
      limite: 50,
      decalage: 50,
    })
    expect(requete).toContain('statut=echoue')
    expect(requete).toContain('nature=manuel')
    expect(requete).toContain('q=colis')
    expect(requete).toContain('limit=50')
    expect(requete).toContain('offset=50')
  })

  it('encode une recherche qui contient des caractères spéciaux', () => {
    // La recherche est de la saisie libre : elle doit traverser l’URL sans
    // la casser ni modifier les autres paramètres.
    const requete = requeteSms({ recherche: "' OR 1=1 --&limit=999" })
    expect(requete).toContain('limit=25')
    expect(requete).not.toContain('limit=999')
  })
})

describe('pagination', () => {
  it('décrit la page courante et l’état des boutons', () => {
    const premiere = etatPagination(120, 25, 0)
    expect(premiere).toMatchObject({ page: 1, pages: 5, precedentPossible: false, suivantPossible: true })
    expect(premiere.resume).toBe('1–25 sur 120 messages')

    const milieu = etatPagination(120, 25, 50)
    expect(milieu).toMatchObject({ page: 3, precedentPossible: true, suivantPossible: true })

    // La dernière page ne doit pas proposer de « suivant » : un bouton actif
    // qui ne mène nulle part ne se voit qu’à l’usage.
    const derniere = etatPagination(120, 25, 100)
    expect(derniere).toMatchObject({ page: 5, precedentPossible: true, suivantPossible: false })
    expect(derniere.resume).toBe('101–120 sur 120 messages')
  })

  it('tient le cas d’un registre vide', () => {
    const vide = etatPagination(0, 25, 0)
    expect(vide).toMatchObject({ page: 1, pages: 1, precedentPossible: false, suivantPossible: false })
    expect(vide.resume).toBe('Aucun message')
  })

  it('tient une dernière page incomplète et le singulier', () => {
    expect(etatPagination(26, 25, 25).resume).toBe('26–26 sur 26 messages')
    expect(etatPagination(1, 25, 0).resume).toBe('1–1 sur 1 message')
  })
})

describe('état de la passerelle', () => {
  const base: StatutPasserelle = {
    sonde: {
      joignable: true,
      authentifiee: true,
      soldeConnu: false,
      code: 'succes',
      message: '',
      dureeMs: 12,
      modeTest: false,
      configure: true,
    },
    modeTest: false,
    configure: true,
    paysParDefaut: '225',
    expediteur: 'ROSERA',
    maxSegments: 4,
    declencheurs: [],
    cadence: { parNumero: 3, parNumeroMinutes: 10, global: 60, globalMinutes: 60 },
    statutsConnus: ['en-attente', 'envoye', 'livre', 'echoue', 'simule'],
  }

  /**
   * Trois pannes très différentes se présentent autrement de la même façon —
   * « ça ne marche pas » — et se cherchent à trois endroits distincts.
   */
  it('distingue non configurée, injoignable, identifiants refusés et mode test', () => {
    expect(resumeSonde({ ...base, configure: false }).titre).toBe('Passerelle non configurée')
    expect(
      resumeSonde({ ...base, sonde: { ...base.sonde, joignable: false } }).titre,
    ).toBe('Passerelle injoignable')
    expect(
      resumeSonde({
        ...base,
        sonde: { ...base.sonde, authentifiee: false, code: 'identifiants-invalides' },
      }).titre,
    ).toBe('Identifiants refusés')
    expect(resumeSonde({ ...base, modeTest: true }).titre).toBe('Mode test actif')
    expect(resumeSonde(base).titre).toBe('Passerelle connectée')
  })

  /**
   * Contre un vrai Jasmin, l'authentification n'est presque jamais vérifiable :
   * aucun de ses points de contrôle n'accepte POST en dehors de /send, et on
   * refuse de l'interroger en GET parce qu'il écrirait le mot de passe en clair
   * dans son journal d'accès. Un bandeau rouge permanent sur une passerelle qui
   * fonctionne apprendrait vite à l'ignorer, et le vrai refus passerait avec.
   */
  it('ne crie pas au refus quand l’authentification est seulement invérifiable', () => {
    const invérifiable = resumeSonde({
      ...base,
      sonde: { ...base.sonde, authentifiee: false, code: 'succes' },
    })
    expect(invérifiable.titre).toBe('Passerelle connectée')
    expect(invérifiable.ton).toBe('ok')
    expect(invérifiable.detail).toContain('premier message')
  })

  it('n’annonce jamais « connectée » sans un état lu', () => {
    const inconnu = resumeSonde(null)
    expect(inconnu.ton).not.toBe('ok')
    expect(inconnu.detail.length).toBeGreaterThan(10)
  })

  it('annonce le solde quand la passerelle le donne', () => {
    const avecSolde = resumeSonde({
      ...base,
      sonde: { ...base.sonde, soldeConnu: true, solde: 42.5 },
    })
    expect(avecSolde.detail).toContain('42.5')
  })
})

describe('affichage', () => {
  it('abrège un message long sans couper au milieu d’un mot', () => {
    expect(apercu('Votre colis arrive demain')).toBe('Votre colis arrive demain')
    const long = apercu('Votre commande est prete au retrait dans notre boutique de Cocody depuis ce matin', 40)
    expect(long.endsWith('…')).toBe(true)
    expect(long.length).toBeLessThanOrEqual(41)
    expect(long).not.toContain('  ')
  })

  it('normalise les espaces et les retours à la ligne', () => {
    expect(apercu('Bonjour\n\n  Awa')).toBe('Bonjour Awa')
  })

  /**
   * Le serveur range en UTC sans fuseau. Sans le « Z » explicite, l’heure
   * affichée se décale d’un navigateur à l’autre.
   */
  it('lit une date stockée en UTC sans fuseau', () => {
    expect(quand('2026-12-21 09:30:00')).not.toBe('—')
    expect(quand('2026-12-21T09:30:00Z')).not.toBe('—')
    expect(quand('2026-12-21 09:30:00')).toBe(quand('2026-12-21T09:30:00Z'))
  })

  it('ne rend jamais « Invalid Date »', () => {
    expect(quand('')).toBe('—')
    expect(quand(undefined)).toBe('—')
    expect(quand('pas-une-date')).toBe('—')
  })
})

describe('états et filtres', () => {
  /**
   * Chaque pastille porte son mot, jamais sa seule couleur : « Livré » et
   * « Échoué » ne doivent pas se distinguer par un vert et un rouge.
   */
  it('donne à chaque statut un libellé et une explication', () => {
    for (const [statut, etat] of Object.entries(ETATS_SMS)) {
      expect(etat.libelle, statut).toBeTruthy()
      expect(etat.aide.length, statut).toBeGreaterThan(10)
    }
  })

  it('n’offre que des filtres que le serveur accepte', () => {
    const connus = new Set(['', ...Object.keys(ETATS_SMS)])
    for (const filtre of FILTRES_SMS) {
      expect(connus.has(filtre.cle), filtre.cle).toBe(true)
    }
  })

  it('sépare « envoyé » de « livré »', () => {
    // Les confondre donnerait une fausse assurance : « envoyé » veut dire que
    // la passerelle a accepté, « livré » que le téléphone a reçu.
    expect(ETATS_SMS.envoye.aide).toContain('n’est pas confirmée')
    expect(ETATS_SMS.livre.aide).toContain('accusé réception')
  })
})
