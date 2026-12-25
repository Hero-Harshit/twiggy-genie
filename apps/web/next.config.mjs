/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@twiggy/db', '@twiggy/core', '@twiggy/mcp'],
  serverExternalPackages: ['pg'],
  webpack: (config) => {
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias ?? {}),
      '.js': ['.ts', '.tsx', '.js', '.jsx'],
      '.mjs': ['.mts', '.mjs'],
    };
    return config;
  },
};

export default nextConfig;
