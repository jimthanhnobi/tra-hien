using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Audit;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Orders;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Audit;

public sealed partial class EfAuditLogQueries(AppDbContext db) : IAuditLogQueries
{
    private const string OrderEntity = "sales.orders";
    private const int MaxChanges = 60;

    public async Task<CatalogPage<AdminOrderAuditEntry>> ListAsync(ListAuditLog query, CancellationToken ct)
    {
        var audit = db.AuditLogs.AsNoTracking();
        if (query.EntityType is not null) audit = audit.Where(x => x.EntityType == query.EntityType);
        if (query.EntityId is not null) audit = audit.Where(x => x.EntityId == query.EntityId);
        if (query.ActorId is not null) audit = audit.Where(x => x.ActorType == "staff" && x.ActorId == query.ActorId);
        foreach (var module in query.HiddenModules)
        {
            var prefix = module + ".";
            audit = audit.Where(x => !x.EntityType.StartsWith(prefix));
        }

        if (query.From is { } from)
        {
            var fromUtc = BusinessCalendar.ToUtc(from, TimeOnly.MinValue).UtcDateTime;
            audit = audit.Where(x => x.OccurredAt >= fromUtc);
        }

        if (query.To is { } to)
        {
            var toUtc = BusinessCalendar.ToUtc(to, TimeOnly.MinValue).UtcDateTime;
            audit = audit.Where(x => x.OccurredAt < toUtc);
        }

        var count = await audit.LongCountAsync(ct);
        var rows = await (
            from x in audit
            join staff in db.Users.AsNoTracking() on x.ActorId equals (Guid?)staff.Id into staffRows
            from staff in staffRows.DefaultIfEmpty()
            orderby x.OccurredAt descending, x.Id descending
            select new { Row = x, StaffName = x.ActorType == "staff" && staff != null ? staff.DisplayName : null })
            .Skip((query.Page - 1) * query.PageSize).Take(query.PageSize)
            .ToArrayAsync(ct);

        return new(rows.Select(x => new AdminOrderAuditEntry(
            x.Row.Id,
            new DateTimeOffset(x.Row.OccurredAt, TimeSpan.Zero),
            x.Row.ActorType,
            x.Row.ActorType == "staff" ? x.Row.ActorId : null,
            x.Row.Action,
            x.Row.EntityType == OrderEntity
                ? EfAdminOrderAuditQueries.ReadChanges(x.Row.Changes)
                : ReadChanges(x.Row.Changes, query.IncludeCosts),
            x.Row.EntityType,
            x.Row.EntityId,
            x.Row.EntityKey,
            x.StaffName)).ToArray(),
            query.Page, query.PageSize, count);
    }

    internal static IReadOnlyList<AdminOrderAuditChange> ReadChanges(string json, bool includeCosts)
    {
        try
        {
            using var document = JsonDocument.Parse(json, new JsonDocumentOptions { AllowDuplicateProperties = false });
            if (document.RootElement.ValueKind != JsonValueKind.Object) return [];

            var changes = new List<AdminOrderAuditChange>();
            if (IsBeforeAfter(document.RootElement))
            {
                // Some records keep the whole old and new state side by side, for example a stocktake count.
                AddFields(changes, "", Side(document.RootElement, "before"), Side(document.RootElement, "after"), includeCosts);
                return changes.Take(MaxChanges).ToArray();
            }

            foreach (var field in document.RootElement.EnumerateObject())
            {
                // Old values are data, not a trusted response: field names and values are both checked.
                if (field.Name is "reason_format" || !SafeToken().IsMatch(field.Name)) continue;
                if (IsBeforeAfter(field.Value))
                {
                    AddChanges(changes, field.Name, Side(field.Value, "before"), Side(field.Value, "after"), includeCosts);
                }
                else
                {
                    AddChanges(changes, field.Name, null, field.Value, includeCosts);
                }
            }

            return changes.Take(MaxChanges).ToArray();
        }
        catch (JsonException)
        {
            return [];
        }
    }

    private static bool IsBeforeAfter(JsonElement value)
        => value.ValueKind == JsonValueKind.Object
            && value.EnumerateObject().Any()
            && value.EnumerateObject().All(x => x.Name is "before" or "after");

    private static JsonElement? Side(JsonElement change, string side)
        => change.TryGetProperty(side, out var value) ? value : null;

    // A JSON setting is shown as one line per leaf, for example value.min.
    private static void AddChanges(
        List<AdminOrderAuditChange> changes, string field, JsonElement? before, JsonElement? after, bool includeCosts)
    {
        if (field.Length <= 80 && AddFields(changes, field + ".", before, after, includeCosts)) return;

        var hidden = !includeCosts && field.Contains("cost", StringComparison.Ordinal);
        var (left, right) = (Text(before, hidden), Text(after, hidden));
        if (left is not null || right is not null)
        {
            changes.Add(new(field, left, right));
        }
    }

    private static bool AddFields(
        List<AdminOrderAuditChange> changes, string prefix, JsonElement? before, JsonElement? after, bool includeCosts)
    {
        var names = new[] { before, after }
            .Where(x => x is { ValueKind: JsonValueKind.Object })
            .SelectMany(x => x!.Value.EnumerateObject().Select(p => p.Name))
            .Distinct(StringComparer.Ordinal)
            .ToArray();
        foreach (var name in names.Where(x => SafeToken().IsMatch(x)))
        {
            AddChanges(changes, prefix + name, Child(before, name), Child(after, name), includeCosts);
        }

        return names.Length > 0;
    }

    private static JsonElement? Child(JsonElement? parent, string name)
        => parent is { ValueKind: JsonValueKind.Object } value && value.TryGetProperty(name, out var child) ? child : null;

    private static string? Text(JsonElement? element, bool hidden)
    {
        if (element is not { } value || value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined) return null;
        if (hidden) return AuditValuePolicy.Redacted;
        return value.ValueKind switch
        {
            JsonValueKind.True => "true",
            JsonValueKind.False => "false",
            JsonValueKind.Number => value.GetRawText(),
            JsonValueKind.String => SafeText(value),
            JsonValueKind.Array when value.EnumerateArray().All(x => x.ValueKind == JsonValueKind.String) =>
                value.GetArrayLength() == 0 ? null : JoinSafe(value),
            _ => AuditValuePolicy.Redacted
        };
    }

    private static string JoinSafe(JsonElement array)
    {
        var parts = array.EnumerateArray().Take(20).Select(SafeText).ToArray();
        return parts.Contains(AuditValuePolicy.Redacted) ? AuditValuePolicy.Redacted : string.Join(", ", parts);
    }

    private static string SafeText(JsonElement value)
    {
        if (value.TryGetGuid(out var id)) return id.ToString("D");
        if (value.TryGetDateTimeOffset(out var date)) return date.ToString("O", CultureInfo.InvariantCulture);
        var text = value.GetString()!;
        // Codes and enum values only. A long run of digits could be a phone or account number.
        return SafeToken().IsMatch(text) && !LongDigits().IsMatch(text) ? text : AuditValuePolicy.Redacted;
    }

    [GeneratedRegex("^[A-Za-z0-9#][A-Za-z0-9_.-]{0,39}$", RegexOptions.CultureInvariant)]
    private static partial Regex SafeToken();

    [GeneratedRegex("[0-9]{8}", RegexOptions.CultureInvariant)]
    private static partial Regex LongDigits();
}
