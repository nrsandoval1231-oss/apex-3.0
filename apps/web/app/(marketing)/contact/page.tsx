import { InquiryForm } from '../../../components/marketing/inquiry-form';
import { StockImage } from '../../../components/marketing/stock-image';
export const metadata = { title: 'Start a Project' };
export default async function ContactPage({ searchParams }: { searchParams: Promise<{ division?: string }> }) { const { division } = await searchParams; return <section className="marketing-section contact-page"><div><p className="m-kicker">YOUR VISION STARTS HERE</p><h1>Let’s make room<br />for possibility.</h1><p>Tell us what you have in mind. Whether it’s a pool, a better surface, or a whole new way to live in your home, the first step is a conversation.</p><StockImage image="golden-pool" sizes="(max-width: 760px) 100vw, 40vw" /></div><InquiryForm initialDivision={division} /></section>; }
