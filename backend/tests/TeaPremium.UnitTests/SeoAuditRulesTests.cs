using TeaPremium.Application.Seo;

namespace TeaPremium.UnitTests;

public sealed class SeoAuditRulesTests
{
    [Fact]
    public void AllSixNewWarningCodesHaveNonEmptyVietnameseLabelsAndKeepDuplicateDescription()
    {
        Assert.Equal("duplicate_description", SeoAuditCodes.DuplicateDescription);
        var newCodes = new[]
        {
            SeoAuditCodes.DuplicateMetaDescription,
            SeoAuditCodes.ContentBelowRecommendedWords,
            SeoAuditCodes.MissingProductCareGuide,
            SeoAuditCodes.MissingProductMaterial,
            SeoAuditCodes.MissingProductArtisan,
            SeoAuditCodes.MissingFocusKeyword
        };

        foreach (var code in newCodes)
        {
            var label = SeoAuditCodes.Label(code);
            Assert.False(string.IsNullOrWhiteSpace(label));
            Assert.NotEqual(code, label);
        }
    }

    [Fact]
    public void FindDuplicateMetaDescriptionsOnlyFlagsIndexableNonEmptyPagesAsWarningMinusEight()
    {
        var id1 = Guid.CreateVersion7();
        var id2 = Guid.CreateVersion7();
        var id3 = Guid.CreateVersion7();
        var id4 = Guid.CreateVersion7();
        var id5 = Guid.CreateVersion7();
        var id6 = Guid.CreateVersion7();

        var candidates = new[]
        {
            // Two indexable pages sharing same meta description after whitespace/case normalization -> flagged as Warning
            new SeoMetaDescriptionCandidate(SeoPageTypes.Product, id1, "/san-pham/am-a", "Ấm A", true, "  Mô tả chuẩn SEO cho ấm tử sa nguyên khoáng.  "),
            new SeoMetaDescriptionCandidate(SeoPageTypes.Category, id2, "/danh-muc/am-b", "Ấm B", true, "mô tả chuẩn seo cho   ấm tử sa nguyên khoáng."),
            // Non-indexable page sharing the exact same meta description -> MUST NOT be flagged (Decision 3)
            new SeoMetaDescriptionCandidate(SeoPageTypes.Product, id3, "/san-pham/am-noindex", "Ấm Noindex", false, "Mô tả chuẩn SEO cho ấm tử sa nguyên khoáng."),
            // Two indexable pages with empty/whitespace descriptions -> MUST NOT be flagged (avoid double penalty with missing_description)
            new SeoMetaDescriptionCandidate(SeoPageTypes.Product, id4, "/san-pham/empty-1", "Empty 1", true, ""),
            new SeoMetaDescriptionCandidate(SeoPageTypes.Product, id5, "/san-pham/empty-2", "Empty 2", true, "   \t\n  "),
            // Unique indexable page -> MUST NOT be flagged
            new SeoMetaDescriptionCandidate(SeoPageTypes.Article, id6, "/kien-thuc/bai-1", "Bài 1", true, "Mô tả duy nhất cho bài viết kiến thức trà.")
        };

        var issues = SeoAuditRules.FindDuplicateMetaDescriptions(candidates);

        Assert.Equal(2, issues.Count);
        Assert.All(issues, i =>
        {
            Assert.Equal(SeoAuditLevels.Warning, i.Level);
            Assert.Equal(SeoAuditCodes.DuplicateMetaDescription, i.Code);
        });
        Assert.Contains(issues, i => i.EntityId == id1 && i.Detail!.Contains("/danh-muc/am-b", StringComparison.Ordinal));
        Assert.Contains(issues, i => i.EntityId == id2 && i.Detail!.Contains("/san-pham/am-a", StringComparison.Ordinal));
        Assert.DoesNotContain(issues, i => i.EntityId == id3);
        Assert.DoesNotContain(issues, i => i.EntityId == id4 || i.EntityId == id5 || i.EntityId == id6);

        // Warning penalty = -8 points per Decision 3
        Assert.Equal(92, SeoAuditScoring.ComputeScore([issues[0]]));
    }

    [Fact]
    public void FindDuplicateMetaDescriptionsCapsPeerListToThreePaths()
    {
        var candidates = Enumerable.Range(1, 5)
            .Select(i => new SeoMetaDescriptionCandidate(
                SeoPageTypes.Product,
                Guid.CreateVersion7(),
                $"/san-pham/dup-{i}",
                $"Dup {i}",
                true,
                "Mô tả giống nhau trên cả năm trang sản phẩm."))
            .ToArray();

        var issues = SeoAuditRules.FindDuplicateMetaDescriptions(candidates);
        Assert.Equal(5, issues.Count);
        foreach (var issue in issues)
        {
            Assert.NotNull(issue.Detail);
            var peerPaths = issue.Detail!["Trùng với: ".Length..].Split(", ", StringSplitOptions.RemoveEmptyEntries);
            Assert.Equal(3, peerPaths.Length);
        }
    }

    [Fact]
    public void ResolveProductTitleMatchesStorefrontCapacityAndBrandDeduplicationRules()
    {
        Assert.Equal("180ml", SeoAuditRules.FormatCapacity(180m, "ml"));
        Assert.Equal("180.5ml", SeoAuditRules.FormatCapacity(180.5000m, " ml "));
        Assert.Equal("150ml", SeoAuditRules.FormatCapacity(150m, null));
        Assert.Equal("100g", SeoAuditRules.FormatCapacity(100m, "g"));

        // Standard fallback: {name} – {material} {capacity} | {brand}
        Assert.Equal(
            "Ấm Văn Lộ – Chu Nê 180ml | Trà Hiên",
            SeoAuditRules.ResolveProductTitle(null, "Ấm Văn Lộ", "Chu Nê", "180ml", "Trà Hiên"));

        // Capacity only (no material)
        Assert.Equal(
            "Ấm Văn Lộ – 180ml | Trà Hiên",
            SeoAuditRules.ResolveProductTitle(null, "Ấm Văn Lộ", null, "180ml", "Trà Hiên"));

        // Prevent duplicate brand case-insensitively (matches storefront metadata.ts:46)
        Assert.Equal(
            "Ấm trà hiên – Chu Nê 180ml",
            SeoAuditRules.ResolveProductTitle(null, "Ấm trà hiên", "Chu Nê", "180ml", "Trà Hiên"));

        // Explicit seoTitle wins untouched
        Assert.Equal(
            "Tiêu đề tùy chỉnh",
            SeoAuditRules.ResolveProductTitle("  Tiêu đề tùy chỉnh  ", "Ấm Văn Lộ", "Chu Nê", "180ml", "Trà Hiên"));

        // Drops brand when total > 60 text elements
        var longName = "Ấm Tử Sa Nghi Hưng Thạch Biều Nguyên Khoáng Thủ Công Tuyển Chọn";
        var resolved = SeoAuditRules.ResolveProductTitle(null, longName, "Chu Nê", "180ml", "Trà Hiên");
        Assert.DoesNotContain("| Trà Hiên", resolved, StringComparison.Ordinal);
        Assert.True(SeoAuditScoring.TextElementLength(resolved) <= 60);
    }
}
