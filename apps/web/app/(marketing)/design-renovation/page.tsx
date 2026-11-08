import { divisions } from '../../../components/marketing/data';
import { DivisionExperience } from '../../../components/marketing/sections';
export const metadata = { title: 'Design & Renovation', description: divisions[2].description };
export default function DivisionPage() { return <DivisionExperience division={divisions[2]} />; }

export const dynamic = "force-static";
