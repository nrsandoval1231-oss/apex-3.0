import { divisions } from '../../../components/marketing/data';
import { DivisionExperience } from '../../../components/marketing/sections';
export const metadata = { title: 'Designer Pools', description: divisions[0].description };
export default function DivisionPage() { return <DivisionExperience division={divisions[0]} />; }

export const dynamic = "force-static";
