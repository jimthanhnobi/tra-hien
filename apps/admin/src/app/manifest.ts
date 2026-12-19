import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Trà Hiên Admin",
    short_name: "Trà Hiên Admin",
    lang: "vi",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f6f3ed",
    theme_color: "#f6f3ed",
    icons: [{ src: "/icon.png", sizes: "192x192", type: "image/png" }]
  };
}
