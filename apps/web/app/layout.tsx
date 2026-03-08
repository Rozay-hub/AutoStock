import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'AutoStock — Inventory & Sales for Auto Parts Businesses',
  description:
    'The offline-first inventory and sales management system built for Nigerian auto parts businesses. Works without internet. Syncs across desktop and mobile.',
  keywords: ['auto parts', 'inventory management', 'Nigeria', 'offline', 'sales tracking', 'stock management'],
  openGraph: {
    title: 'AutoStock',
    description: 'Offline-first inventory & sales for auto parts businesses',
    type: 'website',
  },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
