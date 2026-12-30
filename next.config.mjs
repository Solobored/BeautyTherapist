/** @type {import('next').NextConfig} */
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const supabaseHostname = supabaseUrl ? new URL(supabaseUrl).hostname : undefined

const nextConfig = {
  distDir: process.env.BT_NEXT_DIST_DIR || '.next',
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
        ],
      },
    ]
  },
  async redirects() {
    return [
      {
        source: '/productos',
        destination: '/shop',
        permanent: true,
      },
      {
        source: '/tienda',
        destination: '/shop',
        permanent: true,
      },
      {
        source: '/products',
        destination: '/shop',
        permanent: true,
      },
      {
        source: '/product/:path*',
        destination: '/shop/:path*',
        permanent: true,
      },
      {
        source: '/belleza',
        destination: '/shop',
        permanent: true,
      },
      {
        source: '/productos-de-belleza',
        destination: '/shop',
        permanent: true,
      },
      {
        source: '/productos-profesionales-belleza',
        destination: '/shop',
        permanent: true,
      },
      {
        source: '/analisis-de-piel',
        destination: '/',
        permanent: true,
      },
    ]
  },
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'res.cloudinary.com' },
      { protocol: 'https', hostname: 'images.unsplash.com' },
      ...(supabaseHostname ? [{ protocol: 'https', hostname: supabaseHostname }] : []),
    ],
  },
  turbopack: {},
}

export default nextConfig
