import type { NextConfig } from "next";

// Single Next config (the old next.config.js duplicated this and set typescript.ignoreBuildErrors,
// which let type errors ship; type errors now fail the build).
const nextConfig: NextConfig = {
  reactStrictMode: false,

  // Lets an isolated regression build/server run beside `next dev` without sharing (and clobbering) .next
  distDir: process.env.NEXT_DIST_DIR || '.next',

  experimental: {
    optimizePackageImports: ['lucide-react', 'recharts', '@hello-pangea/dnd'],
  },

  compiler: {
    // Strip console.log in production builds only
    removeConsole: process.env.NODE_ENV === 'production' ? { exclude: ['error', 'warn'] } : false,
  },

  poweredByHeader: false,
  // No other site may show IGT OS inside a frame, and links to other sites do not carry the address of the page.
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
      { key: 'X-Frame-Options', value: 'DENY' }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      ...(process.env.NODE_ENV === 'production' ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }] : []),
    ] }];
  },

  // Old per-role dashboards, replaced by the one Command Centre and the one My Day (the pages stay in the repository, unlinked).
  async redirects() {
    return [
      ...['ai-developer', 'designer', 'developer', 'marketer', 'sales', 'team', 'video-editor'].map(p => ({ source: `/dashboard/${p}`, destination: '/dashboard', permanent: false })),
      ...['designer', 'developer', 'editor', 'team'].map(p => ({ source: `/${p}-dashboard`, destination: '/my-workspace', permanent: false })),
    ];
  },

  turbopack: {},

  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve.fallback = { ...config.resolve.fallback, fs: false, net: false, tls: false };
    }
    config.performance = { hints: false };
    return config;
  },
};

export default nextConfig;
