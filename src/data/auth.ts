/**
 * Visuels du volet gauche de la page de connexion.
 *
 * - Liste vide  → le dégradé seul, comme aujourd’hui.
 * - Une image   → elle occupe le volet.
 * - Plusieurs   → elles se succèdent en fondu.
 *
 * Dépose tes fichiers dans `public/imgs/` et mets leur chemin ici
 * (ex. '/imgs/auth/portrait.jpg'). Le texte passe automatiquement en blanc
 * sur un voile sombre dès qu’une image est présente : sans cela il serait
 * illisible sur une photo.
 */
export const AUTH_VISUALS: string[] = [
    'https://jagabeauty-world.myshopify.com/cdn/shop/files/African-Black-Soap-Rosehip-Oil-Jagabeauty.jpg?v=1674614086&width=1500',
    'https://rituals.scene7.com/is/image/rituals/rituals-2026-ht26001-g-models-key:Super-widescreen?fmt=webp-alpha&hei=960&resMode=sharp2&wid=2048',
    'https://ams-beauty.com/cdn/shop/files/TROUSSES_6_Large_b29b835b-82e3-424c-92e2-9e09dcc31bb9.jpg?v=1791216064&width=3000',
    'https://beauty-content.douglas.de/6ad86da567f5eecced916dfd/KiAsX8-Banniere_Nocib__1344x1075.jpg?imdensity=1&imwidth=372',
    'https://i.pinimg.com/1200x/06/43/18/064318e7b5eed0f16ae3dd50b46a0692.jpg',
    'https://assets.beiersdorf.com/-/media/images/b/d/a/0/0e59ab8cec004a7b80938f1c6f35aa27-print.jpg?db=web&ctx=fr&rx=317&ry=705&rw=1656&rh=2484&mw=384&hash=57338675cc646c944eabbcd4c148fe6e',
    'https://i.pinimg.com/1200x/11/09/3a/11093a4f57bd524806a2f205c5b78c18.jpg',
    'https://i.pinimg.com/736x/8b/66/38/8b66386d1185b88ee9e73ca9163b4b79.jpg'
]

/** Cadrage de l’image dans le volet, en valeur CSS `object-position`. */
export const AUTH_VISUAL_POSITION = 'center'

/** Secondes entre deux visuels, quand il y en a plusieurs. */
export const AUTH_VISUAL_INTERVAL = 3
