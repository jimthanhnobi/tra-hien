import type { HeroBgId } from "./preview-runtime";

const DARK_OVERLAY =
  "linear-gradient(180deg, rgba(18,13,9,0.10) 0%, rgba(18,13,9,0) 26%, rgba(18,13,9,0.12) 58%, rgba(14,10,7,0.58) 100%)";
/** Nền sáng: thêm lớp tối từ góc trái dưới để chữ trắng vẫn đọc rõ. */
const LIGHT_OVERLAY =
  "linear-gradient(90deg, rgba(40,26,16,0.46) 0%, rgba(40,26,16,0.16) 46%, rgba(40,26,16,0) 70%), linear-gradient(180deg, rgba(40,26,16,0) 40%, rgba(28,18,11,0.58) 100%)";

/** Ảnh bìa dựng từ ảnh ấm tử sa thật của shop (1600x870, ấm lệch phải, chừa chỗ cho chữ bên trái). */
export const TEAPOT_HERO_PRESETS = [
  {
    id: "hero-am-rot-tra-den",
    label: "9. Rót trà đèn trầm",
    shortLabel: "Rót trà đèn trầm",
    desc: "Rót nước bên ánh đèn vàng, bàn gỗ tối",
    src: "/images/hero-am-rot-tra-den.jpg",
    objectPosition: "100% 50%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["zisha-deep", "shan-forest", "smoked-oak"]
  },
  {
    id: "hero-am-rot-tra-toi",
    label: "10. Rót trà kỷ gỗ",
    shortLabel: "Rót trà kỷ gỗ",
    desc: "Rót trà trên kỷ gỗ, nền xám đen",
    src: "/images/hero-am-rot-tra-toi.jpg",
    objectPosition: "92% 50%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["ash-charcoal", "shan-forest"]
  },
  {
    id: "hero-am-rot-tra-nau",
    label: "11. Rót trà nâu trầm",
    shortLabel: "Rót trà nâu trầm",
    desc: "Ấm đỏ rót trà, nền gỗ nâu sẫm",
    src: "/images/hero-am-rot-tra-nau.jpg",
    objectPosition: "100% 50%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["zisha-deep", "smoked-oak"]
  },
  {
    id: "hero-am-rot-tra-kem",
    label: "12. Rót trà nắng kem",
    shortLabel: "Rót trà nắng kem",
    desc: "Trà hổ phách trên nền kem sáng",
    src: "/images/hero-am-rot-tra-kem.jpg",
    objectPosition: "100% 50%",
    overlayCss: LIGHT_OVERLAY,
    pairedThemes: ["paper-warm", "clay-sand"]
  },
  {
    id: "hero-am-rot-tra-reu",
    label: "13. Rót trà vàng rêu",
    shortLabel: "Rót trà vàng rêu",
    desc: "Ấm đoàn nê rót trà, nền vàng rêu",
    src: "/images/hero-am-rot-tra-reu.jpg",
    objectPosition: "100% 40%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["shan-forest", "smoked-oak"]
  },
  {
    id: "hero-am-tia-nang",
    label: "14. Ấm lục trong tia sáng",
    shortLabel: "Ấm lục trong tia sáng",
    desc: "Ấm lục nê trên tay, tia sáng nền đen",
    src: "/images/hero-am-tia-nang.jpg",
    objectPosition: "78% 50%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["shan-forest", "ash-charcoal"]
  },
  {
    id: "hero-am-tren-da",
    label: "15. Ấm nâu trên đá",
    shortLabel: "Ấm nâu trên đá",
    desc: "Ấm nâu mộc trên phiến đá, nền vàng rêu",
    src: "/images/hero-am-tren-da-v2.jpg",
    objectPosition: "90% 60%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["shan-forest", "smoked-oak", "clay-sand"]
  },
  {
    id: "hero-am-qua-bi",
    label: "16. Ấm quả bí trên đá",
    shortLabel: "Ấm quả bí trên đá",
    desc: "Ấm chu nê dáng quả bí trên đá thô",
    src: "/images/hero-am-qua-bi.jpg",
    objectPosition: "64% 15%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["shan-forest", "smoked-oak"]
  },
  {
    id: "hero-am-dau-rong",
    label: "17. Ấm quai đầu rồng",
    shortLabel: "Ấm quai đầu rồng",
    desc: "Ấm khắc quai đầu rồng trên phiến đá",
    src: "/images/hero-am-dau-rong-v2.jpg",
    objectPosition: "90% 60%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["shan-forest", "zisha-deep"]
  },
  {
    id: "hero-am-mai-tim",
    label: "18. Ấm múi tử nê",
    shortLabel: "Ấm múi tử nê",
    desc: "Ấm tử nê chia múi trên bàn gỗ, nền tối",
    src: "/images/hero-am-mai-tim-v2.jpg",
    objectPosition: "90% 60%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["zisha-deep", "ash-charcoal"]
  },
  {
    id: "hero-am-dot-truc",
    label: "19. Ấm đốt trúc",
    shortLabel: "Ấm đốt trúc",
    desc: "Ấm quai trúc trên bàn gỗ, nền xám ấm",
    src: "/images/hero-am-dot-truc-v2.jpg",
    objectPosition: "90% 60%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["ash-charcoal", "smoked-oak"]
  },
  {
    id: "hero-am-son-thuy",
    label: "20. Ấm khắc sơn thủy",
    shortLabel: "Ấm khắc sơn thủy",
    desc: "Ấm vàng khắc núi non trên khay tre",
    src: "/images/hero-am-son-thuy.jpg",
    objectPosition: "50% 45%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["ash-charcoal", "zisha-deep"]
  },
  {
    id: "hero-am-nen-xanh",
    label: "21. Ấm hán ngõa nền xanh",
    shortLabel: "Ấm hán ngõa nền xanh",
    desc: "Ấm đất đỏ mộc, nền xanh trà đậm",
    src: "/images/hero-am-nen-xanh-v2.jpg",
    objectPosition: "90% 60%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["shan-forest"]
  },
  {
    id: "hero-am-ban-go-sang",
    label: "22. Ấm đào tiên bàn gỗ",
    shortLabel: "Ấm đào tiên bàn gỗ",
    desc: "Ấm vẽ đào tiên trên bàn gỗ, nền sáng",
    src: "/images/hero-am-ban-go-sang-v2.jpg",
    objectPosition: "90% 60%",
    overlayCss: LIGHT_OVERLAY,
    pairedThemes: ["paper-warm", "clay-sand"]
  }
] as const satisfies ReadonlyArray<{ id: HeroBgId } & Record<string, unknown>>;

