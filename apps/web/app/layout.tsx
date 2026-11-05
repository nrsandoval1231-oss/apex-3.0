import type { ReactNode } from 'react';

export const metadata = { title: 'APEX 3.0', description: 'Apex Designer Pools operating system' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
