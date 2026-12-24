import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { AdminApi } from "../src/lib/api";
import {
  PRODUCT_IMPORT_MAX_BYTES,
  PRODUCT_IMPORT_TEMPLATE_HEADERS,
  buildProductImportTemplateCsv,
  canApplyProductImport,
  countProductImportWarnings,
  filterProductImportRows,
  flattenProductImportRows,
  formatImportPriceVnd,
  productImportApplyResult,
  productImportDryRunSuccess,
  productImportErrorLabels,
  productImportGroupStatusLabels,
  productImportInitialState,
  productImportOperationLabels,
  productImportSelectFile,
  productImportWarningLabels,
  resolveProductImportErrorMessage,
  validateProductImportFile
} from "../src/lib/product-import-forms";
import { ProductsApi, type ProductImportResult } from "../src/lib/products-api";
import { resolveBreadcrumbs } from "../src/components/shell/nav-config";

const NativeRequest = globalThis.Request;
globalThis.Request = class extends NativeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(
      typeof input === "string" ? new URL(input, "https://admin.example.invalid") : input,
      init
    );
  }
};

function makeFile(name: string, sizeBytes: number, type = "text/csv"): File {
  const bytes = new Uint8Array(sizeBytes);
  return new File([bytes], name, { type });
}

function sampleDryRunResult(overrides?: Partial<ProductImportResult>): ProductImportResult {
  return {
    summary: {
      groups: 2,
      rows: 3,
      ready: 1,
      committed: 0,
      failed: 1,
      unknown: 0,
      notProcessed: 0
    },
    groups: [
      {
        operation: "createDraft",
        status: "ready",
        slug: "am-tay-thi",
        productId: null,
        name: "Ấm Tây Thi",
        warnings: ["reimport_can_create_duplicate"],
        rows: [
          {
            row: 2,
            variantName: "180 ml",
            priceVnd: 1_850_000,
            sku: null,
            generateOnApply: true,
            variantId: null,
            weightG: 280,
            packageDimensions: null,
            attributes: [],
            errors: []
          },
          {
            row: 3,
            variantName: "240 ml",
            priceVnd: null,
            sku: null,
            generateOnApply: true,
            variantId: null,
            weightG: 340,
            packageDimensions: null,
            attributes: [],
            errors: []
          }
        ]
      },
      {
        operation: "skipGroup",
        status: "failed",
        slug: "am-loi",
        productId: null,
        name: "Ấm lỗi",
        warnings: [],
        rows: [
          {
            row: 4,
            variantName: "Mặc định",
            priceVnd: null,
            sku: "AM-01",
            generateOnApply: false,
            variantId: null,
            weightG: null,
            packageDimensions: null,
            attributes: [],
            errors: [
              {
                row: 4,
                column: "sku",
                code: "sku_exists",
                message: "SKU đã tồn tại."
              }
            ]
          }
        ]
      }
    ],
    rows: [],
    ...overrides
  };
}

test("product import file validation enforces .csv/.xlsx, non-empty, and 5 MiB limit", () => {
  assert.equal(validateProductImportFile(makeFile("san-pham.csv", 128)), null);
  assert.equal(validateProductImportFile(makeFile("SAN-PHAM.CSV", 1)), null);
  assert.equal(validateProductImportFile(makeFile("san-pham.xlsx", PRODUCT_IMPORT_MAX_BYTES)), null);
  assert.equal(validateProductImportFile(makeFile("SAN-PHAM.XLSX", 256)), null);

  assert.match(validateProductImportFile(makeFile("macro.xlsm", 128)) ?? "", /\.csv.*\.xlsx/i);
  assert.match(validateProductImportFile(makeFile("legacy.xls", 128)) ?? "", /\.csv.*\.xlsx/i);
  assert.match(validateProductImportFile(makeFile("doc.pdf", 128)) ?? "", /\.csv.*\.xlsx/i);

  assert.match(validateProductImportFile(makeFile("empty.csv", 0)) ?? "", /rỗng|0 byte/i);
  assert.match(
    validateProductImportFile(makeFile("too-large.xlsx", PRODUCT_IMPORT_MAX_BYTES + 1)) ?? "",
    /5 MiB/
  );
});

