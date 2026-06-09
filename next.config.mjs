/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // unpdf ships a serverless pdf.js build; keep it external so Next doesn't try to bundle it.
  experimental: {
    serverComponentsExternalPackages: ["unpdf", "@citation-js/core", "@citation-js/plugin-csl"],
  },
};

export default nextConfig;
