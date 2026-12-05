using Microsoft.EntityFrameworkCore;
using Npgsql;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Catalog;

namespace TeaPremium.Infrastructure.Content;

internal static class ContentRules
{
    internal static readonly Error Missing = new("not_found", "Không tìm thấy nội dung.", ErrorType.NotFound);
    internal static readonly Error Stale = new("concurrency_conflict", "Dữ liệu đã thay đổi. Hãy tải lại.", ErrorType.Conflict);
    internal static readonly Error Forbidden = new("forbidden", "Bạn chưa có quyền thực hiện thao tác này.", ErrorType.Forbidden);
    internal static readonly Error InvalidState = new("invalid_status_transition", "Không thể thực hiện thao tác ở trạng thái này.", ErrorType.Conflict);
    internal static readonly Error RedirectConflict = new("redirect_conflict", "Đường dẫn đã dùng hoặc tạo chuỗi chuyển hướng.", ErrorType.Conflict);
    internal static readonly string[] Kinds = ["about", "policy_return", "policy_shipping", "policy_payment", "policy_privacy", "terms", "custom"];
    internal static readonly string[] TargetTypes = ["product", "material", "artisan", "category", "product_type"];

    internal static Error Bad(string field) => new("validation_failed", "Thông tin nội dung không hợp lệ.", ErrorType.Validation,
        new Dictionary<string, string[]> { [field] = ["Giá trị không hợp lệ."] });

    internal static Error Publication(IEnumerable<string> fields) => new("publish_requirements_not_met",
        "Nội dung chưa đủ điều kiện xuất bản.", ErrorType.BusinessRule,
        fields.ToDictionary(x => x, _ => (string[])["Cần bổ sung hoặc sửa trường này trước khi xuất bản."], StringComparer.Ordinal));

    internal static bool ValidPage(int page, int size) => page is >= 1 and <= 10_000 && size is >= 1 and <= 100;
    internal static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
    internal static bool OptionalText(string? value, int max) => value is null ||
        (value.EnumerateRunes().Count() <= max && !value.Any(c => char.IsControl(c) && c is not ('\n' or '\r' or '\t')));
    internal static bool RequiredText(string? value, int max) => value is not null && !string.IsNullOrWhiteSpace(value) && OptionalText(value, max);
    internal static bool Slug(string? value) => TaxonomyRules.ValidSlug(value);
    internal static bool Canonical(string? value) => value is null || (value.Length <= 240 && RedirectPath(value));
    private static bool RedirectPath(string value) => ContentRouting.CanonicalPath(value) ||
        (Uri.TryCreate(value, UriKind.Absolute, out var uri) && uri.Scheme == "https" && uri.UserInfo.Length == 0 &&
            uri.Query.Length == 0 && uri.Fragment.Length == 0 && !value.Contains('\\') && !value.Any(char.IsControl));
    internal static PostgresException? Postgres(Exception ex) => ex as PostgresException ?? ex.InnerException as PostgresException;

    internal static Error? CheckVersion(string? supplied, uint current) =>
        !CatalogVersions.TryDecode(supplied, out var expected) ? Bad("rowVersion") : expected != current ? Stale : null;

    internal static async Task<Result<T>> Execute<T>(IUnitOfWork work, Func<CancellationToken, Task<Result<T>>> operation, CancellationToken ct)
    {
        try { return await work.ExecuteAsync(operation, ct); }
        catch (ContentWriteException ex) { return Result.Failure<T>(ex.Error); }
        catch (DbUpdateConcurrencyException) { return Result.Failure<T>(Stale); }
        catch (DbUpdateException ex) when (Postgres(ex) is { SqlState: PostgresErrorCodes.UniqueViolation } pg)
        {
            var (code, field) = pg.ConstraintName switch
            {
                "ux_pages_kind" => ("kind_exists", "kind"),
                "ux_authors_staff_id" => ("author_staff_already_linked", "staffId"),
                _ => ("slug_exists", "slug")
            };
            return Result.Failure<T>(new(code, "Giá trị đã tồn tại.", ErrorType.Conflict,
                new Dictionary<string, string[]> { [field] = ["Giá trị đã tồn tại."] }));
        }
        catch (DbUpdateException ex) when (Postgres(ex)?.SqlState == PostgresErrorCodes.ForeignKeyViolation)
        {
            return Result.Failure<T>(Stale);
        }
    }
}

internal sealed class ContentWriteException(Error error) : Exception(error.Message)
{
    internal Error Error { get; } = error;
}