test("product import state machine and canApplyProductImport obey BR-CAT-13 partial commit rules", () => {
  const initial = productImportInitialState();
  assert.equal(canApplyProductImport(initial), false);

  const rejected = productImportSelectFile(makeFile("bad.txt", 10));
  assert.equal(rejected.file, null);
  assert.ok(rejected.fileError);
  assert.equal(canApplyProductImport(rejected), false);

  const file = makeFile("catalog.csv", 64);
  const selected = productImportSelectFile(file);
  assert.equal(selected.file, file);
  assert.equal(selected.fileError, null);
  assert.equal(selected.previewed, false);
  assert.equal(canApplyProductImport(selected), false);

  // Dry-run with 1 ready group + 1 failed group -> partial apply allowed (BR-CAT-13)
  const previewed = productImportDryRunSuccess(selected, sampleDryRunResult());
  assert.equal(previewed.previewed, true);
  assert.equal(previewed.applied, false);
  assert.equal(canApplyProductImport(previewed), true);

  // Dry-run with 0 ready groups -> apply disabled
  const allFailed = productImportDryRunSuccess(
    selected,
    sampleDryRunResult({
      summary: {
        groups: 1,
        rows: 1,
        ready: 0,
        committed: 0,
        failed: 1,
        unknown: 0,
        notProcessed: 0
      }
    })
  );
  assert.equal(canApplyProductImport(allFailed), false);

  // After apply -> applied=true, previewed=false, cannot double-submit without re-preview
  const applied = productImportApplyResult(
    previewed,
    sampleDryRunResult({
      summary: {
        groups: 2,
        rows: 3,
        ready: 0,
        committed: 1,
        failed: 1,
        unknown: 0,
        notProcessed: 0
      }
    })
  );
  assert.equal(applied.applied, true);
  assert.equal(applied.previewed, false);
  assert.equal(canApplyProductImport(applied), false);

  // Selecting a new file resets previewed/result/applied
  const reselected = productImportSelectFile(makeFile("catalog-v2.xlsx", 128));
  assert.equal(reselected.previewed, false);
  assert.equal(reselected.applied, false);
  assert.equal(reselected.result, null);
  assert.equal(canApplyProductImport(reselected), false);

  // Clearing file returns initial state
  const cleared = productImportSelectFile(null);
  assert.deepEqual(cleared, productImportInitialState());
});

test("buildProductImportTemplateCsv produces UTF-8 BOM CSV with valid headers and 2 grouped rows", () => {
  const csv = buildProductImportTemplateCsv();
  assert.equal(csv.startsWith("\uFEFF"), true);

  const lines = csv.slice(1).trim().split(/\r?\n/);
  assert.equal(lines.length, 3);
  assert.equal(lines[0], PRODUCT_IMPORT_TEMPLATE_HEADERS.join(","));

  const row1 = lines[1].split(",");
  const row2 = lines[2].split(",");
  assert.equal(row1.length, PRODUCT_IMPORT_TEMPLATE_HEADERS.length);
  assert.equal(row2.length, PRODUCT_IMPORT_TEMPLATE_HEADERS.length);

  // Share the same product_slug (column index 2) and distinct variant_name (column index 3)
  assert.ok(row1[2].length > 0);
  assert.equal(row1[2], row2[2]);
  assert.notEqual(row1[3], row2[3]);

  // No formula-like prefix on any cell
  for (const cell of [...row1, ...row2]) {
    assert.equal(/^[=+\-@]/.test(cell), false, `Unexpected formula prefix in cell: ${cell}`);
  }
});

