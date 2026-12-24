"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Archive, Check, Globe, Loader2, RotateCcw, Save } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { ApiError, isConcurrencyConflict } from "../../lib/api";
import {
  buildAttributes,
  nullable,
  priceLimit,
  publishIssues,
  type DimensionDraft,
  type ProductTab
} from "../../lib/product-forms";
import { getProductImageWarnings } from "../../lib/product-image-seo";
import {
  ProductsApi,
  editorKey,
  productRoute,
  productsKey,
  type Product,
  type ProductImage,
  type ProductPatch,
  type Variant,
  type VariantPatch
} from "../../lib/products-api";
import { useAdmin } from "../providers";
import { SeoPageCheckPanel } from "../seo/seo-page-check-panel";
import {
  Alert,
  Button,
  ConfirmDialog,
  CopyableText,
  FormErrorBanner,
  InlineLoading,
  PageHeader,
  SectionAnchorBar,
  StatusBadge as UiStatusBadge,
  buttonClassName,
  useToast,
  type SectionAnchorItem,
  type TabAlertTone
} from "../ui/index";
import {
  ProductAttributesSection,
  useAttributeReconciliation,
  type AttributeDraftMap
} from "./product-attributes";
import { inputError, toggleId } from "./product-fields";
import {
  ProductClassificationCard,
  ProductInformation,
  type ProductInfoTextKey,
  type RichTextChange
} from "./product-information";
import { formatShortDate, resolveProductStatusBadge } from "./product-list-helpers";
import {
  ProductImageDrawer,
  ProductImages,
  type ProductImageSaveData
} from "./product-media";
import { useProductNavigationGuard } from "./product-navigation";
import { ArchiveModal, PublicationChecklist } from "./product-publication";
import {
  useAttributes,
  useProductStockMap,
  useProductTypes,
  useTaxonomy
} from "./product-references";
import {
  ProductSeoSection,
  ThinDescriptionNote,
  type ProductSeoTextKey
} from "./product-seo";
import type { ProductUser } from "./products-screen";
import { ProductVariantsSection, VariantDrawer } from "./product-variants";

type ProductDraftPatch = Omit<ProductPatch, "rowVersion">;

type ActiveDrawer =
  | { kind: "attach" }
  | { kind: "image"; row: ProductImage }
  | { kind: "new-variant" }
  | { kind: "variant"; row: Variant }
  | { kind: "archive" };

const SECTION_IDS = [
  "section-info",
  "section-attributes",
  "section-media",
  "section-variants",
  "section-seo"
] as const;

type SectionId = (typeof SECTION_IDS)[number];

const TAB_TO_SECTION: Record<ProductTab, SectionId> = {
  information: "section-info",
  attributes: "section-attributes",
  images: "section-media",
  variants: "section-variants",
  seo: "section-seo"
};

function sameIdSet(a: readonly string[], b: readonly string[]) {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((item) => setB.has(item));
}

function sameOrderedIds(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((item, idx) => item === b[idx]);
}

