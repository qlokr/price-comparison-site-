import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Product images in the MVP are locally generated SVG data URIs, so no
  // remote image hosts are needed yet. When real store images are wired in,
  // add their CDN hostnames here.
  images: {
    remotePatterns: [],
  },
};

export default nextConfig;
