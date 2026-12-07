import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: [
    "pdf-parse",
    "pdfjs-dist",
    "yauzl-promise",
    "@node-rs/crc32",
    "csv-parse",
    "officeparser",
    "heic-convert",
  ],
};

export default nextConfig;
