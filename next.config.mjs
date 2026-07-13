/** @type {import('next').NextConfig} */
const nextConfig = {
  // A stray lockfile above the repo can confuse workspace-root inference.
  outputFileTracingRoot: import.meta.dirname,
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
