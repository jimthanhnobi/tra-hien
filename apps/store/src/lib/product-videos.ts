export interface ProductReviewVideo {
  id: string;
  videoSrc: string;
  posterSrc: string;
  title: string;
  channelName: string;
  durationLabel: string;
  summary: string;
}

const REVIEW_VIDEOS = {
  tayThiChuNe: {
    id: "teapot-gongfu-pour",
    videoSrc: "/videos/teapot-gongfu-pour.mp4",
    posterSrc: "/videos/teapot-gongfu-pour.jpg",
    title: "Cận cảnh dòng rót Công Phu & tỷ lệ dáng ấm Chu Nê",
    channelName: "Trà Tâm Giao Studio",
    durationLabel: "0:07",
    summary:
      "Ghi hình thực tế dòng rót dứt khoát, độ kín nắp và tỷ lệ bầu tròn cổ điển giúp giữ nhiệt, nâng hương trà thanh thoát trên bàn trà Công Phu."
  },
  thachBieuTuNe: {
    id: "tea-set-ceremony",
    videoSrc: "/videos/tea-set-ceremony.mp4",
    posterSrc: "/videos/tea-set-ceremony.jpg",
    title: "Thưởng trà cùng ấm Tử Nê nguyên khoáng tại trà thất",
    channelName: "Trà Tâm Giao Studio",
    durationLabel: "0:07",
    summary:
      "Góc nhìn cận cảnh chất đất Tử Nê trầm ấm, kết cấu vững chãi và thao tác pha rót cân bằng trong không gian thưởng trà tĩnh tại."
  },
  chenKhaiTraCu: {
    id: "teapot-cup-pour",
    videoSrc: "/videos/teapot-cup-pour.mp4",
    posterSrc: "/videos/teapot-cup-pour.jpg",
    title: "Rót trà thực tế — khoe sắc nước trong vắt trên trà cụ",
    channelName: "Trà Tâm Giao Studio",
    durationLabel: "0:07",
    summary:
      "Trải nghiệm trực quan thao tác châm trà, tráng trà cụ và giữ trọn hương sắc tinh khiết của Bạch Trà, Ô Long và Hồng Trà."
  },
  zishaArtisanFallback: {
    id: "teapot-filling",
    videoSrc: "/videos/teapot-filling.mp4",
    posterSrc: "/videos/teapot-filling.jpg",
    title: "Tráng ấm & thử dòng nước trà cụ thủ công tuyển chọn",
    channelName: "Trà Tâm Giao Studio",
    durationLabel: "0:07",
    summary:
      "Khám phá độ hoàn thiện thủ công, bề mặt khoáng liệu mịn ấm và dòng nước tròn đều của trà cụ tuyển chọn tại Trà Tâm Giao."
  }
} as const satisfies Record<string, ProductReviewVideo>;

export function getProductReviewVideo(product: {
  slug: string;
  type?: { slug?: string | null; name?: string | null } | null;
  material?: { slug?: string | null; name?: string | null } | null;
}): ProductReviewVideo {
  const slug = (product.slug ?? "").toLowerCase();
  const typeSlug = (product.type?.slug ?? "").toLowerCase();
  const typeName = (product.type?.name ?? "").toLowerCase();
  const materialSlug = (product.material?.slug ?? "").toLowerCase();
  const materialName = (product.material?.name ?? "").toLowerCase();

  if (
    slug.includes("tay-thi") ||
    slug.includes("chu-ne") ||
    slug.includes("dai-hong-bao")
  ) {
    return REVIEW_VIDEOS.tayThiChuNe;
  }

  if (
    slug.includes("thach-bieu") ||
    slug.includes("hua-gioi") ||
    slug.includes("co-dien-tu-ne")
  ) {
    return REVIEW_VIDEOS.thachBieuTuNe;
  }

  if (
    typeSlug === "ch" ||
    typeSlug === "tra" ||
    typeSlug === "qt" ||
    typeName.includes("chén") ||
    typeName.includes("trà") ||
    typeName.includes("quà") ||
    slug.includes("chen-khai") ||
    slug.includes("chen-tra") ||
    slug.includes("cap-chen") ||
    slug.includes("bo-tra") ||
    slug.includes("hu-dung-tra") ||
    slug.includes("hop-qua") ||
    slug.includes("bach-tra") ||
    slug.includes("hong-tra") ||
    slug.includes("tra-o-long") ||
    slug.includes("tra-pho-nhi") ||
    materialSlug.includes("su-men") ||
    materialSlug.includes("shan-tuyet")
  ) {
    return REVIEW_VIDEOS.chenKhaiTraCu;
  }

  if (materialSlug.includes("chu-ne") || materialName.includes("chu nê")) {
    return REVIEW_VIDEOS.tayThiChuNe;
  }

  if (materialSlug.includes("tu-ne") || materialName.includes("tử nê")) {
    return REVIEW_VIDEOS.thachBieuTuNe;
  }

  return REVIEW_VIDEOS.zishaArtisanFallback;
}