test("the CSV template uses the seeded teapot type, its required variant attribute and no shop-specific slug", () => {
  const seed = readFileSync(new URL("../../../backend/src/TeaPremium.Infrastructure/Catalog/CatalogReferenceDefaults.cs", import.meta.url), "utf8");
  const typeCodes = [...seed.slice(seed.indexOf("Types()"), seed.indexOf("Attributes()")).matchAll(/^\s+\("([a-z_]+)", "[A-Z]+"/gm)].map(match => match[1]);
  const [header, ...rows] = buildProductImportTemplateCsv().slice(1).trim().split(/\r?\n/).map(line => line.split(","));
  const cells = rows.map(row => Object.fromEntries(header.map((name, index) => [name, row[index]])));

  assert.equal(cells.length, 2);
  for (const row of cells) {
    const typeId = typeCodes.indexOf(row.product_type_code) + 1;
    assert.ok(typeId > 0, `${row.product_type_code} is not a seeded product type`);
    const required = [...seed.matchAll(new RegExp(`Attr\\(\\d+, ${typeId}, "([a-z_]+)"[^\\n]*?"variant"[^\\n]*?required: true\\)`, "g"))].map(match => match[1]);
    assert.deepEqual(required, ["capacity_ml"]);
    for (const code of required) assert.match(row[`v.${code}`], /^\d+$/);
    for (const column of ["category_slug", "material_slug", "artisan_slug"]) assert.equal(row[column], "");
  }
  assert.deepEqual(cells.map(row => row["v.capacity_ml"]), ["180", "240"]);
});

test("error, warning, status, and operation labels cover P1-07 codes with fallback to server message", () => {
  const expectedErrorCodes = [
    "duplicate_sku_in_file",
    "sku_exists",
    "slug_exists",
    "unknown_product_type",
    "sku_prefix_missing",
    "material_sku_code_missing",
    "unknown_material",
    "unknown_category",
    "unknown_artisan",
    "conflicting_product_field",
    "group_rejected",
    "invalid_price",
    "invalid_sku",
    "invalid_attribute",
    "forbidden",
    "commit_outcome_unknown",
    "import_stopped"
  ] as const;

  for (const code of expectedErrorCodes) {
    assert.ok(productImportErrorLabels[code], `Missing label for error code ${code}`);
    assert.equal(
      resolveProductImportErrorMessage({ row: 2, column: "sku", code, message: "server fallback" }),
      productImportErrorLabels[code]
    );
  }

  // Fallback to server error.message for unknown future error codes
  assert.equal(
    resolveProductImportErrorMessage({
      row: 5,
      column: "weight_g",
      code: "future_error_code",
      message: "Khối lượng phải lớn hơn 0."
    }),
    "Khối lượng phải lớn hơn 0."
  );

  for (const status of ["ready", "committed", "failed", "unknown", "notProcessed"]) {
    assert.ok(productImportGroupStatusLabels[status], `Missing label for status ${status}`);
  }
  for (const op of ["createDraft", "skipGroup"]) {
    assert.ok(productImportOperationLabels[op], `Missing label for operation ${op}`);
  }
  assert.ok(productImportWarningLabels.reimport_can_create_duplicate);

  assert.equal(formatImportPriceVnd(null), "Chưa có giá");
  assert.equal(formatImportPriceVnd(undefined), "Chưa có giá");
  assert.match(formatImportPriceVnd(1_850_000), /1\.850\.000\s₫/);
});

test("flattenProductImportRows and filterProductImportRows join groups with rows and filter cleanly", () => {
  const result = sampleDryRunResult();
  const flattened = flattenProductImportRows(result);
  assert.equal(flattened.length, 3);
  assert.deepEqual(
    flattened.map((item) => item.rowNumber),
    [2, 3, 4]
  );
  assert.equal(flattened[0].groupName, "Ấm Tây Thi");
  assert.equal(flattened[0].groupSlug, "am-tay-thi");
  assert.equal(flattened[0].generateOnApply, true);
  assert.equal(flattened[0].priceVnd, 1_850_000);
  assert.equal(flattened[1].priceVnd, null);
  assert.equal(flattened[2].groupStatus, "failed");

  assert.equal(filterProductImportRows(flattened, "all").length, 3);
  assert.deepEqual(
    filterProductImportRows(flattened, "ready").map((item) => item.rowNumber),
    [2, 3]
  );
  assert.deepEqual(
    filterProductImportRows(flattened, "error").map((item) => item.rowNumber),
    [4]
  );
  assert.deepEqual(
    filterProductImportRows(flattened, "warnings").map((item) => item.rowNumber),
    [2, 3]
  );

  const warningCounts = countProductImportWarnings(result);
  assert.deepEqual(warningCounts, { duplicateRiskGroups: 1, warningRows: 2 });
  assert.deepEqual(countProductImportWarnings(null), { duplicateRiskGroups: 0, warningRows: 0 });
  assert.deepEqual(flattenProductImportRows(null), []);
});

test("ProductsApi.importProducts sends multipart/form-data field 'file' with CSRF and dryRun query", async () => {
  let csrf = 0;
  const captured: Array<{
    method: string;
    pathname: string;
    dryRun: string | null;
    csrfToken: string | null;
    contentType: string | null;
    bodyText: string;
  }> = [];

  const api = new ProductsApi(
    new AdminApi((async (request: Request) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith("/csrf")) {
        return Response.json({ token: `csrf-${++csrf}` });
      }
      const bodyText = await request.text();
      captured.push({
        method: request.method,
        pathname: url.pathname,
        dryRun: url.searchParams.get("dryRun"),
        csrfToken: request.headers.get("X-CSRF-TOKEN"),
        contentType: request.headers.get("Content-Type"),
        bodyText
      });
      return Response.json(sampleDryRunResult());
    }) as typeof fetch)
  );

  const file = new File([buildProductImportTemplateCsv()], "san-pham-mau.csv", {
    type: "text/csv"
  });
  await api.importProducts(file, true);
  await api.importProducts(file, false);

  assert.equal(captured.length, 2);
  assert.equal(captured[0].method, "POST");
  assert.equal(captured[0].pathname, "/api/v1/admin/products/import");
  assert.equal(captured[0].dryRun, "true");
  assert.equal(captured[0].csrfToken, "csrf-1");
  assert.match(captured[0].contentType ?? "", /multipart\/form-data/i);
  assert.match(captured[0].bodyText, /name="file"/);
  assert.match(captured[0].bodyText, /filename="san-pham-mau\.csv"/);

  assert.equal(captured[1].dryRun, "false");
  assert.equal(captured[1].csrfToken, "csrf-2");
});

test("resolveBreadcrumbs maps /catalog/products/import to Import sản phẩm", () => {
  const crumbs = resolveBreadcrumbs("/catalog/products/import");
  assert.deepEqual(crumbs, [
    { label: "Sản phẩm", href: "/catalog/products" },
    { label: "Tất cả sản phẩm", href: "/catalog/products" },
    { label: "Import sản phẩm" }
  ]);
});
