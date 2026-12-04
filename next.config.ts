import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      { source: "/manager/call2-duration", destination: "/manager/quitter-clock", permanent: true },
      { source: "/manager/training-clips", destination: "/manager/trainingtube", permanent: true },
    ];
  },
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
