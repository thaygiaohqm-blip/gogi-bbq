/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['pg', '@electric-sql/pglite'],
  devIndicators: false,
};
export default nextConfig;
