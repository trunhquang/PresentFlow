import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = { title: 'PresentFlow', description: 'Không gian trình chiếu tương tác' };
export default function RootLayout({children}: {children: ReactNode}) {
  return <html lang="vi"><body>{children}</body></html>;
}