export function ProductEditor({ id, user }: { id: string; user: ProductUser }) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new ProductsApi(admin), [admin]);
  const toast = useToast();

  const productRead = useQuery({
    queryKey: editorKey(id),
    queryFn: ({ signal }) => api.get(id, signal),
    refetchOnWindowFocus: false
  });

  const canWrite = user.permissions.includes("catalog.write");
  const canPublish = user.permissions.includes("catalog.publish");
  const canPrice = user.permissions.includes("pricing.write");
  const canReadInventory = user.permissions.includes("inventory.read");
  const canEnableUniquePiece =
    canReadInventory && user.permissions.includes("inventory.write");
  const isOwner = user.roles.includes("owner");

  // Draft state: baseline pins the product snapshot when user begins editing so
  // sub-resource saves (media/variants) can silently advance baseRowVersion & liveProduct
  // without wiping unsaved form fields or resetting rich-text editors.
  const [draftAnchor, setDraftAnchor] = useState<{
    baseline?: Product;
    baseRowVersion: string;
  }>({ baseline: undefined, baseRowVersion: "" });
  const [patch, setPatch] = useState<ProductDraftPatch>({});
  const [attrDraft, setAttrDraft] = useState<AttributeDraftMap>({});
  const [confirmTypeChange, setConfirmTypeChange] = useState(false);
  const [editorResetKey, setEditorResetKey] = useState(0);
  const [ogAssetPreview, setOgAssetPreview] = useState<{
    id: string;
    url?: string | null;
    label?: string | null;
  }>();

  // Operation / overlay states
  const [drawer, setDrawer] = useState<ActiveDrawer | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [confirmReloadOpen, setConfirmReloadOpen] = useState(false);
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [justPublished, setJustPublished] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const [validationError, setValidationError] = useState<unknown>();
  const [stale, setStale] = useState(false);
  const [publicationErrors, setPublicationErrors] = useState<Record<string, string[]>>({});
  const [activeSection, setActiveSection] = useState<SectionId>("section-info");

  const busy = useRef(false);

  const liveProduct = productRead.data;
  const baseline =
    draftAnchor.baseline && draftAnchor.baseline.id === liveProduct?.id
      ? draftAnchor.baseline
      : liveProduct;
  const baseRowVersion =
    draftAnchor.baseRowVersion || liveProduct?.rowVersion || "";

  // Reference & inventory queries
  const types = useProductTypes();
  const categories = useTaxonomy("categories");
  const materials = useTaxonomy("materials");
  const artisans = useTaxonomy("artisans");
  const definitions = useAttributes(baseline?.productTypeId);
  const stockMapQuery = useProductStockMap(canReadInventory && Boolean(liveProduct?.skuBase), liveProduct?.skuBase);

  const allDefinitions = useMemo(() => definitions.data ?? [], [definitions.data]);
  const productDefinitions = useMemo(
    () => allDefinitions.filter((def) => def.scope === "product"),
    [allDefinitions]
  );
  const variantDefinitions = useMemo(
    () => allDefinitions.filter((def) => def.scope === "variant"),
    [allDefinitions]
  );

  // Live-schema attribute reconciliation (only queries edited option attributes)
  const {
    conflicts: attrConflicts,
    conflictsById: attrConflictsById,
    cleanChanges: cleanAttrChanges,
    displayedDefinitions: displayedProductDefinitions,
    hasChanges: hasAttrChanges,
    unverified: attrUnverified
  } = useAttributeReconciliation(
    productDefinitions,
    attrDraft,
    definitions.isError || definitions.isFetching
  );

  const hasPatchChanges = Object.keys(patch).length > 0;
  const dirty = hasPatchChanges || hasAttrChanges;
  const typeChanged = Boolean(
    baseline &&
      patch.productTypeId !== undefined &&
      patch.productTypeId !== baseline.productTypeId
  );

  useProductNavigationGuard(dirty, pending);

  // Keep refs to volatile values for stable callbacks (prevents Memo churn)
  const baselineRef = useRef(baseline);
  const liveProductRef = useRef(liveProduct);
  const baseRowVersionRef = useRef(baseRowVersion);
  const productDefinitionsRef = useRef(productDefinitions);
  useEffect(() => {
    baselineRef.current = baseline;
    liveProductRef.current = liveProduct;
    baseRowVersionRef.current = baseRowVersion;
    productDefinitionsRef.current = productDefinitions;
  }, [baseline, liveProduct, baseRowVersion, productDefinitions]);

  // Intersection observer to highlight the visible section in SectionAnchorBar
  useEffect(() => {
    if (!liveProduct || typeof IntersectionObserver === "undefined") return;
    const elements = SECTION_IDS.map((sectionId) =>
      document.getElementById(sectionId)
    ).filter((el): el is HTMLElement => el !== null);
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        const top = visible[0]?.target.id as SectionId | undefined;
        if (top && SECTION_IDS.includes(top)) {
          setActiveSection(top);
        }
      },
      { rootMargin: "-112px 0px -60% 0px", threshold: 0 }
    );
    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, [liveProduct]);

  const pinBaseline = useCallback(() => {
    const live = liveProductRef.current;
    if (!live) return;
    setDraftAnchor((prev) =>
      prev.baseline && prev.baseline.id === live.id
        ? prev
        : { baseline: live, baseRowVersion: live.rowVersion ?? "" }
    );
  }, []);

  const invalidateRelatedCaches = useCallback(() => {
    void queries.invalidateQueries({ queryKey: [...productsKey, "list"] });
    void queries.invalidateQueries({ queryKey: [...productsKey, "summary"] });
    void queries.invalidateQueries({ queryKey: ["catalog", "product", id] });
    void queries.invalidateQueries({ queryKey: ["catalog", "product-search"] });
  }, [queries, id]);

  const syncProductCache = useCallback(
    async (
      result: Product,
      options: { resetDraft: boolean; message?: string; justPublished?: boolean }
    ) => {
      if (result.id !== id || !result.rowVersion) throw new ApiError(502, {});
      await queries.cancelQueries({ queryKey: editorKey(id), exact: true });
      queries.setQueryData(editorKey(id), result);
      invalidateRelatedCaches();

      if (options.resetDraft) {
        setDraftAnchor({ baseline: undefined, baseRowVersion: "" });
        setPatch({});
        setAttrDraft({});
        setConfirmTypeChange(false);
        setPublicationErrors({});
        setValidationError(undefined);
        setFailure(undefined);
        setStale(false);
      } else {
        // Sub-resource mutation succeeded: advance baseRowVersion without wiping unsaved form draft!
        setDraftAnchor((prev) =>
          prev.baseline
            ? { ...prev, baseRowVersion: result.rowVersion! }
            : prev
        );
        setFailure(undefined);
        setPublicationErrors({});
      }

      if (options.justPublished || options.message === "Đã công khai sản phẩm.") {
        setJustPublished(true);
        if (Number(result.descriptionWordCount ?? 0) < 150) {
          toast.warning(
            "Đã công khai sản phẩm",
            "Mô tả sản phẩm đang dưới 150 từ — xem gợi ý SEO ở trên."
          );
        } else {
          toast.success("Đã công khai sản phẩm.");
        }
      } else {
        setJustPublished(false);
        if (options.message) {
          toast.success(options.message);
        }
      }
    },
    [id, queries, invalidateRelatedCaches, toast]
  );

  const perform = useCallback(
    async <T,>(
      work: () => Promise<T>,
      accept?: (value: T) => void | Promise<void>
    ): Promise<T | undefined> => {
      if (busy.current) return undefined;
      busy.current = true;
      setPending(true);
      setFailure(undefined);
      setValidationError(undefined);
      setJustPublished(false);
      try {
        const result = await work();
        await accept?.(result);
        return result;
      } catch (error) {
        setFailure(error);
        if (isConcurrencyConflict(error)) {
          setStale(true);
          toast.error(
            "Xung đột phiên bản dữ liệu",
            "Bản ghi vừa được cập nhật ở nơi khác. Hãy tải phiên bản mới nhất."
          );
        } else {
          toast.error(
            "Thao tác chưa hoàn tất",
            "Kiểm tra thông báo lỗi chi tiết trên màn hình."
          );
        }
        if (error instanceof ApiError && error.code === "publish_requirements_not_met") {
          setPublicationErrors(error.fields);
        }
        return undefined;
      } finally {
        busy.current = false;
        setPending(false);
      }
    },
    [toast]
  );

  const scrollToSection = useCallback((sectionId: string, targetElementId?: string) => {
    if (SECTION_IDS.includes(sectionId as SectionId)) {
      setActiveSection(sectionId as SectionId);
    }
    const target =
      (targetElementId ? document.getElementById(targetElementId) : null) ??
      document.getElementById(sectionId);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    if (target instanceof HTMLElement && !target.matches(":disabled")) {
      window.setTimeout(() => {
        target.focus({ preventScroll: true });
      }, 220);
    }
  }, []);

  const inspectTab = useCallback(
    (tab: ProductTab, target?: string) => {
      scrollToSection(TAB_TO_SECTION[tab], target);
    },
    [scrollToSection]
  );

  // Unified form field handlers (preserve partial-PATCH invariants & revert clean keys)
  const handleInfoTextChange = useCallback(
    (key: ProductInfoTextKey, rawValue: string) => {
      const base = baselineRef.current;
      if (!base) return;
      pinBaseline();
      setValidationError(undefined);
      setPatch((old) => {
        const next = { ...old };
        if (key === "name" || key === "slug") {
          if (rawValue === (base[key] ?? "")) delete next[key];
          else next[key] = rawValue;
        } else {
          const normalized = nullable(rawValue);
          if (normalized === (base[key] ?? null)) delete next[key];
          else next[key] = normalized;
        }
        return next;
      });
    },
    [pinBaseline]
  );

  const handleDescriptionChange = useCallback(
    (value: RichTextChange) => {
      pinBaseline();
      setValidationError(undefined);
      setPatch((old) => {
        const next = { ...old };
        delete next.descriptionHtml;
        delete next.descriptionJson;
        if (value && "html" in value) next.descriptionHtml = value.html;
        if (value && "json" in value) next.descriptionJson = value.json;
        return next;
      });
    },
    [pinBaseline]
  );

  const handleCareChange = useCallback(
    (value: RichTextChange) => {
      pinBaseline();
      setValidationError(undefined);
      setPatch((old) => {
        const next = { ...old };
        delete next.careHtml;
        if (value && "html" in value) next.careHtml = value.html;
        return next;
      });
    },
    [pinBaseline]
  );

  const handleRelatedChange = useCallback(
    (ids: string[]) => {
      const base = baselineRef.current;
      if (!base) return;
      pinBaseline();
      setPatch((old) => {
        const next = { ...old };
        if (sameOrderedIds(ids, base.relatedProductIds ?? [])) {
          delete next.relatedProductIds;
        } else {
          next.relatedProductIds = ids;
        }
        return next;
      });
    },
    [pinBaseline]
  );

  const handleTypeChange = useCallback(
    (value: string) => {
      const base = baselineRef.current;
      if (!base) return;
      pinBaseline();
      setConfirmTypeChange(false);
      setAttrDraft({});
      setPatch((old) => {
        const next = { ...old };
        if (value === base.productTypeId) delete next.productTypeId;
        else next.productTypeId = value;
        return next;
      });
    },
    [pinBaseline]
  );

  const handlePrimaryCategoryChange = useCallback(
    (value: string) => {
      const base = baselineRef.current;
      if (!base) return;
      pinBaseline();
      const nextPrimary = value || null;
      setPatch((old) => {
        const next = { ...old };
        if (nextPrimary === (base.primaryCategoryId ?? null)) {
          delete next.primaryCategoryId;
        } else {
          next.primaryCategoryId = nextPrimary;
        }
        const currentIds = old.categoryIds ?? base.categoryIds ?? [];
        if (nextPrimary && !currentIds.includes(nextPrimary)) {
          const updatedIds = [...currentIds, nextPrimary];
          if (sameIdSet(updatedIds, base.categoryIds ?? [])) delete next.categoryIds;
          else next.categoryIds = updatedIds;
        }
        return next;
      });
    },
    [pinBaseline]
  );

  const handleToggleCategory = useCallback(
    (categoryId: string, checked: boolean) => {
      const base = baselineRef.current;
      if (!base) return;
      pinBaseline();
      setPatch((old) => {
        const next = { ...old };
        const currentIds = old.categoryIds ?? base.categoryIds ?? [];
        const updatedIds = toggleId(currentIds, categoryId, checked);
        if (sameIdSet(updatedIds, base.categoryIds ?? [])) delete next.categoryIds;
        else next.categoryIds = updatedIds;

        const currentPrimary =
          old.primaryCategoryId !== undefined
            ? old.primaryCategoryId
            : base.primaryCategoryId ?? null;
        if (!checked && currentPrimary === categoryId) {
          if (null === (base.primaryCategoryId ?? null)) delete next.primaryCategoryId;
          else next.primaryCategoryId = null;
        }
        return next;
      });
    },
    [pinBaseline]
  );

  const handleMaterialChange = useCallback(
    (value: string) => {
      const base = baselineRef.current;
      if (!base) return;
      pinBaseline();
      const normalized = value || null;
      setPatch((old) => {
        const next = { ...old };
        if (normalized === (base.materialId ?? null)) delete next.materialId;
        else next.materialId = normalized;
        return next;
      });
    },
    [pinBaseline]
  );

  const handleArtisanChange = useCallback(
    (value: string) => {
      const base = baselineRef.current;
      if (!base) return;
      pinBaseline();
      const normalized = value || null;
      setPatch((old) => {
        const next = { ...old };
        if (normalized === (base.artisanId ?? null)) delete next.artisanId;
        else next.artisanId = normalized;
        return next;
      });
    },
    [pinBaseline]
  );

  const handleFeaturedChange = useCallback(
    (checked: boolean) => {
      const base = baselineRef.current;
      if (!base) return;
      pinBaseline();
      setPatch((old) => {
        const next = { ...old };
        if (checked === Boolean(base.isFeatured)) delete next.isFeatured;
        else next.isFeatured = checked;
        return next;
      });
    },
    [pinBaseline]
  );

  const handleSeoTextChange = useCallback(
    (key: ProductSeoTextKey, rawValue: string) => {
      const base = baselineRef.current;
      if (!base) return;
      pinBaseline();
      setValidationError(undefined);
      const normalized = nullable(rawValue);
      setPatch((old) => {
        const next = { ...old };
        if (key === "noindexReason") {
          if (normalized == null) delete next.noindexReason;
          else next.noindexReason = normalized;
        } else if (normalized === (base[key] ?? null)) {
          delete next[key];
        } else {
          next[key] = normalized;
        }
        return next;
      });
    },
    [pinBaseline]
  );

  const handleKeepAfterSoldChange = useCallback(
    (checked: boolean) => {
      const base = baselineRef.current;
      if (!base) return;
      pinBaseline();
      setPatch((old) => {
        const next = { ...old };
        if (checked === Boolean(base.seoKeepAfterSold)) delete next.seoKeepAfterSold;
        else next.seoKeepAfterSold = checked;
        return next;
      });
    },
    [pinBaseline]
  );

  const handleRobotsNoindexChange = useCallback(
    (checked: boolean) => {
      const base = baselineRef.current;
      if (!base) return;
      pinBaseline();
      setValidationError(undefined);
      setPatch((old) => {
        const next = { ...old };
        if (checked === Boolean(base.robotsNoindex)) {
          delete next.robotsNoindex;
          delete next.noindexReason;
        } else {
          next.robotsNoindex = checked;
          if (!checked) delete next.noindexReason;
        }
        return next;
      });
    },
    [pinBaseline]
  );

  const handleOgMediaChange = useCallback(
    (nextId: string, asset?: { url?: string | null; defaultAlt?: string | null }) => {
      const base = baselineRef.current;
      if (!base) return;
      pinBaseline();
      const normalized = nextId || null;
      if (normalized && asset) {
        setOgAssetPreview({
          id: normalized,
          url: asset.url,
          label: asset.defaultAlt
        });
      } else if (!normalized) {
        setOgAssetPreview(undefined);
      }
      setPatch((old) => {
        const next = { ...old };
        if (normalized === (base.ogMediaId ?? null)) delete next.ogMediaId;
        else next.ogMediaId = normalized;
        return next;
      });
    },
    [pinBaseline]
  );

  const handleAttributeChange = useCallback(
    (attrId: string, value: string | DimensionDraft) => {
      const definition = productDefinitionsRef.current.find((def) => def.id === attrId);
      if (!definition) return;
      pinBaseline();
      setValidationError(undefined);
      setAttrDraft((current) => ({ ...current, [attrId]: { definition, value } }));
    },
    [pinBaseline]
  );

  const handleDiscardAttrConflicts = useCallback(() => {
    setAttrDraft((current) => {
      const remaining = Object.entries(current).filter(
        ([attrId]) => !attrConflictsById.has(attrId)
      );
      return Object.fromEntries(remaining);
    });
  }, [attrConflictsById]);

  const handleRetryRefs = useCallback(() => {
    if (types.isError) void types.refetch();
    if (categories.isError) void categories.refetch();
    if (materials.isError) void materials.refetch();
    if (artisans.isError) void artisans.refetch();
  }, [types, categories, materials, artisans]);

  const handleRetryDefinitions = useCallback(() => {
    void definitions.refetch();
  }, [definitions]);

  // Unified save (single clean partial PATCH)
  const handleSaveDraft = useCallback(async () => {
    const base = baselineRef.current;
    const rowVersion = baseRowVersionRef.current;
    if (!canWrite || !base || !rowVersion || !dirty || stale || busy.current) return;
    if (typeChanged && !confirmTypeChange) return;
    if (attrConflicts.length > 0 || attrUnverified) return;

    setValidationError(undefined);
    const mergedName = patch.name !== undefined ? patch.name : base.name ?? "";
    if (mergedName.trim().length < 2) {
      setValidationError(inputError("name", "Tên sản phẩm cần ít nhất 2 ký tự."));
      scrollToSection("section-info", "name");
      return;
    }

    if (patch.slug !== undefined && !patch.slug.trim()) {
      setValidationError(inputError("slug", "Slug không được để trống."));
      scrollToSection("section-info", "slug");
      return;
    }

    const effectiveNoindex =
      patch.robotsNoindex !== undefined ? patch.robotsNoindex : Boolean(base.robotsNoindex);
    const requiresReason = effectiveNoindex && !base.robotsNoindex;
    if (requiresReason && !patch.noindexReason?.trim()) {
      setValidationError(
        inputError("noindexReason", "Nhập lý do bật noindex thủ công.")
      );
      scrollToSection("section-seo", "noindexReason");
      return;
    }

    const body: ProductPatch = {
      rowVersion,
      ...patch
    };

    if (body.name !== undefined) body.name = body.name.trim();
    if (body.slug !== undefined) body.slug = body.slug.trim();
    if (typeChanged) {
      body.confirmTypeChange = true;
    } else {
      delete body.productTypeId;
      delete body.confirmTypeChange;
    }
    if (!requiresReason) {
      delete body.noindexReason;
    }

    if (hasAttrChanges && !typeChanged) {
      try {
        body.attributes = buildAttributes(
          base.attributes ?? [],
          productDefinitionsRef.current,
          cleanAttrChanges
        );
      } catch (error) {
        setValidationError(inputError("attributes", (error as Error).message));
        scrollToSection("section-attributes");
        return;
      }
    }

    setSavingDraft(true);
    try {
      await perform(
        () => api.patch(id, body),
        async (result) => {
          await syncProductCache(result, {
            resetDraft: true,
            message: "Đã lưu thay đổi sản phẩm."
          });
        }
      );
    } finally {
      setSavingDraft(false);
    }
  }, [
    canWrite,
    dirty,
    stale,
    typeChanged,
    confirmTypeChange,
    attrConflicts.length,
    attrUnverified,
    patch,
    hasAttrChanges,
    cleanAttrChanges,
    scrollToSection,
    perform,
    api,
    id,
    syncProductCache
  ]);

  const executeDiscardDraft = useCallback(() => {
    setDraftAnchor({ baseline: undefined, baseRowVersion: "" });
    setPatch({});
    setAttrDraft({});
    setConfirmTypeChange(false);
    setValidationError(undefined);
    if (!stale) setFailure(undefined);
    setJustPublished(false);
    setEditorResetKey((key) => key + 1);
    setConfirmDiscardOpen(false);
  }, [stale]);

  const executeReload = useCallback(() => {
    setConfirmReloadOpen(false);
    void perform(
      () => productRead.refetch({ throwOnError: true }),
      (result) => {
        if (!result.data?.rowVersion) throw new ApiError(502, {});
        setDraftAnchor({ baseline: undefined, baseRowVersion: "" });
        setPatch({});
        setAttrDraft({});
        setConfirmTypeChange(false);
        setPublicationErrors({});
        setValidationError(undefined);
        setDrawer(null);
        setStale(false);
        setJustPublished(false);
        setEditorResetKey((key) => key + 1);
        toast.info(
          "Đã tải phiên bản mới nhất",
          "Dữ liệu sản phẩm đã được đồng bộ từ máy chủ."
        );
      }
    );
  }, [perform, productRead, toast]);

  const requestReload = useCallback(() => {
    if (busy.current) return;
    if (dirty) {
      setConfirmReloadOpen(true);
    } else {
      executeReload();
    }
  }, [dirty, executeReload]);

  // Sub-resource handlers (Media & Variants) — preserve unsaved form draft!
  const handleOpenAttach = useCallback(() => {
    if (busy.current || stale) return;
    setFailure(undefined);
    setDrawer({ kind: "attach" });
  }, [stale]);

  const handleOpenEditImage = useCallback(
    (row: ProductImage) => {
      if (busy.current || stale) return;
      setFailure(undefined);
      setDrawer({ kind: "image", row });
    },
    [stale]
  );

  const handleSetCover = useCallback(
    (childId: string) => {
      const rowVersion = baseRowVersionRef.current;
      if (!canWrite || stale || !rowVersion) return;
      void perform(
        () => api.setCover(id, childId, rowVersion),
        (result) =>
          syncProductCache(result, {
            resetDraft: false,
            message: "Đã cập nhật ảnh bìa."
          })
      );
    },
    [canWrite, stale, perform, api, id, syncProductCache]
  );

  const handleOrderImages = useCallback(
    (ids: string[]) => {
      const rowVersion = baseRowVersionRef.current;
      if (!canWrite || stale || !rowVersion) return;
      void perform(
        () => api.orderImages(id, ids, rowVersion),
        (result) =>
          syncProductCache(result, {
            resetDraft: false,
            message: "Đã cập nhật thứ tự ảnh."
          })
      );
    },
    [canWrite, stale, perform, api, id, syncProductCache]
  );

  const handleRemoveImage = useCallback(
    (childId: string) => {
      const rowVersion = baseRowVersionRef.current;
      if (!canWrite || stale || !rowVersion) return;
      void perform(
        () => api.removeImage(id, childId, rowVersion),
        (result) =>
          syncProductCache(result, {
            resetDraft: false,
            message: "Đã gỡ ảnh khỏi sản phẩm."
          })
      );
    },
    [canWrite, stale, perform, api, id, syncProductCache]
  );

  const handleUploadImage = useCallback(
    (file: File) => api.upload(file, liveProductRef.current?.slug),
    [api]
  );

  const handleSaveImageDrawer = useCallback(
    async (body: ProductImageSaveData) => {
      const rowVersion = baseRowVersionRef.current;
      const editingImage = drawer?.kind === "image" ? drawer.row : undefined;
      if (!canWrite || stale || !rowVersion) return;

      await perform(
        async () => {
          const saved = editingImage?.id
            ? await api.patchImage(id, editingImage.id, {
                rowVersion,
                altText: body.altText,
                variantId: body.variantId
              })
            : await api.attach(id, {
                rowVersion,
                assetId: body.assetId,
                altText: body.altText,
                variantId: body.variantId
              });

          if (saved.id !== id || !saved.rowVersion) throw new ApiError(502, {});
          await syncProductCache(saved, { resetDraft: false });

          if (body.makeCover) {
            const targetId =
              editingImage?.id ??
              saved.media?.find((img) => img.assetId === body.assetId)?.id;
            const alreadyCover = saved.media?.find((img) => img.id === targetId)?.isCover;
            if (targetId && !alreadyCover) {
              try {
                return await api.setCover(id, targetId, saved.rowVersion);
              } catch (coverError) {
                setDrawer(null);
                throw coverError;
              }
            }
          }
          return saved;
        },
        async (finalProduct) => {
          await syncProductCache(finalProduct, {
            resetDraft: false,
            message: editingImage
              ? "Đã cập nhật ảnh sản phẩm."
              : "Đã gắn ảnh vào sản phẩm."
          });
          setDrawer(null);
        }
      );
    },
    [drawer, canWrite, stale, perform, api, id, syncProductCache]
  );

  const handleOpenAddVariant = useCallback(() => {
    if (busy.current || stale) return;
    setFailure(undefined);
    setDrawer({ kind: "new-variant" });
  }, [stale]);

  const handleOpenEditVariant = useCallback(
    (row: Variant) => {
      if (busy.current || stale || !row.id) return;
      void perform(
        () => api.variant(id, row.id!),
        (freshVariant) => {
          if (
            !freshVariant.id ||
            freshVariant.id !== row.id ||
            !freshVariant.rowVersion
          ) {
            throw new ApiError(502, {});
          }
          if (freshVariant.rowVersion !== row.rowVersion) {
            throw new ApiError(409, { code: "concurrency_conflict" });
          }
          setDrawer({ kind: "variant", row: freshVariant });
        }
      );
    },
    [stale, perform, api, id]
  );

  const handleSaveVariantDrawer = useCallback(
    async (body: VariantPatch) => {
      const editingVariant = drawer?.kind === "variant" ? drawer.row : undefined;
      if (!canWrite || stale) return;
      await perform(
        () => api.saveVariant(id, editingVariant?.id, body),
        async (result) => {
          await syncProductCache(result, {
            resetDraft: false,
            message: editingVariant
              ? result.variants?.length === 1
                ? "Đã cập nhật giá và mã."
                : "Đã cập nhật biến thể."
              : "Đã thêm biến thể mới."
          });
          setDrawer(null);
        }
      );
    },
    [drawer, canWrite, stale, perform, api, id, syncProductCache]
  );

  // Lifecycle transition handlers
  const handlePublish = useCallback(() => {
    const rowVersion = baseRowVersionRef.current;
    if (!canPublish || dirty || stale || !rowVersion) return;
    void perform(
      () => api.transition(id, "publish", { rowVersion }),
      (result) =>
        syncProductCache(result, {
          resetDraft: true,
          message: "Đã công khai sản phẩm.",
          justPublished: true
        })
    );
  }, [canPublish, dirty, stale, perform, api, id, syncProductCache]);

  const handleArchiveSave = useCallback(
    async (redirectTo?: string) => {
      const rowVersion = baseRowVersionRef.current;
      if (!canPublish || dirty || stale || !rowVersion) return;
      await perform(
        () =>
          api.transition(id, "archive", {
            rowVersion,
            ...(redirectTo && { redirectTo })
          }),
        async (result) => {
          await syncProductCache(result, {
            resetDraft: true,
            message: "Đã lưu trữ sản phẩm."
          });
          setDrawer(null);
        }
      );
    },
    [canPublish, dirty, stale, perform, api, id, syncProductCache]
  );

  const handleRestoreDraft = useCallback(() => {
    const rowVersion = baseRowVersionRef.current;
    if (!canPublish || dirty || stale || !rowVersion) return;
    setConfirmRestoreOpen(false);
    void perform(
      () => api.transition(id, "restore-draft", { rowVersion }),
      (result) =>
        syncProductCache(result, {
          resetDraft: true,
          message: "Đã khôi phục bản nháp."
        })
    );
  }, [canPublish, dirty, stale, perform, api, id, syncProductCache]);

  // Derived values for rendering (computed cleanly before early return? Hooks must run before early return!)
  const current = useMemo(
    () => (baseline ? { ...baseline, ...patch } : undefined),
    [baseline, patch]
  );

  const issues = useMemo(
    () =>
      liveProduct ? publishIssues(publicationErrors, liveProduct, allDefinitions) : [],
    [publicationErrors, liveProduct, allDefinitions]
  );

  const primaryVisible = useMemo(
    () =>
      liveProduct
        ? categories.data?.some(
            (row) =>
              row.id === liveProduct.primaryCategoryId && row.status === "visible"
          )
        : undefined,
    [categories.data, liveProduct]
  );

  const visibleProductAttrCount = useMemo(
    () =>
      baseline
        ? productDefinitions.filter(
            (def) =>
              def.isActive ||
              (baseline.attributes ?? []).some((val) => val.attributeId === def.id)
          ).length
        : 0,
    [productDefinitions, baseline]
  );

  const anchorItems = useMemo<SectionAnchorItem[]>(() => {
    if (!liveProduct || !current) return [];
    const issueTabs = new Set(issues.map((issue) => issue.tab));
    const mediaList = liveProduct.media ?? [];
    const cover = mediaList.find((img) => img.isCover);
    const hasMediaWarnings =
      !cover?.altText?.trim() ||
      mediaList.some((img) => getProductImageWarnings(img, mediaList).length > 0);
    const activeVariants = (liveProduct.variants ?? []).filter(
      (variant) => variant.status === "active"
    );
    const hasVariantPriceGap =
      activeVariants.length === 0 ||
      activeVariants.some((variant) => {
        const amount = Number(variant.priceVnd);
        return !Number.isSafeInteger(amount) || amount < 1 || amount > priceLimit;
      });
    const seoIncomplete =
      !current.seoTitle?.trim() ||
      (current.seoDescription?.length ?? 0) < 50 ||
      (current.seoDescription?.length ?? 0) > 160;
    const infoIncomplete =
      !current.name?.trim() ||
      !current.shortDescription?.trim() ||
      Number(liveProduct.descriptionWordCount ?? 0) < 150;

    const resolveDot = (tab: ProductTab, warnCondition: boolean): TabAlertTone | undefined => {
      if (issueTabs.has(tab)) return "bad";
      if (warnCondition) return "warn";
      return undefined;
    };

    return [
      {
        id: "section-info",
        label: "Thông tin",
        statusDot: resolveDot("information", infoIncomplete)
      },
      {
        id: "section-attributes",
        label: "Thuộc tính",
        count: definitions.data ? visibleProductAttrCount : undefined,
        statusDot: attrConflicts.length > 0 ? "bad" : resolveDot("attributes", false)
      },
      {
        id: "section-media",
        label: "Ảnh",
        count: mediaList.length,
        statusDot: resolveDot("images", hasMediaWarnings)
      },
      {
        id: "section-variants",
        label: liveProduct.variants?.length === 1 ? "Giá và mã" : "Biến thể & giá",
        count: liveProduct.variants?.length === 1 ? undefined : (liveProduct.variants?.length ?? 0),
        statusDot: resolveDot("variants", hasVariantPriceGap)
      },
      {
        id: "section-seo",
        label: "SEO",
        statusDot: resolveDot("seo", seoIncomplete)
      }
    ];
  }, [
    liveProduct,
    current,
    issues,
    definitions.data,
    visibleProductAttrCount,
    attrConflicts.length
  ]);

  const coverImage = useMemo(
    () =>
      liveProduct?.media?.find((img) => img.isCover) ?? liveProduct?.media?.[0],
    [liveProduct?.media]
  );

  const currentOgMediaId = current?.ogMediaId ?? "";
  const resolvedOgPreviewUrl = useMemo(() => {
    if (!currentOgMediaId) return coverImage?.url ?? null;
    if (ogAssetPreview?.id === currentOgMediaId) {
      return ogAssetPreview.url ?? undefined;
    }
    const matchingMedia = liveProduct?.media?.find(
      (img) => img.assetId === currentOgMediaId
    );
    return matchingMedia?.url ?? undefined;
  }, [currentOgMediaId, ogAssetPreview, liveProduct?.media, coverImage?.url]);

  const resolvedOgLabel = useMemo(() => {
    if (!currentOgMediaId) return undefined;
    if (ogAssetPreview?.id === currentOgMediaId) {
      return ogAssetPreview.label ?? undefined;
    }
    const matchingMedia = liveProduct?.media?.find(
      (img) => img.assetId === currentOgMediaId
    );
    return matchingMedia?.altText ?? undefined;
  }, [currentOgMediaId, ogAssetPreview, liveProduct?.media]);

  const materialName = useMemo(
    () =>
      materials.data?.find((row) => row.id === (current?.materialId ?? liveProduct?.materialId))
        ?.name ?? null,
    [materials.data, current?.materialId, liveProduct?.materialId]
  );

  const refsError = [types, categories, materials, artisans].find(
    (query) => query.isError
  )?.error;

  const variantStockMap = stockMapQuery.data?.get(id)?.variants;

  // Loading / Not found state
  if (!liveProduct || !baseline || !current) {
    return (
      <div className="space-y-4">
        <Link
          href={productRoute}
          className={buttonClassName({ variant: "outline", size: "sm" })}
        >
          ← Danh sách sản phẩm
        </Link>
        {productRead.isError ? (
          <div className="space-y-3">
            <h1 className="text-xl font-semibold text-[var(--fg)]">
              {productRead.error instanceof ApiError && productRead.error.status === 404
                ? "Không tìm thấy sản phẩm"
                : "Không tải được sản phẩm"}
            </h1>
            <FormErrorBanner
              error={productRead.error}
              onReload={() => {
                void productRead.refetch();
              }}
              reloadLabel="Thử tải lại"
            />
          </div>
        ) : (
          <InlineLoading label="Đang tải thông tin sản phẩm…" className="py-16" />
        )}
      </div>
    );
  }

  const statusBadge = resolveProductStatusBadge({
    status: liveProduct.status,
    soldOutAt: liveProduct.soldOutAt ?? null,
    isUniquePiece: Boolean(liveProduct.variants?.some((v) => v.isUniquePiece)),
    archivedRedirectPath: liveProduct.archivedRedirectPath ?? null
  });

  const publishFailedWithIssues =
    failure instanceof ApiError &&
    failure.code === "publish_requirements_not_met" &&
    issues.length > 0;
  const topError = validationError ?? (!drawer && !publishFailedWithIssues ? failure : undefined);
  const saveBlocked =
    !dirty ||
    pending ||
    stale ||
    !baseRowVersion ||
    attrConflicts.length > 0 ||
    attrUnverified ||
    (typeChanged && !confirmTypeChange);
  const saveBlockedReason = stale
    ? "Dữ liệu đã có phiên bản mới hơn, hãy tải lại trước khi lưu."
    : typeChanged && !confirmTypeChange
      ? "Hãy tick xác nhận đổi loại sản phẩm ở cột bên phải trước khi lưu."
      : attrConflicts.length > 0
        ? "Cần bỏ hoặc đối chiếu thuộc tính không tương thích trước khi lưu."
        : attrUnverified
          ? "Đang xác minh định nghĩa thuộc tính…"
          : undefined;
  const lifecycleDisabled = dirty || pending || stale || !baseRowVersion;
  const lifecycleDirtyHint = dirty
    ? "Lưu hoặc hủy thay đổi chưa lưu trước khi đổi trạng thái sản phẩm."
    : undefined;

  return (
    <div className="space-y-4 pb-10">
      <div className="group/row">
        <PageHeader
          backHref={productRoute}
          backLabel="Danh sách sản phẩm"
          title={liveProduct.name || "Chi tiết sản phẩm"}
          badge={<UiStatusBadge label={statusBadge.label} tone={statusBadge.tone} />}
          meta={
            <>
              {liveProduct.slug ? (
                <CopyableText
                  value={`/san-pham/${liveProduct.slug}`}
                  label="đường dẫn slug"
                  variant="inline-hover"
                  textClassName="font-mono text-[var(--fg-2)]"
                />
              ) : (
                <span className="font-mono text-[var(--faint)]">/san-pham/—</span>
              )}
              <span aria-hidden="true">·</span>
              {liveProduct.skuBase ? (
                <CopyableText
                  value={liveProduct.skuBase}
                  label="SKU gốc"
                  variant="code-badge"
                  size="xs"
                />
              ) : (
                <span className="font-mono text-[var(--faint)]">SKU gốc —</span>
              )}
              <span aria-hidden="true">·</span>
              <span>Cập nhật {formatShortDate(liveProduct.updatedAt)}</span>
              {liveProduct.archivedRedirectPath && (
                <>
                  <span aria-hidden="true">·</span>
                  <CopyableText
                    value={liveProduct.archivedRedirectPath}
                    label="đường dẫn chuyển hướng 301"
                    variant="inline-hover"
                    displayText={`301 → ${liveProduct.archivedRedirectPath}`}
                    textClassName="font-mono text-[var(--primary-ink)]"
                  />
                </>
              )}
            </>
          }
        actions={
          <>
            {canPublish && liveProduct.status === "draft" && (
              <Button
                variant="outline"
                size="md"
                disabled={lifecycleDisabled}
                title={lifecycleDirtyHint}
                onClick={handlePublish}
              >
                <Globe size={14} aria-hidden="true" />
                <span>Công khai</span>
              </Button>
            )}
            {canPublish && liveProduct.status !== "archived" && (
              <Button
                variant="outline"
                size="md"
                disabled={lifecycleDisabled}
                title={lifecycleDirtyHint}
                onClick={() => {
                  setFailure(undefined);
                  setDrawer({ kind: "archive" });
                }}
              >
                <Archive size={14} aria-hidden="true" />
                <span>Lưu trữ</span>
              </Button>
            )}
            {canPublish && liveProduct.status === "archived" && (
              <Button
                variant="outline"
                size="md"
                disabled={lifecycleDisabled}
                title={lifecycleDirtyHint}
                onClick={() => setConfirmRestoreOpen(true)}
              >
                <RotateCcw size={14} aria-hidden="true" />
                <span>Khôi phục bản nháp</span>
              </Button>
            )}

            {canWrite && dirty && (
              <Button
                variant="ghost"
                size="md"
                disabled={pending}
                onClick={() => setConfirmDiscardOpen(true)}
              >
                Hủy thay đổi
              </Button>
            )}

            {canWrite && (
              <Button
                variant="primary"
                size="md"
                disabled={saveBlocked}
                title={saveBlockedReason}
                onClick={() => void handleSaveDraft()}
              >
                {savingDraft ? (
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Save size={14} aria-hidden="true" />
                )}
                <span>{savingDraft ? "Đang lưu…" : "Lưu thay đổi"}</span>
              </Button>
            )}
          </>
        }
        />
      </div>

      {justPublished && <ThinDescriptionNote product={liveProduct} />}

      {productRead.isError && (
        <FormErrorBanner
          error={productRead.error}
          onReload={() => {
            void productRead.refetch();
          }}
          reloadLabel="Thử tải lại"
        />
      )}

      {!baseRowVersion && (
        <Alert tone="bad" role="alert">
          Không nhận được phiên bản sản phẩm. Hãy tải lại trang trước khi chỉnh sửa.
        </Alert>
      )}

      {Boolean(topError) && (
        <FormErrorBanner
          error={topError}
          title={stale ? "Xung đột phiên bản dữ liệu" : undefined}
          onReload={stale ? requestReload : undefined}
          reloadLabel="Bỏ thay đổi và tải phiên bản mới"
        />
      )}

      {stale && !topError && (
        <Alert
          tone="bad"
          role="alert"
          title="Dữ liệu đã được cập nhật từ phiên làm việc khác"
          action={
            <Button variant="outline" size="sm" disabled={pending} onClick={requestReload}>
              Bỏ thay đổi và tải phiên bản mới
            </Button>
          }
        >
          Thay đổi chưa lưu của bạn vẫn đang được giữ lại để đối chiếu trước khi tải bản mới.
        </Alert>
      )}

      <SectionAnchorBar
        items={anchorItems}
        activeId={activeSection}
        onSelect={(sectionId) => scrollToSection(sectionId)}
      />

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <ProductInformation
            productId={liveProduct.id!}
            name={current.name ?? ""}
            slug={current.slug ?? ""}
            subtitle={current.subtitle ?? ""}
            originNote={current.originNote ?? ""}
            shortDescription={current.shortDescription ?? ""}
            baselineDescriptionHtml={baseline.descriptionHtml}
            baselineDescriptionJson={baseline.descriptionJson}
            baselineCareHtml={baseline.careHtml}
            relatedProductIds={current.relatedProductIds ?? []}
            editorResetKey={editorResetKey}
            readOnly={!canWrite || stale}
            pending={pending}
            error={topError}
            onTextChange={handleInfoTextChange}
            onDescriptionChange={handleDescriptionChange}
            onCareChange={handleCareChange}
            onRelatedChange={handleRelatedChange}
          />

          <ProductAttributesSection
            definitions={productDefinitions}
            displayedDefinitions={displayedProductDefinitions}
            original={baseline.attributes ?? []}
            changes={cleanAttrChanges}
            conflicts={attrConflicts}
            unverified={attrUnverified}
            typeChanged={typeChanged}
            definitionsReady={Boolean(definitions.data)}
            definitionsPending={definitions.isPending}
            definitionsError={definitions.isError ? definitions.error : undefined}
            onRetryDefinitions={handleRetryDefinitions}
            readOnly={!canWrite || stale}
            pending={pending}
            error={topError}
            onChangeAttribute={handleAttributeChange}
            onDiscardConflicts={handleDiscardAttrConflicts}
          />

          <ProductImages
            product={liveProduct}
            editable={canWrite}
            disabled={pending || stale || !baseRowVersion}
            onAttach={handleOpenAttach}
            onEdit={handleOpenEditImage}
            onCover={handleSetCover}
            onOrder={handleOrderImages}
            onRemove={handleRemoveImage}
          />

          <ProductVariantsSection
            variants={liveProduct.variants ?? []}
            qrProduct={{ id, name: liveProduct.name }}
            productSlug={liveProduct.slug ?? undefined}
            definitions={variantDefinitions}
            definitionsReady={Boolean(definitions.data)}
            definitionsError={definitions.isError ? definitions.error : undefined}
            onRetryDefinitions={handleRetryDefinitions}
            canReadInventory={canReadInventory}
            variantStockMap={variantStockMap}
            stockLoading={stockMapQuery.isPending}
            editable={canWrite}
            canPrice={canPrice}
            disabled={pending || stale || !baseRowVersion}
            onAdd={handleOpenAddVariant}
            onEdit={handleOpenEditVariant}
          />

          <ProductSeoSection
            liveProduct={liveProduct}
            seoTitle={current.seoTitle ?? ""}
            seoDescription={current.seoDescription ?? ""}
            focusKeyword={current.focusKeyword ?? ""}
            canonicalUrl={current.canonicalUrl ?? ""}
            seoKeepAfterSold={Boolean(current.seoKeepAfterSold)}
            robotsNoindex={Boolean(current.robotsNoindex)}
            baselineRobotsNoindex={Boolean(baseline.robotsNoindex)}
            noindexReason={patch.noindexReason ?? ""}
            ogMediaId={currentOgMediaId}
            ogMediaLabel={resolvedOgLabel}
            ogMediaUrl={currentOgMediaId ? resolvedOgPreviewUrl : undefined}
            currentName={current.name ?? ""}
            currentShortDescription={current.shortDescription ?? ""}
            readOnly={!canWrite || stale}
            pending={pending}
            error={topError}
            onTextChange={handleSeoTextChange}
            onKeepAfterSoldChange={handleKeepAfterSoldChange}
            onRobotsNoindexChange={handleRobotsNoindexChange}
            onOgMediaChange={handleOgMediaChange}
          />
        </div>

        <aside className="min-w-0 space-y-4 xl:sticky xl:top-20">
          <ProductClassificationCard
            status={liveProduct.status}
            productTypeId={current.productTypeId ?? ""}
            typeChanged={typeChanged}
            confirmTypeChange={confirmTypeChange}
            primaryCategoryId={current.primaryCategoryId ?? ""}
            categoryIds={current.categoryIds ?? []}
            materialId={current.materialId ?? ""}
            artisanId={current.artisanId ?? ""}
            isFeatured={Boolean(current.isFeatured)}
            types={types.data ?? []}
            categories={categories.data ?? []}
            materials={materials.data ?? []}
            artisans={artisans.data ?? []}
            typesPending={types.isPending}
            categoriesPending={categories.isPending}
            materialsPending={materials.isPending}
            artisansPending={artisans.isPending}
            refsError={refsError}
            onRetryRefs={handleRetryRefs}
            readOnly={!canWrite || stale}
            pending={pending}
            error={topError}
            onTypeChange={handleTypeChange}
            onConfirmTypeChange={setConfirmTypeChange}
            onPrimaryCategoryChange={handlePrimaryCategoryChange}
            onToggleCategory={handleToggleCategory}
            onMaterialChange={handleMaterialChange}
            onArtisanChange={handleArtisanChange}
            onFeaturedChange={handleFeaturedChange}
          />

          <PublicationChecklist
            product={liveProduct}
            definitions={definitions.data}
            primaryVisible={primaryVisible}
            issues={issues}
            inspect={inspectTab}
            dirty={dirty}
          />

          <SeoPageCheckPanel
            variant="rail"
            entityType="product"
            entityId={liveProduct.id}
            rowVersion={liveProduct.rowVersion}
            livePreview={{
              title: current.seoTitle || current.name,
              description: current.seoDescription || current.shortDescription,
              path: current.slug ? `/san-pham/${current.slug}` : undefined,
              imageUrl: resolvedOgPreviewUrl,
              imageAlt: coverImage?.altText || current.name,
              ogType: "product"
            }}
          />
        </aside>
      </div>

      {canWrite && (dirty || stale) && (
        <div
          role="region"
          aria-label="Thanh lưu thay đổi nhanh"
          className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-[var(--primary-border)] bg-[var(--bg)]/95 px-4 py-2.5 shadow-[var(--shadow-popover)] backdrop-blur-[4px]"
        >
          <p className="flex items-center gap-2 text-[13px] font-medium text-[var(--fg)]">
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 rounded-full bg-[var(--warn)]"
            />
            <span>
              {stale
                ? "Phiên bản sản phẩm đã cũ — tải bản mới trước khi lưu."
                : "Bạn có thay đổi chưa lưu trong biểu mẫu."}
            </span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {stale ? (
              <Button variant="outline" size="sm" disabled={pending} onClick={requestReload}>
                Bỏ thay đổi và tải phiên bản mới
              </Button>
            ) : (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={pending}
                  onClick={() => setConfirmDiscardOpen(true)}
                >
                  Hủy thay đổi
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={saveBlocked}
                  title={saveBlockedReason}
                  onClick={() => void handleSaveDraft()}
                >
                  {savingDraft ? (
                    <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Check size={13} aria-hidden="true" />
                  )}
                  <span>{savingDraft ? "Đang lưu…" : "Lưu thay đổi"}</span>
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {(drawer?.kind === "attach" || drawer?.kind === "image") && (
        <ProductImageDrawer
          key={drawer.kind === "image" ? `img-${drawer.row.id}` : "img-new"}
          open
          onOpenChange={(open) => {
            if (!open) setDrawer(null);
          }}
          product={liveProduct}
          image={drawer.kind === "image" ? drawer.row : undefined}
          materialName={materialName}
          pending={pending}
          stale={stale}
          failure={failure}
          onDiscardAndReload={requestReload}
          upload={handleUploadImage}
          save={handleSaveImageDrawer}
        />
      )}

      {(drawer?.kind === "new-variant" || drawer?.kind === "variant") && (
        <VariantDrawer
          key={drawer.kind === "variant" ? `var-${drawer.row.id}` : "var-new"}
          open
          onOpenChange={(open) => {
            if (!open) setDrawer(null);
          }}
          variant={drawer.kind === "variant" ? drawer.row : undefined}
          single={drawer.kind === "variant" && liveProduct.variants?.length === 1}
          rowVersion={
            drawer.kind === "variant" ? drawer.row.rowVersion! : baseRowVersion
          }
          canPrice={canPrice}
          owner={isOwner}
          canEnableUniquePiece={canEnableUniquePiece}
          definitions={variantDefinitions}
          pending={pending}
          stale={stale}
          failure={failure}
          onDiscardAndReload={requestReload}
          save={handleSaveVariantDrawer}
        />
      )}

      {drawer?.kind === "archive" && (
        <ArchiveModal
          open
          onOpenChange={(open) => {
            if (!open) setDrawer(null);
          }}
          product={liveProduct}
          pending={pending}
          stale={stale}
          failure={failure}
          onDiscardAndReload={requestReload}
          save={handleArchiveSave}
        />
      )}

      <ConfirmDialog
        open={confirmDiscardOpen}
        onOpenChange={setConfirmDiscardOpen}
        title="Hủy các thay đổi chưa lưu?"
        description="Mọi chỉnh sửa chưa lưu trong thông tin cơ bản, thuộc tính, phân loại và SEO sẽ được hoàn tác về phiên bản đã lưu gần nhất."
        confirmLabel="Hủy thay đổi"
        tone="danger"
        busy={pending}
        onConfirm={executeDiscardDraft}
      />

      <ConfirmDialog
        open={confirmReloadOpen}
        onOpenChange={setConfirmReloadOpen}
        title="Bỏ thay đổi và tải phiên bản mới?"
        description="Các thay đổi chưa lưu trong biểu mẫu hiện tại sẽ bị bỏ để tải dữ liệu mới nhất từ hệ thống."
        confirmLabel="Tải phiên bản mới"
        tone="danger"
        busy={pending}
        onConfirm={executeReload}
      />

      <ConfirmDialog
        open={confirmRestoreOpen}
        onOpenChange={setConfirmRestoreOpen}
        title="Khôi phục sản phẩm về bản nháp?"
        description="Sản phẩm sẽ chuyển từ Lưu trữ về Bản nháp để tiếp tục chỉnh sửa. Đường dẫn công khai vẫn chưa hiển thị cho đến khi bạn công khai lại."
        confirmLabel="Khôi phục bản nháp"
        busy={pending}
        onConfirm={handleRestoreDraft}
      />
    </div>
  );
}
