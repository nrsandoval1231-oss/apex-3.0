import "./HomeStory.css";

/** A quiet text pause that carries the approved emotional story without a second hero image. */
export function MemoryStory() {
  return (
    <section className="memory-story" aria-labelledby="memory-story-heading">
      <div className="memory-story__inner">
        <h2 id="memory-story-heading">Someday, they’ll call these the good old days.</h2>
        <div className="memory-story__copy">
          <p>The first cannonball. The summer birthdays. The evenings nobody wanted to end.</p>
          <p>The best moments aren’t planned. They’re lived.</p>
          <p>And they start right here.</p>
        </div>
      </div>
    </section>
  );
}

const materialStudies = [
  {
    src: "/media/detail-water.jpg",
    alt: "Light moving across the pool water",
    label: "Water",
  },
  {
    src: "/media/detail-stone.jpg",
    alt: "Natural stone selected for its color and texture",
    label: "Stone",
  },
  {
    src: "/media/detail-tile.jpg",
    alt: "Close study of pool tile and its precise finish",
    label: "Finish",
  },
];

/** A restrained, static material study between the memory story and engineering details. */
export function CraftsmanshipStory() {
  return (
    <section className="craft-story" aria-labelledby="craft-story-heading">
      <div className="craft-story__heading">
        <span className="craft-story__eyebrow">Materials, chosen with care</span>
        <h2 id="craft-story-heading">Beautifully designed. Built for a lifetime.</h2>
      </div>
      <div className="craft-story__studies" aria-label="Material details">
        {materialStudies.map((study, index) => (
          <figure className={`craft-story__study craft-story__study--${index + 1}`} key={study.label}>
            <img src={study.src} alt={study.alt} loading="lazy" decoding="async" />
            <figcaption><span>0{index + 1}</span>{study.label}</figcaption>
          </figure>
        ))}
      </div>
      <p className="craft-story__disclosure">Concept imagery · Separate material studies.</p>
    </section>
  );
}
