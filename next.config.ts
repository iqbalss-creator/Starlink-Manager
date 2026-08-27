import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      allowedOrigins: ["allstar.my.id", "www.allstar.my.id", "localhost:3000"],
    },
  },
};

export default nextConfig;
