import Image from "next/image";
import Link from "next/link";
import type { MouseEventHandler } from "react";
import type { CatMenuStyleId } from "@/lib/preview-runtime";
import type { StoreCategoryNode } from "@/lib/server-api";

/** Từ số này trở xuống menu giữ một cột, mục con bung sang phải; nhiều hơn thì chia hai cột. */
const SINGLE_COLUMN_MAX = 10;

export function usesCategoryColumns(categories: ReadonlyArray<StoreCategoryNode>): boolean {
  return categories.length > SINGLE_COLUMN_MAX;
}

/** Bề ngang của khung menu. */
export function categoryMenuWidthClass(categories: ReadonlyArray<StoreCategoryNode>): string {
  return usesCategoryColumns(categories) ? "w-[620px]" : "w-[280px]";
}

/** Vùng cuộn: trừ phần đầu trang (120px), viền menu và nút "Xem tất cả sản phẩm". */
export function categoryMenuScrollClass(categories: ReadonlyArray<StoreCategoryNode>): string | undefined {
  return usesCategoryColumns(categories)
    ? "max-h-[calc(100dvh-220px)] overflow-y-auto overscroll-contain [scrollbar-width:thin]"
    : undefined;
}

const ICON_PATHS = {
  teapot: "M7 10h10c1 5-1.5 8-5 8s-6-3-5-8zM17 12.5 20.5 9M7 11c-4-.5-4 5 .8 4.5M8 10c1-2 2-3 4-3s3 1 4 3M12 7V5.3M9 20h6",
  cup: "M5 9h12v3a6 6 0 0 1-12 0zM17 10h1.5a2 2 0 0 1 0 4.5H16.3M7 20.5h8",
  pitcher: "M8 5h8l-1 14H9zM8 5 5.5 6.5 8.3 9M16 8h2a2 2 0 0 1 0 6h-2.4",
  jar: "M9 4h6v3H9zM8 7h8c3 3.5 3 9 0 13H8c-3-4-3-9.5 0-13z",
  vase: "M10 3h4M10.5 3c0 5-4.5 6-4.5 11 0 4 2 7 4 7h4c2 0 4-3 4-7 0-5-4.5-6-4.5-11",
  plate: "M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16zM12 7.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9z",
  tray: "M3 9h18l-2 8H5zM7 12h10M8 14.5h8",
  censer: "M12 3c2 2-2 3 0 5s-1.5 2.5 0 4M6 14h12c0 3-2 5-6 5s-6-2-6-5zM8.5 21h7",
  cone: "M12 9l4 10H8zM12 3c1.5 1.3-1.5 2.3 0 4M5 21h14",
  box: "M4 10h16v10H4zM3 6.5h18V10H3zM12 6.5V20",
  swap: "M4 9h14l-3.5-3.5M20 15H6l3.5 3.5"
} as const;

/** Nhận hình theo chữ đầu của tên; danh mục lạ dùng hình ấm. */
const ICON_BY_FIRST_WORD: Record<string, keyof typeof ICON_PATHS> = {
  "ấm": "teapot", "chén": "cup", "ly": "cup", "cốc": "cup", "tống": "pitcher", "hũ": "jar", "bình": "vase",
  "đĩa": "plate", "khay": "tray", "xông": "censer", "trầm": "cone", "hàng": "box", "hộp": "box", "đổi": "swap"
};

function CategoryIcon({ name }: { name: string }) {
  const firstWord = name.trim().normalize("NFC").toLocaleLowerCase("vi").split(/\s+/)[0] ?? "";
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" className="store-cat-menu-icon" aria-hidden="true">
      <path d={ICON_PATHS[ICON_BY_FIRST_WORD[firstWord] ?? "teapot"]} />
    </svg>
  );
}

function descendantsOf(node: StoreCategoryNode): StoreCategoryNode[] {
  return (node.children ?? []).flatMap((child) => [child, ...descendantsOf(child)]);
}

/** Hai cột danh mục cha; các mẫu "children*" hiện thêm mục con, xếp theo ô đều nhau (globals.css). */
export function CategoryMenuColumns({
  categories,
  menuStyle = "plain",
  onNavigateClick
}: {
  categories: ReadonlyArray<StoreCategoryNode>;
  menuStyle?: CatMenuStyleId;
  onNavigateClick?: MouseEventHandler<HTMLAnchorElement>;
}) {
  const showIcons = menuStyle === "icons" || menuStyle === "tiles" || menuStyle === "lacquer";
  const showChildren = menuStyle.startsWith("children");
  const list = (
    <ul data-testid="header-category-columns" className="store-cat-menu-list columns-2 gap-3" style={menuStyle === "tiles" ? { gridTemplateRows: `repeat(${Math.ceil(categories.length / 2)}, auto)` } : undefined}>
      {categories.map((category) => (
        <li key={category.slug} className="store-cat-col-item break-inside-avoid border-b border-[#EFECE5]">
          <Link
            href={`/danh-muc/${category.slug}`}
            prefetch={false}
            onClick={onNavigateClick}
            className="store-cat-row block truncate px-4 py-2 text-[13.5px] font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[#3B1F11] focus-visible:bg-[#F6F5F1] focus-visible:text-[#3B1F11] focus-visible:outline-none"
          >
            {showIcons ? <CategoryIcon name={category.name} /> : null}
            {showChildren ? <span className="store-cat-line">{category.name}</span> : category.name}
          </Link>
          {showChildren && category.children?.length ? (
            <ul className="store-cat-children pb-2 pl-2">
              {descendantsOf(category).map((child) => (
                <li key={child.slug}>
                  <Link
                    href={`/danh-muc/${child.slug}`}
                    prefetch={false}
                    onClick={onNavigateClick}
                    className="store-cat-child block py-1 pl-2 pr-1 text-[12.5px] text-[#63605A] no-underline focus-visible:outline-none"
                  >
                    <span className="store-cat-line">{child.name}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
  if (menuStyle !== "photo") return list;

  return (
    <div className="grid grid-cols-[1fr_236px] gap-4">
      {list}
      <div className="relative mb-2 mr-2.5 mt-1 overflow-hidden rounded-[8px]">
        <Image src="/images/hero-celadon-walnut.png" alt="" fill sizes="236px" className="object-cover" />
      </div>
    </div>
  );
}
