import { HeroCarousel } from '../../components/marketing/hero-carousel';
import { DivisionCards, DifferenceStrip, DifferenceSection, InspirationGallery, ProcessSection, Invitation } from '../../components/marketing/sections';
export default function HomePage() { return <><HeroCarousel /><DivisionCards /><DifferenceStrip /><DifferenceSection /><InspirationGallery /><ProcessSection /><Invitation /></>; }

export const dynamic = "force-static";
