import { divisions } from '../../../components/marketing/data';
import { DivisionExperience } from '../../../components/marketing/sections';
export const metadata = { title: 'Concrete Coating', description: divisions[1].description };
export default function DivisionPage() { return <DivisionExperience division={divisions[1]} />; }

export const dynamic = "force-static";
