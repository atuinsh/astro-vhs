/** Plays videos while they're in view as GIFs. Pauses videos when out of view. */
export class Autoplay {
  readonly #videos: readonly HTMLVideoElement[]
  readonly #inView = new Set<Element>()
  readonly #reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

  private constructor(videos: Iterable<HTMLVideoElement>) {
    this.#videos = [...videos]

    const observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) {
          this.#inView.add(target)
        } else {
          this.#inView.delete(target)
        }
      }

      const changed = new Set(entries.map(({ target }) => target))
      this.#sync(this.#videos.filter((video) => changed.has(video)))
    })

    for (const video of this.#videos) {
      observer.observe(video)
    }

    this.#reducedMotion.addEventListener('change', () => {
      this.#sync(this.#videos)
    })
  }

  /** Start the autoplay system */
  static start(videos: Iterable<HTMLVideoElement>): Autoplay {
    return new Autoplay(videos)
  }

  #sync(videos: Iterable<HTMLVideoElement>): void {
    for (const video of videos) {
      video.controls = this.#reducedMotion.matches

      if (this.#reducedMotion.matches || !this.#inView.has(video)) {
        video.pause()
        continue
      }

      video.play().catch(() => {
        video.controls = true
      })
    }
  }
}
