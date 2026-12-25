import Link from "next/link";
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

/** Mục con và cháu nằm ngay dưới danh mục cha, cháu thụt vào thêm một bậc. */
function CategoryChildren({ nodes, nested = false }: { nodes: ReadonlyArray<StoreCategoryNode>; nested?: boolean }) {
  return (
    <ul className={nested ? undefined : "pb-2"}>
      {nodes.map((node) => (
        <li key={node.slug}>
          <Link
            href={`/danh-muc/${node.slug}`}
            prefetch={false}
            className={`block truncate py-1 pr-4 text-[13px] text-[#5A5853] transition-colors hover:bg-[#F6F5F1] hover:text-[#3B1F11] focus-visible:bg-[#F6F5F1] focus-visible:text-[#3B1F11] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--tea-btn)] ${nested ? "pl-11" : "pl-7"}`}
          >
            {node.name}
          </Link>
          {node.children?.length ? <CategoryChildren nodes={node.children} nested /> : null}
        </li>
      ))}
    </ul>
  );
}

/** Hai cột danh mục cha, mỗi mục kèm các danh mục con của nó. */
export function CategoryMenuColumns({ categories }: { categories: ReadonlyArray<StoreCategoryNode> }) {
  return (
    <ul data-testid="header-category-columns" className="columns-2 gap-3">
      {categories.map((category) => (
        <li key={category.slug} className="store-cat-col-item break-inside-avoid border-b border-[#EFECE5]">
          <Link
            href={`/danh-muc/${category.slug}`}
            prefetch={false}
            className="store-cat-row block truncate px-4 py-2 text-[13.5px] font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[#3B1F11] focus-visible:bg-[#F6F5F1] focus-visible:text-[#3B1F11] focus-visible:outline-none"
          >
            {category.name}
          </Link>
          {category.children?.length ? <CategoryChildren nodes={category.children} /> : null}
        </li>
      ))}
    </ul>
  );
}
