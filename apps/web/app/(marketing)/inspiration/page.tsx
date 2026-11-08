import { InspirationGallery, Invitation } from '../../../components/marketing/sections';
export const metadata = { title: 'Inspiration & Possibilities' };
export default function InspirationPage() { return <div className="marketing-inner-page"><InspirationGallery full /><Invitation /></div>; }

export const dynamic = "force-static";
