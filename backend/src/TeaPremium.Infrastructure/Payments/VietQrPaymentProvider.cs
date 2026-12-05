using System.Text.Json;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Settings;
using TeaPremium.Domain.Orders;

namespace TeaPremium.Infrastructure.Payments;

public sealed class EfStorePaymentSettingsRead(ISettingsStore settingsStore) : IStorePaymentSettingsRead
{
    public async Task<StorePaymentSettingsSnapshot> GetPaymentSettingsAsync(CancellationToken ct)
    {
        var values = await settingsStore.ReadAsync("payment", forUpdate: false, ct);
        var methods = ParseMethodsEnabled(values);
        var bank = ParseBankConfig(values);
        return new StorePaymentSettingsSnapshot(methods, bank);
    }

    private static HashSet<string> ParseMethodsEnabled(IReadOnlyDictionary<string, string> values)
    {
        var raw = values.TryGetValue("payment.methods_enabled", out var stored)
            ? stored
            : SettingsCatalog.Defaults["payment.methods_enabled"];

        var result = new HashSet<string>(StringComparer.Ordinal);
        try
        {
            using var doc = JsonDocument.Parse(raw);
            if (doc.RootElement.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in doc.RootElement.EnumerateArray())
                {
                    if (item.ValueKind == JsonValueKind.String
                        && item.GetString() is { } method
                        && OrderPaymentMethod.IsValid(method))
                    {
                        result.Add(method);
                    }
                }
            }
        }
        catch (JsonException)
        {
            // Fail closed on corrupted setting JSON.
        }

        return result;
    }

    private static PaymentBankConfig? ParseBankConfig(IReadOnlyDictionary<string, string> values)
    {
        if (!values.TryGetValue("payment.bank", out var raw) || string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        try
        {
            using var doc = JsonDocument.Parse(raw);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return null;
            }

            if (!TryGetString(doc.RootElement, "bin", out var bin)
                || !TryGetString(doc.RootElement, "bank_name", out var bankName)
                || !TryGetString(doc.RootElement, "account_number", out var accountNumber)
                || !TryGetString(doc.RootElement, "account_name", out var accountName))
            {
                return null;
            }

            var config = new PaymentBankConfig(bin.Trim(), bankName.Trim(), accountNumber.Trim(), accountName.Trim());
            return config.IsValid() ? config : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static bool TryGetString(JsonElement obj, string property, out string value)
    {
        value = string.Empty;
        if (!obj.TryGetProperty(property, out var element) || element.ValueKind != JsonValueKind.String)
        {
            return false;
        }

        var str = element.GetString();
        if (string.IsNullOrWhiteSpace(str))
        {
            return false;
        }

        value = str;
        return true;
    }
}
