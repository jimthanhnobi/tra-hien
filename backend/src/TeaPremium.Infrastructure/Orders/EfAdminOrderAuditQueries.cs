using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Orders;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Orders;

public sealed class EfAdminOrderAuditQueries(AppDbContext db) : IAdminOrderAuditQueries
{
    public async Task<CatalogPage<AdminOrderAuditEntry>> ListAsync(ListAdminOrderAudit query, CancellationToken ct)
    {
        var audit = db.AuditLogs.AsNoTracking()
            .Where(x => x.EntityType == "sales.orders" && x.EntityId == query.OrderId);
        var count = await audit.LongCountAsync(ct);
        var rows = await audit.OrderByDescending(x => x.OccurredAt).ThenByDescending(x => x.Id)
            .Skip((query.Page - 1) * query.PageSize).Take(query.PageSize)
            .Select(x => new
            {
                x.Id,
                x.OccurredAt,
                x.ActorType,
                x.ActorId,
                x.Action,
                x.Changes,
                StaffName = x.ActorType == "staff"
                    ? db.Users.Where(u => u.Id == x.ActorId).Select(u => u.DisplayName).FirstOrDefault()
                    : null
            })
            .ToArrayAsync(ct);

        return new(rows.Select(x => new AdminOrderAuditEntry(
            x.Id, new DateTimeOffset(x.OccurredAt, TimeSpan.Zero), x.ActorType,
            x.ActorType == "staff" ? x.ActorId : null, x.Action, ReadChanges(x.Changes),
            "sales.orders", query.OrderId, null, x.StaffName)).ToArray(),
            query.Page, query.PageSize, count);
    }

    internal static List<AdminOrderAuditChange> ReadChanges(string json)
    {
        try
        {
            using var document = JsonDocument.Parse(json, new JsonDocumentOptions { AllowDuplicateProperties = false });
            return ProjectChanges(document.RootElement);
        }
        catch (JsonException)
        {
            return [];
        }
    }

    private static List<AdminOrderAuditChange> ProjectChanges(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object) return [];

        var changes = new List<AdminOrderAuditChange>();
        foreach (var field in root.EnumerateObject())
        {
            if (field.Value.ValueKind != JsonValueKind.Object) continue;
            var before = SafeValue(field.Name, field.Value, "before");
            var after = SafeValue(field.Name, field.Value, "after");
            if (before is not null || after is not null)
                changes.Add(new(field.Name, before, after));
        }
        return changes;
    }

    private static string? SafeValue(string field, JsonElement change, string side)
    {
        if (!change.TryGetProperty(side, out var value)) return null;

        // Historical rows are data, not a trusted JSON response. Validate the field and value independently.
        if (value.ValueKind == JsonValueKind.String)
        {
            var valueText = value.GetString();
            return field switch
            {
                "code" when OrderCode.IsValid(valueText) => valueText,
                "origin" when OrderOrigin.IsValid(valueText) => valueText,
                "sales_channel" when SalesChannel.IsValid(valueText) => valueText,
                "status" when OrderStatus.IsValid(valueText) => valueText,
                "payment_method" when OrderPaymentMethod.IsValid(valueText) => valueText,
                "payment_status" when OrderPaymentStatus.IsValid(valueText) => valueText,
                "payment_due_at" or "placed_at" or "confirmed_at" or "shipped_at" or "delivered_at"
                    or "failed_at" or "cancelled_at" or "created_at" or "updated_at"
                    when value.TryGetDateTimeOffset(out var date) => date.ToString("O", CultureInfo.InvariantCulture),
                _ => null
            };
        }

        if (field is "subtotal_vnd" or "discount_vnd" or "shipping_fee_vnd" or "total_vnd"
            && value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out var amount) && amount >= 0)
            return amount.ToString(CultureInfo.InvariantCulture);

        if (field is "is_first_purchase" or "is_backfilled" && value.ValueKind is JsonValueKind.True or JsonValueKind.False)
            return value.ValueKind == JsonValueKind.True ? "true" : "false";

        return null;
    }
}
