/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: "standalone", // lean, self-contained server for Docker

  // unpdf/citation.js ship their own builds; keep them external so Next doesn't bundle them.
  experimental: {
    serverComponentsExternalPackages: ["unpdf", "@citation-js/core", "@citation-js/plugin-csl"],
    outputFileTracingIncludes: { "/api/**": ["./assets/**"] }, // ship CSL styles + fixtures
  },
};

export default nextConfig;
