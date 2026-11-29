/** Extra dev hostnames, comma separated, e.g. DEV_ALLOWED_ORIGINS="a.dev,b.dev". */
const extraDevOrigins = (process.env.DEV_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Dev-only: preview/tunnel hostnames rotate per workspace, so match the two
  // sandbox domains instead of pinning one ephemeral hostname.
  allowedDevOrigins: ["*.freebuff.site", "*.agent37.app", ...extraDevOrigins],
  experimental: {
    serverActions: { bodySizeLimit: "1mb" },
  },
};

export default nextConfig;
