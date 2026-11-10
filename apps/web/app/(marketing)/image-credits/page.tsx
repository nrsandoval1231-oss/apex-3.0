import images from '../../../assets/image-manifest.json';
export const metadata = { title: 'Photography Credits' };
export default function ImageCredits() { return <section className="marketing-section marketing-inner-page credits-page"><p className="m-kicker">SOURCES & LICENSING</p><h1>Photography credits</h1><p>The photography on this website is licensed stock inspiration. It does not depict completed APEX projects or imply endorsement by the photographers or property owners.</p><p>All stock images are used under the <a href="https://www.pexels.com/license/">Pexels License</a>, which permits commercial website use and modification without required attribution. We credit the creators below.</p><ul>{Object.entries(images).map(([key,image]) => <li key={key}><a href={image.source}>{image.photographer} · {key.replaceAll('-', ' ')}</a><span>Pexels License · verified {image.verifiedAt}</span></li>)}</ul></section>; }

export const dynamic = "force-static";