/** Ảnh trang trí từ Pexels (giấy phép Pexels, không bắt buộc ghi nguồn): pexels.com/photo/<mã trong chú thích>. */
export const STOCK_TEA_HERO_PRESETS = [
  {
    id: "hero-tra-khay-go-den", // Pexels 14790144
    label: "23. Ấm chén khay gỗ",
    shortLabel: "Ấm chén khay gỗ",
    desc: "Ấm nâu đen và chén trên khay gỗ, nền đen",
    src: "/images/hero-tra-khay-go-den.jpg",
    objectPosition: "60% 100%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["zisha-deep", "shan-forest", "ash-charcoal"]
  },
  {
    id: "hero-tra-chen-va-am", // Pexels 14799384
    label: "24. Ấm và chén tối giản",
    shortLabel: "Ấm và chén tối giản",
    desc: "Ấm tử sa và chén trên bàn gỗ, nền đen",
    src: "/images/hero-tra-chen-va-am.jpg",
    objectPosition: "100% 100%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["ash-charcoal", "zisha-deep"]
  },
  {
    id: "hero-tra-tay-rot", // Pexels 41042516
    label: "25. Tay rót trà",
    shortLabel: "Tay rót trà",
    desc: "Tay nâng ấm rót trà, nền xám đen",
    src: "/images/hero-tra-tay-rot.jpg",
    objectPosition: "85% 60%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["ash-charcoal", "shan-forest"]
  },
  {
    id: "hero-tra-do-cam", // Pexels 40285846
    label: "26. Ấm đỏ cam cận cảnh",
    shortLabel: "Ấm đỏ cam cận cảnh",
    desc: "Ấm đất đỏ cam trên khăn vải, nền xanh đen",
    src: "/images/hero-tra-do-cam.jpg",
    objectPosition: "60% 20%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["zisha-deep", "clay-sand"]
  },
  {
    id: "hero-tra-do-cam-chen", // Pexels 40285847
    label: "27. Ấm đỏ cam và chén",
    shortLabel: "Ấm đỏ cam và chén",
    desc: "Ấm đất đỏ cam cùng hai chén đất",
    src: "/images/hero-tra-do-cam-chen.jpg",
    objectPosition: "60% 10%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["zisha-deep", "clay-sand"]
  },
  {
    id: "hero-tra-nui-xanh", // Pexels 38385745
    label: "28. Ấm bên núi xanh",
    shortLabel: "Ấm bên núi xanh",
    desc: "Ấm đen và chén trà trước dãy núi xanh",
    src: "/images/hero-tra-nui-xanh.jpg",
    objectPosition: "80% 100%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["shan-forest"]
  },
  {
    id: "hero-tra-do-ban-go", // Pexels 12755354
    label: "29. Ấm đỏ bàn gỗ sáng",
    shortLabel: "Ấm đỏ bàn gỗ sáng",
    desc: "Ấm đất đỏ trên mặt gỗ sáng",
    src: "/images/hero-tra-do-ban-go.jpg",
    objectPosition: "100% 40%",
    overlayCss: LIGHT_OVERLAY,
    pairedThemes: ["paper-warm", "clay-sand"]
  },
  {
    id: "hero-tra-khac-chu", // Pexels 19553534
    label: "30. Ấm đỏ khắc chữ",
    shortLabel: "Ấm đỏ khắc chữ",
    desc: "Ấm đỏ khắc chữ và chén trà trên gỗ sẫm",
    src: "/images/hero-tra-khac-chu.jpg",
    objectPosition: "75% 0%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["smoked-oak", "zisha-deep"]
  },
  {
    id: "hero-tra-khay-tre", // Pexels 7018211
    label: "31. Bộ ấm khay tre",
    shortLabel: "Bộ ấm khay tre",
    desc: "Bộ ấm chén nâu trên khay tre sẫm",
    src: "/images/hero-tra-khay-tre.jpg",
    objectPosition: "40% 60%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["zisha-deep", "smoked-oak"]
  },
  {
    id: "hero-tra-hoa-sen", // Pexels 7018210
    label: "32. Ấm trà và hoa sen",
    shortLabel: "Ấm trà và hoa sen",
    desc: "Khay tre, ấm nâu và hoa sen nhìn từ trên",
    src: "/images/hero-tra-hoa-sen.jpg",
    objectPosition: "100% 70%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["zisha-deep", "shan-forest"]
  },
  {
    id: "hero-tra-tay-cam-ngang", // Pexels 5891539
    label: "33. Ấm tay cầm ngang",
    shortLabel: "Ấm tay cầm ngang",
    desc: "Ấm tay cầm ngang trên đĩa gốm, khăn xanh đen",
    src: "/images/hero-tra-tay-cam-ngang.jpg",
    objectPosition: "65% 50%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["ash-charcoal", "smoked-oak"]
  },
  // Ba ảnh dưới do Owner gửi ngày 24/12/2026.
  {
    id: "hero-tra-bay-chen",
    label: "34. Bày chén bàn trà",
    shortLabel: "Bày chén bàn trà",
    desc: "Tay đặt chén gốm lên đĩa gỗ, bàn trà gỗ mộc",
    src: "/images/hero-tra-bay-chen.jpg",
    objectPosition: "70% 60%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["zisha-deep", "smoked-oak"]
  },
  {
    id: "hero-tra-am-gang-rot-nuoc",
    label: "35. Ấm gang rót nước",
    shortLabel: "Ấm gang rót nước",
    desc: "Ấm gang đen hoa văn rót nước, nền gỗ nâu cam",
    src: "/images/hero-tra-am-gang-rot-nuoc.jpg",
    objectPosition: "80% 60%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["smoked-oak", "zisha-deep", "clay-sand"]
  },
  {
    id: "hero-tra-am-do-khoi-tra",
    label: "36. Ấm gang đỏ khói trà",
    shortLabel: "Ấm gang đỏ khói trà",
    desc: "Ấm gang đỏ và hai chén trà bốc khói, nền đen",
    src: "/images/hero-tra-am-do-khoi-tra.jpg",
    objectPosition: "62% 100%",
    overlayCss: DARK_OVERLAY,
    pairedThemes: ["ash-charcoal", "zisha-deep"]
  }
] as const satisfies ReadonlyArray<{ id: HeroBgId } & Record<string, unknown>>;
