/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  reactStrictMode: true,
  experimental: {
    typedRoutes: false,
  },
  // Workspace packages publish to dist/. We do NOT use transpilePackages
  // because Next would then resolve to src/*.ts which references *.js
  // siblings that don't exist outside dist/.
  poweredByHeader: false,
};

export default nextConfig;
