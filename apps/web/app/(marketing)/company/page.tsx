import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { StockImage } from '../../../components/marketing/stock-image';
import { DifferenceSection, DivisionCards, Invitation } from '../../../components/marketing/sections';
export const metadata = { title: 'One Company. Three Specialties.' };
export default function CompanyPage() { return <><section className="marketing-hero company-hero"><StockImage image="architecture" className="division-hero-image" priority portrait /><div className="hero-shade" /><div className="hero-content"><p className="m-eyebrow"><span />THE COMPANY BEHIND YOUR VISION</p><h1>One company.<br />A complete perspective.</h1><p className="hero-description">Pools, surfaces, and the spaces in between. APEX connects three specialties to help you see the possibilities for your property.</p><Link href="/contact" className="m-button m-button-primary">Start a Conversation<ArrowRight size={20} /></Link></div><span className="hero-stock-label">Architectural inspiration · Stock photography</span></section><DifferenceSection /><DivisionCards /><Invitation /></>; }

export const dynamic = "force-static";
