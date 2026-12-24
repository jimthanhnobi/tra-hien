export type PageItem = { type: "page"; page: number } | { type: "gap"; key: string };

/**
 * Trang để nhảy tới khi danh sách dài: các mốc cách đều cộng với cả chặng quanh trang đang xem, nên từ bất kỳ
 * trang nào cũng tới được mọi trang trong hai lần bấm (BR-SEO-54). Rỗng khi hàng số chính đã hiện đủ.
 */
export function buildJumpPages(currentPage: number, totalPages: number): number[] {
  if (totalPages <= 7) return [];
  const step = 10 * Math.ceil(totalPages / 400);
  const block = Math.floor(Math.min(currentPage, totalPages) / step) * step;
  const shown = new Set<number>([1, totalPages]);
  for (let page = step; page <= totalPages; page += step) shown.add(page);
  for (let page = Math.max(1, block); page < block + step && page <= totalPages; page += 1) shown.add(page);
  return [...shown].sort((a, b) => a - b);
}

/**
 * Luôn giữ trang đầu, trang cuối và các trang sát trang đang xem; phần bị bỏ thay bằng "…".
 * Tối đa 7 ô để vừa một hàng trên điện thoại. Chỗ chỉ thiếu đúng một trang thì hiện luôn số đó.
 */
export function buildPageItems(currentPage: number, totalPages: number): PageItem[] {
  const shown = new Set<number>([1, totalPages]);
  if (totalPages <= 7) {
    for (let page = 1; page <= totalPages; page += 1) shown.add(page);
  } else {
    const start = Math.min(Math.max(currentPage - 1, 1), totalPages - 2);
    for (let page = start; page < start + 3; page += 1) shown.add(page);
  }

  const pages = [...shown].sort((a, b) => a - b);
  const items: PageItem[] = [];
  let previous = 0;
  for (const page of pages) {
    if (page - previous === 2) items.push({ type: "page", page: previous + 1 });
    else if (page - previous > 2) items.push({ type: "gap", key: `gap-${previous}` });
    items.push({ type: "page", page });
    previous = page;
  }
  return items;
}
