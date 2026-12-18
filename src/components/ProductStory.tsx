import { useEffect, useRef, useState } from 'react'
import type { StoryBlock } from '../data/products'

/**
 * Récit illustré d’un produit : des blocs image + texte, en alternance.
 *
 * L’alternance n’est pas un ornement : elle évite la colonne unique où l’œil
 * décroche, et chaque bloc arrive au défilement pour que la lecture avance au
 * rythme du visiteur.
 */
function StoryRow({ block, index }: { block: StoryBlock; index: number }) {
  const [shown, setShown] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const node = ref.current
    if (!node) return
    // Mouvement réduit demandé : on affiche sans animer, jamais rien de caché.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(true)
      return
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        setShown(true)
        observer.disconnect()
      },
      { threshold: 0.2 },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  // Un bloc sur deux inverse l’ordre des colonnes.
  const reversed = index % 2 === 1

  return (
    <div
      ref={ref}
      className={`grid items-center gap-10 py-2 md:grid-cols-2 md:gap-16 ${
        shown ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0'
      } transition-[opacity,transform] duration-700 ease-out`}
    >
      <div className={`overflow-hidden  bg-[#f7f5f3] ${reversed ? 'md:order-2' : ''}`}>
        <img
          src={block.image}
          alt={block.alt}
          loading="lazy"
          decoding="async"
          className={`w-screen object-cover transition-transform duration-[1200ms] ease-out ${
            shown ? 'scale-100' : 'scale-105'
          }`}
        />
      </div>

      <div className={reversed ? 'md:order-1' : ''}>
        {block.title && (
          <h3 className=" kaushan text-[clamp(20px,2.2vw,28px)]">
            {block.title}
          </h3>
        )}
        <p className="mt-4 text-[15px]  text-[#2a2a2e]">{block.text}</p>
      </div>
    </div>
  )
}

export default function ProductStory({ blocks }: { blocks: StoryBlock[] }) {
  if (blocks.length === 0) return null

  return (
    <section className="">
      <div className="mx-auto max-w-[1100px] px-6 max-md:px-4">
        {blocks.map((block, index) => (
          <StoryRow key={block.image + index} block={block} index={index} />
        ))}
      </div>
    </section>
  )
}
